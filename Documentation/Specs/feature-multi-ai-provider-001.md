# Multi-Provider AI Architecture
- Status: Implemented
- Created: 2026-12-23
- Updated: 2026-12-23 (implemented and verified)

## 1. Spec

### Goal & Context
Journ currently supports only Gemini for its six AI generation tasks (`summarize`, `chat`, `processChatTurn`, `extractContext`, `deriveHabitMemory`, and `extractSemanticChips`). Centralized provider-agnostic generation configuration already exists in `config/ai.config.json`.

We want to support multiple AI generation providers so operators can switch the active provider for all AI generation tasks through `config/ai.config.json` without changing consumer code or modifying the existing Gemini provider. This spec adds provider selection and an OpenRouter provider while keeping Gemini unchanged.

### Scope

**In scope:**
- Selecting the active AI generation provider in `config/ai.config.json` across all six AI generation tasks.
- Supported provider identifiers: `gemini` and `openrouter`.
- Startup validation of the configured active provider (fail fast on missing or unsupported values).
- Adding an OpenRouter provider that fulfills the existing AI generation contract and reads provider-agnostic settings and prompts from `config/ai.config.json`.
- Failing fast at startup when `openrouter` is active and its required API key is missing.
- Keeping the existing Gemini provider behavior untouched.
- Keeping all existing consumer features (summarization, chat, chat turn processing, context extraction, habit memory derivation, semantic chip extraction) working identically regardless of which provider is active.
- Documenting OpenRouter environment variable placeholders in `.env.example` (leaving `.env` untouched).

**Explicitly out of scope:**
- Modifying the existing Gemini provider's behavior or prompts.
- Changing vector search / embeddings away from Gemini (`gemini-embedding-2:768`).
- Per-task provider selection (one active provider applies to all six AI generation tasks).
- Runtime hot-swapping of providers without a backend restart.
- Automatic fallback from one provider to another on failure.
- Adding provider-specific fields or concrete model IDs to `config/ai.config.json` (consistent with `Documentation/Specs/feature-ai-config-001.md`).
- Admin UI or HTTP API for changing the active provider.
- Modifying `.env` directly.

### Requirements

- **REQ-1 (Active provider selection):** `config/ai.config.json` MUST define a top-level `activeProvider` field that determines which provider handles all six AI generation tasks.
- **REQ-2 (Allowed providers & fail-fast validation):** `activeProvider` MUST only accept `gemini` or `openrouter`. Missing or unsupported values MUST fail backend startup with a clear error message naming `activeProvider` and the allowed values.
- **REQ-3 (Gemini unchanged):** When `activeProvider` is `gemini`, the existing Gemini provider MUST be used with no behavioral changes.
- **REQ-4 (OpenRouter provider parity):** When `activeProvider` is `openrouter`, an OpenRouter provider MUST handle all six AI generation tasks (`summarize` / `generateSummary`, `chat`, `processChatTurn`, `extractContext`, `deriveHabitMemory`, and `extractSemanticChips`) under the existing provider contract and return the same response shapes and safe fallback behavior on task-level failures as Gemini.
- **REQ-5 (Config consumption):** The OpenRouter provider MUST consume the provider-agnostic generation settings (`temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `timeoutMs`, `maxRetries`, `responseFormat`) and prompt templates (`systemPrompt`, `promptTemplate`) from `config/ai.config.json`. Omitted optional parameters MUST NOT be sent to OpenRouter.
- **REQ-6 (Retry & timeout semantics):** The OpenRouter provider MUST treat `maxRetries` as retries after the initial attempt (`maxRetries: 0` means 1 total attempt) and enforce `timeoutMs` per request.
- **REQ-7 (Lazy credential validation):** Credentials for an inactive provider MUST NOT be required at startup. When `activeProvider` is `openrouter`, startup MUST fail fast if `OPENROUTER_API_KEY` is missing or blank.
- **REQ-8 (Consumer isolation):** Existing application services and controllers MUST remain unchanged and unaware of which provider is active.
- **REQ-9 (Embeddings preserved):** Existing Gemini-based vector search embeddings MUST continue to operate regardless of `activeProvider`.
- **REQ-10 (No new runtime dependencies):** Adding OpenRouter support MUST NOT require adding a new runtime SDK dependency unless justified and approved during planning.
- **REQ-11 (Environment configuration):** `.env.example` MUST include `OPENROUTER_API_KEY` and optional `OPENROUTER_BASE_URL` / `OPENROUTER_MODEL` / `OPENROUTER_CHAT_TURN_MODEL` entries, and MUST add a comment on `GEMINI_API_KEY` noting that it is required for embeddings (`gemini-embedding-2:768`) regardless of `activeProvider` and is also used for AI generation services when `activeProvider` is `gemini`. `.env` MUST NOT be modified.

### Acceptance Criteria

- **REQ-1 / REQ-2:** Starting with `activeProvider: "gemini"` or `activeProvider: "openrouter"` succeeds; starting with a missing or unknown value (e.g., `"openai"`) fails fast with an error mentioning `activeProvider` and valid values (`gemini`, `openrouter`).
- **REQ-3:** With `activeProvider: "gemini"`, all existing Gemini provider tests and consumer module tests pass without changing Gemini provider behavior.
- **REQ-4:** With `activeProvider: "openrouter"`, all six generation tasks return valid typed outputs matching the existing provider contract, including graceful fallback on malformed JSON or upstream errors (empty string for summary, default reply for chat turn, default empty habit memory, fallback chips for semantic search).
- **REQ-5 / REQ-6:** Automated tests confirm that OpenRouter requests reflect configured `temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `responseFormat`, `systemPrompt`, `promptTemplate`, `timeoutMs`, and `maxRetries`, and omit parameters that are unset.
- **REQ-7:** Starting with `activeProvider: "gemini"` succeeds without `OPENROUTER_API_KEY`. Starting with `activeProvider: "openrouter"` and no/blank `OPENROUTER_API_KEY` fails fast with a clear error message.
- **REQ-8:** No changes are required to chat, entries, semantic search, or habit memory service logic.
- **REQ-9:** Vector search embedding configuration remains intact regardless of `activeProvider`.
- **REQ-10:** `package.json` adds no unapproved runtime dependencies.
- **REQ-11:** `.env.example` lists the OpenRouter environment variables, documents that `GEMINI_API_KEY` is required for embeddings and reused by Gemini AI generation services, and `.env` is unchanged.

### Edge Cases & Failure Modes

- **Unknown or missing `activeProvider`:** Startup fails fast with a descriptive error.
- **Blank `OPENROUTER_API_KEY` when `openrouter` is active:** Startup fails fast with a descriptive error.
- **Upstream OpenRouter errors (HTTP 4xx/5xx, rate limits, network errors, timeouts):** Retried up to `maxRetries` times according to config; if all attempts fail, each task handles errors safely consistent with the existing contract (e.g., summary returns `""`, chat turn returns a safe fallback message, semantic chips returns fallback chips).
- **Malformed JSON responses on JSON tasks (`processChatTurn`, `deriveHabitMemory`):** Caught and handled with safe default objects, matching Gemini behavior.
- **Empty/short text passed to `generateSummary` / `summarize`:** Skips the AI call and returns `""` using the existing summarization threshold check.
- **Existing configs without `activeProvider`:** Treated as invalid and rejected at startup rather than silently defaulting.

### Assumptions & Open Questions

- **Assumption:** Default `activeProvider` in the repository's `config/ai.config.json` remains `"gemini"` so existing local/CI setups continue working out of the box.
- **Assumption:** Default OpenRouter model constants live inside the OpenRouter adapter (`google/gemini-2.5-flash` as default for general tasks and `processChatTurn`), and are overridable via optional `OPENROUTER_MODEL` and `OPENROUTER_CHAT_TURN_MODEL` env vars.
- **Assumption:** OpenRouter attribution headers (`HTTP-Referer`, `X-Title`) are omitted for now.

## 2. Plan

### Files & Components

| File | Action | Reason |
| --- | --- | --- |
| `config/ai.config.json` | Edit | Add `"activeProvider": "gemini"` at the top level (`REQ-1`, `REQ-3`). |
| `packages/common/src/infrastructure/config/ai-config.ts` | Edit | Export `SUPPORTED_AI_PROVIDERS`, `AIProviderName`, add `activeProvider: AIProviderName` to `AIConfig`, validate `activeProvider` in `validateAIConfig()` (`REQ-1`, `REQ-2`). |
| `packages/common/src/infrastructure/providers/openrouter-ai.provider.ts` | Create | Implement `AIProvider` against OpenRouter's OpenAI-compatible chat completions endpoint using built-in `fetch` (`REQ-4`, `REQ-5`, `REQ-6`, `REQ-10`). Reuse `resolveTaskConfig`, `renderPromptTemplate`, and `shouldSummarize`. |
| `packages/common/src/infrastructure/providers/ai-provider.factory.ts` | Create | Export `createAIProvider(deps)` backed by a typed `Record<AIProviderName, ...>` registry that lazily constructs only the active provider and fails fast on missing/blank `OPENROUTER_API_KEY` when `openrouter` is active (`REQ-2`, `REQ-3`, `REQ-7`). |
| `packages/common/src/common.module.ts` | Edit | Replace `{ provide: 'AIProvider', useClass: GeminiAIProvider }` with a `useFactory` calling `createAIProvider({ aiConfig, genAiClient })` injecting `[AI_CONFIG_TOKEN, 'GENAI_CLIENT']`. Leave `GENAI_CLIENT` untouched (`REQ-3`, `REQ-8`, `REQ-9`). |
| `.env.example` | Edit | Add `OPENROUTER_API_KEY` and commented optional `OPENROUTER_BASE_URL`, `OPENROUTER_MODEL`, `OPENROUTER_CHAT_TURN_MODEL` entries; update the comment above `GEMINI_API_KEY` to state it is required for the embedding model and also used for AI generation services when `activeProvider` is `gemini`. Leave `.env` untouched (`REQ-11`). |
| `packages/common/test/infrastructure/config/ai-config.spec.ts` | Edit | Add `activeProvider` to fixtures and test valid/missing/invalid `activeProvider` validation (`REQ-1`, `REQ-2`). |
| `packages/common/test/infrastructure/providers/openrouter-ai.provider.spec.ts` | Create | Unit tests covering all six tasks, request config mapping (omitted optional fields), `maxRetries`/`timeoutMs`, JSON parse fallbacks, and `shouldSummarize` gating with mocked `fetch` (`REQ-4`, `REQ-5`, `REQ-6`). |
| `packages/common/test/infrastructure/providers/ai-provider.factory.spec.ts` | Create | Unit tests verifying `createAIProvider` returns `GeminiAIProvider` for `gemini` (without `OPENROUTER_API_KEY`), returns `OpenRouterAIProvider` for `openrouter`, throws when `OPENROUTER_API_KEY` is missing/blank, and throws on unknown provider (`REQ-2`, `REQ-3`, `REQ-7`). |
| `packages/common/test/common.module.spec.ts` | Edit | Verify `'AIProvider'` resolves to `GeminiAIProvider` by default (`REQ-3`, `REQ-9`). |

### Data Models, Interfaces & Contracts

```ts
// packages/common/src/infrastructure/config/ai-config.ts
export const SUPPORTED_AI_PROVIDERS = ['gemini', 'openrouter'] as const;
export type AIProviderName = (typeof SUPPORTED_AI_PROVIDERS)[number];

export interface AIConfig {
  activeProvider: AIProviderName;
  defaults: AIGenerationSettings;
  tasks: Record<AITaskName, AITaskConfig>;
}
```

```ts
// packages/common/src/infrastructure/providers/openrouter-ai.provider.ts
export interface OpenRouterProviderOptions {
  apiKey: string;
  baseUrl?: string; // defaults to 'https://openrouter.ai/api/v1'
  defaultModel?: string; // defaults to 'google/gemini-2.5-flash'
  chatTurnModel?: string; // defaults to defaultModel
}
```

Request mapping from `ResolvedAITaskConfig` to OpenRouter `POST {baseUrl}/chat/completions`:
- `systemPrompt` -> leading `{ role: 'system', content: systemPrompt }` message
- user content -> `{ role: 'user', content }` message
- `temperature` -> `temperature` (if defined)
- `topP` -> `top_p` (if defined)
- `maxOutputTokens` -> `max_tokens` (if defined)
- `stopSequences` -> `stop` (if defined)
- `responseFormat === 'json'` -> `response_format: { type: 'json_object' }`
- `timeoutMs` -> `AbortSignal.timeout(timeoutMs)` (if defined)
- `maxRetries` -> retry loop with `attempts = (maxRetries ?? 0) + 1`

### Dependencies

None. Uses built-in Node.js `fetch` and `AbortSignal.timeout` (`REQ-10`).

### Risks & Trade-offs

- **`GENAI_CLIENT` still initializes when `openrouter` is active:** Required by `PgVectorSearchProvider` for `gemini-embedding-2:768` embeddings (`REQ-9`). `GEMINI_API_KEY` already has a safe dev fallback in `CommonModule`.
- **No model IDs in `config/ai.config.json`:** Keeps `config/ai.config.json` strictly provider-agnostic per `Documentation/Specs/feature-ai-config-001.md`; operators can override OpenRouter models via `OPENROUTER_MODEL` / `OPENROUTER_CHAT_TURN_MODEL`.

### Test Strategy

| Requirement | Covered By |
| --- | --- |
| `REQ-1`, `REQ-2` | `packages/common/test/infrastructure/config/ai-config.spec.ts`, `packages/common/test/infrastructure/providers/ai-provider.factory.spec.ts` |
| `REQ-3`, `REQ-9` | `packages/common/test/infrastructure/providers/gemini-ai.provider.spec.ts`, `packages/common/test/common.module.spec.ts` |
| `REQ-4`, `REQ-5`, `REQ-6` | `packages/common/test/infrastructure/providers/openrouter-ai.provider.spec.ts` |
| `REQ-7` | `packages/common/test/infrastructure/providers/ai-provider.factory.spec.ts` |
| `REQ-8` | No changes to consumer packages; verified by running backend tests |
| `REQ-10` | No runtime dependencies added to `package.json` |
| `REQ-11` | Inspect `.env.example` entries and confirm `.env` is untouched |

## 3. Tasks

- [x] **Task 1 (`REQ-1`, `REQ-2`, `REQ-3`):** Add `"activeProvider": "gemini"` to `config/ai.config.json` and update `packages/common/src/infrastructure/config/ai-config.ts` with `SUPPORTED_AI_PROVIDERS`, `AIProviderName`, and validation in `validateAIConfig()`.
  - Done when: `ai-config.spec.ts` passes with `activeProvider` valid, missing, and invalid cases.
- [x] **Task 2 (`REQ-4`, `REQ-5`, `REQ-6`, `REQ-10`):** Create `packages/common/src/infrastructure/providers/openrouter-ai.provider.ts` implementing all 7 `AIProvider` methods with config mapping, omitted-parameter handling, retry/timeout loop, and safe error/JSON fallbacks.
  - Done when: `openrouter-ai.provider.spec.ts` passes.
- [x] **Task 3 (`REQ-2`, `REQ-3`, `REQ-7`, `REQ-8`, `REQ-9`):** Create `packages/common/src/infrastructure/providers/ai-provider.factory.ts` and wire it in `packages/common/src/common.module.ts`. Leave `GeminiAIProvider` and `GENAI_CLIENT` untouched.
  - Done when: `ai-provider.factory.spec.ts` and `common.module.spec.ts` pass.
- [x] **Task 4 (`REQ-11`):** Update `.env.example` only (leave `.env` untouched) with OpenRouter environment variables and the `GEMINI_API_KEY` comment noting it is required for embeddings and also used for Gemini AI generation services.
  - Done when: `.env.example` contains `OPENROUTER_API_KEY`, optional `OPENROUTER_BASE_URL` / `OPENROUTER_MODEL` / `OPENROUTER_CHAT_TURN_MODEL`, and the updated `GEMINI_API_KEY` comment.
- [x] **Task 5 (`REQ-1`–`REQ-11`):** Run build and test verification across `@journ/common` and `@journ/backend`.
  - Done when: `npm run build -w @journ/common`, `npm test -w @journ/common`, and `npm test -w @journ/backend` pass.
