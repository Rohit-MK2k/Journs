# Migration: Firestore to PostgreSQL — Phase 3 (Better Auth & S3-Compatible Storage)
- Status: Implemented
- Created: 2026-12-04

## 1. Spec (what and why)

### Goal & Context
Phase 1 (`Documentation/Specs/migration-firestore-to-postgres-phase1-001.md`) migrated core journal persistence to PostgreSQL, and Phase 2 (`Documentation/Specs/migration-firestore-to-postgres-phase2-001.md`) replaced Firestore/Vertex AI vector search with PostgreSQL `pgvector` and removed legacy Firestore repositories. However, two Firebase dependencies remain active across the monorepo:

1. **Authentication (`FirebaseAuthGuard`, `FirebaseAuthProvider`, frontend `firebase/auth`, and `getAuth().listUsers` in background jobs/scripts):** User identity, session verification, and account deletion still rely on Firebase Authentication, even though the PostgreSQL `users` table was already designed for Better Auth compatibility.
2. **Object Storage (`FirebaseStorageProvider`):** Photo and voice attachment uploads, signed read URLs, and orphan cleanup still rely on Firebase Cloud Storage.

Phase 3 completes the migration off Firebase by replacing Firebase Authentication with application-owned authentication via **Better Auth** backed by PostgreSQL, and replacing Firebase Cloud Storage with an **S3-compatible object storage adapter** configured via environment variables (ready for a Docker-hosted S3-compatible service or any S3-compatible cloud bucket). After both boundaries are replaced, all remaining `firebase` and `firebase-admin` SDKs, configuration, and environment variables are removed.

### Scope
- **In Scope:**
  - **Authentication Database Schema:** Extending the PostgreSQL schema alongside `users` with the session, linked OAuth/credential account, and verification tables required by Better Auth.
  - **Backend Authentication & Session Enforcement:** Exposing Better Auth endpoints for Google OAuth sign-in, sign-out, and session retrieval; replacing Firebase token verification in the global auth guard with Better Auth session validation that populates `req.user.uid` identically for all protected routes while preserving `@Public()` exemptions (such as health and cron endpoints).
  - **Account Lifecycle & User Enumeration:** Replacing Firebase user deletion in `AuthProvider` with Better Auth/PostgreSQL session revocation and user cleanup; updating the 2:00 AM habit-memory cron job and `scripts/force-habit-generation.ts` to enumerate users from PostgreSQL instead of Firebase Auth.
  - **Frontend Authentication Integration:** Replacing Firebase client auth across the login page, route guard, API client, home page, and settings page with Better Auth session handling, sign-in flow, sign-out, and account deletion.
  - **S3-Compatible Object Storage Adapter:** Replacing `FirebaseStorageProvider` behind the existing `StorageProvider` contract with an S3-compatible implementation supporting presigned upload URLs, presigned read URLs, and object deletion, parameterized via environment variables (endpoint, region, bucket, credentials, and path-style addressing for local/Docker S3 servers).
  - **Attachment URL Resolution Cleanup:** Removing Firebase/GCS-specific URL heuristics (`storage.googleapis.com`) when resolving signed read URLs for entry attachments, relying on persisted `filePath` values.
  - **Legacy Firebase Teardown:** Removing `firebase-admin`, frontend `firebase`, Firebase initialization code, Firebase guards/providers, Firebase test mocks, and Firebase environment variable placeholders across the monorepo.
- **Explicitly Out of Scope:**
  - **Docker Infrastructure Setup:** Writing Dockerfiles or `docker-compose` definitions for local PostgreSQL or S3-compatible object storage containers (deferred to a separate Docker setup iteration).
  - **Chat Persistence & Chat RAG:** Wiring `chat_messages` or `VectorSearchProvider` into `ChatService` (remains scoped to its own future iteration).
  - **Existing Firebase User/Media Data Migration:** Backfilling legacy Firebase Auth UIDs or migrating binary files out of Firebase Storage buckets (clean-slate PostgreSQL + S3 initialization).
  - **Additional Sign-In Methods:** Email/password registration/login, magic links, passkeys, multi-factor authentication, or additional OAuth providers beyond Google OAuth (login remains "Continue with Google" only).
  - **New User Profile Features:** Adding new user-settings fields beyond existing capabilities.

### Architecture Diagrams

#### 1. Database ER Diagram (12-Table PostgreSQL Schema)
Adds `SESSIONS`, `ACCOUNTS`, and `VERIFICATIONS` alongside the existing 9 tables (`USERS` retains its existing 7 columns):

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "has active (Phase 3)"
    USERS ||--o{ ACCOUNTS : "links auth (Phase 3)"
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
        text id PK
        text email UK
        text name
        text image
        boolean email_verified
        timestamptz created_at
        timestamptz updated_at
    }

    SESSIONS {
        text id PK "New in Phase 3"
        text user_id FK "References USERS.id cascade"
        text token UK "Session token"
        timestamptz expires_at
        text ip_address
        text user_agent
        timestamptz created_at
        timestamptz updated_at
    }

    ACCOUNTS {
        text id PK "New in Phase 3"
        text user_id FK "References USERS.id cascade"
        text account_id "Google sub ID"
        text provider_id "google"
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
        text id PK "New in Phase 3"
        text identifier "OAuth state key"
        text value "PKCE and redirect payload"
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    ENTRIES {
        text id PK
        text user_id FK "References USERS.id cascade"
        timestamptz entry_date
        text text
        text summary
        boolean vector_indexed
        timestamptz last_autosave_at
        timestamptz created_at
        timestamptz updated_at
    }

    ENTRY_EMBEDDINGS {
        text entry_id PK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text model "gemini-embedding-2:768"
        vector_768 embedding "HNSW cosine"
        timestamptz updated_at
    }

    ENTRY_PHOTOS {
        text id PK
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text file_path "S3 object key"
        text url
        int width
        int height
        timestamptz created_at
    }

    ENTRY_VOICES {
        text id PK
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        text file_path "S3 object key"
        text url
        int duration
        text transcript
        timestamptz created_at
    }

    ENTRY_LOCATIONS {
        text id PK
        text entry_id FK "References ENTRIES.id cascade"
        text user_id FK "References USERS.id cascade"
        float lat
        float lng
        text location_label
        timestamptz created_at
    }

    PENDING_ATTACHMENTS {
        text id PK
        text user_id FK "References USERS.id cascade"
        text file_path "S3 object key"
        text public_url
        text content_type
        timestamptz created_at
    }

    CHAT_MESSAGES {
        text id PK
        text user_id FK "References USERS.id cascade"
        text role
        text content
        text mode
        text drafted_entry_id FK "Nullable ENTRIES.id set null"
        timestamptz created_at
    }

    HABIT_MEMORIES {
        text user_id PK "References USERS.id cascade"
        text_array topics
        text frequency
        text tone
        jsonb writing_habits
        timestamptz updated_at
    }
```

#### 2. Google OAuth Sign-In, Session Guard, & Account Lifecycle Sequence Diagram

```mermaid
sequenceDiagram
    actor U as User (Browser)
    participant FE as Next.js Proxy (/api/*)
    participant Auth as NestJS + Better Auth (/api/auth/*)
    participant Guard as BetterAuthGuard + API
    participant PG as PostgreSQL (users, accounts, sessions, verifications)
    participant G as Google OAuth

    rect rgb(240, 248, 255)
        Note over U,G: 1. Sign In ("Continue with Google")
        U->>FE: Clicks "Continue with Google" (POST /api/auth/sign-in/social)
        FE->>Auth: Proxy POST /api/auth/sign-in/social
        Auth->>PG: INSERT into verifications (state, PKCE verifier)
        Auth-->>U: Redirect URL to Google OAuth
        U->>G: User signs in & grants consent
        G-->>U: Redirect to /api/auth/callback/google?code=...&state=...
        U->>FE: GET /api/auth/callback/google?code=...&state=...
        FE->>Auth: Proxy GET /api/auth/callback/google
        Auth->>PG: Verify & DELETE state from verifications
        Auth->>G: Exchange code for Google profile (sub, email, name, picture)
        Auth->>PG: Lookup accounts by (provider_id="google", account_id=sub)
        alt First-time user
            Auth->>PG: INSERT into users (id, email, name, image)
            Auth->>PG: INSERT into accounts (user_id -> users.id)
        else Returning user
            Auth->>PG: Reuse existing users.id via accounts
        end
        Auth->>PG: INSERT into sessions (token, user_id, expires_at)
        Auth-->>U: Set-Cookie (HTTP-only session) + Redirect to "/"
    end

    rect rgb(245, 255, 245)
        Note over U,PG: 2. Subsequent Protected API Requests
        U->>FE: GET /api/entries (browser sends session cookie)
        FE->>Guard: Proxy GET /entries (forwards Cookie header)
        Guard->>PG: Lookup active session in sessions JOIN users
        PG-->>Guard: Valid session -> user.id
        Guard->>Guard: Attach req.user = { uid: user.id }
        Guard-->>U: 200 OK (entries scoped to uid)
    end

    rect rgb(255, 245, 245)
        Note over U,PG: 3. Sign Out or Delete Account
        alt Sign Out
            U->>FE: POST /api/auth/sign-out
            FE->>Auth: Proxy POST /api/auth/sign-out
            Auth->>PG: DELETE session row from sessions
            Auth-->>U: Clear session cookie
        else Delete Account
            U->>FE: DELETE /api/account
            FE->>Guard: Proxy DELETE /account
            Guard->>PG: Purge entries, embeddings, users (ON DELETE CASCADE -> sessions, accounts)
            Guard-->>U: 200 OK
        end
    end
```

#### 3. S3-Compatible Attachment Upload, Read, & Cleanup Flow

```mermaid
flowchart TD
    subgraph UploadPath["Upload & Staging Path"]
        U1["Browser requests upload URL"]
        U2["EntriesController POST entries/attachments/upload-url"]
        U3["S3StorageProvider presign PutObject using S3_PUBLIC_ENDPOINT"]
        U4["PostgresPendingAttachmentRepository create"]
        U5["Browser PUT file directly to S3 presigned URL"]
        U1 --> U2 --> U3 --> U5
        U2 --> U4
    end

    subgraph ReadPath["Entry Read Path"]
        R1["Browser GET entries/:id"]
        R2["EntriesController getEntry"]
        R3["S3StorageProvider presign GetObject from persisted filePath"]
        R4["Browser loads media via S3_PUBLIC_ENDPOINT URL"]
        R1 --> R2 --> R3 --> R4
    end

    subgraph DeletePath["Delete & 2 AM Orphan Cleanup"]
        D1["Entry delete or 2 AM AttachmentCleanupCronService"]
        D2["S3StorageProvider deleteFile using S3_ENDPOINT"]
        D3["S3 DeleteObject (NoSuchKey treated as success)"]
        D1 --> D2 --> D3
    end
```

### Requirements
- **REQ-1 (Better Auth Schema & Migration):** The PostgreSQL schema must include Better Auth's core identity tables (`users`, `sessions`, `accounts`, `verifications` or Better Auth's canonical table definitions) with foreign keys referencing `users(id)` using `ON DELETE CASCADE`, and emit a valid Drizzle SQL migration.
- **REQ-2 (Backend Auth Endpoints & Proxy Compatibility):** The backend must expose Better Auth HTTP endpoints (accessible from the frontend via its `/api/*` proxy) supporting session inspection, sign-out, and Google OAuth sign-in, issuing secure session credentials compatible with browser requests. Email/password authentication must remain disabled.
- **REQ-3 (Global Request Authentication Guard):** All protected backend routes must authenticate incoming requests via Better Auth session validation (accepting session cookies and/or bearer session tokens) and attach `{ uid }` to `request.user` before reaching controllers. Requests without a valid session must receive `401 Unauthorized`, while routes decorated with `@Public()` must bypass auth checks.
- **REQ-4 (Account Deletion via `AuthProvider`):** `AccountService.wipeUserData(uid)` must continue to delete entries, vectors, and the user row, and the `AuthProvider` implementation must revoke any active Better Auth sessions and remove auth/account records for `uid` without calling Firebase.
- **REQ-5 (PostgreSQL User Enumeration for Cron & Scripts):** `HabitMemoryCronService` and `scripts/force-habit-generation.ts` must retrieve active users directly from the PostgreSQL `users` table rather than Firebase Auth.
- **REQ-6 (Frontend Auth Flows):** The frontend must use Better Auth client APIs instead of `firebase/auth` for:
  - Login UI (`apps/frontend/src/app/login/page.tsx`) and post-login redirect.
  - Route protection (`apps/frontend/src/components/AuthGuard.tsx`) redirecting unauthenticated visitors to `/login`.
  - Authenticated API calls (`apps/frontend/src/lib/apiClient.ts`) forwarding session credentials automatically without requiring a Firebase ID token.
  - Profile display, sign-out, and account deletion on the home and settings pages (`apps/frontend/src/app/page.tsx`, `apps/frontend/src/app/settings/page.tsx`).
- **REQ-7 (S3-Compatible `StorageProvider`):** A new `StorageProvider` implementation must support any S3-compatible object store (including Docker-hosted S3 servers such as MinIO/Garage/SeaweedFS and cloud S3/R2/B2) using environment configuration (`S3_ENDPOINT`, optional `S3_PUBLIC_ENDPOINT` defaulting to `S3_ENDPOINT`, region, bucket, access key, secret key, and path-style addressing), implementing:
  - `generateUploadUrl(uid, contentType, extension)`: returns a time-limited presigned `PUT` URL signed against `S3_PUBLIC_ENDPOINT`, `filePath` (`users/{uid}/attachments/{uuid}.{extension}`), `fileId`, and `publicUrl`.
  - `getSignedReadUrl(filePath)`: returns a time-limited presigned `GET` URL signed against `S3_PUBLIC_ENDPOINT` for reading private attachments.
  - `deleteFile(filePath)`: removes the object at `filePath` via `S3_ENDPOINT` if present without failing when the object is already missing.
  - Fails closed outside `development`/`test` when required storage configuration is missing.
- **REQ-8 (Attachment Signed-URL Resolution):** `EntriesController` must resolve attachment read URLs through `StorageProvider.getSignedReadUrl(filePath)` using persisted `filePath` values without relying on `storage.googleapis.com` URL parsing.
- **REQ-9 (Complete Firebase Removal & Verification Parity):** All `firebase` and `firebase-admin` packages, Firebase config/guard/provider files, Firebase test mocks, and `FIREBASE_*` / `NEXT_PUBLIC_FIREBASE_*` environment placeholders must be removed. Full monorepo builds (`npm run build:all` or `npm run build` + frontend build), TypeScript checks (`npx tsc --noEmit`), and backend + frontend test suites must pass with zero remaining Firebase references.

### Acceptance Criteria
- **REQ-1:** Drizzle generates migration DDL creating Better Auth's supporting tables with cascade foreign keys to `users(id)` and zero schema errors.
- **REQ-2 & REQ-3:** An unauthenticated request to a protected endpoint (e.g., `GET /entries`) returns `401 Unauthorized`; an authenticated Better Auth request succeeds with `req.user.uid` matching `users.id`; `@Public()` endpoints (`/health`, `/cron/*`, and Better Auth routes) remain reachable without a user session.
- **REQ-4:** Calling `AccountService.wipeUserData(uid)` cascades deletion across entries, embeddings, sessions, auth accounts, and `users` cleanly.
- **REQ-5:** Running the habit-memory cron job or `scripts/force-habit-generation.ts` iterates over users queried from PostgreSQL `users` without any Firebase dependency.
- **REQ-6:** Visiting protected frontend pages while signed out redirects to `/login`; signing in grants access and allows `apiClient` requests, sign-out, and account deletion to complete end-to-end.
- **REQ-7 & REQ-8:** Requesting an upload URL returns a valid S3 presigned `PUT` URL scoped under `users/{uid}/attachments/`; reading an entry hydrates attachment URLs via presigned `GET` URLs; orphan cleanup and attachment deletion call `deleteFile` cleanly without errors on missing keys.
- **REQ-9:** Codebase scan finds zero `firebase` / `firebase-admin` imports or dependencies; backend, package, script, and frontend builds and test suites pass.

### Edge Cases & Failure Modes
- **Expired or Revoked Session:** Requests carrying an invalid, expired, or deleted session token/cookie must be rejected with `401 Unauthorized` on the backend and trigger redirect to `/login` on protected frontend routes.
- **Cross-Origin / Proxy Cookie Forwarding:** Because Next.js proxies `/api/*` to the NestJS backend, auth routes and cookies must work cleanly across the frontend proxy origin (`SameSite`, trusted origins, and `Set-Cookie` forwarding).
- **Missing S3 Configuration:** Missing bucket/endpoint/credentials in production (`NODE_ENV` other than `development`/`test`) must fail fast rather than silently failing on upload/delete; in `development`/`test` without a running Docker S3 container, unit/module tests must run cleanly via mocked S3 clients or DI overrides, and runtime calls fail with an explicit configuration error.
- **Idempotent Object Deletion:** Deleting an already-deleted attachment during entry deletion, account purge, or 2:00 AM orphan cleanup must succeed idempotently without throwing `NoSuchKey`.
- **Attachments Without Legacy GCS URLs:** Entries missing `filePath` (e.g., location attachments or malformed records) must be passed through without invoking `getSignedReadUrl` or assuming `storage.googleapis.com`.
- **Empty `users` Table on Cron Run:** `HabitMemoryCronService` must complete gracefully when zero users exist in PostgreSQL.

### Assumptions & Open Questions
- **Assumption:** The S3-compatible Docker service (e.g., MinIO, Garage, or SeaweedFS) and local PostgreSQL Docker setup will be provisioned in a dedicated subsequent Docker task; Phase 3 delivers the application adapters, configuration contract, and mocked/unit-verified tests ready to plug into that Docker environment.
- **Assumption:** Existing controllers and services continue receiving `req.user.uid` (`{ uid: string }`) so domain services (`EntryService`, `ChatService`, `HabitMemoryService`, `SemanticSearchService`, `AccountService`) require zero business-logic rewrites.
- **Assumption:** Authentication remains Google OAuth only ("Continue with Google"), requiring Google OAuth client credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) rather than Firebase config; email/password and other auth methods are excluded.
- **Assumption:** `S3_PUBLIC_ENDPOINT` is optional and defaults to `S3_ENDPOINT` when unset, allowing Docker deployments to sign browser-facing presigned URLs for a host-reachable address while the backend talks to S3 over the internal Docker network.
- **Open Questions:** None. Google OAuth-only sign-in and optional `S3_PUBLIC_ENDPOINT` are confirmed.

---

## 2. Plan (how)

### Architecture Overview

```mermaid
flowchart LR
    Browser["Next.js Frontend - Better Auth React Client"]
    Proxy["Next.js /api/auth/* & /api/* Rewrite"]
    AuthMount["Express /api/auth/* -> toNodeHandler(auth)"]
    Guard["BetterAuthGuard (Global APP_GUARD)"]
    Ctrl["NestJS Controllers (req.user.uid)"]
    S3Prov["S3StorageProvider (StorageProvider)"]
    PG["PostgreSQL (users, sessions, accounts, verifications)"]
    S3["S3-Compatible Store (Docker MinIO / R2 / S3)"]

    Browser -->|Session Cookie + API requests| Proxy
    Proxy -->|/api/auth/*| AuthMount
    Proxy -->|/api/*| Guard
    AuthMount --> PG
    Guard -->|auth.api.getSession| AuthMount
    Guard -->|req.user = uid| Ctrl
    Ctrl --> S3Prov
    S3Prov -->|S3_ENDPOINT delete| S3
    Browser -.->|S3_PUBLIC_ENDPOINT presigned PUT/GET| S3
```

### Files to Add or Change

- **Better Auth Schema & Drizzle Migration (`packages/common` & `drizzle/`):**
  - `packages/common/src/infrastructure/database/schema.ts`: Add Better Auth core tables `sessions`, `accounts`, and `verifications` (`session`, `account`, `verification` mapped via Drizzle adapter, with `userId` foreign keys referencing `users.id` `ON DELETE CASCADE`) and update `users.emailVerified` to `.notNull().default(false)` plus Drizzle `relations` on `users`, `sessions`, and `accounts`.
  - `drizzle/0002_*.sql`: Generate Drizzle SQL migration via `npx drizzle-kit generate` and verify cascade foreign keys and unique constraints (`sessions.token`).

- **Better Auth Provider, Guard, & S3 Storage Provider (`packages/common`):**
  - `packages/common/src/infrastructure/auth/better-auth.provider.ts` (and `index.ts`):
    - Define DI token `BETTER_AUTH` and `AuthSessionVerifier` contract (`getSessionFromHeaders`, `handler`).
    - Factory initializes `betterAuth(...)` with `drizzleAdapter(db, { provider: 'pg', schema: { ...schema, user: schema.users, session: schema.sessions, account: schema.accounts, verification: schema.verifications } })`, `basePath: '/api/auth'`, `baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3000'`, `trustedOrigins`, `emailAndPassword: { enabled: false }`, and `socialProviders: { google: { clientId, clientSecret } }`.
    - Enforce fail-closed startup check outside `NODE_ENV === 'development' || NODE_ENV === 'test'` when `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, or `GOOGLE_CLIENT_SECRET` are missing; return a safe dev/test configuration warning + lazy proxy or explicit config error when unconfigured in `development`/`test` (using lazy `require()` / dynamic load pattern where needed for Jest CJS compatibility).
  - `packages/common/src/guards/better-auth.guard.ts`:
    - Replace `FirebaseAuthGuard`. Checks `@Public()` metadata via `Reflector`.
    - Resolves session via injected `BETTER_AUTH` / `AuthSessionVerifier` using incoming request headers (forwarding `Cookie` and optional `Authorization` headers), attaches `request.user = { uid: session.user.id }`, and throws `UnauthorizedException` when no valid session exists.
  - `packages/common/src/infrastructure/providers/s3-storage.provider.ts`:
    - Implement `StorageProvider` using `@aws-sdk/client-s3` (`S3Client`, `PutObjectCommand`, `GetObjectCommand`, `DeleteObjectCommand`) and `@aws-sdk/s3-request-presigner` (`getSignedUrl`).
    - Configuration helper reads `S3_ENDPOINT`, optional `S3_PUBLIC_ENDPOINT` (defaults to `S3_ENDPOINT`), `S3_REGION` (defaults to `'us-east-1'`), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_FORCE_PATH_STYLE` (defaults to `'true'` when `S3_ENDPOINT` is set).
    - Enforce fail-closed startup policy outside `NODE_ENV === 'development' || NODE_ENV === 'test'` when required S3 settings (`S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_ENDPOINT` or region) are missing; in `development`/`test`, log warning on boot and throw an explicit configuration error if a storage method is called unconfigured.
    - Maintain an internal `S3Client` (`S3_ENDPOINT`) for `deleteFile` (treating `NoSuchKey` / HTTP 404 as idempotent success) and a presigning `S3Client` (`S3_PUBLIC_ENDPOINT || S3_ENDPOINT`) for `generateUploadUrl` (15m `PutObjectCommand`, 7d `GetObjectCommand` `publicUrl`, key `users/${uid}/attachments/${uuid}.${extension}`) and `getSignedReadUrl` (7d `GetObjectCommand`).
  - `packages/common/src/common.module.ts` & `packages/common/src/index.ts`:
    - Register and export `betterAuthProvider` (`BETTER_AUTH`) and bind `'StorageProvider'` to `S3StorageProvider`.
    - Export `BetterAuthGuard`, `BETTER_AUTH`, and `S3StorageProvider` instead of Firebase equivalents.

- **Backend App Bootstrap & Auth Guard Wiring (`apps/backend`):**
  - `apps/backend/src/bootstrap.ts`:
    - Create Nest app with `{ bodyParser: false }` so Express does not consume request bodies before Better Auth's `toNodeHandler`.
    - Mount Express handler for `/api/auth/*` (delegating to Better Auth's Node handler from `app.get(BETTER_AUTH)`), then register `express.json()` and `express.urlencoded({ extended: true })` before initializing routes.
  - `apps/backend/src/app.module.ts`:
    - Bind `APP_GUARD` to `BetterAuthGuard` instead of `FirebaseAuthGuard`.

- **Account Deletion (`packages/account`):**
  - `packages/account/src/infrastructure/providers/better-auth-account.provider.ts`:
    - Implement `AuthProvider` (`deleteAccount(uid)`), injecting `DATABASE_CONNECTION` and deleting active rows in `sessions` and `accounts` where `userId = uid`.
  - `packages/account/src/infrastructure/providers/index.ts` & `packages/account/src/account.module.ts`:
    - Export and bind `'AuthProvider'` to `BetterAuthAccountProvider`.

- **Entries Controller URL Cleanup (`packages/entries`):**
  - `packages/entries/src/presentation/controllers/entries.controller.ts`:
    - In `getEntry`, remove legacy `storage.googleapis.com` string-splitting fallback and sign attachment read URLs strictly from persisted `filePath`.

- **Cron Job & Maintenance Script User Enumeration (`packages/habit-memory` & `scripts/`):**
  - `packages/habit-memory/src/infrastructure/jobs/habit-memory.cron.ts`:
    - Inject `DATABASE_CONNECTION` (`DrizzleDatabase`), query `users.id` from PostgreSQL `users`, and remove `firebase-admin/auth` import.
  - `packages/habit-memory/src/habit-memory.module.ts`:
    - Import `CommonModule` and update `HabitMemoryCronService` provider wiring if needed.
  - `scripts/force-habit-generation.ts`:
    - Remove `firebase-admin/auth` and `initializeFirebaseAdmin()`, listing users solely from PostgreSQL `users`.

- **Frontend Auth Migration (`apps/frontend`):**
  - `apps/frontend/next.config.ts`:
    - Add explicit rewrite `{ source: '/api/auth/:path*', destination: '${backendUrl}/api/auth/:path*' }` *before* `{ source: '/api/:path*', destination: '${backendUrl}/:path*' }` so `/api/auth/*` preserves the `/api/auth` prefix required by Better Auth.
  - `apps/frontend/src/lib/auth-client.ts` (replaces `lib/firebase.ts`):
    - Initialize `createAuthClient` from `better-auth/react` pointing at `${window.location.origin}/api/auth` (or relative `/api/auth` baseURL on browser / `NEXT_PUBLIC_APP_URL` fallback).
  - `apps/frontend/src/components/AuthGuard.tsx`:
    - Use `authClient.useSession()` to gate protected routes and redirect to `/login` when unauthenticated (rendering `null` while `isPending` or unauthenticated).
  - `apps/frontend/src/lib/apiClient.ts`:
    - Remove `firebase/auth` `getAuth()` / `getIdToken()`; pass `credentials: 'include'` on `fetch` so HTTP-only Better Auth session cookies flow through `/api/*`, throwing on `401` / `!response.ok`.
  - `apps/frontend/src/app/login/page.tsx`:
    - Keep the existing editorial layout and "Continue with Google" button; trigger `authClient.signIn.social({ provider: 'google', callbackURL: '/' })` and display error alert on failure.
  - `apps/frontend/src/app/page.tsx` & `apps/frontend/src/app/settings/page.tsx`:
    - Replace `firebase/auth` `onAuthStateChanged` / `signOut` with `authClient.useSession()` (`session?.user`) and `authClient.signOut()`.

- **Legacy Firebase Teardown & Dependencies (`package.json`, `apps/frontend/package.json`, env examples, test setups):**
  - Delete:
    - `packages/common/src/guards/firebase-auth.guard.ts`
    - `packages/common/src/infrastructure/providers/firebase-storage.provider.ts`
    - `packages/common/src/infrastructure/firebase/firebase.config.ts`
    - `packages/account/src/infrastructure/providers/firebase-auth.provider.ts`
    - `apps/frontend/src/lib/firebase.ts`
    - Obsolete Firebase unit test files (`firebase-auth.guard.spec.ts`, `firebase-storage.provider.spec.ts`, `firebase.config.spec.ts`, `firebase-auth.provider.spec.ts`).
  - Remove `firebase-admin` from root `package.json` and `firebase` from `apps/frontend/package.json`; add `better-auth`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` to root `package.json` (and `better-auth` to `apps/frontend/package.json` or shared workspace).
  - Update `.env.example` and `apps/frontend/.env.local.example` with `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, and remove `FIREBASE_*` / `NEXT_PUBLIC_FIREBASE_*` / `GOOGLE_APPLICATION_CREDENTIALS` placeholders.
  - Clean obsolete `firebase-admin/*` / `firebase/*` mocks across `packages/*/test/setup.ts`, `apps/backend/test/setup.ts`, and `apps/frontend/jest.setup.ts`.

### Data Models, Interfaces, and Contracts
- `StorageProvider` (`packages/common/src/interfaces/storage-provider.interface.ts`) remains unchanged.
- `AuthProvider` (`packages/account/src/interfaces/auth-provider.interface.ts`) remains unchanged (`deleteAccount(uid): Promise<void>`).
- `users` table keeps its existing `id`, `email`, `name`, `image`, `emailVerified`, `createdAt`, `updatedAt` columns so all foreign keys (`entries`, `entry_photos`, `entry_voices`, `entry_locations`, `pending_attachments`, `chat_messages`, `habit_memories`, `entry_embeddings`) remain intact.
- Controllers continue accessing `req.user.uid` (`{ uid: string }`) populated by `BetterAuthGuard`.

### Dependencies
- **Root `package.json`:** Add `better-auth`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`; remove `firebase-admin`.
- **Frontend `apps/frontend/package.json`:** Add `better-auth`; remove `firebase`.
- **Justification:** Better Auth is the target application-owned auth framework specified across Phases 1–3; AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) is the standard minimal S3 client supporting Docker S3 servers (MinIO/Garage/SeaweedFS) and cloud S3/R2/B2 with v4 presigned URLs.

### Risks & Trade-offs
- **Risk:** `better-auth` ships ESM modules that can fail under Jest's CommonJS `ts-jest` transform across workspace packages (similar to `postgres` in Phase 1).
  - **Mitigation:** Load `better-auth` lazily inside `betterAuthProvider.useFactory` (keeping `import type` at top level) or inject a lightweight `AuthSessionVerifier` abstraction so downstream package unit/module tests never execute raw ESM imports during Jest startup.
- **Risk:** Express body parsing (`express.json()`) running before Better Auth's `toNodeHandler` hangs `/api/auth/*` POST requests.
  - **Mitigation:** Bootstrap NestJS with `{ bodyParser: false }`, mount `/api/auth/*` handler first in `bootstrap.ts`, and apply `express.json()` / `express.urlencoded()` afterward; verify via `bootstrap`/`main` integration tests.
- **Risk:** Next.js `/api/:path*` rewrite strips `/api` by default, breaking Better Auth's `/api/auth/*` basePath and Google OAuth callback URLs.
  - **Mitigation:** Add an explicit `/api/auth/:path*` -> `${backendUrl}/api/auth/:path*` rewrite rule before `/api/:path*` in `apps/frontend/next.config.ts`.
- **Risk:** No running Docker PostgreSQL or MinIO container exists during Phase 3 verification.
  - **Mitigation:** Verify Drizzle DDL generation, full monorepo builds, Jest unit + NestJS module integration suites (with mocked Drizzle/S3/Better Auth clients), and frontend Jest suites; record live Docker PostgreSQL + MinIO E2E verification as an explicit follow-up in Spec Memory for the Docker setup task.

### Test Strategy
- **REQ-1 (Schema & DDL):** Build `@journ/common`, run `npx drizzle-kit generate`, and inspect `drizzle/0002_*.sql` for `sessions`, `accounts`, `verifications` tables and `ON DELETE cascade` FKs referencing `users(id)`.
- **REQ-2, REQ-3 (`better-auth.guard.spec.ts`, `better-auth.provider.spec.ts`, `app.module.spec.ts`, `main.spec.ts`):**
  - Guard unit tests: `@Public()` bypasses session check; missing/invalid session throws `UnauthorizedException`; valid session attaches `req.user = { uid }`.
  - Provider unit tests: fail-closed check in production when `BETTER_AUTH_SECRET` or Google OAuth credentials are missing; clean initialization with mocked DB/config.
  - `apps/backend/test/app.module.spec.ts` & `main.spec.ts`: verifies `BetterAuthGuard` is bound to `APP_GUARD`, `/api/auth/*` mounts before JSON body parsing, and protected routes reject unauthenticated requests.
- **REQ-4 (`better-auth-account.provider.spec.ts`, `account.service.spec.ts`, `account.module.spec.ts`):**
  - Verifies `BetterAuthAccountProvider.deleteAccount(uid)` deletes rows in `sessions` and `accounts` scoped to `userId = uid` and integrates cleanly with `AccountService.wipeUserData`.
- **REQ-5 (`habit-memory.cron.spec.ts`, `habit-memory.module.spec.ts`, `npx tsc --noEmit`):**
  - Verifies `HabitMemoryCronService` queries `users` from PostgreSQL and handles empty user lists and per-user errors gracefully; verifies `scripts/force-habit-generation.ts` typechecks without Firebase.
- **REQ-6 (Frontend Jest tests: `AuthGuard.test.tsx`, `login/page.test.tsx`, `apiClient.test.ts`, `settings/page.test.tsx`, `page.test.tsx`):**
  - Verifies `AuthGuard` redirects unauthenticated users to `/login` and renders children when session exists.
  - Verifies login page invokes `authClient.signIn.social({ provider: 'google', callbackURL: '/' })` and displays auth errors.
  - Verifies `apiClient` sends `credentials: 'include'` without Firebase tokens and throws on error responses.
  - Verifies `settings` sign-out and account deletion call `authClient.signOut()` and `DELETE /api/account`.
- **REQ-7, REQ-8 (`s3-storage.provider.spec.ts`, `entries.controller.spec.ts`, `attachment-cleanup-cron.service.spec.ts`, `common.module.spec.ts`):**
  - `S3StorageProvider` unit tests (mocked `S3Client` + `getSignedUrl`): verifies `S3_ENDPOINT` vs `S3_PUBLIC_ENDPOINT` separation, path-style config, `PutObjectCommand` / `GetObjectCommand` key & expiry, idempotent `DeleteObjectCommand` on `NoSuchKey`/404, and fail-closed missing-config behavior.
  - `EntriesController` tests verify signed read URLs use persisted `filePath` without `storage.googleapis.com` heuristics.
- **REQ-9 (Monorepo Teardown & Parity):**
  - Codebase scan confirming zero remaining `firebase`, `firebase-admin`, `FirebaseAuthGuard`, `FirebaseAuthProvider`, `FirebaseStorageProvider`, or `FIREBASE_` references.
  - Full `npm run build:all`, `npx tsc --noEmit`, and `npm run test:all` passing cleanly.

---

## 3. Tasks
- [x] 1. Extend Drizzle PostgreSQL schema with Better Auth tables (`sessions`, `accounts`, `verifications`) and generate migration DDL (`REQ-1`).  
      *Done when:* `packages/common/src/infrastructure/database/schema.ts` defines the Better Auth tables + relations with `ON DELETE CASCADE` to `users.id`, `@journ/common` builds cleanly, and `npx drizzle-kit generate` emits valid SQL DDL.
- [x] 2. Implement Better Auth provider and `BetterAuthGuard` in `@journ/common` (`REQ-2`, `REQ-3`).  
      *Done when:* `better-auth.provider.ts` and `better-auth.guard.ts` are implemented, exported from `@journ/common`, and `better-auth.provider.spec.ts` + `better-auth.guard.spec.ts` pass all unit tests.
- [x] 3. Implement `S3StorageProvider` in `@journ/common` and bind `StorageProvider` + `BETTER_AUTH` in `CommonModule` (`REQ-7`).  
      *Done when:* `s3-storage.provider.ts` implements `StorageProvider` with `S3_ENDPOINT`, optional `S3_PUBLIC_ENDPOINT`, fail-closed config validation, and idempotent delete; `s3-storage.provider.spec.ts` and `common.module.spec.ts` pass.
- [x] 4. Mount Better Auth handler in `@journ/backend` (`bootstrap.ts` & `app.module.ts`) and bind `BetterAuthGuard` (`REQ-2`, `REQ-3`).  
      *Done when:* `createApp()` disables default body parser before mounting `/api/auth/*`, re-attaches JSON/urlencoded parsers for controllers, binds `APP_GUARD` to `BetterAuthGuard`, and `app.module.spec.ts` + `main.spec.ts` pass.
- [x] 5. Implement `BetterAuthAccountProvider` in `@journ/account` (`REQ-4`).  
      *Done when:* `AccountModule` binds `'AuthProvider'` to `BetterAuthAccountProvider`, deleting user sessions/accounts in PostgreSQL, and `better-auth-account.provider.spec.ts` + `account.module.spec.ts` pass.
- [x] 6. Update `EntriesController` attachment URL resolution and migrate `HabitMemoryCronService` + `scripts/force-habit-generation.ts` to PostgreSQL `users` (`REQ-5`, `REQ-8`).  
      *Done when:* `EntriesController.getEntry` uses persisted `filePath` without `storage.googleapis.com` fallback, `HabitMemoryCronService` and `force-habit-generation.ts` query PostgreSQL `users`, and `entries.controller.spec.ts`, `habit-memory.cron.spec.ts`, `habit-memory.module.spec.ts`, and `npx tsc --noEmit` pass.
- [x] 7. Migrate `@journ/frontend` authentication and `/api/auth/*` rewrite to Better Auth (`REQ-6`).  
      *Done when:* `next.config.ts` preserves `/api/auth/:path*`, `auth-client.ts`, `AuthGuard.tsx`, `apiClient.ts`, `login/page.tsx`, `page.tsx`, and `settings/page.tsx` use Better Auth Google OAuth + session cookies, and `npm run test:frontend` + `npm run build:frontend` pass.
- [x] 8. Remove all legacy Firebase files, packages, env placeholders, and test mocks across the monorepo and verify full parity (`REQ-9`).  
      *Done when:* Zero `firebase` / `firebase-admin` / `Firebase*` references remain in source, package manifests, or tests; `npm run build:all`, `npx tsc --noEmit`, and `npm run test:all` pass with 0 errors.
