const test = require('node:test')
const assert = require('node:assert/strict')
const sqlite3 = require('sqlite3').verbose()

test('sqlite3 native binding creates, writes, reads, and closes an isolated in-memory database', async () => {
  const db = new sqlite3.Database(':memory:')

  const run = (sql, params = []) => new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) return reject(error)
      resolve({ changes: this.changes, lastID: this.lastID })
    })
  })
  const all = (sql, params = []) => new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows))
  })
  const close = () => new Promise((resolve, reject) => {
    db.close(error => error ? reject(error) : resolve())
  })

  try {
    await run('CREATE TABLE fixture (id INTEGER PRIMARY KEY, value TEXT NOT NULL)')
    const inserted = await run('INSERT INTO fixture(value) VALUES (?)', ['synthetic'])
    assert.equal(inserted.changes, 1)
    const rows = await all('SELECT id, value FROM fixture')
    assert.deepEqual(rows, [{ id: inserted.lastID, value: 'synthetic' }])
  } finally {
    await close()
  }
})

test('PostgreSQL adapter dependencies remain importable alongside SQLite', () => {
  assert.equal(typeof require('pg').Pool, 'function')
  assert.equal(typeof require('../database/PostgreSQLSimulationDatabase'), 'function')
  assert.equal(typeof require('../database/SQLiteSimulationDatabase'), 'function')
})
