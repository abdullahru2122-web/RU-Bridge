'use strict';

/*
 * RU Bridge — entry point.
 * Loads .env, checks the configuration, opens the database (running any pending migrations)
 * and starts the web server. The application itself is built in src/app.js.
 */
require('dotenv').config({ quiet: true });
const { loadConfig, validateConfig } = require('./src/config');
const { createApp } = require('./src/app');

let started;
try {
  const config = validateConfig(loadConfig());
  started = { config, ...createApp(config) };
} catch (error) {
  console.error(`\nRU Bridge could not start:\n  ${error.message}\n`);
  process.exit(1);
}

const { app, config } = started;
const server = app.listen(config.port, () => {
  console.log('\nRU Bridge is running.');
  console.log(`  Website:   http://localhost:${config.port}`);
  console.log(`  Health:    http://localhost:${config.port}/api/health`);
  console.log(`  Database:  ${config.databaseUrl ? 'Supabase PostgreSQL (schema: ru_bridge)' : config.dbPath}`);
  console.log('  Admin passwords and account status are never reset when the server restarts.\n');
});

function shutdown() {
  server.close(() => {
    try { started.db.close(); } catch (_) { /* already closed */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
