# Patent Chain — Build Log

## Stage 0: Environment Check — PASS
- OS: Windows (PowerShell 5.1)
- `node -v`: `v22.15.0` (>= 20)
- `npm -v`: `10.9.2`
- Python: `Python 3.12.3` (`%LOCALAPPDATA%\Programs\Python\Python312\python.exe`; Windows Store `python.exe` stub skipped by `scripts/lib.js`)
- `git --version`: `2.49.0.windows.1`
- Repo created at `patent-chain/` with `.gitignore` excluding `node_modules/`, `.env`, `uploads/`, `artifacts/`, `cache/`, `deployment.json`, `venv/`, `__pycache__/`, `dist/`.

## Stage 1: Skeleton & Tooling — PASS
- Folder layout created for `contracts/`, `backend/`, `similarity/`, `frontend/`, `demo/`, `e2e/`, `scripts/`.
- Cross-platform orchestration scripts created: `package.json`, `scripts/lib.js`, `scripts/setup.js`, `scripts/run-tests.js`, `scripts/reset.js`, `scripts/demo.js`, `scripts/e2e-full.js`.
- `.env.example` created for `backend/` (and `frontend/` in Stage 8).

## Stage 2: Smart Contract (`PatentRegistry.sol`) — PASS
- Solidity `0.8.24`, optimizer enabled (200 runs), `viaIR: true`.
- Note: Solidity reserved keyword `reference` cannot be used as a struct/param identifier; used `ref` in `PatentRegistry.sol`, mapped to `reference` in backend JSON responses.
- Fix during Stage 2: renamed `reference` -> `ref` in `PatentRegistry.sol` and updated ethers v6 high-`s` malleable test assertion (ethers v6 rejects non-canonical `s` in `recoverAddress`, so we assert the contract itself reverts `"bad PAO signature"` on the malleable twin).
- Compiled cleanly: `Compiled 1 Solidity file successfully (evm target: paris).`
- Exported ABI: `contracts/abi/PatentRegistry.json`.
- Test run (`npx hardhat test`): **38 passing (1s)**, 0 failing.
- Gas report saved to `contracts/gas-report.txt`:
  - `registerPatent`: avg `285,860` gas (min `285,827`, max `285,874`)
  - `approveByPriority`: avg `192,411` gas
  - `flagPending`: avg `132,740` gas
  - `recordPending`: avg `192,372` gas (min `192,345`, max `192,381`)
  - `applyDecision`: avg `268,492` gas (min `251,353`, max `273,394`)
  - Deployment: `1,498,765` gas (2.5% of block limit)

## Stage 3: Similarity Service (Python FastAPI) — PASS
- Implemented `similarity/scoring.py` (`0.4 * cos(body) + 0.6 * cos(claims)`, TF-IDF `stop_words="english"`, `ngram_range=(1,2)`, `sublinear_tf=True`), `similarity/main.py`, `similarity/calibrate.py`, `similarity/tests/test_scoring.py`.
- Python virtualenv created in `similarity/venv`, dependencies installed.
- `pytest -q`: **12 passed, 1 warning in 2.11s** (Starlette `httpx` deprecation warning only).
- Calibration fix: initial `Q1 vs Q2` scored `0.2443` due to synonym substitution ("module/sections/joints/backing" vs "panel/segments/hinges/rear support"). Adjusted sample text of `Q2` (formula untouched) per Section 4.3; re-ran `demo/generate-txt.js` and `calibrate.py`.
- Calibration result (threshold `0.40`):
  - **55 pairs checked (4 similar, 51 unrelated) — CALIBRATION PASSED**
  - `P1 vs P2`: `0.4667` (claimOverlap `0.4907`) >= 0.45 PASS
  - `P1B vs P2B`: `0.5478` (claimOverlap `0.5840`) >= 0.45 PASS
  - `Q1 vs Q2`: `0.7545` (claimOverlap `0.8336`) >= 0.45 PASS
  - `Q1B vs Q2B`: `0.6581` (claimOverlap `0.7660`) >= 0.45 PASS
  - Max unrelated score: `0.0823` (`P2 vs Q1B`) <= 0.10 PASS
- Live uvicorn health check (`GET http://127.0.0.1:8000/health`): `{"status":"ok"}`.

## Stage 4: Backend Foundation — PASS
- `backend/src/{config,errors,db,app,server}.js`, models (`User`, `Application`, `Notification`, `FailedDecision`), middleware (`auth`, `validate`, `upload`), routes (`auth`, `system`).
- Tests: `backend/tests/auth.test.js` (register individual/org, duplicate 409, PAO blocked from register, short password 400, login/bad login 401, missing/invalid/expired JWT 401, `/health`, `/config`).
- Fix: updated `backend/src/db.js` to reuse the cached `mongod-x64-win32-6.0.14.exe` inside `backend/node_modules/.cache/mongodb-memory-server` instead of re-downloading 509 MB on server startup.

## Stage 5: Backend Services — PASS
- `backend/src/services/{hash,signature,blockchain,similarity,routing,notify,applications}.js`.
- Fixes:
  1. `backend/src/services/signature.js`: checked `BAD_DECISION_TYPE` before `WRONG_REFERENCE` so invalid decision types for the current state return `422 BAD_DECISION_TYPE`.
  2. `backend/src/services/blockchain.js`: set `cacheTimeout: -1` on ethers v6 `JsonRpcProvider` to eliminate stale nonce errors (`Nonce too low`) during back-to-back Hardhat automined transactions (`approveByPriority` -> `flagPending`, `registerPatent` -> `recordPending`).
- Tests: `backend/tests/services.test.js` (SHA-256 bytes/file, `digestOf === PatentRegistry.computeDigest`, all `verifyDecision` 422 codes, routing unit tests for empty corpus, below threshold, Case I, Case I with Y already pending, Case II, equal timestamps).

## Stage 6 & 7: Backend Routes, CLI & Demo Data — PASS
- All routes under `/api/v1`: `auth`, `applications`, `pao`, `conflicts`, `patents`, `notifications`, `system`, `demo` (mounted only when `DEMO_MODE=true`).
- `backend/tests/routes.test.js` verified submission validation, RBAC/ownership isolation, return-for-correction & immutable `filingTimestamp`, Case I (`OVERLAP_PROVED` & double-decision 409), Case II + all 5 route-level 422 checks logging `FailedDecision` with zero chain writes, `/demo/reset` + `/demo/load-sample` loading all 11 samples with exact fixed dates, and `DEMO_MODE=false` ignoring `filingDateOverride` and returning 404 for `/demo/*`.
- `npm run test:backend`: **3 suites passed, 24/24 tests (12.402 s)**.
- `backend/scripts/sign-decision.js` CLI verified against live stack:
  - Wrong key (`0x5de4...`): exit 1, `REJECTED (HTTP 422): INVALID_SIGNATURE`, no transaction sent.
  - Valid PAO key (`0x59c6...`): exit 0, `PAT-2026-0003 -> COMPLETED, APPROVED_PAO_SIGNED`, tx `0x7e8c14195be357f51d86270ae5c2f66e9c26015ecf1923391e1cb6dc851e6d17`.

## Stage 8: Frontend (React 18 + Vite 5) — PASS (build & HTTP; live browser click-through blocked)
- Built `frontend/src/{api,App,main}.jsx`, `styles.css`, components (`StatusBadge`, `HistoryTimeline`, `DemoPanel`), and pages (`AuthPage`, `DashboardPage`, `SubmitPage`, `PaoConsolePage`, `VerifyPage`, `NotificationsPage`).
- `npm run build`: succeeded cleanly in `3.30s` (`dist/assets/index-BOlzGrvg.js`).
- Live demo stack served `http://127.0.0.1:5173/` with HTTP `200`.
- **Environment limitation:** Interactive Chrome walkthrough via the browser subagent could not attach (`DevToolsActivePort` ENOENT — Chrome remote debugging not enabled on host). MetaMask extension signing is also implemented via `ethers.BrowserProvider` but could not be interactively signed in this environment.

## Stage 9: End-to-End Suite (`e2e/run-e2e.js`) — PASS (2 consecutive runs)
- `npm run e2e:full` Run 1: **12/12 PASS** (18s), exit code 0, clean port teardown.
- `npm run e2e:full` Run 2: **12/12 PASS** (18s), exit code 0, clean port teardown.
- Run 2 metrics:
  - `registerPatent`: avg `78.7 ms` | gas `285,860` (report) / `285,862` (observed)
  - `approveByPriority`: avg `82.0 ms` | gas `192,411` (report) / `192,399` (observed)
  - `flagPending`: avg `71.5 ms` | gas `132,740` (report) / `132,734` (observed)
  - `recordPending`: avg `66.5 ms` | gas `192,372` (report) / `192,375` (observed)
  - `applyDecision`: avg `81.0 ms` | gas `268,492` (report) / `262,365` (observed)
  - Avg `/verify` read time (25 calls): `28.3 ms`
  - Tamper detection rate: `25/25 (100.0%)`

## Stage 10 & 11: Docs, Polish & Final Verification — PASS
- Created `README.md`, `API.md`, `DEMO.md`, `FINAL_REPORT.md`.
- Recursive source scan for `TODO` / `FIXME` / `implement later`: **0 matches**.
- `npm run setup`: exited `0` (created `backend/.env` and `frontend/.env`, exported ABI, generated 11 `.txt` files).
- `npm run test`: **38 contract + 12 pytest + 24 jest = 74/74 passed**, exited `0`.
