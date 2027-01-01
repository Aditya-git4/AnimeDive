import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from '../server.js';

const app = createApiApp();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address() as { port: number };

function get(path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port, path, headers },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode || 0));
      }
    );
    req.on('error', reject);
  });
}

try {
  // Confirm Express trust proxy is strictly 'loopback'
  assert.equal(app.get('trust proxy'), 'loopback');

  // Simulate requests behind Caddy where real client IP is 203.0.113.55
  // and attacker prepends rotating spoofed X-Forwarded-For prefixes.
  // /api/tmdb allows 30 req/min/IP.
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

  // A different real client IP behind Caddy must NOT be blocked
  const otherClientStatus = await get('/api/tmdb/search?q=test', {
    'X-Forwarded-For': '198.51.100.77',
  });
  assert.equal(otherClientStatus, 200, 'Expected distinct real client IP to still succeed');

  console.log('Rate limit & trust proxy anti-spoofing tests passed');
} finally {
  server.close();
}
