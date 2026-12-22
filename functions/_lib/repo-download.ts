import { errorResponse, type Env } from './env.ts';
import { resolveVkDocUrl } from './vk.ts';

export interface DownloadableArtifactRow {
  package_slug: string;
  vk_doc: string | null;
  mirror_url: string | null;
}

export function safeParseStringList(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export function safeParseRepoMeta(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export async function redirectArtifactDownload<P extends string>(
  context: EventContext<Env, P, Record<string, unknown>>,
  row: DownloadableArtifactRow | null,
  isHead: boolean
): Promise<Response> {
  if (!row) {
    return new Response('Package not found', { status: 404 });
  }

  let targetUrl: string | null = null;
  if (row.mirror_url && row.mirror_url.startsWith('https://')) {
    targetUrl = row.mirror_url;
  }
  if (!targetUrl && row.vk_doc) {
    targetUrl = await resolveVkDocUrl(row.vk_doc, context.env, (p) => context.waitUntil(p));
  }

  if (!targetUrl) {
    return errorResponse(502, 'Unable to resolve package download URL');
  }

  if (!isHead && context.env.DB) {
    context.waitUntil(
      context.env.DB.prepare(
        `UPDATE packages SET downloads_count = downloads_count + 1 WHERE slug = ?`
      )
        .bind(row.package_slug)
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
