import { sha256Hex } from '../../_lib/auth.ts';
import { errorResponse, type Env } from '../../_lib/env.ts';
import {
  redirectArtifactDownload,
  safeParseRepoMeta,
  safeParseStringList,
  type DownloadableArtifactRow,
} from '../../_lib/repo-download.ts';
import {
  buildRpmRepoBundle,
  buildRpmRepoConfigFile,
  type RpmArch,
  type RpmPackageEntry,
} from '../../_lib/rpm-repo.ts';

interface RpmArtifactRow {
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
  repo_meta_json: string;
  sha256: string;
  created_at: string;
}

const VALID_ARCH = new Set<string>(['x86_64', 'aarch64']);

function parseMetaStrings(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

async function loadRpmEntries(env: Env, arch: RpmArch): Promise<{
  entries: RpmPackageEntry[];
  stateFingerprint: string;
}> {
  const res = await env.DB.prepare(
    `SELECT p.slug, p.version, p.tagline, p.description, p.license,
            a.filename, a.pkgrel, a.size_bytes, a.installed_size, a.build_date,
            a.packager, a.depends_json, a.files_json, a.repo_meta_json,
            a.sha256, a.created_at
     FROM artifacts a
     JOIN packages p ON p.slug = a.package_slug
     WHERE a.format = 'rpm' AND a.arch = ?
     ORDER BY p.slug ASC`
  )
    .bind(arch)
    .all<RpmArtifactRow>();

  const rows = res.results ?? [];
  const entries: RpmPackageEntry[] = rows.map((row) => {
    const meta = safeParseRepoMeta(row.repo_meta_json);
    return {
      slug: row.slug,
      version: row.version,
      pkgrel: Number(row.pkgrel) || 1,
      filename: row.filename,
      tagline: row.tagline || '',
      description: row.description || '',
      license: row.license || 'MIT',
      arch,
      sizeBytes: Number(row.size_bytes) || 0,
      installedSize: Number(row.installed_size) || 0,
      buildDate: Number(row.build_date) || 0,
      packager: row.packager || 'binaries.cc <maintainers@binaries.cc>',
      sha256: row.sha256,
      depends: safeParseStringList(row.depends_json),
      files: safeParseStringList(row.files_json),
      epoch: typeof meta.epoch === 'string' ? meta.epoch : undefined,
      rpmVer: typeof meta.rpm_ver === 'string' ? meta.rpm_ver : undefined,
      rpmRel: typeof meta.rpm_rel === 'string' ? meta.rpm_rel : undefined,
      headerStart: typeof meta.header_start === 'number' ? meta.header_start : undefined,
      headerEnd: typeof meta.header_end === 'number' ? meta.header_end : undefined,
      provides: parseMetaStrings(meta.provides),
      requires: parseMetaStrings(meta.requires),
    };
  });

  const stateFingerprint = rows
    .map((r) => `${r.slug}:${r.version}:${r.pkgrel}:${r.filename}:${r.sha256}:${r.created_at}`)
    .join('|');

  return { entries, stateFingerprint };
}

async function handleRequest(
  context: EventContext<Env, 'path', Record<string, unknown>>,
  isHead: boolean
): Promise<Response> {
  const rawParam = context.params.path;
  const segments = Array.isArray(rawParam)
    ? rawParam.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawParam === 'string'
      ? rawParam.split('/').map((s) => s.trim()).filter(Boolean)
      : [];

  if (segments.length === 0 || segments.some((s) => s === '..' || s.includes('\0'))) {
    return new Response('Not found', { status: 404 });
  }

  // 1. Repo setup file: /repo/rpm/binariescc.repo
  if (segments.length === 1 && segments[0] === 'binariescc.repo') {
    const body = new TextEncoder().encode(buildRpmRepoConfigFile());
    return new Response(isHead ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (!context.env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const rawArch = segments[0];
  if (!VALID_ARCH.has(rawArch) || segments.length !== 3) {
    return new Response('Not found', { status: 404 });
  }
  const arch = rawArch as RpmArch;
  const [, section, filename] = segments;

  // 2. Package download: /repo/rpm/<arch>/packages/<filename.rpm>
  if (section === 'packages') {
    if (!filename.endsWith('.rpm')) {
      return new Response('Not found', { status: 404 });
    }
    const row = await context.env.DB.prepare(
      `SELECT package_slug, vk_doc, mirror_url
       FROM artifacts
       WHERE format = 'rpm' AND arch = ? AND filename = ?
       LIMIT 1`
    )
      .bind(arch, filename)
      .first<DownloadableArtifactRow>();
    return redirectArtifactDownload(context, row, isHead);
  }

  // 3. Repodata: /repo/rpm/<arch>/repodata/{repomd.xml, repomd.xml.asc, [<sha256>-]primary.xml.gz}
  if (section !== 'repodata') {
    return new Response('Not found', { status: 404 });
  }

  const { entries, stateFingerprint } = await loadRpmEntries(context.env, arch);
  const seedB64 = context.env.REPO_GPG_SEED_B64?.trim() || '';
  const fpr = context.env.REPO_GPG_FPR?.trim() || '';
  const needsSig = filename === 'repomd.xml.asc';

  if (needsSig && (!seedB64 || !fpr)) {
    return errorResponse(503, 'RPM repository signing key is not configured');
  }

  const etagHash = await sha256Hex(`rpm:${arch}:${filename}:${stateFingerprint}:${fpr}`);
  const etag = `"${etagHash.slice(0, 24)}"`;
  const ifNoneMatch = context.request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch.replace(/^W\//, '').trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'public, max-age=30, must-revalidate' },
    });
  }

  const bundle = await buildRpmRepoBundle(
    entries,
    needsSig ? { seedB64, fingerprintHex: fpr } : undefined
  );

  if (filename === 'repomd.xml') {
    const body = new TextEncoder().encode(bundle.repomdXml);
    return new Response(isHead ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Length': String(body.byteLength),
        ETag: etag,
        'Cache-Control': 'public, max-age=30, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (filename === 'repomd.xml.asc' && bundle.repomdAsc) {
    const body = new TextEncoder().encode(bundle.repomdAsc);
    return new Response(isHead ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pgp-signature; charset=utf-8',
        'Content-Length': String(body.byteLength),
        ETag: etag,
        'Cache-Control': 'public, max-age=30, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (
    filename === 'primary.xml.gz' ||
    filename === `${bundle.primaryGzSha256}-primary.xml.gz`
  ) {
    return new Response(isHead ? null : bundle.primaryGz, {
      status: 200,
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Length': String(bundle.primaryGz.byteLength),
        ETag: `"${bundle.primaryGzSha256.slice(0, 24)}"`,
        'Cache-Control':
          filename === 'primary.xml.gz'
            ? 'public, max-age=30, must-revalidate'
            : 'public, max-age=3600, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  return new Response('Not found', { status: 404 });
}

export const onRequestGet: PagesFunction<Env, 'path'> = (context) =>
  handleRequest(context, false);

export const onRequestHead: PagesFunction<Env, 'path'> = (context) =>
  handleRequest(context, true);
