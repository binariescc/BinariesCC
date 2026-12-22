import { signDetachedArmored } from './openpgp.ts';
import { digestHex, gzipBytes } from './tar-gzip.ts';

export type RpmArch = 'x86_64' | 'aarch64';

export interface RpmPackageEntry {
  slug: string;
  version: string;
  pkgrel: number;
  filename: string;
  tagline: string;
  description: string;
  license: string;
  arch: RpmArch;
  sizeBytes: number;
  installedSize: number;
  buildDate: number;
  packager: string;
  sha256: string;
  depends: string[];
  files: string[];
  epoch?: string;
  rpmVer?: string;
  rpmRel?: string;
  headerStart?: number;
  headerEnd?: number;
  provides?: string[];
  requires?: string[];
}

export interface RpmRepoBundle {
  primaryXml: string;
  primaryGz: Uint8Array;
  primaryGzSha256: string;
  repomdXml: string;
  repomdAsc: string | null;
  maxBuildDate: number;
}

const encoder = new TextEncoder();

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeRpmVersion(rawVersion: string): string {
  return rawVersion.trim().replace(/^v/, '').replace(/[- ]/g, '.') || '0.0.0';
}

export function buildRpmRepoConfigFile(): string {
  return [
    '[binariescc]',
    'name=binaries.cc Linux Packages ($basearch)',
    'baseurl=https://binaries.cc/repo/rpm/$basearch',
    'enabled=1',
    'gpgcheck=1',
    'repo_gpgcheck=1',
    'gpgkey=https://binaries.cc/repo/gpg.asc',
    'metadata_expire=300',
    '',
  ].join('\n');
}

function formatRpmEntryXml(rawDep: string): string | null {
  const trimmed = rawDep.trim();
  if (!trimmed) return null;
  // Support optional "name >= ver" / "name = ver" syntax as well as bare capability names
  const match = /^([^\s<>=]+)(?:\s*(>=|<=|==|=|>|<)\s*([^\s]+))?$/.exec(trimmed);
  if (!match) {
    return `      <rpm:entry name="${escapeXml(trimmed)}"/>`;
  }
  const [, name, op, verRaw] = match;
  if (!op || !verRaw) {
    return `      <rpm:entry name="${escapeXml(name)}"/>`;
  }
  const flagMap: Record<string, string> = {
    '=': 'EQ',
    '==': 'EQ',
    '>=': 'GE',
    '<=': 'LE',
    '>': 'GT',
    '<': 'LT',
  };
  const flags = flagMap[op] || 'EQ';
  const [verPart, relPart] = verRaw.split('-', 2);
  const relAttr = relPart ? ` rel="${escapeXml(relPart)}"` : '';
  return `      <rpm:entry name="${escapeXml(name)}" flags="${flags}" epoch="0" ver="${escapeXml(verPart)}"${relAttr}/>`;
}

export function formatRpmPrimaryXml(entries: readonly RpmPackageEntry[]): string {
  const pkgBlocks = entries.map((pkg) => {
    const epoch = pkg.epoch && /^\d+$/.test(pkg.epoch) ? pkg.epoch : '0';
    const ver = pkg.rpmVer?.trim() || normalizeRpmVersion(pkg.version);
    const rel = pkg.rpmRel?.trim() || String(pkg.pkgrel || 1);
    const summary = (pkg.tagline || pkg.description || `${pkg.slug} for Linux`)
      .replace(/[\r\n]+/g, ' ')
      .trim();
    const desc = (pkg.description || summary).trim();
    const packager =
      pkg.packager.replace(/[\r\n]+/g, ' ').trim() || 'binaries.cc <maintainers@binaries.cc>';
    const license = pkg.license.replace(/[\r\n]+/g, ' ').trim() || 'MIT';
    const buildDate = pkg.buildDate > 0 ? pkg.buildDate : 1700000000;
    const installed = Math.max(pkg.installedSize || 0, pkg.sizeBytes);
    const headerStart = pkg.headerStart && pkg.headerStart > 0 ? pkg.headerStart : 280;
    const headerEnd = pkg.headerEnd && pkg.headerEnd > headerStart ? pkg.headerEnd : 4096;

    const providesXml: string[] = [
      `      <rpm:entry name="${escapeXml(pkg.slug)}" flags="EQ" epoch="${escapeXml(epoch)}" ver="${escapeXml(ver)}" rel="${escapeXml(rel)}"/>`,
      `      <rpm:entry name="${escapeXml(pkg.slug)}(x86-64)" flags="EQ" epoch="${escapeXml(epoch)}" ver="${escapeXml(ver)}" rel="${escapeXml(rel)}"/>`,
    ];
    if (pkg.arch === 'aarch64') {
      providesXml[1] = `      <rpm:entry name="${escapeXml(pkg.slug)}(aarch-64)" flags="EQ" epoch="${escapeXml(epoch)}" ver="${escapeXml(ver)}" rel="${escapeXml(rel)}"/>`;
    }
    const seenProvides = new Set([pkg.slug, `${pkg.slug}(x86-64)`, `${pkg.slug}(aarch-64)`]);
    for (const p of pkg.provides ?? []) {
      const clean = p.trim();
      if (!clean || seenProvides.has(clean)) continue;
      seenProvides.add(clean);
      const xml = formatRpmEntryXml(clean);
      if (xml) providesXml.push(xml);
    }

    const reqSource = pkg.requires && pkg.requires.length > 0 ? pkg.requires : pkg.depends;
    const seenReq = new Set<string>();
    const requiresXml: string[] = [];
    for (const r of reqSource) {
      const clean = r.trim();
      if (!clean || clean.startsWith('rpmlib(') || seenReq.has(clean)) continue;
      seenReq.add(clean);
      const xml = formatRpmEntryXml(clean);
      if (xml) requiresXml.push(xml);
    }

    const binFiles = pkg.files
      .map((f) => (f.startsWith('/') ? f : `/${f}`))
      .filter((f) => f.startsWith('/usr/bin/') || f.startsWith('/etc/'))
      .slice(0, 32);

    const fileLines = binFiles.map((f) => `    <file>${escapeXml(f)}</file>`);

    return [
      '  <package type="rpm">',
      `    <name>${escapeXml(pkg.slug)}</name>`,
      `    <arch>${escapeXml(pkg.arch)}</arch>`,
      `    <version epoch="${escapeXml(epoch)}" ver="${escapeXml(ver)}" rel="${escapeXml(rel)}"/>`,
      `    <checksum type="sha256" pkgid="YES">${escapeXml(pkg.sha256.toLowerCase())}</checksum>`,
      `    <summary>${escapeXml(summary)}</summary>`,
      `    <description>${escapeXml(desc)}</description>`,
      `    <packager>${escapeXml(packager)}</packager>`,
      '    <url>https://binaries.cc</url>',
      `    <time file="${buildDate}" build="${buildDate}"/>`,
      `    <size package="${pkg.sizeBytes}" installed="${installed}" archive="${installed}"/>`,
      `    <location href="packages/${escapeXml(pkg.filename)}"/>`,
      '    <format>',
      `      <rpm:license>${escapeXml(license)}</rpm:license>`,
      '      <rpm:vendor>binaries.cc</rpm:vendor>',
      '      <rpm:group>Unspecified</rpm:group>',
      '      <rpm:buildhost>binariescc-builder</rpm:buildhost>',
      `      <rpm:header-range start="${headerStart}" end="${headerEnd}"/>`,
      '      <rpm:provides>',
      ...providesXml,
      '      </rpm:provides>',
      ...(requiresXml.length > 0
        ? ['      <rpm:requires>', ...requiresXml, '      </rpm:requires>']
        : ['      <rpm:requires/>']),
      ...fileLines,
      '    </format>',
      '  </package>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<metadata xmlns="http://linux.duke.edu/metadata/common" xmlns:rpm="http://linux.duke.edu/metadata/rpm" packages="${entries.length}">`,
    ...pkgBlocks,
    '</metadata>',
    '',
  ].join('\n');
}

export async function buildRpmRepoBundle(
  entries: readonly RpmPackageEntry[],
  signing?: { seedB64: string; fingerprintHex: string; nowUnixSec?: number }
): Promise<RpmRepoBundle> {
  const primaryXml = formatRpmPrimaryXml(entries);
  const primaryRaw = encoder.encode(primaryXml);
  const primaryGz = await gzipBytes(primaryRaw);

  const [openChecksum, gzChecksum] = await Promise.all([
    digestHex('SHA-256', primaryRaw),
    digestHex('SHA-256', primaryGz),
  ]);

  let maxBuildDate = 0;
  for (const entry of entries) {
    if (entry.buildDate > maxBuildDate) maxBuildDate = entry.buildDate;
  }
  const nowUnixSec = signing?.nowUnixSec ?? Math.floor(Date.now() / 1000);
  const revision = maxBuildDate > 0 ? maxBuildDate : nowUnixSec;

  const repomdXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<repomd xmlns="http://linux.duke.edu/metadata/repo" xmlns:rpm="http://linux.duke.edu/metadata/rpm">',
    `  <revision>${revision}</revision>`,
    '  <data type="primary">',
    `    <checksum type="sha256">${gzChecksum}</checksum>`,
    `    <open-checksum type="sha256">${openChecksum}</open-checksum>`,
    `    <location href="repodata/${gzChecksum}-primary.xml.gz"/>`,
    `    <timestamp>${revision}</timestamp>`,
    `    <size>${primaryGz.byteLength}</size>`,
    `    <open-size>${primaryRaw.byteLength}</open-size>`,
    '  </data>',
    '</repomd>',
    '',
  ].join('\n');

  let repomdAsc: string | null = null;
  if (signing?.seedB64 && signing?.fingerprintHex) {
    repomdAsc = await signDetachedArmored(
      encoder.encode(repomdXml),
      signing.seedB64,
      signing.fingerprintHex,
      nowUnixSec
    );
  }

  return {
    primaryXml,
    primaryGz,
    primaryGzSha256: gzChecksum,
    repomdXml,
    repomdAsc,
    maxBuildDate,
  };
}
