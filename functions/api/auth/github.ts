import {
  buildOAuthStateCookie,
  generateRandomToken,
  sanitizeNextPath,
} from '../../_lib/auth';
import { errorResponse, type Env } from '../../_lib/env';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const clientId = env.GITHUB_OAUTH_CLIENT_ID?.trim();
  if (!clientId) {
    return errorResponse(503, 'GITHUB_OAUTH_CLIENT_ID is not configured');
  }

  const reqUrl = new URL(request.url);
  const next = sanitizeNextPath(reqUrl.searchParams.get('next'));
  const state = generateRandomToken(32);
  const redirectUri = `${reqUrl.origin}/api/auth/github/callback`;

  const githubAuthUrl = new URL('https://github.com/login/oauth/authorize');
  githubAuthUrl.searchParams.set('client_id', clientId);
  githubAuthUrl.searchParams.set('redirect_uri', redirectUri);
  // Minimal identity scopes only — read basic profile and verified email
  githubAuthUrl.searchParams.set('scope', 'read:user user:email');
  githubAuthUrl.searchParams.set('state', state);

  const stateCookie = buildOAuthStateCookie(request, 'github', state, next);

  return new Response(null, {
    status: 302,
    headers: {
      Location: githubAuthUrl.toString(),
      'Set-Cookie': stateCookie,
      'Cache-Control': 'no-store',
    },
  });
};
