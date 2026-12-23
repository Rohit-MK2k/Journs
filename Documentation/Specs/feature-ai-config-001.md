# Centralized AI Configuration
- Status: Implemented
- Created: 2026-12-23
- Updated: 2026-12-23 (strictly provider-agnostic config revision)

## 1. Spec

### Goal & Context
AI generation settings—temperature, sampling, output limits, stop sequences, system prompts, prompt templates, and retry/timeout behavior—are needed in a single place so operators can tune generation behavior without modifying code, and so any future AI provider (Gemini, OpenAI, Azure OpenAI, NVIDIA NIM, Amazon Bedrock, Anthropic, Ollama, OpenRouter) can consume the same configuration contract.

Provider-specific choices (concrete model names, Gemini `thinkingConfig`, `topK`) stay inside each provider adapter rather than leaking into `config/ai.config.json`.

### Scope

**In scope:**
- Single centralized JSON config file at `config/ai.config.json`.
- Strictly provider-agnostic configuration schema covering optional `defaults` and per-task overrides for the six `AIProvider` generation tasks:
  - `summarize` (used by `summarize` and `generateSummary`)
  - `chat`
  - `processChatTurn`
  - `extractContext`
  - `deriveHabitMemory`
  - `extractSemanticChips`
- Provider-agnostic generation parameters only:
  - `temperature` (`0`–`2`; adapters clamp if their API caps at `1`)
  - `topP` (`0`–`1`)
  - `maxOutputTokens` (`integer >= 1`)
  - `stopSequences` (`string[]`)
  - `timeoutMs` (`integer > 0`)
  - `maxRetries` (`integer >= 0`)
  - `responseFormat` (`text` or `json`)
  - `systemPrompt` / `promptTemplate` (with `{{placeholder}}` variables)
- Startup-time loading and validation of `config/ai.config.json` (fail fast on missing file, invalid JSON, or invalid parameter values).
- Runtime support for overriding the config file path via `AI_CONFIG_PATH`, defaulting to `config/ai.config.json`.
- Updating the Gemini provider to read all provider-agnostic generation settings and prompts from this loaded configuration while keeping model selection (`gemini-3.6-flash` / `gemini-3.5-flash-lite`) and Gemini-only `thinkingConfig` inside the provider adapter.

**Explicitly out of scope:**
- Concrete model IDs or a model tier system inside `config/ai.config.json`.
- Provider-specific parameters (`thinkingBudget`, `topK`, OpenRouter `reasoning`, etc.).
- Embedding settings (`model`, `dimensions`) used by vector search.
- Hot-reloading or file watching without a backend restart.
- Admin UI or HTTP endpoint for editing AI settings at runtime.
- Per-user AI configuration overrides stored in the database.
- Adding a new AI provider implementation.

### Requirements

- **REQ-1 (Centralized config file):** All provider-agnostic generation settings and prompt templates for the six `AIProvider` tasks MUST live in `config/ai.config.json`.
- **REQ-2 (Strictly provider-agnostic contract):** The configuration structure MUST contain only provider-neutral fields (`temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `timeoutMs`, `maxRetries`, `responseFormat`, `systemPrompt`, `promptTemplate`). It MUST NOT contain model IDs, model tiers, `topK`, or `providerOptions`.
- **REQ-3 (Defaults with per-task overrides):** The configuration MUST support top-level optional `defaults` for generation parameters and per-task sections under `tasks` that override any default field.
- **REQ-4 (Prompt templates with placeholders):** Prompts that interpolate runtime data MUST be stored in the config file using `{{placeholder}}` tokens substituted at runtime.
- **REQ-5 (Startup loading & validation):** The backend MUST load and validate the config file once at startup. Invalid JSON, missing required tasks, or out-of-range values MUST fail startup with a clear error message naming the invalid field.
- **REQ-6 (Configurable file path):** If `AI_CONFIG_PATH` is set in the environment, the loader MUST read from that path; otherwise it MUST read from `config/ai.config.json` (falling back to the repo root when invoked from a workspace subdirectory).
- **REQ-7 (Backward-compatible task behavior):** Default task settings MUST preserve `maxRetries: 0` and `responseFormat: "json"` for `processChatTurn`, `responseFormat: "json"` for `deriveHabitMemory`, and keep existing prompts unchanged.
- **REQ-8 (Zero hardcoded prompts/retries in provider):** The AI provider implementation MUST NOT contain hardcoded system prompts, prompt templates, or retry counts for the six covered tasks. Model IDs and Gemini-specific `thinkingConfig` remain in `GeminiAIProvider`.
- **REQ-9 (No new runtime dependencies):** Config loading and parsing MUST use built-in Node.js capabilities without adding a YAML or config-management dependency.

### Acceptance Criteria

- **REQ-1 / REQ-2 / REQ-7:** `config/ai.config.json` exists, contains no `model`, `tier`, `topK`, or `providerOptions` keys, and covers all six tasks.
- **REQ-3:** Changing a default parameter affects every task that does not override it, while setting `tasks.<name>.<field>` overrides only that task.
- **REQ-4:** Substituting `{{placeholder}}` tokens replaces runtime values literally (including `$` sequences) and resolves missing optional values to `''`.
- **REQ-5:** Starting with malformed JSON, a missing config file, missing required task, invalid numeric bounds, empty string in `stopSequences`, or unknown `responseFormat` fails fast with a descriptive error.
- **REQ-6:** Setting `AI_CONFIG_PATH` to an alternate valid JSON file causes the loader to use that file instead of the default path.
- **REQ-8:** Editing `temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `timeoutMs`, `maxRetries`, `responseFormat`, or `systemPrompt` in `config/ai.config.json` and restarting changes the parameters passed to the AI SDK with no code edits.
- **REQ-9:** `package.json` adds no new runtime dependencies.

### Edge Cases & Failure Modes

- **Config file missing or unreadable:** Fail fast at startup with the resolved path in the error message.
- **Invalid JSON syntax:** Fail fast at startup with a clear parse error message.
- **Invalid bounds:** `temperature` outside `[0, 2]`, `topP` outside `[0, 1]`, `maxOutputTokens` < 1 or non-integer, `stopSequences` containing empty/non-string items, `timeoutMs` <= 0 or non-integer, `maxRetries` < 0 or non-integer. Fail fast at startup.
- **Missing task section:** Fail fast at startup listing which of the six required tasks is missing.
- **Optional parameters omitted:** Fields omitted in both `defaults` and a task are NOT sent to the AI SDK so the provider's native default applies.
- **Retry semantics:** `maxRetries` represents retries after the initial attempt (`maxRetries: 0` maps to 1 total attempt).

## 2. Plan

### Files & Components

| File | Action | Reason |
| --- | --- | --- |
| `config/ai.config.json` | Create/Update | Strictly provider-agnostic defaults, per-task overrides, and prompt templates (`REQ-1`, `REQ-2`, `REQ-3`, `REQ-4`, `REQ-7`). |
| `packages/common/src/infrastructure/config/ai-config.ts` | Create/Update | `AIConfig` types, `loadAIConfig`, `validateAIConfig`, `resolveAIConfigPath`, `resolveTaskConfig`, `renderPromptTemplate` (`REQ-2`–`REQ-6`, `REQ-9`). |
| `packages/common/src/infrastructure/config/index.ts` | Create | Barrel export for AI config module. |
| `packages/common/src/index.ts` | Edit | Re-export `./infrastructure/config` from `@journ/common`. |
| `packages/common/src/common.module.ts` | Edit | Provide and export `'AI_CONFIG'` via `useFactory: () => loadAIConfig()` (`REQ-5`, `REQ-6`). |
| `packages/common/src/infrastructure/providers/gemini-ai.provider.ts` | Edit | Inject `'AI_CONFIG'`, map provider-agnostic fields to `@google/genai`, keep Gemini models (`gemini-3.6-flash`, `gemini-3.5-flash-lite`) and `thinkingConfig: { thinkingBudget: 0 }` inside adapter (`REQ-8`). |
| `apps/backend/Dockerfile` | Edit | Add `COPY config ./config` in the `runner` stage. |
| `.env.example` | Edit | Document optional `AI_CONFIG_PATH=config/ai.config.json`. |
| `packages/common/test/infrastructure/config/ai-config.spec.ts` | Create/Update | Unit tests for config loading, `AI_CONFIG_PATH`, defaults merging, validation, and safe template substitution. |
| `packages/common/test/infrastructure/providers/gemini-ai.provider.spec.ts` | Edit | Verify adapter-owned model/`thinkingConfig` and config-driven generation parameters. |

### Data Models & Contracts

```ts
export type AITaskName =
  | 'summarize'
  | 'chat'
  | 'processChatTurn'
  | 'extractContext'
  | 'deriveHabitMemory'
  | 'extractSemanticChips';

export type AIResponseFormat = 'text' | 'json';

export interface AIGenerationSettings {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
  timeoutMs?: number;
  maxRetries?: number;
  responseFormat?: AIResponseFormat;
}

export interface AITaskConfig extends AIGenerationSettings {
  systemPrompt?: string;
  promptTemplate?: string;
}

export interface AIConfig {
  defaults: AIGenerationSettings;
  tasks: Record<AITaskName, AITaskConfig>;
}

export interface ResolvedAITaskConfig extends AIGenerationSettings {
  responseFormat: AIResponseFormat;
  systemPrompt?: string;
  promptTemplate?: string;
}
```

### Dependencies

None. Uses built-in Node.js `fs` and `path` only (`REQ-9`).

## 3. Tasks

- [x] **Task 1 (`REQ-1`, `REQ-2`, `REQ-3`, `REQ-4`, `REQ-7`):** Create/update `config/ai.config.json` with strictly provider-agnostic `defaults` and all six task prompts/overrides.
  - Done when: `config/ai.config.json` parses cleanly and contains no `model`, `tier`, `topK`, or `providerOptions` keys.
- [x] **Task 2 (`REQ-2`, `REQ-3`, `REQ-4`, `REQ-5`, `REQ-6`, `REQ-9`):** Implement `packages/common/src/infrastructure/config/ai-config.ts` and `index.ts`, re-exported from `packages/common/src/index.ts`.
  - Done when: TypeScript compiles cleanly with no new dependencies.
- [x] **Task 3 (`REQ-5`, `REQ-6`, `REQ-8`):** Register `'AI_CONFIG'` in `packages/common/src/common.module.ts` and update `packages/common/src/infrastructure/providers/gemini-ai.provider.ts` to consume `'AI_CONFIG'` while owning Gemini models and `thinkingConfig`.
  - Done when: `@journ/common` builds cleanly.
- [x] **Task 4 (`REQ-6`):** Copy `config ./config` in `apps/backend/Dockerfile` and document `AI_CONFIG_PATH` in `.env.example`.
  - Done when: Both files reflect `config/ai.config.json` and `AI_CONFIG_PATH`.
- [x] **Task 5 (`REQ-1`–`REQ-9`):** Add/update `packages/common/test/infrastructure/config/ai-config.spec.ts` and `packages/common/test/infrastructure/providers/gemini-ai.provider.spec.ts`.
  - Done when: `npm run build -w @journ/common`, `npm test -w @journ/common`, and `npm test -w @journ/backend` pass.
