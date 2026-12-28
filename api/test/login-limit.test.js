const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// The real server, reached the way production does: the visitor may send any X-Forwarded-For, the
// host's Nginx appends the visitor's address and the frontend container appends the host's.
test('login attempts are counted per visitor, whatever they claim', async () => {
  const port = await freePort();
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port), DATABASE_TYPE: 'postgresql',
      POSTGRES_HOST: '127.0.0.1', POSTGRES_PORT: '1', POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'p'.repeat(40),
      POSTGRES_DB: 'test', JWT_SECRET: 'j'.repeat(40), SESSION_SECRET: 's'.repeat(40),
      CORS_ORIGIN: 'https://ekosim.example.test', TRUSTED_PROXY_HOPS: '2'
    },
    stdio: 'ignore'
  });
  const remaining = async (forwardedFor) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/shared-login`, {
      headers: { 'x-forwarded-for': forwardedFor }
    });
    await response.arrayBuffer();
    return Number(response.headers.get('ratelimit-remaining'));
  };
  try {
    let first;
    for (let attempt = 0; attempt < 50 && first === undefined; attempt++) {
      first = await remaining('203.0.113.1, 172.18.0.1').catch(() => undefined);
      if (first === undefined) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(first > 0);
    assert.equal(await remaining('203.0.113.2, 172.18.0.1'), first, 'another visitor has their own limit');
    assert.equal(await remaining('198.51.100.7, 203.0.113.1, 172.18.0.1'), first - 1, 'a made-up address changes nothing');
  } finally {
    server.kill();
  }
});
