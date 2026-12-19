import { errorResponse, isArtifactFormat, isValidSlug, type Env } from '../../_lib/env';
import { parseVkDocRef, resolveVkDocUrl, streamChunkedVkArtifact } from '../../_lib/vk';

interface ArtifactRow {
  filename: string;
  size_bytes: number;
  vk_doc: string | null;
  mirror_url: string | null;
}

function bumpDownloadCount(context: EventContext<Env, 'slug' | 'format', Record<string, unknown>>, slug: string) {
  context.waitUntil(
    context.env.DB.prepare(
      'UPDATE packages SET downloads_count = downloads_count + 1 WHERE slug = ?'
    )
      .bind(slug)
      .run()
      .catch(() => {})
  );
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
        `SELECT filename, size_bytes, vk_doc, mirror_url FROM artifacts
         WHERE package_slug = ? AND format = ? AND arch = ?
         LIMIT 1`
      )
        .bind(slug, format, filterArch)
        .first<ArtifactRow>()
    : await context.env.DB.prepare(
        `SELECT filename, size_bytes, vk_doc, mirror_url FROM artifacts
         WHERE package_slug = ? AND format = ?
         ORDER BY CASE WHEN arch = 'x86_64' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 1`
      )
        .bind(slug, format)
        .first<ArtifactRow>();

  if (!row) {
    return errorResponse(404, 'Artifact not found');
  }

  const parsedVk = parseVkDocRef(row.vk_doc);

  // Large chunked VK Docs artifact -> stream concatenated bytes directly with full Range support
  if (parsedVk?.kind === 'chunked') {
    const streamed = await streamChunkedVkArtifact({
      request: context.request,
      env: context.env,
      waitUntil: (p) => context.waitUntil(p),
      ref: parsedVk,
      totalSize: Number(row.size_bytes) || 0,
      filename: row.filename,
      isHead,
      contentType: row.filename.endsWith('.zst') ? 'application/zstd' : 'application/octet-stream',
    });

    if (streamed) {
      if (streamed.shouldCountDownload) {
        bumpDownloadCount(context, slug);
      }
      return streamed.response;
    }
  }

  let targetUrl: string | null = null;
  if (parsedVk?.kind === 'single' && row.vk_doc) {
    targetUrl = await resolveVkDocUrl(row.vk_doc, context.env, (p) => context.waitUntil(p));
  }
  if (!targetUrl && row.mirror_url && row.mirror_url.startsWith('https://')) {
    targetUrl = row.mirror_url;
  }

  if (!targetUrl) {
    return errorResponse(502, 'Unable to resolve artifact download URL');
  }

  if (!isHead) {
    bumpDownloadCount(context, slug);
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
