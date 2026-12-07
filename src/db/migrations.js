'use strict';

/*
 * Versioned database migrations.
 *
 * Rules for adding a migration:
 *   1. Never edit a migration that has already shipped. Add a new one at the end.
 *   2. Give it the next version number and a short name.
 *   3. Keep it additive where possible. When a CHECK constraint must change,
 *      rebuild only that table (copy -> drop -> rename) inside the migration.
 *
 * Each migration runs inside its own transaction (see database.js). A copy of the
 * existing database is saved to data/backups/ before any pending migration runs.
 */

const migrations = [
  {
    version: 1,
    name: 'baseline-v2.1-schema',
    // Matches the V2.1.1 schema exactly, so existing local databases upgrade without data loss.
    sql: `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('student','super_admin','verification_admin','content_moderator')),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','suspended','active')),
  department TEXT,
  session_name TEXT,
  roll_number TEXT UNIQUE,
  id_card_filename TEXT,
  verification_note TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  suspension_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id),
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','pending_review','approved','rejected','hidden','removed')),
  published_title TEXT,
  published_body TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  approved_by TEXT,
  moderation_note TEXT,
  removed_at TEXT,
  removed_by TEXT
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  reporter_id TEXT NOT NULL REFERENCES users(id),
  post_id TEXT NOT NULL REFERENCES posts(id),
  category TEXT NOT NULL,
  priority TEXT NOT NULL CHECK(priority IN ('normal','urgent')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','resolved','dismissed')),
  action TEXT,
  resolution_note TEXT,
  resolved_by TEXT,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id TEXT,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_warnings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  report_id TEXT REFERENCES reports(id),
  admin_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  session_data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS student_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bio TEXT NOT NULL DEFAULT '',
  skills_json TEXT NOT NULL DEFAULT '[]',
  interests_json TEXT NOT NULL DEFAULT '[]',
  availability TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  project_area TEXT NOT NULL,
  required_skills_json TEXT NOT NULL DEFAULT '[]',
  capacity INTEGER NOT NULL DEFAULT 4 CHECK(capacity BETWEEN 2 AND 12),
  status TEXT NOT NULL CHECK(status IN ('open','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','member')),
  status TEXT NOT NULL CHECK(status IN ('invited','accepted','declined')),
  invited_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(team_id, user_id)
);
CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_review','approved','rejected','archived')),
  moderation_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS club_members (
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('founder','member')),
  status TEXT NOT NULL CHECK(status IN ('pending','active','declined')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(club_id, user_id)
);
CREATE TABLE IF NOT EXISTS campus_events (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL REFERENCES users(id),
  club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('event','volunteer')),
  starts_at TEXT NOT NULL,
  venue TEXT NOT NULL,
  capacity INTEGER CHECK(capacity IS NULL OR capacity BETWEEN 2 AND 5000),
  status TEXT NOT NULL CHECK(status IN ('pending_review','approved','rejected','cancelled')),
  moderation_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS event_registrations (
  event_id TEXT NOT NULL REFERENCES campus_events(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('registered','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_users_status_role ON users(role, status);
CREATE INDEX IF NOT EXISTS idx_posts_status_created ON posts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_teams_owner_status ON teams(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_clubs_status_created ON clubs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_events_status_start ON campus_events(status, starts_at);
CREATE INDEX IF NOT EXISTS idx_team_members_user_status ON team_members(user_id, status);
`
  },
  {
    version: 2,
    name: 'research-projects-and-join-requests',
    // Teams become full research projects: abstract, interests, requirements, stage and Admin review.
    // Existing teams were already visible, so they keep review_status='approved'.
    sql: `
ALTER TABLE teams ADD COLUMN requirements TEXT NOT NULL DEFAULT '';
ALTER TABLE teams ADD COLUMN interests_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE teams ADD COLUMN stage TEXT NOT NULL DEFAULT 'planning' CHECK(stage IN ('planning','in_progress','completed'));
ALTER TABLE teams ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved' CHECK(review_status IN ('pending_review','approved','rejected'));
ALTER TABLE teams ADD COLUMN moderation_note TEXT;
ALTER TABLE teams ADD COLUMN reviewed_by TEXT;
ALTER TABLE teams ADD COLUMN reviewed_at TEXT;

CREATE TABLE team_members_v2 (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','member')),
  status TEXT NOT NULL CHECK(status IN ('invited','requested','accepted','declined')),
  project_role TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  invited_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(team_id, user_id)
);
INSERT INTO team_members_v2(team_id,user_id,role,status,invited_by,created_at,updated_at)
  SELECT team_id,user_id,role,status,invited_by,created_at,updated_at FROM team_members;
DROP TABLE team_members;
ALTER TABLE team_members_v2 RENAME TO team_members;
CREATE INDEX IF NOT EXISTS idx_team_members_user_status ON team_members(user_id, status);
CREATE INDEX IF NOT EXISTS idx_team_members_team_status ON team_members(team_id, status);
CREATE INDEX IF NOT EXISTS idx_teams_review_status ON teams(review_status, status, updated_at);
`
  },
  {
    version: 3,
    name: 'post-comments-and-comment-reports',
    sql: `
CREATE TABLE IF NOT EXISTS post_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK(status IN ('visible','removed')),
  removed_by TEXT REFERENCES users(id),
  removed_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post_created ON post_comments(post_id, status, created_at);
ALTER TABLE reports ADD COLUMN comment_id TEXT REFERENCES post_comments(id);
`
  },
  {
    version: 4,
    name: 'notifications',
    sql: `
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at);
`
  },
  {
    version: 5,
    name: 'collaboration-requests-and-messages',
    sql: `
CREATE TABLE IF NOT EXISTS collaboration_requests (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled')),
  created_at TEXT NOT NULL,
  responded_at TEXT,
  CHECK(requester_id <> recipient_id),
  UNIQUE(requester_id, recipient_id)
);
CREATE INDEX IF NOT EXISTS idx_collab_recipient ON collaboration_requests(recipient_id, status);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT,
  CHECK(sender_id <> recipient_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_unread ON messages(recipient_id, read_at);
`
  },
  {
    version: 6,
    name: 'profile-roles-event-attendance-account-deletion',
    sql: `
ALTER TABLE student_profiles ADD COLUMN preferred_roles_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN deleted_at TEXT;

CREATE TABLE event_registrations_v2 (
  event_id TEXT NOT NULL REFERENCES campus_events(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('registered','cancelled','attended')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(event_id, user_id)
);
INSERT INTO event_registrations_v2(event_id,user_id,status,created_at,updated_at)
  SELECT event_id,user_id,status,created_at,updated_at FROM event_registrations;
DROP TABLE event_registrations;
ALTER TABLE event_registrations_v2 RENAME TO event_registrations;
CREATE INDEX IF NOT EXISTS idx_event_registrations_user ON event_registrations(user_id, status);
`
  },
  {
    version: 7,
    name: 'v4-avatars-privacy-demo-accounts',
    // V4: profile pictures, privacy choices, optional phone, demo-account flag, demo content keys.
    sql: `
ALTER TABLE users ADD COLUMN avatar_filename TEXT;
ALTER TABLE users ADD COLUMN avatar_updated_at TEXT;
ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK(is_demo IN (0,1));
ALTER TABLE users ADD COLUMN demo_username TEXT;
ALTER TABLE student_profiles ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE student_profiles ADD COLUMN show_session INTEGER NOT NULL DEFAULT 1 CHECK(show_session IN (0,1));
ALTER TABLE student_profiles ADD COLUMN show_phone INTEGER NOT NULL DEFAULT 0 CHECK(show_phone IN (0,1));
ALTER TABLE student_profiles ADD COLUMN show_availability INTEGER NOT NULL DEFAULT 1 CHECK(show_availability IN (0,1));
CREATE INDEX IF NOT EXISTS idx_users_demo ON users(is_demo, role);
-- Stable keys for demo content so the seed script never creates duplicates.
CREATE TABLE IF NOT EXISTS demo_records (
  demo_key TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`
  }
];

module.exports = { migrations };
