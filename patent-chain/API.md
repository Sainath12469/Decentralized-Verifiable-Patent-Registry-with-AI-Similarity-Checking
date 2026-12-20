# Patent Chain — API Reference

Base URL: `http://localhost:5000/api/v1`

All errors return JSON in the shape:
```json
{ "error": { "code": "ERROR_CODE", "message": "Human-readable explanation" } }
```

### Standard Error Codes

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Validation error, missing/invalid file or field |
| 401 | `NO_TOKEN`, `BAD_TOKEN`, `BAD_LOGIN` | Missing/invalid/expired JWT or wrong credentials |
| 403 | `FORBIDDEN` | Role not permitted or accessing another applicant's record |
| 404 | `NOT_FOUND`, `NOT_ON_CHAIN` | Record/route not found or no on-chain record exists |
| 409 | `BAD_STATE`, `EXISTS` | Invalid workflow transition or duplicate email |
| 422 | `INVALID_SIGNATURE`, `HASH_MISMATCH`, `WRONG_REFERENCE`, `BAD_DECISION_TYPE`, `NONCE_INVALID` | PAO signature/payload verification failed (no tx sent; logged in `FailedDecision`) |
| 502 | `SIMILARITY_DOWN` | Similarity service unreachable |
| 500 | `CHAIN_REVERT`, `SERVER_ERROR` | Smart contract reverted or unexpected server error |

---

## Authentication (`/auth`, rate-limited)

### `POST /auth/register` (public)
Register an `INDIVIDUAL` or `ORGANISATION` account (`PAO` cannot be publicly registered). Password >= 8 characters.
- Request: `{ "name": "Priya", "email": "priya@example.com", "password": "Password#123", "role": "INDIVIDUAL" }`
  (For `ORGANISATION`, include `"organisationName": "..."`. Optional: `"walletAddress": "0x..."`.)
- Response `201`: `{ "token": "<jwt>", "user": { "id", "name", "email", "role", "organisationName", "walletAddress" } }`

### `POST /auth/login` (public)
- Request: `{ "email": "alice@example.com", "password": "Demo#12345" }`
- Response `200`: `{ "token": "<jwt (8h)>", "user": { ... } }`

### `GET /auth/me` (authenticated)
- Response `200`: `{ "user": { ... } }`

---

## Applications (`/applications`)

### `POST /applications` (`INDIVIDUAL` | `ORGANISATION`)
`multipart/form-data`:
- Fields: `title`, `abstract`, `description`, `claims`, optional `applicationType` (`INDIVIDUAL`|`JOINT`), `coApplicants` (JSON array or comma-separated; `JOINT` allowed for `ORGANISATION` only), optional `filingDateOverride` (ISO date — **honoured only when `DEMO_MODE=true`**).
- File field: `document` (PDF or TXT, max 10 MB).
- Response `201`: `{ "application": { ... } }`

### `GET /applications` (authenticated)
Applicants see only their own applications; PAO sees all.
- Query params: `workflowState`, `status`, `page` (default `1`), `limit` (default `50`, max `200`).
- Response `200`: `{ "items": [ ... ], "page": 1, "limit": 50, "total": 11 }`

### `GET /applications/:id` (owner | PAO)
- Response `200`: `{ "application": { ... } }`

### `GET /applications/:id/status` (owner | PAO)
- Response `200`: `{ "applicationId", "workflowState", "chainStatus", "conflictsWith", "supersededBy", "remarks", "txHashes" }`

### `GET /applications/:id/similarity-report` (owner | PAO)
- Response `200`: `{ "applicationId", "similarityScore", "threshold", "report" }`

### `GET /applications/:id/history` (owner | PAO)
Reads directly from the smart contract (`404 NOT_ON_CHAIN` if not yet recorded).
- Response `200`: `{ "applicationId", "history": [{ "status", "decisionType", "decisionHash", "reference", "timestamp", "at", "signature" }] }`

### `GET /applications/:id/document` (owner | PAO)
Downloads the stored document file.

### `PUT /applications/:id/resubmit` (owner, applicant role)
Only allowed when `workflowState === "RETURNED_FOR_CORRECTION"` (else `409 BAD_STATE`). `multipart/form-data` with required `document` (PDF/TXT) and optional `title`, `abstract`, `description`, `claims`. Recomputes `documentHash`; **`filingTimestamp` is immutable**.
- Response `200`: `{ "application": { ... } }`

---

## PAO Console (`/pao`, role `PAO` only)

### `GET /pao/queue?type=initial|approval|conflict`
- Response `200`: `{ "type": "initial", "items": [ ... ] }`

### `POST /pao/applications/:id/initial-review`
Only valid when `workflowState === "SUBMITTED"`.
- Request: `{ "outcome": "COMPLETE" | "INCOMPLETE", "remarks": "required for INCOMPLETE" }`
- Response `200`:
  - `INCOMPLETE`: `{ "application": { ... }, "route": null }`
  - `COMPLETE`: `{ "application": { ... }, "route": "NORMAL" | "CONFLICT_OLDER" | "CONFLICT_LATER", "similarityScore": 0.4667, "conflictWith": "PAT-2026-0002" | null, "matches": [ ... ] }`

### `GET /pao/applications/:id/decision-payload?decisionType=...`
- In `AWAITING_PAO_APPROVAL`: only `APPROVE`.
- In `AWAITING_PAO_DECISION`: only `OVERLAP_PROVED` or `SIMILAR_NOT_SAME`.
- Response `200`:
  ```json
  {
    "payload": {
      "applicationId": "PAT-2026-0002",
      "documentHash": "0x...",
      "decisionType": "OVERLAP_PROVED",
      "referenceApplicationId": "PAT-2026-0001",
      "nonce": "0x...",
      "issuedAt": "2026-01-20T10:00:00.000Z"
    },
    "digest": "0x..."
  }
  ```

### `POST /pao/applications/:id/approval`
Normal path (`AWAITING_PAO_APPROVAL`). Runs 3-check verification before calling `registerPatent`.
- Request: `{ "payload": { ... }, "signature": "0x..." }`
- Response `200`: `{ "application": { ... }, "transactionHash": "0x..." }`

### `POST /pao/applications/:id/decision`
Conflict path (`AWAITING_PAO_DECISION` and `PENDING_CONFLICT_REVIEW`). Runs 3-check verification before calling `applyDecision`.
- Request: `{ "payload": { ... }, "signature": "0x..." }`
- Response `200`: `{ "application": { ... }, "transactionHash": "0x..." }`

### `GET /pao/audit/failed-decisions`
- Response `200`: `{ "items": [{ "id", "applicationId", "code", "message", "payload", "signature", "createdAt" }] }`

---

## Conflicts (`/conflicts`, role `PAO` only)

### `GET /conflicts`
- Response `200`: `{ "items": [{ "id", "older", "later", "olderFiledFirst", "laterStatus", "similarityScore", "claimOverlap", "reportOf", "report", "pendingDecision" }] }`

### `GET /conflicts/:id`
- Response `200`: `{ "conflict": { ... } }`

---

## Public Patent Verification (`/patents`, no auth required)

All reads go directly to the smart contract (source of truth).

### `GET /patents/:id`
- Response `200`: `{ "patent": { "applicationId", "status", "docHash", "owner", "filingTimestamp", "filingDate", "conflictsWith", "supersededBy", "valid" } }`

### `GET /patents/:id/history`
- Response `200`: `{ "applicationId", "history": [ ... ] }`

### `GET /patents/:id/verify`
- Response `200`: `{ "applicationId", "valid": true, "status": "APPROVED_PAO_SIGNED" }`

### `POST /patents/verify-document`
`multipart/form-data`: fields `applicationId` and `file` (any file, max 10 MB; never saved to disk).
- Response `200`: `{ "applicationId": "PAT-2026-0001", "match": true, "computedHash": "0x...", "onChainHash": "0x..." }`

---

## Notifications (`/notifications`, authenticated)

### `GET /notifications`
- Response `200`: `{ "items": [{ "id", "userId", "applicationId", "message", "read", "createdAt" }], "unread": 1 }`

### `PATCH /notifications/:id/read`
- Response `200`: `{ "notification": { ... } }`

---

## System (public)

### `GET /health`
- Response `200`: `{ "backend": "ok", "mongo": "ok", "chain": "ok", "similarity": "ok" }`

### `GET /config`
- Response `200`: `{ "threshold": 0.4, "contractAddress": "0x...", "paoAddress": "0x...", "chainId": 31337, "demoMode": true }`

---

## Demo Only (`/demo`, mounted only when `DEMO_MODE=true`)

### `POST /demo/reset`
Wipes MongoDB and uploads, redeploys a fresh `PatentRegistry`, re-seeds the 4 demo users, and optionally loads the 11 sample patents.
- Request (optional): `{ "loadSample": true | false }`
- Response `200`: `{ "ok": true, "contractAddress": "0x...", "sample": { ... } | null, "note": "..." }`

### `POST /demo/load-sample`
Loads the 11 sample patents from `demo/patents.json` as `SUBMITTED` applications with their fixed filing dates.
- Response `200`: `{ "ok": true, "applications": { "P1": "PAT-2026-0001", ... }, "created": [ ... ], "alreadyLoaded": false }`
