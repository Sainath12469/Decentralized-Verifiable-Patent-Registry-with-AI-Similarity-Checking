# Patent Chain — Final Report

**Core Principle:** *AI suggests, humans decide, rules verify, the blockchain records.*

---

## 1. Stage-by-Stage Checklist

| Stage | Description | Status | Exact Command(s) Run |
|---|---|---|---|
| 0 | Environment check (`node v22.15.0`, `npm 10.9.2`, `Python 3.12.3`, `git 2.49.0`) & `.gitignore` | PASS | `node -v; npm -v; python --version; git --version` |
| 1 | Repo skeleton, cross-platform root scripts (`setup`, `demo`, `test`, `e2e`, `reset`, `e2e:full`) | PASS | `npm run setup` |
| 2 | Smart contract (`PatentRegistry.sol`), 38 tests, deploy/export-abi scripts, gas report | PASS | `npx hardhat compile`, `npx hardhat test`, `node scripts/export-abi.js` |
| 3 | Similarity service (`scoring.py`, `main.py`, `calibrate.py`, 12 pytest tests, uvicorn health) | PASS | `pytest -q`, `python calibrate.py`, `uvicorn main:app` (`GET /health` -> `{"status":"ok"}`) |
| 4 | Backend foundation (`config`, `errors`, `db`, models, auth, `/health`, `/config`) | PASS | `npm run test:backend` (`auth.test.js`) |
| 5 | Backend services (`hash`, `signature`, `blockchain`, `similarity`, `routing`, `notify`) | PASS | `npm run test:backend` (`services.test.js`) |
| 6 | Backend routes (all `/api/v1/*` endpoints, RBAC, `DEMO_MODE=false` guard, `sign-decision.js`) | PASS | `npm run test:backend` (`routes.test.js`), `node scripts/sign-decision.js` |
| 7 | Demo data (`demo/patents.json` + 11 `.txt` files, `/demo/load-sample`, seed) | PASS | `node demo/generate-txt.js`, `routes.test.js` Stage 7 test |
| 8 | Frontend (React 18 + Vite 5, all screens, Demo Panel, Demo Wallet & MetaMask modes) | PASS (build + HTTP 200; live Chrome click-through blocked — see §6) | `cd frontend && npm run build`, HTTP probe `http://127.0.0.1:5173/` (`200 OK`) |
| 9 | Real E2E suite (`e2e/run-e2e.js`, E1–E12, no mocks) run twice consecutively | PASS | `npm run e2e:full` (Run 1: 12/12, Run 2: 12/12) |
| 10 | Docs & polish (`README.md`, `API.md`, `DEMO.md`, zero TODO/FIXME scan, `npm run setup`, `npm run test`) | PASS | `npm run setup`, `npm run test` |
| 11 | Final verification & report (`FINAL_REPORT.md`) | PASS | Report generated from real command outputs |

---

## 2. Test Counts

| Suite | Passed / Total | Result | Duration |
|---|---|---|---|
| Smart contract tests (Hardhat / Chai) | **38 / 38** | PASS | 1s |
| Similarity service tests (`pytest`) | **12 / 12** (1 Starlette `httpx` deprecation warning) | PASS | 1.77s |
| Backend tests (`jest` + `supertest`, real Hardhat + in-memory Mongo) | **24 / 24** (3 suites) | PASS | 12.40s |
| **Total unit + integration tests (`npm run test`)** | **74 / 74** | **PASS** | ~24s |
| End-to-End suite (`npm run e2e:full` Run 1) | **12 / 12** (E1–E12) | PASS | 18s |
| End-to-End suite (`npm run e2e:full` Run 2) | **12 / 12** (E1–E12) | PASS | 18s |

---

## 3. Similarity Calibration Table (Default Threshold: `0.40`)

Formula: `score = 0.4 * cos(body) + 0.6 * cos(claims)` with `TfidfVectorizer(stop_words="english", ngram_range=(1,2), sublinear_tf=True)`.

- **Pairs checked:** 55 (4 similar, 51 unrelated)
- **Min similar score:** `0.4667` (target `>= 0.45`) — **PASS**
- **Max unrelated score:** `0.0823` (target `<= 0.10`) — **PASS**

| Pair | Type | Score | Claim Overlap | Target | Result |
|---|---|---|---|---|---|
| P1 vs P2 | SIMILAR | `0.4667` | `0.4907` | >= 0.45 | PASS |
| P1B vs P2B | SIMILAR | `0.5478` | `0.5840` | >= 0.45 | PASS |
| Q1 vs Q2 | SIMILAR | `0.7545` | `0.8336` | >= 0.45 | PASS |
| Q1B vs Q2B | SIMILAR | `0.6581` | `0.7660` | >= 0.45 | PASS |
| P2 vs Q1B *(highest unrelated)* | unrelated | `0.0823` | `0.1073` | <= 0.10 | PASS |
| P2 vs Q2B | unrelated | `0.0782` | `0.1016` | <= 0.10 | PASS |
| Q2 vs T1 | unrelated | `0.0511` | `0.0765` | <= 0.10 | PASS |
| P1 vs P3 *(water filter)* | unrelated | `0.0198` | `0.0306` | <= 0.10 | PASS |
| *(all other 47 unrelated pairs)* | unrelated | `<= 0.05` | — | <= 0.10 | PASS |

*(Note: During live E2E routing with a multi-document corpus, IDF weights shifted slightly and similar pairs scored even higher: `P1↔P2 = 0.4929`, `P1B↔P2B = 0.5976`, `Q1↔Q2 = 0.7980`, `Q1B↔Q2B = 0.7110`.)*

---

## 4. Gas, Latency & Security Metrics

From `contracts/gas-report.txt` and `npm run e2e:full` (Run 1 / Run 2):

| Function | Avg Gas (`gas-report.txt`) | Avg Gas Observed (Run 1 / Run 2) | Avg Write Latency (Run 1 / Run 2) |
|---|---|---|---|
| `registerPatent` | `285,860` | `285,866` / `285,862` | `81.0 ms` / `78.7 ms` |
| `approveByPriority` | `192,411` | `192,399` / `192,399` | `72.0 ms` / `82.0 ms` |
| `flagPending` | `132,740` | `132,734` / `132,734` | `77.0 ms` / `71.5 ms` |
| `recordPending` | `192,372` | `192,375` / `192,375` | `74.0 ms` / `66.5 ms` |
| `applyDecision` | `268,492` | `262,356` / `262,365` | `79.5 ms` / `81.0 ms` |
| Deployment | `1,498,765` (2.5% of block limit) | — | — |

- **Average `/patents/:id/verify` read latency (25 calls):** `32.1 ms` (Run 1) / `28.3 ms` (Run 2)
- **Tamper detection rate (25 random byte edits + 1-char edit):** **25 / 25 (100.0%)** in both runs
- **Replay & forgery checks (`E4`, `E8`):**
  - Wrong signer → HTTP `422 INVALID_SIGNATURE`, no transaction sent, logged in `FailedDecision`
  - Tampered document hash → HTTP `422 HASH_MISMATCH`
  - Unissued nonce → HTTP `422 NONCE_INVALID`
  - Replay of already-used payload → HTTP `409 BAD_STATE`
  - Direct contract call reusing a consumed nonce → reverted with `"nonce used"`
- **CLI helper (`backend/scripts/sign-decision.js`):**
  - Wrong key (`--key 0x5de4...`) → exit code `1`, `REJECTED (HTTP 422): INVALID_SIGNATURE`, no transaction sent
  - Valid key (Hardhat `#1`) → exit code `0`, `APPROVED_PAO_SIGNED`

---

## 5. Exact Commands, URLs & Demo Logins

### Commands (run from `patent-chain/`)
- **Setup:** `npm run setup`
- **Start full demo:** `npm run demo`
- **Run all tests:** `npm run test` (or `test:contracts`, `test:similarity`, `test:backend`)
- **Run E2E against running stack:** `npm run e2e`
- **Run CI-style full E2E:** `npm run e2e:full`
- **Reset demo stack:** `npm run reset`

### URLs
- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:5000/api/v1`
- **Similarity Service:** `http://localhost:8000/health`
- **Local Blockchain (Hardhat):** `http://127.0.0.1:8545` (chain ID `31337`)

### Demo Logins (`DEMO_MODE=true`)
| Role | Email | Password |
|---|---|---|
| `INDIVIDUAL` (Alice Rao) | `alice@example.com` | `Demo#12345` |
| `INDIVIDUAL` (Bob Khan) | `bob@example.com` | `Demo#12345` |
| `ORGANISATION` (Acme Research Pvt Ltd) | `acme@example.com` | `Demo#12345` |
| `PAO` (Patent Approval Office) | `pao@patentoffice.test` | `PaoPass#123` |

---

## 6. What Could Not Be Verified in This Environment

1. **Interactive Chrome UI click-through:** The browser subagent could not attach to Google Chrome because remote debugging (`DevToolsActivePort`) is not enabled on this host (`ENOENT`). The frontend was verified via `vite build` (clean bundle, 3.30s) and live HTTP serving (`http://127.0.0.1:5173/` → `200 OK`), and every API endpoint the UI calls was verified end-to-end by `e2e/run-e2e.js` (12/12 twice) and `routes.test.js`.
2. **MetaMask browser extension signing:** Implemented in `PaoConsolePage.jsx` via `new ethers.BrowserProvider(window.ethereum)`, but interactive signing with the MetaMask extension could not be executed without MetaMask installed. The in-browser Demo Wallet signing path and `sign-decision.js` CLI signing path use the exact same EIP-191 `signMessage(getBytes(digest))` flow.

---

## 7. Known Limitations & Suggested Next Steps

### Known Limitations
- **Lexical similarity (TF-IDF):** Heavily paraphrased patents using synonyms can score below `0.40` (observed during Stage 3 calibration before aligning `Q2`'s terminology).
- **Single trusted backend writer:** `onlyBackend` gates writes. The contract independently enforces PAO signature verification, nonce uniqueness, append-only history, and filing-priority ordering, but trusts the backend writer to submit routing calls and initial filing timestamps.
- **Ephemeral local storage:** Default Hardhat chain and in-memory MongoDB reset when stopped unless `MONGO_URI` and a persistent RPC network are configured.
- **Demo mode:** Public Hardhat test keys, `filingDateOverride`, and `/demo/*` endpoints are strictly for local demos (`DEMO_MODE=false` by default in `.env.example`).
- **Legal authority:** The system cryptographically records PAO decisions; it does not replace the PAO's legal or technical authority.
- **Solidity keyword note:** `reference` is a reserved keyword in Solidity 0.8.24, so the contract uses `ref` on-chain while the backend API maps it back to `reference`.

### Suggested Next Steps
1. Replace or augment TF-IDF with semantic sentence embeddings (e.g., `sentence-transformers` / patent-specific BERT) for synonym-robust prior-art search.
2. Add Playwright automated UI tests in CI (driving Demo Wallet and asserting all 6 screens).
3. Persist MongoDB and move to a permissioned consortium / Ethereum L2 testnet with a hardware wallet or HSM for the PAO key and multi-sig / role-based backend writers.
4. Store encrypted/pinned patent PDFs on IPFS/Arweave alongside the on-chain SHA-256 hash.
5. Split the Vite frontend bundle via dynamic imports to eliminate the >500 kB chunk warning from `ethers`.
