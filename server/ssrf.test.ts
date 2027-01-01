import assert from 'node:assert/strict';
import http from 'node:http';
import { __internals, isBlockedIp, isPrivateOrLocalHost, isSafeExternalUrl } from './gogoanime.js';

const blockedIps = [
  '0.0.0.0',
  '0.1.2.3',
  '10.0.0.1',
  '10.255.255.254',
  '100.64.0.1',
  '100.127.255.254',
  '127.0.0.1',
  '127.255.255.1',
  '169.254.169.254',
  '172.16.0.1',
  '172.31.255.254',
  '192.0.0.1',
  '192.0.2.1',
  '192.168.1.1',
  '198.18.0.1',
  '224.0.0.1',
  '240.0.0.1',
  '::',
  '::1',
  'fc00::1',
  'fd12:3456::1',
  'fe80::1',
  'ff02::1',
  '::ffff:127.0.0.1',
  '::ffff:10.0.0.5',
  '::ffff:169.254.169.254',
  '::ffff:100.64.0.2',
  '::ffff:192.168.0.1',
  '::ffff:7f00:1',
  '::ffff:0a00:1',
];

for (const ip of blockedIps) {
  assert.equal(isBlockedIp(ip), true, `Expected IP to be blocked: ${ip}`);
}

const allowedIps = ['1.1.1.1', '8.8.8.8', '100.63.255.254', '100.128.0.1', '172.15.255.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'];
for (const ip of allowedIps) {
  assert.equal(isBlockedIp(ip), false, `Expected public IP to be allowed: ${ip}`);
}

assert.equal(isPrivateOrLocalHost('localhost'), true);
assert.equal(isPrivateOrLocalHost('sub.localhost'), true);
assert.equal(isPrivateOrLocalHost('service.local'), true);
assert.equal(isPrivateOrLocalHost('db.internal'), true);
assert.equal(isPrivateOrLocalHost('cdn.example.com'), false);

assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
assert.equal(isSafeExternalUrl('ftp://example.com/a'), false);
assert.equal(isSafeExternalUrl('http://[::ffff:127.0.0.1]/'), false);
assert.equal(isSafeExternalUrl('http://100.64.1.2/video.m3u8'), false);
assert.equal(isSafeExternalUrl('https://cdn.example.com/master.m3u8'), true);

// Verify safeFetchWithRedirects rejects private destinations even via direct call
async function runAsyncTests() {
  const srv = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.end('should-never-reach');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  try {
    await assert.rejects(
      () =>
        __internals.safeFetchWithRedirects(`http://127.0.0.1:${addr.port}/secret`, {
          headers: {},
          timeoutMs: 3000,
          validateHop: () => true,
        }),
      /Blocked/i
    );
    await assert.rejects(
      () =>
        __internals.safeFetchWithRedirects('https://evil.example/redirect', {
          headers: {},
          timeoutMs: 3000,
          validateHop: () => false,
        }),
      /allowlist/i
    );
  } finally {
    srv.close();
  }
  console.log(`SSRF tests passed (${blockedIps.length} blocked IPs, ${allowedIps.length} allowed IPs, hostname/redirect checks OK)`);
}

await runAsyncTests();
