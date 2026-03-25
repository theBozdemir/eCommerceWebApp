const { Pool } = require('pg');

try {
  require('dotenv').config();
} catch (_) {
  /* dotenv is optional */
}

/**
 * Pool options for PostgreSQL. Prefer DATABASE_URL; otherwise use PG* variables.
 */
function getPoolConfig() {
  const max = parseInt(process.env.PGPOOL_MAX || '10', 10);

  if (process.env.DATABASE_URL) {
    return {
      connectionString: process.env.DATABASE_URL,
      ssl:
        process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
      max,
    };
  }

  return {
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    user: process.env.PGUSER || 'practise',
    password: process.env.PGPASSWORD || 'practise',
    database: process.env.PGDATABASE || 'practise_shop',
    max,
  };
}

function createPool() {
  return new Pool(getPoolConfig());
}

module.exports = { getPoolConfig, createPool };
