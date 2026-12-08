# Docker Setup — Full Stack (PostgreSQL, MinIO, Backend, and Frontend)
- Status: Implemented
- Created: 2026-12-06

## 1. Spec (what and why)

### Goal & Context
Following the completion of the Firestore-to-PostgreSQL migration (Phases 1–3), the application depends on PostgreSQL with the `pgvector` extension, an S3-compatible object store, a NestJS API backend, and a Next.js frontend. Currently, no Dockerfiles, Compose orchestration, or local database/storage containers exist in the repository (`chore-scrap-gcp-deploy-scripts-001.md` previously removed all legacy GCP container definitions).

This spec defines the complete Docker setup for the monorepo in a single specification:
1. Containerizing the **NestJS backend** and **Next.js frontend** with production-clean, vendor-agnostic container images configurable entirely via environment variables.
2. Orchestrating the **full local development stack** via Docker Compose: **PostgreSQL (`pgvector`)**, **MinIO** (strictly for local development object storage), **NestJS backend**, and **Next.js frontend**.
3. Ensuring production portability so production deployments can use managed PostgreSQL and any external S3-compatible object store (AWS S3, Cloudflare R2, Backblaze B2, etc.) without including MinIO or local-only defaults in production app images.

### Scope
- **In Scope:**
  - Container image definitions (and build exclusions) for the NestJS backend (`apps/backend` + `@journ/*` workspace packages) and the Next.js frontend (`apps/frontend`).
  - Full-stack Docker Compose orchestration running PostgreSQL (`pgvector`), local-dev MinIO, backend, and frontend together on a shared container network.
  - Persistent named volumes for PostgreSQL data and MinIO object storage across container restarts.
  - Automated, idempotent database schema migration so all 12 tables, `pgvector` extension, and HNSW indexes are applied cleanly on startup or via a dedicated migration step before the backend serves traffic.
  - Automated, idempotent MinIO bucket provisioning (`S3_BUCKET`, defaulting to `journ-attachments`) and browser CORS configuration (`PUT` with `Content-Type`, `GET`, `HEAD`, `OPTIONS`) strictly for the local development MinIO service.
  - Health checks and startup dependency ordering across database, object storage, backend, and frontend.
  - Container-aware environment variable alignment across `.env.example`, `apps/frontend/.env.local.example`, and Compose configuration (covering container-internal networking for `DATABASE_URL`, `BACKEND_API_URL`, and `S3_ENDPOINT` alongside host/browser-facing `S3_PUBLIC_ENDPOINT` and `BETTER_AUTH_URL`).
  - Documentation/scripts for starting, stopping, migrating, and verifying the containerized stack.
- **Explicitly Out of Scope:**
  - Cloud provider deployment pipelines, Kubernetes/Cloud Run manifests, or TLS reverse-proxy setup (Nginx/Caddy/Traefik).
  - Provisioning production managed databases or production cloud S3 buckets.
  - Migrating legacy data from Firestore or Firebase Storage.
  - New application features or domain logic changes unrelated to container readiness and environment configuration.

### Requirements
- **REQ-1 (Vendor-Agnostic App Container Definitions):** The backend and frontend must have reproducible container build definitions that contain no hardcoded MinIO credentials, local endpoints, or Firebase artifacts, relying solely on runtime/build environment configuration so the same images remain usable outside local Docker Compose.
- **REQ-2 (PostgreSQL + `pgvector` Service & Schema Readiness):** The Compose stack must run PostgreSQL with the `pgvector` extension enabled, persist data on a named volume, expose a readiness health check, and ensure all Drizzle migrations (`drizzle/`) are applied idempotently before the backend starts handling requests.
- **REQ-3 (Local-Only MinIO Object Storage & Provisioning):** The Compose stack must include a MinIO service (API and web console) strictly for local development, persist objects via a named volume, expose a health check, and automatically and idempotently create the target bucket (`S3_BUCKET`) with browser CORS enabled (`OPTIONS`, `PUT` with `Content-Type`, `GET`, `HEAD` for the local frontend origin).
- **REQ-4 (Split Internal vs. Browser-Facing Networking):** When running all services inside Docker, the stack must support:
  - Container-to-container communication for `DATABASE_URL`, `BACKEND_API_URL` (Next.js proxy to backend), and `S3_ENDPOINT` (backend `S3StorageProvider.deleteFile` to MinIO).
  - Browser-accessible URLs for `BETTER_AUTH_URL` / `NEXT_PUBLIC_APP_URL` (`http://localhost:3000`) and `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`) so Google OAuth callbacks and direct browser-to-MinIO presigned `PUT`/`GET` requests succeed from the host browser.
- **REQ-5 (Full-Stack Startup Ordering & Health Verification):** The Compose stack must enforce ordered startup via health checks so database and storage initialization finish before the backend starts, and the backend `/health` endpoint reports healthy alongside a reachable frontend.
- **REQ-6 (Production Fail-Closed & Environment Parity):** Updating `.env.example` and `apps/frontend/.env.local.example` must clearly separate host-dev vs. container-network settings while preserving fail-closed validation in `databaseProvider`, `betterAuthProvider`, and `S3StorageProvider` when running with `NODE_ENV=production` and missing required variables.
- **REQ-7 (End-to-End Verification & Build Parity):** Building the backend and frontend container images, booting the full stack, executing migrations, verifying live PostgreSQL (`pgvector`), Better Auth endpoints, and MinIO presigned upload/read/delete flows must succeed, and existing `npm run build:all`, `npx tsc --noEmit`, and `npm run test:all` must continue to pass.

### Acceptance Criteria
- **REQ-1:** Both backend and frontend Docker images build cleanly with zero hardcoded local secrets or MinIO-specific logic baked into app source/images.
- **REQ-2:** Bringing up the stack creates the PostgreSQL database with `vector` extension and all 12 tables from `drizzle/`, and data survives `docker compose down` + `docker compose up` (without `-v`).
- **REQ-3:** On a fresh volume, MinIO starts healthy, `journ-attachments` bucket is auto-created with CORS configured, and restarting the stack succeeds idempotently without bucket-exists errors.
- **REQ-4 & REQ-5:** With all 4 services running, frontend (`http://localhost:3000`) proxies `/api/health` and `/api/auth/*` to the backend container, backend connects to PostgreSQL and MinIO over the Docker network, and presigned `PUT`/`GET` requests signed with `S3_PUBLIC_ENDPOINT` work from the host browser with valid CORS headers.
- **REQ-6:** Running the backend container with missing `DATABASE_URL`, `BETTER_AUTH_SECRET`, Google OAuth keys, or `S3_*` config in production mode fails fast on startup as designed.
- **REQ-7:** `npm run build:all`, `npx tsc --noEmit`, and `npm run test:all` pass, and live smoke checks confirm DB tables, `pgvector` extension, backend health, frontend reachability, and MinIO presigned upload/read/delete operations.

### Edge Cases & Failure Modes
- **Backend Starts Before Migrations or MinIO Bucket Ready:** Without dependency ordering (`service_healthy` / `service_completed_successfully`), the backend or first request can fail with missing-table or `NoSuchBucket` errors.
- **Docker Internal Hostnames in Browser Presigned URLs:** Signing presigned URLs with `http://minio:9000` breaks host browser uploads/previews because `minio` does not resolve on the host; `S3_PUBLIC_ENDPOINT` must point to `http://localhost:9000` when the backend runs in Docker.
- **Next.js Proxy Target Inside Container:** Using `http://localhost:8000` inside the frontend container fails with connection refused because `localhost` refers to the frontend container itself; `BACKEND_API_URL` must point to the backend service name inside Compose.
- **Google OAuth Redirect & Cookie Forwarding:** Better Auth `BETTER_AUTH_URL` and trusted origins must match the browser-facing `http://localhost:3000` origin rather than the internal backend container address.
- **Build Context Size & Secret Leakage:** Missing or incomplete `.dockerignore` files risk copying `node_modules`, `.env`, `dist`, `.next`, or local credentials (`service-account.json`, `*.pem`, `*.key`) into container build contexts.
- **Missing External AI/OAuth Secrets During Local Container Test:** If real `GEMINI_API_KEY` or `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are placeholders during smoke testing, the stack should still boot cleanly in dev mode (or fail explicitly per production rules when `NODE_ENV=production`).

### Assumptions & Open Questions
- **Assumption:** Docker Engine and Docker Compose v2 (`docker compose`) are installed locally.
- **Assumption:** Host ports `3000` (frontend), `8000` (backend), `5432` (PostgreSQL), `9000` (MinIO S3 API), and `9001` (MinIO console) are used by default and configurable via environment variables.
- **Assumption:** Local-only MinIO service and bucket-init config may be isolated via Compose overrides/profiles or dedicated local compose files if desired during implementation planning so production deployments do not start MinIO.
- **Open Questions:** None — confirm this Draft spec to proceed to Plan and Tasks (Gate 1).

---

## 2. Plan (how)

### Architecture Overview

```mermaid
flowchart LR
    Host["Host Browser (localhost:3000, 9000, 9001)"]
    FE["frontend (Next.js standalone :3000)"]
    BE["backend (NestJS :8000)"]
    MIG["migrate (one-shot Drizzle runner)"]
    PG["postgres (pgvector :5432)"]
    MINIO["minio (local-dev S3 :9000, :9001)"]
    MINIT["minio-init (one-shot mc bucket and CORS)"]

    Host -->|"HTTP and cookies"| FE
    FE -->|"BACKEND_API_URL backend:8000"| BE
    Host -.->|"S3_PUBLIC_ENDPOINT presigned PUT and GET"| MINIO
    BE -->|"DATABASE_URL postgres:5432"| PG
    BE -->|"S3_ENDPOINT minio:9000 deleteFile"| MINIO
    MIG -->|"apply drizzle SQL migrations"| PG
    MINIT -->|"mc mb journ-attachments"| MINIO
```

### Files to Add or Change

- **`.dockerignore` (root):**
  - Exclude `node_modules`, `**/node_modules`, `dist`, `**/dist`, `.next`, `**/.next`, `coverage`, `.git`, `.env`, `*.env`, `!.env.example`, `service-account*.json`, `*-firebase-adminsdk-*.json`, `*.pem`, `*.key`, `Documentation`, `*.log`, and `*.tsbuildinfo` so secrets and host build artifacts never leak into Docker contexts while keeping `drizzle/` and workspace sources intact.
- **`packages/common/src/infrastructure/database/migrate.ts` (plus export/script wiring):**
  - Small standalone migration runner using `postgres` and `drizzle-orm/postgres-js/migrator` (`migrate(db, { migrationsFolder })`) instead of requiring `drizzle-kit` (`devDependencies`) inside the production backend runner image.
  - Exposes `npm run db:migrate` in root `package.json` and runs via `node packages/common/dist/infrastructure/database/migrate.js` in the `migrate` Compose service before `backend` starts.
- **`apps/backend/Dockerfile`:**
  - Multi-stage `node:22-alpine` build using repo root context (`.`):
    - `deps` / `builder` stage: copies root `package.json`, `package-lock.json`, `tsconfig.base.json`, all `packages/*/package.json`, and `apps/*/package.json`, runs `npm ci`, copies `packages/` and `apps/backend/`, and runs `npm run build` (`build:packages && build:backend`).
    - `prod-deps` stage: runs `npm ci --omit=dev --ignore-scripts` so production `node_modules` contains zero devDependencies (`typescript`, `jest`, `drizzle-kit`).
    - `runner` stage: sets `NODE_ENV=production`, copies pruned `node_modules`, compiled `packages/*/dist` + `packages/*/package.json`, `apps/backend/dist` + `apps/backend/package.json`, and `drizzle/` SQL migrations; runs `node apps/backend/dist/main.js` on `BACKEND_PORT` (default `8000`). Contains zero MinIO defaults or hardcoded secrets.
- **`apps/frontend/Dockerfile`:**
  - Multi-stage `node:22-alpine` build using repo root context (`.`):
    - `builder` stage: installs workspace dependencies via `npm ci`, accepts `ARG BACKEND_API_URL=http://localhost:8000` and `ARG NEXT_PUBLIC_APP_URL=http://localhost:3000` (exposed as `ENV` for `next build`), copies `apps/frontend/`, and runs `npm run build:frontend` (`output: "standalone"`).
    - `runner` stage: sets `NODE_ENV=production`, `HOSTNAME=0.0.0.0`, `PORT=3000`, copies `.next/standalone`, `.next/static`, and `public/`, and launches the standalone Next.js server (`node apps/frontend/server.js`).
- **`docker-compose.yml` (core services, storage-vendor agnostic):**
  - `postgres`: `pgvector/pgvector:pg17` (or `pg16`), persistent volume `pgdata`, configured with `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, port `${POSTGRES_PORT:-5432}:5432`, and `pg_isready` health check.
  - `migrate`: uses the `backend` image to execute the compiled Drizzle migrator against `postgres:5432`, waiting on `postgres` (`service_healthy`).
  - `backend`: built from `apps/backend/Dockerfile`, loads `.env` (`required: false` or defaults), overrides `DATABASE_URL` to `@postgres:5432`, waits on `migrate` (`service_completed_successfully`), exposes `${BACKEND_PORT:-8000}:${BACKEND_PORT:-8000}`, and checks `GET /health` via Node `fetch`.
  - `frontend`: built from `apps/frontend/Dockerfile` with `BACKEND_API_URL=http://backend:${BACKEND_PORT:-8000}` and `NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL:-http://localhost:3000}`, waits on `backend` (`service_healthy`), exposes `${PORT:-3000}:3000`, and checks HTTP readiness on `http://localhost:3000/login`.
- **`docker-compose.override.yml` (local-dev-only Silo / MinIO-compatible object storage):**
  - Loaded automatically by `docker compose up` for local development without polluting `docker-compose.yml` or production images:
  - `minio`: `pgsty/silo:latest` (maintained open-source MinIO fork, replacing archived `minio/minio`) running `server /data --console-address ":9001"`, persistent volume `miniodata`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MINIO_API_CORS_ALLOW_ORIGIN=${NEXT_PUBLIC_APP_URL:-http://localhost:3000}`, ports `${MINIO_API_PORT:-9000}:9000` and `${MINIO_CONSOLE_PORT:-9001}:9001`, and readiness health check.
  - `minio-init`: `pgsty/mc:latest` waiting on `minio` (`service_healthy`), configuring alias and running `mc mb --ignore-existing` for `${S3_BUCKET:-journ-attachments}`.
  - Extends `backend` in local dev to depend on `minio-init` (`service_completed_successfully`) and override `S3_ENDPOINT=http://minio:9000` while keeping `S3_PUBLIC_ENDPOINT=http://localhost:${MINIO_API_PORT:-9000}`.
- **`package.json` & `README.md`:**
  - Add `db:migrate` (`ts-node packages/common/src/infrastructure/database/migrate.ts`) and optional `docker:up` / `docker:down` scripts in root `package.json`.
  - Document Docker Compose local setup, migration, and non-MinIO override usage (`docker compose -f docker-compose.yml up`) in `README.md`.

### Data Models, Interfaces, and Contracts
- No changes to domain entities, database tables (`schema.ts` remains 12 tables), `StorageProvider`, or HTTP API contracts.
- `drizzle/` migration SQL files (`0000`, `0001`, `0002`) are applied verbatim by the Drizzle migrator.

### Dependencies
- No new npm packages required (`drizzle-orm/postgres-js/migrator` and `postgres` are already installed in `@journ/common` and root `package.json`).
- Docker images: `node:22-alpine`, `pgvector/pgvector:pg17`, `pgsty/silo:latest`, `pgsty/mc:latest`.

### Risks & Trade-offs
- **Risk:** Next.js `rewrites()` in `apps/frontend/next.config.ts` are evaluated at `next build` time, baking `BACKEND_API_URL` into `.next/routes-manifest.json`.
  - **Trade-off:** Passing `BACKEND_API_URL` as a Docker build arg (`http://backend:8000` in Compose) avoids altering `apps/frontend/next.config.ts` or adding custom catch-all proxy code, while keeping the Dockerfile generic via `ARG BACKEND_API_URL`.
- **Risk:** Workspace `npm ci` inside Docker requires every workspace `package.json` referenced by `package-lock.json`.
  - **Mitigation:** Copy all `packages/*/package.json` and `apps/*/package.json` before `npm ci` in both Dockerfiles.
- **Risk:** Browser presigned `PUT` requests to MinIO fail CORS preflight if `MINIO_API_CORS_ALLOW_ORIGIN` is missing or mismatched.
  - **Mitigation:** Configure `MINIO_API_CORS_ALLOW_ORIGIN` on `minio` and verify live `OPTIONS` preflight (`Origin: http://localhost:3000`, `Access-Control-Request-Method: PUT`, `Access-Control-Request-Headers: content-type`) plus actual `PUT`/`GET`/`DELETE`.
- **Risk:** Running `NODE_ENV=production` in `backend` fails closed if `.env` is missing required auth/DB/S3 values.
  - **Mitigation:** Ensure `.env.example` provides complete local defaults/placeholders and verify fail-closed error behavior explicitly when required variables are omitted.

### Test Strategy
- **REQ-1 (App Container Builds):** Run `docker build -f apps/backend/Dockerfile .` and `docker build -f apps/frontend/Dockerfile .` and verify zero `.env` or secret files inside image layers.
- **REQ-2 (Postgres + `pgvector` & Migrations):** Bring up `postgres` + `migrate`, verify `pg_extension` (`vector`) and all 12 tables exist in PostgreSQL, and verify persistence across `docker compose down` + `up`.
- **REQ-3 (Local MinIO + Bucket + CORS):** Verify `minio` health, `journ-attachments` bucket existence, restart idempotency, and live HTTP `OPTIONS` preflight + presigned `PUT` / `GET` / `DELETE` against `http://localhost:9000` via `S3StorageProvider` + `fetch`.
- **REQ-4 & REQ-5 (Full-Stack Networking & Health):** Run `docker compose up -d --build`, check `docker compose ps` healthy status for all services, and probe `http://localhost:3000/api/health`, `http://localhost:3000/api/auth/get-session`, and `http://localhost:3000/login`.
- **REQ-6 (Fail-Closed Production Check):** Run a one-off backend container with `NODE_ENV=production` and missing `S3_BUCKET` / `BETTER_AUTH_SECRET` to confirm fast startup failure.
- **REQ-7 (Repo Regression Parity):** Run `npm run build:all`, `npx tsc --noEmit`, and `npm run test:all` (plus unit tests for `migrate.ts` if added).

---

## 3. Tasks
- [x] 1. Add root `.dockerignore` and standalone Drizzle migration runner (`packages/common/src/infrastructure/database/migrate.ts` + `npm run db:migrate`) (`REQ-1`, `REQ-2`).  
      *Done when:* `.dockerignore` excludes secrets/build caches, `@journ/common` builds cleanly with `migrate.js`, and migration unit tests pass.
- [x] 2. Create vendor-agnostic `apps/backend/Dockerfile` and `apps/frontend/Dockerfile` (`REQ-1`, `REQ-4`).  
      *Done when:* Both images build cleanly from repo root via `docker build` with zero hardcoded MinIO config or leaked local secrets.
- [x] 3. Create `docker-compose.yml` (`postgres`, `migrate`, `backend`, `frontend`) and local-dev `docker-compose.override.yml` (`minio`, `minio-init`, local S3 wiring) (`REQ-2`, `REQ-3`, `REQ-4`, `REQ-5`).  
      *Done when:* `docker compose config` validates cleanly and `docker compose up -d --build` brings all services to healthy/completed state.
- [x] 4. Update `README.md` and root `package.json` convenience scripts (`REQ-2`, `REQ-6`).  
      *Done when:* Local Docker startup, migration, and non-MinIO (`docker compose -f docker-compose.yml`) instructions match implemented files.
- [x] 5. Execute live end-to-end Docker verification and full monorepo regression suite (`REQ-2`, `REQ-3`, `REQ-4`, `REQ-5`, `REQ-6`, `REQ-7`).  
      *Done when:* Live checks confirm 12 PostgreSQL tables + `vector` extension, MinIO bucket + CORS + `S3StorageProvider` presigned `PUT`/`GET`/`DELETE`, frontend proxy `/api/health` + `/api/auth/get-session`, fail-closed production check, and `npm run build:all` + `npx tsc --noEmit` + `npm run test:all` all pass.
