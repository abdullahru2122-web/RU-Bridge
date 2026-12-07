'use strict';

/*
 * Local tool to set or recover an Admin password.
 *   npm run reset-admin-password                                -> random password for SEED_ADMIN_EMAIL
 *   npm run reset-admin-password -- --password 123456           -> choose the password (six digits allowed in development)
 *   npm run reset-admin-password -- other@example.com --password 654321 -> another Admin account
 * It prints a new random password, signs that Admin out everywhere and records an audit entry.
 * It never changes the account's role or status (a suspended Admin stays suspended).
 * Stop the server before running it.
 */
require('dotenv').config({ quiet: true });
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { loadConfig } = require('../src/config');
const { openDatabase } = require('../src/db/database');

const { adminPasswordProblem } = require('../src/lib/passwords');

const config = loadConfig();
const args = process.argv.slice(2);
const pwIndex = args.indexOf('--password');
const chosen = pwIndex >= 0 ? String(args[pwIndex + 1] || '') : '';
const emailArg = args.find((a, i) => !a.startsWith('--') && i !== pwIndex + 1);
const email = String(emailArg || config.seedAdmin.email).trim().toLowerCase();
const password = chosen || (config.allowSixDigitAdminPassword ? String(crypto.randomInt(100000, 1000000)) : `RB-${crypto.randomBytes(12).toString('base64url')}-7a`);
if (pwIndex >= 0) {
  const problem = chosen ? adminPasswordProblem(chosen, { email }, config) : 'No password was given after --password.';
  if (problem) { console.error(`\nPassword not accepted: ${problem}\n`); process.exit(1); }
}

let db;
try {
  db = openDatabase(config.dbPath, { log: () => {} });
  const admin = db.prepare('SELECT id, full_name, role, status FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (!admin || admin.role === 'student') {
    console.error(`\nNo Admin account for ${email} was found. Run "npm start" once so the first Admin is created.\n`);
    process.exitCode = 1;
  } else {
    const at = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(bcrypt.hashSync(password, 12), at, admin.id);
    db.prepare('DELETE FROM sessions WHERE session_data LIKE ?').run(`%"userId":"${admin.id}"%`);
    db.prepare(`INSERT INTO audit_logs(actor_user_id,actor_name,actor_role,action,target_type,target_id,note,created_at)
      VALUES(NULL,'Local reset command','system','admin-password-reset','admin',?,?,?)`).run(admin.id, `${admin.full_name} · password reset from the server computer`, at);
    console.log(`\nAdmin password reset. Status (${admin.status}) and role were not changed.`);
    console.log(`Email:    ${email}`);
    console.log(`Password: ${password}`);
    console.log('\nSave this password now. Do not share it or commit it to Git.\n');
  }
} catch (error) {
  console.error(`Could not reset the password: ${error.message}`);
  process.exitCode = 1;
} finally {
  try { db?.close(); } catch (_) { /* ignore */ }
}
