# AI Service Smoke Test
- Status: Implemented
- Created: 2026-12-23
- Updated: 2026-12-24 (implemented and verified; TC-4 exposes existing Gemini 400 bug)

## 1. Spec

### Goal & Context
After introducing multi-provider AI configuration (`config/ai.config.json`, supporting `gemini` and `openrouter`), operators need a repeatable way to verify that the currently configured AI provider works end-to-end against real API credentials across all AI generation tasks.

Unit tests mock the underlying SDK/HTTP calls and cannot catch live credential errors, invalid model parameters, or upstream API incompatibilities.

### Scope

**In scope:**
- A Jest-based smoke test suite invoked via a dedicated on-demand command from the repository root (excluded from the default `npm test` run).
- Selecting the provider under test strictly from `config/ai.config.json` (`activeProvider`) using the same configuration loader and provider factory used by the backend.
- Sequential execution with an extended per-test timeout suitable for live LLM latency.
- Single-task filtering via Jest's built-in `-t` flag.
- Exercising all six AI generation capabilities with explicit smoke test cases (listed below).
- Exiting with a non-zero exit code if any test case fails or if the configured provider cannot be initialized.
- Failing clearly without requiring credentials of inactive providers.

**Explicitly out of scope:**
- Modifying any existing AI provider implementation (including any Gemini issue surfaced during a run).
- Testing vector search / embeddings.
- Running live AI smoke tests as part of the default unit test suite (`npm test`).
- Writing to or mutating the application database.
- Adding new runtime or dev dependencies.
- Modifying `.env`.

### Requirements

- **REQ-1 (Config-driven provider selection):** The smoke test suite MUST read `config/ai.config.json` (respecting `AI_CONFIG_PATH` if set) and run all test cases against whichever `activeProvider` is configured.
- **REQ-2 (Jest runner & isolation):** The smoke test MUST run under Jest via a dedicated command, MUST run sequentially to avoid rate limits, MUST use an extended per-test timeout (>= 60 seconds) suitable for live LLM calls, MUST support filtering individual cases via `-t`, and MUST NOT run during `npm test`.
- **REQ-3 (Full task & test case coverage):** The smoke test suite MUST include the seven test cases defined in **Test Cases** below covering all six AI generation tasks (`summarize`, `chat`, `processChatTurn`, `extractContext`, `deriveHabitMemory`, and `extractSemanticChips`).
- **REQ-4 (Fallback detection):** Because several tasks swallow errors and return safe fallback values, assertions MUST fail on known fallback/empty outputs rather than producing false passes.
- **REQ-5 (Non-zero exit on failure):** If configuration loading fails, required credentials for the active provider are missing, or any test case fails, Jest MUST exit with a non-zero status code.
- **REQ-6 (No DB or inactive-provider coupling):** The smoke test MUST NOT read from or write to PostgreSQL and MUST NOT require credentials for inactive providers.
- **REQ-7 (No new dependencies):** The smoke test MUST use only packages already installed in the repository.

### Test Cases

| ID | Task | Input | Expected Outcome (Assertions) |
| --- | --- | --- | --- |
| `TC-1` | `summarize` | Static journal entry (> 20 words) | Returns a non-empty string that is not `"No summary generated."`. |
| `TC-2` | `summarize` (short-input gate) | Static short text (<= 20 words) | Returns `""` (skips live call cleanly). |
| `TC-3` | `chat` | Static chat session with habit memory + user message | Returns a non-empty `message` that is not `"..."`. |
| `TC-4` | `processChatTurn` | Empty history, user reflection message, and static context entry | Returns a non-empty `replyText` that is not `"Sorry, I am having trouble processing that."`. |
| `TC-5` | `extractContext` | Static conversation snippet | Returns a non-empty `text` string. |
| `TC-6` | `deriveHabitMemory` | Static list of journal entries with timestamps | Returns non-empty `topics` array, `frequency` not equal to `"unknown"`, and `tone` not equal to `"neutral"`. |
| `TC-7` | `extractSemanticChips` | Static search query (`"work stress focus"`) + journal entry (> 20 words) | Returns 1–3 non-empty strings that do not match the fallback array (`["semantic", "match", ...]`). |

### Acceptance Criteria

- **REQ-1:** Running the smoke test command with `activeProvider: "gemini"` exercises the Gemini provider; switching `activeProvider` to `"openrouter"` exercises the OpenRouter provider with no command flag changes.
- **REQ-2:** `npm test` does not execute the smoke test suite; running the dedicated smoke command runs cases sequentially with >= 60s per-test timeout; passing `-t "processChatTurn"` executes only `TC-4`.
- **REQ-3 / REQ-4:** All seven test cases (`TC-1`–`TC-7`) are present and reject empty/placeholder/fallback outputs.
- **REQ-5:** Missing/invalid config, missing API key for the active provider, or any failing test case causes a non-zero exit code.
- **REQ-6:** No database connection is opened, and running with `activeProvider: "openrouter"` succeeds without `GEMINI_API_KEY`.
- **REQ-7:** `package.json` adds no new dependencies.

### Edge Cases & Failure Modes

- **Invalid or missing `config/ai.config.json`:** Fails immediately with the config loader's error and exits non-zero.
- **Missing API key for active provider:** Fails immediately with a clear error message and exits non-zero.
- **Network unavailable / upstream HTTP error:** Individual failing checks are logged as `[FAIL]` with the error reason, remaining checks still execute, and the command exits non-zero.
- **Partial pass (e.g., 5/6 passed):** Still exits non-zero so CI or manual checks do not miss the failing task.
- **Local `.env` loading:** Loads environment variables from `.env` if present without modifying `.env`.

### Assumptions & Open Questions

- **Assumption:** Smoke test input fixtures are static in-memory sample strings/entries; no real user data is read.
- **Assumption:** Single-task filtering is handled natively by Jest's `-t` flag.
- **Assumption:** The smoke test command is documented in `package.json` scripts only for now.

## 2. Plan

### Files & Components

| File | Action | Reason |
| --- | --- | --- |
| `packages/common/jest.smoke.config.js` | Create | Dedicated Jest config matching `**/*.smoke.test.ts` with `testTimeout: 60000` (`REQ-2`, `REQ-7`). Keeps default `packages/common/jest.config.js` (`**/*.spec.ts`) untouched so `npm test` never runs live API calls. |
| `packages/common/test/infrastructure/providers/ai-provider.smoke.test.ts` | Create | Jest smoke test suite loading `.env` (if present), reading `config/ai.config.json` via `loadAIConfig()`, instantiating the active provider via `createAIProvider()`, and running `TC-1`–`TC-7` with fallback-rejecting assertions (`REQ-1`–`REQ-6`). |
| `packages/common/package.json` | Edit | Add `"test:smoke": "jest --config jest.smoke.config.js --runInBand"` (`REQ-2`, `REQ-5`). |
| `package.json` | Edit | Add `"smoke:ai": "npm run test:smoke -w @journ/common"` (`REQ-2`). |

### Design Details

- **Isolation from `npm test`:** Naming the test file `ai-provider.smoke.test.ts` ensures default `testMatch: ['**/*.spec.ts']` in `packages/common/jest.config.js` ignores it completely with zero changes to existing unit test configuration.
- **Provider wiring:** Uses `loadAIConfig()` and `createAIProvider({ aiConfig, genAiClient })` directly. Only creates a real `GoogleGenAI` client when `aiConfig.activeProvider === 'gemini'`; otherwise passes a minimal placeholder object so `GEMINI_API_KEY` is not required when testing `openrouter` (`REQ-6`).
- **Env loading:** Calls `process.loadEnvFile` (if available) pointing at the repo-root `.env` inside module setup, matching `scripts/reindex-entries.ts` (`REQ-6`). Does not modify `.env`.
- **Timeout & ordering:** `testTimeout: 60000` in `jest.smoke.config.js` and `--runInBand` in `test:smoke` so live 15–35s calls do not hit Jest's 5s default or trigger parallel rate limits (`REQ-2`).
- **Single-test filtering:** Supports `npm run smoke:ai -- -t "processChatTurn"` natively (`REQ-2`).

### Dependencies

None. Uses existing `jest`, `ts-jest`, `@google/genai`, and Node.js built-ins (`REQ-7`).

### Risks & Trade-offs

- **Live provider defects fail the suite:** During our earlier exploratory run against `gemini`, `processChatTurn` returned HTTP 400 `INVALID_ARGUMENT`. Fixing `gemini-ai.provider.ts` is out of scope for this spec, so `TC-4` will fail on `gemini` until that separate bug is fixed.
- **Network requirement:** Must run in an environment with outbound HTTPS access to the active provider.

### Test Strategy

| Requirement / Case | Verification |
| --- | --- |
| `REQ-1`, `REQ-3`, `REQ-4`, `TC-1`–`TC-7` | `npm run smoke:ai` against the configured `activeProvider` |
| `REQ-2` (isolation) | Confirm `npm test -w @journ/common` ignores `*.smoke.test.ts` |
| `REQ-2` (filtering) | Run `npm run smoke:ai -- -t "processChatTurn"` and confirm only `TC-4` runs |
| `REQ-5` | Confirm non-zero exit code when any test case fails or config/key is invalid |
| `REQ-6` | No DB imports/connections; no `GoogleGenAI` instantiation when `activeProvider` is `openrouter` |
| `REQ-7` | Confirm no new dependencies added to any `package.json` |

## 3. Tasks

- [x] **Task 1 (`REQ-2`, `REQ-7`):** Create `packages/common/jest.smoke.config.js` matching `**/*.smoke.test.ts` with `testTimeout: 60000` and existing `ts-jest` / path-mapping settings.
  - Done when: `packages/common/jest.smoke.config.js` exists and `packages/common/jest.config.js` is untouched.
- [x] **Task 2 (`REQ-1`–`REQ-6`):** Create `packages/common/test/infrastructure/providers/ai-provider.smoke.test.ts` implementing `TC-1`–`TC-7` using `loadAIConfig()` and `createAIProvider()`, loading repo-root `.env` if present, and rejecting known fallback/empty outputs.
  - Done when: All 7 test cases compile cleanly under `ts-jest` and match `TC-1`–`TC-7` in the spec.
- [x] **Task 3 (`REQ-2`, `REQ-5`):** Add `"test:smoke"` to `packages/common/package.json` and `"smoke:ai"` to root `package.json`.
  - Done when: `npm run smoke:ai` invokes `jest --config jest.smoke.config.js --runInBand` and `npm test -w @journ/common` still ignores `*.smoke.test.ts`.
- [x] **Task 4 (`REQ-1`–`REQ-7`):** Verify isolation (`npm test -w @journ/common`), single-case filtering (`npm run smoke:ai -- -t "TC-2"`), and full live run (`npm run smoke:ai`). Report real output (including any live provider failure such as `TC-4` on `gemini`).
  - Done when: Commands complete and real results are recorded in Spec memory.
