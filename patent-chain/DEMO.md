# Patent Chain — Demo Script

Start the full stack:

```bash
cd patent-chain
npm run demo
```

Open **http://localhost:5173** and click **Demo Panel** in the top navigation bar (visible in demo mode).

---

## Option A: One-Click UI Demo Scenarios

1. Click **Demo Panel → Reset everything** and then **Load sample patents**.
   - Loads `P1`–`T1` (11 sample patents) with fixed filing dates.
2. Click **Run scenario Case I** to watch the complete Case I flow live:
   - `P2` (Jan 12) reviewed first → `NORMAL` → PAO signs `APPROVE` → `APPROVED_PAO_SIGNED`
   - `P1` (Jan 10, older!) reviewed second → `CONFLICT_OLDER` → `P1` gets `APPROVED_FILING_PRIORITY` (no PAO signature step), `P2` flagged `PENDING_CONFLICT_REVIEW`
   - PAO signs `OVERLAP_PROVED` for `P2` → `P2` becomes `INVALID` (`supersededBy = P1`) with append-only history `[APPROVED_PAO_SIGNED → PENDING_CONFLICT_REVIEW → INVALID]`
3. Click **Run scenario Case II** to watch the complete Case II flow live:
   - `Q1` (Jan 10) reviewed first → approved
   - `Q2` (Jan 12, later!) reviewed second → `CONFLICT_LATER` → `Q2` starts as `PENDING_CONFLICT_REVIEW` while `Q1` is untouched
   - PAO signs `OVERLAP_PROVED` → `Q2` becomes `INVALID` (`supersededBy = Q1`)
4. Click any of the **Inspect in Public Verify** buttons (`P1`, `P2`, `Q1`, `Q2`) to inspect on-chain validity and history timelines with no login.

---

## Option B: Manual Click-Through in the UI (Using Demo Wallet)

1. Click **Demo Panel → Reset everything**, then **Load sample patents**.
2. Click **Login / Register → Fill demo login → PAO (Patent Approval Office) → Sign In**.
3. Ensure **Signing Mode** at the top of PAO Console is **Demo wallet** (prefilled with public Hardhat account `#1`).
4. **Normal path (`P3`):**
   - In **Initial Review**, find `P3` (water filter) and click **Complete & Run Similarity Check** → `NORMAL`.
   - Switch to **Approval Queue**, click **Sign & Approve (APPROVE)** → `APPROVED_PAO_SIGNED`.
5. **Case I (`P1` vs `P2`, wireless charging coil):**
   - In **Initial Review**, review **`P2` (Jan 12)** first → `NORMAL`.
   - In **Approval Queue**, sign **`APPROVE`** for `P2` → `APPROVED_PAO_SIGNED`.
   - Return to **Initial Review**, review **`P1` (Jan 10)** → `CONFLICT_OLDER` (`P1` is immediately `APPROVED_FILING_PRIORITY`; `P2` moves to **Conflict Review**).
   - Switch to **Conflict Review**. Observe the side-by-side comparison showing `P1` marked **OLDER — FILING PRIORITY** and `P2` marked **LATER — UNDER REVIEW** with similarity score (`0.4667`) and claim overlap (`0.4907`).
   - *(Outcome C — Wrong Key test):* Click **Demo: Sign with WRONG key** on `P2` → HTTP `422 INVALID_SIGNATURE` error banner shown, `P2` stays `PENDING_CONFLICT_REVIEW`. Check the **Failed Decisions Audit** tab to see the logged rejection.
   - *(Outcome A — Overlap Proved):* Click **Overlap Proved (Mark Later INVALID)** → `P2` becomes `INVALID`, `supersededBy = P1`.
6. **Public Verify & Tamper Detection:**
   - Click **Public Verify** (top nav). Enter `P2`'s `applicationId` → shows **NOT VALID**, `INVALID`, and the 3-entry append-only timeline (`APPROVED_PAO_SIGNED` → `PENDING_CONFLICT_REVIEW` → `INVALID`).
   - Under **Verify Document Integrity**, enter `P3`'s ID and upload `demo/P3.txt` → green **MATCH**.
   - Copy `demo/P3.txt`, change one letter, upload the modified file → red **MISMATCH** with completely different SHA-256 hashes.
7. **Return for Correction (`T1`):**
   - As PAO, find `T1` in **Initial Review**, enter remarks `"Add charging port spec"`, click **Return for Correction**.
   - Logout, log in as **Alice Rao** (`alice@example.com` / `Demo#12345`).
   - In **Dashboard**, `T1` shows `RETURNED FOR CORRECTION` with remarks. Click **Resubmit Corrected Application**, upload a modified file, submit → `T1` returns to `SUBMITTED` with the **exact same filing timestamp** and a new hash.

---

## Option C: CLI Signing Helper (`sign-decision.js`)

With the demo stack running:

```bash
cd backend
# Legitimate PAO signature (uses Hardhat test account #1)
node scripts/sign-decision.js PAT-2026-0003 APPROVE

# Wrong signer test (Hardhat test account #2 -> rejected HTTP 422, no tx sent)
node scripts/sign-decision.js PAT-2026-0002 OVERLAP_PROVED --key 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a
```

---

## Option D: Automated End-to-End Verification

```bash
npm run e2e:full
```

Runs all 12 real scenarios (`E1`–`E12`) against the live Hardhat chain, similarity service, and backend with zero mocks, and prints the summary table plus latency, gas, verify read time, and tamper detection metrics.
