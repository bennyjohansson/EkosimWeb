const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { ipKeyGenerator } = require('express-rate-limit');
const servicePath = require.resolve('../services/UserService');
class SyntheticUserService { async initialize() {} }
require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: SyntheticUserService };
const AuthRoutes = require('../routes/auth');
const AuthMiddleware = require('../middleware/AuthMiddleware');

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function makeApp(trustLoopback = false) {
  const app = express();
  if (trustLoopback) app.set('trust proxy', 'loopback');
  const config = { database: { defaultTenantId: 'fixture' }, jwt: { secret: 'synthetic-only' },
    security: { rateLimit: { windowMs: 60000, maxRequests: 2 } } };
  app.use('/auth', new AuthRoutes(config).router);
  app.get('/protected/:myCountry', new AuthMiddleware(config).verifyToken(), (_, res) => res.sendStatus(200));
  app.get('/route/:country', (req, res) => res.json({ country: req.params.country, query: req.query }));
  return app;
}

test('default proxy trust ignores spoofed forwarding headers and protects anonymous routes', async () => {
  const app = makeApp();
  assert.equal(app.get('trust proxy'), false);
  await withServer(app, async base => {
    const login = ip => fetch(`${base}/auth/login`, { method: 'POST', headers: {
      'content-type': 'application/json', 'x-forwarded-for': ip }, body: '{}' });
    assert.equal((await login('192.0.2.1')).status, 400);
    assert.equal((await login('192.0.2.2')).status, 400);
    assert.equal((await login('192.0.2.3')).status, 429);
    assert.equal((await fetch(`${base}/protected/Testland`)).status, 401);
    const route = await fetch(`${base}/route/Test%20Land?x=1&x=2`);
    assert.deepEqual(await route.json(), { country: 'Test Land', query: { x: ['1', '2'] } });
  });
});

test('a trusted loopback proxy groups IPv4-mapped clients and separates IPv6 subnets', async () => {
  assert.equal(ipKeyGenerator('192.0.2.1'), ipKeyGenerator('::ffff:c000:201'));
  await withServer(makeApp(true), async base => {
    const login = ip => fetch(`${base}/auth/login`, { method: 'POST', headers: {
      'content-type': 'application/json', 'x-forwarded-for': ip }, body: '{}' });
    assert.equal((await login('192.0.2.1')).status, 400);
    assert.equal((await login('::ffff:192.0.2.1')).status, 400);
    assert.equal((await login('::ffff:c000:201')).status, 429);
    assert.equal((await login('2001:db8:1::1')).status, 400);
    assert.equal((await login('2001:db8:1::2')).status, 400);
    assert.equal((await login('2001:db8:1::3')).status, 429);
    assert.equal((await login('2001:db8:2::1')).status, 400);
  });
});
