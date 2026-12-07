'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createPostgresSyncDatabase } = require('./pg-sync');
const { migrations } = require('./migrations');

/** Opens the SQLite database and applies pending migrations. Never deletes user data. */
function openDatabase(dbPath, { log = console.log, databaseUrl = process.env.DATABASE_URL || '' } = {}) {
  if (databaseUrl) {
    const db = createPostgresSyncDatabase(databaseUrl);
    db.isPostgres = true;
    try {
      runMigrations(db, dbPath, log);
      // Preserve SQLite's case-insensitive email uniqueness in PostgreSQL.
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email))');
      return db;
    } catch (error) {
      try { db.close(); } catch (_) { /* preserve the original startup error */ }
      throw error;
    }
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.isPostgres = false;
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  runMigrations(db, dbPath, log);
  return db;
}

function appliedVersions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  return new Set(db.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version)));
}

function hasUserData(db) {
  if (db.isPostgres) {
    const table = db.prepare("SELECT to_regclass('ru_bridge.users') AS name").get();
    if (!table?.name) return false;
  } else {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
    if (!table) return false;
  }
  return Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n) > 0;
}

/** Saves a consistent copy of the database before changing its structure. */
function backupBeforeMigrating(db, dbPath, version, log) {
  if (dbPath === ':memory:') return null;
  const backupDir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupDir, `${path.basename(dbPath, path.extname(dbPath))}-before-v${version}-${stamp}.sqlite`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  log(`Database backup saved before migration: ${path.relative(process.cwd(), target)}`);
  return target;
}

function runMigrations(db, dbPath, log = () => {}) {
  const done = appliedVersions(db);
  const pending = migrations.filter((m) => !done.has(m.version)).sort((a, b) => a.version - b.version);
  if (!pending.length) return [];
  if (!db.isPostgres && hasUserData(db)) backupBeforeMigrating(db, dbPath, pending[0].version, log);
  const applied = [];
  for (const migration of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)')
        .run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
      applied.push(migration.version);
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* already rolled back */ }
      error.message = `Database migration ${migration.version} (${migration.name}) failed: ${error.message}`;
      throw error;
    }
  }
  if (!db.isPostgres) {
    const check = db.prepare('PRAGMA foreign_key_check').all();
    if (check.length) throw new Error(`Database foreign-key check failed after migration: ${JSON.stringify(check.slice(0, 3))}`);
  }
  return applied;
}

/** Runs fn inside a transaction; rolls back on any error. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }
}

module.exports = { openDatabase, runMigrations, transaction };
