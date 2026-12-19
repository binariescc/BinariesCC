import { errorResponse, isArtifactFormat, isValidSlug, type Env } from '../../_lib/env';
import { resolveVkDocUrl } from '../../_lib/vk';

interface ArtifactRow {
  vk_doc: string | null;
  mirror_url: string | null;
}

async function handleDownload(
  context: EventContext<Env, 'slug' | 'format', Record<string, unknown>>,
  isHead: boolean
): Promise<Response> {
  const slug = String(context.params.slug ?? '').trim();
  const format = String(context.params.format ?? '').trim();

  if (!isValidSlug(slug) || !isArtifactFormat(format)) {
    return errorResponse(404, 'Artifact not found');
  }

  const reqArch = new URL(context.request.url).searchParams.get('arch')?.trim() ?? '';
  const filterArch = reqArch === 'x86_64' || reqArch === 'aarch64' ? reqArch : null;

  const row = filterArch
    ? await context.env.DB.prepare(
        `SELECT vk_doc, mirror_url FROM artifacts
         WHERE package_slug = ? AND format = ? AND arch = ?
         LIMIT 1`
      )
        .bind(slug, format, filterArch)
        .first<ArtifactRow>()
    : await context.env.DB.prepare(
        `SELECT vk_doc, mirror_url FROM artifacts
         WHERE package_slug = ? AND format = ?
         ORDER BY CASE WHEN arch = 'x86_64' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 1`
      )
        .bind(slug, format)
        .first<ArtifactRow>();

  if (!row) {
    return errorResponse(404, 'Artifact not found');
  }

  let targetUrl: string | null = null;
  if (row.vk_doc) {
    targetUrl = await resolveVkDocUrl(row.vk_doc, context.env, (p) => context.waitUntil(p));
  }
  if (!targetUrl && row.mirror_url && row.mirror_url.startsWith('https://')) {
    targetUrl = row.mirror_url;
  }

  if (!targetUrl) {
    return errorResponse(502, 'Unable to resolve artifact download URL');
  }

  if (!isHead) {
    context.waitUntil(
      context.env.DB.prepare(
        'UPDATE packages SET downloads_count = downloads_count + 1 WHERE slug = ?'
      )
        .bind(slug)
        .run()
        .catch(() => {})
    );
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: targetUrl,
      'Cache-Control': 'no-store',
    },
  });
}

export const onRequestGet: PagesFunction<Env, 'slug' | 'format'> = (context) =>
  handleDownload(context, false);

export const onRequestHead: PagesFunction<Env, 'slug' | 'format'> = (context) =>
  handleDownload(context, true);
