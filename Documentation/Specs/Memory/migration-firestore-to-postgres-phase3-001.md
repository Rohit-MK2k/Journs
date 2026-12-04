# Spec Memory: migration-firestore-to-postgres-phase3-001

## 1. Summary of steps taken
- Extended `packages/common/src/infrastructure/database/schema.ts` with Better Auth tables (`sessions`, `accounts`, `verifications`) referencing `users.id` with `ON DELETE CASCADE`, added Drizzle relations (`sessionsRelations`, `accountsRelations`, and `usersRelations`), and generated `drizzle/0002_lame_paper_doll.sql` via `npx drizzle-kit generate`.
- Aligned `packages/common/package.json` `drizzle-orm` (`^0.45.4`) and `postgres` (`^4.1.1`) versions with root `package.json` so workspace packages share a single hoisted `drizzle-orm` type tree.
- Implemented `createBetterAuthInstance`, `createDevBetterAuthProxy`, and `betterAuthProvider` (`BETTER_AUTH`) in `packages/common/src/infrastructure/auth/better-auth.provider.ts` (Google OAuth only, `emailAndPassword: { enabled: false }`, `bearer()` plugin, fail-closed policy outside `development`/`test`, lazy `require()` for Jest CommonJS compatibility) and `BetterAuthGuard` in `packages/common/src/guards/better-auth.guard.ts`.
- Implemented `S3StorageProvider` in `packages/common/src/infrastructure/providers/s3-storage.provider.ts` (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) supporting `S3_ENDPOINT`, optional `S3_PUBLIC_ENDPOINT` for browser presigned URLs, fail-closed config validation, and idempotent `deleteFile` (`NoSuchKey`/404). Wired `BETTER_AUTH` and `'StorageProvider'` in `packages/common/src/common.module.ts`.
- Updated `apps/backend/src/bootstrap.ts` (`bodyParser: false`, mounting `/api/auth/*` before `express.json()` and `express.urlencoded()`), `apps/backend/src/app.module.ts` (`APP_GUARD` -> `BetterAuthGuard`), and `apps/backend/src/main.ts` (removed `initializeFirebaseAdmin()`).
- Implemented `BetterAuthAccountProvider` in `packages/account/src/infrastructure/providers/better-auth-account.provider.ts` and bound `'AuthProvider'` in `packages/account/src/account.module.ts`.
- Added optional `filePath?: string` to `PhotoAttachment` and `VoiceAttachment` in `packages/entries/src/domain/attachment.ts`, hydrated `filePath` in `packages/entries/src/infrastructure/repositories/postgres-entry.repository.ts`, and removed the `storage.googleapis.com` fallback in `packages/entries/src/presentation/controllers/entries.controller.ts`.
- Migrated `packages/habit-memory/src/infrastructure/jobs/habit-memory.cron.ts` (injecting `DATABASE_CONNECTION`, importing `CommonModule` in `packages/habit-memory/src/habit-memory.module.ts`) and `scripts/force-habit-generation.ts` to query PostgreSQL `users` instead of Firebase Auth.
- Migrated `@journ/frontend` auth: added `/api/auth/:path*` rewrite in `apps/frontend/next.config.ts`, replaced `apps/frontend/src/lib/firebase.ts` with `apps/frontend/src/lib/auth-client.ts`, updated `apps/frontend/src/components/AuthGuard.tsx`, `apps/frontend/src/lib/apiClient.ts`, `apps/frontend/src/app/login/page.tsx`, `apps/frontend/src/app/page.tsx`, and `apps/frontend/src/app/settings/page.tsx`, and updated frontend Jest setup/tests (`apps/frontend/jest.config.ts`, `apps/frontend/jest.setup.ts`, `AuthGuard.test.tsx`, `login/page.test.tsx`, `apiClient.test.ts`).
- Removed all legacy Firebase source/test files (`firebase-auth.guard.ts`, `firebase-storage.provider.ts`, `firebase.config.ts`, `firebase-auth.provider.ts`, `apps/frontend/src/lib/firebase.ts`, and their 4 obsolete spec files), uninstalled `firebase-admin` and `firebase`, cleaned `firebase-admin/auth` mocks across package `test/setup.ts` and `jest.config.js` files, and updated `.env.example` and `apps/frontend/.env.local.example`.

## 2. Decisions & rationale
- **Unmodified `users` table DDL:** Kept `users` (`packages/common/src/infrastructure/database/schema.ts`) untouched rather than altering `email_verified` to `NOT NULL`, avoiding unnecessary DDL changes to the existing `users` table while adding `sessions`, `accounts`, and `verifications`.
- **Lazy `require()` for `better-auth` inside `defaultBetterAuthLoader()`:** `better-auth` v1.7.29 ships pure ESM (`.mjs`), which fails under Jest's CommonJS `ts-jest` runner if imported at top level. Deferring `require('better-auth')` until runtime configuration is present allows all Jest workspace tests to compile and run cleanly without `--experimental-vm-modules`.
- **Preserving `/api/auth/:path*` in `apps/frontend/next.config.ts`:** Next.js's existing `/api/:path*` rewrite strips the `/api` prefix. Adding `/api/auth/:path*` -> `${backendUrl}/api/auth/:path*` first preserves Better Auth's `/api/auth` basePath and Google OAuth callback URLs on the frontend origin.
- **Hydrating `filePath` in `PostgresEntryRepository`:** `PostgresEntryRepository.loadAttachmentsForEntries` previously omitted `filePath` on reconstituted attachments, which forced `EntriesController.getEntry` to fall back to parsing `storage.googleapis.com` URLs. Returning `filePath` from `entry_photos`/`entry_voices` lets `EntriesController.getEntry` re-sign S3 read URLs cleanly after presigned URL expiry.
- **Aligning `packages/common/package.json` `drizzle-orm` version:** Nested `drizzle-orm@0.39.3` in `packages/common/node_modules/` clashed with hoisted `drizzle-orm@0.45.4` in `@journ/account`, causing `SQL<unknown>` type incompatibility until aligned and deduped.

## 3. Deviations from the spec
- Left `users.emailVerified` nullable with `.default(false)` rather than adding `.notNull()` (keeping existing `users` table DDL unchanged).
- Extended `PhotoAttachment` / `VoiceAttachment` (`packages/entries/src/domain/attachment.ts`) and `PostgresEntryRepository` (`packages/entries/src/infrastructure/repositories/postgres-entry.repository.ts`) to expose optional `filePath` so `EntriesController.getEntry` can sign S3 read URLs without `storage.googleapis.com` heuristics (`REQ-8`).

## 4. Verification evidence
- **DDL Migration Generation:**
  - Command: `npm run build -w @journ/common; npx drizzle-kit generate`
  - Result: Exited 0; detected 12 tables and generated `drizzle/0002_lame_paper_doll.sql` creating `accounts`, `sessions`, and `verifications` with `ON DELETE cascade` foreign keys to `users(id)` and indexes.
- **Legacy Firebase Reference Scan:**
  - Command: `Get-ChildItem -Path packages,apps,scripts -Recurse -File -Include *.ts,*.tsx,*.js,*.json | Where-Object { $_.FullName -notmatch '\\(dist|node_modules|\.next)\\' -and $_.Name -ne 'package-lock.json' } | Select-String -Pattern "firebase|Firebase|storage\.googleapis\.com"` and `Select-String -Path package.json,.env.example,apps/frontend/.env.local.example -Pattern "firebase|Firebase"`
  - Result: Exited 0 with zero matches.
- **Monorepo Build, Next.js Build, and Scripts Typecheck:**
  - Commands: `npm run build:all` and `npx tsc --noEmit`
  - Result: Both exited 0 across `@journ/common`, `@journ/account`, `@journ/entries`, `@journ/habit-memory`, `@journ/chat`, `@journ/cron`, `@journ/backend`, `@journ/frontend` (`next build`), and `scripts/`.
- **Monorepo Test Suite (mocked Drizzle/Better Auth/S3 clients, no live Docker PostgreSQL or MinIO):**
  - Command: `npm run test:all`
  - Result: Exited 0; all 47 test suites and 255 tests passed:
    - `@journ/common`: 9 suites, 44 tests passed
    - `@journ/account`: 5 suites, 7 tests passed
    - `@journ/entries`: 11 suites, 97 tests passed
    - `@journ/habit-memory`: 5 suites, 21 tests passed
    - `@journ/chat`: 5 suites, 31 tests passed
    - `@journ/cron`: 2 suites, 6 tests passed
    - `@journ/backend`: 3 suites, 9 tests passed
    - `@journ/frontend`: 7 suites, 40 tests passed

## 5. Failures & dead ends
- **Nested `drizzle-orm` version mismatch:** `@journ/account` failed TypeScript compilation (`TS2345` / `TS2769` on `SQL<unknown>`) because `packages/common/package.json` pinned `drizzle-orm@^0.39.3` while root had `^0.45.4`. Fixed by aligning `packages/common/package.json` to `^0.45.4` / `postgres@^4.1.1` and running `npm install` (removing 2 duplicate nested packages).
- **Frontend Jest `@/` alias & user initials default:** `apps/frontend/jest.setup.ts` initially failed resolving `@/lib/auth-client` until `moduleNameMapper` (`^@/(.*)$`) was added in `apps/frontend/jest.config.ts` and `jest.setup.ts` referenced `./src/lib/auth-client`. Additionally, `page.test.tsx` (`T13.1`) expected avatar initials `'U'` when `name`/`email` are absent, so `mockSessionUser` in `jest.setup.ts` was set with `name: null, email: null`.

## 6. Known issues & follow-ups
- **Live Docker PostgreSQL + MinIO E2E verification:** Better Auth Google OAuth redirects, PostgreSQL session persistence (`drizzle/0002_lame_paper_doll.sql`), and real S3 presigned `PUT`/`GET`/CORS/delete behavior against MinIO (`S3_ENDPOINT` vs `S3_PUBLIC_ENDPOINT`) remain to be verified end-to-end once the Docker setup task provisions PostgreSQL (`pgvector`) and MinIO containers.
- **Chat Persistence & Chat RAG:** `chat_messages` PostgreSQL persistence and integrating `VectorSearchProvider` into `ChatService` remain deferred to their own future spec iterations.
