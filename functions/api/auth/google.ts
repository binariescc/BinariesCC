import {
  generateRandomToken,
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_MAX_AGE_SEC,
  sanitizeNextPath,
  serializeCookie,
  shouldUseSecureCookie,
} from '../../_lib/auth';
import { errorResponse, type Env } from '../../_lib/env';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    return errorResponse(503, 'GOOGLE_CLIENT_ID is not configured');
  }

  const reqUrl = new URL(request.url);
  const next = sanitizeNextPath(reqUrl.searchParams.get('next'));
  const state = generateRandomToken(32);
  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', clientId);
  googleAuthUrl.searchParams.set('redirect_uri', redirectUri);
  googleAuthUrl.searchParams.set('response_type', 'code');
  // Strictly identity scopes only — never request drive.file from end users
  googleAuthUrl.searchParams.set('scope', 'openid email profile');
  googleAuthUrl.searchParams.set('state', state);
  googleAuthUrl.searchParams.set('prompt', 'select_account');

  const nextKey = next === '/admin' ? 'admin' : 'root';
  const stateCookie = serializeCookie(
    OAUTH_STATE_COOKIE_NAME,
    `${state}.${nextKey}`,
    {
      maxAge: OAUTH_STATE_MAX_AGE_SEC,
      path: '/',
      secure: shouldUseSecureCookie(request),
      httpOnly: true,
      sameSite: 'Lax',
    }
  );

  return new Response(null, {
    status: 302,
    headers: {
      Location: googleAuthUrl.toString(),
      'Set-Cookie': stateCookie,
      'Cache-Control': 'no-store',
    },
  });
};
