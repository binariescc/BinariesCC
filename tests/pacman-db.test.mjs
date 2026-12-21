import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  buildPacmanRepoArchive,
  buildUstarTar,
  formatPacmanDesc,
  formatPacmanFiles,
  normalizeArchPkgver,
} from '../functions/_lib/pacman-db.ts';

function readTarEntries(tarBytes) {
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    const name = Buffer.from(header.subarray(0, 100)).toString('utf8').replace(/\0.*$/, '');
    const prefix = Buffer.from(header.subarray(345, 500)).toString('utf8').replace(/\0.*$/, '');
    const fullName = prefix ? `${prefix}/${name}` : name;
    const sizeOct = Buffer.from(header.subarray(124, 136)).toString('utf8').replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeOct || '0', 8);
    const storedChk = Number.parseInt(
      Buffer.from(header.subarray(148, 156)).toString('utf8').replace(/\0.*$/, '').trim(),
      8
    );

    let computedChk = 0;
    for (let i = 0; i < 512; i++) {
      computedChk += i >= 148 && i < 156 ? 0x20 : header[i];
    }
    assert.equal(storedChk, computedChk, `tar checksum mismatch for ${fullName}`);

    offset += 512;
    const content = Buffer.from(tarBytes.subarray(offset, offset + size)).toString('utf8');
    entries.push({ name: fullName, size, content });
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

test('normalizeArchPkgver strips leading v and normalizes hyphens/spaces', () => {
  assert.equal(normalizeArchPkgver('v1.2.3-rc1'), '1.2.3.rc1');
  assert.equal(normalizeArchPkgver(' 16.0.0 '), '16.0.0');
});

test('formatPacmanDesc emits valid Arch desc blocks and sanitizes newlines', () => {
  const desc = formatPacmanDesc({
    slug: 'ripgrep',
    version: 'v16.0.0',
    pkgrel: 2,
    filename: 'ripgrep-16.0.0-2-x86_64.pkg.tar.zst',
    description: 'Fast\nregex\r\nsearch',
    license: 'MIT',
    arch: 'x86_64',
    sizeBytes: 123456,
    installedSize: 456789,
    buildDate: 1766000000,
    packager: 'binaries.cc <maintainers@binaries.cc>',
    sha256: 'A'.repeat(64),
    pgpSigB64: 'SGVsbG8= \n',
    depends: ['glibc', 'gcc-libs'],
    files: ['usr/bin/rg'],
  });

  assert.match(desc, /%NAME%\nripgrep\n/);
  assert.match(desc, /%VERSION%\n16\.0\.0-2\n/);
  assert.match(desc, /%DESC%\nFast regex search\n/);
  assert.match(desc, new RegExp(`%SHA256SUM%\\n${'a'.repeat(64)}\\n`));
  assert.match(desc, /%PGPSIG%\nSGVsbG8=\n/);
  assert.match(desc, /%DEPENDS%\nglibc\ngcc-libs/);
});

test('buildPacmanRepoArchive emits valid gzipped ustar db and files archives', async () => {
  const pkg = {
    slug: 'ripgrep',
    version: '16.0.0',
    pkgrel: 1,
    filename: 'ripgrep-16.0.0-1-x86_64.pkg.tar.zst',
    description: 'Fast search',
    license: 'MIT',
    arch: 'x86_64',
    sizeBytes: 2048,
    installedSize: 4096,
    buildDate: 1766000000,
    packager: 'binaries.cc <maintainers@binaries.cc>',
    sha256: 'b'.repeat(64),
    pgpSigB64: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=',
    depends: ['glibc'],
    files: ['/usr/bin/rg', '.PKGINFO', 'usr/share/doc/rg/README'],
  };

  const gz = await buildPacmanRepoArchive([pkg], true);
  const tarBytes = zlib.gunzipSync(gz);
  const entries = readTarEntries(tarBytes);

  assert.deepEqual(
    entries.map((e) => e.name),
    ['ripgrep-16.0.0-1/', 'ripgrep-16.0.0-1/desc', 'ripgrep-16.0.0-1/files']
  );
  assert.match(entries[1].content, /%FILENAME%\nripgrep-16\.0\.0-1-x86_64\.pkg\.tar\.zst/);
  assert.equal(
    entries[2].content,
    formatPacmanFiles(['/usr/bin/rg', '.PKGINFO', 'usr/share/doc/rg/README'])
  );
  assert.ok(!entries[2].content.includes('.PKGINFO'));
});

test('buildUstarTar splits long nested paths safely and rejects empty-tail long dirs', () => {
  const longDir = `${'a'.repeat(60)}/${'b'.repeat(60)}/`;
  const tar = buildUstarTar([{ name: longDir, type: 'dir', mtime: 1766000000 }]);
  const entries = readTarEntries(tar);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, longDir);

  assert.throws(
    () => buildUstarTar([{ name: `${'a'.repeat(110)}/`, type: 'dir', mtime: 1766000000 }]),
    /Tar entry path too long/
  );
});
