'use strict';

const { nowIso, pageParams } = require('../lib/helpers');

module.exports = function registerNotificationRoutes(app, { db, auth }) {
  const { requireAnyStudent: requireStudent } = auth; // pending students may read their own notifications

  app.get('/api/notifications', requireStudent, (req, res) => {
    const { limit, offset, page } = pageParams(req.query, { defaultLimit: 20, maxLimit: 50 });
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(req.user.id, limit + 1, offset);
    res.json({
      notifications: rows.slice(0, limit).map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: Boolean(n.read_at), createdAt: n.created_at })),
      page, hasMore: rows.length > limit
    });
  });

  app.post('/api/notifications/read', requireStudent, (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 100).map(String) : null;
    const at = nowIso();
    if (ids && ids.length) {
      const stmt = db.prepare('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL');
      for (const id of ids) stmt.run(at, id, req.user.id);
    } else {
      db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(at, req.user.id);
    }
    res.json({ message: 'Marked as read.' });
  });

  /* Small counters for the navigation badges. */
  app.get('/api/me/summary', requireStudent, (req, res) => {
    const n = (sql, ...p) => Number(db.prepare(sql).get(...p).n || 0);
    const me = req.user.id;
    res.json({
      unreadNotifications: n('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL', me),
      unreadMessages: n('SELECT COUNT(*) AS n FROM messages WHERE recipient_id=? AND read_at IS NULL', me),
      pendingCollaborationRequests: n("SELECT COUNT(*) AS n FROM collaboration_requests WHERE recipient_id=? AND status='pending'", me),
      pendingInvitations: n("SELECT COUNT(*) AS n FROM team_members WHERE user_id=? AND status='invited'", me),
      pendingJoinRequests: n("SELECT COUNT(*) AS n FROM team_members m JOIN teams t ON t.id=m.team_id WHERE t.owner_id=? AND m.status='requested'", me),
      pendingClubRequests: n("SELECT COUNT(*) AS n FROM club_members m JOIN clubs c ON c.id=m.club_id WHERE c.owner_id=? AND m.status='pending'", me)
    });
  });
};
