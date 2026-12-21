export const VALID_CATEGORIES = new Set(['apps', 'games', 'dev', 'cli']);
export const VALID_ARCH = new Set(['x86_64', 'aarch64']);
export const VALID_LIBC = new Set(['glibc', 'musl', 'static', 'appimage']);
export const VERSION_RE = /^[0-9A-Za-z._+-]{1,48}$/;
export const GDRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
export const INSTALL_DIR_RE = /^\/opt(?:\/[A-Za-z0-9._-]+)+$/;
export const ARCH_DEPS_RE =
  /^[A-Za-z0-9._+@-]+(?:[><=]+[0-9A-Za-z._:+-]+)?(?: +[A-Za-z0-9._+@-]+(?:[><=]+[0-9A-Za-z._:+-]+)?)*$/;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function readTrimmed(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isSafeIconUrl(raw: string): boolean {
  if (!raw) return true;
  if (raw.startsWith('/icons/')) {
    return !raw.includes('..') && !raw.includes('\0') && !raw.includes('\\');
  }
  return isSafeHttpsUrl(raw);
}

export function isCleanOptInstallDir(raw: string): boolean {
  if (!raw) return true;
  if (!INSTALL_DIR_RE.test(raw)) return false;
  return !raw.split('/').some((seg) => seg === '.' || seg === '..');
}

export function isValidDepsJson(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.every((item) => typeof item === 'string' && item.trim().length > 0);
    }
    if (parsed && typeof parsed === 'object') {
      return Object.values(parsed as Record<string, unknown>).every(
        (val) =>
          Array.isArray(val) &&
          val.every((item) => typeof item === 'string' && item.trim().length > 0)
      );
    }
    return false;
  } catch {
    return false;
  }
}

function csrfErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated mutating requests.
 * Rejects cross-origin browser requests using Origin and Sec-Fetch-Site headers.
 */
export function assertSameOriginRequest(request: Request): Response | null {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return null;
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    return csrfErrorResponse(400, 'Invalid request URL');
  }

  const origin = request.headers.get('Origin')?.trim();
  if (origin) {
    if (origin !== expectedOrigin) {
      return csrfErrorResponse(403, 'Cross-origin request blocked');
    }
    return null;
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return csrfErrorResponse(403, 'Cross-site request blocked');
  }

  return null;
}
