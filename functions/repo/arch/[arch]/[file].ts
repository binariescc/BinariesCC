import { sha256Hex } from '../../../_lib/auth';
import { errorResponse, type Env } from '../../../_lib/env';
import {
  buildPacmanRepoArchive,
  decodeBase64Bytes,
  type PacmanPackageEntry,
} from '../../../_lib/pacman-db';
import { parseVkDocRef, resolveVkDocUrl, streamChunkedVkArtifact } from '../../../_lib/vk';

type SupportedArch = 'x86_64' | 'aarch64';

interface RepoArtifactRow {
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
  files_json: string;
  sha256: string;
  pgp_sig_b64: string;
  created_at: string;
}

interface PackageLookupRow {
  package_slug: string;
  filename: string;
  size_bytes: number;
  vk_doc: string | null;
  mirror_url: string | null;
  pgp_sig_b64: string | null;
}

const VALID_ARCH = new Set<string>(['x86_64', 'aarch64']);
const DB_FILES = new Set(['binariescc.db', 'binariescc.db.tar.gz']);
const FILES_DB_FILES = new Set(['binariescc.files', 'binariescc.files.tar.gz']);
const UNSIGNED_DB_SIGS = new Set([
  'binariescc.db.sig',
  'binariescc.db.tar.gz.sig',
  'binariescc.files.sig',
  'binariescc.files.tar.gz.sig',
]);

function safeParseStringList(raw: string): string[] {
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

async function handleRepoDatabase(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  arch: SupportedArch,
  includeFiles: boolean,
  isHead: boolean
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const res = await context.env.DB.prepare(
    `SELECT p.slug, p.version, p.tagline, p.description, p.license,
            a.filename, a.pkgrel, a.size_bytes, a.installed_size, a.build_date,
            a.packager, a.depends_json, a.files_json, a.sha256, a.pgp_sig_b64,
            a.created_at
     FROM artifacts a
     JOIN packages p ON p.slug = a.package_slug
     WHERE a.format = 'arch'
       AND a.arch = ?
       AND a.pgp_sig_b64 IS NOT NULL
       AND a.pgp_sig_b64 != ''
     ORDER BY p.slug ASC`
  )
    .bind(arch)
    .all<RepoArtifactRow>();

  const rows = res.results ?? [];
  const stateFingerprint = rows
    .map(
      (r) =>
        `${r.slug}:${r.version}:${r.pkgrel}:${r.filename}:${r.sha256}:${r.pgp_sig_b64.slice(0, 16)}:${r.created_at}`
    )
    .join('|');
  const etagHash = await sha256Hex(`${arch}:${includeFiles ? 'files' : 'db'}:${stateFingerprint}`);
  const etag = `"${etagHash.slice(0, 24)}"`;

  const maxBuildDate = rows.reduce((max, r) => Math.max(max, Number(r.build_date) || 0), 0);
  const lastModified = new Date((maxBuildDate > 0 ? maxBuildDate : 1700000000) * 1000).toUTCString();

  const ifNoneMatch = context.request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch.replace(/^W\//, '').trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Last-Modified': lastModified,
        'Cache-Control': 'public, max-age=30, must-revalidate',
      },
    });
  }

  const packages: PacmanPackageEntry[] = rows.map((r) => ({
    slug: r.slug,
    version: r.version,
    pkgrel: Number(r.pkgrel) || 1,
    filename: r.filename,
    description: r.tagline || r.description || `${r.slug} for Linux`,
    license: r.license || 'MIT',
    arch,
    sizeBytes: Number(r.size_bytes) || 0,
    installedSize: Number(r.installed_size) || 0,
    buildDate: Number(r.build_date) || Math.floor(Date.now() / 1000),
    packager: r.packager || 'binaries.cc <maintainers@binaries.cc>',
    sha256: r.sha256,
    pgpSigB64: r.pgp_sig_b64,
    depends: safeParseStringList(r.depends_json),
    files: safeParseStringList(r.files_json),
  }));

  const archiveBytes = await buildPacmanRepoArchive(packages, includeFiles);

  return new Response(isHead ? null : archiveBytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Length': String(archiveBytes.byteLength),
      ETag: etag,
      'Last-Modified': lastModified,
      'Cache-Control': 'public, max-age=30, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handlePackageSignature(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  arch: SupportedArch,
  pkgFilename: string,
  isHead: boolean
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const row = await context.env.DB.prepare(
    `SELECT pgp_sig_b64 FROM artifacts
     WHERE format = 'arch' AND arch = ? AND filename = ? AND pgp_sig_b64 IS NOT NULL AND pgp_sig_b64 != ''
     LIMIT 1`
  )
    .bind(arch, pkgFilename)
    .first<{ pgp_sig_b64: string }>();

  if (!row?.pgp_sig_b64) {
    return new Response('Signature not found', { status: 404 });
  }

  const sigBytes = decodeBase64Bytes(row.pgp_sig_b64);
  return new Response(isHead ? null : sigBytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/pgp-signature',
      'Content-Length': String(sigBytes.byteLength),
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handlePackageDownload(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  arch: SupportedArch,
  filename: string,
  isHead: boolean
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const row = await context.env.DB.prepare(
    `SELECT package_slug, filename, size_bytes, vk_doc, mirror_url, pgp_sig_b64
     FROM artifacts
     WHERE format = 'arch' AND arch = ? AND filename = ?
     LIMIT 1`
  )
    .bind(arch, filename)
    .first<PackageLookupRow>();

  if (!row) {
    return new Response('Package not found', { status: 404 });
  }

  const parsedVk = parseVkDocRef(row.vk_doc);

  if (parsedVk?.kind === 'chunked') {
    const streamed = await streamChunkedVkArtifact({
      request: context.request,
      env: context.env,
      waitUntil: (p) => context.waitUntil(p),
      ref: parsedVk,
      totalSize: Number(row.size_bytes) || 0,
      filename: row.filename,
      isHead,
      contentType: 'application/zstd',
    });

    if (streamed) {
      if (streamed.shouldCountDownload) {
        context.waitUntil(
          context.env.DB.prepare(
            `UPDATE packages SET downloads_count = downloads_count + 1 WHERE slug = ?`
          )
            .bind(row.package_slug)
            .run()
            .catch(() => {})
        );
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
    return errorResponse(502, 'Unable to resolve package download URL');
  }

  if (!isHead) {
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

async function handleRequest(
  context: EventContext<Env, 'arch' | 'file', Record<string, unknown>>,
  isHead: boolean
): Promise<Response> {
  const rawArch = String(context.params.arch ?? '').trim();
  const rawFile = String(context.params.file ?? '').trim();

  if (!VALID_ARCH.has(rawArch) || !rawFile || rawFile.includes('/') || rawFile.includes('..') || rawFile.includes('\0')) {
    return new Response('Not found', { status: 404 });
  }

  const arch = rawArch as SupportedArch;

  if (DB_FILES.has(rawFile)) {
    return handleRepoDatabase(context, arch, false, isHead);
  }
  if (FILES_DB_FILES.has(rawFile)) {
    return handleRepoDatabase(context, arch, true, isHead);
  }
  if (UNSIGNED_DB_SIGS.has(rawFile)) {
    // Expected 404 under SigLevel = Required DatabaseOptional
    return new Response('Database signature not provided (DatabaseOptional)', {
      status: 404,
      headers: { 'Cache-Control': 'public, max-age=60' },
    });
  }
  if (rawFile.endsWith('.pkg.tar.zst.sig')) {
    return handlePackageSignature(context, arch, rawFile.slice(0, -4), isHead);
  }
  if (rawFile.endsWith('.pkg.tar.zst')) {
    return handlePackageDownload(context, arch, rawFile, isHead);
  }

  return new Response('Not found', { status: 404 });
}

export const onRequestGet: PagesFunction<Env, 'arch' | 'file'> = (context) =>
  handleRequest(context, false);

export const onRequestHead: PagesFunction<Env, 'arch' | 'file'> = (context) =>
  handleRequest(context, true);
