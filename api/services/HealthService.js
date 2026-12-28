const { Pool } = require('pg');

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

// 'paused' or 'resuming' while nobody uses EkoSim or someone just returned. Only counts while the
// engine keeps checking in, so an engine that stopped during a pause is still reported.
async function enginePause(pool, maxAgeSeconds) {
  try {
    const { rows } = await pool.query(
      `SELECT paused_at IS NOT NULL AS paused FROM simulation_activity
       WHERE checked_at > now() - $1::int * interval '1 second'`, [maxAgeSeconds]);
    return rows.length ? (rows[0].paused ? 'paused' : 'resuming') : null;
  } catch (error) {
    if (error.code === '42P01') return null; // The table does not exist yet.
    throw error;
  }
}

function createHealthHandlers(pool, maxAgeSeconds = 120) {
  return {
    async ready(req, res) {
      try {
        await pool.query('SELECT 1');
        res.status(200).json({ status: 'ready', database: 'available' });
      } catch (error) {
        res.status(503).json({ status: 'unavailable', database: 'unavailable' });
      }
    },
    async simulation(req, res) {
      try {
        const result = await pool.query(`
          SELECT city_name, MAX(time) AS cycle,
            EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MAX(created_at)))::float8 AS age_seconds
          FROM time_data GROUP BY city_name ORDER BY city_name
        `);
        const activity = await enginePause(pool, maxAgeSeconds);
        const fresh = result.rows.length > 0 && result.rows.every(row =>
          row.age_seconds !== null && Number.isFinite(Number(row.age_seconds)) &&
          Number(row.age_seconds) >= -5 && Number(row.age_seconds) <= maxAgeSeconds);
        const status = activity === 'paused' ? 'paused' : fresh ? 'advancing'
          : activity || (result.rows.length ? 'stale' : 'starting');
        res.status(fresh || activity ? 200 : 503).json({
          status,
          maxAgeSeconds,
          cities: result.rows
        });
      } catch (error) {
        res.status(503).json({ status: 'unavailable' });
      }
    }
  };
}

function registerHealthRoutes(app, databaseConfig) {
  const config = databaseConfig.postgresql;
  const pool = new Pool({
    ...config,
    max: 1,
    connectionTimeoutMillis: 1500,
    idleTimeoutMillis: 10000,
    statement_timeout: 1500,
    query_timeout: 2000,
    allowExitOnIdle: true
  });
  pool.on('error', error => console.error('Health database connection failed:', error.message));
  const handlers = createHealthHandlers(pool,
    positiveInteger(process.env.SIMULATION_MAX_AGE_SECONDS, 120));
  app.get('/ready', handlers.ready);
  app.get('/health/simulation', handlers.simulation);
  return pool;
}

module.exports = { createHealthHandlers, registerHealthRoutes };
