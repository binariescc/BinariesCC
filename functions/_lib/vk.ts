import type { Env } from './env';

const VK_API_VERSION = '5.199';
const VK_CACHE_TTL_SECONDS = 600; // 10 minutes
const MAX_CHUNKS = 40;
const MIN_CHUNK_BYTES = 1024;
const VK_FETCH_USER_AGENT = 'binaries-cc/1.0';

interface VkDocItem {
  id: number;
  owner_id: number;
  url?: string;
}

interface VkGetByIdResponse {
  response?: VkDocItem[];
  error?: { error_code: number; error_msg: string };
}

export type ParsedVkDocRef =
  | { readonly kind: 'single'; readonly docId: string }
  | { readonly kind: 'chunked'; readonly chunkSize: number; readonly docIds: readonly string[] };

interface ByteRangeResult {
  readonly kind: 'full' | 'partial' | 'unsatisfiable';
  readonly start: number;
  readonly end: number;
}

interface ChunkSlice {
  readonly docId: string;
  readonly rangeHeader: string | null;
}

export interface StreamChunkedVkOptions {
  readonly request: Request;
  readonly env: Env;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly ref: Extract<ParsedVkDocRef, { kind: 'chunked' }>;
  readonly totalSize: number;
  readonly filename: string;
  readonly isHead: boolean;
  readonly contentType?: string;
}

function normalizeVkDocId(vkDoc: string): string | null {
  const cleaned = vkDoc.trim().replace(/^doc/i, '');
  return /^-?\d+_\d+$/.test(cleaned) ? cleaned : null;
}

export function parseVkDocRef(raw: string | null | undefined): ParsedVkDocRef | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('chunks:')) {
    const parts = trimmed.split(':');
    if (parts.length !== 3) return null;
    const chunkSize = Number(parts[1]);
    if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_BYTES) return null;

    const rawIds = parts[2]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawIds.length < 2 || rawIds.length > MAX_CHUNKS) return null;

    const docIds: string[] = [];
    for (const id of rawIds) {
      const normalized = normalizeVkDocId(id);
      if (!normalized) return null;
      docIds.push(normalized);
    }

    return { kind: 'chunked', chunkSize, docIds };
  }

  const singleId = normalizeVkDocId(trimmed);
  if (!singleId) return null;
  return { kind: 'single', docId: singleId };
}

function ensureNoPreview(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!u.searchParams.has('no_preview')) {
      u.searchParams.set('no_preview', '1');
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function sanitizeDispositionFilename(name: string): string {
  const base = name.replace(/["\\\r\n/]/g, '_').trim();
  return base || 'download.bin';
}

/**
 * Batch-resolves VK Docs IDs (`<owner>_<id>`) to their top-level `doc.url`
 * via a single `docs.getById` call for any cache misses, cached in `caches.default` (10m).
 */
export async function resolveVkDocUrls(
  docIds: readonly string[],
  env: Env,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<string[] | null> {
  if (docIds.length === 0 || !env.VK_TOKEN) return null;

  const normalized = docIds.map((id) => normalizeVkDocId(id));
  if (normalized.some((id) => id === null)) return null;
  const cleanIds = normalized as string[];

  const cache = caches.default;
  const uniqueIds = Array.from(new Set(cleanIds));
  const resolved = new Map<string, string>();
  const missing: string[] = [];

  await Promise.all(
    uniqueIds.map(async (docId) => {
      const cacheKey = new Request(`https://cache.binaries.cc/vk-doc/${encodeURIComponent(docId)}`);
      const cached = await cache.match(cacheKey);
      if (cached) {
        const cachedUrl = (await cached.text()).trim();
        if (cachedUrl.startsWith('https://')) {
          resolved.set(docId, cachedUrl);
          return;
        }
      }
      missing.push(docId);
    })
  );

  if (missing.length > 0) {
    const body = new URLSearchParams({
      docs: missing.join(','),
      access_token: env.VK_TOKEN,
      v: VK_API_VERSION,
    });

    const res = await fetch('https://api.vk.com/method/docs.getById', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as VkGetByIdResponse;
    const items = data.response ?? [];
    const cacheWrites: Promise<unknown>[] = [];

    for (const item of items) {
      if (!item || typeof item.owner_id !== 'number' || typeof item.id !== 'number') continue;
      if (!item.url || !item.url.startsWith('https://')) continue;
      const docKey = `${item.owner_id}_${item.id}`;
      const finalUrl = ensureNoPreview(item.url);
      resolved.set(docKey, finalUrl);

      const cacheKey = new Request(`https://cache.binaries.cc/vk-doc/${encodeURIComponent(docKey)}`);
      const toCache = new Response(finalUrl, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': `public, max-age=${VK_CACHE_TTL_SECONDS}`,
        },
      });
      cacheWrites.push(cache.put(cacheKey, toCache).catch(() => {}));
    }

    if (cacheWrites.length > 0) {
      const writeAll = Promise.all(cacheWrites);
      if (waitUntil) {
        waitUntil(writeAll);
      } else {
        await writeAll;
      }
    }
  }

  const ordered: string[] = [];
  for (const docId of cleanIds) {
    const url = resolved.get(docId);
    if (!url) return null;
    ordered.push(url);
  }
  return ordered;
}

/**
 * Resolves a single VK Docs reference (`doc<owner>_<id>`) to its top-level `doc.url`.
 *
 * IMPORTANT: Never pre-resolve redirects to `psv4.userapi.com` here because
 * VK's final CDN URLs are bound to the client IP that hits `doc.url`.
 */
export async function resolveVkDocUrl(
  vkDoc: string,
  env: Env,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<string | null> {
  const parsed = parseVkDocRef(vkDoc);
  if (!parsed || parsed.kind !== 'single') return null;
  const urls = await resolveVkDocUrls([parsed.docId], env, waitUntil);
  return urls?.[0] ?? null;
}

export function parseByteRange(rangeHeader: string | null, totalSize: number): ByteRangeResult {
  if (!rangeHeader || totalSize <= 0) {
    return { kind: 'full', start: 0, end: Math.max(0, totalSize - 1) };
  }

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return { kind: 'full', start: 0, end: totalSize - 1 };
  }

  const spec = trimmed.slice(6).trim();
  // Multi-range requests fall back to full 200 per RFC 9110
  if (spec.includes(',')) {
    return { kind: 'full', start: 0, end: totalSize - 1 };
  }

  const dash = spec.indexOf('-');
  if (dash === -1) {
    return { kind: 'unsatisfiable', start: 0, end: 0 };
  }

  const startRaw = spec.slice(0, dash).trim();
  const endRaw = spec.slice(dash + 1).trim();

  if (startRaw === '' && endRaw === '') {
    return { kind: 'unsatisfiable', start: 0, end: 0 };
  }

  if (startRaw === '') {
    // Suffix byte range: bytes=-500
    const suffix = Number(endRaw);
    if (!Number.isInteger(suffix) || suffix <= 0) {
      return { kind: 'unsatisfiable', start: 0, end: 0 };
    }
    const start = Math.max(0, totalSize - suffix);
    return { kind: 'partial', start, end: totalSize - 1 };
  }

  const start = Number(startRaw);
  if (!Number.isInteger(start) || start < 0 || start >= totalSize) {
    return { kind: 'unsatisfiable', start: 0, end: 0 };
  }

  if (endRaw === '') {
    return { kind: 'partial', start, end: totalSize - 1 };
  }

  const parsedEnd = Number(endRaw);
  if (!Number.isInteger(parsedEnd) || parsedEnd < start) {
    return { kind: 'unsatisfiable', start: 0, end: 0 };
  }

  const end = Math.min(totalSize - 1, parsedEnd);
  return { kind: 'partial', start, end };
}

async function fetchVkChunk(docUrl: string, rangeHeader: string | null): Promise<Response> {
  const baseHeaders: Record<string, string> = {
    'User-Agent': VK_FETCH_USER_AGENT,
    Accept: '*/*',
  };

  if (!rangeHeader) {
    return fetch(docUrl, { headers: baseHeaders, redirect: 'follow' });
  }

  // Follow top-level vk.com -> psv4.userapi.com redirect manually so Range is never stripped across origins
  const rangeHeaders = { ...baseHeaders, Range: rangeHeader };
  const hop = await fetch(docUrl, { headers: rangeHeaders, redirect: 'manual' });
  if (hop.status >= 300 && hop.status < 400) {
    const location = hop.headers.get('Location');
    await hop.body?.cancel().catch(() => {});
    if (location && location.startsWith('https://')) {
      return fetch(location, { headers: rangeHeaders, redirect: 'follow' });
    }
  }
  return hop;
}

/**
 * Streams a chunked VK Docs artifact (`chunks:<chunkSize>:<doc1>,<doc2>,...`) as one
 * contiguous HTTP response with zero-copy `TransformStream` piping, exact `Content-Length`,
 * `HEAD` support, and full single-range `206 Partial Content` / `416` handling.
 */
export async function streamChunkedVkArtifact(
  opts: StreamChunkedVkOptions
): Promise<{ response: Response; shouldCountDownload: boolean } | null> {
  const { request, env, waitUntil, ref, totalSize, filename, isHead, contentType } = opts;

  if (!Number.isFinite(totalSize) || totalSize <= 0) return null;
  const expectedChunks = Math.ceil(totalSize / ref.chunkSize);
  if (expectedChunks !== ref.docIds.length) return null;

  const range = parseByteRange(request.headers.get('Range'), totalSize);
  if (range.kind === 'unsatisfiable') {
    return {
      shouldCountDownload: false,
      response: new Response('Range Not Satisfiable', {
        status: 416,
        headers: {
          'Content-Range': `bytes */${totalSize}`,
          'Cache-Control': 'private, no-store',
        },
      }),
    };
  }

  const isPartial = range.kind === 'partial';
  const responseLength = range.end - range.start + 1;

  // Build exact slice plan across chunks
  const slices: ChunkSlice[] = [];
  for (let i = 0; i < ref.docIds.length; i++) {
    const globalStart = i * ref.chunkSize;
    const chunkTotalSize = Math.min(ref.chunkSize, totalSize - globalStart);
    const globalEnd = globalStart + chunkTotalSize - 1;

    if (globalEnd < range.start || globalStart > range.end) continue;

    const chunkStart = Math.max(0, range.start - globalStart);
    const chunkEnd = Math.min(chunkTotalSize - 1, range.end - globalStart);
    const needRange = chunkStart > 0 || chunkEnd < chunkTotalSize - 1;

    slices.push({
      docId: ref.docIds[i],
      rangeHeader: needRange ? `bytes=${chunkStart}-${chunkEnd}` : null,
    });
  }

  if (slices.length === 0) return null;

  const urls = await resolveVkDocUrls(
    slices.map((s) => s.docId),
    env,
    waitUntil
  );
  if (!urls || urls.length !== slices.length) return null;

  const safeName = sanitizeDispositionFilename(filename);
  const headers = new Headers({
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Length': String(responseLength),
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (isPartial) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
  }

  const status = isPartial ? 206 : 200;

  if (isHead) {
    return {
      shouldCountDownload: false,
      response: new Response(null, { status, headers }),
    };
  }

  // Preflight first chunk BEFORE sending 200/206 so upstream failures return clean 502
  const firstSlice = slices[0];
  const firstRes = await fetchVkChunk(urls[0], firstSlice.rangeHeader);
  const firstOk =
    firstRes.body !== null &&
    (firstSlice.rangeHeader ? firstRes.status === 206 : firstRes.status === 200);
  if (!firstOk) {
    await firstRes.body?.cancel().catch(() => {});
    return null;
  }

  const shouldCountDownload = range.start === 0;

  // Fast path: range contained inside a single chunk -> pass upstream ReadableStream directly
  if (slices.length === 1) {
    return {
      shouldCountDownload,
      response: new Response(firstRes.body, { status, headers }),
    };
  }

  // Multi-chunk zero-copy concatenation via TransformStream + pipeTo({ preventClose: true })
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();

  const pump = (async () => {
    try {
      await firstRes.body!.pipeTo(writable, { preventClose: true });

      for (let i = 1; i < slices.length; i++) {
        const slice = slices[i];
        const res = await fetchVkChunk(urls[i], slice.rangeHeader);
        const ok =
          res.body !== null && (slice.rangeHeader ? res.status === 206 : res.status === 200);
        if (!ok) {
          await res.body?.cancel().catch(() => {});
          throw new Error(`Upstream VK chunk ${i + 1}/${slices.length} failed (HTTP ${res.status})`);
        }
        await res.body!.pipeTo(writable, { preventClose: true });
      }

      await writable.close();
    } catch (err) {
      await writable.abort(err).catch(() => {});
    }
  })();

  waitUntil(pump);

  return {
    shouldCountDownload,
    response: new Response(readable, { status, headers }),
  };
}
