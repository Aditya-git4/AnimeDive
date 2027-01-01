import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import http from 'node:http';

// Ensure server.ts does not auto-listen on import
process.env.VERCEL = '1';
const { createApiApp } = await import('../server.js');
const { resolveProxySignSecret } = await import('./gogoanime.js');

// 1. Verify secret guard: missing env generates distinct random 32-byte hex keys
const prevProxy = process.env.PROXY_SIGN_SECRET;
const prevStream = process.env.STREAM_PROXY_SECRET;
delete process.env.PROXY_SIGN_SECRET;
delete process.env.STREAM_PROXY_SECRET;
const gen1 = resolveProxySignSecret('');
const gen2 = resolveProxySignSecret('');
assert.equal(gen1.length, 64, 'Expected 32-byte hex ephemeral secret');
assert.notEqual(gen1, gen2, 'Expected fresh random secret each call');

// Verify retired public fallback string is explicitly rejected
const oldFile = execSync('git show 284b190:server/gogoanime.ts', { encoding: 'utf8' });
const oldMatch = oldFile.match(/PROXY_SIGN_SECRET\s*=\s*[\s\S]*?\|\|\s*'([^']+)'/);
assert.ok(oldMatch, 'Expected to locate retired fallback in git history for test');
assert.throws(
  () => resolveProxySignSecret(oldMatch[1]),
  /retired public fallback/i,
  'Expected retired fallback secret to be rejected'
);

if (prevProxy !== undefined) process.env.PROXY_SIGN_SECRET = prevProxy;
if (prevStream !== undefined) process.env.STREAM_PROXY_SECRET = prevStream;

// 2. Verify per-platform trust proxy values
delete process.env.VERCEL;
delete process.env.RENDER;
delete process.env.TRUST_PROXY;
const oracleApp = createApiApp();
assert.equal(oracleApp.get('trust proxy'), 'loopback', 'Oracle/local must trust only loopback');

process.env.RENDER = 'true';
const renderApp = createApiApp();
assert.equal(renderApp.get('trust proxy'), 1, 'Render must trust exactly 1 hop');
delete process.env.RENDER;

process.env.VERCEL = '1';
const vercelApp = createApiApp();
assert.equal(vercelApp.get('trust proxy'), 1, 'Vercel must trust exactly 1 hop');

// 3. Verify X-Forwarded-For spoofing cannot bypass rate limits behind local Caddy
delete process.env.VERCEL;
const testApp = createApiApp();
const server = http.createServer(testApp);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address() as { port: number };

function get(path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    req.on('error', reject);
  });
}

try {
  let hit429 = false;
  for (let i = 1; i <= 35; i++) {
    const status = await get('/api/tmdb/search?q=test', {
      'X-Forwarded-For': `1.2.3.${i}, 203.0.113.55`,
    });
    if (status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Expected 429 even when attacker spoofs X-Forwarded-For prefix');

  const otherClientStatus = await get('/api/tmdb/search?q=test', {
    'X-Forwarded-For': '198.51.100.77',
  });
  assert.equal(otherClientStatus, 200, 'Expected distinct real client IP to still succeed');

  console.log('Platform trust proxy, XFF anti-spoofing, and retired-secret guard tests passed');
} finally {
  server.close();
}
