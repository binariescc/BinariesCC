import { formatHumanBytes } from './admin-preview';
import type { FeedbackController } from './clipboard';
import { uploadFileToGoogleDrive } from './gdrive-upload';

export interface FilenameMetadata {
  slug?: string;
  name?: string;
  version?: string;
  arch?: 'x86_64' | 'aarch64';
  libc?: 'appimage' | 'musl' | 'glibc';
}

export interface AdminUploadOptions {
  readonly getAuthHeaders: () => Record<string, string>;
  readonly feedback: FeedbackController;
  readonly onFilenameInferred: (inferred: FilenameMetadata) => void;
  readonly onStateChange: () => void;
  readonly onClearFormError: () => void;
}

export interface AdminUploadController {
  getUploadedFileId(): string | null;
  getSelectedFileSize(): number | null;
  isUploading(): boolean;
  reset(): void;
}

function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '— МБ/с';
  const mbps = bytesPerSecond / (1024 * 1024);
  if (mbps < 0.1) {
    return `${(bytesPerSecond / 1024).toFixed(0)} КБ/с`;
  }
  return `${mbps.toFixed(mbps >= 100 ? 0 : 1)} МБ/с`;
}

function setFlexVisible(el: HTMLElement | null, visible: boolean): void {
  if (!el) return;
  el.classList.toggle('hidden', !visible);
  el.classList.toggle('flex', visible);
}

export function inferMetadataFromFilename(filename: string): FilenameMetadata {
  const lower = filename.toLowerCase();
  const out: FilenameMetadata = {};

  if (lower.endsWith('.appimage')) out.libc = 'appimage';
  else if (lower.includes('musl')) out.libc = 'musl';

  if (lower.includes('aarch64') || lower.includes('arm64')) out.arch = 'aarch64';
  else if (lower.includes('x86_64') || lower.includes('amd64')) out.arch = 'x86_64';

  const stripped = filename.replace(/\.(appimage|tar\.gz|tgz|tar\.xz|txz|tar\.zst|zip)$/i, '');
  const verMatch = /(?:[-_v])(\d+\.\d+(?:\.\d+)?(?:[-+][a-z0-9.]+)?)/i.exec(stripped);
  if (verMatch) {
    out.version = verMatch[1];
  }

  const baseName = stripped
    .split(/[-_]/)[0]
    ?.replace(/[^a-z0-9-]/gi, '')
    .toLowerCase();
  if (baseName && /^[a-z0-9][a-z0-9-]{0,32}$/.test(baseName)) {
    out.slug = baseName;
    out.name = baseName.charAt(0).toUpperCase() + baseName.slice(1);
  }
  return out;
}

/**
 * Manages drag-and-drop file selection and chunked Google Drive staging uploads
 * inside the `/admin` publish panel.
 */
export function createAdminUploadController(
  opts: AdminUploadOptions
): AdminUploadController {
  const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
  const dropzone = document.getElementById('dropzone');
  const uploadIdle = document.getElementById('upload-idle');
  const uploadActive = document.getElementById('upload-active');
  const uploadDone = document.getElementById('upload-done');
  const uploadError = document.getElementById('upload-error');
  const pickFileBtn = document.getElementById('btn-pick-file');
  const cancelUploadBtn = document.getElementById('btn-upload-cancel');
  const resetUploadBtn = document.getElementById('btn-upload-reset');
  const retryUploadBtn = document.getElementById('btn-upload-retry');
  const rechooseUploadBtn = document.getElementById('btn-upload-rechoose');

  const uploadFilenameEl = document.getElementById('upload-filename');
  const uploadSizeEl = document.getElementById('upload-size');
  const uploadFillEl = document.getElementById('upload-progress-fill');
  const uploadPercentEl = document.getElementById('upload-percent');
  const uploadSpeedEl = document.getElementById('upload-speed');
  const uploadBytesEl = document.getElementById('upload-bytes');
  const uploadChunkEl = document.getElementById('upload-chunk');
  const uploadRetryingEl = document.getElementById('upload-retrying');
  const uploadDoneNameEl = document.getElementById('upload-done-name');
  const uploadDoneMetaEl = document.getElementById('upload-done-meta');
  const uploadErrorTextEl = document.getElementById('upload-error-text');

  let selectedFile: File | null = null;
  let uploadedFileId: string | null = null;
  let uploading = false;
  let uploadAbort: AbortController | null = null;

  const setUploadView = (view: 'idle' | 'active' | 'done' | 'error') => {
    setFlexVisible(uploadIdle, view === 'idle');
    setFlexVisible(uploadActive, view === 'active');
    setFlexVisible(uploadDone, view === 'done');
    setFlexVisible(uploadError, view === 'error');
  };

  const startDriveUpload = async (file: File) => {
    uploadAbort?.abort();
    const controller = new AbortController();
    uploadAbort = controller;

    selectedFile = file;
    uploadedFileId = null;
    uploading = true;
    opts.onClearFormError();
    opts.onStateChange();

    if (uploadFilenameEl) uploadFilenameEl.textContent = file.name;
    if (uploadSizeEl) uploadSizeEl.textContent = formatHumanBytes(file.size);
    if (uploadFillEl) uploadFillEl.style.transform = 'scaleX(0)';
    if (uploadPercentEl) uploadPercentEl.textContent = '0.0%';
    if (uploadSpeedEl) uploadSpeedEl.textContent = '— МБ/с';
    if (uploadBytesEl) uploadBytesEl.textContent = `0 Б / ${formatHumanBytes(file.size)}`;
    if (uploadChunkEl) uploadChunkEl.textContent = 'Инициализация…';
    uploadRetryingEl?.classList.add('hidden');
    setUploadView('active');

    try {
      const result = await uploadFileToGoogleDrive({
        file,
        extraHeaders: opts.getAuthHeaders(),
        signal: controller.signal,
        onProgress: (p) => {
          if (uploadFillEl) {
            uploadFillEl.style.transform = `scaleX(${Math.min(Math.max(p.percent / 100, 0), 1)})`;
          }
          if (uploadPercentEl) uploadPercentEl.textContent = `${p.percent.toFixed(1)}%`;
          if (uploadSpeedEl) uploadSpeedEl.textContent = formatSpeed(p.bytesPerSecond);
          if (uploadBytesEl) {
            uploadBytesEl.textContent = `${formatHumanBytes(p.uploadedBytes)} / ${formatHumanBytes(p.totalBytes)}`;
          }
          if (uploadChunkEl) {
            uploadChunkEl.textContent = `Чанк ${p.chunkIndex} / ${p.totalChunks}`;
          }
          uploadRetryingEl?.classList.toggle('hidden', !p.retrying);
        },
      });

      uploadedFileId = result.fileId;
      uploading = false;
      uploadAbort = null;
      if (uploadDoneNameEl) uploadDoneNameEl.textContent = file.name;
      if (uploadDoneMetaEl) {
        uploadDoneMetaEl.textContent = `${formatHumanBytes(file.size)} · Drive ID ${result.fileId.slice(0, 14)}…`;
      }
      setUploadView('done');
      opts.onStateChange();
      opts.feedback.showToast('Файл загружен в буфер Google Drive');
    } catch (err) {
      uploading = false;
      uploadAbort = null;
      opts.onStateChange();

      if (err instanceof DOMException && err.name === 'AbortError') {
        selectedFile = null;
        uploadedFileId = null;
        setUploadView('idle');
        opts.onStateChange();
        opts.feedback.showToast('Загрузка отменена');
        return;
      }

      const message = err instanceof Error ? err.message : 'Неизвестная ошибка загрузки';
      if (uploadErrorTextEl) uploadErrorTextEl.textContent = message;
      setUploadView('error');
    }
  };

  const handlePickedFile = (file: File | undefined) => {
    if (!file) return;
    opts.onFilenameInferred(inferMetadataFromFilename(file.name));
    void startDriveUpload(file);
  };

  const reset = () => {
    uploadAbort?.abort();
    selectedFile = null;
    uploadedFileId = null;
    uploading = false;
    setUploadView('idle');
    opts.onStateChange();
  };

  pickFileBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });

  dropzone?.addEventListener('click', () => {
    if (!uploading && !uploadedFileId) fileInput?.click();
  });

  dropzone?.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !uploading && !uploadedFileId) {
      e.preventDefault();
      fileInput?.click();
    }
  });

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    handlePickedFile(file);
  });

  let dragDepth = 0;
  dropzone?.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    dropzone.dataset.dragging = 'true';
  });
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  dropzone?.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropzone.dataset.dragging = 'false';
  });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropzone.dataset.dragging = 'false';
    handlePickedFile(e.dataTransfer?.files?.[0]);
  });

  cancelUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    uploadAbort?.abort();
  });

  resetUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    reset();
  });

  retryUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (selectedFile) void startDriveUpload(selectedFile);
  });

  rechooseUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    reset();
    fileInput?.click();
  });

  return {
    getUploadedFileId: () => uploadedFileId,
    getSelectedFileSize: () => (selectedFile ? selectedFile.size : null),
    isUploading: () => uploading,
    reset,
  };
}
