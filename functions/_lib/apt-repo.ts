import { signCleartext, signDetachedArmored } from './openpgp.ts';
import { digestHex, gzipBytes } from './tar-gzip.ts';

export type DebArch = 'amd64' | 'arm64';

export interface AptPackageEntry {
  slug: string;
  version: string;
  pkgrel: number;
  category: string;
  filename: string;
  tagline: string;
  description: string;
  arch: DebArch;
  sizeBytes: number;
  installedKb: number;
  buildDate: number;
  packager: string;
  sha256: string;
  depends: string[];
  controlVersion?: string;
}

export interface AptIndexBundle {
  packagesTextByArch: Record<DebArch, string>;
  packagesGzByArch: Record<DebArch, Uint8Array>;
  releaseText: string;
  inRelease: string | null;
  releaseGpg: string | null;
  byHashSha256: Map<string, { body: Uint8Array; contentType: string }>;
  byHashSha512: Map<string, { body: Uint8Array; contentType: string }>;
  maxBuildDate: number;
}

const encoder = new TextEncoder();

export function mapArchToDeb(arch: string): DebArch {
  return arch === 'aarch64' || arch === 'arm64' ? 'arm64' : 'amd64';
}

export function mapDebToDbArch(debArch: DebArch): 'x86_64' | 'aarch64' {
  return debArch === 'arm64' ? 'aarch64' : 'x86_64';
}

export function normalizeDebVersion(rawVersion: string, pkgrel: number): string {
  const clean = rawVersion.trim().replace(/^v/, '').replace(/[^0-9A-Za-z.+:~-]/g, '.');
  const base = clean || '0.0.0';
  return base.includes('-') ? base : `${base}-${pkgrel}`;
}

function mapCategoryToDebSection(category: string): string {
  if (category === 'dev') return 'devel';
  if (category === 'games') return 'games';
  if (category === 'cli') return 'utils';
  return 'misc';
}

function formatDebDescription(tagline: string, description: string, fallback: string): string {
  const summary = (tagline || description || fallback).replace(/[\r\n]+/g, ' ').trim();
  const bodyRaw = (description || '').replace(/\r\n/g, '\n').trim();
  if (!bodyRaw || bodyRaw === summary) {
    return summary;
  }
  const bodyLines = bodyRaw.split('\n').map((line) => {
    const trimmed = line.trimEnd();
    return trimmed.length === 0 ? ' .' : ` ${trimmed}`;
  });
  return `${summary}\n${bodyLines.join('\n')}`;
}

export function formatAptStanza(pkg: AptPackageEntry): string {
  const version = pkg.controlVersion?.trim() || normalizeDebVersion(pkg.version, pkg.pkgrel);
  const maintainer =
    pkg.packager.replace(/[\r\n]+/g, ' ').trim() || 'binaries.cc <maintainers@binaries.cc>';
  const installedKb = Math.max(1, Math.floor(pkg.installedKb || Math.ceil(pkg.sizeBytes / 1024)));
  const dependsClean = pkg.depends
    .map((d) => d.replace(/[\r\n]+/g, ' ').trim())
    .filter(Boolean);

  const lines: string[] = [
    `Package: ${pkg.slug}`,
    `Version: ${version}`,
    `Architecture: ${pkg.arch}`,
    `Maintainer: ${maintainer}`,
    `Installed-Size: ${installedKb}`,
  ];

  if (dependsClean.length > 0) {
    lines.push(`Depends: ${dependsClean.join(', ')}`);
  }

  lines.push(
    `Filename: pool/main/${pkg.slug}/${pkg.filename}`,
    `Size: ${pkg.sizeBytes}`,
    `SHA256: ${pkg.sha256.toLowerCase()}`,
    `Section: ${mapCategoryToDebSection(pkg.category)}`,
    `Priority: optional`,
    `Homepage: https://binaries.cc`,
    `Description: ${formatDebDescription(pkg.tagline, pkg.description, `${pkg.slug} for Linux`)}`
  );

  return `${lines.join('\n')}\n`;
}

export function formatAptPackagesFile(entries: readonly AptPackageEntry[]): string {
  if (entries.length === 0) return '';
  return `${entries.map(formatAptStanza).join('\n')}\n`;
}

export async function buildAptIndexBundle(
  entriesByArch: Record<DebArch, readonly AptPackageEntry[]>,
  signing?: { seedB64: string; fingerprintHex: string; nowUnixSec?: number }
): Promise<AptIndexBundle> {
  const arches: DebArch[] = ['amd64', 'arm64'];
  const packagesTextByArch: Record<DebArch, string> = {
    amd64: formatAptPackagesFile(entriesByArch.amd64),
    arm64: formatAptPackagesFile(entriesByArch.arm64),
  };

  const packagesGzByArch: Record<DebArch, Uint8Array> = {
    amd64: await gzipBytes(encoder.encode(packagesTextByArch.amd64)),
    arm64: await gzipBytes(encoder.encode(packagesTextByArch.arm64)),
  };

  const byHashSha256 = new Map<string, { body: Uint8Array; contentType: string }>();
  const byHashSha512 = new Map<string, { body: Uint8Array; contentType: string }>();
  const sha256Lines: string[] = [];
  const sha512Lines: string[] = [];

  for (const arch of arches) {
    const rawBytes = encoder.encode(packagesTextByArch[arch]);
    const gzBytes = packagesGzByArch[arch];

    const files: { relPath: string; bytes: Uint8Array; contentType: string }[] = [
      { relPath: `main/binary-${arch}/Packages`, bytes: rawBytes, contentType: 'text/plain; charset=utf-8' },
      { relPath: `main/binary-${arch}/Packages.gz`, bytes: gzBytes, contentType: 'application/gzip' },
    ];

    for (const f of files) {
      const [h256, h512] = await Promise.all([
        digestHex('SHA-256', f.bytes),
        digestHex('SHA-512', f.bytes),
      ]);
      sha256Lines.push(` ${h256} ${String(f.bytes.byteLength).padStart(16, ' ')} ${f.relPath}`);
      sha512Lines.push(` ${h512} ${String(f.bytes.byteLength).padStart(16, ' ')} ${f.relPath}`);
      byHashSha256.set(`${arch}:${h256}`, { body: f.bytes, contentType: f.contentType });
      byHashSha512.set(`${arch}:${h512}`, { body: f.bytes, contentType: f.contentType });
    }
  }

  let maxBuildDate = 0;
  for (const arch of arches) {
    for (const entry of entriesByArch[arch]) {
      if (entry.buildDate > maxBuildDate) maxBuildDate = entry.buildDate;
    }
  }

  const nowUnixSec = signing?.nowUnixSec ?? Math.floor(Date.now() / 1000);
  const releaseEpoch = maxBuildDate > 0 ? Math.min(maxBuildDate, nowUnixSec) : nowUnixSec;
  const dateHeader = new Date(releaseEpoch * 1000).toUTCString().replace(/GMT$/, 'UTC');

  const releaseText = [
    'Origin: binaries.cc',
    'Label: binaries.cc',
    'Suite: stable',
    'Codename: stable',
    `Date: ${dateHeader}`,
    'Acquire-By-Hash: yes',
    'Architectures: amd64 arm64',
    'Components: main',
    'Description: Native Linux binaries and packages from binaries.cc',
    'SHA256:',
    ...sha256Lines,
    'SHA512:',
    ...sha512Lines,
    '',
  ].join('\n');

  let inRelease: string | null = null;
  let releaseGpg: string | null = null;
  if (signing?.seedB64 && signing?.fingerprintHex) {
    const [clear, detached] = await Promise.all([
      signCleartext(releaseText, signing.seedB64, signing.fingerprintHex, nowUnixSec),
      signDetachedArmored(
        encoder.encode(releaseText),
        signing.seedB64,
        signing.fingerprintHex,
        nowUnixSec
      ),
    ]);
    inRelease = clear;
    releaseGpg = detached;
  }

  return {
    packagesTextByArch,
    packagesGzByArch,
    releaseText,
    inRelease,
    releaseGpg,
    byHashSha256,
    byHashSha512,
    maxBuildDate,
  };
}
