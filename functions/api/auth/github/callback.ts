import {
  buildSessionCookie,
  clearOAuthStateCookie,
  createSession,
  isAdminEmail,
  isAdminGithubLogin,
  readOAuthStateCookie,
  withClearedOAuthState,
} from '../../../_lib/auth';
import { constantTimeEqualStrings } from '../../../_lib/crypto';
import { errorResponse, type Env } from '../../../_lib/env';

interface GithubTokenResponse {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GithubUserProfile {
  id?: unknown;
  login?: unknown;
  name?: unknown;
  avatar_url?: unknown;
}

interface GithubEmailEntry {
  email?: unknown;
  primary?: unknown;
  verified?: unknown;
}

interface ExistingUserRow {
  id: number;
  role: string;
  email: string | null;
}

const GITHUB_USER_AGENT = 'binaries-cc-auth/1.0';

function selectVerifiedEmail(entries: unknown): { email: string | null; verified: boolean } {
  if (!Array.isArray(entries)) {
    return { email: null, verified: false };
  }

  const verifiedList: { email: string; primary: boolean }[] = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as GithubEmailEntry;
    if (entry.verified !== true) continue;
    if (typeof entry.email !== 'string') continue;
    const normalized = entry.email.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) continue;
    verifiedList.push({ email: normalized, primary: entry.primary === true });
  }

  if (verifiedList.length === 0) {
    return { email: null, verified: false };
  }

  const chosen = verifiedList.find((e) => e.primary) ?? verifiedList[0];
  return { email: chosen.email, verified: true };
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const clearState = (res: Response) => withClearedOAuthState(res, request, 'github');

  if (!env.DB) {
    return clearState(errorResponse(503, 'Database binding unavailable'));
  }
  if (!env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_CLIENT_SECRET) {
    return clearState(errorResponse(503, 'GitHub OAuth credentials are not configured'));
  }

  const reqUrl = new URL(request.url);
  const { state: storedState, nextPath } = readOAuthStateCookie(request, 'github');

  // User cancelled consent on GitHub authorization screen
  if (reqUrl.searchParams.get('error')) {
    const headers = new Headers({
      Location: nextPath,
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', clearOAuthStateCookie(request, 'github'));
    return new Response(null, { status: 302, headers });
  }

  const code = reqUrl.searchParams.get('code')?.trim() ?? '';
  const state = reqUrl.searchParams.get('state')?.trim() ?? '';
  if (!code || !state) {
    return clearState(errorResponse(400, 'Missing OAuth code or state parameter'));
  }
  if (!storedState) {
    return clearState(
      errorResponse(400, 'OAuth state cookie missing — retry sign-in from the same tab')
    );
  }

  const stateMatches = await constantTimeEqualStrings(storedState, state);
  if (!stateMatches) {
    return clearState(errorResponse(400, 'Invalid OAuth state'));
  }

  const redirectUri = `${reqUrl.origin}/api/auth/github/callback`;
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': GITHUB_USER_AGENT,
    },
    body: new URLSearchParams({
      client_id: env.GITHUB_OAUTH_CLIENT_ID.trim(),
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET.trim(),
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as GithubTokenResponse;
  if (!tokenRes.ok || !tokenData.access_token || tokenData.error) {
    return clearState(
      errorResponse(
        502,
        `GitHub token exchange failed: ${tokenData.error_description || tokenData.error || tokenRes.status}`
      )
    );
  }

  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': GITHUB_USER_AGENT,
  };

  const [profileRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
  ]);

  const profile = (await profileRes.json().catch(() => ({}))) as GithubUserProfile;
  if (
    !profileRes.ok ||
    typeof profile.id !== 'number' ||
    !Number.isInteger(profile.id) ||
    profile.id <= 0
  ) {
    return clearState(errorResponse(502, 'Unable to read GitHub profile'));
  }

  const githubId = profile.id;
  const login = typeof profile.login === 'string' ? profile.login.trim() : '';

  // Strictly trust verified emails from /user/emails — never treat /user.email as verified
  const emailsRaw: unknown = emailsRes.ok ? await emailsRes.json().catch(() => []) : [];
  const { email, verified: emailVerified } = selectVerifiedEmail(emailsRaw);

  const displayName =
    typeof profile.name === 'string' && profile.name.trim().length > 0
      ? profile.name.trim().slice(0, 80)
      : login
        ? login.slice(0, 80)
        : email
          ? email.split('@')[0].slice(0, 80)
          : 'Linux user';

  const avatarUrl =
    typeof profile.avatar_url === 'string' && profile.avatar_url.trim().startsWith('https://')
      ? profile.avatar_url.trim().slice(0, 512)
      : null;

  const promoteAdmin =
    isAdminGithubLogin(login, env.ADMIN_GITHUB_LOGINS) ||
    (emailVerified && isAdminEmail(email, env.ADMIN_EMAILS));
  const nowIso = new Date().toISOString();

  const existing = await env.DB.prepare(
    `SELECT id, role, email FROM users WHERE github_id = ? LIMIT 1`
  )
    .bind(githubId)
    .first<ExistingUserRow>();

  let userId: number;
  if (existing) {
    const nextRole = promoteAdmin || existing.role === 'admin' ? 'admin' : 'user';
    const nextEmail =
      emailVerified &&
      email &&
      (!existing.email || existing.email.trim().toLowerCase() === email)
        ? email
        : existing.email;

    await env.DB.prepare(
      `UPDATE users
       SET email = ?, display_name = ?, avatar_url = ?, role = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(nextEmail, displayName, avatarUrl, nextRole, nowIso, existing.id)
      .run();
    userId = existing.id;
  } else {
    // Link with pre-invited admin or existing Google account that owns the same verified email
    const existingByEmail =
      emailVerified && email
        ? await env.DB.prepare(
            `SELECT id, role, email FROM users WHERE github_id IS NULL AND LOWER(email) = ? LIMIT 1`
          )
            .bind(email)
            .first<ExistingUserRow>()
        : null;

    if (existingByEmail) {
      const nextRole =
        promoteAdmin || existingByEmail.role === 'admin' ? 'admin' : 'user';
      await env.DB.prepare(
        `UPDATE users
         SET github_id = ?, email = ?, display_name = ?, avatar_url = ?, role = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(githubId, email, displayName, avatarUrl, nextRole, nowIso, existingByEmail.id)
        .run();
      userId = existingByEmail.id;
    } else {
      const initialRole = promoteAdmin ? 'admin' : 'user';
      const inserted = await env.DB.prepare(
        `INSERT INTO users (github_id, email, display_name, avatar_url, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         RETURNING id`
      )
        .bind(githubId, email, displayName, avatarUrl, initialRole, nowIso, nowIso)
        .first<{ id: number }>();

      if (!inserted) {
        return clearState(errorResponse(500, 'Failed to create user record'));
      }
      userId = inserted.id;
    }
  }

  const session = await createSession(env, userId);

  // Opportunistic expired-session cleanup without delaying login redirect
  context.waitUntil(
    env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= ?`)
      .bind(nowIso)
      .run()
      .catch(() => {})
  );

  const headers = new Headers({
    Location: nextPath,
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', buildSessionCookie(request, session.token));
  headers.append('Set-Cookie', clearOAuthStateCookie(request, 'github'));

  return new Response(null, { status: 302, headers });
};
