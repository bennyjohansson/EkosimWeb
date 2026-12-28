// Records when a logged-in person last used EkoSim. The simulation engine pauses when that is long ago.
const CREATE = `
  CREATE TABLE IF NOT EXISTS simulation_activity (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    last_used timestamptz NOT NULL DEFAULT now(),
    paused_at timestamptz,
    checked_at timestamptz
  )`;
const TOUCH = `
  INSERT INTO simulation_activity DEFAULT VALUES
  ON CONFLICT (id) DO UPDATE SET last_used = now()`;

function createActivity(pool, { every = 60000, now = Date.now } = {}) {
  let created = false;
  let last = -Infinity;
  const run = async (touch) => {
    try {
      if (!created) {
        await pool.query(CREATE);
        // A new installation counts as just used, so its simulation starts.
        await pool.query('INSERT INTO simulation_activity DEFAULT VALUES ON CONFLICT DO NOTHING');
        created = true;
      }
      if (touch) await pool.query(TOUCH);
    } catch (error) {
      last = -Infinity; // Try again at the next request.
      console.error('Recording use failed:', error.message);
    }
  };
  return {
    prepare: () => run(false),
    /** Never delays or fails the request; writes at most once a minute. */
    used() {
      if (now() - last < every) return undefined;
      last = now();
      return run(true);
    }
  };
}

module.exports = { createActivity };
