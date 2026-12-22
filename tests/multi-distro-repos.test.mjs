import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  buildSignedApkIndex,
  formatApkIndexText,
  formatApkVersion,
} from '../functions/_lib/apk-repo.ts';
import {
  buildAptIndexBundle,
  formatAptStanza,
  normalizeDebVersion,
} from '../functions/_lib/apt-repo.ts';
import { signCleartext, signDetachedArmored } from '../functions/_lib/openpgp.ts';
import {
  buildRpmRepoBundle,
  buildRpmRepoConfigFile,
  escapeXml,
} from '../functions/_lib/rpm-repo.ts';

function loadLocalSigningSecrets() {
  const devVarsPath = path.resolve('.dev.vars');
  if (!fs.existsSync(devVarsPath)) return null;
  const map = new Map();
  for (const line of fs.readFileSync(devVarsPath, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
    }
  }
  const seedB64 = map.get('REPO_GPG_SEED_B64') || '';
  const fpr = map.get('REPO_GPG_FPR') || '';
  const apkPkcs8B64 = map.get('APK_RSA_PKCS8_B64') || '';
  if (!seedB64 || !fpr || !apkPkcs8B64) return null;
  return { seedB64, fpr, apkPkcs8B64 };
}

function splitGzipStreams(buf) {
  const streams = [];
  let offset = 0;
  while (offset < buf.length) {
    // Node zlib gunzipSync stops at end of first gzip member? Actually inflate stops; use custom scan
    const slice = buf.subarray(offset);
    // Use Python-equivalent member split via gunzip with info? In Node, gunzipSync handles concatenated streams,
    // so find member boundaries by verifying valid gzip headers (1f 8b 08) where prefix decompresses cleanly.
    let foundNext = -1;
    for (let pos = 10; pos < slice.length - 10; pos++) {
      if (slice[pos] === 0x1f && slice[pos + 1] === 0x8b && slice[pos + 2] === 0x08) {
        try {
          const headRaw = zlib.gunzipSync(slice.subarray(0, pos));
          const tailRaw = zlib.gunzipSync(slice.subarray(pos));
          if (headRaw.length > 0 && tailRaw.length > 0) {
            foundNext = pos;
            break;
          }
        } catch {
          // false-positive magic inside compressed data
        }
      }
    }
    if (foundNext === -1) {
      streams.push({ gz: slice, raw: zlib.gunzipSync(slice) });
      break;
    }
    const memberGz = slice.subarray(0, foundNext);
    streams.push({ gz: memberGz, raw: zlib.gunzipSync(memberGz) });
    offset += foundNext;
  }
  return streams;
}

function parseTarFiles(tarBuf) {
  const files = new Map();
  let offset = 0;
  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeOct = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeOct || '0', 8);
    offset += 512;
    files.set(name, tarBuf.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

test('OpenPGP Ed25519 detached and cleartext signatures verify with real gpg --verify', async () => {
  const secrets = loadLocalSigningSecrets();
  assert.ok(secrets, 'Local .dev.vars signing keys must be present for gpg verification test');

  const pubKeyPath = path.resolve('web/public/repo/gpg.asc');
  assert.ok(fs.existsSync(pubKeyPath), 'web/public/repo/gpg.asc must exist');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcc-gpg-test-'));
  const gpgHome = path.join(tmpDir, 'gnupg');
  fs.mkdirSync(gpgHome, { mode: 0o700 });

  try {
    execFileSync('gpg', ['--homedir', gpgHome, '--batch', '--quiet', '--import', pubKeyPath]);

    // 1. Detached binary signature (repomd.xml.asc / Release.gpg)
    const sampleXml = '<repomd><revision>123</revision></repomd>\n';
    const dataPath = path.join(tmpDir, 'repomd.xml');
    const ascPath = path.join(tmpDir, 'repomd.xml.asc');
    fs.writeFileSync(dataPath, sampleXml, 'utf8');

    const detached = await signDetachedArmored(
      new TextEncoder().encode(sampleXml),
      secrets.seedB64,
      secrets.fpr
    );
    fs.writeFileSync(ascPath, detached, 'utf8');

    const verifyOut = execFileSync(
      'gpg',
      ['--homedir', gpgHome, '--batch', '--status-fd', '1', '--verify', ascPath, dataPath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    assert.match(verifyOut, new RegExp(`VALIDSIG ${secrets.fpr}`));

    // 2. Cleartext signed message (APT InRelease) including a line starting with '-'
    const sampleRelease = 'Origin: binaries.cc\nLabel: binaries.cc\n-dash-line: test\nSuite: stable\n';
    const inRelease = await signCleartext(sampleRelease, secrets.seedB64, secrets.fpr);
    const inReleasePath = path.join(tmpDir, 'InRelease');
    fs.writeFileSync(inReleasePath, inRelease, 'utf8');

    const clearOut = execFileSync(
      'gpg',
      ['--homedir', gpgHome, '--batch', '--status-fd', '1', '--verify', inReleasePath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    assert.match(clearOut, new RegExp(`VALIDSIG ${secrets.fpr}`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('APT repository generator emits valid Packages, Release, InRelease, Release.gpg and by-hash', async () => {
  const secrets = loadLocalSigningSecrets();
  assert.ok(secrets);

  const entry = {
    slug: 'ripgrep',
    version: 'v14.1.1',
    pkgrel: 1,
    category: 'cli',
    filename: 'ripgrep-14.1.1-1-x86_64.deb',
    tagline: 'Fast recursive grep',
    description: 'Line-oriented search tool.\n\nRespects gitignore.',
    arch: 'amd64',
    sizeBytes: 2_400_000,
    installedKb: 5800,
    buildDate: 1797960000,
    packager: 'binaries.cc <maintainers@binaries.cc>',
    sha256: 'a'.repeat(64),
    depends: ['libc6 (>= 2.34)'],
  };

  assert.equal(normalizeDebVersion('v14.1.1', 1), '14.1.1-1');
  const stanza = formatAptStanza(entry);
  assert.match(stanza, /^Package: ripgrep$/m);
  assert.match(stanza, /^Version: 14\.1\.1-1$/m);
  assert.match(stanza, /^Filename: pool\/main\/ripgrep\/ripgrep-14\.1\.1-1-x86_64\.deb$/m);
  assert.match(stanza, /^ \.$/m);

  const bundle = await buildAptIndexBundle(
    { amd64: [entry], arm64: [] },
    { seedB64: secrets.seedB64, fingerprintHex: secrets.fpr }
  );

  assert.ok(bundle.inRelease && bundle.releaseGpg);
  assert.match(bundle.releaseText, /Acquire-By-Hash: yes/);
  assert.match(bundle.releaseText, /main\/binary-amd64\/Packages\.gz/);
  assert.match(bundle.releaseText, /SHA512:/);
  assert.equal(bundle.byHashSha256.size, 4);
  assert.equal(zlib.gunzipSync(bundle.packagesGzByArch.amd64).toString('utf8'), bundle.packagesTextByArch.amd64);

  // Verify InRelease with real gpg
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcc-apt-gpg-'));
  const gpgHome = path.join(tmpDir, 'gnupg');
  fs.mkdirSync(gpgHome, { mode: 0o700 });
  try {
    execFileSync('gpg', ['--homedir', gpgHome, '--batch', '--quiet', '--import', path.resolve('web/public/repo/gpg.asc')]);
    const inRelPath = path.join(tmpDir, 'InRelease');
    fs.writeFileSync(inRelPath, bundle.inRelease, 'utf8');
    const out = execFileSync('gpg', ['--homedir', gpgHome, '--batch', '--status-fd', '1', '--verify', inRelPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.match(out, new RegExp(`VALIDSIG ${secrets.fpr}`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DNF/RPM repository generator emits valid repomd.xml, primary.xml.gz, binariescc.repo and GPG sig', async () => {
  const secrets = loadLocalSigningSecrets();
  assert.ok(secrets);

  assert.equal(escapeXml('A & B <C> "D"'), 'A &amp; B &lt;C&gt; &quot;D&quot;');
  const repoCfg = buildRpmRepoConfigFile();
  assert.match(repoCfg, /baseurl=https:\/\/binaries\.cc\/repo\/rpm\/\$basearch/);
  assert.match(repoCfg, /repo_gpgcheck=1/);

  const bundle = await buildRpmRepoBundle(
    [
      {
        slug: 'ripgrep',
        version: '14.1.1',
        pkgrel: 1,
        filename: 'ripgrep-14.1.1-1-x86_64.rpm',
        tagline: 'Fast & smart <grep>',
        description: 'Fast recursive grep',
        license: 'MIT',
        arch: 'x86_64',
        sizeBytes: 2_500_000,
        installedSize: 6_000_000,
        buildDate: 1797960000,
        packager: 'binaries.cc <maintainers@binaries.cc>',
        sha256: 'b'.repeat(64),
        depends: ['glibc >= 2.34'],
        files: ['usr/bin/rg'],
      },
    ],
    { seedB64: secrets.seedB64, fingerprintHex: secrets.fpr }
  );

  assert.ok(bundle.repomdAsc);
  assert.match(bundle.repomdXml, new RegExp(`repodata/${bundle.primaryGzSha256}-primary\\.xml\\.gz`));
  const inflated = zlib.gunzipSync(bundle.primaryGz).toString('utf8');
  assert.equal(inflated, bundle.primaryXml);
  assert.match(inflated, /<summary>Fast &amp; smart &lt;grep&gt;<\/summary>/);
  assert.match(inflated, /<file>\/usr\/bin\/rg<\/file>/);
  assert.match(inflated, /<location href="packages\/ripgrep-14\.1\.1-1-x86_64\.rpm"\/>/);

  // Verify repomd.xml.asc with real gpg
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcc-rpm-gpg-'));
  const gpgHome = path.join(tmpDir, 'gnupg');
  fs.mkdirSync(gpgHome, { mode: 0o700 });
  try {
    execFileSync('gpg', ['--homedir', gpgHome, '--batch', '--quiet', '--import', path.resolve('web/public/repo/gpg.asc')]);
    const xmlPath = path.join(tmpDir, 'repomd.xml');
    const ascPath = path.join(tmpDir, 'repomd.xml.asc');
    fs.writeFileSync(xmlPath, bundle.repomdXml, 'utf8');
    fs.writeFileSync(ascPath, bundle.repomdAsc, 'utf8');
    const out = execFileSync('gpg', ['--homedir', gpgHome, '--batch', '--status-fd', '1', '--verify', ascPath, xmlPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.match(out, new RegExp(`VALIDSIG ${secrets.fpr}`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Alpine APKINDEX.tar.gz emits 2-stream abuild-cut gzip verified by real openssl dgst -sha256', async () => {
  const secrets = loadLocalSigningSecrets();
  assert.ok(secrets);

  const apkPubPath = path.resolve('web/public/repo/apk/binariescc.rsa.pub');
  assert.ok(fs.existsSync(apkPubPath));

  assert.equal(formatApkVersion('v14.1.1', 1), '14.1.1-r1');

  const entries = [
    {
      slug: 'ripgrep',
      apkVer: '14.1.1-r1',
      apkChecksum: 'Q1AAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      arch: 'x86_64',
      sizeBytes: 2_300_000,
      installedSize: 5_900_000,
      description: 'Fast recursive grep',
      license: 'MIT',
      packager: 'binaries.cc <maintainers@binaries.cc>',
      buildDate: 1797960000,
      depends: ['so:libc.musl-x86_64.so.1'],
      provides: ['cmd:rg=14.1.1-r1'],
    },
  ];
  assert.match(formatApkIndexText(entries), /^C:Q1AAAAAAAAAAAAAAAAAAAAAAAAAAA=$/m);

  const apkIndexGz = await buildSignedApkIndex(entries, secrets.apkPkcs8B64, {
    timestamp: 1797960000,
  });

  const streams = splitGzipStreams(Buffer.from(apkIndexGz));
  assert.equal(streams.length, 2, 'APKINDEX.tar.gz must consist of exactly 2 concatenated gzip streams');

  // Stream 1: signature tar MUST NOT have trailing 1024B zero EOF block (abuild-tar --cut)
  const sigTar = streams[0].raw;
  assert.equal(sigTar.length, 512 + 512, '4096-bit RSA signature (512B) + 512B ustar header = 1024B exact without EOF');
  const sigFiles = parseTarFiles(sigTar);
  const sigBytes = sigFiles.get('.SIGN.RSA256.binariescc.rsa.pub');
  assert.ok(sigBytes && sigBytes.length === 512, 'RSA-4096 signature must be 512 bytes');

  // Stream 2: index tar contains DESCRIPTION and APKINDEX
  const idxFiles = parseTarFiles(streams[1].raw);
  assert.equal(idxFiles.get('DESCRIPTION')?.toString('utf8'), 'binaries.cc Linux packages\n');
  assert.match(idxFiles.get('APKINDEX')?.toString('utf8') || '', /^P:ripgrep$/m);

  // Verify signature of raw compressed stream 2 bytes using REAL openssl!
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcc-apk-sig-'));
  try {
    const sigPath = path.join(tmpDir, 'sig.bin');
    const dataPath = path.join(tmpDir, 'index.tar.gz');
    fs.writeFileSync(sigPath, sigBytes);
    fs.writeFileSync(dataPath, streams[1].gz);

    const out = execFileSync(
      'openssl',
      ['dgst', '-sha256', '-verify', apkPubPath, '-signature', sigPath, dataPath],
      { encoding: 'utf8' }
    );
    assert.match(out, /Verified OK/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
