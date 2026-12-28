const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createActivity } = require('../services/ActivityService');

test('use is recorded at most once a minute, and again after a failure', async (t) => {
  t.mock.method(console, 'error', () => {});
  let time = 0;
  let broken = false;
  const queries = [];
  const activity = createActivity({
    query: async (sql) => { if (broken) throw new Error('offline'); queries.push(sql); }
  }, { now: () => time });
  const touches = () => queries.filter(sql => sql.includes('DO UPDATE SET last_used')).length;

  await activity.prepare();
  assert.equal(queries.length, 2);
  assert.equal(touches(), 0);
  await activity.used();
  await activity.used();
  assert.equal(touches(), 1);
  time = 60000;
  broken = true;
  await activity.used(); // Must not throw.
  broken = false;
  await activity.used();
  assert.equal(touches(), 2);
  assert.equal(queries.filter(sql => sql.includes('CREATE TABLE')).length, 1);
});
