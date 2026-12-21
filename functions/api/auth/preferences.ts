import {
  formatPublicUser,
  getSessionUser,
  isValidDistro,
  type PreferredDistro,
} from '../../_lib/auth';
import { errorResponse, isValidSlug, jsonResponse, type Env } from '../../_lib/env';
import { assertSameOriginRequest } from '../../_lib/validation';

interface PreferencesPatchBody {
  preferred_distro?: unknown;
  saved_slugs?: unknown;
}

const MAX_SAVED_SLUGS = 100;

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const csrfError = assertSameOriginRequest(request);
  if (csrfError) return csrfError;

  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse(401, 'Authentication required');
  }

  let body: PreferencesPatchBody;
  try {
    body = (await request.json()) as PreferencesPatchBody;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  let nextDistro: PreferredDistro = user.preferredDistro;
  if (body.preferred_distro !== undefined) {
    if (!isValidDistro(body.preferred_distro)) {
      return errorResponse(400, 'preferred_distro must be one of: apt, pacman, dnf, apk');
    }
    nextDistro = body.preferred_distro;
  }

  let nextSavedSlugs: string[] = user.savedSlugs;
  if (body.saved_slugs !== undefined) {
    if (!Array.isArray(body.saved_slugs)) {
      return errorResponse(400, 'saved_slugs must be an array of package slugs');
    }

    const candidateSlugs = Array.from(
      new Set(
        body.saved_slugs
          .filter((item): item is string => typeof item === 'string')
          .map((slug) => slug.trim().toLowerCase())
          .filter((slug) => isValidSlug(slug))
      )
    ).slice(0, MAX_SAVED_SLUGS);

    if (candidateSlugs.length === 0) {
      nextSavedSlugs = [];
    } else {
      const placeholders = candidateSlugs.map(() => '?').join(', ');
      const existingRows = await env.DB.prepare(
        `SELECT slug FROM packages WHERE slug IN (${placeholders})`
      )
        .bind(...candidateSlugs)
        .all<{ slug: string }>();

      const validInDb = new Set((existingRows.results ?? []).map((r) => r.slug));
      nextSavedSlugs = candidateSlugs.filter((slug) => validInDb.has(slug));
    }
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE users
     SET preferred_distro = ?, saved_slugs_json = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(nextDistro, JSON.stringify(nextSavedSlugs), nowIso, user.id)
    .run();

  return jsonResponse(
    {
      user: formatPublicUser({
        ...user,
        preferredDistro: nextDistro,
        savedSlugs: nextSavedSlugs,
      }),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
