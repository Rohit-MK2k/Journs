# Spec Memory: migration-firestore-to-postgres-phase2-001

## 1. Summary of steps taken
- Extended `packages/common/src/infrastructure/database/schema.ts` with the normalized `entry_embeddings` table (`entry_id` PK/FK -> `entries.id` `ON DELETE CASCADE`, `user_id` FK -> `users.id` `ON DELETE CASCADE`, `model`, `embedding` `vector(768)` not null, `updated_at`), HNSW cosine similarity index (`vector_cosine_ops`), `(user_id, model)` lookup index, and Drizzle relations on `users` and `entries`.
- Built `@journ/common`, ran `npx drizzle-kit generate` producing `drizzle/0001_jazzy_domino.sql`, and prepended `CREATE EXTENSION IF NOT EXISTS vector;` before table creation.
- Implemented `PgVectorSearchProvider` in `packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts` with canonical model registry (`CANONICAL_EMBEDDING_MODEL = 'gemini-embedding-2:768'`), upsert-based `indexEntry`, SQL `cosineDistance` `semanticSearch` (`LIMIT 10` scoped by `userId` and canonical `model`), and user-scoped `removeEntry` / `removeAll`.
- Added comprehensive unit tests in `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts`.
- Updated `packages/entries/src/infrastructure/providers/index.ts` and `packages/entries/src/entries.module.ts` to bind `'VectorSearchProvider'` to `PgVectorSearchProvider`, and updated `packages/entries/test/entries.module.spec.ts`.
- Migrated `scripts/reindex-entries.ts` to query PostgreSQL `entries` via `databaseProvider` and index through `PgVectorSearchProvider`, and migrated `scripts/force-habit-generation.ts` to use `PostgresEntryRepository`, `PostgresHabitMemoryStore`, and PostgreSQL `users` alongside Firebase Auth `listUsers`.
- Removed legacy Firestore repositories/stores (`firestore-entry.repository.ts`, `firestore-pending-attachment.repository.ts`, `firestore-habit-memory.store.ts`, `firestore-account.repository.ts`), legacy vector providers (`firestore-cosine-vector-search.provider.ts`, `vertex-vector-search.provider.ts`), and their 6 obsolete test specs.
- Removed `@google-cloud/aiplatform` from `package.json` / `package-lock.json`, removed `VERTEX_INDEX_CLIENT` and `VERTEX_MATCH_CLIENT` from `packages/common/src/common.module.ts`, removed `getFirestore().settings(...)` from `packages/common/src/infrastructure/firebase/firebase.config.ts`, removed `VERTEX_*` placeholders from `.env.example`, and cleaned obsolete `VERTEX_*` overrides and `firebase-admin/firestore` mocks across all workspace test setups and module specs (`common`, `entries`, `habit-memory`, `account`, `chat`, `cron`, `backend`).
- Verified zero remaining Firestore DB / Vertex vector references and passed full build (`npm run build`), script typecheck (`npx tsc --noEmit`), and test suite (`npm test`).

## 2. Decisions & rationale
- **Normalized `entry_embeddings` table over inline `entries.embedding` column:** Keeps timeline queries on `entries` lightweight without carrying ~3 KB vectors per row, supports `NOT NULL` vector enforcement (unindexed drafts never enter the HNSW index), and preserves Journ's normalized 3NF table layout.
- **Canonical model key (`'gemini-embedding-2:768'`) with adapter translation:** Decouples stored `entry_embeddings.model` values from provider-specific API aliases (e.g., `'gemini-embedding-2'` vs `'google/gemini-embedding-2'`) so switching AI SDK providers for the same model requires zero re-indexing or migrations.
- **`CREATE EXTENSION IF NOT EXISTS vector;` prepended to migration DDL:** Ensures fresh PostgreSQL deployments enable `pgvector` automatically before `CREATE TABLE "entry_embeddings"` runs.
- **Preserved `firebase-admin/auth` in `scripts/force-habit-generation.ts`:** Kept `getAuth().listUsers` alongside querying PostgreSQL `users` until Phase 3 replaces Firebase Authentication with Better Auth.

## 3. Deviations from the spec
- During planning (`REQ-7`), updated `scripts/force-habit-generation.ts` in addition to `scripts/reindex-entries.ts` because `force-habit-generation.ts` imported `FirestoreEntryRepository` and `FirestoreHabitMemoryStore`, which were slated for deletion under `REQ-8`.

## 4. Verification evidence
- **DDL Migration Generation:**
  - Command: `npx drizzle-kit generate`
  - Result: Exited 0; detected 9 tables and emitted `drizzle/0001_jazzy_domino.sql` (prepended `CREATE EXTENSION IF NOT EXISTS vector;`), creating `entry_embeddings`, FK cascades, `entry_embeddings_hnsw_idx` (`USING hnsw`), and `entry_embeddings_user_model_idx`.
- **Legacy Reference Scan:**
  - Command: `Get-ChildItem -Path packages,apps,scripts -Recurse -File -Include *.ts,*.js | ... | Select-String -Pattern "aiplatform|VERTEX_|firebase-admin/firestore|FirestoreEntryRepository|FirestorePendingAttachmentRepository|FirestoreHabitMemoryStore|FirestoreAccountRepository|FirestoreCosineVectorSearchProvider|VertexAIVectorSearchProvider"`
  - Result: Exited 0 with zero matches.
- **Monorepo Compilation & Scripts Typecheck:**
  - Commands: `npm run build` and `npx tsc --noEmit`
  - Result: Both exited 0 across `@journ/common`, `@journ/account`, `@journ/entries`, `@journ/habit-memory`, `@journ/chat`, `@journ/cron`, `@journ/backend`, and `scripts/`.
- **Monorepo Test Suite (mocked Drizzle DB / no live PostgreSQL server):**
  - Command: `npm test`
  - Result: Exited 0; all 40 test suites and 212 tests passed:
    - `@journ/common`: 9 suites, 40 tests passed
    - `@journ/account`: 5 suites, 7 tests passed
    - `@journ/entries`: 11 suites, 96 tests passed
    - `@journ/habit-memory`: 5 suites, 20 tests passed
    - `@journ/chat`: 5 suites, 31 tests passed
    - `@journ/cron`: 2 suites, 6 tests passed
    - `@journ/backend`: 3 suites, 12 tests passed

## 5. Failures & dead ends
None.

## 6. Known issues & follow-ups
- **Live PostgreSQL + `pgvector` verification:** Because no live `DATABASE_URL` with `pgvector` was provisioned during Phase 2, `drizzle/0001_jazzy_domino.sql` and `PgVectorSearchProvider` HNSW queries have been verified via Drizzle schema compilation, DDL inspection, and mocked Drizzle unit/module tests only; end-to-end tests against a live `pgvector`-enabled PostgreSQL 15+ instance remain to be executed once provisioned.
- **Chat Persistence & Chat RAG:** `chat_messages` PostgreSQL persistence and integrating `VectorSearchProvider` into `ChatService` (replacing the 7-day `listRecent` window) remain deferred to their own future spec iterations.
- **Phase 3 (Authentication & Storage):** `FirebaseAuthGuard`, `FirebaseAuthProvider`, `FirebaseStorageProvider`, and Firebase Auth usage in `scripts/force-habit-generation.ts` remain intentionally intact for Phase 3.
