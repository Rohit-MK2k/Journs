# Migration: Firestore to PostgreSQL — Phase 2 (pgvector Search & Legacy Cleanup)
- Status: Implemented
- Created: 2026-12-02

## 1. Spec (what and why)

### Goal & Context
Phase 1 (`Documentation/Specs/migration-firestore-to-postgres-phase1-001.md`) migrated core journal persistence (`entries`, attachments, `pending_attachments`, `habit_memories`, and `users`) from Cloud Firestore to PostgreSQL via Drizzle ORM, while deferring vector search to Phase 2.

Currently, semantic search still resolves through `FirestoreCosineVectorSearchProvider`, which expects `embedding` arrays on `Entry` records and computes cosine similarity in Node.js memory after loading every entry for a user. Because PostgreSQL `entries` does not store vectors yet, semantic search cannot index or match journal entries. Meanwhile, unused legacy Firestore repositories and Vertex AI vector search providers remain in the codebase.

Phase 2 replaces Firestore and Vertex AI vector search with PostgreSQL `pgvector` backed by a normalized `entry_embeddings` table, and removes all legacy Firestore database repositories and Vertex AI vector providers while preserving Firebase Authentication and Cloud Storage boundaries until Phase 3.

### Scope
- **In Scope:**
  - Enabling PostgreSQL `pgvector` support and defining the normalized `entry_embeddings` schema (`entry_id`, `user_id`, `model`, `embedding`, `updated_at`) with HNSW indexing and `ON DELETE CASCADE` constraints.
  - Defining a canonical model key policy (e.g., `gemini-embedding-2:768`) decoupled from vendor-specific API route aliases.
  - Implementing a PostgreSQL vector search adapter (`PgVectorSearchProvider`) satisfying `VectorSearchProvider` (`indexEntry`, `removeEntry`, `removeAll`, `semanticSearch`) using SQL cosine distance queries.
  - Updating `EntriesModule` dependency injection bindings to provide the PostgreSQL vector search adapter.
  - Updating `scripts/reindex-entries.ts` and `scripts/force-habit-generation.ts` so maintenance scripts operate against PostgreSQL (`PostgresEntryRepository`, `PostgresHabitMemoryStore`, `PgVectorSearchProvider`) instead of Firestore.
  - Deleting legacy Firestore repositories/stores (`FirestoreEntryRepository`, `FirestorePendingAttachmentRepository`, `FirestoreHabitMemoryStore`, `FirestoreAccountRepository`), legacy vector providers (`FirestoreCosineVectorSearchProvider`, `VertexAIVectorSearchProvider`), obsolete Vertex vector clients (`VERTEX_INDEX_CLIENT`, `VERTEX_MATCH_CLIENT`), and their unit tests.
  - Adding unit and module verification tests for `PgVectorSearchProvider` and updated DI wiring.
- **Explicitly Out of Scope:**
  - Wiring `chat_messages` persistence into `ChatService` (deferred to a separate chat persistence iteration).
  - Integrating vector RAG retrieval into `ChatService` (deferred to a future iteration; Phase 2 prepares the `VectorSearchProvider` substrate).
  - Replacing Firebase Authentication (`FirebaseAuthGuard`, `FirebaseAuthProvider`) or Firebase Storage (`FirebaseStorageProvider`), which remain scoped to Phase 3.
  - Backfilling legacy production Firestore data into PostgreSQL.

### Architecture Diagrams

#### 1. Database ER Diagram (PostgreSQL + pgvector)
Normalized 9-table schema adding `ENTRY_EMBEDDINGS` (`1:0..1` with `ENTRIES`, cascade-deleted on `ENTRIES` or `USERS` removal):

```mermaid
erDiagram
    USERS ||--o{ ENTRIES : "writes"
    USERS ||--o| HABIT_MEMORIES : "has"
    USERS ||--o{ CHAT_MESSAGES : "owns"
    USERS ||--o{ PENDING_ATTACHMENTS : "stages"
    USERS ||--o{ ENTRY_EMBEDDINGS : "owns"

    ENTRIES ||--o| ENTRY_EMBEDDINGS : "indexed by"
    ENTRIES ||--o{ ENTRY_PHOTOS : "has"
    ENTRIES ||--o{ ENTRY_VOICES : "has"
    ENTRIES ||--o{ ENTRY_LOCATIONS : "has"
    ENTRIES |o--o{ CHAT_MESSAGES : "drafted into"

    USERS {
        text id PK "User ID"
        text email UK "Unique email"
        text name "Display name"
        text image "Avatar URL"
        boolean email_verified "Verified status"
        timestamptz created_at "Created timestamp"
        timestamptz updated_at "Updated timestamp"
    }

    ENTRIES {
        text id PK "Entry UUID"
        text user_id FK "References USERS.id cascade"
        timestamptz entry_date "Calendar date"
        text text "Journal content"
        text summary "AI 1-line gist"
        boolean vector_indexed "Vector sync flag"
        timestamptz last_autosave_at "Autosave timestamp"
        timestamptz created_at "Created timestamp"
        timestamptz updated_at "Updated timestamp"
    }

    ENTRY_EMBEDDINGS {
        text entry_id PK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text model "Canonical key gemini-embedding-2:768"
        vector_768 embedding "pgvector 768 floats not null"
        timestamptz updated_at "Last indexed timestamp"
    }

    ENTRY_PHOTOS {
        text id PK "Photo UUID"
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text file_path "Object storage path"
        text url "Read URL"
        int width "Pixel width"
        int height "Pixel height"
        timestamptz created_at "Upload timestamp"
    }

    ENTRY_VOICES {
        text id PK "Voice UUID"
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text file_path "Object storage path"
        text url "Read URL"
        int duration "Duration in seconds"
        text transcript "AI transcript"
        timestamptz created_at "Upload timestamp"
    }

    ENTRY_LOCATIONS {
        text id PK "Location UUID"
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        float lat "Latitude"
        float lng "Longitude"
        text location_label "Place name"
        timestamptz created_at "Recorded timestamp"
    }

    PENDING_ATTACHMENTS {
        text id PK "Pending UUID"
        text user_id FK "References USERS.id cascade"
        text file_path "Object storage path"
        text public_url "Preview URL"
        text content_type "MIME type"
        timestamptz created_at "Upload timestamp"
    }

    CHAT_MESSAGES {
        text id PK "Message UUID"
        text user_id FK "References USERS.id cascade"
        text role "user or ai"
        text content "Message text"
        text mode "text or voice"
        text drafted_entry_id FK "Nullable ENTRIES.id set null"
        timestamptz created_at "Sent timestamp"
    }

    HABIT_MEMORIES {
        text user_id PK "References USERS.id cascade"
        text_array topics "Recurring topics"
        text frequency "Cadence"
        text tone "Writing tone"
        jsonb writing_habits "Writing habits JSON"
        timestamptz updated_at "Refresh timestamp"
    }
```

#### 2. Vector Indexing & Semantic Search Data Flow
Shows write-time embedding upsert into PostgreSQL and read-time SQL `pgvector` similarity search plus AI enrichment:

```mermaid
flowchart TD
    subgraph WritePath["Write Path - Async Entry Indexing"]
        W1["EntryService createEntry or editEntry"]
        W2["PostgresEntryRepository"]
        W3["PgVectorSearchProvider indexEntry"]
        W4["Gemini Embedding API gemini-embedding-2"]
        W5["PostgreSQL entry_embeddings upsert"]

        W1 -->|1 Save or update vectorIndexed false| W2
        W1 -.->|2 Fire and forget| W3
        W3 -->|3 Embed entry text 768 dims| W4
        W4 -->|4 Return 768 floats| W3
        W3 -->|5 Upsert canonical model and vector| W5
        W3 -->|6 Set vectorIndexed true| W2
    end

    subgraph ReadPath["Read Path - Semantic Search"]
        R1["SearchController GET search"]
        R2["SemanticSearchService search"]
        R3["PgVectorSearchProvider semanticSearch"]
        R4["Gemini Embedding API gemini-embedding-2"]
        R5["SQL pgvector cosineDistance WHERE user_id and model LIMIT 10"]
        R6["PostgresEntryRepository findById"]
        R7["Gemini AIProvider summary and semantic chips"]
        R8["Sorted SemanticSearchResult list"]

        R1 --> R2
        R2 -->|1 Query text| R3
        R3 -->|2 Embed query 768 dims| R4
        R4 -->|3 Query vector| R5
        R5 -->|4 Top 10 entry IDs and distances| R2
        R2 -->|5 Hydrate full entries| R6
        R2 -->|6 Lazy summary and extract 3 chips| R7
        R2 -->|7 Sort by matchScore descending| R8
    end
```

#### 3. Component & Legacy Removal Boundary
Illustrates Dependency Inversion across modules and the exact GCP services removed in Phase 2 versus deferred to Phase 3:

```mermaid
flowchart LR
    subgraph AppLayer["Controllers and Services"]
        ES["EntryService"]
        SS["SemanticSearchService"]
        AS["AccountService"]
        CS["ChatService - out of scope for Phase 2"]
    end

    subgraph Contracts["Domain Interfaces"]
        ER["EntryRepository"]
        VP["VectorSearchProvider"]
        AR["AccountRepository"]
        HM["HabitMemoryStore"]
    end

    subgraph Phase2PG["PostgreSQL Implementations"]
        PER["PostgresEntryRepository"]
        PVS["PgVectorSearchProvider - New in Phase 2"]
        PAR["PostgresAccountRepository"]
        PHM["PostgresHabitMemoryStore"]
    end

    subgraph Phase3Defer["Deferred to Phase 3"]
        FA["Firebase Auth Guard and Provider"]
        FS["Firebase Storage Provider"]
    end

    subgraph RemovedPhase2["Deleted in Phase 2"]
        OLD1["Firestore Repositories and Stores"]
        OLD2["FirestoreCosine and VertexAIVectorSearchProvider"]
        OLD3["VERTEX_INDEX and VERTEX_MATCH Clients"]
    end

    ES --> ER
    ES --> VP
    SS --> VP
    SS --> ER
    AS --> ER
    AS --> VP
    AS --> AR
    CS --> ER
    CS --> HM

    PER -.->|implements| ER
    PVS -.->|implements| VP
    PAR -.->|implements| AR
    PHM -.->|implements| HM
```

### Requirements
- **REQ-1 (`pgvector` Schema & `entry_embeddings` Table):** The database schema must enable the PostgreSQL `vector` extension and define a normalized `entry_embeddings` table containing `entry_id` (primary key, foreign key referencing `entries.id` with `ON DELETE CASCADE`), `user_id` (not null, foreign key referencing `users.id` with `ON DELETE CASCADE`), `model` (not null text), `embedding` (not null 768-dimension vector), and `updated_at` (not null timestamp with time zone). An HNSW cosine similarity index (`vector_cosine_ops`) must be defined on `embedding`, alongside a user-scoping index on `(user_id, model)`.
- **REQ-2 (Canonical Model Key Normalization):** The persistence layer must store a Journ-owned canonical model/dimension key (e.g., `'gemini-embedding-2:768'`) decoupled from vendor-specific API route prefixes (such as `'gemini-embedding-2'` vs `'google/gemini-embedding-2'`). Translation between the canonical key and the underlying SDK model string must live at the embedding provider boundary as a single source of truth.
- **REQ-3 (`PgVectorSearchProvider` Contract):** A new `PgVectorSearchProvider` must implement `VectorSearchProvider` (`indexEntry`, `removeEntry`, `removeAll`, `semanticSearch`):
  - `indexEntry(uid, entry)` generates a 768-dimension embedding and atomically upserts into `entry_embeddings` (`ON CONFLICT (entry_id) DO UPDATE`) when text and embedding are non-empty, skipping gracefully when empty.
  - `semanticSearch(uid, query)` embeds the query and executes a PostgreSQL cosine similarity query filtered strictly by `user_id = uid` and active canonical `model`, ordered by ascending cosine distance, limited to the top 10 matches.
  - `removeEntry(uid, entryId)` deletes the corresponding row in `entry_embeddings` scoped by `user_id` and `entry_id` (and resets `entries.vector_indexed` to `false` if the entry exists).
  - `removeAll(uid)` deletes all `entry_embeddings` rows belonging to `uid`.
- **REQ-4 (Entry Lifecycle & Cascade Consistency):** Deleting an entry via `PostgresEntryRepository` or deleting a user via `PostgresAccountRepository` must automatically delete associated vector rows via PostgreSQL foreign key cascades, without orphaned vectors. `entries.vector_indexed` must accurately track indexing status (`false` on save/edit, `true` once `indexEntryAsync` completes).
- **REQ-5 (Semantic Search Service Compatibility):** `SemanticSearchService` must return ranked `SemanticSearchResult[]` with `matchScore` (`0–100`), lazy AI summary generation, and AI-extracted semantic chips using results and cosine distances (`0..2`) produced by `PgVectorSearchProvider`, without requiring service-layer interface changes.
- **REQ-6 (NestJS Dependency Wiring):** `EntriesModule` must bind `'VectorSearchProvider'` to `PgVectorSearchProvider` without breaking `EntryService`, `SemanticSearchService`, `HabitMemoryModule`, `AccountModule`, or `AppModule`.
- **REQ-7 (Maintenance Scripts Migration):** `scripts/reindex-entries.ts` and `scripts/force-habit-generation.ts` must be updated to use PostgreSQL repositories and `PgVectorSearchProvider` instead of Cloud Firestore.
- **REQ-8 (Legacy Firestore & Vertex Vector Teardown):** All legacy Firestore repositories/stores (`FirestoreEntryRepository`, `FirestorePendingAttachmentRepository`, `FirestoreHabitMemoryStore`, `FirestoreAccountRepository`), Firestore/Vertex vector providers (`FirestoreCosineVectorSearchProvider`, `VertexAIVectorSearchProvider`), Vertex AI vector client bindings (`VERTEX_INDEX_CLIENT`, `VERTEX_MATCH_CLIENT`, and unused `@google-cloud/aiplatform` dependency), and their obsolete test suites/mocks must be removed. Firebase Authentication (`FirebaseAuthGuard`, `FirebaseAuthProvider`) and Firebase Cloud Storage (`FirebaseStorageProvider`) must remain intact for Phase 3.
- **REQ-9 (Verification Parity):** Drizzle migration generation, full monorepo TypeScript builds, and all workspace package plus backend test suites must pass cleanly with zero failures after removing legacy code.

### Acceptance Criteria
- Migration DDL creates the `vector` extension, `entry_embeddings` table, foreign keys with `ON DELETE CASCADE`, and HNSW vector cosine index without syntax errors.
- `PgVectorSearchProvider.indexEntry` upserts an entry's 768-dimension embedding under canonical model key `'gemini-embedding-2:768'` and supports updates on subsequent edits without creating duplicate rows.
- `PgVectorSearchProvider.semanticSearch` filters strictly by `user_id` and active canonical `model`, computes cosine distance in SQL, and returns at most 10 ordered `VectorSearchResult` items.
- `PgVectorSearchProvider.removeEntry` and `removeAll` cleanly purge matching rows for the specified user only.
- Zero references to `FirestoreEntryRepository`, `FirestorePendingAttachmentRepository`, `FirestoreHabitMemoryStore`, `FirestoreAccountRepository`, `FirestoreCosineVectorSearchProvider`, `VertexAIVectorSearchProvider`, `VERTEX_INDEX_CLIENT`, or `VERTEX_MATCH_CLIENT` remain in source or test suites.
- `npm run build` and `npm test` pass with 0 errors across the monorepo.

### Edge Cases & Failure Modes
- **Empty Text or Empty Embedding:** Calling `indexEntry` on blank text or when the embedding API returns an empty array logs a warning and exits without inserting a null or zero-length vector.
- **Embedding API Outage:** During `EntryService.createEntry` or `editEntry`, an embedding API failure leaves `entries.vector_indexed = false` and does not block saving the journal entry.
- **Model Mismatch Safety:** Storing canonical model ID `'gemini-embedding-2:768'` and filtering `WHERE model = activeCanonicalModel` during `semanticSearch` ensures queries never score vectors from an incompatible model or dimension.
- **Missing `pgvector` Extension on Target Database:** Generating migration SQL includes `CREATE EXTENSION IF NOT EXISTS vector;` so migration fails loudly during DB setup rather than silently failing at query time if the PostgreSQL server lacks `pgvector`.
- **Cross-User Isolation:** Every read (`semanticSearch`) and explicit delete (`removeEntry`, `removeAll`) filters by `user_id` so one user's vectors can never be retrieved or deleted by another user.

### Assumptions & Open Questions
- **Assumption:** Target PostgreSQL 15+ instance has the `pgvector` extension available (`CREATE EXTENSION IF NOT EXISTS vector`).
- **Assumption:** Phase 2 keeps `ChatService` using its current 7-day `EntryRepository.listRecent` lookup and in-memory sessions; Chat persistence (`chat_messages`) and Chat RAG (`VectorSearchProvider` integration) will be scoped in subsequent iterations.
- **Open Questions:** None. Normalized `entry_embeddings` schema, canonical model key strategy, Semantic Search scope, and immediate Firestore/Vertex vector removal have been confirmed.

---

## 2. Plan (how)

### Files to Add or Change
- **Schema & Drizzle Migration (`packages/common` & `drizzle/`):**
  - `packages/common/src/infrastructure/database/schema.ts`: Add `entryEmbeddings` (`entry_id` text PK/FK to `entries.id` `ON DELETE CASCADE`, `user_id` text FK to `users.id` `ON DELETE CASCADE`, `model` text not null, `embedding` `vector('embedding', { dimensions: 768 })` not null, `updated_at` timestamptz not null) with HNSW cosine index (`vector_cosine_ops`) on `embedding` and `(user_id, model)` lookup index; add `entryEmbeddings` relations on `users` and `entries`.
  - `drizzle/0001_*.sql`: Generate migration DDL via `npx drizzle-kit generate` and prepend `CREATE EXTENSION IF NOT EXISTS vector;` before table creation so `pgvector` initializes cleanly on a fresh database.
- **`PgVectorSearchProvider` & Module Wiring (`packages/entries`):**
  - `packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts`: Implement `VectorSearchProvider` injecting `DATABASE_CONNECTION` and `GENAI_CLIENT`. Define canonical model constant `CANONICAL_EMBEDDING_MODEL = 'gemini-embedding-2:768'` and an adapter-level translation helper mapping `'gemini-embedding-2:768'` to `{ apiModel: 'gemini-embedding-2', dimensions: 768 }`.
    - `indexEntry(uid, entry)`: Skip empty text/empty vector with warning; upsert into `entry_embeddings` (`onConflictDoUpdate` on `entryId`).
    - `semanticSearch(uid, query)`: Embed query, compute `cosineDistance(entryEmbeddings.embedding, queryVector)` filtered by `and(eq(entryEmbeddings.userId, uid), eq(entryEmbeddings.model, CANONICAL_EMBEDDING_MODEL))`, order ascending by distance, limit `10`, and map to `VectorSearchResult[]`.
    - `removeEntry(uid, entryId)`: Delete from `entry_embeddings` matching `(entryId, userId)` and update `entries.vectorIndexed = false` when entry exists.
    - `removeAll(uid)`: Delete all `entry_embeddings` rows for `userId = uid`.
  - `packages/entries/src/infrastructure/providers/index.ts`: Export `PgVectorSearchProvider` (remove legacy exports).
  - `packages/entries/src/entries.module.ts`: Bind `'VectorSearchProvider'` to `PgVectorSearchProvider`.
- **Legacy Firestore & Vertex Removal (`packages/` & `apps/` & root):**
  - Delete obsolete source files:
    - `packages/entries/src/infrastructure/providers/firestore-cosine-vector-search.provider.ts`
    - `packages/entries/src/infrastructure/providers/vertex-vector-search.provider.ts`
    - `packages/entries/src/infrastructure/repositories/firestore-entry.repository.ts`
    - `packages/entries/src/infrastructure/repositories/firestore-pending-attachment.repository.ts`
    - `packages/habit-memory/src/infrastructure/repositories/firestore-habit-memory.store.ts`
    - `packages/account/src/infrastructure/repositories/firestore-account.repository.ts`
  - Delete their obsolete test specs (`test/infrastructure/providers/firestore-cosine-vector-search.provider.spec.ts`, `vertex-vector-search.provider.spec.ts`, `firestore-entry.repository.spec.ts`, `firestore-pending-attachment.repository.spec.ts`, `firestore-habit-memory.store.spec.ts`, `firestore-account.repository.spec.ts`).
  - Clean barrel exports in `packages/entries/src/infrastructure/repositories/index.ts`, `packages/habit-memory/src/infrastructure/repositories/index.ts`, and `packages/account/src/infrastructure/repositories/index.ts`.
  - `packages/common/src/common.module.ts`: Remove `@google-cloud/aiplatform`, `VERTEX_INDEX_CLIENT`, and `VERTEX_MATCH_CLIENT` providers and exports.
  - `packages/common/src/infrastructure/firebase/firebase.config.ts`: Remove `getFirestore().settings(...)` block while keeping Firebase Auth and Storage initialization intact.
  - Update test setups and module specs (`packages/common/test/common.module.spec.ts`, `packages/entries/test/entries.module.spec.ts`, `packages/entries/test/setup.ts`, `packages/habit-memory/test/habit-memory.module.spec.ts`, `packages/habit-memory/test/setup.ts`, `packages/account/test/account.module.spec.ts`, `packages/account/test/setup.ts`, `packages/chat/test/chat.module.spec.ts`, `packages/chat/test/setup.ts`, `packages/cron/test/cron.module.spec.ts`, `packages/cron/test/setup.ts`, `apps/backend/test/app.module.spec.ts`, `apps/backend/test/setup.ts`) to remove obsolete `VERTEX_*` overrides and `firebase-admin/firestore` mocks.
  - `package.json`, `package-lock.json`, `.env.example`: Remove `@google-cloud/aiplatform` dependency and unused `VERTEX_*` environment placeholders.
- **Maintenance Scripts (`scripts/`):**
  - `scripts/reindex-entries.ts`: Migrate from Firestore `collectionGroup('entries')` to PostgreSQL `entries` + `PgVectorSearchProvider.indexEntry` + setting `vectorIndexed: true`.
  - `scripts/force-habit-generation.ts`: Migrate entry and habit memory persistence from `FirestoreEntryRepository` / `FirestoreHabitMemoryStore` to `PostgresEntryRepository` / `PostgresHabitMemoryStore` (keeping `firebase-admin/auth` `listUsers` until Phase 3).
- **Tests:**
  - `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts`: Unit tests covering canonical model mapping, `indexEntry` upsert + empty-text/empty-vector skip, `semanticSearch` SQL distance query + limit 10 + empty query handling, `removeEntry`, and `removeAll` with mocked Drizzle DB and `GENAI_CLIENT`.

### Data Models, Interfaces, and Contracts
- `VectorSearchProvider` (`packages/entries/src/interfaces/vector-search-provider.interface.ts`) remains unchanged.
- `Entry`, `SemanticSearchResult`, `VectorSearchResult` domain models remain unchanged.
- `EntryService` and `SemanticSearchService` require zero constructor or method signature changes.

### Dependencies
- Zero new runtime dependencies added; uses already installed `drizzle-orm` (`vector`, `index`, `cosineDistance`, `sql`) and `@google/genai`.
- Removes `@google-cloud/aiplatform` from root dependencies (`package.json`).

### Risks & Trade-offs
- **Risk:** `drizzle-kit generate` does not emit `CREATE EXTENSION IF NOT EXISTS vector;` automatically.
  - **Mitigation:** Explicitly prepend `CREATE EXTENSION IF NOT EXISTS vector;` to the generated migration SQL file and verify ordering before `CREATE TABLE "entry_embeddings"`.
- **Risk:** `VertexAIVectorSearchProvider` removal or `@google-cloud/aiplatform` uninstall could break hidden test mocks across workspace packages.
  - **Mitigation:** Remove all `VERTEX_*` overrides across all workspace module specs and run full `npm run build` + `npm test` to verify zero dangling references.
- **Risk:** Offline development without a live PostgreSQL + `pgvector` server prevents executing HNSW queries against real Postgres during tests.
  - **Mitigation:** Verify Drizzle schema compilation + generated DDL SQL and thoroughly unit-test query/upsert/delete invocations with a mocked Drizzle client; document live `pgvector` DB verification in Spec Memory follow-ups.

### Test Strategy
- **REQ-1 (Schema & DDL Verification):**
  - Build `@journ/common` and inspect `drizzle/0001_*.sql` generated by `npx drizzle-kit generate` to verify:
    1. `CREATE EXTENSION IF NOT EXISTS vector;` runs before `CREATE TABLE "entry_embeddings"`.
    2. `entry_embeddings` defines `entry_id` PK/FK (`entries.id`, `ON DELETE CASCADE`), `user_id` FK (`users.id`, `ON DELETE CASCADE`), `model`, `embedding` (`vector(768)` not null), and `updated_at`.
    3. Indexes include `USING hnsw` (`vector_cosine_ops`) on `embedding` and `(user_id, model)`.
- **REQ-2, REQ-3, REQ-4, REQ-5 (`packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts`):**
  - **Canonical model translation (`REQ-2`):**
    - Verifies canonical key `'gemini-embedding-2:768'` maps to `{ model: 'gemini-embedding-2', config: { outputDimensionality: 768 } }` on Gemini API calls while DB records store `'gemini-embedding-2:768'`.
  - **`indexEntry(uid, entry)` (`REQ-3`, `REQ-4`):**
    - *Upsert happy path:* Embeds entry text (768 floats) and calls `db.insert(entryEmbeddings).values(...).onConflictDoUpdate(...)` keyed on `entryId`, ensuring edits overwrite vectors without creating duplicate rows.
    - *Blank/whitespace text:* Skips `GENAI_CLIENT.models.embedContent` and makes zero DB writes.
    - *Empty embedding (`[]`) or API error from Gemini:* Logs warning/error and skips `db.insert` (never stores null or zero-length vector).
    - *DB failure during upsert:* Logs and propagates error so callers (such as `EntryService.indexEntryAsync` or reindex scripts) observe failure accurately.
  - **`semanticSearch(uid, query)` (`REQ-3`, `REQ-5`):**
    - *Ranked search happy path:* Embeds query (`768` dims), invokes `db.select` with `cosineDistance` ordering ascending and `limit(10)`, returning `VectorSearchResult[]` with `entry.id`, `entry.uid`, and `distance`.
    - *Tenant & model isolation:* Verifies SQL `WHERE` filter scopes strictly to `userId = uid` AND `model = 'gemini-embedding-2:768'`, preventing cross-user leakage or scoring vectors from mismatched models.
    - *Empty query text / failed query embedding:* Returns `[]` without hitting PostgreSQL.
    - *No matches / DB error:* Returns `[]` safely without crashing `/search`.
  - **`removeEntry(uid, entryId)` (`REQ-3`, `REQ-4`):**
    - Deletes from `entry_embeddings` scoped by `(entryId, uid)` and resets `entries.vector_indexed = false` when entry exists (tolerating missing entry rows).
  - **`removeAll(uid)` (`REQ-3`, `REQ-4`):**
    - Deletes all `entry_embeddings` rows where `userId = uid` cleanly without affecting other users.
- **REQ-4, REQ-5 (Service Regression Suites):**
  - `packages/entries/test/services/entry.service.spec.ts`: Verifies `createEntry`/`editEntry` save `vectorIndexed: false` and swallow async `indexEntry` failures without breaking entry writes.
  - `packages/entries/test/services/semantic-search.service.spec.ts`: Verifies `SemanticSearchService.search` turns `PgVectorSearchProvider` distances (`0..2`) into `matchScore` (`0..100`), hydrates full entries via `entryRepo.findById`, backfills summaries, and extracts chips.
- **REQ-6, REQ-8 (NestJS DI & Legacy Removal Suites):**
  - `packages/entries/test/entries.module.spec.ts`: Asserts `'VectorSearchProvider'` resolves to `PgVectorSearchProvider` without `VERTEX_*` overrides.
  - `packages/common/test/common.module.spec.ts`: Confirms `DATABASE_CONNECTION`, `AIProvider`, `StorageProvider`, and `GENAI_CLIENT` resolve while obsolete `VERTEX_INDEX_CLIENT` / `VERTEX_MATCH_CLIENT` are absent.
  - `packages/account/test/account.module.spec.ts`, `packages/habit-memory/test/habit-memory.module.spec.ts`, `packages/chat/test/chat.module.spec.ts`, `packages/cron/test/cron.module.spec.ts`, `apps/backend/test/app.module.spec.ts`: All pass with zero `VERTEX_*` overrides and zero `firebase-admin/firestore` mocks.
- **REQ-7, REQ-9 (Scripts & Full Monorepo Verification):**
  - TypeScript check (`npx tsc --noEmit`) covering `scripts/reindex-entries.ts` and `scripts/force-habit-generation.ts`.
  - Codebase scan confirming zero remaining references to deleted Firestore/Vertex DB classes or `@google-cloud/aiplatform`.
  - Full `npm run build` and `npm test` passing across all packages and backend.

---

## 3. Tasks
- [x] 1. Add `entryEmbeddings` table and HNSW index to Drizzle schema and generate migration DDL (`REQ-1`).  
      *Done when:* `packages/common/src/infrastructure/database/schema.ts` defines `entryEmbeddings` + relations, `npx drizzle-kit generate` emits SQL DDL, and `CREATE EXTENSION IF NOT EXISTS vector;` is prepended cleanly.
- [x] 2. Implement `PgVectorSearchProvider` with canonical model mapping in `@journ/entries` (`REQ-2`, `REQ-3`, `REQ-4`, `REQ-5`).  
      *Done when:* `PgVectorSearchProvider` implements `VectorSearchProvider` using `drizzle-orm` cosine distance + upsert, and `pg-vector-search.provider.spec.ts` passes all unit tests.
- [x] 3. Bind `EntriesModule` to `PgVectorSearchProvider` (`REQ-6`).  
      *Done when:* `packages/entries/src/entries.module.ts` and `packages/entries/src/infrastructure/providers/index.ts` provide/export `PgVectorSearchProvider`, and `entries.module.spec.ts` passes.
- [x] 4. Migrate maintenance scripts `scripts/reindex-entries.ts` and `scripts/force-habit-generation.ts` to PostgreSQL (`REQ-7`).  
      *Done when:* Both scripts use PostgreSQL repositories / `PgVectorSearchProvider` with zero Firestore imports and typecheck cleanly via `npx tsc --noEmit`.
- [x] 5. Remove legacy Firestore repositories, Vertex AI vector providers/clients, `@google-cloud/aiplatform`, and obsolete mocks/tests (`REQ-8`).  
      *Done when:* All obsolete Firestore DB and Vertex vector files, `VERTEX_INDEX_CLIENT`/`VERTEX_MATCH_CLIENT`, and Firestore test mocks are removed while Firebase Auth & Storage remain intact.
- [x] 6. Verify complete monorepo build, migration SQL, and test suite parity (`REQ-9`).  
      *Done when:* Zero references to removed Firestore/Vertex DB classes remain, `npm run build` succeeds, and `npm test` passes across all workspace packages and backend with 0 errors.
