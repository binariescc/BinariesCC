import { clearSessionCookie, deleteSessionFromRequest } from '../../_lib/auth';
import { jsonResponse, type Env } from '../../_lib/env';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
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
