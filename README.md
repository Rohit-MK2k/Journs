# Journ

Journ is a private, digital journaling web application designed to lower the friction of writing while providing intelligent, consent-driven AI assistance. The platform combines distraction-free daily journaling with semantic search, an empathetic AI companion, and background habit memory profiling.

---

## Table of Contents

- [Architecture & Design Principles](#architecture--design-principles)
  - [Layered Architecture](#layered-architecture)
  - [SOLID Principles](#solid-principles)
  - [DRY Principle & Single Source of Truth](#dry-principle--single-source-of-truth)
  - [Repository Pattern](#repository-pattern)
- [Core Features](#core-features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Environment Configuration](#environment-configuration)
  - [Root Environment Variables](#root-environment-variables)
  - [Frontend Environment Variables](#frontend-environment-variables)
- [Getting Started](#getting-started)
  - [Option A: Full-Stack Docker Compose (Recommended)](#option-a-full-stack-docker-compose-recommended)
  - [Option B: Host Development](#option-b-host-development)
  - [Non-MinIO / External S3 Usage](#non-minio--external-s3-usage)
- [Administrative Scripts](#administrative-scripts)
- [Testing](#testing)

---

## Architecture & Design Principles

The application is structured around clean, decoupled domain-driven design principles. Business logic remains completely isolated from HTTP delivery mechanisms, database drivers, and external third-party SDKs.

### Layered Architecture

The backend follows a strict three-tier layered architecture:

1. **Controller Layer (NestJS):** Handles incoming HTTP requests, route definitions, parameter mapping, signed media URL resolution, and DTO validation via `class-validator`. Contains zero business logic.
2. **Service Layer (Domain / Business Logic):** Houses domain rules, entry mutations, vector search orchestration, companion reflection flows, and habit memory scheduling. Depends exclusively on repository and provider abstractions.
3. **Repository & Provider Layer (Infrastructure):** Implements infrastructure contracts (`PostgresEntryRepository`, `PostgresPendingAttachmentRepository`, `PgVectorSearchProvider`, `PostgresAccountRepository`, `BetterAuthAccountProvider`, `PostgresHabitMemoryStore`, `S3StorageProvider`, `GeminiAIProvider`). Injected via the NestJS dependency injection container.

### SOLID Principles

- **Single Responsibility Principle (SRP):** Each class and service manages a single concern (e.g., `EntryService` manages entry rules, `PostgresEntryRepository` manages SQL persistence, `S3StorageProvider` manages object storage, and `GeminiAIProvider` manages LLM interactions).
- **Open/Closed Principle (OCP):** New storage providers, vector engines, or AI backends can be plugged in by implementing their respective interfaces without modifying domain services.
- **Liskov Substitution Principle (LSP):** Concrete repository implementations are interchangeable with fake or mock implementations during testing.
- **Interface Segregation Principle (ISP):** Abstractions stay narrow and focused (`EntryRepository`, `PendingAttachmentRepository`, `StorageProvider`, `VectorSearchProvider`, `HabitMemoryStore`, `AccountRepository`, `AuthProvider`, `AIProvider`).
- **Dependency Inversion Principle (DIP):** High-level domain services depend upon abstract interfaces rather than concrete infrastructure classes.

### DRY Principle & Single Source of Truth

- Business rules, validation constraints, and Drizzle database schemas live in single authoritative locations (`packages/common/src/infrastructure/database/schema.ts`).
- Data structures are normalized across 12 PostgreSQL tables (`users`, `sessions`, `accounts`, `verifications`, `entries`, `entry_embeddings`, `entry_photos`, `entry_voices`, `entry_locations`, `pending_attachments`, `chat_messages`, `habit_memories`) with `ON DELETE CASCADE` user isolation.

### Repository Pattern

The repository pattern is enforced across all data access operations:
- **Domain Model / Entity:** Data blueprints (`Entry`, `Attachment`, `HabitMemory`, `PendingAttachment`, `ChatSession`).
- **Repository Interface:** Contracts defining storage operations (`EntryRepository`, `HabitMemoryStore`, `PendingAttachmentRepository`, `AccountRepository`).
- **Concrete Repository:** Drizzle ORM / PostgreSQL repositories implementing transactions, relational loading, and data mapping.
- **Service Layer:** Consumes data solely via repository interfaces, enabling isolated unit testing with mocks.

---

## Core Features

- **Journaling & Autosave:** Zero-friction editor opening straight into today's entry, debounced browser `localStorage` draft caching expiring at calendar midnight, multiple entries per day, and AI-generated 20-30 word gists (`shouldSummarize`).
- **Attachments & Storage Lifecycle:** Photo, voice, and location attachments; direct browser-to-S3 presigned `PUT` uploads (`S3_PUBLIC_ENDPOINT`), 7-day presigned `GET` read URLs, `pending_attachments` tracking, and a 02:00 AM `AttachmentCleanupCronService` purging orphan uploads via `S3_ENDPOINT`.
- **Semantic Vector Search:** `gemini-embedding-2` (768 dimensions) stored in PostgreSQL `pgvector` (`entry_embeddings`) with an HNSW cosine index (`GET /search?q=...`).
- **AI Companion Chat:** Reflective SSE streaming chat (`ChatController`), consent-based draft saving (`POST /chat/draft/confirm`), and 7-day recent entry context.
- **Habit Memory:** Daily 02:00 AM `HabitMemoryCronService` deriving topics, tone, frequency, and writing habits across PostgreSQL `users`.
- **Account & Settings:** Application-owned Google OAuth authentication via Better Auth (`better-auth` + PostgreSQL sessions/accounts), theme toggle, and explicit-confirmation account deletion.

---

## Tech Stack

### Backend & Packages
- **Framework:** NestJS 10 (Express platform)
- **Language:** TypeScript 5.4
- **Authentication:** Better Auth (`better-auth`, Google OAuth + `bearer()` plugin)
- **Database & Vector Search:** PostgreSQL 17 + `pgvector` via Drizzle ORM (`drizzle-orm/postgres-js`)
- **Object Storage:** S3-compatible storage via `@aws-sdk/client-s3` & `@aws-sdk/s3-request-presigner` (Silo / MinIO-compatible in local dev; any S3-compatible store in production)
- **AI & Embeddings:** `@google/genai` (`gemini-3.6-flash`, `gemini-embedding-2`)
- **Scheduling:** `@nestjs/schedule` + `@Public()` HTTP cron endpoints (`/cron/*`)
- **Validation:** `class-validator`, `class-transformer`

### Frontend
- **Framework:** Next.js 16 (App Router, `output: "standalone"`)
- **Library:** React 19
- **Language:** TypeScript 5
- **Styling:** Tailwind CSS v4
- **State & Data Fetching:** SWR, React hooks
- **Authentication:** `better-auth/react` (`authClient`)

---

## Project Structure

```text
.
├── .dockerignore                 # Excludes secrets, node_modules, build caches from Docker context
├── .env.example                  # Root environment variable template
├── docker-compose.yml            # Core stack: postgres (pgvector), migrate, backend, frontend
├── docker-compose.override.yml   # Local-dev-only S3 store (pgsty/silo + pgsty/mc bucket init)
├── drizzle/                      # Drizzle SQL migrations and schema snapshots
├── drizzle.config.ts             # Drizzle Kit configuration
├── apps/
│   ├── backend/                  # NestJS HTTP entrypoint, bootstrap, AppModule, Dockerfile
│   └── frontend/                 # Next.js 16 App Router UI, /api/* rewrites, Dockerfile
├── packages/
│   ├── common/                   # @journ/common: Drizzle DB, migrator, Better Auth, S3, Gemini AI
│   ├── account/                  # @journ/account: account deletion & settings
│   ├── entries/                  # @journ/entries: entries, attachments, pgvector search, cleanup cron
│   ├── habit-memory/             # @journ/habit-memory: habit memory derivation & cron
│   ├── chat/                     # @journ/chat: AI companion chat & draft confirmation
│   └── cron/                     # @journ/cron: @Public() webhook triggers protected by CRON_SECRET
├── scripts/
│   ├── force-habit-generation.ts # CLI script to derive habit memory on demand
│   └── reindex-entries.ts        # CLI script to backfill pgvector embeddings
└── package.json                  # npm workspaces root & scripts
```

---

## Environment Configuration

### Root Environment Variables

Copy `.env.example` to `.env` in the repository root:

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `NODE_ENV` | `development`, `test`, or `production` (outside `development`/`test`, DB, auth, and S3 fail closed on boot) |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | PostgreSQL container credentials and host port (`5432`) |
| `DATABASE_URL` | PostgreSQL connection string for host tools (`localhost:5432`; Compose overrides host to `postgres` internally) |
| `PORT`, `BACKEND_PORT` | Frontend port (`3000`) and NestJS API port (`8000`) |
| `BACKEND_API_URL` | Next.js `/api/auth/*` and `/api/*` rewrite target (evaluated at `next build` time; Compose sets `http://backend:8000`) |
| `NEXT_PUBLIC_APP_URL` | Browser-facing frontend origin (`http://localhost:3000`) |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS` | Better Auth session secret, canonical browser origin, and comma-separated trusted origins |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client credentials |
| `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MINIO_API_PORT`, `MINIO_CONSOLE_PORT` | Local-dev-only Silo/MinIO credentials and ports (`9000` API, `9001` console) |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | S3-compatible storage config (`docker-compose.override.yml` sets `S3_ENDPOINT=http://minio:9000` internally and `S3_PUBLIC_ENDPOINT=http://localhost:9000` for browser presigned URLs) |
| `GEMINI_API_KEY` | Google Gemini API key (`GCP_PROJECT_ID` + `GENAI_LOCATION` optional for Vertex AI) |
| `CRON_SECRET` | Shared secret (`x-cron-secret` header) protecting `/cron/*` endpoints |

### Frontend Environment Variables

When running the frontend standalone outside root `.env`, copy `apps/frontend/.env.local.example` to `apps/frontend/.env.local`:

```bash
cp apps/frontend/.env.local.example apps/frontend/.env.local
```

---

## Getting Started

### Option A: Full-Stack Docker Compose (Recommended)

Prerequisites: Docker Engine + Docker Compose v2 (`docker compose`).

1. Create `.env` from `.env.example` and fill in `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GEMINI_API_KEY`.
2. Build and start the full local stack (`postgres` with `pgvector`, one-shot `migrate`, local-dev `minio` via `pgsty/silo`, one-shot `minio-init`, `backend`, and `frontend`):
   ```bash
   docker compose up -d --build
   # or: npm run docker:up
   ```
3. Verify services:
   - Web Application: `http://localhost:3000`
   - Backend Health (direct & proxied): `http://localhost:8000/health` and `http://localhost:3000/api/health`
   - Local S3 API & Web Console: `http://localhost:9000` and `http://localhost:9001`
   - PostgreSQL (`pgvector`): `localhost:5432`
4. Stop the stack (preserving volumes) or reset volumes:
   ```bash
   docker compose down        # or: npm run docker:down
   docker compose down -v     # removes pgdata and miniodata volumes
   ```

### Option B: Host Development

Prerequisites: Node.js v20+, npm v10+, and running PostgreSQL (`pgvector`) + S3-compatible store.

1. Install workspace dependencies:
   ```bash
   npm install
   ```
2. Apply Drizzle migrations to `DATABASE_URL`:
   ```bash
   npm run db:migrate
   ```
3. Start backend (`8000`) and frontend (`3000`) concurrently:
   ```bash
   npm run dev
   ```
   Or build and run compiled output:
   ```bash
   npm run build:all
   npm run start:all
   ```

### Non-MinIO / External S3 Usage

`apps/backend/Dockerfile`, `apps/frontend/Dockerfile`, and `docker-compose.yml` contain no MinIO/Silo defaults. To run without the local `docker-compose.override.yml` object store (pointing `.env` `S3_*` variables at AWS S3, Cloudflare R2, Backblaze B2, or another S3-compatible provider):

```bash
docker compose -f docker-compose.yml up -d --build
```

---

## Administrative Scripts

Run directly from the repository root (against `DATABASE_URL` in `.env`):

```bash
# Apply Drizzle SQL migrations (idempotent)
npm run db:migrate

# Backfill pgvector embeddings for existing PostgreSQL entries
npm run reindex

# Derive habit memory immediately for a selected PostgreSQL user
npm run habit:generate
```

---

## Testing

Run the full monorepo test and typecheck suites across all 8 workspaces (`@journ/common`, `@journ/account`, `@journ/entries`, `@journ/habit-memory`, `@journ/chat`, `@journ/cron`, `@journ/backend`, and `@journ/frontend`):

```bash
npx tsc --noEmit
npm run test:all
```

Workspace-specific commands:
```bash
npm run test            # All backend & package suites
npm run test:frontend   # Frontend Jest + React Testing Library suite
npm run build:all       # Build all packages, backend, and Next.js frontend
```
