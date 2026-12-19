import { constantTimeEqualStrings } from '../../_lib/crypto';
import { errorResponse, jsonResponse, type Env } from '../../_lib/env';

interface AccessJwksResponse {
  keys?: JsonWebKey[];
}

interface JwtHeader {
  alg?: string;
  kid?: string;
}

interface JwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
  sub?: string;
}

const JWKS_TTL_MS = 5 * 60 * 1000;
const jwksMemoryCache = new Map<string, { expiresAt: number; keys: JsonWebKey[] }>();

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function parseJsonSegment<T>(segment: string): T | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

function normalizeTeamDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function isLocalhostRequest(request: Request): boolean {
  try {
    const { hostname } = new URL(request.url);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function extractAccessJwt(request: Request): string | null {
  const headerToken = request.headers.get('Cf-Access-Jwt-Assertion')?.trim();
  if (headerToken) return headerToken;

  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === 'CF_Authorization') {
      const value = part.slice(idx + 1).trim();
      if (value) return value;
    }
  }
  return null;
}

async function fetchTeamJwks(teamDomain: string, forceRefresh = false): Promise<JsonWebKey[]> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = jwksMemoryCache.get(teamDomain);
    if (cached && cached.expiresAt > now) {
      return cached.keys;
    }
  }

  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const cacheKey = new Request(certsUrl, { method: 'GET' });
  const cache = caches.default;

  if (!forceRefresh) {
    const edgeHit = await cache.match(cacheKey);
    if (edgeHit) {
      try {
        const data = (await edgeHit.json()) as AccessJwksResponse;
        if (Array.isArray(data.keys) && data.keys.length > 0) {
          jwksMemoryCache.set(teamDomain, { expiresAt: now + JWKS_TTL_MS, keys: data.keys });
          return data.keys;
        }
      } catch {
        // Fall through to live fetch
      }
    }
  }

  const res = await fetch(certsUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(`Failed to fetch Cloudflare Access certs (${res.status})`);
  }
  const data = (await res.json()) as AccessJwksResponse;
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (keys.length === 0) {
    throw new Error('Cloudflare Access JWKS response returned no keys');
  }

  jwksMemoryCache.set(teamDomain, { expiresAt: now + JWKS_TTL_MS, keys });
  await cache.put(
    cacheKey,
    new Response(JSON.stringify({ keys }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    })
  );
  return keys;
}

async function verifyCloudflareAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string
): Promise<{ valid: boolean; email?: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false };

  const [headerB64, payloadB64, sigB64] = parts;
  const header = parseJsonSegment<JwtHeader>(headerB64);
  const payload = parseJsonSegment<JwtPayload>(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (!header || !payload || !sigBytes) return { valid: false };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { valid: false };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { valid: false };
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 30) {
    return { valid: false };
  }

  const expectedIssuer = `https://${teamDomain}`;
  const actualIssuer = typeof payload.iss === 'string' ? payload.iss.replace(/\/+$/, '') : '';
  if (actualIssuer !== expectedIssuer) {
    return { valid: false };
  }

  const audMatch =
    typeof payload.aud === 'string'
      ? payload.aud === expectedAud
      : Array.isArray(payload.aud) && payload.aud.includes(expectedAud);
  if (!audMatch) {
    return { valid: false };
  }

  let keys = await fetchTeamJwks(teamDomain, false);
  let jwk = keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid);
  if (!jwk) {
    keys = await fetchTeamJwks(teamDomain, true);
    jwk = keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid);
  }
  if (!jwk) return { valid: false };

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const ok = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    publicKey,
    sigBytes,
    signingInput
  );

  return ok ? { valid: true, email: payload.email } : { valid: false };
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const rawTeamDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim() || '';

  // Production path: Cloudflare Access JWT verification
  if (rawTeamDomain) {
    const expectedAud = env.CF_ACCESS_AUD?.trim() || '';
    if (!expectedAud) {
      return errorResponse(503, 'CF_ACCESS_AUD is not configured');
    }

    const token = extractAccessJwt(request);
    if (!token) {
      return jsonResponse(
        { error: 'Cloudflare Access session required', auth_mode: 'cf-access' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    try {
      const teamDomain = normalizeTeamDomain(rawTeamDomain);
      const check = await verifyCloudflareAccessJwt(token, teamDomain, expectedAud);
      if (!check.valid) {
        return jsonResponse(
          { error: 'Invalid or expired Cloudflare Access token', auth_mode: 'cf-access' },
          { status: 401, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      context.data.adminAuth = { mode: 'cf-access', email: check.email ?? '' };
      return context.next();
    } catch {
      return errorResponse(503, 'Unable to verify Cloudflare Access token');
    }
  }

  // Local development fallback: strictly localhost / 127.0.0.1 only
  if (!isLocalhostRequest(request)) {
    return errorResponse(503, 'Cloudflare Access is required outside localhost');
  }

  const localSecret = env.ADMIN_SECRET?.trim() || '';
  if (!localSecret) {
    return errorResponse(503, 'ADMIN_SECRET is not configured for local dev');
  }

  const providedSecret = request.headers.get('X-Admin-Secret')?.trim() || '';
  const validLocal = await constantTimeEqualStrings(localSecret, providedSecret);
  if (!validLocal) {
    return jsonResponse(
      { error: 'Invalid or missing X-Admin-Secret', auth_mode: 'local-secret' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  context.data.adminAuth = { mode: 'local-secret', email: 'local-dev' };
  return context.next();
};
