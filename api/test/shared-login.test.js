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
  PUBLIC_BASE_URL: 'https://app.example.test/base',
  SHARED_LOGIN_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })
};
const authConfig = {
  database: { defaultTenantId: 'default' },
  jwt: { secret: 'synthetic-secret-for-tests', expiresIn: '1h' },
  providers: { local: { bcryptRounds: 4 } },
  security: { corsOrigin: 'https://app.example.test', rateLimit: { windowMs: 60000, maxRequests: 1000 } }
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
  async getUserById(id) { return this.users.find(u => u.id === id) || null; }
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

let server, base, db, routes, provider;
const issued = new Map(); // code -> { challenge, token }
before(async () => {
  // Stands in for the login project's token address.
  const idp = express();
  idp.use(express.json());
  idp.post('/token', (req, res) => {
    const { challenge, token: accessToken } = issued.get(req.body.auth_code) || {};
    issued.delete(req.body.auth_code);
    const given = crypto.createHash('sha256').update(req.body.code_verifier).digest('base64url');
    if (!challenge || given !== challenge) return res.status(400).json({});
    res.json({ access_token: accessToken, refresh_token: 'never-forward-this' });
  });
  provider = idp.listen(0, '127.0.0.1');
  await new Promise(resolve => provider.once('listening', resolve));
  env.SHARED_LOGIN_TOKEN_URL = `http://127.0.0.1:${provider.address().port}/token`;
  routes = new AuthRoutes(authConfig, createSharedLogin(env));
  db = routes.userService.userDb = new FakeDb();
  const app = express();
  app.use('/auth', routes.getRouter());
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/auth`;
});
after(() => { server.close(); provider.close(); });

function token(claims = {}, { key = privateKey, kid = 'k1', algorithm = 'ES256', expiresIn = 300 } = {}) {
  return jwt.sign({
    sub: crypto.randomUUID(), role: 'authenticated', aud: 'authenticated',
    iss: 'https://login.example.test/auth/v1', email: 'New@example.test',
    user_metadata: { full_name: 'New Player' }, ...claims
  }, key, { algorithm, keyid: kid, expiresIn });
}
const ORIGIN = { origin: 'https://app.example.test' };

/** A minimal browser: keeps cookies and does not follow redirects. */
function browser() {
  const jar = new Map();
  const cookies = [];
  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(method === 'GET' ? {} : ORIGIN), ...(body ? { 'content-type': 'application/json' } : {}), ...headers
      },
      body: body && JSON.stringify(body)
    });
    for (const cookie of response.headers.getSetCookie()) {
      cookies.push(cookie);
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
      if (value) jar.set(name, value); else jar.delete(name);
    }
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location'), text,
      body: text.startsWith('{') ? JSON.parse(text) : null };
  }
  /** Goes to Google and back with the given access token. */
  async function google(accessToken, redirect = '/bank') {
    const start = await request(`/google?redirect=${encodeURIComponent(redirect)}`);
    const target = new URL(start.location);
    const code = crypto.randomUUID();
    issued.set(code, { challenge: target.searchParams.get('code_challenge'), token: accessToken });
    return { target, code, ...(await request(`/google/callback?code=${code}`)) };
  }
  return { request, google, jar, cookies };
}
const APP = 'https://app.example.test/base';
const link = (b, password) => b.request('/google/link', { method: 'POST', body: { password } });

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
  for (const candidate of bad) {
    const b = browser();
    assert.equal((await b.google(candidate)).location, `${APP}/login?error=google`);
    assert.equal(b.jar.size, 0);
  }
  assert.equal(db.users.length, 0);
});

test('creates one ordinary user, finds it again and opens the requested page', async () => {
  const sub = crypto.randomUUID();
  const b = browser();
  const first = await b.google(token({ sub, user_metadata: { full_name: 'New Player', role: 'admin' } }));
  assert.equal(first.target.searchParams.get('redirect_to'), `${APP}/api/auth/google/callback`);
  assert.equal(first.location, `${APP}/bank`);
  assert.deepEqual([...b.jar.keys()], ['ekosim_session']);
  assert.equal((await b.request('/profile')).body.data.user.username, 'New Player');

  const again = browser();
  await again.google(token({ sub, email: 'changed@example.test' }));
  assert.equal((await again.request('/profile')).body.data.user.id, db.users[0].id);
  assert.equal(db.users.length, 1);
  assert.equal(db.users[0].role, 'user');
  assert.equal(db.users[0].tenantId, 'default');
  assert.equal(require('bcryptjs').compareSync('!shared-login', db.users[0].password_hash), false);
});

test('no token from the login project or EkoSim is readable by a page', async () => {
  const b = browser();
  const accessToken = token({ email: 'private@example.test' });
  const result = await b.google(accessToken);
  for (const cookie of b.cookies) {
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
    assert.doesNotMatch(cookie, /Domain=/);
    assert.equal(cookie.includes(accessToken) || cookie.includes('never-forward-this'), false);
  }
  assert.equal((result.location + result.text).includes(accessToken), false);
});

test('a code works once, and only in the browser that started the login', async () => {
  const victim = browser();
  const { code } = await victim.google(token({ email: 'once@example.test' }));
  assert.equal((await victim.request(`/google/callback?code=${code}`)).location, `${APP}/login?error=google`);

  const attacker = browser();
  const start = new URL((await attacker.request('/google')).location);
  issued.set('stolen', { challenge: start.searchParams.get('code_challenge'), token: token() });
  const other = browser();
  assert.equal((await other.request('/google/callback?code=stolen')).location, `${APP}/login?error=google`);
  await other.request('/google');
  assert.equal((await other.request('/google/callback?code=stolen')).location, `${APP}/login?error=google`);
  assert.equal(other.jar.has('ekosim_session'), false);
});

test('the page to open afterwards always stays inside EkoSim', async () => {
  for (const redirect of ['https://evil.example.test', '//evil.example.test', '/\\evil.example.test', '@evil.example.test']) {
    const { location } = await browser().google(token({ email: `${crypto.randomUUID()}@example.test` }), redirect);
    assert.equal(new URL(location).origin, 'https://app.example.test', redirect);
  }
});

test('a taken username gets a suffix instead of failing', async () => {
  await browser().google(token({ email: 'second@example.test' }));
  assert.match(db.users.at(-1).username, /^New Player-[0-9a-f]{8}$/);
});

test('a matching email needs the existing password before it is linked', async () => {
  const passwordHash = require('bcryptjs').hashSync('correct-password', 4);
  const existing = await db.createUser({ username: 'Old', email: 'Old@example.test', passwordHash, role: 'user' });
  const sub = crypto.randomUUID();
  const claims = { sub, email: 'old@example.test' };
  const b = browser();
  assert.equal((await b.google(token(claims))).location, `${APP}/login?link=google`);
  assert.equal(b.jar.has('ekosim_session'), false);
  assert.equal((await b.request('/profile', { headers: { authorization: `Bearer ${b.jar.get('ekosim_login')}` } })).status, 403);
  assert.equal((await link(b, 'wrong-password')).status, 403);
  assert.equal((await link(b, { $ne: '' })).status, 400);
  assert.equal((await link(browser(), 'correct-password')).status, 401);
  assert.equal(db.identities.has(`https://login.example.test/auth/v1|${sub}`), false);
  const linked = await link(b, 'correct-password');
  assert.deepEqual([linked.status, linked.body.data.redirect], [200, '/bank']);
  assert.equal((await b.request('/profile')).body.data.user.id, existing.id);

  const later = browser();
  assert.equal((await later.google(token(claims))).location, `${APP}/bank`);
  existing.is_active = false;
  assert.equal((await browser().google(token(claims))).location, `${APP}/login?error=google`);
});

test('the session cookie changes data only from our own pages, and ends at logout', async () => {
  const b = browser();
  await b.google(token({ email: 'csrf@example.test' }));
  const put = (headers) => b.request('/profile', { method: 'PUT', body: {}, headers });
  assert.equal((await put()).status, 400, 'accepted, but there is nothing to change');
  assert.equal((await put({ origin: 'https://evil.example.test' })).status, 401);
  assert.equal((await put({ origin: 'null' })).status, 401);
  await b.request('/logout', { method: 'POST' });
  assert.equal(b.jar.size, 0);
  assert.equal((await b.request('/profile')).status, 401);
});

test('bad configuration disables the feature, and private keys are refused', async () => {
  assert.deepEqual((await browser().request('/shared-login')).body.data, { enabled: true });
  assert.equal(createSharedLogin({}), null);
  const secret = JSON.stringify({ keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'k1' }] });
  for (const wrong of [
    { SHARED_LOGIN_JWKS: '{"keys":[]}' }, { SHARED_LOGIN_JWKS: 'broken' }, { SHARED_LOGIN_JWKS: secret },
    { SHARED_LOGIN_PUBLISHABLE_KEY: '' }, { PUBLIC_BASE_URL: '' }, { PUBLIC_BASE_URL: `${APP}/` }
  ]) assert.equal(createSharedLogin({ ...env, ...wrong }), null, JSON.stringify(Object.keys(wrong)));

  const app = express();
  app.use('/auth', new AuthRoutes(authConfig, null).getRouter());
  const disabled = app.listen(0, '127.0.0.1');
  await new Promise(resolve => disabled.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${disabled.address().port}/auth`;
    assert.deepEqual((await (await fetch(`${url}/shared-login`)).json()).data, { enabled: false });
    for (const path of ['/google', '/google/callback?code=x']) assert.equal((await fetch(url + path)).status, 404);
  } finally { disabled.close(); }
});
