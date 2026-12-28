const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const servicePath = require.resolve('../services/UserService');
const registrations = [];
class TestUserService {
  async initialize() {}
  async registerUser(input) { registrations.push(input); return { id: 'synthetic', ...input }; }
  generateToken(user, tenant) {
    assert.equal(user.role, 'user');
    assert.equal(tenant, 'app-tenant');
    return require('jsonwebtoken').sign({}, 'synthetic', { expiresIn: 60 });
  }
}
require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: TestUserService };
const AuthRoutes = require('../routes/auth');

test('public registration rejects privilege and tenant injection before creating users', async () => {
  const app = express();
  app.use('/auth', new AuthRoutes({
    database: { defaultTenantId: 'app-tenant' },
    security: { corsOrigin: 'https://ekosim.example.test', rateLimit: { windowMs: 60000, maxRequests: 100 } }
  }).router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/auth/register`;
  const base = { username: 'Synthetic', email: 'synthetic@example.test', password: 'test-password-long' };
  async function submit(body, tenant) {
    return fetch(url, { method: 'POST', headers: {
      'content-type': 'application/json', ...(tenant === undefined ? {} : { 'x-tenant-id': tenant })
    }, body: JSON.stringify(body) });
  }
  try {
    for (const role of ['admin', 'test', '', null, ['user'], { role: 'user' }]) {
      assert.equal((await submit({ ...base, role })).status, 400);
    }
    assert.equal((await submit(base, 'other-app')).status, 400);
    assert.equal(registrations.length, 0);
    assert.equal((await submit({ ...base, assignedCountry: 'Bennyland' })).status, 201);
    assert.equal((await submit({ ...base, role: 'user' }, 'app-tenant')).status, 201);
    assert.equal(registrations.length, 2);
    assert.equal(registrations[0].role, 'user');
    assert.equal(registrations[0].tenantId, 'app-tenant');
    assert.equal(registrations[0].assignedCountry, 'Bennyland');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
