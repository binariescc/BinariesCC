import { getSessionUser, isLocalhostRequest } from '../../_lib/auth';
import { constantTimeEqualStrings } from '../../_lib/crypto';
import { jsonResponse, type Env } from '../../_lib/env';
import { assertSameOriginRequest } from '../../_lib/validation';

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  const csrfError = assertSameOriginRequest(request);
  if (csrfError) return csrfError;

  // Primary path: OAuth session cookie in D1 (Google or GitHub) with role check
  const user = await getSessionUser(request, env);
  if (user) {
    if (user.role !== 'admin') {
      return jsonResponse(
        {
          error: 'Нет прав администратора (требуется роль admin)',
          auth_mode: 'oauth',
          role: user.role,
          email: user.email,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    context.data.adminAuth = {
      mode: 'oauth',
      email: user.email ?? '',
      userId: user.id,
    };
    return context.next();
  }

  // Local development fallback: strictly localhost / 127.0.0.1 only
  if (isLocalhostRequest(request)) {
    const localSecret = env.ADMIN_SECRET?.trim() || '';
    if (localSecret) {
      const providedSecret = request.headers.get('X-Admin-Secret')?.trim() || '';
      if (providedSecret && (await constantTimeEqualStrings(localSecret, providedSecret))) {
        context.data.adminAuth = { mode: 'local-secret', email: 'local-dev' };
        return context.next();
      }
      return jsonResponse(
        {
          error: 'Войдите через Google или GitHub, либо введите локальный X-Admin-Secret',
          auth_mode: 'oauth-or-local',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  return jsonResponse(
    { error: 'Требуется вход через Google или GitHub', auth_mode: 'oauth' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } }
  );
};
