> **Superseded (Dec 2026):** the backend now runs on Firebase (Auth + Firestore + Storage). The Fastify/PostgreSQL design below is retained as history. See README.md.

# Deployment & operations

## Local development (no Docker)

Prereqs: Node 24, PostgreSQL 16 (Homebrew `postgresql@16` on macOS works).

```sh
# database (example: Homebrew cluster on 5433)
initdb -D /tmp/rl-pgdata -U rentledger --auth=trust
pg_ctl -D /tmp/rl-pgdata -o "-p 5433 -k /tmp" -l /tmp/rl-pg.log start
createdb -h 127.0.0.1 -p 5433 -U rentledger rentledger
createdb -h 127.0.0.1 -p 5433 -U rentledger rentledger_test

# backend
cd server
cp .env.example .env        # point DATABASE_URL at your Postgres
npm install
npx prisma migrate dev      # applies migrations + generates client
npm run dev                 # http://127.0.0.1:3001 (worker included)

# frontend (repo root, new shell)
npm install
npm run dev                 # http://localhost:5173 (proxies /api to 3001)
```

Tests: `cd server && npm test` (uses `rentledger_test`; migrate it first with
`DATABASE_URL=postgresql://rentledger@127.0.0.1:5433/rentledger_test npx prisma migrate deploy`).

## Docker

```sh
docker compose up --build   # db on 127.0.0.1:5433, api on 127.0.0.1:3001
```

The api image runs `prisma migrate deploy` then the compiled server.
Uploaded files persist in the `uploads` volume; the database in `pgdata`.

## Environment (server/.env)

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | Postgres connection string |
| PORT / HOST | listen address (3001 / 127.0.0.1) |
| APP_SECRET | reserved signing secret (set in prod) |
| UPLOAD_DIR | document storage root (local adapter) |
| MAX_UPLOAD_MB | upload size limit (default 25) |
| GOOGLE_CLIENT_ID / SECRET / REDIRECT_URI | Google OAuth app (web client) |
| MICROSOFT_CLIENT_ID / SECRET / REDIRECT_URI / TENANT | Microsoft OAuth app |
| AI_API_KEY / AI_BASE_URL / AI_MODEL | optional document-extraction provider |
| SMTP_URL / MAIL_FROM | reserved for a wired mailer (see ARCHITECTURE.md) |
| TALLY_API_BASE_URL | Tally bridge base URL (JSON contract) |
| ZOHO_CLIENT_ID / SECRET / REFRESH_TOKEN / ORG_ID | Zoho Books credentials |

Redirect URIs to register with providers point at the API:
`http://127.0.0.1:3001/api/auth/oauth/google/callback` (local) or your
production API origin.

## Migrations

- Dev: `npx prisma migrate dev --name <change>` creates `server/prisma/migrations/<ts>_<name>/migration.sql`.
- Prod: `npx prisma migrate deploy` (never hand-edit applied migrations; never `--force-reset`).

## Backups & recovery

- Database: nightly `pg_dump` of the `rentledger` database; test a restore before relying on it.
- Documents: back up the `uploads` volume / `UPLOAD_DIR` alongside the DB — metadata without files loses evidence.
- Processing jobs live in the DB: after a crash the worker resumes queued jobs; finished documents keep their extracted text.

## Health checks

- `GET /health` and `GET /api/health` → `{ok:true}` (process liveness).
- Document the DB by checking `pg_isready` (compose healthcheck) — the API
  returns 500s on queries when Postgres is down.

## Production notes

- Serve the frontend build (`npm run build` at repo root) behind your own
  static host/reverse proxy and proxy `/api` to the server; cookies are
  same-site Lax and become `Secure` when `NODE_ENV=production`.
- Do not expose the server port directly without TLS termination in front.
- Set a real `APP_SECRET`, strong Postgres password (`POSTGRES_PASSWORD` in compose).
