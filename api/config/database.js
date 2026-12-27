/**
 * Database configuration for EkoSim
 * PostgreSQL is the live data store. 'sqlite' is only for reading legacy files
 * offline and must be requested explicitly; any other value is an error, so a
 * typo cannot silently select SQLite.
 */

const type = process.env.DATABASE_TYPE || 'postgresql';
if (type !== 'postgresql' && type !== 'sqlite') {
  throw new Error(`Unsupported DATABASE_TYPE '${type}': use 'postgresql'`);
}

const databaseConfig = {
  // Database type: 'sqlite' or 'postgresql'
  type,
  
  // SQLite configuration
  sqlite: {
    path: './myDB/',
  },
  
  // PostgreSQL configuration
  postgresql: {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: process.env.POSTGRES_PORT || 5432,
    database: process.env.POSTGRES_DB || 'ekosim',
    user: process.env.POSTGRES_USER || 'ekosim',
    password: process.env.POSTGRES_PASSWORD || 'dev_password_change_in_production',
    max: 10, // max connections in pool
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  }
};

module.exports = databaseConfig;
