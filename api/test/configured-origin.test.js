const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const configuredOrigin = require('../middleware/ConfiguredOrigin');

test('browser API access permits only the configured app origin and still requires auth', async () => {
  const origin = 'https://35.226.113.17:8443';
  assert.throws(() => configuredOrigin('*'));
  assert.throws(() => configuredOrigin('https://example.test/path'));
  const app = express();
  app.use(configuredOrigin(origin));
  app.all('/protected', (_, res) => res.sendStatus(401));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/protected`;
  try {
    const own = await fetch(url, { headers: { Origin: origin } });
    assert.equal(own.status, 401);
    assert.equal(own.headers.get('access-control-allow-origin'), origin);
    assert.equal(own.headers.get('access-control-allow-credentials'), null);
    const foreign = await fetch(url, { headers: { Origin: 'https://35.226.113.17' } });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get('access-control-allow-origin'), null);
    const direct = await fetch(url);
    assert.equal(direct.status, 401);
    assert.equal(direct.headers.get('access-control-allow-origin'), null);
    const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: origin } });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.get('access-control-allow-headers').includes('Authorization'));
    assert.equal((await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://other.test' } })).status, 403);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
