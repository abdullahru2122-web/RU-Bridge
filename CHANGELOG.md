# Changelog

## 4.0.0 — Campus home, dark mode, privacy, demo data (December 2026)

Built on 3.0.0. Existing V3 (and V2.1) databases upgrade automatically (migration 7) after a backup.

### Home page
- Hero banner with the local RU campus photo, welcome text and two actions; Quick Actions as five tiles.
- Right-hand panels: RU at a Glance, Campus Events, Popular Research, Research Areas — all from the database
  through the new `GET /api/home`. Empty databases show zeros and empty states, never invented numbers.
- Sidebar, navigation and landing page kept from V3.

### Light / dark mode
- Moon/sun button in the top bar of the student and Admin workspaces and on the landing / sign-in screens.
- Choice saved in the browser (`localStorage`) and applied before the page paints (`public/theme.js`);
  follows the computer's setting until the user chooses. Covers pages, menus, cards, forms, dialogs and toasts.

### Passwords
- Admin accounts may use exactly six digits (e.g. `123456`) **in local development only**
  (`ALLOW_SIX_DIGIT_ADMIN_PASSWORD`, forced off when `NODE_ENV=production`). Always stored as bcrypt hashes.
- `npm run setup -- --admin-password 123456` and `npm run reset-admin-password -- --password 123456`.
- Rules moved to `src/lib/passwords.js`. Student rules unchanged (12+ characters, letters and numbers).

### Shorter posts
- No minimum word or character counts. Posts need a category and some text; the title is optional
  (taken from the first line). Projects need only a title and area. Comments, join messages, report and
  cancellation reasons are short or optional. Admin approval is still required for posts, projects, clubs, events.

### Collaboration Tools and Lost & Found
- Sidebar group "Collaboration Tools" with Study, Hackathon, Competition and Skill Swap; each lists only its
  category and has its own "create post" button. New post categories `hackathon` and `competition`.
- Lost & Found is its own sidebar item.

### Pending verification
- New students are signed in immediately after registering, with a read-only workspace: Home, Campus Community,
  notifications and their own profile. A banner explains the wait; locked menu items show a lock.
- The server refuses everything else with `403 VERIFICATION_PENDING` (posting, comments, reports, messages,
  profiles, projects, clubs, events, matching, requests).
- After Admin approval the same session gets full access; the page notices within 30 seconds.
- Rejected and suspended accounts remain blocked, including their open sessions.

### Profiles, privacy and pictures
- Profile picture upload / replace / remove (JPG, PNG, WebP, up to 2 MB, file-signature check), stored in
  `private_storage/avatars`, served only to signed-in users. Shown on posts, comments, matches, members,
  messages and profiles.
- Full name, department, session and roll number are locked after verification (`403 LOCKED_FIELD`).
  Bio, skills, interests, preferred roles, availability, phone and picture remain editable.
- Admins with the verify permission can correct locked details with a written reason (audited, student notified).
- Roll number, email and phone are never sent to other students. Students may hide their session and
  availability and may choose to show a phone number (hidden by default).

### Demo data
- `scripts/demo-data.js` rewritten: 88 fictional students (`username@ru.com`, password `1234#username`) in 17
  Science and Engineering departments, 18 projects, 48 posts across all categories with comments, 6 clubs,
  10 events, collaborations and messages. Repeatable (no duplicates), `--remove` and `--list` options,
  refused in production; demo accounts cannot sign in when `NODE_ENV=production`.
- Admin: "Demo accounts only" filter, department filter, Demo badge, student profile dialog with activity,
  and "Reset demo password" (Super Admin only, demo accounts only). No password or hash is ever displayed.

### Tests
- Updated V3 tests for the new rules; new `test/v4.test.js` and `test/demo-data.test.js`. 47 tests in total.

## 3.0.0 — Complete platform build (December 2026)

Built on V2.1.1 (RU Brand Theme). Existing V2.1 databases upgrade automatically without data loss.

### Structure
- Split the 1,340-line `server.js` into `src/` modules: config, database + migrations, auth middleware,
  shared services and one route file per feature area.
- Added versioned migrations (`schema_migrations` table). Migration 1 is the exact V2.1 schema; migrations 2–6
  add new features. A database backup is written to `data/backups/` before pending migrations run.
- Seed Admin is creation-only and is no longer required once a Super Admin exists.

### Public landing and sign-in
- Integrated the approved Before Login design as the real home page (`/`), using the real sign-in and
  registration APIs. Kept its layout, palette, glass sign-in panel and two-screen flow.
- Six campus photos stored locally in order 01→06, resized for the web; 3-second slider with arrows,
  dots, keyboard support, pause on hover/focus and reduced-motion support.
- Official RU logo stored locally (`public/assets/ru-logo.png`); no remote images.
- Moved inline script/styles to `landing.js` / `landing.css` so the strict Content Security Policy works
  (the inline `onerror` handler in the design would have been blocked).
- `#signin`, `#signup`, `#signin-admin` screens; Back to website and the browser Back button both work.
- New “Now on RU Bridge” section shows real, Admin-approved projects and posts (no names) with empty states.
- Signed-in visitors see “Open workspace”.

### Student workspace (`/app`)
- New RU-themed workspace with sidebar, badges and hash routes: Home, Partner Match, Research Projects,
  My Teams, Campus Community, Clubs, Events & Volunteering, Messages, Notifications, Profile & Settings.
- Home: profile completeness, to-do strip, five Quick Actions in one row, featured projects, latest posts.
- Partner Match: explainable rule-based score with reasons; filters; collaboration requests; invite to project.
- Research projects: abstract, area, interests, required skills, requirements, team size, stage
  (planning / in progress / completed); Admin review before discovery; edits return to review.
- Team formation: join requests with message and preferred role; owner accept/decline; invitations;
  roster with project roles; remove member; leave team; capacity enforced in transactions.
- Campus Community: category chips with counts, server-side search, pagination, post details with comments,
  report post or comment, My posts with status and Admin notes, edit (back to review) and delete.
- Clubs: propose, Admin review, join requests, manager approves/declines/removes, edit, archive.
- Events & volunteering: upcoming/mine/past, register/cancel, capacity, organiser registrations list,
  attendance marking after start, organiser cancellation with notifications.
- Messages: collaboration requests (accept/decline/withdraw, 7-day cool-down after decline); messaging only
  between connected students or teammates; 10-second refresh.
- Notifications: in-app notifications for approvals, decisions, invitations, requests, comments, messages.
- Profile: research profile (bio, interests, skills, preferred roles, availability), local bio template,
  password change (signs out other devices), self-service account deletion.

### Admin workspace (`/admin`)
- Overview with queues, platform counts and rule-based queue notes.
- Student verification with private ID-card viewer; Post moderation with validated status transitions;
  Reports (posts and comments; urgent first; remove comment/hide/remove post/warn/suspend/dismiss);
  Research project review; Clubs & events (approve, reject, archive, cancel, official events);
  Student accounts (suspend/reactivate, Super Admin data deletion); Admins & roles (create, change role,
  suspend; last Super Admin protected); searchable Activity & audit log.
- Reasons are required on the server for rejections, removals, suspensions and re-approvals.

### Security fixes
- Content Moderators can no longer reach student approval by any API path (V2.1 already blocked one).
- CSRF: in addition to the Origin check, every API change now requires the `X-RU-Bridge` header.
- Suspension, deletion, password change and role change end the affected user's sessions immediately.
- Stronger password rule (letters + numbers; not the email name); constant-time-style login for unknown emails.
- Registration validates session format and roll number; image signature check kept.
- Removed the remote logo dependency and all inline handlers.

### Tests
- Replaced the smoke/schema tests with 34 tests in 6 files covering the 16 required workflows.
