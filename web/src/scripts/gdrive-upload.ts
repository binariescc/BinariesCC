/**
 * Direct browser -> Google Drive resumable uploader (up to 4 GiB).
 *
 * Uses 32 MiB chunks (an exact multiple of 256 KiB as required by Google Drive API),
 * XMLHttpRequest for live sub-second upload progress & speed estimation,
 * 308 Resume Incomplete offset tracking, and automatic retry with
 * `Content-Range: bytes * / <total>` server offset probing after transient drops.
 */

export const CHUNK_SIZE_BYTES = 32 * 1024 * 1024; // 32 MiB (128 * 256 KiB)
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const MAX_CHUNK_RETRIES = 4;

export interface DriveUploadProgress {
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
  chunkIndex: number;
  totalChunks: number;
  retrying: boolean;
}

export interface DriveUploadResult {
  fileId: string;
  name: string;
  size: number;
}

export interface DriveUploadOptions {
  file: File;
  initEndpoint?: string;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (progress: DriveUploadProgress) => void;
}

interface ChunkResponse {
  status: number;
  rangeHeader: string | null;
  responseText: string;
}

function parseRangeLastByte(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /bytes=0-(\d+)/i.exec(rangeHeader);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Загрузка отменена', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Загрузка отменена', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function sendXhrPut(params: {
  url: string;
  headers: Record<string, string>;
  body: Blob | null;
  signal?: AbortSignal;
  onUploadProgress?: (loadedInChunk: number) => void;
}): Promise<ChunkResponse> {
  const { url, headers, body, signal, onUploadProgress } = params;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Загрузка отменена', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);

    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Загрузка отменена', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    if (onUploadProgress) {
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable || evt.loaded >= 0) {
          onUploadProgress(evt.loaded);
        }
      };
    }

    xhr.onload = () => {
      cleanup();
      resolve({
        status: xhr.status,
        rangeHeader: xhr.getResponseHeader('Range'),
        responseText: xhr.responseText ?? '',
      });
    };

    xhr.onerror = () => {
      cleanup();
      resolve({ status: 0, rangeHeader: null, responseText: '' });
    };

    xhr.ontimeout = () => {
      cleanup();
      resolve({ status: 408, rangeHeader: null, responseText: '' });
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Загрузка отменена', 'AbortError'));
    };

    xhr.send(body);
  });
}

function parseCompletedDriveFile(responseText: string, fallbackFile: File): DriveUploadResult {
  let parsed: { id?: string; name?: string; size?: string | number } = {};
  try {
    parsed = JSON.parse(responseText) as typeof parsed;
  } catch {
    // Handled below
  }

  if (!parsed.id || typeof parsed.id !== 'string') {
    throw new Error('Google Drive завершил загрузку, но не вернул fileId');
  }

  return {
    fileId: parsed.id,
    name: typeof parsed.name === 'string' && parsed.name ? parsed.name : fallbackFile.name,
    size: Number(parsed.size ?? fallbackFile.size) || fallbackFile.size,
  };
}

export async function uploadFileToGoogleDrive(
  options: DriveUploadOptions
): Promise<DriveUploadResult> {
  const {
    file,
    initEndpoint = '/api/admin/upload/init',
    extraHeaders = {},
    signal,
    onProgress,
  } = options;

  if (file.size <= 0) {
    throw new Error('Файл пуст (0 байт)');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Размер файла превышает лимит 4 ГБ');
  }

  const contentType = file.type || 'application/octet-stream';

  // 1. Request a single-file resumable sessionUri from our backend (tokens stay server-side)
  const initRes = await fetch(initEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify({
      filename: file.name,
      sizeBytes: file.size,
      contentType,
    }),
    signal,
  });

  const initPayload = (await initRes.json().catch(() => ({}))) as {
    sessionUri?: string;
    error?: string;
  };

  if (!initRes.ok || !initPayload.sessionUri) {
    throw new Error(
      initPayload.error || `Не удалось открыть сессию Google Drive (HTTP ${initRes.status})`
    );
  }

  const sessionUri = initPayload.sessionUri;
  const totalBytes = file.size;
  const totalChunks = Math.ceil(totalBytes / CHUNK_SIZE_BYTES);

  let offset = 0;
  let retries = 0;
  let emaSpeed = 0;
  let lastSampleTime = performance.now();
  let lastSampleBytes = 0;

  const emitProgress = (uploadedBytes: number, retrying = false) => {
    if (!onProgress) return;
    const clamped = Math.min(Math.max(uploadedBytes, 0), totalBytes);
    const now = performance.now();
    const dtSec = (now - lastSampleTime) / 1000;
    if (dtSec >= 0.25 && clamped >= lastSampleBytes) {
      const instantSpeed = (clamped - lastSampleBytes) / dtSec;
      emaSpeed = emaSpeed === 0 ? instantSpeed : emaSpeed * 0.72 + instantSpeed * 0.28;
      lastSampleTime = now;
      lastSampleBytes = clamped;
    }

    onProgress({
      uploadedBytes: clamped,
      totalBytes,
      percent: (clamped / totalBytes) * 100,
      bytesPerSecond: emaSpeed,
      chunkIndex: Math.min(Math.floor(clamped / CHUNK_SIZE_BYTES) + 1, totalChunks),
      totalChunks,
      retrying,
    });
  };

  emitProgress(0, false);

  // 2. Stream file in 32 MiB chunks directly to Google Drive sessionUri
  while (offset < totalBytes) {
    if (signal?.aborted) {
      throw new DOMException('Загрузка отменена', 'AbortError');
    }

    const end = Math.min(offset + CHUNK_SIZE_BYTES - 1, totalBytes - 1);
    const chunkBlob = file.slice(offset, end + 1);
    const chunkStartOffset = offset;

    const res = await sendXhrPut({
      url: sessionUri,
      headers: {
        'Content-Type': contentType,
        'Content-Range': `bytes ${offset}-${end}/${totalBytes}`,
      },
      body: chunkBlob,
      signal,
      onUploadProgress: (loadedInChunk) => {
        emitProgress(chunkStartOffset + loadedInChunk, false);
      },
    });

    // Upload completed on final chunk
    if (res.status === 200 || res.status === 201) {
      emitProgress(totalBytes, false);
      return parseCompletedDriveFile(res.responseText, file);
    }

    // 308 Resume Incomplete: advance offset according to server Range header
    if (res.status === 308) {
      const lastCommitted = parseRangeLastByte(res.rangeHeader);
      offset = lastCommitted !== null ? lastCommitted + 1 : end + 1;
      retries = 0;
      emitProgress(offset, false);
      continue;
    }

    // Session expired or removed on Google side
    if (res.status === 404 || res.status === 410) {
      throw new Error('Сессия загрузки Google Drive истекла — попробуйте загрузить файл заново');
    }

    // Transient failure: backoff + query committed byte range via `bytes */total`
    if (isRetryableStatus(res.status) && retries < MAX_CHUNK_RETRIES) {
      retries += 1;
      emitProgress(offset, true);
      await waitAbortable(1000 * 2 ** (retries - 1), signal);

      const probe = await sendXhrPut({
        url: sessionUri,
        headers: {
          'Content-Range': `bytes */${totalBytes}`,
        },
        body: null,
        signal,
      });

      if (probe.status === 200 || probe.status === 201) {
        emitProgress(totalBytes, false);
        return parseCompletedDriveFile(probe.responseText, file);
      }

      if (probe.status === 308) {
        const lastCommitted = parseRangeLastByte(probe.rangeHeader);
        offset = lastCommitted !== null ? lastCommitted + 1 : 0;
        lastSampleBytes = offset;
        lastSampleTime = performance.now();
        emitProgress(offset, false);
        continue;
      }

      if (probe.status === 404 || probe.status === 410) {
        throw new Error('Сессия Google Drive прервана — начните загрузку заново');
      }
      continue;
    }

    throw new Error(
      `Ошибка загрузки чанка в Google Drive (HTTP ${res.status || 'network'})`
    );
  }

  throw new Error('Загрузка завершилась без подтверждения от Google Drive');
}
