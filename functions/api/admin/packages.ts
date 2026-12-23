import {
  errorResponse,
  formatBytes,
  isValidSlug,
  jsonResponse,
  type Env,
} from '../../_lib/env';
import {
  VALID_ARCH,
  VALID_CATEGORIES,
  VALID_LIBC,
  VERSION_RE,
  isSafeIconUrl,
  readTrimmed,
} from '../../_lib/validation';

interface PackageRow {
  slug: string;
  name: string;
  version: string;
  category: string;
  short_label: string;
  tagline: string;
  description: string;
  license: string;
  arch_json: string;
  libc: string;
  size: string;
  sha256: string;
  icon_url: string;
  clip_square: number;
  build_options_json: string;
  updated_at: string;
  downloads_count: number;
}

interface ArtifactRow {
  package_slug: string;
  format: string;
  arch: string;
  filename: string;
  size_bytes: number;
  sha256: string;
  vk_doc: string | null;
  mirror_url: string | null;
}

interface PackagePatchBody {
  slug?: unknown;
  name?: unknown;
  version?: unknown;
  category?: unknown;
  short_label?: unknown;
  tagline?: unknown;
  description?: unknown;
  license?: unknown;
  arch?: unknown;
  libc?: unknown;
  icon_url?: unknown;
  clip_square?: unknown;
}

function parseArchJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const clean = parsed.filter((item): item is string => typeof item === 'string' && VALID_ARCH.has(item));
      if (clean.length > 0) return clean;
    }
  } catch {
    // fallback below
  }
  return ['x86_64'];
}

interface BuildOptionsPayload {
  bin_path?: string;
  deps_json?: string;
  install_dir?: string;
  arch_deps?: string;
  source_url?: string;
}

function parseBuildOptions(raw: string | null | undefined): BuildOptionsPayload {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const rec = parsed as Record<string, unknown>;
    const out: BuildOptionsPayload = {};
    if (typeof rec.bin_path === 'string' && rec.bin_path.trim()) out.bin_path = rec.bin_path.trim();
    if (typeof rec.deps_json === 'string' && rec.deps_json.trim()) out.deps_json = rec.deps_json.trim();
    if (typeof rec.install_dir === 'string' && rec.install_dir.trim()) out.install_dir = rec.install_dir.trim();
    if (typeof rec.arch_deps === 'string' && rec.arch_deps.trim()) out.arch_deps = rec.arch_deps.trim();
    if (typeof rec.source_url === 'string' && rec.source_url.trim()) out.source_url = rec.source_url.trim();
    return out;
  } catch {
    return {};
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const [pkgRes, artRes] = await Promise.all([
    env.DB.prepare(
      `SELECT slug, name, version, category, short_label, tagline, description, license,
              arch_json, libc, size, sha256, icon_url, clip_square, build_options_json,
              updated_at, downloads_count
       FROM packages
       ORDER BY updated_at DESC, slug ASC`
    ).all<PackageRow>(),
    env.DB.prepare(
      `SELECT package_slug, format, arch, filename, size_bytes, sha256, vk_doc, mirror_url
       FROM artifacts
       ORDER BY package_slug ASC, format ASC, arch ASC`
    ).all<ArtifactRow>(),
  ]);

  const artifactsBySlug = new Map<string, ArtifactRow[]>();
  for (const art of artRes.results ?? []) {
    const list = artifactsBySlug.get(art.package_slug) ?? [];
    list.push(art);
    artifactsBySlug.set(art.package_slug, list);
  }

  const packages = (pkgRes.results ?? []).map((row) => {
    const arts = (artifactsBySlug.get(row.slug) ?? []).map((a) => ({
      format: a.format,
      arch: a.arch || 'x86_64',
      filename: a.filename,
      size_bytes: a.size_bytes,
      size: formatBytes(a.size_bytes),
      sha256: a.sha256,
      has_vk_doc: Boolean(a.vk_doc),
      mirror_url: a.mirror_url,
    }));

    return {
      slug: row.slug,
      name: row.name,
      version: row.version,
      category: row.category,
      short_label: row.short_label,
      tagline: row.tagline,
      description: row.description,
      license: row.license,
      arch: parseArchJson(row.arch_json),
      libc: row.libc,
      size: row.size,
      sha256: row.sha256,
      icon_url: row.icon_url,
      clip_square: Boolean(row.clip_square),
      build_options: parseBuildOptions(row.build_options_json),
      updated_at: row.updated_at,
      downloads_count: Number(row.downloads_count) || 0,
      artifacts: arts,
    };
  });

  return jsonResponse({ packages }, { headers: { 'Cache-Control': 'no-store' } });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  let body: PackagePatchBody;
  try {
    body = (await request.json()) as PackagePatchBody;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const slug = readTrimmed(body.slug, 64).toLowerCase();
  if (!isValidSlug(slug)) {
    return errorResponse(400, 'Некорректный slug пакета');
  }

  const existing = await env.DB.prepare(`SELECT slug, icon_url FROM packages WHERE slug = ? LIMIT 1`)
    .bind(slug)
    .first<{ slug: string; icon_url: string }>();

  if (!existing) {
    return errorResponse(404, 'Пакет не найден');
  }

  const name = readTrimmed(body.name, 80);
  const version = readTrimmed(body.version, 48);
  const category = readTrimmed(body.category, 16);
  const shortLabel = readTrimmed(body.short_label, 60);
  const tagline = readTrimmed(body.tagline, 160);
  const description = readTrimmed(body.description, 2000);
  const license = readTrimmed(body.license, 64) || 'MIT';
  const libc = readTrimmed(body.libc, 16);
  const iconUrl = readTrimmed(body.icon_url, 512) || existing.icon_url;
  const clipSquare = body.clip_square === true ? 1 : 0;

  let archList: string[] = ['x86_64'];
  if (Array.isArray(body.arch)) {
    const clean = body.arch.filter((a): a is string => typeof a === 'string' && VALID_ARCH.has(a));
    if (clean.length > 0) archList = Array.from(new Set(clean));
  } else if (typeof body.arch === 'string' && VALID_ARCH.has(body.arch.trim())) {
    archList = [body.arch.trim()];
  }

  if (!name) return errorResponse(400, 'Название пакета обязательно');
  if (!VERSION_RE.test(version)) return errorResponse(400, 'Некорректный формат версии');
  if (!VALID_CATEGORIES.has(category)) return errorResponse(400, 'Некорректная категория');
  if (!shortLabel) return errorResponse(400, 'Короткая подпись обязательна');
  if (!tagline) return errorResponse(400, 'Tagline обязателен');
  if (!description) return errorResponse(400, 'Описание обязательно');
  if (!VALID_LIBC.has(libc)) return errorResponse(400, 'Некорректный рантайм (libc)');
  if (!isSafeIconUrl(iconUrl)) {
    return errorResponse(400, 'icon_url должен начинаться с /icons/ или https://');
  }

  const updatedAt = new Date().toISOString().slice(0, 10);

  await env.DB.prepare(
    `UPDATE packages
     SET name = ?,
         version = ?,
         category = ?,
         short_label = ?,
         tagline = ?,
         description = ?,
         license = ?,
         arch_json = ?,
         libc = ?,
         icon_url = ?,
         clip_square = ?,
         updated_at = ?
     WHERE slug = ?`
  )
    .bind(
      name,
      version,
      category,
      shortLabel,
      tagline,
      description,
      license,
      JSON.stringify(archList),
      libc,
      iconUrl,
      clipSquare,
      updatedAt,
      slug
    )
    .run();

  return jsonResponse({ ok: true, slug, updated_at: updatedAt }, { headers: { 'Cache-Control': 'no-store' } });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  let slug = readTrimmed(new URL(request.url).searchParams.get('slug'), 64).toLowerCase();
  if (!slug) {
    try {
      const body = (await request.json()) as { slug?: unknown };
      slug = readTrimmed(body.slug, 64).toLowerCase();
    } catch {
      // handled below
    }
  }

  if (!isValidSlug(slug)) {
    return errorResponse(400, 'Некорректный slug пакета');
  }

  const existing = await env.DB.prepare(`SELECT slug FROM packages WHERE slug = ? LIMIT 1`)
    .bind(slug)
    .first<{ slug: string }>();

  if (!existing) {
    return errorResponse(404, 'Пакет не найден');
  }

  await env.DB.batch([
    env.DB.prepare(`DELETE FROM artifacts WHERE package_slug = ?`).bind(slug),
    env.DB.prepare(`DELETE FROM packages WHERE slug = ?`).bind(slug),
  ]);

  return jsonResponse({ ok: true, slug }, { headers: { 'Cache-Control': 'no-store' } });
};
