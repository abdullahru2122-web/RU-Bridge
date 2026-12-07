# RU Bridge 4.0 — files changed since 3.0

## New files
| File | Why |
|---|---|
| `src/lib/passwords.js` | Password rules in one place, including the development-only six-digit Admin rule. |
| `public/theme.js` | Light/dark mode: applies the saved choice before the page paints; `RBTheme.toggle()`. |
| `public/assets/campus/home-hero.webp` | Local campus photo for the Home banner (resized from the photo you sent). |
| `private_storage/avatars/.gitkeep` | Private folder for profile pictures (contents are git-ignored). |
| `test/v4.test.js` | Tests for pending access, short posts, locked fields, privacy, pictures, Home numbers, six-digit password. |
| `test/demo-data.test.js` | Tests for the 88 demo accounts (repeatable, sign-in, Admin-only flag, reset, removal, production refusal). |
| `docs/V4_CHANGED_FILES.md` | This list. |

## Server
| File | Change |
|---|---|
| `src/db/migrations.js` | Migration 7: profile picture columns, `is_demo` / `demo_username`, phone and visibility switches, `demo_records` table. |
| `src/config.js` | `allowSixDigitAdminPassword` (always off in production) and `AVATAR_DIR`. |
| `src/app.js` | Passes config to the auth middleware; creates the avatars folder. |
| `src/middleware/auth.js` | Pending students may be signed in; `requireStudent` returns `403 VERIFICATION_PENDING` for them; demo accounts refused in production. |
| `src/routes/auth.js` | Pending sign-in allowed; registration signs the student in; Admin password rule; `GET /api/auth/session`. |
| `src/routes/profile.js` | Partial profile update, locked identity fields, phone and privacy switches, picture upload/remove/serve. |
| `src/routes/community.js` | Short posts (title optional), short comments, optional report reason; author session/picture on posts. |
| `src/routes/projects.js` | Only title and area required; optional join message; member pictures. |
| `src/routes/clubs.js`, `events.js`, `messages.js` | Shorter minimums; session shown only if allowed; pictures in lists and conversations. |
| `src/routes/notifications.js` | Readable by pending students. |
| `src/routes/public.js` | `GET /api/home` — statistics, upcoming events, popular projects, research areas from the database. |
| `src/routes/admin.js` | Demo/department filters, student profile view, identity correction with reason, demo password reset, six-digit rule for new Admins. |
| `src/lib/helpers.js` | New post categories (Hackathon, Competition), picture URLs, privacy-aware public profile. |
| `src/lib/services.js` | Seed Admin uses the new password rule; account deletion also removes the picture. |

## Browser
| File | Change |
|---|---|
| `public/app.js` | New Home (hero, tiles, data panels), Collaboration Tools and Lost & Found pages, pending banner and locks with automatic unlock, shorter forms, profile page with picture, locked fields and privacy switches, theme button. |
| `public/app.css` | Home layout and panels, tiles, pending banner, locked fields, switches, full dark theme. |
| `public/common.js` | New icons and categories, picture-aware avatars, theme button helper. |
| `public/admin.js` | Theme button, six-digit hint, demo statistics and filters, Demo badge, profile dialog, identity correction, demo password reset. |
| `public/index.html`, `landing.js`, `landing.css` | Theme button and dark styles on the landing / sign-in screens; registration goes straight to the workspace. |
| `views/app.html`, `views/admin.html`, `public/404.html` | Load `theme.js` first. |

## Scripts, settings, docs
| File | Change |
|---|---|
| `scripts/demo-data.js` | Rewritten: 88 demo students with varied content, repeatable, `--remove`, `--list`, refused in production. |
| `scripts/setup.js` | Random six-digit Admin password by default, or `-- --admin-password 123456`. |
| `scripts/reset-admin-password.js` | `-- --password 123456 [email]`. |
| `.env.example`, `.gitignore` | New settings; avatars folder ignored. |
| `test/auth.test.js`, `test/projects.test.js`, `test/helpers.js` | Updated for pending sign-in and optional fields; temporary avatars folder. |
| `package.json` | Version 4.0.0; longer test timeout for the demo-data test. |
| `README.md`, `START_HERE.txt`, `CHANGELOG.md`, `docs/FEATURES_AND_LIMITATIONS.md` | V4 instructions, Admin password control, demo accounts, honest test status. |
