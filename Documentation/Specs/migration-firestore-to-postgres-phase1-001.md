# Migration: Firestore to PostgreSQL — Phase 1 (Schema & Repositories)
- Status: Implemented
- Created: 2026-11-21

## 1. Spec (what and why)

### Goal & Context
The application currently persists user data in Google Cloud Firestore using user-isolated subcollections (`users/{uid}/...`). To transition away from proprietary Google Cloud dependencies and lay the foundation for application-owned authentication via Better Auth, the primary data persistence layer must be migrated to a relational PostgreSQL database.

This specification covers Phase 1 of the database migration: defining the relational schema using Drizzle ORM, implementing concrete PostgreSQL repository adapters that satisfy the existing domain repository interfaces, and updating the NestJS module wiring so that core services (`EntryService`, `AccountService`, `HabitMemoryService`) execute against PostgreSQL with zero changes to business logic.

Vector search (`pgvector` or alternate vector store) is explicitly decoupled and deferred to a subsequent phase.

### Scope
- **In Scope:**
  - Defining the complete relational schema in Drizzle ORM: `users`, `entries`, `entry_photos`, `entry_voices`, `entry_locations`, `pending_attachments`, `chat_messages`, and `habit_memories`.
  - Establishing foreign key relationships with `ON DELETE CASCADE` referencing `users(id)` and `entries(id)`.
  - Implementing concrete PostgreSQL repository classes implementing existing domain interfaces:
    - `PostgresEntryRepository` satisfying `EntryRepository` (coordinating `entries` and the 3 separate attachment tables).
    - `PostgresPendingAttachmentRepository` satisfying `PendingAttachmentRepository`.
    - `PostgresHabitMemoryStore` satisfying `HabitMemoryStore`.
    - `PostgresAccountRepository` satisfying `AccountRepository`.
  - Transactional integrity for multi-table inserts during entry creation.
  - NestJS dependency injection wiring in `@journ/entries`, `@journ/habit-memory`, and `@journ/account` to provide the PostgreSQL implementations.
  - Configuration of a shared database connection provider (reading `DATABASE_URL`).
  - Unit and integration test suites verifying the new repository implementations against their contracts.
- **Explicitly Out of Scope:**
  - Vector database migration, embeddings generation, or `pgvector` indexing (deferred to later phase).
  - Replacing Firebase Authentication with Better Auth (deferred to Phase 3).
  - Migrating existing production data records from Firestore (new clean-slate schema initialization).
  - Modifications to domain business logic services (`EntryService`, `ChatService`, `HabitMemoryService`).

### Schema Diagram (ER Diagram)

```mermaid
erDiagram
    USERS ||--o{ ENTRIES : "writes"
    USERS ||--o| HABIT_MEMORIES : "has"
    USERS ||--o{ CHAT_MESSAGES : "owns"
    USERS ||--o{ PENDING_ATTACHMENTS : "stages"

    ENTRIES ||--o{ ENTRY_PHOTOS : "has"
    ENTRIES ||--o{ ENTRY_VOICES : "has"
    ENTRIES ||--o{ ENTRY_LOCATIONS : "has"
    ENTRIES |o--o| CHAT_MESSAGES : "drafted from"

    USERS {
        text id PK "User ID (matches Auth UID)"
        text email UK "Unique user email"
        text name "Display name"
        text image "Avatar URL"
        boolean email_verified "Verification status"
        timestamptz created_at "Creation timestamp"
        timestamptz updated_at "Update timestamp"
    }

    ENTRIES {
        text id PK "Entry UUID"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        timestamptz entry_date "Journal calendar date"
        text text "Main entry content"
        text summary "AI 1-line gist"
        boolean vector_indexed "Vector index sync flag"
        timestamptz last_autosave_at "Client sync timestamp"
        timestamptz created_at "Creation timestamp"
        timestamptz updated_at "Last edit timestamp"
    }

    ENTRY_PHOTOS {
        text id PK "Photo UUID"
        text entry_id FK "References ENTRIES(id) ON DELETE CASCADE"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        text file_path "Object storage path"
        text url "Read URL"
        int width "Pixel width"
        int height "Pixel height"
        timestamptz created_at "Upload timestamp"
    }

    ENTRY_VOICES {
        text id PK "Voice UUID"
        text entry_id FK "References ENTRIES(id) ON DELETE CASCADE"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        text file_path "Object storage path"
        text url "Read URL"
        int duration "Duration in seconds"
        text transcript "AI transcript"
        timestamptz created_at "Upload timestamp"
    }

    ENTRY_LOCATIONS {
        text id PK "Location UUID"
        text entry_id FK "References ENTRIES(id) ON DELETE CASCADE"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        float lat "Latitude (NOT NULL)"
        float lng "Longitude (NOT NULL)"
        text location_label "Place name"
        timestamptz created_at "Recorded timestamp"
    }

    PENDING_ATTACHMENTS {
        text id PK "Pending UUID"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        text file_path "Object storage path"
        text public_url "Preview URL"
        text content_type "MIME type"
        timestamptz created_at "Upload timestamp (for 2am purge)"
    }

    CHAT_MESSAGES {
        text id PK "Message UUID"
        text user_id FK "References USERS(id) ON DELETE CASCADE"
        text role "Sender: user or ai"
        text content "Message text content"
        text mode "Mode: text or voice"
        text drafted_entry_id FK "Nullable: references ENTRIES(id)"
        timestamptz created_at "Sent timestamp"
    }

    HABIT_MEMORIES {
        text user_id PK "References USERS(id) ON DELETE CASCADE"
        text_array topics "Recurring topics array"
        text frequency "Cadence: daily, weekly, none"
        text tone "Tone: reflective, neutral, anxious"
        jsonb writing_habits "JSON: structure, depth, timing"
        timestamptz updated_at "Last refresh timestamp"
    }
```

### Requirements
- **REQ-1 (Relational Schema Definition):** The PostgreSQL schema must define tables for `users`, `entries`, `entry_photos`, `entry_voices`, `entry_locations`, `pending_attachments`, `chat_messages`, and `habit_memories` using Drizzle ORM.
- **REQ-2 (Better Auth Alignment):** The `users` table columns must conform to standard identity requirements (`id`, `name`, `email`, `email_verified`, `image`, `created_at`, `updated_at`) to ensure forward compatibility with Better Auth.
- **REQ-3 (Attachment Normalization):** Media attachments (`entry_photos`, `entry_voices`) and spatial data (`entry_locations`) must be maintained as separate child tables referencing `entries(id)` with `ON DELETE CASCADE`. Object storage paths (`file_path`, `url`) must be stored for media; coordinates (`lat`, `lng`, `location_label`) must be stored for locations.
- **REQ-4 (Entry Persistence):** `PostgresEntryRepository` must implement `EntryRepository` (`save`, `update`, `findById`, `findByDate`, `listByUser`, `listRecent`, `delete`, `deleteAll`). Multi-table operations on `entries` and attachment tables must execute within an atomic transaction.
- **REQ-5 (Staged Attachments Persistence):** `PostgresPendingAttachmentRepository` must implement `PendingAttachmentRepository` (`create`, `delete`, `deleteMany`, `deleteByUrlsOrPaths`, `findOrphansBefore`, `findById`).
- **REQ-6 (Habit Memory Persistence):** `PostgresHabitMemoryStore` must implement `HabitMemoryStore` (`get`, `save`) using PostgreSQL upsert semantics (`ON CONFLICT (user_id) DO UPDATE`).
- **REQ-7 (Account Purge Persistence):** `PostgresAccountRepository` must implement `AccountRepository` (`deleteUserDocument`), relying on PostgreSQL foreign key cascading to purge child records across all tables.
- **REQ-8 (Shared Database Provider):** A centralized database connection module/provider must be established to initialize Drizzle with connection pooling via a `DATABASE_URL` environment variable. The provider must enforce environment-specific failure policies (fail-closed by default):
  - *Development & Testing (`NODE_ENV === 'development' || NODE_ENV === 'test'`):* Missing `DATABASE_URL` must log a warning on boot and return a proxy client that throws an explicit configuration error only when a database query is attempted.
  - *Production / Default (any other `NODE_ENV`, including unset):* Missing or empty `DATABASE_URL` must immediately throw a fatal error during module initialization, terminating the process and failing deployment with zero fallbacks.
  - *Testing:* Unit tests must supply mocked database clients directly via NestJS test module overrides, keeping runtime provider code clean.
- **REQ-9 (Dependency Inversion):** NestJS modules (`EntriesModule`, `HabitMemoryModule`, `AccountModule`) must swap provider bindings to the new PostgreSQL adapters without modifying service constructor signatures or domain contracts.
- **REQ-10 (Test & Verification Parity):** All new repository implementations must pass contract test suites, and all existing monorepo unit tests must pass without failure.

### Acceptance Criteria
- Executing migration generation commands produces SQL DDL reflecting the 8 relational tables with correct types, primary keys, and cascade constraints.
- Calling `PostgresEntryRepository.save` with an entry containing photos, voice notes, and locations commits rows across `entries`, `entry_photos`, `entry_voices`, and `entry_locations` atomically.
- Calling `PostgresEntryRepository.findById` reconstitutes the exact domain `Entry` entity with sorted `attachments`.
- Calling `PostgresEntryRepository.delete` or `deleteAll` automatically cascades deletion to all child attachment rows.
- Calling `PostgresAccountRepository.deleteUserDocument` automatically deletes all entries, attachments, pending attachments, chat logs, and habit memories for that user ID.
- All workspace package and application test suites pass with zero failures.

### Edge Cases & Failure Modes
- **Partial Insert Failure**: If saving a photo or voice attachment fails during entry creation, the parent entry insert must be rolled back via database transaction.
- **Database Connectivity & Missing URL**:
  - When `NODE_ENV` is neither `'development'` nor `'test'` (including unset `NODE_ENV`), missing or malformed `DATABASE_URL` aborts application bootstrap immediately with a non-zero exit code.
  - In local development (`NODE_ENV=development`) or test (`NODE_ENV=test`), an unconfigured database logs a warning on startup and throws a descriptive error only upon query execution.
- **Null / Empty Arrays**: Saving an entry with zero attachments must succeed without error or orphaned child rows.
- **Concurrent Autosaves**: Updates via `update(...)` must update `last_autosave_at` and `text` safely without corrupting attachment relations.

### Assumptions & Open Questions
- **Assumption:** A PostgreSQL 15+ database instance (local or hosted) will be reachable via `DATABASE_URL`.
- **Assumption:** Vector search indexing (`vector_indexed` flag) remains a boolean indicator in `entries`; vector embedding generation and storage will be handled separately in the next phase.
- **Open Questions:** None. Decisions regarding Drizzle ORM, separate attachment tables, and deferred vector search have been confirmed.

---

## 2. Plan (how)

### Files to Add or Change
- **Dependencies (`package.json` & `packages/common/package.json`):**
  - Add `drizzle-orm` (runtime ORM) and `postgres` (PostgreSQL client driver).
  - Add `drizzle-kit` as a development dependency.
- **Database Schema & Infrastructure (`packages/common`):**
  - `packages/common/src/infrastructure/database/schema.ts`: Define Drizzle table schemas (`users`, `entries`, `entryPhotos`, `entryVoices`, `entryLocations`, `pendingAttachments`, `chatMessages`, `habitMemories`).
  - `packages/common/src/infrastructure/database/database.provider.ts`: NestJS dynamic/factory provider creating the Drizzle client connected via `DATABASE_URL`, bound to token `'DATABASE_CONNECTION'`. Only allows a warning + query-throwing proxy when `NODE_ENV === 'development' || NODE_ENV === 'test'`; otherwise (including unset `NODE_ENV`) enforces hard fatal error and deployment abort if `DATABASE_URL` is missing.
  - `packages/common/src/infrastructure/database/index.ts`: Re-export schema definitions and database provider tokens.
  - `packages/common/src/common.module.ts`: Register and export the database provider.
- **Entries Repositories (`packages/entries`):**
  - `packages/entries/src/infrastructure/repositories/postgres-entry.repository.ts`: Implement `EntryRepository` against `entries`, `entry_photos`, `entry_voices`, and `entry_locations` within transactions.
  - `packages/entries/src/infrastructure/repositories/postgres-pending-attachment.repository.ts`: Implement `PendingAttachmentRepository` against `pending_attachments`.
  - `packages/entries/src/infrastructure/repositories/index.ts`: Export the new PostgreSQL repository adapters.
  - `packages/entries/src/entries.module.ts`: Bind `'EntryRepository'` to `PostgresEntryRepository` and `'PendingAttachmentRepository'` to `PostgresPendingAttachmentRepository`.
- **Habit Memory Store (`packages/habit-memory`):**
  - `packages/habit-memory/src/infrastructure/repositories/postgres-habit-memory.store.ts`: Implement `HabitMemoryStore` using PostgreSQL upsert against `habit_memories`.
  - `packages/habit-memory/src/infrastructure/repositories/index.ts`: Export `PostgresHabitMemoryStore`.
  - `packages/habit-memory/src/habit-memory.module.ts`: Bind `'HabitMemoryStore'` to `PostgresHabitMemoryStore`.
- **Account Repository (`packages/account`):**
  - `packages/account/src/infrastructure/repositories/postgres-account.repository.ts`: Implement `AccountRepository` with `deleteUserDocument` triggering engine-level cascade deletions.
  - `packages/account/src/infrastructure/repositories/index.ts`: Export `PostgresAccountRepository`.
  - `packages/account/src/account.module.ts`: Bind `'AccountRepository'` to `PostgresAccountRepository`.
- **Tooling Configuration:**
  - `drizzle.config.ts`: Configuration for Drizzle Kit CLI migrations.
- **Tests:**
  - `packages/common/test/infrastructure/database/database.provider.spec.ts`: Unit test for connection initialization and error handling.
  - `packages/entries/test/infrastructure/repositories/postgres-entry.repository.spec.ts`: Unit tests for `PostgresEntryRepository` operations and transactional mapping.
  - `packages/entries/test/infrastructure/repositories/postgres-pending-attachment.repository.spec.ts`: Unit tests for `PostgresPendingAttachmentRepository`.
  - `packages/habit-memory/test/infrastructure/repositories/postgres-habit-memory.store.spec.ts`: Unit tests for `PostgresHabitMemoryStore`.
  - `packages/account/test/infrastructure/repositories/postgres-account.repository.spec.ts`: Unit tests for `PostgresAccountRepository`.

### Data Models, Interfaces, and Contracts
- No modifications to domain entities (`Entry`, `Attachment`, `PendingAttachment`, `HabitMemory`).
- No modifications to domain repository interfaces (`EntryRepository`, `PendingAttachmentRepository`, `HabitMemoryStore`, `AccountRepository`).
- Concrete PostgreSQL repositories map database rows directly to the pure TypeScript domain interfaces.

### Dependencies
- `drizzle-orm` (runtime): Lightweight, type-safe SQL wrapper for PostgreSQL.
- `postgres` (runtime): High-performance native PostgreSQL connection driver for Node.js.
- `drizzle-kit` (dev): CLI generator for database migrations and SQL schema generation.

### Risks & Trade-offs
- **Risk:** Multi-table relational inconsistency on partial save.
  - **Mitigation:** Wrap multi-table inserts (`entries` + `entry_photos` + `entry_voices` + `entry_locations`) inside `db.transaction(...)`.
- **Risk:** Missing `DATABASE_URL` causing unhandled crashes in dev or silent boot failures in production when `NODE_ENV` is omitted.
  - **Mitigation:** Fail-closed environment branching in `database.provider.ts`: warns and uses an error-throwing proxy only when `NODE_ENV === 'development' || NODE_ENV === 'test'`; aborts deployment immediately for any other `NODE_ENV` (including unset), while unit tests supply explicit mocks via NestJS testing module overrides.

### Test Strategy
- **REQ-1, REQ-2, REQ-3:** Schema compilation checks and TypeScript type assertions verifying table column types and constraints.
- **REQ-4:** Unit tests for `PostgresEntryRepository` exercising `save`, `update`, `findById`, `findByDate`, `listByUser`, `listRecent`, `delete`, and `deleteAll`.
- **REQ-5:** Unit tests for `PostgresPendingAttachmentRepository` exercising `create`, `delete`, `deleteMany`, `deleteByUrlsOrPaths`, `findOrphansBefore`, and `findById`.
- **REQ-6:** Unit tests for `PostgresHabitMemoryStore` exercising `get` and `save` (upsert).
- **REQ-7:** Unit tests for `PostgresAccountRepository` exercising `deleteUserDocument`.
- **REQ-8, REQ-9:** Module compilation tests verifying that `EntriesModule`, `HabitMemoryModule`, and `AccountModule` instantiate with the PostgreSQL adapters.
- **REQ-10:** Monorepo test runner (`npm test`) and compilation (`npm run build`).

---

## 3. Tasks
- [x] 1. Add Drizzle ORM and PostgreSQL driver dependencies (`REQ-8`).  
      *Done when:* `drizzle-orm` and `postgres` are installed in the workspace, and `package.json` manifests reflect the new dependencies.
- [x] 2. Define Drizzle relational schema and database connection provider in `@journ/common` (`REQ-1`, `REQ-2`, `REQ-3`, `REQ-8`).  
      *Done when:* `packages/common/src/infrastructure/database/schema.ts` defines all 8 tables, exports `DATABASE_CONNECTION` enforcing production fail-fast / dev warning proxy, and passes unit tests.
- [x] 3. Implement `PostgresEntryRepository` in `@journ/entries` (`REQ-3`, `REQ-4`).  
      *Done when:* `PostgresEntryRepository` fulfills the `EntryRepository` contract with transactional multi-table writes, and unit tests pass.
- [x] 4. Implement `PostgresPendingAttachmentRepository` in `@journ/entries` (`REQ-5`).  
      *Done when:* `PostgresPendingAttachmentRepository` fulfills the `PendingAttachmentRepository` contract, and unit tests pass.
- [x] 5. Implement `PostgresHabitMemoryStore` in `@journ/habit-memory` (`REQ-6`).  
      *Done when:* `PostgresHabitMemoryStore` fulfills the `HabitMemoryStore` contract with upsert logic, and unit tests pass.
- [x] 6. Implement `PostgresAccountRepository` in `@journ/account` (`REQ-7`).  
      *Done when:* `PostgresAccountRepository` fulfills the `AccountRepository` contract with user cascade deletion, and unit tests pass.
- [x] 7. Update NestJS module provider bindings to use PostgreSQL repositories (`REQ-9`).  
      *Done when:* `EntriesModule`, `HabitMemoryModule`, and `AccountModule` provide PostgreSQL adapters, and module tests pass.
- [x] 8. Verify monorepo build and complete test suite parity (`REQ-10`).  
      *Done when:* `npm run build` and `npm test` pass with 0 errors across the entire monorepo.

