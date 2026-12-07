'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { asString, isEmail, nowIso, makeId, allowedDepartments, publicUser, HttpError } = require('../lib/helpers');

const { passwordProblem, adminPasswordProblem } = require('../lib/passwords');
// Used when an email is unknown, so sign-in takes the same time whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Checks the first bytes of the file so a renamed non-image is rejected. */
function hasValidImageSignature(filePath, mimetype) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
    if (mimetype === 'image/png') return bytesRead >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mimetype === 'image/jpeg') return bytesRead >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    if (mimetype === 'image/webp') return bytesRead >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
    return false;
  } catch (_) { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

module.exports = function registerAuthRoutes(app, { db, config, services, auth, authLimiter }) {
  const { audit } = services;

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, config.privateIdDir),
      filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg'}`)
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20 },
    fileFilter: (_req, file, cb) => (ALLOWED_IMAGE_TYPES.has(file.mimetype)
      ? cb(null, true)
      : cb(new HttpError(400, 'Student ID card must be a JPG, PNG or WebP image.', 'BAD_FILE_TYPE')))
  });
  const removeUpload = (file) => { if (file?.path) fs.unlink(file.path, () => {}); };
  const sessionRegenerate = (req) => new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  const sessionSave = (req) => new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));

  /* ----- student registration (multipart form with ID card) ----- */
  app.post('/api/auth/register', authLimiter, (req, res, next) => {
    upload.single('studentIdCard')(req, res, (error) => (error ? next(error) : registerStudent(req, res).catch(next)));
  });

  async function registerStudent(req, res) {
    const fail = (status, error, code) => { removeUpload(req.file); return res.status(status).json({ error, code }); };
    const fullName = asString(req.body.fullName).replace(/\s+/g, ' ');
    const department = asString(req.body.department);
    const sessionName = asString(req.body.session);
    const rollNumber = asString(req.body.rollNumber);
    const email = asString(req.body.email).toLowerCase();
    const password = String(req.body.password || '');

    if (fullName.length < 3 || fullName.length > 120) return fail(400, 'Enter your full name (3–120 characters).', 'VALIDATION');
    if (!allowedDepartments.has(department)) return fail(400, 'Choose your department from the list.', 'VALIDATION');
    if (!/^\d{4}\s*[-–]\s*\d{2,4}$/.test(sessionName)) return fail(400, 'Enter your academic session like 2023-24.', 'VALIDATION');
    if (!/^[A-Za-z0-9-]{4,30}$/.test(rollNumber)) return fail(400, 'Enter a valid university roll number (4–30 letters, digits or dashes).', 'VALIDATION');
    if (!isEmail(email) || email.length > 160) return fail(400, 'Enter a valid email address.', 'VALIDATION');
    const problem = passwordProblem(password, { email, name: fullName });
    if (problem) return fail(400, problem, 'WEAK_PASSWORD');
    if (!req.file) return fail(400, 'Please upload your university ID-card image for verification.', 'ID_CARD_REQUIRED');
    if (!hasValidImageSignature(req.file.path, req.file.mimetype)) return fail(400, 'The uploaded file is not a valid JPG, PNG or WebP image.', 'BAD_FILE_TYPE');

    const existing = db.prepare('SELECT email FROM users WHERE email = ? COLLATE NOCASE OR roll_number = ?').get(email, rollNumber);
    if (existing) {
      return fail(409, existing.email.toLowerCase() === email ? 'An account with this email already exists.' : 'An account with this university roll number already exists.', 'DUPLICATE');
    }
    const id = makeId();
    const at = nowIso();
    const hash = await bcrypt.hash(password, 12);
    try {
      db.prepare(`INSERT INTO users(id,full_name,email,password_hash,role,status,department,session_name,roll_number,id_card_filename,created_at,updated_at)
        VALUES(?,?,?,?, 'student','pending', ?,?,?,?,?,?)`).run(id, fullName, email, hash, department, sessionName.replace(/\s+/g, ''), rollNumber, req.file.filename, at, at);
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(409, 'Email or university roll number is already registered.', 'DUPLICATE');
      removeUpload(req.file);
      throw error;
    }
    audit({ id, full_name: fullName, role: 'student' }, 'student-registered', 'student', id, `${department} · ${sessionName}`);
    // Sign the new student in straight away. Until an Admin verifies the ID card the account is read-only.
    await sessionRegenerate(req);
    req.session.userId = id;
    await sessionSave(req);
    return res.status(201).json({
      message: 'Account created. You can browse the Newsfeed now; other features unlock after an Admin verifies your ID card.',
      status: 'pending', redirect: '/app'
    });
  }

  /* ----- sign in ----- */
  app.post('/api/auth/login', authLimiter, async (req, res) => {
    const email = asString(req.body.email).toLowerCase();
    const password = String(req.body.password || '');
    const expectedRole = asString(req.body.expectedRole || 'any');
    if (!['student', 'admin', 'any'].includes(expectedRole)) return res.status(400).json({ error: 'Invalid sign-in destination.', code: 'VALIDATION' });
    if (!email || !password) return res.status(400).json({ error: 'Enter your email and password.', code: 'VALIDATION' });

    const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email);
    // Compare against a dummy hash when the user is unknown so response time does not reveal which emails exist.
    const hash = user?.password_hash || DUMMY_HASH;
    const ok = await bcrypt.compare(password, hash);
    if (!user || !ok || user.deleted_at) return res.status(401).json({ error: 'Email or password is incorrect.', code: 'INVALID_CREDENTIALS' });

    if (expectedRole === 'student' && user.role !== 'student') return res.status(403).json({ error: 'This is an Admin account. Use the Admin tab to sign in.', code: 'WRONG_PORTAL' });
    if (expectedRole === 'admin' && user.role === 'student') return res.status(403).json({ error: 'Student accounts cannot open the Admin workspace.', code: 'WRONG_PORTAL' });
    if (user.role === 'student') {
      if (user.status === 'rejected') {
        const reason = user.verification_note ? ` Reason: ${user.verification_note}` : '';
        return res.status(403).json({ error: `Your registration was not approved.${reason} Contact an RU Bridge Admin if you think this is a mistake.`, code: 'STUDENT_REJECTED' });
      }
      if (user.status === 'suspended') return res.status(403).json({ error: 'This account is suspended. Contact an RU Bridge Admin.', code: 'ACCOUNT_SUSPENDED' });
      if (!['approved', 'pending'].includes(user.status)) return res.status(403).json({ error: 'This student account cannot sign in.', code: 'STUDENT_NOT_APPROVED' });
      if (user.is_demo && config.isProduction) return res.status(403).json({ error: 'Demo accounts are disabled on this server.', code: 'DEMO_DISABLED' });
    } else if (user.status !== 'active') {
      return res.status(403).json({ error: 'This Admin account is not active.', code: 'ADMIN_INACTIVE' });
    }

    await sessionRegenerate(req); // new session id at sign-in prevents session fixation
    req.session.userId = user.id;
    await sessionSave(req);
    if (user.role !== 'student') audit(user, 'admin-signed-in', 'admin', user.id, 'Admin sign-in.');
    res.json({ message: 'Signed in.', user: publicUser(user), redirect: user.role === 'student' ? '/app' : '/admin' });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = auth.getCurrentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in.', code: 'AUTH_REQUIRED' });
    res.json({ user: publicUser(user) });
  });

  // Like /me, but always 200 so the public landing page can check for a session without a console error.
  app.get('/api/auth/session', (req, res) => {
    const user = auth.getCurrentUser(req);
    res.set('Cache-Control', 'no-store');
    res.json({ user: user ? publicUser(user) : null });
  });

  app.post('/api/auth/logout', (req, res) => {
    req.session.destroy((error) => {
      if (error) return res.status(500).json({ error: 'Could not sign out. Please try again.', code: 'SERVER_ERROR' });
      res.clearCookie('ru_bridge.sid', { httpOnly: true, sameSite: 'lax', secure: config.isProduction });
      res.json({ message: 'Signed out.' });
    });
  });

  app.post('/api/auth/change-password', auth.requireAuth, async (req, res) => {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Enter your current password and a new password.', code: 'VALIDATION' });
    const details = { email: req.user.email, name: req.user.full_name };
    const problem = req.user.role === 'student' ? passwordProblem(newPassword, details) : adminPasswordProblem(newPassword, details, config);
    if (problem) return res.status(400).json({ error: problem, code: 'WEAK_PASSWORD' });
    if (currentPassword === newPassword) return res.status(400).json({ error: 'Choose a password you have not used here.', code: 'VALIDATION' });
    if (!(await bcrypt.compare(currentPassword, req.user.password_hash))) return res.status(400).json({ error: 'Your current password is incorrect.', code: 'INVALID_CREDENTIALS' });
    db.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?').run(await bcrypt.hash(newPassword, 12), nowIso(), req.user.id);
    services.endSessionsFor(req.user.id); // sign out other devices
    await sessionRegenerate(req);
    req.session.userId = req.user.id;
    await sessionSave(req);
    audit(req.user, 'password-changed', 'user', req.user.id, 'Account password changed; other sessions ended.');
    res.json({ message: 'Password changed. Other devices have been signed out.' });
  });

  /* ----- student deletes their own account (requires password) ----- */
  app.post('/api/auth/delete-account', auth.requireStudent, async (req, res) => {
    const password = String(req.body.password || '');
    if (asString(req.body.confirm) !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.', code: 'VALIDATION' });
    if (!(await bcrypt.compare(password, req.user.password_hash))) return res.status(400).json({ error: 'Your password is incorrect.', code: 'INVALID_CREDENTIALS' });
    services.anonymizeStudent(req.user.id);
    audit({ id: req.user.id, full_name: 'Former student', role: 'student' }, 'student-account-deleted', 'student', req.user.id, 'Student deleted their own account; personal data removed.');
    req.session.destroy(() => {
      res.clearCookie('ru_bridge.sid', { httpOnly: true, sameSite: 'lax', secure: config.isProduction });
      res.json({ message: 'Your account and personal data have been deleted.' });
    });
  });
};

module.exports.passwordProblem = passwordProblem;
module.exports.hasValidImageSignature = hasValidImageSignature;
