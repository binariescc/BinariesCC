import { clearSessionCookie, getSessionUser } from '../../_lib/auth';
import { errorResponse, jsonResponse, type Env } from '../../_lib/env';
import { assertSameOriginRequest } from '../../_lib/validation';

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const csrfError = assertSameOriginRequest(request);
  if (csrfError) return csrfError;

  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse(401, 'Authentication required');
  }

  await env.DB.batch([
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(user.id),
  ]);

  return jsonResponse(
    { ok: true },
    {
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': clearSessionCookie(request),
      },
    }
  );
};
