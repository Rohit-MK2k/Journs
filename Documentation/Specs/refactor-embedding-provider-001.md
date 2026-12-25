# Separate Embedding Generation from pgvector Storage
- Status: Implemented
- Created: 2026-12-25
- Updated: 2026-12-26 (implemented and verified)

## 1. Spec

### Goal & Context
`PgVectorSearchProvider` currently handles two unrelated responsibilities: storing/querying vectors in PostgreSQL (`pgvector`) and calling the Gemini SDK directly to generate text embeddings.

Separating embedding generation behind its own contract and adapter restores single responsibility, removes direct Gemini SDK coupling from the vector store, and prepares the codebase for future multi-provider embedding support and migration guards without changing runtime behavior today.

### Scope

**In scope:**
- Defining an abstract embedding provider contract that exposes text-to-vector embedding generation and the active canonical embedding model identifier.
- Moving the existing Gemini embedding logic (`gemini-embedding-2:768`, 768 dimensions) out of `PgVectorSearchProvider` into a dedicated Gemini embedding provider implementation.
- Updating `PgVectorSearchProvider` to depend only on the abstract embedding provider contract and the database connection — no direct Gemini SDK dependency.
- Preserving exact runtime behavior for indexing, deleting, purging, and semantic search.
- Preserving compatibility with the existing re-indexing script (`scripts/reindex-entries.ts`).
- Updating unit tests for the vector search provider and adding unit tests for the Gemini embedding provider.
- Adding a Jest live smoke test for the embedding provider (excluded from `npm test`, runnable on demand via a dedicated command).

**Explicitly out of scope:**
- Adding a second embedding provider (e.g., OpenAI or OpenRouter).
- Adding an embedding provider selector to `config/ai.config.json`.
- Changing the canonical embedding model (`gemini-embedding-2:768`) or vector dimensions (`768`).
- Adding a startup migration / model-mismatch guard.
- Changing database schemas, indexes, or stored `entry_embeddings` rows.
- Modifying `GeminiAIProvider`, `OpenRouterAIProvider`, or any AI generation task.

### Requirements

- **REQ-1 (Abstract embedding contract):** The system MUST define an abstract embedding provider contract exposing the active canonical model identifier and a method to generate a numeric embedding vector for a given text input.
- **REQ-2 (Dedicated Gemini embedding adapter):** The existing Gemini embedding logic (`gemini-embedding-2:768` model lookup, `outputDimensionality: 768`, and safe empty-vector fallback on API error) MUST move into its own Gemini embedding provider implementation fulfilling the new contract.
- **REQ-3 (Decoupled vector search provider):** `PgVectorSearchProvider` MUST depend on the abstract embedding provider contract instead of the Gemini SDK client, and MUST read the model tag stored/queried in `entry_embeddings` from that contract.
- **REQ-4 (No behavior change):** Indexing empty text, upserting embeddings with `entry_id` / `user_id` / `model` / `embedding`, removing single or all user embeddings, skipping semantic search on empty query or empty query embedding, and filtering search results by `(userId, model)` MUST behave identically to before.
- **REQ-5 (Re-index script compatibility):** `scripts/reindex-entries.ts` MUST continue to work with the separated embedding provider and vector store.
- **REQ-6 (Testability against the contract):** Unit tests for `PgVectorSearchProvider` MUST exercise it using a fake/mocked embedding provider contract rather than a Gemini SDK client, and the Gemini embedding provider MUST have its own focused unit tests.
- **REQ-7 (Backward-compatible exports):** Any existing public identifiers imported by consumers or tests (`CANONICAL_EMBEDDING_MODEL`, `resolveEmbeddingModelConfig`) MUST continue to be exported cleanly or updated across all internal callers in the same refactor.
- **REQ-8 (No new dependencies):** The refactor MUST NOT add any new runtime or dev dependencies.
- **REQ-9 (Embedding smoke test):** A Jest live smoke test suite MUST exercise the embedding provider against real API credentials via a dedicated on-demand command (excluded from `npm test`), verifying that valid text returns a numeric vector of the expected length (`768`) with finite values, and exiting non-zero on failure.

### Embedding Smoke Test Cases

| ID | Check | Input | Expected Outcome |
| --- | --- | --- | --- |
| `ETC-1` | `canonicalModel` | — | Equals `'gemini-embedding-2:768'`. |
| `ETC-2` | `embed` (valid text) | Static journal entry text | Returns a non-empty array of length `768` containing only finite numbers. |

### Acceptance Criteria

- **REQ-1 / REQ-2:** An abstract embedding contract and a Gemini implementation exist separately from `PgVectorSearchProvider`, preserving `gemini-embedding-2:768` and returning `[]` on upstream embedding errors.
- **REQ-3:** `PgVectorSearchProvider` has zero imports or constructor dependencies on `@google/genai` or `'GENAI_CLIENT'`.
- **REQ-4:** All existing vector search behaviors (empty text/query skips, upsert, remove, removeAll, model-scoped cosine similarity search) pass unchanged.
- **REQ-5:** `scripts/reindex-entries.ts` compiles cleanly against the updated constructor dependencies.
- **REQ-6:** Unit tests verify `PgVectorSearchProvider` with a mocked embedding contract and verify the Gemini embedding adapter independently.
- **REQ-7 / REQ-8:** Affected packages and backend build and pass all unit tests with no new dependencies in any `package.json`.
- **REQ-9:** `npm test` does not execute the embedding smoke test; running the dedicated embedding smoke test command executes `ETC-1` and `ETC-2` against live credentials and exits non-zero on failure.

### Edge Cases & Failure Modes

- **Embedding generation fails or returns empty vector:** Preserves existing behavior — Gemini embedding adapter logs the error and returns `[]`; `PgVectorSearchProvider` skips indexing or returns `[]` for semantic search.
- **Unsupported canonical embedding model string:** Fails fast with a descriptive error naming the unsupported model (preserving existing `resolveEmbeddingModelConfig` behavior).
- **Empty or whitespace-only entry text / search query:** Still skipped inside `PgVectorSearchProvider` before calling the embedding provider.

### Assumptions & Open Questions

- **Assumption:** Both the abstract embedding provider contract and the Gemini embedding adapter live in `@journ/common` (matching `AIProvider` and `StorageProvider`).
- **Assumption:** The Gemini embedding adapter remains wired to the existing `'GENAI_CLIENT'` provider for now so `GEMINI_API_KEY` behavior and embeddings stay unchanged.

## 2. Plan

### Files & Components

| File | Action | Reason |
| --- | --- | --- |
| `packages/common/src/interfaces/embedding-provider.interface.ts` | Create | Define `EmbeddingProvider` contract (`canonicalModel`, `embed(text)`) (`REQ-1`). |
| `packages/common/src/interfaces/index.ts` | Edit | Re-export `embedding-provider.interface` (`REQ-1`, `REQ-7`). |
| `packages/common/src/infrastructure/providers/gemini-embedding.provider.ts` | Create | Move `CANONICAL_EMBEDDING_MODEL`, `EMBEDDING_MODEL_REGISTRY`, `resolveEmbeddingModelConfig`, and `GeminiEmbeddingProvider` (`@Inject('GENAI_CLIENT')`) out of `PgVectorSearchProvider` (`REQ-2`, `REQ-7`). |
| `packages/common/src/index.ts` | Edit | Re-export `./infrastructure/providers/gemini-embedding.provider` (`REQ-7`). |
| `packages/common/src/common.module.ts` | Edit | Register and export `{ provide: 'EmbeddingProvider', useClass: GeminiEmbeddingProvider }` (`REQ-2`, `REQ-3`). |
| `packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts` | Edit | Remove `@google/genai` import, model registry, and `embedText()`. Inject `'EmbeddingProvider'` and use `this.embeddingProvider.embed(...)` and `this.embeddingProvider.canonicalModel`. Re-export `CANONICAL_EMBEDDING_MODEL` and `resolveEmbeddingModelConfig` from `@journ/common` for backward compatibility (`REQ-3`, `REQ-4`, `REQ-7`). |
| `scripts/reindex-entries.ts` | Edit | Construct `new GeminiEmbeddingProvider(ai)` and pass it to `new PgVectorSearchProvider(embeddingProvider, db)` (`REQ-5`). |
| `packages/common/test/infrastructure/providers/gemini-embedding.provider.spec.ts` | Create | Unit tests for `GeminiEmbeddingProvider` (`canonicalModel`, `embed`, empty response, API error fallback) and `resolveEmbeddingModelConfig` (`REQ-2`, `REQ-6`). |
| `packages/common/test/common.module.spec.ts` | Edit | Assert `moduleRef.get('EmbeddingProvider')` resolves to `GeminiEmbeddingProvider` (`REQ-6`). |
| `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts` | Edit | Replace mocked `GoogleGenAI` client with a mocked `EmbeddingProvider` (`REQ-6`). Move `resolveEmbeddingModelConfig` tests to `gemini-embedding.provider.spec.ts`. |
| `packages/common/test/infrastructure/providers/embedding-provider.smoke.test.ts` | Create | Live Jest smoke test implementing `ETC-1` and `ETC-2` using `dotenv`, picked up by existing `packages/common/jest.smoke.config.js` (`REQ-9`). |
| `package.json` | Edit | Add `"smoke:embedding": "jest --config packages/common/jest.smoke.config.js --runInBand embedding-provider.smoke.test.ts"` so embedding smoke tests can run independently of AI generation smoke tests (`REQ-9`). |

### Data Models, Interfaces & Contracts

```ts
// packages/common/src/interfaces/embedding-provider.interface.ts
export interface EmbeddingProvider {
  readonly canonicalModel: string;
  embed(text: string): Promise<number[]>;
}
```

### Dependencies

None (`REQ-8`). Reuses existing `@google/genai`, `jest`, `ts-jest`, and `dotenv`.

### Risks & Trade-offs

- **Re-exporting helpers in `pg-vector-search.provider.ts`:** Avoids breaking any external/future import while moving ownership to `@journ/common`.
- **Single-model registry stays in `GeminiEmbeddingProvider`:** Adding OpenAI/OpenRouter embeddings and migration guards remain separate follow-up specs.

### Test Strategy

| Requirement / Case | Covered By |
| --- | --- |
| `REQ-1`, `REQ-2` | `packages/common/test/infrastructure/providers/gemini-embedding.provider.spec.ts` |
| `REQ-3`, `REQ-4`, `REQ-6` | `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts`, `packages/common/test/common.module.spec.ts` |
| `REQ-5` | `npm run build` / TypeScript check covering `scripts/reindex-entries.ts` |
| `REQ-7`, `REQ-8` | Full `@journ/common` and `@journ/entries` builds and unit tests; no new dependencies |
| `REQ-9`, `ETC-1`, `ETC-2` | `npm test -w @journ/common` ignores `*.smoke.test.ts`; `npm run smoke:embedding` executes `ETC-1` and `ETC-2` |

## 3. Tasks

- [x] **Task 1 (`REQ-1`, `REQ-2`, `REQ-7`):** Create `packages/common/src/interfaces/embedding-provider.interface.ts` (exported from `interfaces/index.ts`) and `packages/common/src/infrastructure/providers/gemini-embedding.provider.ts` (exported from `packages/common/src/index.ts`). Register and export `'EmbeddingProvider'` in `packages/common/src/common.module.ts`.
  - Done when: `npm run build -w @journ/common` succeeds.
- [x] **Task 2 (`REQ-3`, `REQ-4`, `REQ-5`, `REQ-7`):** Update `packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts` to inject `'EmbeddingProvider'` (zero `@google/genai` coupling) and re-export `CANONICAL_EMBEDDING_MODEL` / `resolveEmbeddingModelConfig` from `@journ/common`. Update `scripts/reindex-entries.ts` to instantiate `GeminiEmbeddingProvider`.
  - Done when: `npm run build -w @journ/entries` succeeds and `npx tsc --noEmit scripts/reindex-entries.ts` (or equivalent check) passes.
- [x] **Task 3 (`REQ-2`, `REQ-6`):** Create `packages/common/test/infrastructure/providers/gemini-embedding.provider.spec.ts`, update `packages/common/test/common.module.spec.ts`, and update `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts` to mock `EmbeddingProvider`.
  - Done when: `npm test -w @journ/common` and `npm test -w @journ/entries` pass.
- [x] **Task 4 (`REQ-9`):** Create `packages/common/test/infrastructure/providers/embedding-provider.smoke.test.ts` implementing `ETC-1` and `ETC-2`, and add `"smoke:embedding"` to root `package.json`.
  - Done when: `npm test -w @journ/common` still ignores `*.smoke.test.ts` and `npm run smoke:embedding` runs cleanly (reporting live result).
- [x] **Task 5 (`REQ-1`–`REQ-9`):** Run `npm run build -w @journ/common`, `npm run build -w @journ/entries`, `npm test -w @journ/common`, `npm test -w @journ/entries`, and `npm test -w @journ/backend`, and record Spec memory.
  - Done when: All build and unit test commands exit 0 and live smoke test output is recorded honestly.
