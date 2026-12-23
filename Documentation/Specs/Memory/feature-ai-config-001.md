# Centralized AI Configuration — Spec Memory

## 1. Summary of steps
- Created and refined `config/ai.config.json` to hold strictly provider-agnostic `defaults` (`temperature`, `topP`, `maxOutputTokens`, `timeoutMs`, `maxRetries`, `responseFormat`) and per-task overrides/prompts for `summarize`, `chat`, `processChatTurn`, `extractContext`, `deriveHabitMemory`, and `extractSemanticChips`.
- Implemented `packages/common/src/infrastructure/config/ai-config.ts` and `packages/common/src/infrastructure/config/index.ts` containing `AIConfig` types, `AI_CONFIG_TOKEN`, `resolveAIConfigPath`, `loadAIConfig`, `validateAIConfig`, `resolveTaskConfig`, and `renderPromptTemplate`, and re-exported them from `packages/common/src/index.ts`.
- Registered and exported `AI_CONFIG_TOKEN` (`'AI_CONFIG'`) in `packages/common/src/common.module.ts` via `useFactory: () => loadAIConfig()`.
- Updated `packages/common/src/infrastructure/providers/gemini-ai.provider.ts` to inject `AI_CONFIG_TOKEN`, map provider-agnostic parameters (`temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `responseFormat`, `timeoutMs`, `maxRetries`) to `@google/genai`, and keep Gemini-specific model constants (`gemini-3.6-flash`, `gemini-3.5-flash-lite`) and `thinkingConfig: { thinkingBudget: 0 }` inside the adapter.
- Updated `apps/backend/Dockerfile` (`COPY config ./config`) and `.env.example` (`AI_CONFIG_PATH`).
- Added/updated unit tests in `packages/common/test/infrastructure/config/ai-config.spec.ts` and `packages/common/test/infrastructure/providers/gemini-ai.provider.spec.ts`.

## 2. Decisions & rationale
- Removed `model`, `topK`, and `providerOptions.thinkingBudget` after review because they are not portable across Gemini, OpenAI, Azure OpenAI, NVIDIA NIM, Amazon Bedrock (Converse), Anthropic, Ollama, and OpenRouter.
- Skipped adding a model `tier` system per user decision; concrete model IDs stay in provider adapter code for now.
- Added `stopSequences` (`string[]`) because it is supported across all reviewed providers.
- Used built-in Node `fs` and `path` so no new runtime dependency was added (`REQ-9`).
- Mapped `maxRetries` as retries after the initial attempt (`attempts = maxRetries + 1`), so `maxRetries: 0` on `processChatTurn` maps to `attempts: 1`.
- Added a repo-root fallback (`path.resolve(__dirname, '../../../../../config/ai.config.json')`) inside `resolveAIConfigPath()` when `AI_CONFIG_PATH` is unset and `process.cwd()` is a workspace subdirectory.

## 3. Deviations from the spec
- Initial implementation included `model`, `topK`, and `providerOptions.thinkingBudget` in `config/ai.config.json`. Following user feedback, `Documentation/Specs/feature-ai-config-001.md` was updated and the config/code/tests were revised to be strictly provider-agnostic.
- `resolveAIConfigPath()` falls back to the repo root relative to `__dirname` when `AI_CONFIG_PATH` is unset and `process.cwd()` is a workspace subdirectory.

## 4. Verification evidence
- `npm run build -w @journ/common` — exited 0.
- `npm test -w @journ/common` — exited 0 (Test Suites: 11 passed, 11 total; Tests: 62 passed, 62 total).
- `npm test -w @journ/backend` — exited 0 (Test Suites: 3 passed, 3 total; Tests: 9 passed, 9 total).

## 5. Failures & dead ends
- First run of `npm test -w @journ/common` (during initial implementation) failed `test/common.module.spec.ts` with `ENOENT` on `packages/common/config/ai.config.json` because Jest sets `process.cwd()` to `packages/common`. Fixed with the repo-root fallback in `resolveAIConfigPath()`.
