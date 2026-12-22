import {
  APK_CHECKSUM_RE,
  buildSignedApkIndex,
  formatApkVersion,
  type ApkArch,
  type ApkPackageEntry,
} from '../../../_lib/apk-repo.ts';
import { sha256Hex } from '../../../_lib/auth.ts';
import { errorResponse, type Env } from '../../../_lib/env.ts';
import {
  redirectArtifactDownload,
  safeParseRepoMeta,
  safeParseStringList,
  type DownloadableArtifactRow,
} from '../../../_lib/repo-download.ts';

interface ApkArtifactRow {
  slug: string;
  version: string;
  tagline: string;
  description: string;
  license: string;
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

interface ApkDownloadRow extends DownloadableArtifactRow {
  filename: string;
  version: string;
  pkgrel: number;
  repo_meta_json: string;
}

const VALID_ARCH = new Set<string>(['x86_64', 'aarch64']);

function parseMetaStrings(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

async function handleApkIndex(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  arch: ApkArch,
  isHead: boolean
): Promise<Response> {
  const rsaPkcs8B64 = context.env.APK_RSA_PKCS8_B64?.trim() || '';
  if (!rsaPkcs8B64) {
    return errorResponse(503, 'APK repository signing key is not configured');
  }

  const res = await context.env.DB.prepare(
    `SELECT p.slug, p.version, p.tagline, p.description, p.license,
            a.filename, a.pkgrel, a.size_bytes, a.installed_size, a.build_date,
            a.packager, a.depends_json, a.repo_meta_json, a.sha256, a.created_at
     FROM artifacts a
     JOIN packages p ON p.slug = a.package_slug
     WHERE a.format = 'apk' AND a.arch = ?
     ORDER BY p.slug ASC`
  )
    .bind(arch)
    .all<ApkArtifactRow>();

  const rows = res.results ?? [];
  const entries: ApkPackageEntry[] = [];
  const fpParts: string[] = [];

  for (const row of rows) {
    const meta = safeParseRepoMeta(row.repo_meta_json);
    const apkChecksum = typeof meta.apk_checksum === 'string' ? meta.apk_checksum.trim() : '';
    if (!APK_CHECKSUM_RE.test(apkChecksum)) {
      continue;
    }
    const apkVer =
      typeof meta.apk_ver === 'string' && meta.apk_ver.trim().length > 0
        ? meta.apk_ver.trim()
        : formatApkVersion(row.version, Number(row.pkgrel) || 1);

    entries.push({
      slug: row.slug,
      apkVer,
      apkChecksum,
      arch,
      sizeBytes: Number(row.size_bytes) || 0,
      installedSize: Number(row.installed_size) || 0,
      description: row.tagline || row.description || `${row.slug} for Linux`,
      license: row.license || 'MIT',
      packager: row.packager || 'binaries.cc <maintainers@binaries.cc>',
      buildDate: Number(row.build_date) || 0,
      depends: safeParseStringList(row.depends_json),
      provides: parseMetaStrings(meta.provides),
    });
    fpParts.push(`${row.slug}:${apkVer}:${apkChecksum}:${row.size_bytes}:${row.created_at}`);
  }

  const etagHash = await sha256Hex(`apk:${arch}:${fpParts.join('|')}`);
  const etag = `"${etagHash.slice(0, 24)}"`;
  const ifNoneMatch = context.request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch.replace(/^W\//, '').trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'public, max-age=30, must-revalidate' },
    });
  }

  const maxBuildDate = entries.reduce((max, e) => Math.max(max, e.buildDate), 0);
  const archiveBytes = await buildSignedApkIndex(entries, rsaPkcs8B64, {
    timestamp: maxBuildDate > 0 ? maxBuildDate : Math.floor(Date.now() / 1000),
  });

  return new Response(isHead ? null : archiveBytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Length': String(archiveBytes.byteLength),
      ETag: etag,
      'Cache-Control': 'public, max-age=30, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleApkPackageDownload(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  arch: ApkArch,
  requestedFilename: string,
  isHead: boolean
): Promise<Response> {
  // Alpine `apk` requests `<P>-<V>.apk` (e.g. `ripgrep-14.1.1-r1.apk`), while storage filenames
  // may include the architecture suffix (`ripgrep-14.1.1-r1-x86_64.apk`) to avoid multi-arch
  // collisions on Hugging Face Hub. Match both exact filename and canonical `<slug>-<apkVer>.apk`.
  const exactRow = await context.env.DB.prepare(
    `SELECT package_slug, vk_doc, mirror_url
     FROM artifacts
     WHERE format = 'apk' AND arch = ? AND filename = ?
     LIMIT 1`
  )
    .bind(arch, requestedFilename)
    .first<DownloadableArtifactRow>();

  if (exactRow) {
    return redirectArtifactDownload(context, exactRow, isHead);
  }

  const candidates = await context.env.DB.prepare(
    `SELECT a.package_slug, a.vk_doc, a.mirror_url, a.filename, a.pkgrel, a.repo_meta_json, p.version
     FROM artifacts a
     JOIN packages p ON p.slug = a.package_slug
     WHERE a.format = 'apk' AND a.arch = ?`
  )
    .bind(arch)
    .all<ApkDownloadRow>();

  for (const row of candidates.results ?? []) {
    const meta = safeParseRepoMeta(row.repo_meta_json);
    const apkVer =
      typeof meta.apk_ver === 'string' && meta.apk_ver.trim().length > 0
        ? meta.apk_ver.trim()
        : formatApkVersion(row.version, Number(row.pkgrel) || 1);
    const canonicalName = `${row.package_slug}-${apkVer}.apk`;
    if (canonicalName === requestedFilename) {
      return redirectArtifactDownload(context, row, isHead);
    }
  }

  return new Response('Package not found', { status: 404 });
}

async function handleRequest(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  isHead: boolean
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const rawArch = String(context.params.arch ?? '').trim();
  const rawFile = String(context.params.file ?? '').trim();

  if (
    !VALID_ARCH.has(rawArch) ||
    !rawFile ||
    rawFile.includes('/') ||
    rawFile.includes('..') ||
    rawFile.includes('\0')
  ) {
    return new Response('Not found', { status: 404 });
  }

  const arch = rawArch as ApkArch;
  if (rawFile === 'APKINDEX.tar.gz') {
    return handleApkIndex(context, arch, isHead);
  }
  if (rawFile.endsWith('.apk')) {
    return handleApkPackageDownload(context, arch, rawFile, isHead);
  }

  return new Response('Not found', { status: 404 });
}

export const onRequestGet: PagesFunction<Env, 'arch' | 'file'> = (context) =>
  handleRequest(context, false);

export const onRequestHead: PagesFunction<Env, 'arch' | 'file'> = (context) =>
  handleRequest(context, true);
