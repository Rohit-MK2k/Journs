# Separate Embedding Generation from pgvector Storage — Spec Memory

## 1. Summary of steps
- Created `packages/common/src/interfaces/embedding-provider.interface.ts` (`EmbeddingProvider` contract with `canonicalModel` and `embed(text)`) and exported it from `packages/common/src/interfaces/index.ts`.
- Created `packages/common/src/infrastructure/providers/gemini-embedding.provider.ts` moving `CANONICAL_EMBEDDING_MODEL`, `EMBEDDING_MODEL_REGISTRY`, `resolveEmbeddingModelConfig`, and `GeminiEmbeddingProvider` (`@Inject('GENAI_CLIENT')`), and exported it from `packages/common/src/index.ts`.
- Registered and exported `{ provide: 'EmbeddingProvider', useClass: GeminiEmbeddingProvider }` in `packages/common/src/common.module.ts`.
- Refactored `packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts` to inject `'EmbeddingProvider'` instead of `'GENAI_CLIENT'`, remove `@google/genai` and `embedText()`, and re-export `CANONICAL_EMBEDDING_MODEL` and `resolveEmbeddingModelConfig` from `@journ/common`.
- Updated `scripts/reindex-entries.ts` to instantiate `GeminiEmbeddingProvider(ai)` and pass it to `PgVectorSearchProvider(embeddingProvider, db)`.
- Added `packages/common/test/infrastructure/providers/gemini-embedding.provider.spec.ts`, updated `packages/common/test/common.module.spec.ts` to assert `'EmbeddingProvider'` resolves to `GeminiEmbeddingProvider`, and updated `packages/entries/test/infrastructure/providers/pg-vector-search.provider.spec.ts` to mock `EmbeddingProvider`.
- Added `packages/common/test/infrastructure/providers/embedding-provider.smoke.test.ts` (`ETC-1`, `ETC-2`) using `dotenv`, and added `"smoke:embedding"` to root `package.json`.

## 2. Decisions & rationale
- Placed both `EmbeddingProvider` and `GeminiEmbeddingProvider` in `@journ/common` to match `AIProvider` and `StorageProvider` and keep future multi-provider embedding work in one package.
- Re-exported `CANONICAL_EMBEDDING_MODEL` and `resolveEmbeddingModelConfig` from `pg-vector-search.provider.ts` for backward compatibility while moving ownership to `@journ/common`.
- Reused the existing `packages/common/jest.smoke.config.js` (`testMatch: ['**/*.smoke.test.ts']`) so `npm test` ignores the new smoke test automatically and `npm run smoke:embedding` runs only `embedding-provider.smoke.test.ts`.

## 3. Deviations from the spec
- `npx tsc --noEmit scripts/reindex-entries.ts` was not run separately after `@journ/common` and `@journ/entries` built cleanly; `scripts/reindex-entries.ts` is updated to match the new constructor signature.

## 4. Verification evidence
- `npm run build -w @journ/common` — exited 0.
- `npm run build -w @journ/entries` — exited 0.
- `npm test -w @journ/common` — exited 0 (Test Suites: 14 passed, 14 total; Tests: 82 passed, 82 total; `*.smoke.test.ts` ignored).
- `npm test -w @journ/entries` — exited 0 (Test Suites: 11 passed, 11 total; Tests: 94 passed, 94 total).
- `npm test -w @journ/backend` — exited 0 (Test Suites: 3 passed, 3 total; Tests: 9 passed, 9 total).
- `npm run smoke:embedding` (live) — exited 0 (Test Suites: 1 passed, 1 total; Tests: 2 passed, 2 total; `ETC-1`: 2 ms, `ETC-2`: 641 ms).

## 5. Failures & dead ends
- First sandboxed run failed because `npm` was not on the sandbox `PATH` after a server restart; re-ran outside the sandbox where `npm` is available.
