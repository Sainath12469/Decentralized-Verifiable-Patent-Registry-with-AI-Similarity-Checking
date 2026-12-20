# MASTER BUILD PROMPT: Decentralized & Verifiable Patent Management Framework (Blockchain)

> Paste everything below this line into your coding agent (Claude Code, Cursor, Copilot agent, Codex, etc.).
> The agent needs: internet access, a terminal, Node.js 20+, Python 3.10+, and permission to install packages.
> MongoDB is NOT required (an in-memory MongoDB is used by default).

---

## 0. ROLE AND MISSION

You are an autonomous senior full-stack and blockchain engineer. Build, from an empty folder, a **complete, runnable, tested** prototype called **Patent Chain**: a decentralized and verifiable patent management framework on an Ethereum-compatible local blockchain.

When you finish, a person must be able to run **two commands** (`npm run setup`, then `npm run demo`), open a browser, and immediately test everything with **pre-loaded temporary data**, including both conflict cases (Case I and Case II, defined in section 6). An automated end-to-end suite must prove every rule passes.

**Core principle (must be visible in the design): AI suggests, humans decide, rules verify, the blockchain records.**
The AI similarity score only routes applications. It never approves, rejects or invalidates anything. The blockchain records decisions; it never makes them. The system supports the legal authority of the Patent Approval Office (PAO) and does not replace it.

---

## 1. OPERATING RULES (NON-NEGOTIABLE)

1. **Work stage by stage** (section 5). Do not start stage N+1 until stage N's **gate** passes. A gate means you actually ran the listed commands and they succeeded. Never claim something works without running it.
2. **Do not skip, stub, or leave placeholders.** No `TODO`, no `// implement later`, no fake or mocked blockchain in the end-to-end tests, no hard-coded success. Every endpoint, screen, script and test listed here must exist and work.
3. **Everything must run on Windows 10/11, macOS and Linux.** Use Node scripts (not bash-only scripts), `path.join`, and `cross-env` / `concurrently`. No `&&`-chained shell assumptions in package.json scripts that break on Windows `cmd`.
4. **If a command fails, debug and fix it.** Do not work around by weakening a test. If something truly cannot be done in your environment, say so explicitly in the final report. Do not hide it.
5. **Keep a running log** in `BUILD_LOG.md`: for each stage, what you built, commands run, results (paste real output summaries), and problems fixed.
6. **Exact names matter.** Use the enum orders, function signatures, status names, endpoint paths and field names in this prompt exactly. The contract, backend and frontend must agree.
7. **Security/safety limits:** the private keys used are the public Hardhat test keys and are for the local chain only. Never put real secrets in the repo. `DEMO_MODE` features must be disabled by default in `.env.example`... except where the demo needs them (see section 4.9), and every demo-only feature must be clearly labelled in code and docs.
8. At the end, produce the **final report** (section 11) with real results.

---

## 2. PRODUCT SUMMARY

Applicants (Individual or Organisation, joint filing allowed) file patents. The system fixes a **filing timestamp**, computes a **SHA-256 document hash**, runs an **AI (TF-IDF) similarity check**, and routes the application. The **PAO** performs the initial review and signs decisions with a private key. A **Solidity smart contract** keeps an **append-only** history of statuses and **itself verifies the PAO's ECDSA signature**. Anyone can publicly verify a patent's status and check an uploaded document against the on-chain hash.

### 2.1 Statuses

**On-chain `Status` enum (order is fixed):**
`0 NONE, 1 PENDING_CONFLICT_REVIEW, 2 APPROVED_PAO_SIGNED, 3 APPROVED_FILING_PRIORITY, 4 APPROVED_SIMILAR, 5 INVALID`

(`SUBMITTED` exists only off-chain; `NONE` means "no on-chain record".)

| Status | Meaning | `verify()` |
|---|---|---|
| SUBMITTED (off-chain) | Filed, not on chain | not valid |
| PENDING_CONFLICT_REVIEW | Later-filed patent with a conflict, waiting for PAO | not valid |
| APPROVED_PAO_SIGNED | Score below threshold, approved by PAO signature | valid |
| APPROVED_FILING_PRIORITY | Score at/above threshold, **older-filed** patent approved directly (no PAO conflict review) | valid |
| APPROVED_SIMILAR | PAO signed `SIMILAR_NOT_SAME` for the later-filed patent | valid |
| INVALID | PAO signed `OVERLAP_PROVED` for the later-filed patent | not valid |

**On-chain `DecisionType` enum (order is fixed):**
`0 NONE, 1 APPROVE, 2 PRIORITY, 3 FLAG, 4 OVERLAP_PROVED, 5 SIMILAR_NOT_SAME`

**Off-chain `workflowState`:** `SUBMITTED, RETURNED_FOR_CORRECTION, AWAITING_PAO_APPROVAL, AWAITING_PAO_DECISION, COMPLETED`

### 2.2 Roles
`INDIVIDUAL`, `ORGANISATION` (both "applicants") and `PAO`. PAO accounts are created only by the seed script, never by public registration.

---

## 3. TECH STACK AND REPO LAYOUT

| Part | Technology |
|---|---|
| Contract | Solidity **0.8.24**, optimizer on, **`viaIR: true`**, Hardhat **2.x** (`hardhat@^2.22`, `@nomicfoundation/hardhat-toolbox@^5`), ethers **v6**, Chai, hardhat-gas-reporter (via toolbox) |
| Backend | Node.js 20+, Express 4, Mongoose 8, ethers 6, jsonwebtoken, bcryptjs, multer, helmet, cors, express-rate-limit, axios, **mongodb-memory-server** (default DB), **jest + supertest** for backend tests |
| Similarity | Python 3.10+, FastAPI, uvicorn, scikit-learn, pydantic, **pytest** |
| Frontend | React 18 + Vite 5, axios, ethers 6 |
| Orchestration | Root `package.json` with `concurrently`, `cross-env`, `wait-on` |

```
patent-chain/
├── package.json                 # root orchestration scripts (section 4.10)
├── README.md  API.md  DEMO.md  BUILD_LOG.md
├── contracts/                   # Hardhat project
│   ├── contracts/PatentRegistry.sol
│   ├── test/PatentRegistry.test.js
│   ├── scripts/{deploy.js, export-abi.js}
│   ├── hardhat.config.js
│   └── deployment.json          # written by deploy (gitignored)
├── backend/
│   ├── src/{server.js, app.js, config.js, errors.js, db.js}
│   ├── src/models/{User,Application,Notification,FailedDecision}.js
│   ├── src/middleware/{auth.js, validate.js}
│   ├── src/services/{hash,signature,blockchain,similarity,routing,notify,demo}.js
│   ├── src/routes/{auth,applications,pao,conflicts,patents,notifications,system,demo}.js
│   ├── scripts/{seed.js, sign-decision.js}
│   ├── tests/*.test.js          # jest + supertest
│   └── .env.example
├── similarity/{scoring.py, main.py, requirements.txt, tests/test_scoring.py}
├── frontend/{index.html, vite.config.js, package.json, src/...}
├── demo/{patents.json, *.txt}   # temporary/sample data (section 7)
└── e2e/run-e2e.js               # real end-to-end scenarios (section 9)
```

---

## 4. DETAILED SPECIFICATION

### 4.1 Smart contract: `PatentRegistry.sol`

Storage key: `bytes32 id = keccak256(utf8(applicationId))` (`ethers.id(applicationId)` off-chain).

```solidity
enum Status { NONE, PENDING_CONFLICT_REVIEW, APPROVED_PAO_SIGNED, APPROVED_FILING_PRIORITY, APPROVED_SIMILAR, INVALID }
enum DecisionType { NONE, APPROVE, PRIORITY, FLAG, OVERLAP_PROVED, SIMILAR_NOT_SAME }
struct Patent { bytes32 docHash; address owner; uint64 filingTimestamp; Status status; bytes32 conflictsWith; bytes32 supersededBy; }
struct HistoryEntry { Status status; DecisionType decisionType; bytes32 decisionHash; bytes32 reference; uint64 timestamp; bytes signature; }
struct Decision { bytes32 nonce; uint64 issuedAt; bytes sig; }
address public immutable backend;  address public immutable pao;
mapping(bytes32=>bool) public usedNonce;
event StatusChanged(bytes32 indexed id, Status status, DecisionType decisionType, bytes32 decisionHash, bytes32 reference);
```

Functions (all writes are `onlyBackend`, revert string `"not backend"`):

| Function | Behaviour / required reverts |
|---|---|
| `registerPatent(bytes32 id, address owner, bytes32 docHash, uint64 filingTs, Decision d)` | Requires `!exists(id)` ("already recorded"); verifies PAO signature over the APPROVE digest; sets `APPROVED_PAO_SIGNED`; pushes history (DecisionType.APPROVE, decisionHash=digest, signature). |
| `approveByPriority(bytes32 id, address owner, bytes32 docHash, uint64 filingTs, bytes32 other)` | Requires `!exists(id)`, `exists(other)` ("other not recorded"), **`filingTs < patents[other].filingTimestamp` ("not older")**; sets `APPROVED_FILING_PRIORITY`, `conflictsWith=other`; history (PRIORITY, no signature). No PAO signature needed. |
| `flagPending(bytes32 id, bytes32 other)` | Requires both exist ("unknown patent"); current status is one of the three APPROVED_* ("not approved"); **`patents[id].filingTimestamp > patents[other].filingTimestamp` ("not later")**; sets `PENDING_CONFLICT_REVIEW`, `conflictsWith=other`; history (FLAG). |
| `recordPending(bytes32 id, address owner, bytes32 docHash, uint64 filingTs, bytes32 other)` | Case II. Requires `!exists(id)`, `exists(other)`, **`filingTs >= patents[other].filingTimestamp` ("not later")**; creates with `PENDING_CONFLICT_REVIEW`, `conflictsWith=other`; history (FLAG). |
| `applyDecision(bytes32 id, DecisionType t, bytes32 ref, Decision d)` | Requires exists, status == PENDING ("not pending"), `t` is OVERLAP_PROVED or SIMILAR_NOT_SAME ("bad decision type"), `ref == conflictsWith` ("wrong reference"), `filingTimestamp >= patents[ref].filingTimestamp` ("not later-filed"); verifies PAO signature; OVERLAP_PROVED → `INVALID` + `supersededBy=ref`; SIMILAR_NOT_SAME → `APPROVED_SIMILAR`; appends history. |
| `exists(id)`, `verify(id)`, `getPatent(id)`, `getHistory(id)` | `verify` true only for the three APPROVED_* statuses. `getPatent` returns the fields as a tuple. |
| `computeDigest(bytes32 id, bytes32 docHash, uint8 t, bytes32 ref, bytes32 nonce, uint64 issuedAt) pure returns (bytes32)` | Exposes the digest formula so tests can prove backend == contract. |

**Digest (exact):** `keccak256(abi.encode(id, docHash, uint8(t), ref, nonce, issuedAt))`. `ref = bytes32(0)` for APPROVE.
**Signature check (internal `_checkDecision`):** require `!usedNonce[nonce]` ("nonce used"); recover signer from `keccak256("\x19Ethereum Signed Message:\n32", digest)`; reject `sig.length != 65`, `v` not 27/28, and high-`s` malleable signatures; require `signer == pao` ("bad PAO signature"); then set `usedNonce[nonce]=true`.
**Invariants:** history arrays are append-only (no delete/edit functions); priority uses the stored `filingTimestamp` passed in, **never `block.timestamp`**; `block.timestamp` is used only for the history entry time.

### 4.2 Contract tests (all must pass; add any extra you think valuable)
1. normal registration → `APPROVED_PAO_SIGNED`, `verify` true, history length 1
2. wrong signer rejected ("bad PAO signature")
3. signature over a different document hash rejected
4. nonce reuse rejected ("nonce used")
5. only backend can write ("not backend") for **every** write function
6. `approveByPriority` for the older patent → `APPROVED_FILING_PRIORITY`, `conflictsWith` set
7. `approveByPriority` rejects a not-older patent ("not older"), and an equal timestamp
8. `flagPending` → PENDING, `verify` false; rejects non-approved and not-later cases
9. **Case I scenario outcome A:** P2 approved → P1 priority → P2 flagged → OVERLAP_PROVED → P2 `INVALID`, `supersededBy=P1`, P1 unchanged and valid, **P2 history = [APPROVED_PAO_SIGNED, PENDING, INVALID] with the first entry intact**
10. **Case I outcome B:** SIMILAR_NOT_SAME → P2 `APPROVED_SIMILAR`, valid, P1 unchanged
11. `applyDecision` rejects: not pending, wrong reference, APPROVE type, not-later-filed
12. **Case II:** `recordPending` for the later-filed patent, then both outcomes
13. `verify()` false for unknown ids, PENDING and INVALID
14. `computeDigest` equals the digest computed in JS (ethers `AbiCoder` + `keccak256`)
15. events emitted with correct args; history entries contain correct decisionType/reference/signature
16. gas report printed for every write function (save to `contracts/gas-report.txt`)

### 4.3 Similarity service (Python, FastAPI, port 8000)

`scoring.py`, a **pure function** `evaluate(application, corpus)`:
- Text parts: `body = title + abstract + description`, `claims`.
- TF-IDF (`TfidfVectorizer(stop_words="english", ngram_range=(1,2), sublinear_tf=True)`), fit on `[target] + others` separately for body and for claims; cosine similarity of target vs each.
- **`score = 0.4*cos(body) + 0.6*cos(claims)`**, **`claimOverlap = cos(claims)`**, rounded to 4 d.p.
- Returns `{ "score": best score, "matches": [{applicationId, score, claimOverlap}] sorted desc }`; empty corpus → score 0, no matches; empty/degenerate text must not crash (score 0).

API: `POST /similarity/evaluate` body `{application:{id,title,abstract,description,claims,filingTimestamp?}, corpus:[...same...]}`; `GET /health` → `{"status":"ok"}`.
Tests (pytest): similar pair ≥ 0.40, unrelated < 0.10, symmetric-ish, empty corpus, empty text, ordering of matches.
**Calibration gate:** with the sample patents in section 7, the Case I/II similar pairs must score **≥ 0.45** and unrelated patents **≤ 0.10**. The default threshold is **0.40**. If a pair misses, adjust the *sample text* (not the formula) until it passes, and print the calibration table into `BUILD_LOG.md`.

### 4.4 Backend (Express, port 5000, base path `/api/v1`)

**Config** (`.env`, with `.env.example`): `PORT=5000`, `MONGO_URI` (optional; if empty/unset → start `mongodb-memory-server`), `JWT_SECRET`, `RPC_URL=http://127.0.0.1:8545`, `CHAIN_ID=31337`, `SIMILARITY_URL=http://localhost:8000`, `SIMILARITY_THRESHOLD=0.40`, `UPLOAD_DIR=./uploads`, `DEMO_MODE`, optional `CONTRACT_ADDRESS`, `BACKEND_PRIVATE_KEY`, `PAO_ADDRESS` (if unset, **read `contracts/deployment.json`** and in DEMO_MODE default the keys to Hardhat accounts #0 (backend) and #1 (PAO), clearly labelled "local test keys only").

**Errors:** every error returns `{ "error": { "code", "message" } }`. Codes/status: 400 `BAD_REQUEST`/validation, 401 `NO_TOKEN`/`BAD_TOKEN`/`BAD_LOGIN`, 403 `FORBIDDEN`, 404 `NOT_FOUND`/`NOT_ON_CHAIN`, 409 `BAD_STATE`/`EXISTS`, 422 `INVALID_SIGNATURE`/`HASH_MISMATCH`/`WRONG_REFERENCE`/`BAD_DECISION_TYPE`/`NONCE_INVALID`, 502 `SIMILARITY_DOWN`, 500 `CHAIN_REVERT`/`SERVER_ERROR`.

**Models (Mongoose):**
- `User{name,email(unique,lowercase),passwordHash,role,organisationName,walletAddress}`
- `Application{applicationId(unique "PAT-YYYY-NNNN"), applicantId, applicationType(INDIVIDUAL|JOINT), coApplicants[], title, abstract, description, claims, documentPath, documentHash("0x"+sha256 of file bytes), filingTimestamp(Date, immutable after creation), ownerAddress, workflowState, remarks, chainStatus, conflictsWith(applicationId), supersededBy, txHashes[{label,hash,at}], similarityScore, similarityReport(Mixed), pendingPayload(Mixed)}`
- `Notification{userId,applicationId,message,read}`; `FailedDecision{applicationId,code,message,payload,signature}` (+timestamps).

**Core rules (implement exactly):**

*Submission:* validate fields; file required (PDF/TXT, ≤10 MB); fix `filingTimestamp = now` (**if `DEMO_MODE=true` and `filingDateOverride` is given, use it**; otherwise ignore it); compute SHA-256 of the file bytes; `workflowState=SUBMITTED`, `chainStatus=SUBMITTED`. JOINT only for ORGANISATION.

*Resubmission:* only when `RETURNED_FOR_CORRECTION`; recompute hash; **filing timestamp unchanged**; back to `SUBMITTED`.

*Initial review* (`POST /pao/applications/:id/initial-review`, body `{outcome: COMPLETE|INCOMPLETE, remarks}`): only from `SUBMITTED` (else 409). INCOMPLETE → `RETURNED_FOR_CORRECTION` + notify. COMPLETE → run **routing** below in the same request.

*Routing (`services/routing.js`):*
1. `corpus` = all other applications with `chainStatus ∈ {APPROVED_PAO_SIGNED, APPROVED_FILING_PRIORITY, APPROVED_SIMILAR, PENDING_CONFLICT_REVIEW}`.
2. Call similarity service. Store score + report (+ threshold).
3. If corpus empty **or** `score < threshold` → `route: NORMAL`, `workflowState=AWAITING_PAO_APPROVAL`.
4. Else let **Y** = top match, **X** = this application.
   - **X filed strictly earlier than Y (Case I):** `approveByPriority(X, Y)` → X `APPROVED_FILING_PRIORITY`, `workflowState=COMPLETED`, `conflictsWith=Y`. Then if Y is not already PENDING: `flagPending(Y, X)` → Y `PENDING_CONFLICT_REVIEW`, `workflowState=AWAITING_PAO_DECISION`, `conflictsWith=X`. `route: CONFLICT_OLDER`. Notify both.
   - **Otherwise (X later or equal, Case II):** `recordPending(X, Y)` → X `PENDING_CONFLICT_REVIEW`, `AWAITING_PAO_DECISION`, `conflictsWith=Y`. `route: CONFLICT_LATER`. Notify.
5. Priority is always from stored filing timestamps, **never review order**.

*Decision payload & signing:* `GET /pao/applications/:id/decision-payload?decisionType=`:
- state `AWAITING_PAO_APPROVAL` → only `APPROVE`; state `AWAITING_PAO_DECISION` → only `OVERLAP_PROVED` | `SIMILAR_NOT_SAME`; otherwise 409.
- Payload `{applicationId, documentHash, decisionType, referenceApplicationId ("" for APPROVE, else conflictsWith), nonce (32 random bytes hex), issuedAt (ISO)}` stored as the app's single `pendingPayload`; response `{payload, digest}` with digest = the exact formula in 4.1 (`unix(issuedAt)` seconds).
- PAO signs `digest` with EIP-191 `personal_sign` over the 32 raw bytes (`wallet.signMessage(getBytes(digest))`).

*Verification (`verifyDecision`) – three checks; ANY failure: log a `FailedDecision`, respond **422**, send **NO transaction**, leave status unchanged:*
1. recovered signer == registered PAO address (`INVALID_SIGNATURE`);
2. `applicationId` + `documentHash` match the stored app, and for non-APPROVE the `referenceApplicationId == conflictsWith` (`HASH_MISMATCH` / `WRONG_REFERENCE`);
3. `decisionType` is allowed for the current state (`BAD_DECISION_TYPE`), and payload equals the issued `pendingPayload` (nonce/issuedAt/type) (`NONCE_INVALID`).

*Approval* `POST /pao/applications/:id/approval {payload, signature}` → verify → `registerPatent` → `APPROVED_PAO_SIGNED`, COMPLETED, clear pendingPayload, notify.
*Decision* `POST /pao/applications/:id/decision {payload, signature}` → only if `AWAITING_PAO_DECISION` and `PENDING_CONFLICT_REVIEW` → verify → `applyDecision` → `INVALID` (+`supersededBy`) or `APPROVED_SIMILAR`, COMPLETED, notify **both** applicants.

*Blockchain mirror:* MongoDB mirrors chain status for fast queries, but `/patents/*` endpoints read **directly from the chain** (source of truth). History references (hashes) are mapped back to readable application IDs.

**Endpoint list (all under `/api/v1`):**

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | /auth/register | public | Individual/Organisation register (password ≥ 8, bcrypt) |
| POST | /auth/login | public | JWT (8h) + user |
| GET | /auth/me | any | profile |
| POST | /applications | applicant | multipart submit (fields + `document` file) |
| GET | /applications | any | list (applicant: own; PAO: all; filters `workflowState,status,page,limit`) |
| GET | /applications/:id | owner/PAO | full record |
| GET | /applications/:id/status | owner/PAO | states + tx hashes |
| GET | /applications/:id/similarity-report | owner/PAO | score + matches |
| GET | /applications/:id/history | owner/PAO | on-chain history |
| GET | /applications/:id/document | owner/PAO | download |
| PUT | /applications/:id/resubmit | owner | after correction |
| GET | /pao/queue?type=initial\|approval\|conflict | PAO | work queues |
| POST | /pao/applications/:id/initial-review | PAO | COMPLETE / INCOMPLETE (+routing) |
| GET | /pao/applications/:id/decision-payload | PAO | payload + digest |
| POST | /pao/applications/:id/approval | PAO | normal path |
| POST | /pao/applications/:id/decision | PAO | conflict path |
| GET | /pao/audit/failed-decisions | PAO | rejected decisions log |
| GET | /conflicts, /conflicts/:id | PAO | both patents, older/later, claim overlap, report |
| GET | /patents/:id | public | on-chain record |
| GET | /patents/:id/history | public | on-chain history |
| GET | /patents/:id/verify | public | `{valid,status}` |
| POST | /patents/verify-document | public | multipart `applicationId`+`file` → `{match, computedHash, onChainHash}` |
| GET | /notifications · PATCH /notifications/:id/read | any | notifications |
| GET | /health | public | `{backend,mongo,chain,similarity}` each ok/down |
| GET | /config | public | threshold, contract address, PAO address, chain id, demoMode |
| POST | /demo/reset | **DEMO_MODE only** | wipe DB, **redeploy a fresh contract** from the compiled artifact, re-seed users (+ optional demo data) so scenarios are repeatable |
| POST | /demo/load-sample | **DEMO_MODE only** | load the sample patents (section 7) as SUBMITTED applications |

Security: helmet, CORS limited to the frontend origin, rate-limit on `/auth`, input validation on every route, ownership checks (an applicant can never read another's application), upload size/type limits, JWT expiry, no secrets in responses, `passwordHash` never returned.

### 4.5 `sign-decision.js` (CLI helper that plays the PAO)
`node scripts/sign-decision.js <applicationId> <APPROVE|OVERLAP_PROVED|SIMILAR_NOT_SAME> [--key 0x..]`: logs in as PAO, fetches the payload, signs, posts to the right endpoint, prints the result. `--key` with a wrong key must demonstrate the 422 rejection.

### 4.6 Frontend (React + Vite, port 5173)
Screens (clean, usable, responsive, status badges coloured: green = APPROVED_*, red = INVALID, amber = PENDING/other):
1. **Login / Register** (role choice; one-click **"Fill demo login"** buttons for the seeded users when `/config` says `demoMode`).
2. **Applicant dashboard:** list with workflow state, on-chain status badge, similarity score, conflicts/supersededBy, PAO remarks, tx hashes, and an **on-chain history timeline** per application. Resubmit form when returned.
3. **Submit patent:** title, abstract, description, claims, file, JOINT toggle for organisations, and (demo mode only) a "filing date override" field with preset buttons "Jan 10 / Jan 12".
4. **PAO console:** three queues (initial, approval, conflict). Initial: Complete / Return (with remarks). Approval: sign. Conflict: side-by-side comparison of both patents (filing dates, **which is older**, claims, similarity/claim overlap) with two buttons: *Overlap proved* / *Similar, not same*. **Two signing modes:** MetaMask (`BrowserProvider`), and **"Demo wallet"** (an in-browser ethers `Wallet` using the PAO test key, prefilled only when demoMode) so everything works without MetaMask. Also a "Sign with WRONG key" demo button (demoMode only) to show rejection. Show the audit log of failed decisions.
5. **Public Verify page (no login):** check a patent's valid flag/status, full history timeline, upload a file to compare with the on-chain hash (MATCH / MISMATCH with both hashes).
6. **Notifications** screen. **Demo panel** (demoMode only): buttons "Reset everything", "Load sample patents", "Run scenario Case I", "Run scenario Case II".
All API errors shown to the user in plain language.

### 4.7 Seed data (`backend/scripts/seed.js`, also used by `/demo/reset`)
Users (password for all: `Demo#12345`, PAO: `PaoPass#123`):
- `alice@example.com` INDIVIDUAL "Alice Rao"
- `bob@example.com` INDIVIDUAL "Bob Khan"
- `acme@example.com` ORGANISATION "Acme Research" (org name "Acme Research Pvt Ltd")
- `pao@patentoffice.test` PAO "Patent Approval Office"

### 4.8 Sample patents
See section 7 (you must create `demo/patents.json` and matching `.txt` files).

### 4.9 Demo-mode features (documented as demo-only, default off in `.env.example`, on in `npm run demo`)
`filingDateOverride`, `/demo/*` endpoints, default Hardhat keys, prefilled demo logins, demo wallet signing, "wrong key" button.

### 4.10 Root scripts (cross-platform)
| Script | Does |
|---|---|
| `npm run setup` | install deps in `contracts`, `backend`, `frontend`; create Python venv and `pip install -r similarity/requirements.txt`; compile contracts; copy `.env.example` files |
| `npm run demo` | start Hardhat node → wait → deploy → start similarity → start backend (DEMO_MODE=true, in-memory Mongo) → seed users → start frontend; print URLs and logins |
| `npm run test:contracts` / `test:similarity` / `test:backend` / `test` | each suite; `test` runs all |
| `npm run e2e` | with the stack running, run `e2e/run-e2e.js` (section 9) and print a PASS/FAIL table; exit code non-zero on any failure |
| `npm run reset` | call `/demo/reset` |
| `npm run e2e:full` | start stack, run e2e, stop stack (CI style) |

---

## 5. STAGES (build in this order; pass each gate)

**Stage 0: Environment check.** Verify `node -v >= 20`, `python --version >= 3.10`, internet/npm works. Create repo, `.gitignore` (node_modules, .env, uploads, artifacts, cache, deployment.json, venv, __pycache__, dist), `BUILD_LOG.md`. *Gate:* versions printed in the log.

**Stage 1: Skeleton & tooling.** Folder layout, root `package.json` scripts (stubs allowed ONLY for later stages, replaced by the end), `.env.example` files. *Gate:* `npm run setup` completes on a clean checkout.

**Stage 2: Smart contract.** Implement 4.1 and all tests in 4.2, `deploy.js` (account #0 backend, #1 PAO, writes `deployment.json`), `export-abi.js`. *Gate:* `npm run test:contracts` all green; gas report saved; log the test list and count.

**Stage 3: Similarity service.** Implement 4.3 and tests. *Gate:* `pytest` green; calibration table with the section-7 samples logged (similar ≥ 0.45, unrelated ≤ 0.10); `uvicorn` health responds.

**Stage 4: Backend foundation.** config, errors, db (memory-server default), models, auth routes + middleware, validation, `/health`, `/config`. *Gate:* jest tests for auth (register, duplicate, login, bad login, role checks, JWT expiry/invalid) pass.

**Stage 5: Backend services.** `hash`, `signature` (digest, newPayload, verifyDecision with the 3 checks), `blockchain` (ethers wrapper, ABI from the compiled artifact, revert → `CHAIN_REVERT`, hash→id mapping), `similarity` client, `routing`, `notify`. *Gate:* unit tests, including **backend `digestOf` == contract `computeDigest`** and each verifyDecision failure code.

**Stage 6: Backend routes.** All endpoints in 4.4 including `/demo/*`, `sign-decision.js`, seed script. *Gate:* supertest integration tests for every endpoint's happy path and main error paths; role/ownership tests; `DEMO_MODE=false` ignores `filingDateOverride` and hides `/demo/*`.

**Stage 7: Demo data.** `demo/patents.json` + `.txt` files (section 7), `/demo/load-sample`, seed. *Gate:* load-sample creates the sample applications with correct fixed filing dates.

**Stage 8: Frontend.** All screens in 4.6. *Gate:* `npm run build` succeeds; manually drive the Case I flow through the real UI using the in-browser demo wallet and confirm results (describe what you did in the log; if you can automate with Playwright, add it).

**Stage 9: End-to-end suite.** Implement `e2e/run-e2e.js` (section 9) against the **real** running stack (real chain, real backend, real similarity service). *Gate:* `npm run e2e:full` prints all scenarios PASS and exits 0, **twice in a row** (proving reset/repeatability).

**Stage 10: Docs & polish.** `README.md` (quick start, architecture, statuses, how to run demo & tests, troubleshooting), `API.md` (every endpoint with request/response examples), `DEMO.md` (step-by-step click/curl demo script for each scenario with expected outcomes). Remove dead code, consistent formatting, no unused deps. *Gate:* a fresh clone follows README exactly and reaches a green `npm run e2e:full`.

**Stage 11: Final verification & report** (section 11).

---

## 6. THE CONFLICT CASES (must be implemented, tested end to end, and demoable)

Both cases hold when the similarity score is **at or above the threshold**. Priority is from the **filing timestamp**.

### Case I: the older-filed patent is reviewed second (matches the PDF's Fig 4.2 note: U1 filed Jan 10, U2 filed Jan 12 and was already registered)

| Date | Event | Chain / result |
|---|---|---|
| Jan 10 | P1 submitted | P1 SUBMITTED, filing Jan 10 |
| Jan 12 | P2 submitted | P2 SUBMITTED, filing Jan 12 |
| Jan 16 | P2 reviewed first: nothing similar on chain → NORMAL; PAO signs APPROVE | `registerPatent` → **P2 APPROVED_PAO_SIGNED** |
| Jan 20 | P1 reviewed: score ≥ threshold vs P2; **P1 is older** | `approveByPriority(P1)` → **P1 APPROVED_FILING_PRIORITY** (no PAO conflict review for P1); `flagPending(P2)` → **P2 PENDING_CONFLICT_REVIEW** (verify = false), P2 sent to PAO |
| Outcome A | PAO signs `OVERLAP_PROVED` for P2 | **P2 INVALID**, `supersededBy=P1`; P1 stays valid |
| Outcome B | PAO signs `SIMILAR_NOT_SAME` for P2 | **P2 APPROVED_SIMILAR**; P1 unchanged |
| Outcome C | PAO signature invalid | **no transaction**, P2 stays PENDING, failure logged |

P2's history (outcome A): `APPROVED_PAO_SIGNED` (Jan 16) → `PENDING_CONFLICT_REVIEW` → `INVALID`. **The first entry must still be there.**

### Case II: the later-filed patent is reviewed second
Q1 filed Jan 10 and reviewed first → NORMAL → `APPROVED_PAO_SIGNED`. Q2 (similar, filed Jan 12) reviewed second → score ≥ threshold, **Q2 is later** → `recordPending(Q2, Q1)` → **Q2 PENDING_CONFLICT_REVIEW**, sent to PAO; Q1 untouched. PAO then signs `OVERLAP_PROVED` → **Q2 INVALID** (`supersededBy=Q1`) or `SIMILAR_NOT_SAME` → **Q2 APPROVED_SIMILAR**. Run both outcomes (use two independent Q pairs).

*(If the "Case I / Case II" in your source PDF is meant differently, follow the definitions above; they are the design the author agreed.)*

---

## 7. TEMPORARY / SAMPLE DATA TO CREATE (`demo/`)

Create `demo/patents.json` (array of objects: `key, applicantEmail, applicationType, filingDate, title, abstract, description, claims`) and one `.txt` per patent containing the title, abstract, description and claims (this file is what gets hashed/uploaded).

**Required patents (write realistic 150-250 word technical texts; use the texts below verbatim for the first three):**

| Key | Applicant | Filing date | Role |
|---|---|---|---|
| P1 | alice | 2026-01-10T09:00:00Z | Case I older patent (wireless charging coil) |
| P2 | bob | 2026-01-12T09:00:00Z | Case I later patent (variant of P1) |
| P3 | alice | 2026-01-11T09:00:00Z | unrelated (water filter), normal path |
| P1B / P2B | alice / bob | Jan 10 / Jan 12 | second Case I pair for outcome B (new topic, e.g. smart irrigation controller) |
| Q1 / Q2 | acme / alice | Jan 10 / Jan 12 | Case II pair for outcome A (new topic, e.g. foldable solar panel) |
| Q1B / Q2B | acme / bob | Jan 10 / Jan 12 | Case II pair for outcome B (new topic, e.g. battery thermal management) |
| R1 | acme (JOINT with co-applicants "Beta Labs") | Jan 15 | joint-application demo, unrelated, normal path |
| T1 | alice | Jan 16 | file used for the **tamper test** and the **return-for-correction test** |

Each similar pair must differ in wording (not copy-paste) but share the same technical idea and near-identical claims structure so the TF-IDF score is ≥ 0.45; each unrelated patent must be ≤ 0.10 against every other topic. Verify with the calibration script.

**P1:** *Title:* Inductive wireless charging coil with adaptive alignment. *Abstract:* A wireless charging system for portable electronic devices uses a planar inductive coil and an alignment sensor that adjusts the transmitting coil position to maximise power transfer efficiency. *Description:* The charging pad contains a planar transmitting coil, a magnetic alignment sensor, and a controller. The sensor detects the position of the receiving coil in the device. The controller moves the transmitting coil through a small actuator until the coupling between the two coils is maximised. Power is then transferred by magnetic induction to charge the battery of the portable device. The system reduces energy loss caused by misalignment of the coils. *Claims:* 1. A wireless charging system comprising a planar transmitting coil, a magnetic alignment sensor, and a controller configured to move the transmitting coil to maximise inductive coupling with a receiving coil. 2. The system of claim 1 wherein the alignment sensor detects the position of the receiving coil. 3. The system of claim 1 wherein the controller drives an actuator to move the transmitting coil. 4. The system of claim 1 wherein power is transferred by magnetic induction to charge a battery of a portable device.

**P2:** *Title:* Adaptive coil positioning for inductive wireless power transfer. *Abstract:* A wireless power transfer pad for portable devices uses a planar induction coil and a magnetic position sensor so that the transmitting coil is moved to improve coupling and increase charging efficiency. *Description:* The charging pad comprises a planar transmitting coil, a magnetic position sensor and a control unit. The sensor determines where the receiving coil of the portable device sits. The control unit moves the transmitting coil with a small actuator until the coupling between the coils is at its maximum. Energy is then transferred by magnetic induction to charge the battery of the device, which reduces losses due to coil misalignment. A temperature sensor may also be included. *Claims:* 1. A wireless power transfer system comprising a planar transmitting coil, a magnetic position sensor, and a control unit configured to move the transmitting coil to maximise inductive coupling with a receiving coil. 2. The system of claim 1 wherein the position sensor detects the location of the receiving coil. 3. The system of claim 1 wherein the control unit drives an actuator to move the transmitting coil. 4. The system of claim 1 further comprising a temperature sensor.

**P3:** *Title:* Gravity-fed ceramic water filter with silver-coated candle. *Abstract:* A household water purification vessel uses a ceramic filter candle coated with silver to remove bacteria and sediment from drinking water without electricity. *Description:* Untreated water is poured into an upper chamber made of food grade plastic. Gravity pulls the water through a porous ceramic candle impregnated with colloidal silver. Sediment is retained on the candle surface while bacteria are inactivated by the silver. Clean water collects in the lower chamber and is dispensed through a tap. The candle can be cleaned by brushing under running water. *Claims:* 1. A water purification vessel comprising an upper chamber, a porous ceramic candle coated with silver, and a lower collection chamber with a tap, wherein water flows through the candle under gravity. 2. The vessel of claim 1 wherein the candle is cleanable by brushing. 3. The vessel of claim 1 wherein the chambers are made of food grade plastic.

(Reference scores measured with the exact formula in 4.3: P1↔P2 ≈ 0.47–0.49, P3 vs either ≈ 0.02.)

---

## 8. REQUIRED BACKEND TESTS (jest + supertest, in addition to stage gates)

Auth (register/login/roles/expiry); submission (validation, file limits, hash correctness vs an independently computed SHA-256, filing timestamp fixed, override ignored when `DEMO_MODE=false`); ownership (applicant A cannot read applicant B's application, cannot call `/pao/*`); resubmission keeps the filing timestamp; routing unit tests with mocked similarity+chain for NORMAL / CONFLICT_OLDER / CONFLICT_LATER / empty corpus / equal timestamps / Y already pending; `verifyDecision` for each failure code (wrong key, tampered hash, wrong reference, wrong type for state, reused/unissued nonce) asserting **no chain call** and a `FailedDecision` row; double-decision returns 409; `/patents/verify-document` match and mismatch.

---

## 9. END-TO-END SUITE (`e2e/run-e2e.js`): real stack, real chain, no mocks

Start with `POST /demo/reset` + `POST /demo/load-sample`, then execute and **assert** each scenario (print `PASS/FAIL` with the observed values; non-zero exit on any failure):

| # | Scenario | Key assertions |
|---|---|---|
| E1 | Normal path with P3 | route NORMAL; PAO signs APPROVE; status APPROVED_PAO_SIGNED; `/verify` true; history length 1; on-chain `docHash` == SHA-256 of the file |
| E2 | **Case I outcome A** (P1/P2) | P2 reviewed first → NORMAL → approved; P1 reviewed → route CONFLICT_OLDER; P1 `APPROVED_FILING_PRIORITY` with **no PAO signature step**; P2 `PENDING_CONFLICT_REVIEW` and `/verify` false; conflict visible in `/conflicts`; PAO signs OVERLAP_PROVED → P2 INVALID, `supersededBy=P1`, P1 valid; **P2 history is exactly [APPROVED_PAO_SIGNED, PENDING_CONFLICT_REVIEW, INVALID] and entry 0 unchanged**; both applicants have notifications |
| E3 | **Case I outcome B** (P1B/P2B) | same setup; SIMILAR_NOT_SAME → P2B `APPROVED_SIMILAR`, valid; P1B unchanged |
| E4 | **Case I outcome C** | after conflict, PAO decision signed with the WRONG key → 422 `INVALID_SIGNATURE`; **no new history entry**; status still PENDING; `/pao/audit/failed-decisions` has the entry; correct signature afterwards then succeeds |
| E5 | **Case II outcome A** (Q1/Q2) | Q1 approved first; Q2 reviewed → CONFLICT_LATER; Q2 `PENDING_CONFLICT_REVIEW`; Q1 untouched; OVERLAP_PROVED → Q2 INVALID `supersededBy=Q1` |
| E6 | **Case II outcome B** (Q1B/Q2B) | SIMILAR_NOT_SAME → Q2B `APPROVED_SIMILAR` |
| E7 | Tamper detection | `verify-document` with the original file → match true; with a 1-character-modified copy → match false and different hashes |
| E8 | Replay/forgery set | tampered payload hash → 422; payload not issued by system → 422; replaying a used payload → 409 (state) and the contract also rejects a reused nonce when called directly |
| E9 | Return for correction | INCOMPLETE → `RETURNED_FOR_CORRECTION`; resubmit with a new file → **same filing timestamp**, new hash, back to SUBMITTED |
| E10 | Joint application | ORGANISATION files JOINT (R1) with co-applicants; normal path completes |
| E11 | Access control | applicant cannot read another's application (403); non-PAO cannot call `/pao/*` (403); no token (401); public `/patents/*` work without login |
| E12 | Repeatability | `POST /demo/reset` then re-run E1–E2 → still PASS |

Also print a final summary table and measured metrics: average write latency (ms) per contract function over repeated runs, gas per function (from the gas report), average `verify` read time, tamper detection rate (over ≥ 20 random modifications → must be 100%).

---

## 10. QUALITY BAR (definition of "strong and fully complete")

- All stage gates passed; `npm run test` green; `npm run e2e:full` green twice.
- Zero placeholders/TODOs; no secrets in git; lints/format consistent; meaningful error messages; every route validated.
- The contract enforces rules **itself** (priority, signature, append-only); the backend is not the only defence.
- The UI lets a non-technical person run Case I and Case II start to finish, including sign, reject, verify and tamper checks, with no terminal needed after `npm run demo`.
- Docs are accurate to the final code (endpoint list in `API.md` must match the implementation).
- `README.md` states honestly the limitations: lexical (TF-IDF) similarity can miss differently worded patents; single backend writer trusted for rule-based steps; local chain only; demo mode must never be enabled in real use; the framework records PAO decisions and does not replace the PAO's legal authority.

---

## 11. FINAL REPORT (print at the end and save as `FINAL_REPORT.md`)

1. Stage-by-stage checklist with PASS/FAIL and the exact commands used.
2. Counts: contract tests passed/total, pytest passed/total, jest passed/total, e2e scenarios passed/total.
3. The calibration table (similar vs unrelated scores) and the threshold used.
4. Gas per contract function, average write latency, average verify time, tamper detection rate.
5. Exact commands for the user: setup, demo, test, e2e, reset; URLs; demo logins.
6. Anything that could not be done or verified in your environment (be explicit; never claim untested things work).
7. A list of known limitations and suggested next steps.

**Start now with Stage 0. Do not ask for permission between stages; stop only if a stage gate cannot be passed after serious debugging, and then report precisely why.**
