'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { nowIso, makeId, asString } = require('./helpers');
const { adminPasswordProblem } = require('./passwords');

/** Shared services used by every route module. */
function createServices(db, config) {
  /** Records who did what. Every privileged or sensitive action calls this. */
  function audit(actor, action, targetType, targetId, note = '') {
    db.prepare(`INSERT INTO audit_logs(actor_user_id,actor_name,actor_role,action,target_type,target_id,note,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(
      actor?.id || null, actor?.full_name || 'System', actor?.role || 'system',
      action, targetType || null, targetId || null, asString(note).slice(0, 1000), nowIso()
    );
  }

  /** Creates an in-app notification for one user. `link` is an in-app route such as "#/projects". */
  function notify(userId, type, title, body = '', link = '') {
    if (!userId) return;
    db.prepare('INSERT INTO notifications(id,user_id,type,title,body,link,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(makeId(), userId, type, asString(title).slice(0, 160), asString(body).slice(0, 500), asString(link).slice(0, 200), nowIso());
  }

  /** Resolves a stored ID-card filename inside the private folder, refusing path tricks. */
  function privateIdPath(filename) {
    if (!filename) return null;
    const base = path.resolve(config.privateIdDir);
    const full = path.resolve(base, filename);
    if (!full.startsWith(base + path.sep)) return null;
    return fs.existsSync(full) ? full : null;
  }

  /** Ends every stored session that belongs to a user (used after suspension or deletion). */
  function endSessionsFor(userId) {
    db.prepare('DELETE FROM sessions WHERE session_data LIKE ?').run(`%"userId":"${String(userId).replace(/[%_"\\]/g, '')}"%`);
  }

  /**
   * Deletes a student's personal data while keeping moderation and audit history intact.
   * The row remains so foreign keys (posts, reports, audit logs) stay valid, but it can never sign in again.
   */
  function anonymizeStudent(userId) {
    const user = db.prepare("SELECT * FROM users WHERE id=? AND role='student'").get(userId);
    if (!user) return false;
    const at = nowIso();
    const placeholderEmail = `deleted-${user.id}@deleted.invalid`;
    const unusableHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);
    const idPath = privateIdPath(user.id_card_filename);
    const avatarFile = user.avatar_filename ? path.resolve(config.avatarDir, user.avatar_filename) : null;
    db.prepare(`UPDATE users SET full_name='Former student', email=?, password_hash=?, status='suspended', roll_number=NULL,
      session_name=NULL, id_card_filename=NULL, avatar_filename=NULL, suspension_reason='Account deleted', deleted_at=?, updated_at=? WHERE id=?`)
      .run(placeholderEmail, unusableHash, at, at, user.id);
    db.prepare("UPDATE posts SET author_name='Former student' WHERE author_id=?").run(user.id);
    db.prepare('DELETE FROM student_profiles WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM messages WHERE sender_id=? OR recipient_id=?').run(user.id, user.id);
    db.prepare('DELETE FROM collaboration_requests WHERE requester_id=? OR recipient_id=?').run(user.id, user.id);
    db.prepare('DELETE FROM notifications WHERE user_id=?').run(user.id);
    db.prepare("DELETE FROM team_members WHERE user_id=? AND role='member'").run(user.id);
    db.prepare("UPDATE teams SET status='closed', updated_at=? WHERE owner_id=?").run(at, user.id);
    db.prepare("DELETE FROM club_members WHERE user_id=? AND role='member'").run(user.id);
    db.prepare("UPDATE clubs SET status='archived', updated_at=? WHERE owner_id=?").run(at, user.id);
    db.prepare("UPDATE event_registrations SET status='cancelled', updated_at=? WHERE user_id=? AND status='registered'").run(at, user.id);
    endSessionsFor(user.id);
    if (idPath) fs.unlink(idPath, () => {});
    if (avatarFile && avatarFile.startsWith(path.resolve(config.avatarDir) + path.sep)) fs.unlink(avatarFile, () => {});
    return true;
  }

  /**
   * Creates the first Super Admin from .env only when that account does not exist yet.
   * It never resets a password, changes a role or reactivates a suspended account on restart.
   */
  function ensureSeedAdmin() {
    const { email, name, password } = config.seedAdmin;
    const existing = db.prepare('SELECT id, role FROM users WHERE email = ? COLLATE NOCASE').get(email);
    if (existing) {
      if (existing.role === 'student') throw new Error(`SEED_ADMIN_EMAIL (${email}) belongs to a student account. Choose a different Admin email in .env.`);
      return { created: false };
    }
    const anyAdmin = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='super_admin'").get().n;
    const problem = !password || /replace_with|change_me|placeholder/i.test(password) ? 'missing' : adminPasswordProblem(password, {}, config);
    if (problem) {
      if (anyAdmin) return { created: false };
      throw new Error(`SEED_ADMIN_PASSWORD in .env is not usable (${problem}). Run \`npm run setup\`, then restart.`);
    }
    const at = nowIso();
    db.prepare(`INSERT INTO users(id,full_name,email,password_hash,role,status,created_at,updated_at)
      VALUES(?,?,?,?,'super_admin','active',?,?)`).run(makeId(), name, email, bcrypt.hashSync(password, 12), at, at);
    return { created: true };
  }

  return { audit, notify, privateIdPath, endSessionsFor, anonymizeStudent, ensureSeedAdmin };
}

module.exports = { createServices };
