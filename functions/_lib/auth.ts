import type { Env } from './env';

export type UserRole = 'user' | 'admin';
export type PreferredDistro = 'apt' | 'pacman' | 'dnf' | 'apk';
export type OAuthProvider = 'google' | 'github';

export interface SessionUser {
  id: number;
  email: string | null;
  displayName: string;
  avatarUrl: string | null;
  role: UserRole;
  preferredDistro: PreferredDistro;
  savedSlugs: string[];
}

export interface PublicUserPayload {
  id: number;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  role: UserRole;
  preferred_distro: PreferredDistro;
  saved_slugs: string[];
}

interface SessionJoinRow {
  id: number;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  role: string;
  preferred_distro: string;
  saved_slugs_json: string;
}

export const SESSION_COOKIE_NAME = 'bcc_session';
export const SESSION_MAX_AGE_SEC = 2_592_000; // 30 days
export const OAUTH_STATE_MAX_AGE_SEC = 600; // 10 minutes

export function getOAuthStateCookieName(provider: OAuthProvider): string {
  return provider === 'github' ? 'bcc_oauth_github_state' : 'bcc_oauth_google_state';
}

const VALID_DISTROS = new Set<string>(['apt', 'pacman', 'dnf', 'apk']);
const textEncoder = new TextEncoder();

export function isValidDistro(value: unknown): value is PreferredDistro {
  return typeof value === 'string' && VALID_DISTROS.has(value);
}

export function isLocalhostRequest(request: Request): boolean {
  try {
    const { hostname } = new URL(request.url);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

export function shouldUseSecureCookie(request: Request): boolean {
  try {
    const parsed = new URL(request.url);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]')
    ) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function generateRandomToken(byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie');
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = val;
  }
  return cookies;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    maxAge: number;
    path?: string;
    secure: boolean;
    httpOnly?: boolean;
    sameSite?: 'Lax' | 'Strict';
  }
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path ?? '/'}`,
    `Max-Age=${options.maxAge}`,
    `SameSite=${options.sameSite ?? 'Lax'}`,
  ];
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.maxAge === 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  return parts.join('; ');
}

export function buildSessionCookie(request: Request, token: string): string {
  return serializeCookie(SESSION_COOKIE_NAME, token, {
    maxAge: SESSION_MAX_AGE_SEC,
    path: '/',
    secure: shouldUseSecureCookie(request),
    httpOnly: true,
    sameSite: 'Lax',
  });
}

export function clearSessionCookie(request: Request): string {
  return serializeCookie(SESSION_COOKIE_NAME, '', {
    maxAge: 0,
    path: '/',
    secure: shouldUseSecureCookie(request),
    httpOnly: true,
    sameSite: 'Lax',
  });
}

/**
 * Provider-isolated OAuth state cookie: uses a dedicated cookie name per provider
 * AND embeds the provider tag in the cookie payload so state cannot cross providers.
 */
export function buildOAuthStateCookie(
  request: Request,
  provider: OAuthProvider,
  state: string,
  next: '/' | '/admin'
): string {
  const nextKey = next === '/admin' ? 'admin' : 'root';
  return serializeCookie(getOAuthStateCookieName(provider), `${provider}.${state}.${nextKey}`, {
    maxAge: OAUTH_STATE_MAX_AGE_SEC,
    path: '/',
    secure: shouldUseSecureCookie(request),
    httpOnly: true,
    sameSite: 'Lax',
  });
}

export function readOAuthStateCookie(
  request: Request,
  provider: OAuthProvider
): { state: string; nextPath: '/' | '/admin' } {
  const cookies = parseCookies(request);
  const raw = cookies[getOAuthStateCookieName(provider)] ?? '';
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== provider) {
    return { state: '', nextPath: '/' };
  }
  const [, state, nextKey] = parts;
  return {
    state: state ?? '',
    nextPath: sanitizeNextPath(nextKey === 'admin' ? '/admin' : '/'),
  };
}

export function clearOAuthStateCookie(request: Request, provider: OAuthProvider): string {
  return serializeCookie(getOAuthStateCookieName(provider), '', {
    maxAge: 0,
    path: '/',
    secure: shouldUseSecureCookie(request),
    httpOnly: true,
    sameSite: 'Lax',
  });
}

export function withClearedOAuthState(
  response: Response,
  request: Request,
  provider: OAuthProvider
): Response {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', clearOAuthStateCookie(request, provider));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Strict whitelist for post-login redirects to prevent open redirects.
 */
export function sanitizeNextPath(raw: string | null | undefined): '/' | '/admin' {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (trimmed === '/admin' || trimmed === '/admin/') return '/admin';
  return '/';
}

export function isAdminEmail(
  email: string | null | undefined,
  adminEmailsEnv: string | undefined
): boolean {
  if (!email || !adminEmailsEnv) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return adminEmailsEnv
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}

export function isAdminGithubLogin(
  login: string | null | undefined,
  adminLoginsEnv: string | undefined
): boolean {
  if (!login || !adminLoginsEnv) return false;
  const normalized = login.trim().replace(/^@+/, '').toLowerCase();
  if (!normalized) return false;
  return adminLoginsEnv
    .split(',')
    .map((entry) => entry.trim().replace(/^@+/, '').toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}

export function parseSavedSlugsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string' && s.length > 0);
  } catch {
    return [];
  }
}

export function formatPublicUser(user: SessionUser): PublicUserPayload {
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    avatar_url: user.avatarUrl,
    role: user.role,
    preferred_distro: user.preferredDistro,
    saved_slugs: user.savedSlugs,
  };
}

export async function createSession(
  env: Env,
  userId: number
): Promise<{ token: string; expiresAt: string }> {
  const token = generateRandomToken(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES (?, ?, ?)`
  )
    .bind(tokenHash, userId, expiresAt)
    .run();

  return { token, expiresAt };
}

export async function getSessionUser(
  request: Request,
  env: Env
): Promise<SessionUser | null> {
  if (!env.DB) return null;
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
    return null;
  }

  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.avatar_url, u.role, u.preferred_distro, u.saved_slugs_json
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?
     LIMIT 1`
  )
    .bind(tokenHash, nowIso)
    .first<SessionJoinRow>();

  if (!row) return null;

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    role: row.role === 'admin' ? 'admin' : 'user',
    preferredDistro: isValidDistro(row.preferred_distro) ? row.preferred_distro : 'pacman',
    savedSlugs: parseSavedSlugsJson(row.saved_slugs_json),
  };
}

export async function deleteSessionFromRequest(
  request: Request,
  env: Env
): Promise<void> {
  if (!env.DB) return;
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return;
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
}
