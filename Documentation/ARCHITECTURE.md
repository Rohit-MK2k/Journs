# Architecture

## Tech Stack

### Language

- **TypeScript** — base language across the monorepo (frontend, backend, domain packages, and maintenance scripts), enabling shared contracts and DTO validation.

### Frontend

- **Next.js (App Router)** (`apps/frontend`) — React web app (`output: "standalone"`) proxying `/api/auth/:path*` and `/api/:path*` to the NestJS backend via `next.config.ts`. Uses `better-auth/react` (`authClient`), cookie-authenticated `fetch` (`credentials: 'include'`), and SWR.

### Backend / API

- **NestJS (Express)** (`apps/backend`) — modular API framework enforcing layered separation and SOLID dependency injection across six workspace packages.
  - `bootstrap.ts` initializes NestJS with `{ bodyParser: false }`, mounts Better Auth's Node handler at `/api/auth/*` before registering `express.json()` and `express.urlencoded()`, enables CORS (`credentials: true`), and configures a global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
  - `AppModule` registers global `DomainExceptionFilter` (`APP_FILTER`) and `BetterAuthGuard` (`APP_GUARD`).

### Core Infrastructure

- **PostgreSQL + `pgvector`** — primary relational and vector database accessed via Drizzle ORM (`drizzle-orm/postgres-js` + `postgres` driver) configured in `packages/common/src/infrastructure/database/`.
  - Schema (`packages/common/src/infrastructure/database/schema.ts`) defines 12 normalized tables with `ON DELETE CASCADE` user isolation and HNSW cosine-similarity indexing on `entry_embeddings` (`vector(768)`).
  - SQL migrations live in `drizzle/` (`drizzle.config.ts`).
- **Better Auth (`better-auth`)** — application-owned authentication backed by PostgreSQL (`users`, `sessions`, `accounts`, `verifications`) via `drizzleAdapter`. Configured in `packages/common/src/infrastructure/auth/better-auth.provider.ts` with Google OAuth only (`emailAndPassword: { enabled: false }`) and the `bearer()` plugin. `BetterAuthGuard` validates cookies or bearer session tokens and populates `request.user = { uid }`; `@Public()` exempts `/`, `/health`, and `/cron/*`.
- **S3-Compatible Object Storage** — media attachment storage implemented in `packages/common/src/infrastructure/providers/s3-storage.provider.ts` using `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`.
  - Uses `S3_ENDPOINT` internally for `deleteFile` and `S3_PUBLIC_ENDPOINT` (defaulting to `S3_ENDPOINT`) for browser-facing presigned `PUT` (15 min) and `GET` (7 day) URLs, supporting path-style addressing (`S3_FORCE_PATH_STYLE`) for MinIO/local S3 or cloud S3/R2/B2.
- **Gemini API (`@google/genai`)** — powers AI features directly behind `AIProvider` (`GeminiAIProvider` using `gemini-3.6-flash`) and `VectorSearchProvider` (`PgVectorSearchProvider` using `gemini-embedding-2` / `gemini-embedding-2:768`). Defaults to `GEMINI_API_KEY` and supports optional Vertex AI mode when `GCP_PROJECT_ID` is set.
- **Configuration** — environment variables loaded from `.env` via `process.loadEnvFile()` in `apps/backend/src/main.ts` and `scripts/`. Outside `NODE_ENV=development|test`, `databaseProvider`, `betterAuthProvider`, and `S3StorageProvider` fail closed at startup if required environment variables are missing.

---

## Monorepo Structure

```text
apps/
  backend/      NestJS HTTP server bootstrap (default port 8001, .env.example sets 8000) and AppModule
  frontend/     Next.js 16 web UI (port 3000) and /api/* proxy rewrites
packages/
  common/       @journ/common — Global CommonModule: Drizzle DB, Better Auth + guard, S3 storage, Gemini AI, health, errors
  account/      @journ/account — AccountController, AccountService, PostgresAccountRepository, BetterAuthAccountProvider
  entries/      @journ/entries — EntriesController, SearchController, EntryService, SemanticSearchService,
                                 AttachmentCleanupCronService, PostgresEntryRepository, PostgresPendingAttachmentRepository,
                                 PgVectorSearchProvider
  habit-memory/ @journ/habit-memory — HabitMemoryController, HabitMemoryService, HabitMemoryCronService,
                                      PostgresHabitMemoryStore
  chat/         @journ/chat — ChatController, ChatService (in-memory sessions)
  cron/         @journ/cron — CronController (@Public() webhooks protected by x-cron-secret)
drizzle/        Drizzle SQL migrations and snapshots
scripts/        CLI utilities: reindex-entries.ts, force-habit-generation.ts
```

---

## Design Decisions

### Layered Architecture (Not Hexagonal)

**Principle: business logic must not know about HTTP controllers, databases, or SDK clients.** Achieved via three layers without full hexagonal ports-and-adapters overhead:

1. **Controller (Presentation)** — HTTP routing, DTO validation, auth/public metadata, attachment URL signing (`EntriesController.getEntry`), and SSE formatting (`ChatController`). Calls services only.
2. **Service (Application / Business Logic)** — `EntryService`, `SemanticSearchService`, `ChatService`, `HabitMemoryService`, `AccountService`. Depends only on TypeScript interfaces (`EntryRepository`, `PendingAttachmentRepository`, `VectorSearchProvider`, `HabitMemoryStore`, `AccountRepository`, `AuthProvider`, `AIProvider`), never on concrete classes.
3. **Repository / Provider (Infrastructure)** — Drizzle/PostgreSQL repositories, `PgVectorSearchProvider`, `BetterAuthAccountProvider`, `S3StorageProvider`, and `GeminiAIProvider` wired via NestJS DI tokens.

### SOLID in Practice

- **S** — `EntryService` owns entry business rules; `PostgresEntryRepository` owns SQL persistence; `PgVectorSearchProvider` owns embedding storage; `S3StorageProvider` owns object storage.
- **O** — Swapping AI, storage, or auth adapters requires adding a new provider class and updating NestJS DI wiring without changing services.
- **L** — Repository/provider implementations are substitutable behind their interfaces and mocked cleanly in unit tests.
- **I** — Interfaces stay narrow per consumer (for example, `AccountService` depends on `EntryRepositoryPurge` and `VectorSearchPurge` subsets rather than full repository contracts).
- **D** — Services and controllers depend on abstractions (`EntryRepository`, `'StorageProvider'`, `'AIProvider'`, etc.); concrete bindings live in each package's Nest module.

### Chat Context & Retrieval Strategy (Current State)

- **Habit memory** — pre-computed via daily 2:00 AM cron (`HabitMemoryCronService`) or `POST /cron/habit-memory`, stored per user in `habit_memories`, and loaded once when `ChatService.startSession` starts an in-memory session (`Map<string, ChatSession>`).
- **Recent journal context** — on each `ChatService.sendMessage` turn, the service queries the user's entries from the last 7 days via `EntryRepository.listRecent` and passes them alongside conversation history to `AIProvider.processChatTurn`.
- **Semantic search (RAG)** — implemented via `SemanticSearchService` and `PgVectorSearchProvider` (`GET /search?q=...`). `ChatService` does not yet invoke `VectorSearchProvider`, and `chat_messages` persistence is defined in the schema (`chat_messages` table) but not yet wired into `ChatService` (deferred to a future spec).

### Media Attachment Lifecycle

1. Browser requests a presigned upload URL via `POST /entries/attachments/upload-url`.
2. `EntriesController` calls `S3StorageProvider.generateUploadUrl` (signing a 15-minute `PutObject` URL against `S3_PUBLIC_ENDPOINT`) and records a row in `pending_attachments`.
3. Browser uploads the binary directly to S3 via `PUT` using the presigned URL.
4. When the entry is saved or updated, `EntryService` clears matching rows from `pending_attachments`.
5. Reading an entry via `GET /entries/:id` re-signs persisted `filePath` values via `S3StorageProvider.getSignedReadUrl` (7-day `GetObject` URL).
6. Unconfirmed uploads created before 00:00 of the current day are purged at 2:00 AM by `AttachmentCleanupCronService` (`S3StorageProvider.deleteFile` via `S3_ENDPOINT`, then delete `pending_attachments` row).

### Normalized Relational Schema with User Isolation

Data is normalized into 12 PostgreSQL tables instead of nested blobs: attachments split into `entry_photos`, `entry_voices`, and `entry_locations`; embeddings live in `entry_embeddings` with an HNSW cosine index (`entry_embeddings_hnsw_idx`); Better Auth state lives in `sessions`, `accounts`, and `verifications`. Every user-owned table carries `user_id` referencing `users(id)` with `ON DELETE CASCADE`.

---

## Testing

Both **unit** and **module integration** tests run under **Jest** across all 8 workspaces (`npm run test:all`):

- **Unit tests** — verify services, guards, DTOs, and providers in isolation with mocked interfaces/SDK clients (`S3Client`, `@google/genai`, Drizzle query builders, Better Auth loader).
- **Module & app integration tests** — verify NestJS DI compilation, global `APP_GUARD` / `APP_FILTER` registration, `/api/auth/*` mounting order before `express.json()`, and controller-service wiring (`apps/backend/test/` and `packages/*/test/*.module.spec.ts`).
- **Frontend tests** — Jest + React Testing Library (`apps/frontend/src/**/*.test.{ts,tsx}`) with mocked `authClient`, `apiClient`, and `fetch`.
- **Local container integration** — tests currently mock PostgreSQL and S3 clients; live end-to-end verification targets Docker-hosted PostgreSQL (`pgvector`) and MinIO containers.

---

## Diagrams

### Sequence Diagram

```mermaid
sequenceDiagram
    actor U as User (Browser)
    participant FE as Next.js Proxy (/api/*)
    participant Auth as Express /api/auth/* (Better Auth)
    participant API as NestJS API (BetterAuthGuard)
    participant PG as PostgreSQL + pgvector
    participant S3 as S3-Compatible Store
    participant Gemini as Gemini API

    Note over U,PG: Authentication (Google OAuth)
    U->>FE: Continue with Google (/api/auth/sign-in/social)
    FE->>Auth: Proxy auth request
    Auth->>PG: Store state/session in verifications, users, accounts, sessions
    Auth-->>U: Set HTTP-only session cookie

    Note over U,S3: Media Staging & Entry Save
    U->>FE: POST /api/entries/attachments/upload-url
    FE->>API: Validate session via BetterAuthGuard (req.user.uid)
    API->>PG: Insert into pending_attachments
    API-->>U: Presigned PUT URL (S3_PUBLIC_ENDPOINT)
    U->>S3: Direct PUT media bytes
    U->>FE: POST /api/entries (text + attachment metadata)
    FE->>API: Save entry + clear pending_attachments
    API->>PG: Insert entries + entry_photos/voices/locations
    API->>Gemini: Generate summary & 768-dim embedding (async)
    API->>PG: Upsert entry_embeddings (pgvector)

    Note over U,Gemini: Timeline Read & Semantic Search
    U->>FE: GET /api/entries/:id
    FE->>API: Fetch entry + attachments
    API->>S3: Presign GET URLs from persisted filePath
    API-->>U: Entry with signed media URLs
    U->>FE: GET /api/search?q=...
    FE->>API: SemanticSearchService.search
    API->>Gemini: Embed query
    API->>PG: Cosine distance HNSW query on entry_embeddings
    API->>Gemini: Extract semantic chips
    API-->>U: Ranked matches + chips

    Note over U,Gemini: Chat Companion
    U->>FE: POST /api/chat/session & /api/chat/message
    FE->>API: ChatService (loads habit_memories once + 7d entries)
    API->>Gemini: Process chat turn
    API-->>U: SSE reply + optional draft
    opt User confirms draft
        U->>FE: POST /api/chat/draft/confirm
        FE->>API: Save confirmed entry to PostgreSQL
    end

    Note over API,S3: 2:00 AM Maintenance (Nest @Cron or /cron/*)
    API->>PG: Query users & stale pending_attachments
    API->>Gemini: Derive habit memory per user
    API->>PG: Upsert habit_memories
    API->>S3: Delete orphan objects via S3_ENDPOINT
    API->>PG: Delete purged pending_attachments
```

### Class Diagram (Business Logic & Interfaces)

```mermaid
classDiagram
    class EntryService {
        -repo: EntryRepository
        -aiProvider: AIProvider
        -vectorSearch: VectorSearchProvider
        -pendingRepo?: PendingAttachmentRepository
        +createEntry(uid, text, attachments) Entry
        +autosaveEntry(uid, text) Entry
        +autosave(uid, entryId, text, clientTimestamp) Entry
        +editEntry(uid, entryId, text) Entry
        +getTimeline(uid) EntrySummary[]
        +getEntry(uid, entryId) Entry
        +deleteEntry(uid, entryId) void
        +addAttachment(uid, entryId, attachment) Entry
        +removeAttachment(uid, entryId, attachmentId) void
        +generateAndSaveSummary(uid, entryId) void
    }

    class SemanticSearchService {
        -vectorSearch: VectorSearchProvider
        -aiProvider: AIProvider
        -entryRepo?: EntryRepository
        +search(uid, query) SemanticSearchResult[]
    }

    class ChatService {
        -repo: EntryRepository
        -habitStore: HabitMemoryStore
        -aiProvider: AIProvider
        +startSession(uid) ChatSession
        +sendMessage(uid, message, mode) ChatResponse
        +draftEntryFromContext(uid, context) EntryDraft
        +confirmDraftSave(uid, draft, target) Entry
    }

    class HabitMemoryService {
        -repo: EntryRepository
        -habitStore: HabitMemoryStore
        -aiProvider: AIProvider
        +getMemory(uid) HabitMemory
        +refreshMemory(uid) HabitMemory
    }

    class AccountService {
        -accountRepo: AccountRepository
        -authProvider: AuthProvider
        -entryRepo: EntryRepositoryPurge
        -vectorSearch: VectorSearchPurge
        +wipeUserData(uid) void
    }

    class EntryRepository {
        <<interface>>
        +save(uid, entry) Entry
        +update(uid, entryId, updates) Entry
        +findById(uid, entryId) Entry
        +findByDate(uid, date) Entry
        +listByUser(uid) Entry[]
        +listRecent(uid, since) Entry[]
        +delete(uid, entryId) void
        +deleteAll(uid) void
    }

    class PendingAttachmentRepository {
        <<interface>>
        +create(pending) void
        +delete(id) void
        +deleteMany(ids) void
        +deleteByUrlsOrPaths(identifiers) void
        +findOrphansBefore(date) PendingAttachment[]
        +findById(id) PendingAttachment
    }

    class HabitMemoryStore {
        <<interface>>
        +get(uid) HabitMemory
        +save(uid, memory) void
    }

    class AccountRepository {
        <<interface>>
        +deleteUserDocument(uid) void
    }

    class AuthProvider {
        <<interface>>
        +deleteAccount(uid) void
    }

    class StorageProvider {
        <<interface>>
        +generateUploadUrl(uid, contentType, extension) UploadUrlResult
        +deleteFile(filePath) void
        +getSignedReadUrl(filePath) string
    }

    class AIProvider {
        <<interface>>
        +summarize(text) string
        +chat(session, message) IChatResponse
        +extractContext(conversationSnippet) IEntryDraft
        +deriveHabitMemory(entries) HabitMemory
        +extractSemanticChips(query, documentText) string[]
        +generateSummary(text) string
        +processChatTurn(history, newText, contextEntries) IChatTurnResponse
    }

    class VectorSearchProvider {
        <<interface>>
        +indexEntry(uid, entry) void
        +removeEntry(uid, entryId) void
        +removeAll(uid) void
        +semanticSearch(uid, query) VectorSearchResult[]
    }

    EntryService --> EntryRepository
    EntryService --> PendingAttachmentRepository
    EntryService --> AIProvider
    EntryService --> VectorSearchProvider
    SemanticSearchService --> VectorSearchProvider
    SemanticSearchService --> AIProvider
    SemanticSearchService --> EntryRepository
    ChatService --> EntryRepository
    ChatService --> HabitMemoryStore
    ChatService --> AIProvider
    HabitMemoryService --> EntryRepository
    HabitMemoryService --> HabitMemoryStore
    HabitMemoryService --> AIProvider
    AccountService --> AccountRepository
    AccountService --> AuthProvider
    AccountService --> EntryRepository
    AccountService --> VectorSearchProvider
```

### Schema Diagram (PostgreSQL + `pgvector`)

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "has active"
    USERS ||--o{ ACCOUNTS : "links auth"
    USERS ||--o{ ENTRIES : writes
    USERS ||--o| HABIT_MEMORIES : has
    USERS ||--o{ CHAT_MESSAGES : owns
    USERS ||--o{ PENDING_ATTACHMENTS : stages
    USERS ||--o{ ENTRY_EMBEDDINGS : owns

    ENTRIES ||--o| ENTRY_EMBEDDINGS : "indexed by"
    ENTRIES ||--o{ ENTRY_PHOTOS : has
    ENTRIES ||--o{ ENTRY_VOICES : has
    ENTRIES ||--o{ ENTRY_LOCATIONS : has
    ENTRIES |o--o{ CHAT_MESSAGES : "drafted into"

    USERS {
        text id PK
        text email UK
        text name
        text image
        boolean email_verified
        timestamptz created_at
        timestamptz updated_at
    }

    SESSIONS {
        text id PK
        text user_id FK "ON DELETE cascade"
        text token UK
        timestamptz expires_at
        text ip_address
        text user_agent
        timestamptz created_at
        timestamptz updated_at
    }

    ACCOUNTS {
        text id PK
        text user_id FK "ON DELETE cascade"
        text account_id
        text provider_id
        text access_token
        text refresh_token
        text id_token
        timestamptz access_token_expires_at
        timestamptz refresh_token_expires_at
        text scope
        text password
        timestamptz created_at
        timestamptz updated_at
    }

    VERIFICATIONS {
        text id PK
        text identifier
        text value
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    ENTRIES {
        text id PK
        text user_id FK "ON DELETE cascade"
        timestamptz entry_date
        text text
        text summary
        boolean vector_indexed
        timestamptz last_autosave_at
        timestamptz created_at
        timestamptz updated_at
    }

    ENTRY_EMBEDDINGS {
        text entry_id PK "FK ON DELETE cascade"
        text user_id FK "ON DELETE cascade"
        text model "gemini-embedding-2:768"
        vector_768 embedding "HNSW cosine"
        timestamptz updated_at
    }

    ENTRY_PHOTOS {
        text id PK
        text entry_id FK "ON DELETE cascade"
        text user_id FK "ON DELETE cascade"
        text file_path "S3 object key"
        text url
        int width
        int height
        timestamptz created_at
    }

    ENTRY_VOICES {
        text id PK
        text entry_id FK "ON DELETE cascade"
        text user_id FK "ON DELETE cascade"
        text file_path "S3 object key"
        text url
        int duration
        text transcript
        timestamptz created_at
    }

    ENTRY_LOCATIONS {
        text id PK
        text entry_id FK "ON DELETE cascade"
        text user_id FK "ON DELETE cascade"
        float lat
        float lng
        text location_label
        timestamptz created_at
    }

    PENDING_ATTACHMENTS {
        text id PK
        text user_id FK "ON DELETE cascade"
        text file_path "S3 object key"
        text public_url
        text content_type
        timestamptz created_at
    }

    CHAT_MESSAGES {
        text id PK
        text user_id FK "ON DELETE cascade"
        text role
        text content
        text mode
        text drafted_entry_id FK "nullable ON DELETE set null"
        timestamptz created_at
    }

    HABIT_MEMORIES {
        text user_id PK "FK ON DELETE cascade"
        text_array topics
        text frequency
        text tone
        jsonb writing_habits
        timestamptz updated_at
    }
```

---

## Explicitly Not Used

- No hexagonal / ports-and-adapters architecture — three-layer separation above is sufficient without extra structural overhead.
- No Google ADK, Firestore, Firebase Auth, or Vertex AI Vector Search — replaced by direct `@google/genai`, Better Auth, PostgreSQL + `pgvector`, and S3-compatible object storage.
