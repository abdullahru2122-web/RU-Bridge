'use strict';

/*
 * Server-side access control. Every protected API route uses one of these guards;
 * hiding a button in the browser is never treated as security.
 *
 * Permission model (distinct permissions, not labels):
 *   verify     -> super_admin, verification_admin    (student identity verification, ID cards)
 *   moderate   -> super_admin, content_moderator     (posts, comments, reports, projects, clubs, events)
 *   manageAdmins -> super_admin                       (create/suspend Admins, change roles)
 *   viewAdmin  -> any active Admin role               (read-only dashboards and queues)
 */
const PERMISSIONS = {
  verify: ['super_admin', 'verification_admin'],
  moderate: ['super_admin', 'content_moderator'],
  manageAdmins: ['super_admin'],
  viewAdmin: ['super_admin', 'verification_admin', 'content_moderator']
};

function createAuth(db, config = {}) {
  /*
   * Returns the signed-in user when the account may still use the platform:
   *   students: 'approved' (verified) or 'pending' (read-only until an Admin verifies them)
   *   Admins:   'active'
   * Rejected, suspended or deleted accounts are never returned. Demo accounts never work in production.
   */
  function getCurrentUser(req) {
    if (!req.session?.userId) return null;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
    if (!user || user.deleted_at) return null;
    if (user.is_demo && config.isProduction) return null;
    if (user.role === 'student' && !['approved', 'pending'].includes(user.status)) return null;
    if (user.role !== 'student' && user.status !== 'active') return null;
    return user;
  }
  const isVerifiedStudent = (user) => Boolean(user && user.role === 'student' && user.status === 'approved');

  function deny(req, res) {
    if (req.session?.userId) req.session.destroy(() => {});
    return res.status(401).json({ error: 'Please sign in to continue.', code: 'AUTH_REQUIRED' });
  }
  const pendingRefusal = (res) => res.status(403).json({
    error: 'Your account is awaiting Admin verification. You can browse the Newsfeed while we review your request.',
    code: 'VERIFICATION_PENDING'
  });

  /** Any signed-in account, including a pending student (read-only areas only). */
  function requireAuth(req, res, next) {
    const user = getCurrentUser(req);
    if (!user) return deny(req, res);
    req.user = user;
    next();
  }

  function requireRoles(roles) {
    return (req, res, next) => {
      const user = getCurrentUser(req);
      if (!user) return deny(req, res);
      if (!roles.includes(user.role)) {
        return res.status(403).json({ error: 'Your account does not have permission to do this.', code: 'FORBIDDEN' });
      }
      if (user.role === 'student' && user.status !== 'approved') return pendingRefusal(res);
      req.user = user;
      next();
    };
  }

  /** A verified (Admin-approved) student. Pending students get a friendly 403, not a sign-out. */
  const requireStudent = requireRoles(['student']);
  /** A student who is verified or still pending (own notifications, own account page, read-only feed). */
  function requireAnyStudent(req, res, next) {
    const user = getCurrentUser(req);
    if (!user) return deny(req, res);
    if (user.role !== 'student') return res.status(403).json({ error: 'This area is for student accounts.', code: 'FORBIDDEN' });
    req.user = user;
    next();
  }
  const requirePermission = (name) => requireRoles(PERMISSIONS[name]);
  const can = (user, name) => Boolean(user && PERMISSIONS[name].includes(user.role));

  return { getCurrentUser, isVerifiedStudent, requireAuth, requireStudent, requireAnyStudent, requirePermission, requireRoles, can };
}

module.exports = { createAuth, PERMISSIONS };
