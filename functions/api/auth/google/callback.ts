import {
  buildSessionCookie,
  createSession,
  isAdminEmail,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  sanitizeNextPath,
  serializeCookie,
  shouldUseSecureCookie,
} from '../../../_lib/auth';
import { constantTimeEqualStrings } from '../../../_lib/crypto';
import { errorResponse, type Env } from '../../../_lib/env';

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

interface ExistingUserRow {
  id: number;
  role: string;
}

function clearOAuthStateCookie(request: Request): string {
  return serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
    maxAge: 0,
    path: '/',
    secure: shouldUseSecureCookie(request),
    httpOnly: true,
    sameSite: 'Lax',
  });
}

function withClearedState(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', clearOAuthStateCookie(request));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (!env.DB) {
    return withClearedState(errorResponse(503, 'Database binding unavailable'), request);
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return withClearedState(errorResponse(503, 'Google OAuth credentials are not configured'), request);
  }

  const reqUrl = new URL(request.url);
  const cookies = parseCookies(request);
  const rawStateCookie = cookies[OAUTH_STATE_COOKIE_NAME] ?? '';
  const sepIdx = rawStateCookie.indexOf('.');
  const storedState = sepIdx === -1 ? '' : rawStateCookie.slice(0, sepIdx);
  const storedNextKey = sepIdx === -1 ? 'root' : rawStateCookie.slice(sepIdx + 1);
  const nextPath = sanitizeNextPath(storedNextKey === 'admin' ? '/admin' : '/');

  // User cancelled consent on Google screen
  if (reqUrl.searchParams.get('error')) {
    const headers = new Headers({
      Location: nextPath,
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', clearOAuthStateCookie(request));
    return new Response(null, { status: 302, headers });
  }

  const code = reqUrl.searchParams.get('code')?.trim() ?? '';
  const state = reqUrl.searchParams.get('state')?.trim() ?? '';
  if (!code || !state) {
    return withClearedState(errorResponse(400, 'Missing OAuth code or state parameter'), request);
  }
  if (!storedState) {
    return withClearedState(
      errorResponse(400, 'OAuth state cookie missing — retry sign-in from the same tab'),
      request
    );
  }

  const stateMatches = await constantTimeEqualStrings(storedState, state);
  if (!stateMatches) {
    return withClearedState(errorResponse(400, 'Invalid OAuth state'), request);
  }

  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as GoogleTokenResponse;
  if (!tokenRes.ok || !tokenData.access_token) {
    return withClearedState(
      errorResponse(
        502,
        `Google token exchange failed: ${tokenData.error_description || tokenData.error || tokenRes.status}`
      ),
      request
    );
  }

  const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const userInfo = (await userInfoRes.json().catch(() => ({}))) as GoogleUserInfo;
  if (!userInfoRes.ok || typeof userInfo.sub !== 'string' || !userInfo.sub.trim()) {
    return withClearedState(errorResponse(502, 'Unable to read Google profile'), request);
  }

  const googleSub = userInfo.sub.trim();
  const email =
    typeof userInfo.email === 'string' && userInfo.email.trim().length > 0
      ? userInfo.email.trim().toLowerCase()
      : null;
  const emailVerified = userInfo.email_verified === true;
  const displayName =
    typeof userInfo.name === 'string' && userInfo.name.trim().length > 0
      ? userInfo.name.trim().slice(0, 80)
      : email
        ? email.split('@')[0].slice(0, 80)
        : 'Linux user';
  const avatarUrl =
    typeof userInfo.picture === 'string' && userInfo.picture.trim().startsWith('https://')
      ? userInfo.picture.trim().slice(0, 512)
      : null;

  const promoteAdmin = emailVerified && isAdminEmail(email, env.ADMIN_EMAILS);
  const nowIso = new Date().toISOString();

  const existing = await env.DB.prepare(
    `SELECT id, role FROM users WHERE google_sub = ? LIMIT 1`
  )
    .bind(googleSub)
    .first<ExistingUserRow>();

  let userId: number;
  if (existing) {
    const nextRole = promoteAdmin ? 'admin' : existing.role === 'admin' ? 'admin' : 'user';
    await env.DB.prepare(
      `UPDATE users
       SET email = ?, display_name = ?, avatar_url = ?, role = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(email, displayName, avatarUrl, nextRole, nowIso, existing.id)
      .run();
    userId = existing.id;
  } else {
    const preInvited =
      emailVerified && email
        ? await env.DB.prepare(
            `SELECT id, role FROM users WHERE google_sub IS NULL AND LOWER(email) = ? LIMIT 1`
          )
            .bind(email)
            .first<ExistingUserRow>()
        : null;

    if (preInvited) {
      const nextRole =
        promoteAdmin || preInvited.role === 'admin' ? 'admin' : 'user';
      await env.DB.prepare(
        `UPDATE users
         SET google_sub = ?, email = ?, display_name = ?, avatar_url = ?, role = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(googleSub, email, displayName, avatarUrl, nextRole, nowIso, preInvited.id)
        .run();
      userId = preInvited.id;
    } else {
      const initialRole = promoteAdmin ? 'admin' : 'user';
      const inserted = await env.DB.prepare(
        `INSERT INTO users (google_sub, email, display_name, avatar_url, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         RETURNING id`
      )
        .bind(googleSub, email, displayName, avatarUrl, initialRole, nowIso, nowIso)
        .first<{ id: number }>();

      if (!inserted) {
        return withClearedState(errorResponse(500, 'Failed to create user record'), request);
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
  headers.append('Set-Cookie', clearOAuthStateCookie(request));

  return new Response(null, { status: 302, headers });
};
