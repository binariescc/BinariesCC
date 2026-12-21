import { clearSessionCookie, deleteSessionFromRequest } from '../../_lib/auth';
import { jsonResponse, type Env } from '../../_lib/env';
import { assertSameOriginRequest } from '../../_lib/validation';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfError = assertSameOriginRequest(request);
  if (csrfError) return csrfError;

  await deleteSessionFromRequest(request, env);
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
