import {
  errorResponse,
  formatBytes,
  jsonResponse,
  type ArtifactFormat,
  type Env,
} from '../_lib/env';

interface PackageRow {
  slug: string;
  name: string;
  version: string;
  category: 'apps' | 'games' | 'dev' | 'cli';
  short_label: string;
  tagline: string;
  description: string;
  license: string;
  arch_json: string;
  libc: 'static' | 'musl' | 'glibc' | 'appimage';
  size: string;
  sha256: string;
  icon_url: string;
  clip_square: number;
  binary_url: string;
  mirrors_json: string;
  repos_json: string;
  verified: number;
  featured: number;
  updated_at: string;
  downloads_count: number;
}

interface ArtifactRow {
  package_slug: string;
  format: ArtifactFormat;
  filename: string;
  size_bytes: number;
  sha256: string;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const [packagesRes, artifactsRes] = await Promise.all([
    env.DB.prepare(
      'SELECT slug, name, version, category, short_label, tagline, description, license, ' +
        'arch_json, libc, size, sha256, icon_url, clip_square, binary_url, mirrors_json, ' +
        'repos_json, verified, featured, updated_at, downloads_count ' +
        'FROM packages ORDER BY updated_at DESC, slug ASC'
    ).all<PackageRow>(),
    env.DB.prepare(
      `SELECT package_slug, format, filename, size_bytes, sha256
       FROM artifacts
       ORDER BY CASE WHEN arch = 'x86_64' THEN 1 ELSE 0 END ASC, created_at ASC`
    ).all<ArtifactRow>(),
  ]);

  const artifactsBySlug = new Map<
    string,
    Partial<
      Record<
        ArtifactFormat,
        {
          format: ArtifactFormat;
          filename: string;
          sizeBytes: number;
          size: string;
          sha256: string;
          url: string;
        }
      >
    >
  >();

  for (const row of artifactsRes.results ?? []) {
    const map = artifactsBySlug.get(row.package_slug) ?? {};
    map[row.format] = {
      format: row.format,
      filename: row.filename,
      sizeBytes: row.size_bytes,
      size: formatBytes(row.size_bytes),
      sha256: row.sha256,
      url: `/dl/${row.package_slug}/${row.format}`,
    };
    artifactsBySlug.set(row.package_slug, map);
  }

  const items = (packagesRes.results ?? []).map((pkg) => {
    const artifacts = artifactsBySlug.get(pkg.slug);
    const defaultRepos = {
      apt: `sudo apt install ${pkg.slug}`,
      pacman: `sudo pacman -S binariescc/${pkg.slug}`,
      dnf: `sudo dnf install ${pkg.slug}`,
      apk: `sudo apk add ${pkg.slug}`,
    };
    const parsedRepos = safeParseJson<Record<string, string>>(pkg.repos_json, defaultRepos);

    return {
      name: pkg.name,
      slug: pkg.slug,
      version: pkg.version,
      category: pkg.category,
      shortLabel: pkg.short_label,
      tagline: pkg.tagline,
      description: pkg.description,
      license: pkg.license,
      arch: safeParseJson<('x86_64' | 'aarch64')[]>(pkg.arch_json, ['x86_64']),
      libc: pkg.libc,
      size: artifacts?.tarball?.size ?? pkg.size,
      sha256: artifacts?.tarball?.sha256 ?? pkg.sha256,
      updatedAt: pkg.updated_at.slice(0, 10),
      verified: pkg.verified === 1,
      featured: pkg.featured === 1,
      iconSrc: pkg.icon_url,
      clipSquare: pkg.clip_square === 1,
      binaryUrl: artifacts?.tarball
        ? `https://binaries.cc${artifacts.tarball.url}`
        : pkg.binary_url,
      mirrors: safeParseJson<{ label: string; region: string; url: string }[]>(
        pkg.mirrors_json,
        []
      ),
      repos: {
        apt: parsedRepos.apt || defaultRepos.apt,
        pacman: parsedRepos.pacman || defaultRepos.pacman,
        dnf: parsedRepos.dnf || defaultRepos.dnf,
        apk: parsedRepos.apk || defaultRepos.apk,
      },
      artifacts: artifacts ?? {},
      downloadsCount: pkg.downloads_count,
    };
  });

  return jsonResponse(
    { items },
    {
      headers: {
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
      },
    }
  );
};
