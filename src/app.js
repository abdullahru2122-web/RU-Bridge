'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const multer = require('multer');
const { openDatabase } = require('./db/database');
const { createServices } = require('./lib/services');
const { createAuth } = require('./middleware/auth');
const { HttpError } = require('./lib/helpers');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SESSION_MAX_AGE = 4 * 60 * 60 * 1000; // 4 hours, extended while the user is active

/** Stores sessions in the configured database so an ordinary restart does not sign everyone out. */
function createSessionStore(db) {
  const expiry = (sess) => (sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + SESSION_MAX_AGE);
  class DatabaseSessionStore extends session.Store {
    get(sid, callback) {
      try {
        const row = db.prepare('SELECT session_data, expires_at FROM sessions WHERE sid = ?').get(sid);
        if (!row) return callback(null, null);
        if (row.expires_at <= Date.now()) {
          db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
          return callback(null, null);
        }
        callback(null, JSON.parse(row.session_data));
      } catch (error) { callback(error); }
    }
    set(sid, sess, callback = () => {}) {
      try {
        db.prepare(`INSERT INTO sessions(sid,session_data,expires_at) VALUES(?,?,?)
          ON CONFLICT(sid) DO UPDATE SET session_data=excluded.session_data, expires_at=excluded.expires_at`)
          .run(sid, JSON.stringify(sess), expiry(sess));
        callback(null);
      } catch (error) { callback(error); }
    }
    destroy(sid, callback = () => {}) {
      try { db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid); callback(null); } catch (error) { callback(error); }
    }
    touch(sid, sess, callback = () => {}) {
      try { db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?').run(expiry(sess), sid); callback(null); } catch (error) { callback(error); }
    }
  }
  return new DatabaseSessionStore();
}

function createApp(config, { log = console.log } = {}) {
  fs.mkdirSync(config.privateIdDir, { recursive: true });
  fs.mkdirSync(config.avatarDir, { recursive: true });
  const db = openDatabase(config.dbPath, { log, databaseUrl: config.databaseUrl });
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());

  const services = createServices(db, config);
  services.ensureSeedAdmin();
  const auth = createAuth(db, config);

  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', config.trustProxy === 'false' ? false : 1);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: config.isProduction ? [] : null
      }
    }
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  // Express 5 leaves req.body undefined when a request has no body; routes expect an object.
  app.use((req, _res, next) => { if (req.body === undefined || req.body === null) req.body = {}; next(); });
  app.use(session({
    name: 'ru_bridge.sid',
    secret: config.sessionSecret,
    store: createSessionStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProduction, maxAge: SESSION_MAX_AGE }
  }));

  /*
   * CSRF protection for cookie-authenticated API changes:
   *  1. If the browser sends an Origin header, it must match this site.
   *  2. Every non-GET /api request must carry the custom X-RU-Bridge header. Browsers cannot add a custom
   *     header to a cross-site request without a CORS pre-flight, which this server never approves.
   */
  app.use('/api', (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      try {
        const parsed = new URL(origin);
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.host !== req.get('host')) {
          return res.status(403).json({ error: 'Cross-origin request blocked.', code: 'CROSS_ORIGIN_BLOCKED' });
        }
      } catch (_) {
        return res.status(403).json({ error: 'Invalid request origin.', code: 'CROSS_ORIGIN_BLOCKED' });
      }
    }
    if (req.get('x-ru-bridge') !== '1') {
      return res.status(403).json({ error: 'This request is missing the RU Bridge security header. Reload the page and try again.', code: 'CSRF_HEADER_MISSING' });
    }
    next();
  });

  const limiterDefaults = { windowMs: 15 * 60 * 1000, standardHeaders: 'draft-8', legacyHeaders: false };
  app.use('/api', rateLimit({
    ...limiterDefaults,
    limit: config.mutationRateLimit,
    skip: (req) => SAFE_METHODS.has(req.method),
    message: { error: 'Too many changes were submitted. Please wait a few minutes and try again.', code: 'RATE_LIMITED' }
  }));
  const authLimiter = rateLimit({
    ...limiterDefaults,
    limit: config.authRateLimit,
    message: { error: 'Too many sign-in or registration attempts. Please wait 15 minutes and try again.', code: 'RATE_LIMITED' }
  });

  /* ---------- pages ---------- */
  const sendView = (file) => (req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(config.viewsDir, file)); };
  // Student workspace: only an approved, signed-in student receives the page.
  app.get(['/app', '/app.html'], (req, res, next) => {
    const user = auth.getCurrentUser(req);
    if (!user) return res.redirect('/#signin');
    if (user.role !== 'student') return res.redirect('/admin');
    return sendView('app.html')(req, res, next);
  });
  // Admin workspace: only an active Admin receives the page.
  app.get(['/admin', '/admin.html'], (req, res, next) => {
    const user = auth.getCurrentUser(req);
    if (!user) return res.redirect('/#signin-admin');
    if (user.role === 'student') return res.redirect('/app');
    return sendView('admin.html')(req, res, next);
  });
  app.use(express.static(config.publicDir, { index: 'index.html', etag: true, maxAge: config.isProduction ? '1h' : 0 }));

  /* ---------- API ---------- */
  const ctx = { db, config, services, auth, authLimiter };
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'RU Bridge', version: require('../package.json').version }));
  require('./routes/auth')(app, ctx);
  require('./routes/public')(app, ctx);
  require('./routes/profile')(app, ctx);
  require('./routes/projects')(app, ctx);
  require('./routes/community')(app, ctx);
  require('./routes/clubs')(app, ctx);
  require('./routes/events')(app, ctx);
  require('./routes/messages')(app, ctx);
  require('./routes/notifications')(app, ctx);
  require('./routes/admin')(app, ctx);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' }));
  app.use((req, res) => res.status(404).sendFile(path.join(config.publicDir, '404.html')));

  // Safe error responses: details go to the server log, never to the browser.
  app.use((error, req, res, _next) => {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'ID-card image must be 5 MB or smaller.', code: 'FILE_TOO_LARGE' });
      return res.status(400).json({ error: 'Could not process the uploaded image.', code: 'UPLOAD_ERROR' });
    }
    if (error?.expose && error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.', code: 'BAD_JSON' });
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.', code: 'TOO_LARGE' });
    console.error('[RU Bridge]', error?.stack || error);
    res.status(500).json({ error: 'Something went wrong on the server. Check the VS Code Terminal for details.', code: 'SERVER_ERROR' });
  });

  return { app, db, services };
}

module.exports = { createApp };
