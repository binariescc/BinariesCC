import { isAdminEmail, parseSavedSlugsJson } from '../../_lib/auth';
import { errorResponse, jsonResponse, type Env } from '../../_lib/env';

type AuthProvider = 'google' | 'github';

interface AdminUserRow {
  id: number;
  google_sub: string | null;
  github_id: number | null;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  role: string;
  preferred_distro: string;
  saved_slugs_json: string;
  created_at: string;
  updated_at: string;
  active_sessions: number;
}

interface AdminAuthContext {
  mode?: string;
  email?: string;
  userId?: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function formatAdminUser(
  row: AdminUserRow,
  auth: AdminAuthContext | undefined,
  env: Env
) {
  const providers: AuthProvider[] = [];
  if (row.google_sub) providers.push('google');
  if (row.github_id !== null && row.github_id !== undefined) providers.push('github');

  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    avatar_url: row.avatar_url,
    role: row.role === 'admin' ? 'admin' : 'user',
    preferred_distro: row.preferred_distro,
    saved_count: parseSavedSlugsJson(row.saved_slugs_json).length,
    providers,
    pending_invite: providers.length === 0,
    is_self: typeof auth?.userId === 'number' && auth.userId === row.id,
    is_env_admin: isAdminEmail(row.email, env.ADMIN_EMAILS),
    active_sessions: Number(row.active_sessions) || 0,
    created_at: row.created_at,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ env, data }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const nowIso = new Date().toISOString();
  const result = await env.DB.prepare(
    `SELECT
       u.id,
       u.google_sub,
       u.github_id,
       u.email,
       u.display_name,
       u.avatar_url,
       u.role,
       u.preferred_distro,
       u.saved_slugs_json,
       u.created_at,
       u.updated_at,
       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions
     FROM users u
     ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at DESC
     LIMIT 100`
  )
    .bind(nowIso)
    .all<AdminUserRow>();

  const auth = data.adminAuth as AdminAuthContext | undefined;
  const users = (result.results ?? []).map((row) => formatAdminUser(row, auth, env));

  return jsonResponse({ users }, { headers: { 'Cache-Control': 'no-store' } });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  let body: { email?: unknown };
  try {
    body = (await request.json()) as { email?: unknown };
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 160) : '';
  if (!email || !EMAIL_RE.test(email)) {
    return errorResponse(400, 'Укажите корректный email для назначения администратора');
  }

  const nowIso = new Date().toISOString();
  const existing = await env.DB.prepare(
    `SELECT id, role FROM users WHERE LOWER(email) = ? LIMIT 1`
  )
    .bind(email)
    .first<{ id: number; role: string }>();

  if (existing) {
    if (existing.role === 'admin') {
      return jsonResponse(
        { ok: true, action: 'already_admin', id: existing.id, email },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    await env.DB.prepare(
      `UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?`
    )
      .bind(nowIso, existing.id)
      .run();

    return jsonResponse(
      { ok: true, action: 'promoted', id: existing.id, email },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const displayName = email.split('@')[0].slice(0, 80) || email;
  const inserted = await env.DB.prepare(
    `INSERT INTO users (email, display_name, role, created_at, updated_at)
     VALUES (?, ?, 'admin', ?, ?)
     RETURNING id`
  )
    .bind(email, displayName, nowIso, nowIso)
    .first<{ id: number }>();

  if (!inserted) {
    return errorResponse(500, 'Не удалось добавить администратора');
  }

  return jsonResponse(
    { ok: true, action: 'invited', id: inserted.id, email },
    { status: 201, headers: { 'Cache-Control': 'no-store' } }
  );
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, data }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  let body: { user_id?: unknown; role?: unknown };
  try {
    body = (await request.json()) as { user_id?: unknown; role?: unknown };
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const userId =
    typeof body.user_id === 'number' && Number.isInteger(body.user_id) && body.user_id > 0
      ? body.user_id
      : 0;
  const nextRole = body.role === 'admin' || body.role === 'user' ? body.role : null;

  if (!userId || !nextRole) {
    return errorResponse(400, 'Некорректные user_id или role');
  }

  const auth = data.adminAuth as AdminAuthContext | undefined;
  if (typeof auth?.userId === 'number' && auth.userId === userId && nextRole === 'user') {
    return errorResponse(400, 'Нельзя снять права администратора с самого себя');
  }

  const target = await env.DB.prepare(
    `SELECT id, email, role FROM users WHERE id = ? LIMIT 1`
  )
    .bind(userId)
    .first<{ id: number; email: string | null; role: string }>();

  if (!target) {
    return errorResponse(404, 'Пользователь не найден');
  }

  if (nextRole === 'user' && isAdminEmail(target.email, env.ADMIN_EMAILS)) {
    return errorResponse(400, 'Владелец из ADMIN_EMAILS защищён от снятия прав');
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`)
    .bind(nextRole, nowIso, userId)
    .run();

  return jsonResponse(
    { ok: true, id: userId, role: nextRole },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  let userId = 0;
  const urlId = Number(new URL(request.url).searchParams.get('id'));
  if (Number.isInteger(urlId) && urlId > 0) {
    userId = urlId;
  } else {
    try {
      const body = (await request.json()) as { user_id?: unknown };
      if (typeof body.user_id === 'number' && Number.isInteger(body.user_id) && body.user_id > 0) {
        userId = body.user_id;
      }
    } catch {
      // Handled below
    }
  }

  if (!userId) {
    return errorResponse(400, 'Требуется корректный user_id');
  }

  const target = await env.DB.prepare(
    `SELECT id, google_sub, github_id FROM users WHERE id = ? LIMIT 1`
  )
    .bind(userId)
    .first<{ id: number; google_sub: string | null; github_id: number | null }>();

  if (!target) {
    return errorResponse(404, 'Запись не найдена');
  }
  if (target.google_sub !== null || target.github_id !== null) {
    return errorResponse(400, 'Активного пользователя нельзя удалить — можно только снять роль admin');
  }

  await env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(userId).run();
  return jsonResponse({ ok: true, id: userId }, { headers: { 'Cache-Control': 'no-store' } });
};
