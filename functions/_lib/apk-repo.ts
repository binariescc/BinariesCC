import {
  buildUstarTar,
  concatBytes,
  decodeBase64Bytes,
  gzipBytes,
} from './tar-gzip.ts';

export type ApkArch = 'x86_64' | 'aarch64';

export interface ApkPackageEntry {
  slug: string;
  apkVer: string;
  apkChecksum: string; // Alpine v2 control checksum: "Q1..."
  arch: ApkArch;
  sizeBytes: number;
  installedSize: number;
  description: string;
  license: string;
  packager: string;
  buildDate: number;
  depends: string[];
  provides: string[];
}

export const APK_KEY_NAME = 'binariescc.rsa.pub';
export const APK_CHECKSUM_RE = /^Q1[A-Za-z0-9+/=]{24,64}$/;

const encoder = new TextEncoder();

export function formatApkVersion(rawVersion: string, pkgrel: number): string {
  const clean = rawVersion.trim().replace(/^v/, '').replace(/[- ]/g, '.') || '0.0.0';
  return `${clean}-r${Math.max(0, pkgrel)}`;
}

export function formatApkIndexStanza(pkg: ApkPackageEntry): string {
  const cleanDesc =
    (pkg.description.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || `${pkg.slug} for Linux`).slice(
      0,
      200
    );
  const cleanLicense = pkg.license.replace(/[\r\n]+/g, ' ').trim() || 'MIT';
  const cleanPackager =
    pkg.packager.replace(/[\r\n]+/g, ' ').trim() || 'binaries.cc <maintainers@binaries.cc>';
  const depends = pkg.depends.map((d) => d.trim()).filter(Boolean);
  const provides = pkg.provides.map((p) => p.trim()).filter(Boolean);

  const lines: string[] = [
    `C:${pkg.apkChecksum}`,
    `P:${pkg.slug}`,
    `V:${pkg.apkVer}`,
    `A:${pkg.arch}`,
    `S:${pkg.sizeBytes}`,
    `I:${Math.max(pkg.installedSize || 0, 1)}`,
    `T:${cleanDesc}`,
    `U:https://binaries.cc`,
    `L:${cleanLicense}`,
    `o:${pkg.slug}`,
    `m:${cleanPackager}`,
    `t:${pkg.buildDate > 0 ? pkg.buildDate : 1700000000}`,
  ];

  if (depends.length > 0) {
    lines.push(`D:${depends.join(' ')}`);
  }
  if (provides.length > 0) {
    lines.push(`p:${provides.join(' ')}`);
  }

  return `${lines.join('\n')}\n\n`;
}

export function formatApkIndexText(entries: readonly ApkPackageEntry[]): string {
  return entries.map(formatApkIndexStanza).join('');
}

async function signApkStreamRsaSha256(
  indexTarGz: Uint8Array,
  rsaPkcs8B64: string
): Promise<Uint8Array> {
  const der = decodeBase64Bytes(rsaPkcs8B64);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, indexTarGz);
  return new Uint8Array(sigBuf);
}

/**
 * Builds a signed Alpine Linux `APKINDEX.tar.gz` (concatenated gzip streams):
 *   1) Signature tar stream (no 1024B EOF trailer, matching `abuild-tar --cut`) containing
 *      `.SIGN.RSA256.binariescc.rsa.pub` over the raw compressed bytes of stream 2.
 *   2) Index tar stream containing `DESCRIPTION` and `APKINDEX`.
 */
export async function buildSignedApkIndex(
  entries: readonly ApkPackageEntry[],
  rsaPkcs8B64: string,
  options: { keyName?: string; timestamp?: number } = {}
): Promise<Uint8Array> {
  const mtime = options.timestamp ?? Math.floor(Date.now() / 1000);
  const keyName = options.keyName || APK_KEY_NAME;

  const descBytes = encoder.encode('binaries.cc Linux packages\n');
  const indexBytes = encoder.encode(formatApkIndexText(entries));

  const indexTar = buildUstarTar([
    { name: 'DESCRIPTION', type: 'file', data: descBytes, mtime },
    { name: 'APKINDEX', type: 'file', data: indexBytes, mtime },
  ]);
  const indexTarGz = await gzipBytes(indexTar);

  const sigBytes = await signApkStreamRsaSha256(indexTarGz, rsaPkcs8B64);
  const sigTar = buildUstarTar(
    [
      {
        name: `.SIGN.RSA256.${keyName}`,
        type: 'file',
        data: sigBytes,
        mtime,
      },
    ],
    { omitEofTrailer: true }
  );
  const sigTarGz = await gzipBytes(sigTar);

  return concatBytes([sigTarGz, indexTarGz]);
}
