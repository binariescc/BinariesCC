import { sha256Hex } from '../../_lib/auth.ts';
import {
  buildAptIndexBundle,
  mapArchToDeb,
  mapDebToDbArch,
  type AptPackageEntry,
  type DebArch,
} from '../../_lib/apt-repo.ts';
import { errorResponse, isValidSlug, type Env } from '../../_lib/env.ts';
import {
  redirectArtifactDownload,
  safeParseRepoMeta,
  safeParseStringList,
  type DownloadableArtifactRow,
} from '../../_lib/repo-download.ts';

interface DebArtifactRow {
  slug: string;
  version: string;
  category: string;
  tagline: string;
  description: string;
  arch: 'x86_64' | 'aarch64';
  filename: string;
  pkgrel: number;
  size_bytes: number;
  installed_size: number;
  build_date: number;
  packager: string;
  depends_json: string;
  repo_meta_json: string;
  sha256: string;
  created_at: string;
}

const VALID_DEB_ARCH = new Set<string>(['amd64', 'arm64']);
const SHA256_RE = /^[a-f0-9]{64}$/;
const SHA512_RE = /^[a-f0-9]{128}$/;

async function loadAptData(env: Env): Promise<{
  entriesByArch: Record<DebArch, AptPackageEntry[]>;
  stateFingerprint: string;
}> {
  const res = await env.DB.prepare(
    `SELECT p.slug, p.version, p.category, p.tagline, p.description,
            a.arch, a.filename, a.pkgrel, a.size_bytes, a.installed_size,
            a.build_date, a.packager, a.depends_json, a.repo_meta_json,
            a.sha256, a.created_at
     FROM artifacts a
     JOIN packages p ON p.slug = a.package_slug
     WHERE a.format = 'deb'
     ORDER BY p.slug ASC, a.arch ASC`
  ).all<DebArtifactRow>();

  const rows = res.results ?? [];
  const entriesByArch: Record<DebArch, AptPackageEntry[]> = { amd64: [], arm64: [] };

  for (const row of rows) {
    const meta = safeParseRepoMeta(row.repo_meta_json);
    const debArch = mapArchToDeb(row.arch);
    const installedKb =
      typeof meta.installed_kb === 'number' && meta.installed_kb > 0
        ? Math.floor(meta.installed_kb)
        : row.installed_size > 0
          ? Math.ceil(row.installed_size / 1024)
          : Math.ceil(row.size_bytes / 1024);

    entriesByArch[debArch].push({
      slug: row.slug,
      version: row.version,
      pkgrel: Number(row.pkgrel) || 1,
      category: row.category || 'apps',
      filename: row.filename,
      tagline: row.tagline || '',
      description: row.description || '',
      arch: debArch,
      sizeBytes: Number(row.size_bytes) || 0,
      installedKb,
      buildDate: Number(row.build_date) || 0,
      packager: row.packager || 'binaries.cc <maintainers@binaries.cc>',
      sha256: row.sha256,
      depends: safeParseStringList(row.depends_json),
      controlVersion: typeof meta.control_version === 'string' ? meta.control_version : undefined,
    });
  }

  const stateFingerprint = rows
    .map((r) => `${r.slug}:${r.version}:${r.pkgrel}:${r.arch}:${r.filename}:${r.sha256}:${r.created_at}`)
    .join('|');

  return { entriesByArch, stateFingerprint };
}

function respondWithEtag(
  request: Request,
  body: Uint8Array | string,
  contentType: string,
  etag: string,
  isHead: boolean,
  cacheControl = 'public, max-age=30, must-revalidate'
): Response {
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch.replace(/^W\//, '').trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': cacheControl },
    });
  }

  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  return new Response(isHead ? null : bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
      ETag: etag,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleRequest(
  context: EventContext<Env, 'path', Record<string, unknown>>,
  isHead: boolean
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const rawParam = context.params.path;
  const segments = Array.isArray(rawParam)
    ? rawParam.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawParam === 'string'
      ? rawParam.split('/').map((s) => s.trim()).filter(Boolean)
      : [];

  if (segments.length === 0 || segments.some((s) => s === '..' || s.includes('\0'))) {
    return new Response('Not found', { status: 404 });
  }

  // 1. Package pool downloads: /repo/apt/pool/main/<slug>/<filename.deb>
  if (segments.length === 4 && segments[0] === 'pool' && segments[1] === 'main') {
    const [, , slug, filename] = segments;
    if (!isValidSlug(slug) || !filename.endsWith('.deb')) {
      return new Response('Not found', { status: 404 });
    }
    const row = await context.env.DB.prepare(
      `SELECT package_slug, vk_doc, mirror_url
       FROM artifacts
       WHERE format = 'deb' AND package_slug = ? AND filename = ?
       LIMIT 1`
    )
      .bind(slug, filename)
      .first<DownloadableArtifactRow>();
    return redirectArtifactDownload(context, row, isHead);
  }

  // 2. APT metadata under /repo/apt/dists/stable/...
  if (segments[0] !== 'dists' || segments[1] !== 'stable') {
    return new Response('Not found', { status: 404 });
  }

  const { entriesByArch, stateFingerprint } = await loadAptData(context.env);
  const subPath = segments.slice(2).join('/');
  const seedB64 = context.env.REPO_GPG_SEED_B64?.trim() || '';
  const fpr = context.env.REPO_GPG_FPR?.trim() || '';

  const needsSig = subPath === 'InRelease' || subPath === 'Release.gpg';
  if (needsSig && (!seedB64 || !fpr)) {
    return errorResponse(503, 'APT repository signing key is not configured');
  }

  const etagHash = await sha256Hex(`apt:${subPath}:${stateFingerprint}:${fpr}`);
  const etag = `"${etagHash.slice(0, 24)}"`;

  const ifNoneMatch = context.request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch.replace(/^W\//, '').trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'public, max-age=30, must-revalidate' },
    });
  }

  const bundle = await buildAptIndexBundle(
    entriesByArch,
    needsSig ? { seedB64, fingerprintHex: fpr } : undefined
  );

  if (subPath === 'InRelease' && bundle.inRelease) {
    return respondWithEtag(
      context.request,
      bundle.inRelease,
      'text/plain; charset=utf-8',
      etag,
      isHead
    );
  }
  if (subPath === 'Release') {
    return respondWithEtag(
      context.request,
      bundle.releaseText,
      'text/plain; charset=utf-8',
      etag,
      isHead
    );
  }
  if (subPath === 'Release.gpg' && bundle.releaseGpg) {
    return respondWithEtag(
      context.request,
      bundle.releaseGpg,
      'application/pgp-signature; charset=utf-8',
      etag,
      isHead
    );
  }

  // main/binary-<arch>/Packages[.gz] and by-hash/{SHA256,SHA512}/<hex>
  if (segments[2] === 'main' && segments[3]?.startsWith('binary-')) {
    const rawArch = segments[3].slice('binary-'.length);
    if (!VALID_DEB_ARCH.has(rawArch)) {
      return new Response('Not found', { status: 404 });
    }
    const debArch = rawArch as DebArch;
    // Validate db arch mapping cleanly
    void mapDebToDbArch(debArch);

    if (segments.length === 5 && segments[4] === 'Packages') {
      return respondWithEtag(
        context.request,
        bundle.packagesTextByArch[debArch],
        'text/plain; charset=utf-8',
        etag,
        isHead
      );
    }
    if (segments.length === 5 && segments[4] === 'Packages.gz') {
      return respondWithEtag(
        context.request,
        bundle.packagesGzByArch[debArch],
        'application/gzip',
        etag,
        isHead
      );
    }
    if (segments.length === 7 && segments[4] === 'by-hash') {
      const algo = segments[5];
      const hash = segments[6].toLowerCase();
      if (algo === 'SHA256' && SHA256_RE.test(hash)) {
        const hit = bundle.byHashSha256.get(`${debArch}:${hash}`);
        if (hit) {
          return respondWithEtag(
            context.request,
            hit.body,
            hit.contentType,
            `"${hash.slice(0, 24)}"`,
            isHead,
            'public, max-age=3600, immutable'
          );
        }
      }
      if (algo === 'SHA512' && SHA512_RE.test(hash)) {
        const hit = bundle.byHashSha512.get(`${debArch}:${hash}`);
        if (hit) {
          return respondWithEtag(
            context.request,
            hit.body,
            hit.contentType,
            `"${hash.slice(0, 24)}"`,
            isHead,
            'public, max-age=3600, immutable'
          );
        }
      }
    }
  }

  return new Response('Not found', { status: 404 });
}

export const onRequestGet: PagesFunction<Env, 'path'> = (context) =>
  handleRequest(context, false);

export const onRequestHead: PagesFunction<Env, 'path'> = (context) =>
  handleRequest(context, true);
