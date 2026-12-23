# Multi-Provider AI Architecture — Spec Memory

## 1. Summary of steps
- Added `"activeProvider": "gemini"` to `config/ai.config.json`.
- Updated `packages/common/src/infrastructure/config/ai-config.ts` to export `SUPPORTED_AI_PROVIDERS` and `AIProviderName`, add `activeProvider` to `AIConfig`, and fail fast in `validateAIConfig()` when `activeProvider` is missing or unsupported.
- Created `packages/common/src/infrastructure/providers/openrouter-ai.provider.ts` implementing all 7 `AIProvider` methods using Node's built-in `fetch` and `AbortSignal.timeout`, reusing `resolveTaskConfig`, `renderPromptTemplate`, and `shouldSummarize`.
- Created `packages/common/src/infrastructure/providers/ai-provider.factory.ts` with a typed `Record<AIProviderName, ...>` registry that lazily constructs only the active provider and fails fast if `OPENROUTER_API_KEY` is missing or blank when `activeProvider` is `"openrouter"`.
- Updated `packages/common/src/common.module.ts` to bind `'AIProvider'` via `useFactory` calling `createAIProvider({ aiConfig, genAiClient })`. Left `packages/common/src/infrastructure/providers/gemini-ai.provider.ts` and `'GENAI_CLIENT'` unchanged.
- Updated `.env.example` (leaving `.env` untouched) with `OPENROUTER_API_KEY`, optional `OPENROUTER_BASE_URL`, `OPENROUTER_MODEL`, and `OPENROUTER_CHAT_TURN_MODEL`, and updated the `GEMINI_API_KEY` comment to note it is required for embeddings (`gemini-embedding-2:768`) and reused for AI generation services when `activeProvider` is `"gemini"`.
- Updated `packages/common/test/infrastructure/config/ai-config.spec.ts` and `packages/common/test/infrastructure/providers/gemini-ai.provider.spec.ts` (added `activeProvider: 'gemini'` to the test fixture only), and added `packages/common/test/infrastructure/providers/openrouter-ai.provider.spec.ts` and `packages/common/test/infrastructure/providers/ai-provider.factory.spec.ts`.

## 2. Decisions & rationale
- Used a typed `Record<AIProviderName, factory>` map in `ai-provider.factory.ts` so TypeScript enforces exhaustiveness whenever a new provider is added to `SUPPORTED_AI_PROVIDERS`.
- Used built-in `fetch` and `AbortSignal.timeout` inside `OpenRouterAIProvider` so no new runtime dependency was added (`REQ-10`).
- Left `'GENAI_CLIENT'` wired in `CommonModule` because `PgVectorSearchProvider` (`packages/entries/src/infrastructure/providers/pg-vector-search.provider.ts`) depends on it directly for `gemini-embedding-2:768` embeddings.
- Kept `.env` untouched and documented OpenRouter and Gemini embedding usage in `.env.example` only per user direction.

## 3. Deviations from the spec
None.

## 4. Verification evidence
- `npm run build -w @journ/common` — exited 0.
- `npm test -w @journ/common` — exited 0 (Test Suites: 13 passed, 13 total; Tests: 77 passed, 77 total).
- `npm test -w @journ/backend` — exited 0 (Test Suites: 3 passed, 3 total; Tests: 9 passed, 9 total).

## 5. Failures & dead ends
None.
