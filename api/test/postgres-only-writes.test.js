const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const express = require('express');
const { createSimulationWriter } = require('../DBConnection');
const { registerSimulationWrites } = require('../routes/simulationWrites');

const apiDir = path.join(__dirname, '..');
const blockSqlite = path.join(__dirname, 'fixtures', 'block-sqlite.cjs');

// Uses the real routes and SQL builder; only the PostgreSQL pool is replaced.
async function withApi({ query, readonly = false }, run) {
  const queries = [];
  const pool = { query: async (sql, params) => { queries.push({ sql, params }); return query(); } };
  const app = express();
  app.use(express.json());
  registerSimulationWrites(app, {
    writer: createSimulationWriter(pool),
    requireWriteAccess: (req, res, next) => readonly ? res.status(403).json({ error: 'readonly' }) : next()
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const put = (url, body) => fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  try { await run(put, queries); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

const PARAMETER_URL = '/ekosim/put/Bennyland';
const COMPANY_URL = '/ekosim/putCompanyParameter/Bennyland?myCompany=';

test('parameter write goes to PostgreSQL once and returns the JSON the web client expects', async () => {
  await withApi({ query: () => ({ rowCount: 1 }) }, async (put, queries) => {
    for (const value of [0.5, '0.5', 0]) {
      const response = await put(PARAMETER_URL, { PARAMETER: 'TargetInterestRate', VALUE: value });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.message, 'success');
      assert.match(body.data, /in PostgreSQL$/);
      assert.doesNotMatch(body.data, /sqlite/i);
    }
    assert.deepEqual(queries.map(q => q.params), [
      ['Bennyland', 'TargetInterestRate', 0.5], ['Bennyland', 'TargetInterestRate', 0.5],
      ['Bennyland', 'TargetInterestRate', 0]
    ]);
    assert.ok(queries.every(q => /INSERT INTO parameters/.test(q.sql)));
  });
});

test('company write targets one company or all, and binds every value', async () => {
  await withApi({ query: () => ({ rowCount: 2 }) }, async (put, queries) => {
    const one = await put(COMPANY_URL + encodeURIComponent("O'Neil"), { PARAMETER: 'WAGE_CONST', VALUE: 0.4 });
    assert.equal(one.status, 200);
    assert.match(await one.text(), /in PostgreSQL$/);
    assert.equal((await put(COMPANY_URL + '*', { PARAMETER: 'PBR', VALUE: 0 })).status, 200);
    assert.deepEqual(queries[0].params, [0.4, 'Bennyland', "O'Neil"]);
    assert.match(queries[0].sql, /SET wage_const = \$1/);
    assert.deepEqual(queries[1].params, [0, 'Bennyland']);
    assert.doesNotMatch(queries[1].sql, /company_name/);
  });
});

test('a failed PostgreSQL write is reported as a failure', async () => {
  const offline = () => { throw new Error('connect ECONNREFUSED secret-host'); };
  await withApi({ query: offline }, async put => {
    for (const [url, parameter] of [[PARAMETER_URL, 'TargetInterestRate'], [COMPANY_URL + 'Acme', 'PBR']]) {
      const response = await put(url, { PARAMETER: parameter, VALUE: 1 });
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(body.message, 'error');
      assert.match(body.error, /not saved/);
      assert.doesNotMatch(body.error, /secret-host/);
    }
  });
  const rejected = () => { throw Object.assign(new Error('out of range'), { code: '22003' }); };
  await withApi({ query: rejected }, async put => {
    assert.equal((await put(COMPANY_URL + 'Acme', { PARAMETER: 'CAPITAL', VALUE: 1e20 })).status, 400);
  });
  await withApi({ query: () => ({ rowCount: 0 }) }, async put => {
    assert.equal((await put(COMPANY_URL + 'Missing', { PARAMETER: 'PBR', VALUE: 1 })).status, 404);
  });
});

test('invalid requests and read-only users never reach the database', async () => {
  const query = () => ({ rowCount: 1 });
  await withApi({ query }, async (put, queries) => {
    for (const VALUE of [undefined, null, '', ' ', 'abc', true, [1], { a: 1 }]) {
      assert.equal((await put(PARAMETER_URL, { PARAMETER: 'P', VALUE })).status, 400);
      assert.equal((await put(COMPANY_URL + 'Acme', { PARAMETER: 'PBR', VALUE })).status, 400);
    }
    for (const PARAMETER of [undefined, 'pbr = 1, capital', 'constructor', '__proto__', ['PBR']]) {
      assert.equal((await put(COMPANY_URL + 'Acme', { PARAMETER, VALUE: 1 })).status, 400);
    }
    assert.equal((await put(PARAMETER_URL, { VALUE: 1 })).status, 400);
    assert.equal((await put('/ekosim/putCompanyParameter/Bennyland', { PARAMETER: 'PBR', VALUE: 1 })).status, 400);
    assert.equal(queries.length, 0);
  });
  await withApi({ query, readonly: true }, async (put, queries) => {
    assert.equal((await put(PARAMETER_URL, { PARAMETER: 'P', VALUE: 1 })).status, 403);
    assert.equal((await put(COMPANY_URL + 'Acme', { PARAMETER: 'PBR', VALUE: 1 })).status, 403);
    assert.equal(queries.length, 0);
  });
});

function serverEnv(port, overrides = {}) {
  return {
    PATH: process.env.PATH, PORT: String(port), NODE_ENV: 'test', DATABASE_TYPE: 'postgresql',
    JWT_SECRET: 'synthetic-test-secret-0123456789abcdef', SESSION_SECRET: 'synthetic-session-0123456789abcdef',
    // Nothing listens here: the API must stay up and must not look elsewhere for data.
    POSTGRES_HOST: '127.0.0.1', POSTGRES_PORT: '1', POSTGRES_PASSWORD: 'synthetic', ...overrides
  };
}

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => probe.once('listening', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test('the real server never loads SQLite, even with PostgreSQL offline', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['--require', blockSqlite, 'server.js'], { cwd: apiDir, env: serverEnv(port) });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  try {
    let healthy = false;
    for (let i = 0; i < 100 && !healthy && child.exitCode === null; i++) {
      healthy = await fetch(`${base}/health`).then(r => r.ok, () => false);
      if (!healthy) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(healthy, output);
    assert.equal((await fetch(`${base}/ready`)).status, 503);
    for (const url of [PARAMETER_URL, COMPANY_URL + 'Acme']) {
      assert.equal((await fetch(base + url, { method: 'PUT' })).status, 401);
      const attempt = token => fetch(base + url, { method: 'PUT', headers: { authorization: `Bearer ${token}` } });
      assert.equal((await attempt('forged')).status, 401);
      // A valid session is not reported as invalid just because the database is down.
      const { JWT_SECRET } = serverEnv(port);
      assert.equal((await attempt(jwt.sign({ userId: 'synthetic' }, JWT_SECRET))).status, 503);
    }
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.test', password: 'synthetic' })
    });
    assert.ok(login.status >= 400, `login answered ${login.status} without a database`);
    assert.equal(child.exitCode, null, output);
    assert.doesNotMatch(output, /SQLITE_BLOCKED/);
  } finally {
    child.kill();
  }
});

test('the server refuses to start on SQLite or an unknown database type', () => {
  for (const DATABASE_TYPE of ['sqlite', 'postgres']) {
    const result = spawnSync(process.execPath, ['server.js'], {
      cwd: apiDir, env: serverEnv(0, { DATABASE_TYPE }), encoding: 'utf8', timeout: 10000
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /postgresql/);
  }
});
