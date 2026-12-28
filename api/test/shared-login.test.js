const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const express = require('express');

process.env.DATABASE_TYPE = 'postgresql';
// Log output from a test file can corrupt the Node 22 test runner's own messages and fail the run.
for (const method of ['log', 'warn', 'error']) console[method] = () => {};
const AuthRoutes = require('../routes/auth');
const { createSharedLogin } = require('../config/sharedLogin');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const env = {
  SHARED_LOGIN_URL: 'https://login.example.test',
  SHARED_LOGIN_PUBLISHABLE_KEY: 'sb_publishable_test',
  SHARED_LOGIN_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })
};
const authConfig = {
  database: { defaultTenantId: 'default' },
  jwt: { secret: 'synthetic-secret-for-tests', expiresIn: '1h' },
  providers: { local: { bcryptRounds: 4 } },
  security: { rateLimit: { windowMs: 60000, maxRequests: 1000 } }
};

/** In-memory stand-in with the same uniqueness rules as the PostgreSQL adapter. */
class FakeDb {
  users = []; identities = new Map();
  async initializeDatabase() {}
  async ensureIdentityTable() {}
  async getUserByIdentity(i, s) { return this.users.find(u => u.id === this.identities.get(`${i}|${s}`)) || null; }
  async findUserByEmail(e) { return this.users.find(u => u.email.toLowerCase() === e.toLowerCase()) || null; }
  async linkIdentity(id, i, s) { this.identities.set(`${i}|${s}`, id); }
  async updateLastLogin() {}
  async createUser(u) {
    if (this.users.some(x => x.username === u.username)) {
      throw Object.assign(new Error('duplicate'), { constraint: 'users_username_key' });
    }
    const row = { id: crypto.randomUUID(), is_active: true, password_hash: u.passwordHash, ...u };
    this.users.push(row);
    if (u.identity) this.identities.set(`${u.identity.issuer}|${u.identity.subject}`, row.id);
    return row;
  }
}

let server, base, db, routes;
before(async () => {
  routes = new AuthRoutes(authConfig, createSharedLogin(env));
  db = routes.userService.userDb = new FakeDb();
  const app = express();
  app.use('/auth', routes.getRouter());
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/auth`;
});
after(() => server.close());

function token(claims = {}, { key = privateKey, kid = 'k1', algorithm = 'ES256', expiresIn = 300 } = {}) {
  return jwt.sign({
    sub: crypto.randomUUID(), role: 'authenticated', aud: 'authenticated',
    iss: 'https://login.example.test/auth/v1', email: 'New@example.test',
    user_metadata: { full_name: 'New Player' }, ...claims
  }, key, { algorithm, keyid: kid, expiresIn });
}
async function login(accessToken, password) {
  const response = await fetch(`${base}/shared-login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken, password })
  });
  return { status: response.status, body: await response.json() };
}

test('rejects forged, expired and foreign logins without creating users', async () => {
  const bad = [
    undefined, '', 'nonsense',
    token({}, { key: other.privateKey }),
    token({}, { kid: 'unknown' }),
    token({}, { expiresIn: -120 }),
    token({ iss: 'https://evil.example.test/auth/v1' }),
    token({ aud: 'anon' }),
    token({ role: 'service_role' }),
    token({ sub: 'not-a-uuid' }),
    token({ email: '' }),
    token({ is_anonymous: true }),
    jwt.sign({ sub: crypto.randomUUID() }, authConfig.jwt.secret, { keyid: 'k1' })
  ];
  for (const candidate of bad) assert.equal((await login(candidate)).status, 401);
  assert.equal(db.users.length, 0);
});

test('creates one ordinary user and finds the same user again', async () => {
  const sub = crypto.randomUUID();
  const first = await login(token({ sub, user_metadata: { full_name: 'New Player', role: 'admin' } }));
  assert.equal(first.status, 200);
  const again = await login(token({ sub, email: 'changed@example.test' }));
  assert.equal(again.body.data.user.id, first.body.data.user.id);
  assert.equal(db.users.length, 1);
  assert.equal(db.users[0].role, 'user');
  assert.equal(db.users[0].tenantId, 'default');
  assert.equal(jwt.verify(first.body.data.token, authConfig.jwt.secret).userId, first.body.data.user.id);
  await assert.rejects(async () => {
    if (!require('bcryptjs').compareSync('!shared-login', db.users[0].password_hash)) throw new Error('no match');
  }, /no match/);
});

test('a taken username gets a suffix instead of failing', async () => {
  const result = await login(token({ email: 'second@example.test' }));
  assert.equal(result.status, 200);
  assert.match(result.body.data.user.username, /^New Player-[0-9a-f]{8}$/);
});

test('a matching email needs the existing password before it is linked', async () => {
  const passwordHash = require('bcryptjs').hashSync('correct-password', 4);
  const existing = await db.createUser({ username: 'Old', email: 'Old@example.test', passwordHash, role: 'user' });
  const sub = crypto.randomUUID();
  const claims = { sub, email: 'old@example.test' };
  const asked = await login(token(claims));
  assert.equal(asked.status, 409);
  assert.equal(asked.body.code, 'LINK_REQUIRED');
  assert.equal((await login(token(claims), 'wrong-password')).status, 403);
  assert.equal((await login(token(claims), { $ne: '' })).status, 409);
  assert.equal(db.identities.has(`https://login.example.test/auth/v1|${sub}`), false);
  const linked = await login(token(claims), 'correct-password');
  assert.equal(linked.body.data.user.id, existing.id);
  assert.equal((await login(token(claims))).body.data.user.id, existing.id);
  existing.is_active = false;
  assert.equal((await login(token(claims))).status, 403);
});

test('settings expose only public values, and bad configuration disables the feature', async () => {
  const settings = await (await fetch(`${base}/shared-login`)).json();
  assert.deepEqual(settings.data, { enabled: true, url: env.SHARED_LOGIN_URL, publishableKey: env.SHARED_LOGIN_PUBLISHABLE_KEY });
  assert.equal(createSharedLogin({}), null);
  assert.equal(createSharedLogin({ ...env, SHARED_LOGIN_JWKS: '{"keys":[]}' }), null);
  assert.equal(createSharedLogin({ ...env, SHARED_LOGIN_JWKS: 'broken' }), null);
  assert.equal(createSharedLogin({ ...env, SHARED_LOGIN_PUBLISHABLE_KEY: '' }), null);
  const secret = JSON.stringify({ keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'k1' }] });
  assert.equal(createSharedLogin({ ...env, SHARED_LOGIN_JWKS: secret }), null);
  const app = express();
  app.use('/auth', new AuthRoutes(authConfig, null).getRouter());
  const disabled = app.listen(0, '127.0.0.1');
  await new Promise(resolve => disabled.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${disabled.address().port}/auth/shared-login`;
    assert.deepEqual((await (await fetch(url)).json()).data, { enabled: false });
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  } finally { disabled.close(); }
});
