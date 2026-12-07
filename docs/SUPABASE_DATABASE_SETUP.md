# Supabase PostgreSQL connection for RU Bridge

This branch adds an optional PostgreSQL backend while retaining SQLite for local development and tests.

## Configure Render

1. Open the existing RU Bridge service on Render and choose **Environment**.
2. Add DATABASE_URL with the PostgreSQL **Session pooler** connection URI from the existing Supabase project. Use the actual database password in the URI; do not add quotes. Store it only in Render's secret environment settings and never commit it.
3. Save the environment change and redeploy.

On startup, RU Bridge creates its own ru_bridge schema and applies the existing versioned migrations there. It does not delete or alter the existing public.profiles, public.items, public.comments, or public.messages tables.

## Important notes

- Keep DATABASE_URL unset for local SQLite development and existing SQLite tests.
- PostgreSQL-backed queries use a synchronous compatibility bridge to preserve the existing route APIs without a large immediate asynchronous rewrite. Each database call waits for a network round trip and blocks the Node.js main thread, so this is suitable only for a low-traffic, single-instance demo. A native asynchronous PostgreSQL refactor is a better long-term option.
- Keep SESSION_SECRET, SEED_ADMIN_PASSWORD, and DATABASE_URL private. Never paste their values into chat or commit them to GitHub.
- Uploaded ID-card and avatar files still use the app's local private_storage directories. Those files are not moved to Supabase by this database change and need a separate persistent object-storage solution before relying on them long term.
