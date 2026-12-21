import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARCH_DEPS_RE,
  assertSameOriginRequest,
  isCleanOptInstallDir,
  isSafeHttpsUrl,
  isSafeIconUrl,
  isValidDepsJson,
} from '../functions/_lib/validation.ts';

test('isCleanOptInstallDir allows clean /opt paths and blocks traversal', () => {
  assert.equal(isCleanOptInstallDir(''), true);
  assert.equal(isCleanOptInstallDir('/opt/my-app'), true);
  assert.equal(isCleanOptInstallDir('/opt/binariescc/app_v1.2'), true);

  assert.equal(isCleanOptInstallDir('/'), false);
  assert.equal(isCleanOptInstallDir('/opt'), false);
  assert.equal(isCleanOptInstallDir('/usr/local/bin'), false);
  assert.equal(isCleanOptInstallDir('/opt/..'), false);
  assert.equal(isCleanOptInstallDir('/opt/../etc'), false);
  assert.equal(isCleanOptInstallDir('/opt/app/..'), false);
  assert.equal(isCleanOptInstallDir('/opt/app/./sub'), false);
  assert.equal(isCleanOptInstallDir('/opt/app;rm'), false);
});

test('isSafeHttpsUrl and isSafeIconUrl block SSRF/local hosts and unsafe schemes', () => {
  assert.equal(isSafeHttpsUrl('https://github.com/BurntSushi/ripgrep/releases'), true);
  assert.equal(isSafeHttpsUrl('http://github.com/file.tar.gz'), false);
  assert.equal(isSafeHttpsUrl('https://127.0.0.1/secret'), false);
  assert.equal(isSafeHttpsUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeHttpsUrl('https://10.0.0.5/internal'), false);
  assert.equal(isSafeHttpsUrl('https://192.168.1.1/router'), false);
  assert.equal(isSafeHttpsUrl('https://172.16.0.1/internal'), false);

  assert.equal(isSafeIconUrl('/icons/ripgrep.svg'), true);
  assert.equal(isSafeIconUrl('/icons/../etc/passwd'), false);
  assert.equal(isSafeIconUrl('javascript:alert(1)'), false);
});

test('ARCH_DEPS_RE and isValidDepsJson allow valid deps and reject shell metacharacters', () => {
  assert.equal(ARCH_DEPS_RE.test('python3'), true);
  assert.equal(ARCH_DEPS_RE.test('glibc gcc-libs python>=3.10'), true);
  assert.equal(ARCH_DEPS_RE.test('python3; rm -rf /'), false);
  assert.equal(ARCH_DEPS_RE.test('$(whoami)'), false);

  assert.equal(isValidDepsJson(''), true);
  assert.equal(isValidDepsJson('["glibc","gtk4"]'), true);
  assert.equal(isValidDepsJson('{"arch":["glibc"],"deb":["libc6"]}'), true);
  assert.equal(isValidDepsJson('{"arch":[123]}'), false);
  assert.equal(isValidDepsJson('{invalid'), false);
});

test('assertSameOriginRequest allows same-origin/GET and blocks cross-origin mutations', () => {
  const getReq = new Request('https://binaries.cc/api/admin/jobs', {
    method: 'GET',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(assertSameOriginRequest(getReq), null);

  const sameOriginPost = new Request('https://binaries.cc/api/auth/logout', {
    method: 'POST',
    headers: { Origin: 'https://binaries.cc', 'Sec-Fetch-Site': 'same-origin' },
  });
  assert.equal(assertSameOriginRequest(sameOriginPost), null);

  const crossOriginPost = new Request('https://binaries.cc/api/auth/logout', {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
  });
  const crossRes = assertSameOriginRequest(crossOriginPost);
  assert.ok(crossRes);
  assert.equal(crossRes.status, 403);

  const crossSiteNoOrigin = new Request('https://binaries.cc/api/auth/account', {
    method: 'DELETE',
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  const fetchSiteRes = assertSameOriginRequest(crossSiteNoOrigin);
  assert.ok(fetchSiteRes);
  assert.equal(fetchSiteRes.status, 403);
});
