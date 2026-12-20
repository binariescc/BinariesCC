import type { Env } from './env';

const VK_API_VERSION = '5.199';
const VK_CACHE_TTL_SECONDS = 600; // 10 minutes

interface VkDocItem {
  id: number;
  owner_id: number;
  url?: string;
}

interface VkGetByIdResponse {
  response?: VkDocItem[];
  error?: { error_code: number; error_msg: string };
}

function normalizeVkDocId(vkDoc: string): string | null {
  const cleaned = vkDoc.trim().replace(/^doc/i, '');
  return /^-?\d+_\d+$/.test(cleaned) ? cleaned : null;
}

export function isValidVkDocId(vkDoc: string | null | undefined): boolean {
  return typeof vkDoc === 'string' && normalizeVkDocId(vkDoc) !== null;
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

/**
 * Resolves a VK Docs reference (`doc<owner>_<id>`) to its top-level `doc.url`
 * (`https://vk.com/doc...?hash=...&dl=...&api=1&no_preview=1`) via `docs.getById`,
 * cached in `caches.default` for 10 minutes.
 *
 * IMPORTANT: Never pre-resolve redirects to `psv4.userapi.com` here because
 * VK's final CDN URLs are bound to the client IP that hits `doc.url`.
 */
export async function resolveVkDocUrl(
  vkDoc: string,
  env: Env,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<string | null> {
  const docId = normalizeVkDocId(vkDoc);
  if (!docId || !env.VK_TOKEN) return null;

  const cache = caches.default;
  const cacheKey = new Request(`https://cache.binaries.cc/vk-doc/${encodeURIComponent(docId)}`);

  const cached = await cache.match(cacheKey);
  if (cached) {
    const cachedUrl = (await cached.text()).trim();
    if (cachedUrl.startsWith('https://')) return cachedUrl;
  }

  const body = new URLSearchParams({
    docs: docId,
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
  const topLevelUrl = data.response?.[0]?.url;
  if (!topLevelUrl || !topLevelUrl.startsWith('https://')) return null;

  const finalUrl = ensureNoPreview(topLevelUrl);
  const toCache = new Response(finalUrl, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': `public, max-age=${VK_CACHE_TTL_SECONDS}`,
    },
  });

  if (waitUntil) {
    waitUntil(cache.put(cacheKey, toCache));
  } else {
    await cache.put(cacheKey, toCache);
  }

  return finalUrl;
}
