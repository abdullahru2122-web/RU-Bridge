# RU Bridge 4.0

A university collaboration platform for students of the **University of Rajshahi**: find research partners,
form project teams, join clubs and events, and take part in a moderated Campus Community.

**Stack:** HTML, CSS and vanilla JavaScript · Node.js 22.13+ · Express 5 · SQLite locally; optional Supabase PostgreSQL for persistent deployment

> Windows step-by-step instructions (Bangla + English) are in **START_HERE.txt**.

## Persistent Supabase database on Render

To keep student accounts, posts, projects, messages, and other database records across Render redeploys, follow [the Supabase setup guide](docs/SUPABASE_DATABASE_SETUP.md). Local development and tests continue to use SQLite when `DATABASE_URL` is not set.

## Quick start

```powershell
npm run setup -- --admin-password 123456   # creates a private .env (local development only)
npm install                                # downloads dependencies and creates package-lock.json
npm test                                   # 47 automated tests on temporary databases
npm run demo-data                          # optional: 88 fictional demo students and their content
npm start                                  # http://localhost:3000
```

Admin sign-in: `admin@example.com` with the password printed by setup (here `123456`).
Demo student sign-in: any `username@ru.com` with the password `1234#username`
(for example `tanjilaahm73@ru.com` / `1234#tanjilaahm73`). `npm run demo-data -- --list` prints them all.

| Command | What it does |
|---|---|
| `npm run setup` | Creates `.env` with a random session secret and a random six-digit first-Admin password. Add `-- --admin-password 123456` to choose it. Never overwrites an existing `.env`. |
| `npm start` | Starts the server. Pending database migrations run automatically, after a backup. |
| `npm run dev` | Same, but restarts when you save a file. |
| `npm run check` | Syntax-checks every JavaScript file. |
| `npm test` | Runs the integration and unit tests. |
| `npm run demo-data` | Adds 88 demo students and content. Safe to run again (adds nothing twice). `-- --remove` deletes only demo accounts and their content; `-- --list` prints demo emails. Refused when `NODE_ENV=production`. |
| `npm run reset-admin-password` | Sets a new password for the seed Admin. `-- --password 123456` chooses it; `-- --password 123456 someone@example.com` for another Admin. Does not change status or role. |

## The six-digit Admin password (local development only)

| Where | What it controls |
|---|---|
| `.env` → `SEED_ADMIN_PASSWORD` | Password of the first Super Admin, used **only when that Admin is first created** (first `npm start`). |
| `.env` → `ALLOW_SIX_DIGIT_ADMIN_PASSWORD=true` | Allows exactly six digits (e.g. `123456`) for Admin accounts. Set `false` to require 12+ characters. |
| `src/config.js` → `allowSixDigitAdminPassword` | Always **false** when `NODE_ENV=production`, whatever `.env` says. A production server with a six-digit seed password refuses to start. |
| `src/lib/passwords.js` | The rules themselves. Students always need 12+ characters with letters and numbers. |
| `npm run reset-admin-password -- --password 123456` | Changes an existing Admin's password later (stop the server first). |

Passwords are always stored as bcrypt hashes. Nothing in the app can show a stored password.

## Demo accounts (local development only)

`scripts/demo-data.js` creates 88 fictional students in Science and Engineering departments with research posts,
projects, Study / Hackathon / Competition / Skill Swap posts, discussions, comments, clubs, events and messages.
Accounts are marked `is_demo` in the database. Only Admins see that mark (Student accounts → "Demo accounts only",
a Demo badge, profile view, and "Reset demo password" for Super Admins). Students see them as ordinary members.
Demo accounts cannot sign in when `NODE_ENV=production`, and the script refuses to run there. `@ru.com` is only a
made-up address pattern; no email is ever sent to it.

## How it fits together

```
server.js                 entry point: reads .env, validates config, starts Express
src/app.js                security middleware, sessions, page routes, mounts API modules
src/config.js             environment settings and checks
src/db/migrations.js      versioned schema changes (1 = original V2.1 schema, 2–7 = new features)
src/db/database.js        opens SQLite, backs up, runs pending migrations in transactions
src/middleware/auth.js    sign-in checks, pending (read-only) students, role permissions
src/lib/passwords.js      password rules, including the development-only six-digit Admin rule
src/lib/helpers.js        validation helpers, constants, record shapes sent to the browser
src/lib/services.js       audit log, notifications, private files, account deletion, seed Admin
src/lib/matching.js       explainable partner-matching score
src/routes/*.js           one file per area: auth, public, profile, projects, community, clubs,
                          events, messages, notifications, admin
public/index.html + landing.css + landing.js   approved public landing and sign-in screens
views/app.html  + public/app.js                 student workspace (approved students; pending students read-only)
views/admin.html + public/admin.js              Admin workspace (served only to active Admins)
public/app.css, public/common.js                shared design system and browser helpers
public/theme.js                                 light/dark mode, applied before the page paints
scripts/                  setup, demo data, password reset, syntax check
test/                     node:test integration tests (each file starts its own temporary server)
```

The browser never decides what someone may do. Every protected API checks the session and role on the server;
pages for students and Admins are only sent to signed-in users with the right account status.

## Account states

| State | What the person can do |
|---|---|
| Pending (just registered) | Signs in at once. Reads Home and the Campus Community feed, notifications and own profile. Cannot post, comment, report, message, open other profiles, projects, clubs or events. The server answers `403 VERIFICATION_PENDING`. |
| Verified | Everything a student can do. Unlocks automatically (the page checks every 30 seconds) — no new sign-in needed. |
| Rejected / suspended | Cannot sign in; existing sessions stop working. |

## Privacy

Roll number, email and phone are never sent to other students (feeds, profiles, matching, members, messages).
Others see name, department, session and profile picture. Each student can hide their session and availability,
and may choose to show a phone number (hidden by default). Profile pictures are served only to signed-in users.
Full name, department, session and roll number are locked after verification; a Super Admin or Verification Admin
can correct them with a written reason (audited, and the student is notified).

## Roles and permissions

| Permission | Super Admin | Verification Admin | Content Moderator | Student |
|---|:-:|:-:|:-:|:-:|
| Approve/reject registrations, open ID cards | ✓ | ✓ | | |
| Moderate posts, comments, reports, projects, clubs, events; suspend students | ✓ | | ✓ | |
| Create Admins, change roles, delete student data | ✓ | | | |
| View Admin dashboard and audit log | ✓ | ✓ | ✓ | |

At least one active Super Admin must always remain. Changing an Admin's role or suspending them signs them out.

## Partner matching (rule-based)

The fit score (0–100) adds: research-interest overlap (up to 40), skill overlap (20), skills your open projects
need (15), same department (10), complementary preferred roles (10), both listed availability (5). Exact matches
count fully; related phrases sharing a meaningful word count half. Each suggestion lists its reasons.
It is **not** an AI model and **not** a probability of success. No external API key is needed.

## Security summary

bcrypt password hashing · 12+ character passwords with letters and numbers · session id renewed at sign-in ·
sessions stored in SQLite, HTTP-only `SameSite=Lax` cookies (`Secure` in production), 4-hour rolling expiry ·
other sessions ended after password change, suspension or role change · rate limits on sign-in/registration and
on all changes · CSRF protection (same-origin check + required `X-RU-Bridge` header) · Helmet headers and a
strict Content Security Policy (no inline scripts) · parameterised SQL everywhere · output escaping in the browser ·
ID-card uploads checked by type, size and file signature, stored outside `public/`, served only to verification
roles with `no-store` and an audit entry · safe error messages · audit log of privileged actions ·
migrations backed up before running · seed Admin is creation-only (restarts never reset or reactivate it).

## Before public hosting (not done in this project)

HTTPS and `NODE_ENV=production` with `TRUST_PROXY` set correctly; secrets in the host's secret store;
scheduled encrypted backups of `data/` and `private_storage/` with restore drills; an ID-card retention policy;
email delivery for password reset and notifications; `npm audit` and dependency updates; a multi-server
session store if you run more than one server. SQLite here suits one server.

See **CHANGELOG.md** and **docs/FEATURES_AND_LIMITATIONS.md** for details of what changed, what was tested and
what remains.
