import { formatPublicUser, getSessionUser } from '../../_lib/auth';
import { jsonResponse, type Env } from '../../_lib/env';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const user = await getSessionUser(request, env);
  return jsonResponse(
    { user: user ? formatPublicUser(user) : null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
