# AI Service Smoke Test — Spec Memory

## 1. Summary of steps
- Created `packages/common/jest.smoke.config.js` matching `**/*.smoke.test.ts` with `testTimeout: 60000` and the existing `ts-jest` / path-mapping configuration. Left `packages/common/jest.config.js` untouched.
- Created `packages/common/test/infrastructure/providers/ai-provider.smoke.test.ts` implementing `TC-1`–`TC-7` using `loadAIConfig()` and `createAIProvider()`, loading repo-root `.env` via `dotenv.config(...)` inside `beforeAll`, and asserting against empty/placeholder/fallback responses.
- Added `"test:smoke": "jest --config jest.smoke.config.js --runInBand"` to `packages/common/package.json`.
- Added `"smoke:ai": "jest --config packages/common/jest.smoke.config.js --runInBand"` to root `package.json`.
- Verified unit test isolation, single-case `-t` filtering, and ran the full live smoke suite against `activeProvider: "gemini"`.

## 2. Decisions & rationale
- Named the smoke test file `ai-provider.smoke.test.ts` so `packages/common/jest.config.js` (`testMatch: ['**/*.spec.ts']`) ignores it automatically with zero edits to the default unit test config.
- Invoked Jest directly from root `package.json`'s `"smoke:ai"` instead of nesting `npm run test:smoke -w @journ/common` so `npm run smoke:ai -- -t "<pattern>"` forwards `-t` to Jest without npm rejecting `--t`.
- Loaded `.env` with `dotenv.config(...)` (installed by the user) instead of `process.loadEnvFile` or a custom `fs.readFileSync` parser because `process.loadEnvFile` did not populate Jest's sandboxed `process.env` object during test execution.

## 3. Deviations from the spec
- Root `package.json`'s `"smoke:ai"` invokes `jest --config packages/common/jest.smoke.config.js --runInBand` directly instead of delegating to `npm run test:smoke -w @journ/common` so `-t` filtering works cleanly.
- Used `dotenv` (installed by the user, overriding `REQ-7` with explicit user approval) to load `.env` inside `ai-provider.smoke.test.ts` instead of `process.loadEnvFile`.

## 4. Verification evidence
- `npm test -w @journ/common` — exited 0 (Test Suites: 13 passed, 13 total; Tests: 77 passed, 77 total; `ai-provider.smoke.test.ts` ignored).
- `npm run smoke:ai -- -t "TC-2"` — exited 0 (Tests: 6 skipped, 1 passed, 7 total).
- `npm run smoke:ai -- -t "TC-2"` (after switching to `dotenv`) — exited 0 (`dotenv` injected 27 vars from `.env`, no API-key warning; Tests: 6 skipped, 1 passed, 7 total).
- `npm run smoke:ai` (live, `activeProvider: "gemini"`) — exited 1 (Tests: 1 failed, 6 passed, 7 total):
  - `TC-1` (`summarize` > 20 words): PASS (44182 ms)
  - `TC-2` (`summarize` <= 20 words): PASS
  - `TC-3` (`chat`): PASS (23538 ms)
  - `TC-4` (`processChatTurn`): FAIL (301 ms) — `ApiError: 400 INVALID_ARGUMENT` from Gemini API, caught by fallback assertion
  - `TC-5` (`extractContext`): PASS (6399 ms)
  - `TC-6` (`deriveHabitMemory`): PASS (4229 ms)
  - `TC-7` (`extractSemanticChips`): PASS (46734 ms)

## 5. Failures & dead ends
- Delegating `"smoke:ai"` through `npm run test:smoke -w @journ/common` caused `npm run smoke:ai -- -t "TC-2"` to fail with `EUNKNOWNCONFIG: Unknown cli flag --t`. Fixed by invoking Jest directly in root `package.json`.
- `process.loadEnvFile` worked in plain Node but left `process.env.GEMINI_API_KEY` empty inside Jest's test environment, causing HTTP 403 `PERMISSION_DENIED` on the first two live runs. Initially replaced with an `fs.readFileSync` parser, then switched to `dotenv` per user instruction.

## 6. Known issues & follow-ups
- `GeminiAIProvider.processChatTurn` (`packages/common/src/infrastructure/providers/gemini-ai.provider.ts`) returns HTTP 400 `INVALID_ARGUMENT` against the live Gemini API (`gemini-3.5-flash-lite` + `thinkingConfig: { thinkingBudget: 0 }` / `retryOptions: { attempts: 1 }`). Not modified here because it is out of scope for this spec.
- `AIProvider.chat` is currently unused in application code (`ChatService.sendMessage` calls `processChatTurn` exclusively).
