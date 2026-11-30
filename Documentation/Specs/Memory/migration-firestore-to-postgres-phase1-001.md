# Spec Memory: migration-firestore-to-postgres-phase1-001

## 1. Summary of steps taken
- Added Drizzle ORM (`drizzle-orm`), `postgres` driver, and `drizzle-kit` dev dependency across `package.json`, `package-lock.json`, and `packages/common/package.json`, and updated `.env.example` with `DATABASE_URL` / `NODE_ENV` guidance.
- Defined the 8-table PostgreSQL relational schema (`users`, `entries`, `entry_photos`, `entry_voices`, `entry_locations`, `pending_attachments`, `chat_messages`, `habit_memories`) and Drizzle `relations` in `packages/common/src/infrastructure/database/schema.ts`, with `ON DELETE CASCADE` foreign keys (and `ON DELETE SET NULL` on `chat_messages.drafted_entry_id`).
- Implemented `databaseProvider` (`DATABASE_CONNECTION`) and `createDevDatabaseProxy` in `packages/common/src/infrastructure/database/database.provider.ts`, exported via `packages/common/src/infrastructure/database/index.ts`, `packages/common/src/common.module.ts`, and `packages/common/src/index.ts`.
- Added root `drizzle.config.ts` and verified DDL generation producing `drizzle/0000_whole_wind_dancer.sql`.
- Implemented PostgreSQL concrete repositories against existing domain contracts:
  - `packages/entries/src/infrastructure/repositories/postgres-entry.repository.ts` (`PostgresEntryRepository`) with transactional multi-table writes (`save`, `update`) and batched attachment loading (`loadAttachmentsForEntries`).
  - `packages/entries/src/infrastructure/repositories/postgres-pending-attachment.repository.ts` (`PostgresPendingAttachmentRepository`).
  - `packages/habit-memory/src/infrastructure/repositories/postgres-habit-memory.store.ts` (`PostgresHabitMemoryStore`) using `onConflictDoUpdate` upsert semantics.
  - `packages/account/src/infrastructure/repositories/postgres-account.repository.ts` (`PostgresAccountRepository`) relying on PostgreSQL cascade deletion from `users`.
- Updated repository barrel exports (`packages/entries/src/infrastructure/repositories/index.ts`, `packages/habit-memory/src/infrastructure/repositories/index.ts`, `packages/account/src/infrastructure/repositories/index.ts`).
- Rewired NestJS DI modules (`packages/entries/src/entries.module.ts`, `packages/habit-memory/src/habit-memory.module.ts`, `packages/account/src/account.module.ts`) to provide the PostgreSQL adapters and updated module integration specs (`packages/entries/test/entries.module.spec.ts`, `packages/habit-memory/test/habit-memory.module.spec.ts`, `packages/account/test/account.module.spec.ts`).
- Added unit tests for `databaseProvider` and all four PostgreSQL repository adapters in `packages/common/test/infrastructure/database/database.provider.spec.ts`, `packages/entries/test/infrastructure/repositories/postgres-entry.repository.spec.ts`, `packages/entries/test/infrastructure/repositories/postgres-pending-attachment.repository.spec.ts`, `packages/habit-memory/test/infrastructure/repositories/postgres-habit-memory.store.spec.ts`, and `packages/account/test/infrastructure/repositories/postgres-account.repository.spec.ts`.
- Verified complete monorepo build (`npm run build`) and test suite (`npm test`).

## 2. Decisions & rationale
- **Environment-specific missing `DATABASE_URL` policy (fail-closed default):** Updated `databaseProvider` (after user review of `REQ-8`) to check `NODE_ENV === 'development' || NODE_ENV === 'test'` rather than `NODE_ENV === 'production'`. If `NODE_ENV` is unset or anything outside `development`/`test`, missing `DATABASE_URL` throws a fatal error on boot so misconfigured production deployments cannot silently fall back to `createDevDatabaseProxy()`. `test` is included alongside `development` because Jest sets `NODE_ENV='test'` during module integration tests.
- **Lazy driver loading for Jest CommonJS compatibility:** Used `import type { PostgresJsDatabase }` at module top level and lazy `require('postgres')` / `require('drizzle-orm/postgres-js')` inside `databaseProvider.useFactory` when `DATABASE_URL` is configured. This prevents `postgres` (a pure-ESM package) from crashing Jest's CommonJS `ts-jest` runner across downstream packages that import `@journ/common`.
- **NestJS lifecycle guard on dev proxy:** Excluded NestJS lifecycle hook property names (`onModuleInit`, `onModuleDestroy`, `beforeApplicationShutdown`, `onApplicationShutdown`) from `createDevDatabaseProxy()` so `TestingModule.close()` and graceful app shutdown do not invoke the proxy as a lifecycle subscriber.
- **Preservation of domain interfaces:** Mapped relational columns back to pure domain types without modifying `Entry`, `Attachment`, or `CreateEntryInput` (e.g., `filePath` is persisted in `entry_photos`/`entry_voices` for storage cleanup, while omitted from domain `PhotoAttachment`/`VoiceAttachment` objects).

## 3. Deviations from the spec
- `drizzle/0000_whole_wind_dancer.sql` and `drizzle/meta/` artifacts were generated in the repository via `npx drizzle-kit generate` to verify schema DDL generation.
- `packages/entries/src/entries.module.ts` and `packages/account/src/account.module.ts` explicitly added `CommonModule` to `imports` so `DATABASE_CONNECTION` is resolved cleanly when those modules are compiled in isolation.
- `database.provider.ts` uses lazy `require()` for runtime driver instantiation instead of top-level ES imports for Jest compatibility.

## 4. Verification evidence
- **DDL Migration Generation:**
  - Command: `npx drizzle-kit generate`
  - Result: Exited 0; detected all 8 tables and generated `drizzle/0000_whole_wind_dancer.sql` with primary keys, foreign keys, and `ON DELETE cascade` / `ON DELETE set null` constraints.
- **Monorepo Compilation:**
  - Command: `npm run build`
  - Result: Exited 0; compiled `@journ/common`, `@journ/account`, `@journ/entries`, `@journ/habit-memory`, `@journ/chat`, `@journ/cron`, and `@journ/backend`.
- **Monorepo Test Suite (mocked Drizzle client / no live PostgreSQL instance):**
  - Command: `npm test`
  - Result: Exited 0; all 45 test suites and 223 tests passed:
    - `@journ/common`: 9 suites, 40 tests passed
    - `@journ/account`: 6 suites, 8 tests passed
    - `@journ/entries`: 14 suites, 103 tests passed
    - `@journ/habit-memory`: 6 suites, 23 tests passed
    - `@journ/chat`: 5 suites, 31 tests passed
    - `@journ/cron`: 2 suites, 6 tests passed
    - `@journ/backend`: 3 suites, 12 tests passed

## 5. Failures & dead ends
- **ESM `postgres` import in Jest:** Top-level `import postgres from 'postgres'` caused `SyntaxError: Cannot use import statement outside a module` across `@journ/common` and `@journ/cron` Jest suites because `postgres` ships pure ESM only. Adding `postgres` to `--transformIgnorePatterns` did not work with `ts-jest` defaults. Fixed by switching to `import type` plus lazy `require()` inside `databaseProvider.useFactory` and mocking `postgres` / `drizzle-orm/postgres-js` in `packages/common/test/infrastructure/database/database.provider.spec.ts`.
- **Stale `@journ/common` build & strict type mismatches:** `@journ/entries` tests initially failed TypeScript compilation because `node_modules/@journ/common` resolved against stale `packages/common/dist` declarations and because `CreateEntryInput` omits `summary` while `PhotoAttachment`/`VoiceAttachment` exclude `filePath`. Fixed by rebuilding `@journ/common` and aligning `PostgresEntryRepository` and its spec to the exact domain types.
- **NestJS shutdown hook trap on dev proxy:** `apps/backend/test/app.module.spec.ts` failed during `moduleRef.close()` with `Cannot execute database operation "onModuleDestroy"` because the unconstrained Proxy returned a throwing function for `onModuleDestroy`. Fixed by returning `undefined` for NestJS lifecycle hook names in `createDevDatabaseProxy`.

## 6. Known issues & follow-ups
- **Phase 2 (`migration-firestore-to-postgres-phase2`):** Vector search and semantic indexing remain bound to `FirestoreCosineVectorSearchProvider` (`VectorSearchProvider` in `packages/entries/src/entries.module.ts`) and must be migrated in Phase 2 (e.g., to `pgvector` embeddings in PostgreSQL or an alternative vector store), updating `entries.vector_indexed` workflows accordingly. Additionally, chat persistence (`chat_messages` table defined in Phase 1 schema) should be wired if `ChatService` requires database-backed history in Phase 2.
- **Phase 3 (Authentication):** Replacing `FirebaseAuthGuard` and `FirebaseAuthProvider` with Better Auth (consuming the Phase 1 `users` table) remains deferred to Phase 3.
- **Live PostgreSQL verification:** Because no `DATABASE_URL` was available during Phase 1, repository queries and `drizzle/0000_whole_wind_dancer.sql` have been verified via `drizzle-kit generate`, TypeScript compilation, and mocked unit/module tests only; end-to-end integration tests against a live PostgreSQL 15+ instance should run once `DATABASE_URL` is provisioned.
- **Legacy Firestore repositories:** `firestore-entry.repository.ts`, `firestore-pending-attachment.repository.ts`, `firestore-habit-memory.store.ts`, and `firestore-account.repository.ts` remain in the codebase unbound from NestJS DI until final GCP/Firestore teardown.
