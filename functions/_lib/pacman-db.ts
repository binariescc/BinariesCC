import {
  buildUstarTar,
  decodeBase64Bytes,
  gzipBytes,
  type TarEntry,
} from './tar-gzip.ts';

export { buildUstarTar, decodeBase64Bytes, gzipBytes };

export interface PacmanPackageEntry {
  slug: string;
  version: string;
  pkgrel: number;
  filename: string;
  description: string;
  license: string;
  arch: 'x86_64' | 'aarch64';
  sizeBytes: number;
  installedSize: number;
  buildDate: number;
  packager: string;
  sha256: string;
  pgpSigB64: string;
  depends: string[];
  files: string[];
}

const encoder = new TextEncoder();

export function normalizeArchPkgver(rawVersion: string): string {
  return rawVersion.trim().replace(/^v/, '').replace(/[- ]/g, '.');
}

export function formatPacmanDesc(pkg: PacmanPackageEntry): string {
  const fullVer = `${normalizeArchPkgver(pkg.version)}-${pkg.pkgrel}`;
  const cleanDesc =
    (pkg.description.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || `${pkg.slug} for Linux`).slice(
      0,
      200
    );
  const cleanPackager =
    pkg.packager.replace(/[\r\n]+/g, ' ').trim() || 'binaries.cc <maintainers@binaries.cc>';
  const cleanLicense = pkg.license.replace(/[\r\n]+/g, ' ').trim() || 'MIT';

  const sections: string[] = [
    `%FILENAME%\n${pkg.filename}`,
    `%NAME%\n${pkg.slug}`,
    `%BASE%\n${pkg.slug}`,
    `%VERSION%\n${fullVer}`,
    `%DESC%\n${cleanDesc}`,
    `%CSIZE%\n${pkg.sizeBytes}`,
    `%ISIZE%\n${pkg.installedSize}`,
    `%SHA256SUM%\n${pkg.sha256.toLowerCase()}`,
    `%PGPSIG%\n${pkg.pgpSigB64.replace(/\s+/g, '')}`,
    `%URL%\nhttps://binaries.cc`,
    `%LICENSE%\n${cleanLicense}`,
    `%ARCH%\n${pkg.arch}`,
    `%BUILDDATE%\n${pkg.buildDate}`,
    `%PACKAGER%\n${cleanPackager}`,
  ];

  if (pkg.depends.length > 0) {
    sections.push(`%DEPENDS%\n${pkg.depends.join('\n')}`);
  }

  return `${sections.join('\n\n')}\n`;
}

export function formatPacmanFiles(files: readonly string[]): string {
  const clean = files
    .map((f) => f.replace(/^\/+/, '').trim())
    .filter((f) => f.length > 0 && !f.startsWith('.'));
  if (clean.length === 0) {
    return '%FILES%\n\n';
  }
  return `%FILES%\n${clean.join('\n')}\n\n`;
}

export async function buildPacmanRepoArchive(
  packages: readonly PacmanPackageEntry[],
  includeFiles: boolean
): Promise<Uint8Array> {
  const entries: TarEntry[] = [];

  for (const pkg of packages) {
    const fullVer = `${normalizeArchPkgver(pkg.version)}-${pkg.pkgrel}`;
    const dirName = `${pkg.slug}-${fullVer}`;
    const mtime = pkg.buildDate > 0 ? pkg.buildDate : 1700000000;

    entries.push({
      name: `${dirName}/`,
      type: 'dir',
      mtime,
    });

    entries.push({
      name: `${dirName}/desc`,
      type: 'file',
      data: encoder.encode(formatPacmanDesc(pkg)),
      mtime,
    });

    if (includeFiles) {
      entries.push({
        name: `${dirName}/files`,
        type: 'file',
        data: encoder.encode(formatPacmanFiles(pkg.files)),
        mtime,
      });
    }
  }

  const tarBytes = buildUstarTar(entries);
  return gzipBytes(tarBytes);
}
