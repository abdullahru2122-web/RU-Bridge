# RU Bridge 4.0 — Features, test status and known limitations

## Implemented features

| Area | What works |
|---|---|
| Landing & sign-in | Approved design, six-photo slider, local logo, live approved content, two screens with history support, student login, registration with ID card, Admin login |
| Accounts | Pending → approved / rejected; suspension; password change; self-deletion; Admin-initiated data deletion; clear messages for each state |
| Verification | Private ID-card viewer (audited), approve/reject with reasons, re-approval with reason |
| Partner Match | Rule-based ranked suggestions with reasons, filters, profile pages, collaboration requests |
| Research projects | Create, Admin review, edit (re-review), discover with relevance, stage and recruiting status |
| Team formation | Join requests, invitations, accept/decline, roster with roles, remove/leave, capacity |
| Campus Community | Pre-moderated posts, categories, search, pagination, comments, reports on posts and comments, own posts with status |
| Clubs | Propose, review, join requests, manager decisions, edit, archive |
| Events & volunteering | Propose, review, official Admin events, register/cancel, capacity, past events, attendance, cancellation notices |
| Messages | Requests, accepted connections and teammates can message; unread counts |
| Notifications | In-app list, unread badges, mark as read |
| Admin | Dashboard, queues, reports, projects, clubs/events, student accounts, Admins & roles, audit log |
| Data | Versioned migrations with automatic backup, SQLite sessions, demo-data script |
| Home (V4) | Campus hero, Quick Actions, RU at a Glance, Campus Events, Popular Research, Research Areas — all from the database |
| Theme (V4) | Light/dark mode on every page, saved per browser |
| Pending users (V4) | Signed in at once, read-only; unlocked automatically after approval |
| Profiles (V4) | Picture upload, locked verified identity, Admin correction with reason, privacy switches |
| Collaboration Tools (V4) | Study, Hackathon, Competition, Skill Swap; Lost & Found separate |
| Demo data (V4) | 88 demo students with content; Admin filter, profile view, demo password reset |

## Automated tests (`npm test`)

| # | Required check | File |
|---|---|---|
| 1 | New student registration | auth.test.js |
| 2 | Invalid registration data | auth.test.js |
| 3 | Password hashing and login | auth.test.js |
| 4 | Invalid login and rate limiting | auth.test.js |
| 5 | Logout and protected routes | auth.test.js |
| 6 | Pending (read-only) / rejected / suspended restrictions | auth.test.js, v4.test.js |
| 7 | Student verification permissions | admin-permissions.test.js |
| 8 | Admin role restrictions | admin-permissions.test.js |
| 9 | Community post approval and rejection | community.test.js |
| 10 | Research project creation and access control | projects.test.js |
| 11 | Collaboration invitation and acceptance | projects.test.js |
| 12 | Team membership permissions | projects.test.js |
| 13 | Club membership | clubs-events.test.js |
| 14 | Event registration and cancellation | clubs-events.test.js |
| 15 | Unauthorized private file access | admin-permissions.test.js |
| 16 | Migration and restart behaviour | migrations.test.js |
| V4 | Pending access to every protected API, approval without re-login | v4.test.js |
| V4 | Short posts, optional titles, all new categories, approval still needed | v4.test.js |
| V4 | Locked identity fields; Admin correction only with verify permission | v4.test.js |
| V4 | Privacy: no email, roll, phone or demo flag in feeds, profiles, matching, Home | v4.test.js |
| V4 | Profile pictures: upload, sign-in required, fake image / executable rejected, removal | v4.test.js |
| V4 | Home numbers equal database counts | v4.test.js |
| V4 | Six-digit Admin password in development; production refuses to start with it | v4.test.js |
| V4 | 88 demo accounts, repeatable, sign-in, Admin-only flag, reset, removal keeps real users, refused in production | demo-data.test.js |

Also covered: CSRF header/origin checks, password change, account deletion, comments and reports,
pagination/search, matching rules (unit test).

## What was and was not verified while building this ZIP

**Honest status.** The build computer could not reach the npm registry, so the real packages
(Express, express-session, express-rate-limit, Helmet, Multer, bcryptjs, dotenv) could not be installed there.

- All 47 tests (V4) **passed against small stand-in versions** of those seven packages that were written only for
  checking (they are not in the ZIP). This proves the RU Bridge code itself (database, permissions, workflows)
  behaves as tested, but **not** that it works with the real packages.
- The same stand-ins were used for a browser check in Chrome (desktop 1366 px and phone 390 px), in light and
  dark mode: landing, sign-in, registration, every student page, every Admin page, and click-through of post →
  approval → published, join request, messaging, picture upload, one-word post, register → pending read-only →
  Admin approval → automatic unlock, demo-account filter and profile, and Admin sign-in with `123456`. No console errors and no horizontal scrolling were found.
- A deliberate break of the moderation filter made 4 tests fail, so the tests do detect real problems.
- **Please run `npm install` then `npm test` on your computer.** That is the first run against the real packages.
  If a test fails there, the message will show which part needs attention.

Not verified at all: Firefox and Safari, screen readers, very large data sets, real email, real hosting/HTTPS.

## Known limitations

- **Six-digit Admin passwords and demo accounts are for your own computer only.** They switch off when
  `NODE_ENV=production`; do not host the project publicly with `NODE_ENV` unset.
- **`@ru.com` is someone else's real domain.** The demo addresses are only labels; RU Bridge sends no email.
- **Pending users see new permissions within 30 seconds**, not instantly (the page checks on a timer).
- **Demo accounts have status "approved"** so they can sign in; they are marked Demo for Admins and are never
  counted as real verified students in your own records — but the public counters on Home include them while
  they exist. Run `npm run demo-data -- --remove` before real use.
- **Profile pictures** are not resized or cropped on the server; very tall or wide images are shown cropped in a circle.
- Phone numbers are checked only for format, not ownership.

- **No `package-lock.json` in the ZIP** — it could not be generated without registry access. `npm install`
  creates it on your computer; keep it in Git after that. Dependency versions use `^` ranges.
- **No automatic password reset by email** (no email service). Students ask an Admin; Admins use
  `npm run reset-admin-password` on the server computer. The sign-in page says this honestly.
- **Matching is rule-based**, not machine learning. No AI service is used anywhere; the “bio draft” button
  is a local text template.
- **Messages refresh every 10 seconds** (no live push). Text only — no attachments.
- **Notifications are in-app only** (no email or phone push).
- **Comments are post-moderated**: they appear immediately to verified students and can be reported/removed.
  Posts, projects, clubs and events are pre-moderated as required.
- **Account deletion** removes personal data but keeps anonymised moderation and audit records so history
  stays consistent.
- **One server only**: SQLite and the in-memory rate limiter suit a single server, not several at once.
- **Student ID cards** are checked by a person; there is no automatic ID or university-database check.
- Club officer hierarchies, event calendars/exports and project file sharing are not included.
- Node.js 22.13+ prints an “ExperimentalWarning” for the built-in SQLite module; this is expected.
