'use strict';

const { parseStoredList, POST_TYPES, PUBLIC_PREVIEW_TYPES } = require('../lib/helpers');

const excerpt = (text, max = 180) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/**
 * Public (signed-out) landing-page data. Only Admin-approved content is returned, without student
 * names, emails or roll numbers. When nothing is approved yet the lists are simply empty.
 */
module.exports = function registerPublicRoutes(app, { db, auth }) {
  app.get('/api/public/highlights', (_req, res) => {
    const projects = db.prepare(`SELECT t.id,t.title,t.description,t.project_area,t.required_skills_json,t.stage,u.department
      FROM teams t JOIN users u ON u.id=t.owner_id
      WHERE t.review_status='approved' AND t.status='open' AND u.status='approved' AND u.deleted_at IS NULL
      ORDER BY t.updated_at DESC LIMIT 3`).all();
    const placeholders = PUBLIC_PREVIEW_TYPES.map(() => '?').join(',');
    const posts = db.prepare(`SELECT p.id,p.type,p.published_title,p.published_body,p.published_at,p.author_role
      FROM posts p WHERE p.status='approved' AND p.type IN (${placeholders})
      ORDER BY p.published_at DESC LIMIT 3`).all(...PUBLIC_PREVIEW_TYPES);
    const count = (sql) => Number(db.prepare(sql).get().n || 0);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      stats: {
        verifiedStudents: count("SELECT COUNT(*) AS n FROM users WHERE role='student' AND status='approved' AND deleted_at IS NULL"),
        openProjects: count("SELECT COUNT(*) AS n FROM teams WHERE review_status='approved' AND status='open'"),
        clubs: count("SELECT COUNT(*) AS n FROM clubs WHERE status='approved'"),
        upcomingEvents: Number(db.prepare("SELECT COUNT(*) AS n FROM campus_events WHERE status='approved' AND starts_at > ?").get(new Date().toISOString()).n || 0)
      },
      projects: projects.map((p) => ({
        id: p.id, title: p.title, summary: excerpt(p.description), area: p.project_area,
        skills: parseStoredList(p.required_skills_json).slice(0, 4), department: p.department || '', stage: p.stage
      })),
      posts: posts.map((p) => ({
        id: p.id, type: p.type, typeLabel: POST_TYPES[p.type] || 'Campus Community', title: p.published_title,
        summary: excerpt(p.published_body), official: p.author_role !== 'student', publishedAt: p.published_at
      }))
    });
  });

  /*
   * Home page side panels for signed-in users (verified or pending). Every number is counted from the
   * database at request time; nothing is hard-coded. Empty lists mean there is no data yet.
   */
  app.get('/api/home', auth.requireAuth, (_req, res) => {
    const now = new Date().toISOString();
    const n = (sql, ...p) => Number(db.prepare(sql).get(...p).n || 0);
    const stats = {
      researchProjects: n("SELECT COUNT(*) AS n FROM teams WHERE review_status='approved'"),
      openProjects: n("SELECT COUNT(*) AS n FROM teams WHERE review_status='approved' AND status='open'"),
      verifiedStudents: n("SELECT COUNT(*) AS n FROM users WHERE role='student' AND status='approved' AND deleted_at IS NULL"),
      upcomingEvents: n("SELECT COUNT(*) AS n FROM campus_events WHERE status='approved' AND starts_at > ?", now),
      clubs: n("SELECT COUNT(*) AS n FROM clubs WHERE status='approved'"),
      publishedPosts: n("SELECT COUNT(*) AS n FROM posts WHERE status='approved'")
    };
    const events = db.prepare(`SELECT e.id,e.title,e.kind,e.starts_at,e.venue,u.role AS creator_role FROM campus_events e JOIN users u ON u.id=e.created_by
      WHERE e.status='approved' AND e.starts_at > ? ORDER BY e.starts_at ASC LIMIT 4`).all(now)
      .map((e) => ({ id: e.id, title: e.title, kind: e.kind, startsAt: e.starts_at, venue: e.venue, official: e.creator_role !== 'student' }));
    // "Popular" = most accepted members plus pending join requests (a simple, explainable rule).
    const popularProjects = db.prepare(`SELECT * FROM (SELECT t.id,t.title,t.project_area,t.capacity,t.status,t.updated_at,
        (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id AND m.status='accepted') AS members,
        (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id AND m.status='requested') AS requests
      FROM teams t WHERE t.review_status='approved') ranked ORDER BY (members + requests) DESC, updated_at DESC LIMIT 4`).all()
      .map((p) => ({ id: p.id, title: p.title, area: p.project_area, members: Number(p.members), capacity: Number(p.capacity), interest: Number(p.members) + Number(p.requests), status: p.status }));
    // Research areas: project areas and interests of approved projects, plus interests of verified students.
    const counts = new Map();
    const add = (label, weight = 1) => {
      const name = String(label || '').trim();
      if (!name) return;
      const key = name.toLocaleLowerCase();
      const entry = counts.get(key) || { name, count: 0 };
      entry.count += weight;
      counts.set(key, entry);
    };
    for (const t of db.prepare("SELECT project_area, interests_json FROM teams WHERE review_status='approved'").all()) {
      add(t.project_area, 2);
      parseStoredList(t.interests_json).forEach((i) => add(i));
    }
    for (const p of db.prepare("SELECT sp.interests_json FROM student_profiles sp JOIN users u ON u.id=sp.user_id WHERE u.status='approved' AND u.deleted_at IS NULL").all()) {
      parseStoredList(p.interests_json).forEach((i) => add(i));
    }
    const researchAreas = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 12);
    res.set('Cache-Control', 'no-store');
    res.json({ stats, events, popularProjects, researchAreas });
  });
};
