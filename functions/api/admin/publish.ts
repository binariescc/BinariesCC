import { errorResponse, isValidSlug, jsonResponse, type Env } from '../../_lib/env';

const VALID_CATEGORIES = new Set(['apps', 'games', 'dev', 'cli']);
const VALID_ARCH = new Set(['x86_64', 'aarch64']);
const VALID_LIBC = new Set(['glibc', 'musl', 'static', 'appimage']);
const VALID_SOURCE_TYPES = new Set(['gdrive', 'url']);
const VERSION_RE = /^[0-9A-Za-z._+-]{1,48}$/;
const GDRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const INSTALL_DIR_RE = /^\/opt(?:\/[A-Za-z0-9._-]+)+$/;
const ARCH_DEPS_RE = /^[A-Za-z0-9._+@-]+(?: +[A-Za-z0-9._+@-]+)*$/;

interface PublishBody {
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
  source_type?: unknown;
  source_ref?: unknown;
  bin_path?: unknown;
  deps_json?: unknown;
  icon_url?: unknown;
  install_dir?: unknown;
  arch_deps?: unknown;
}

function readTrimmed(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isValidDepsJson(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.every((item) => typeof item === 'string' && item.trim().length > 0);
    }
    if (parsed && typeof parsed === 'object') {
      return Object.values(parsed as Record<string, unknown>).every(
        (val) =>
          Array.isArray(val) &&
          val.every((item) => typeof item === 'string' && item.trim().length > 0)
      );
    }
    return false;
  } catch {
    return false;
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }
  if (!env.GH_PAT) {
    return errorResponse(503, 'GH_PAT is not configured');
  }

  let body: PublishBody;
  try {
    body = (await request.json()) as PublishBody;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const slug = readTrimmed(body.slug, 64).toLowerCase();
  const name = readTrimmed(body.name, 80);
  const version = readTrimmed(body.version, 48);
  const category = readTrimmed(body.category, 16);
  const shortLabel = readTrimmed(body.short_label, 60);
  const tagline = readTrimmed(body.tagline, 160);
  const description = readTrimmed(body.description, 2000);
  const license = readTrimmed(body.license, 64) || 'MIT';
  const arch = readTrimmed(body.arch, 16) || 'x86_64';
  const libc = readTrimmed(body.libc, 16) || 'glibc';
  const sourceType = readTrimmed(body.source_type, 16);
  const sourceRef = readTrimmed(body.source_ref, 2048);
  const binPath = readTrimmed(body.bin_path, 256);
  const depsJson = readTrimmed(body.deps_json, 2048);
  const iconUrl = readTrimmed(body.icon_url, 512);
  const installDir = readTrimmed(body.install_dir, 256);
  const archDeps = readTrimmed(body.arch_deps, 256);

  if (!isValidSlug(slug)) {
    return errorResponse(400, 'Invalid slug: lowercase letters, digits, and hyphens only');
  }
  if (!name) return errorResponse(400, 'Package name is required');
  if (!VERSION_RE.test(version)) {
    return errorResponse(400, 'Invalid version format');
  }
  if (!VALID_CATEGORIES.has(category)) {
    return errorResponse(400, 'Category must be one of: apps, games, dev, cli');
  }
  if (!shortLabel) return errorResponse(400, 'short_label is required');
  if (!tagline) return errorResponse(400, 'tagline is required');
  if (!description) return errorResponse(400, 'description is required');
  if (!VALID_ARCH.has(arch)) {
    return errorResponse(400, 'arch must be x86_64 or aarch64');
  }
  if (!VALID_LIBC.has(libc)) {
    return errorResponse(400, 'libc must be one of: glibc, musl, static, appimage');
  }
  if (!VALID_SOURCE_TYPES.has(sourceType)) {
    return errorResponse(400, 'source_type must be gdrive or url');
  }

  if (sourceType === 'gdrive') {
    if (!GDRIVE_ID_RE.test(sourceRef)) {
      return errorResponse(400, 'Invalid Google Drive fileId in source_ref');
    }
  } else if (!isSafeHttpsUrl(sourceRef)) {
    return errorResponse(400, 'source_ref must be a public https:// URL');
  }

  if (binPath && (binPath.startsWith('/') || binPath.includes('..') || binPath.includes('\0'))) {
    return errorResponse(400, 'bin_path must be a clean relative path');
  }
  if (!isValidDepsJson(depsJson)) {
    return errorResponse(400, 'deps_json must be a valid JSON array of strings or object of string arrays');
  }
  if (iconUrl && !iconUrl.startsWith('/icons/') && !isSafeHttpsUrl(iconUrl)) {
    return errorResponse(400, 'icon_url must start with /icons/ or https://');
  }
  if (
    installDir &&
    (!INSTALL_DIR_RE.test(installDir) ||
      installDir.split('/').some((seg) => seg === '.' || seg === '..'))
  ) {
    return errorResponse(400, 'install_dir must be an absolute path under /opt with clean segments');
  }
  if (archDeps && !ARCH_DEPS_RE.test(archDeps)) {
    return errorResponse(400, 'arch_deps must be space-separated package names');
  }

  // Auto-increment Arch pkgrel when rebuilding the exact same (slug, version, arch)
  const existingRel = await env.DB.prepare(
    `SELECT p.version, a.pkgrel
     FROM packages p
     JOIN artifacts a ON a.package_slug = p.slug
     WHERE p.slug = ? AND a.format = 'arch' AND a.arch = ?
     LIMIT 1`
  )
    .bind(slug, arch)
    .first<{ version: string; pkgrel: number }>();

  const nextPkgrel =
    existingRel && existingRel.version === version && existingRel.pkgrel >= 1
      ? existingRel.pkgrel + 1
      : 1;

  const jobId = crypto.randomUUID();

  await env.DB.prepare(
    `INSERT INTO build_jobs (job_id, slug, version, status)
     VALUES (?, ?, ?, 'queued')`
  )
    .bind(jobId, slug, version)
    .run();

  const repo = (env.GH_BUILDER_REPO || 'binariescc/binariescc-builder').trim();
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/repack.yml/dispatches`;

  const ghPayload = {
    ref: 'main',
    inputs: {
      job_id: jobId,
      slug,
      name,
      version,
      pkgrel: String(nextPkgrel),
      category,
      short_label: shortLabel,
      tagline,
      description,
      license,
      arch,
      libc,
      source_type: sourceType,
      source_ref: sourceRef,
      bin_path: binPath,
      deps_json: depsJson,
      icon_url: iconUrl,
      install_dir: installDir,
      arch_deps: archDeps,
    },
  };

  let dispatchOk = false;
  let dispatchErr = '';

  try {
    const ghRes = await fetch(dispatchUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_PAT}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'binaries-cc-admin/1.0',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(ghPayload),
    });

    if (ghRes.ok) {
      dispatchOk = true;
    } else {
      const bodyText = await ghRes.text().catch(() => '');
      dispatchErr = `GitHub workflow_dispatch failed (${ghRes.status}): ${bodyText.slice(0, 280)}`;
    }
  } catch (err) {
    dispatchErr = `GitHub dispatch network error: ${err instanceof Error ? err.message : 'unknown'}`;
  }

  if (!dispatchOk) {
    await env.DB.prepare(
      `UPDATE build_jobs
       SET status = 'failed',
           error_message = ?,
           finished_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE job_id = ?`
    )
      .bind(dispatchErr, jobId)
      .run();

    return errorResponse(502, dispatchErr);
  }

  return jsonResponse(
    {
      ok: true,
      job_id: jobId,
      slug,
      version,
      status: 'queued',
    },
    { status: 202, headers: { 'Cache-Control': 'no-store' } }
  );
};
