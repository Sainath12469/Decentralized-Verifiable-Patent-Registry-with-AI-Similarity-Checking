# Patent Chain — Decentralized & Verifiable Patent Management Framework

A runnable, tested prototype demonstrating a decentralized and verifiable patent management workflow on an Ethereum-compatible local blockchain.

> **Core Principle:** **AI suggests, humans decide, rules verify, the blockchain records.**
> The AI similarity score only routes applications — it never approves, rejects, or invalidates anything. The blockchain records decisions and enforces filing-priority & signature invariants — it never makes legal judgements. The system supports, and does not replace, the legal authority of the Patent Approval Office (PAO).

---

## Quick Start (Two Commands)

**Prerequisites:** Node.js 20+, Python 3.10+ (MongoDB is **not** required — an in-memory MongoDB starts automatically by default).

```bash
cd patent-chain
npm run setup
npm run demo
```

Then open **http://localhost:5173** in your browser.

### Seeded Demo Logins (available in `npm run demo` with `DEMO_MODE=true`)

| Role | Name | Email | Password |
|---|---|---|---|
| `INDIVIDUAL` | Alice Rao | `alice@example.com` | `Demo#12345` |
| `INDIVIDUAL` | Bob Khan | `bob@example.com` | `Demo#12345` |
| `ORGANISATION` | Acme Research Pvt Ltd | `acme@example.com` | `Demo#12345` |
| `PAO` | Patent Approval Office | `pao@patentoffice.test` | `PaoPass#123` |

### Service URLs

| Service | URL |
|---|---|
| Frontend (React + Vite) | http://localhost:5173 |
| Backend API (Express) | http://localhost:5000/api/v1 |
| Similarity Service (FastAPI) | http://localhost:8000/health |
| Local Blockchain (Hardhat) | http://127.0.0.1:8545 (chain ID `31337`) |

---

## Architecture

```
patent-chain/
├── contracts/       Solidity 0.8.24 (PatentRegistry.sol), Hardhat 2.x, gas report, ABI export
├── similarity/      Python FastAPI + scikit-learn TF-IDF cosine similarity service (port 8000)
├── backend/         Node.js Express 4 API, Mongoose 8 (in-memory Mongo default), ethers v6 (port 5000)
├── frontend/        React 18 + Vite 5 UI (port 5173)
├── demo/            Sample patent dataset (patents.json + 11 .txt files)
├── e2e/             Real end-to-end suite (E1–E12, no mocks)
└── scripts/         Cross-platform Node orchestration scripts (Windows / macOS / Linux)
```

### How It Works
1. **Submission:** Applicant uploads a PDF/TXT document. The server fixes `filingTimestamp`, computes `documentHash = "0x" + sha256(file bytes)`, and saves status `SUBMITTED` (off-chain).
2. **Initial Review:** The PAO marks the application `INCOMPLETE` (returned for correction; resubmission preserves the original filing timestamp) or `COMPLETE`.
3. **AI Routing (TF-IDF):** `score = 0.4 * cos(body) + 0.6 * cos(claims)` against recorded on-chain patents (default threshold `0.40`).
   - Below threshold / empty corpus → `NORMAL` (`AWAITING_PAO_APPROVAL`)
   - Above/equal threshold, **older-filed** (Case I) → `approveByPriority(X)` + `flagPending(Y)` (`CONFLICT_OLDER`)
   - Above/equal threshold, **later or equal** (Case II) → `recordPending(X, Y)` (`CONFLICT_LATER`)
4. **PAO Signature & On-Chain Verification:** The PAO fetches a single-use payload (`nonce`, `issuedAt`, `documentHash`, `decisionType`, `referenceApplicationId`), signs its exact digest (`keccak256(abi.encode(id, docHash, uint8(t), ref, nonce, issuedAt))`) using EIP-191 `personal_sign`. Both the backend (3 checks) and the Solidity contract itself verify the signature, non-malleable `s`, `v ∈ {27, 28}`, and nonce uniqueness. Failed decisions log to `FailedDecision` (HTTP `422`) and send **no transaction**.
5. **Public Verification:** Anyone can query `/patents/:id`, `/patents/:id/verify`, `/patents/:id/history`, or upload a file to `/patents/verify-document` directly against the blockchain (no login required).

---

## Statuses & Enums

**On-chain `Status` enum (order fixed):**
`0 NONE, 1 PENDING_CONFLICT_REVIEW, 2 APPROVED_PAO_SIGNED, 3 APPROVED_FILING_PRIORITY, 4 APPROVED_SIMILAR, 5 INVALID`

| Status | Meaning | `verify()` |
|---|---|---|
| `SUBMITTED` (off-chain) | Filed, not yet on chain | not valid |
| `PENDING_CONFLICT_REVIEW` | Later-filed patent with conflict, awaiting PAO | not valid |
| `APPROVED_PAO_SIGNED` | Below threshold, approved by PAO signature | **valid** |
| `APPROVED_FILING_PRIORITY` | At/above threshold, strictly older-filed patent approved directly | **valid** |
| `APPROVED_SIMILAR` | PAO signed `SIMILAR_NOT_SAME` for later-filed patent | **valid** |
| `INVALID` | PAO signed `OVERLAP_PROVED` for later-filed patent | not valid |

**On-chain `DecisionType` enum (order fixed):**
`0 NONE, 1 APPROVE, 2 PRIORITY, 3 FLAG, 4 OVERLAP_PROVED, 5 SIMILAR_NOT_SAME`

**Off-chain `workflowState`:**
`SUBMITTED`, `RETURNED_FOR_CORRECTION`, `AWAITING_PAO_APPROVAL`, `AWAITING_PAO_DECISION`, `COMPLETED`

*(Note: Solidity reserves the keyword `reference`, so the contract struct/event field is named `ref` on-chain; the backend maps it to `reference` in API responses.)*

---

## Commands

| Command | Purpose |
|---|---|
| `npm run setup` | Install deps (root, contracts, backend, frontend), create Python venv & install requirements, compile & export ABI, copy `.env.example` files, generate `demo/*.txt` |
| `npm run demo` | Start Hardhat node, deploy contract, start similarity service, backend (`DEMO_MODE=true`), and frontend |
| `npm run test:contracts` | Run Hardhat Solidity tests + save `contracts/gas-report.txt` |
| `npm run test:similarity` | Run Python `pytest` suite |
| `npm run test:backend` | Run backend Jest + Supertest suite (against real Hardhat node + in-memory Mongo) |
| `npm run test` | Run all three test suites |
| `npm run e2e` | Run `e2e/run-e2e.js` against an already-running stack |
| `npm run e2e:full` | Start stack, run `e2e/run-e2e.js`, stop stack cleanly |
| `npm run reset` | Call `POST /api/v1/demo/reset` (requires `DEMO_MODE=true`) |

### PAO CLI Helper

```bash
cd backend
node scripts/sign-decision.js <applicationId> <APPROVE|OVERLAP_PROVED|SIMILAR_NOT_SAME> [--key 0x...]
```

Pass `--key <wrong-private-key>` to demonstrate the `422 INVALID_SIGNATURE` rejection.

---

## Demo-Only Features (`DEMO_MODE`)

`DEMO_MODE` defaults to `false` in `backend/.env.example` and is only turned on by `npm run demo` and `npm run e2e:full`. When `false`:
- `filingDateOverride` on submission is **ignored** (server clock is always used).
- `/api/v1/demo/*` endpoints are **not mounted** (return `404`).
- Default Hardhat test keys are **rejected** (explicit `BACKEND_PRIVATE_KEY`, `PAO_ADDRESS`, and `JWT_SECRET` are required).

> **Warning:** The Hardhat private keys referenced in demo mode are the well-known public test accounts (`#0` backend, `#1` PAO, `#2` wrong-key test). **Never** use them on any real network and **never** enable `DEMO_MODE` in production.

---

## Troubleshooting

- **Windows Python Store stub:** `scripts/lib.js` automatically skips the Microsoft Store `python.exe` stub and locates Python 3.10+ (e.g., `%LOCALAPPDATA%\Programs\Python\Python312\python.exe`). You can also set `PYTHON=/path/to/python`.
- **Port already in use (`8545`, `8000`, `5000`, `5173`):** Stop any previous `npm run demo` session before running `npm run demo` or `npm run e2e:full`.
- **Contract artifact missing:** Run `npm run compile` and `npm run export-abi` inside `contracts/`, or re-run `npm run setup`.
- **Similarity service down:** Check `http://localhost:8000/health` returns `{"status":"ok"}`.

---

## Limitations

1. **Lexical similarity (TF-IDF):** TF-IDF + cosine similarity relies on shared vocabulary and bigrams. Heavily paraphrased inventions describing the same concept with different synonyms can score below the `0.40` threshold. Semantic embeddings would improve recall.
2. **Single trusted backend writer:** The smart contract restricts write calls to `onlyBackend`. While the contract itself independently enforces PAO signature verification, nonce uniqueness, append-only history, and filing-timestamp ordering, the system trusts the backend writer for routing calls and initial timestamping.
3. **Local blockchain only:** Hardhat local chain state is ephemeral and resets on restart or `/demo/reset`.
4. **In-memory MongoDB default:** Off-chain metadata (users, applications, notifications, audit logs) is lost when the backend stops unless `MONGO_URI` is configured.
5. **Demo mode security:** `DEMO_MODE=true` enables public test keys, filing-date overrides, and destructive reset endpoints. It must **never** be enabled in real use.
6. **Legal authority:** This framework records and verifies PAO decisions cryptographically; it does not replace the legal authority or technical judgement of human patent examiners.
