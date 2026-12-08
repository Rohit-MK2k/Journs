# Spec Memory: chore-docker-setup-001

## 1. Summary of steps
- Updated `.env.example` and `apps/frontend/.env.local.example` with container-aware configuration (`POSTGRES_*`, `BETTER_AUTH_TRUSTED_ORIGINS`, `NEXT_PUBLIC_APP_URL`, `MINIO_*`, `S3_PUBLIC_ENDPOINT`, and `NODE_ENV` notes).
- Added root `.dockerignore` excluding `node_modules`, `dist`, `.next`, `.env` / `*.env` (except `.env.example` / `apps/frontend/.env.local.example`), local key/credential files, and `Documentation`.
- Implemented standalone Drizzle migration runner `runMigrations` in `packages/common/src/infrastructure/database/migrate.ts` (exported via `packages/common/src/infrastructure/database/index.ts`), added unit tests in `packages/common/test/infrastructure/database/migrate.spec.ts`, and added `db:migrate` to `package.json`.
- Fixed ESM default-export interop for `require('postgres')` under Node 22 in both `packages/common/src/infrastructure/database/migrate.ts` and `packages/common/src/infrastructure/database/database.provider.ts` (`typeof mod === 'function' ? mod : mod.default`).
- Created multi-stage `apps/backend/Dockerfile` (building `@journ/*` packages + `@journ/backend`, pruning devDependencies via `npm ci --omit=dev --ignore-scripts`, bundling `drizzle/`) and `apps/frontend/Dockerfile` (building Next.js `output: "standalone"` with `BACKEND_API_URL` and `NEXT_PUBLIC_APP_URL` build args).
- Created vendor-agnostic `docker-compose.yml` (`postgres` using `pgvector/pgvector:pg17`, one-shot `migrate`, `backend`, `frontend`) and local-dev-only `docker-compose.override.yml` (`minio` using `pgsty/silo:latest`, one-shot `minio-init` using `pgsty/mc:latest`, `MINIO_API_CORS_ALLOW_ORIGIN`, and backend `S3_ENDPOINT=http://minio:9000` / `S3_PUBLIC_ENDPOINT=http://localhost:9000` wiring).
- Updated `package.json` (`docker:up`, `docker:down`) and `README.md` with full-stack Docker Compose, host development, migration, and non-MinIO (`docker compose -f docker-compose.yml up`) documentation.
- Verified container builds, live database schema + `pgvector`, live Silo S3 presigned `PUT`/`GET`/CORS/idempotent delete, Next.js proxy routing, fail-closed production check, restart idempotency, and full monorepo build/typecheck/test parity.

## 2. Decisions & rationale
- **Silo (`pgsty/silo:latest` + `pgsty/mc:latest`) for local-dev S3:** Upstream `minio/minio` community images were removed/denied (`pull access denied for minio/minio`), and `quay.io/minio/minio` failed manifest lookup. After evaluating Silo, RustFS, SeaweedFS, and Garage, the user selected Silo as a drop-in MinIO-compatible fork for local development, preserving ports `9000`/`9001`, web console, `MINIO_*` env vars, and `mc` bucket initialization.
- **`docker-compose.yml` + `docker-compose.override.yml` split:** Keeping `postgres`, `migrate`, `backend`, and `frontend` in `docker-compose.yml` and local-dev-only Silo (`minio`, `minio-init`, and `NODE_ENV:-development` fallback) in `docker-compose.override.yml` ensures `docker compose up` starts the complete local stack automatically while `docker compose -f docker-compose.yml up` bypasses local Silo cleanly.
- **`drizzle-orm/postgres-js/migrator` instead of `drizzle-kit` in production image:** Using `drizzle-orm` (already a runtime dependency) lets `migrate` execute SQL migrations inside the lean production backend image without shipping `drizzle-kit` devDependencies.
- **Unwrapping `.default` on `require('postgres')`:** Node 22 `require()` of ESM `postgres@4.1.1` returns a module namespace object `{ PostgresError, __esModule: true, default: [Function: postgres] }`, whereas Jest mocks return a function directly; checking `typeof postgresModule === 'function' ? postgresModule : postgresModule.default` supports both cleanly.

## 3. Deviations from the spec
- Spec initially referenced `minio/minio:latest` and `minio/mc:latest`, updated with user approval to `pgsty/silo:latest` and `pgsty/mc:latest` after Docker Hub denied pulls on `minio/minio`.
- Applied a one-line ESM interop fix in `packages/common/src/infrastructure/database/database.provider.ts` alongside `migrate.ts` so the containerized Node 22 backend could connect to PostgreSQL.
- `docker-compose.override.yml` sets `NODE_ENV: ${NODE_ENV:-development}` on `backend` for local convenience so the stack boots before Google OAuth credentials are configured in `.env`, while `docker-compose.yml` preserves `NODE_ENV: ${NODE_ENV:-production}` fail-closed behavior.

## 4. Verification evidence
- **Image builds & secret exclusion:**
  - `docker build -f apps/backend/Dockerfile` and `apps/frontend/Dockerfile` exited 0; `ls -la /app` confirmed `/app/drizzle`, `/app/apps/frontend/server.js`, and absence of `.env` (`NO_ENV_OK`).
- **PostgreSQL + `pgvector` + Drizzle migrations:**
  - `docker compose exec -T postgres psql -U postgres -d journ` confirmed `vector` extension, all 12 tables (`accounts`, `chat_messages`, `entries`, `entry_embeddings`, `entry_locations`, `entry_photos`, `entry_voices`, `habit_memories`, `pending_attachments`, `sessions`, `users`, `verifications`), and `3` rows in `drizzle.__drizzle_migrations`.
- **Live Silo (`pgsty/silo`) CORS & `S3StorageProvider` split-endpoint flow:**
  - `OPTIONS http://localhost:9000/journ-attachments/test.txt` (`Origin: http://localhost:3000`, `Access-Control-Request-Method: PUT`, `Access-Control-Request-Headers: content-type`) returned `204` with `Access-Control-Allow-Origin: http://localhost:3000` and `Access-Control-Allow-Methods: PUT`.
  - Backend container `S3StorageProvider.generateUploadUrl` produced `http://localhost:9000/...` URLs; host `fetch` `PUT` returned `200`; host `fetch` `GET` returned `200 silo-e2e-ok`; backend container `deleteFile` (called twice against `http://minio:9000`) succeeded idempotently.
- **Full-stack networking & fail-closed production check:**
  - `GET http://localhost:3000/api/health` returned `200 {"status":"ok","service":"journ-backend",...}`.
  - `GET http://localhost:3000/api/entries` returned `401`.
  - `GET http://localhost:3000/api/auth/get-session` returned `503` from Better Auth dev proxy (confirming `/api/auth/*` rewrite and expected missing-OAuth-env dev handling).
  - `GET http://localhost:3000/login` returned `200`.
  - `docker run --rm -e NODE_ENV=production journ-backend:local` exited non-zero with `FATAL: DATABASE_URL environment variable is required outside development/test environments. Deployment aborted.`
  - `docker compose down; docker compose up -d` verified idempotent restarts (`migrate` and `minio-init` exited `0`, and `postgres`, `minio`, `backend`, `frontend` reported `healthy`).
- **Monorepo build, typecheck, and test suites:**
  - `npm run build:all`: exited 0.
  - `npx tsc --noEmit`: exited 0.
  - `npm run test:all`: exited 0 — 48 suites, 258 tests passed (`@journ/common`: 10/47, `@journ/account`: 5/7, `@journ/entries`: 11/97, `@journ/habit-memory`: 5/21, `@journ/chat`: 5/31, `@journ/cron`: 2/6, `@journ/backend`: 3/9, `@journ/frontend`: 7/40).

## 5. Failures & dead ends
- **`minio/minio` pull failure:** `docker compose up` initially failed with `pull access denied for minio/minio, repository does not exist or may require 'docker login'`, and `quay.io/minio/minio:latest` returned `no such manifest`. Resolved by switching local dev object storage to `pgsty/silo:latest` + `pgsty/mc:latest`.
- **`TypeError: postgres is not a function` in Node 22:** `migrate` container exited 1 on first boot because Node 22 `require('postgres')` returned an ESM namespace object with `.default`. Fixed by unwrapping `.default` in `migrate.ts` and `database.provider.ts`.
- **Unit test `.env` leakage in `migrate.ts`:** `loadHostEnvIfPresent()` needed an early return when `NODE_ENV === 'test'` so `migrate.spec.ts` missing-`DATABASE_URL` assertions are not polluted by a developer's local `.env`.

## 6. Known issues & follow-ups
- The repository's existing `.env` on the developer machine still contains legacy GCP/Firebase keys and lacks `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GEMINI_API_KEY`; updating `.env` from `.env.example` is required before exercising live Google OAuth login and Gemini AI calls.
- Live Docker containers (`journ-postgres-1`, `journ-minio-1`, `journ-backend-1`, `journ-frontend-1`) were left running and healthy at the end of verification.
