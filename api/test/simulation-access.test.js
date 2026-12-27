const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { requireAuthentication, requireCountryAccess } = require('../middleware/SimulationAccess');

async function serve(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function fixture(authAvailable = true) {
  const calls = { country: 0, handlers: 0 };
  const auth = authAvailable ? {
    verifyToken: () => (req, res, next) => {
      const token = req.get('authorization');
      if (token === 'Bearer valid-own') req.user = { id: 'own-user' };
      else if (token === 'Bearer valid-other') req.user = { id: 'other-user' };
      else return res.status(401).json({ error: 'unauthorized' });
      next();
    },
    requireCountryAccess: () => (req, res, next) => {
      calls.country++;
      if (req.params.myCountry || req.params.cityName) {
        if (req.user.id !== 'own-user') return res.status(403).json({ error: 'forbidden' });
      }
      next();
    }
  } : null;
  const app = express();
  const authGate = requireAuthentication(auth);
  const countryGate = requireCountryAccess(auth);
  app.use('/ekosim', authGate, countryGate);
  app.use('/api/simulation', authGate, countryGate);
  const paths = [
    ['get', '/ekosim/read/:myCountry'], ['get', '/ekosim/getAllParameters/:myCountry'],
    ['get', '/ekosim/getCompany/:myCountry'], ['get', '/ekosim/moneytable/update/:myCountry'],
    ['get', '/ekosim/timetable/update/:myCountry'], ['get', '/ekosim/companytable/update/:myCountry'],
    ['put', '/ekosim/put/:myCountry'], ['put', '/ekosim/putCompanyParameter/:myCountry'],
    ['get', '/api/simulation/companies/:cityName'], ['get', '/api/simulation/events/:cityName'],
    ['get', '/ekosim/worldtable/'], ['get', '/ekosim/getHighScore/'], ['get', '/ekosim/getAvailableCountries']
  ];
  for (const [method, path] of paths) app[method](path, (req, res) => {
    calls.handlers++;
    res.json({ ok: true, country: req.params.myCountry || req.params.cityName || null });
  });
  return { app, calls, paths };
}

test('all simulation paths require a valid token; missing auth fails closed', async () => {
  const { app, paths } = fixture();
  await serve(app, async base => {
    for (const [method, path] of paths) {
      const url = base + path.replace(':myCountry', 'Mine').replace(':cityName', 'Mine');
      for (const headers of [{}, { authorization: 'Bearer invalid' }]) {
        assert.equal((await fetch(url, { method, headers })).status, 401, `${method} ${path}`);
      }
    }
  });
  const unavailable = fixture(false);
  await serve(unavailable.app, async base => {
    assert.equal((await fetch(`${base}/ekosim/worldtable/`)).status, 503);
    assert.equal((await fetch(`${base}/api/simulation/events/Mine`)).status, 503);
  });
});

test('own country and city handlers run; foreign access is denied before handlers', async () => {
  const { app, calls } = fixture();
  await serve(app, async base => {
    for (const path of ['/ekosim/read/Mine', '/ekosim/getAllParameters/Mine', '/ekosim/getCompany/Mine',
      '/ekosim/moneytable/update/Mine', '/ekosim/timetable/update/Mine', '/ekosim/companytable/update/Mine',
      '/api/simulation/companies/Mine', '/api/simulation/events/Mine']) {
      assert.equal((await fetch(base + path, { headers: { authorization: 'Bearer valid-own' } })).status, 200, path);
    }
    for (const path of ['/ekosim/read/Other', '/ekosim/getAllParameters/Other', '/ekosim/getCompany/Other',
      '/ekosim/moneytable/update/Other', '/ekosim/timetable/update/Other', '/ekosim/companytable/update/Other',
      '/api/simulation/companies/Other', '/api/simulation/events/Other']) {
      const response = await fetch(base + path, { headers: { authorization: 'Bearer valid-other' } });
      assert.equal(response.status, 403, path);
    }
    const handlerCallsAfterForeign = calls.handlers;
    assert.equal(handlerCallsAfterForeign, 8);
    for (const path of ['/ekosim/worldtable/', '/ekosim/getHighScore/', '/ekosim/getAvailableCountries']) {
      assert.equal((await fetch(base + path, { headers: { authorization: 'Bearer valid-other' } })).status, 200, path);
    }
    assert.equal(calls.handlers, 11);
  });
});
