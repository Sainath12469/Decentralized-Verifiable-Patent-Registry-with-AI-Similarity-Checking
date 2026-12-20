/* Real End-to-End suite against the LIVE running stack (real Hardhat chain, real FastAPI similarity
 * service, real Express backend, zero mocks).
 *
 * Usage: node e2e/run-e2e.js
 * Env:   API_URL (default http://127.0.0.1:5000/api/v1), RPC_URL (default http://127.0.0.1:8545) */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assert = require("assert");
const axios = require("axios");
const { ethers } = require("ethers");
const FormData = require("form-data");

const API = process.env.API_URL || "http://127.0.0.1:5000/api/v1";
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const ROOT = path.resolve(__dirname, "..");
const DEMO_DIR = path.join(ROOT, "demo");
const GAS_REPORT_PATH = path.join(ROOT, "contracts", "gas-report.txt");
const ARTIFACT_PATH = path.join(
  ROOT,
  "contracts",
  "artifacts",
  "contracts",
  "PatentRegistry.sol",
  "PatentRegistry.json"
);

// Public Hardhat test accounts (LOCAL CHAIN ONLY)
const BACKEND_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PAO_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const WRONG_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const paoWallet = new ethers.Wallet(PAO_KEY);
const wrongWallet = new ethers.Wallet(WRONG_KEY);
const coder = ethers.AbiCoder.defaultAbiCoder();

const sha256Hex = (buf) => "0x" + crypto.createHash("sha256").update(buf).digest("hex");

function digestOf(payload) {
  const types = { NONE: 0, APPROVE: 1, PRIORITY: 2, FLAG: 3, OVERLAP_PROVED: 4, SIMILAR_NOT_SAME: 5 };
  const ref = payload.referenceApplicationId ? ethers.id(payload.referenceApplicationId) : ethers.ZeroHash;
  const issued = Math.floor(new Date(payload.issuedAt).getTime() / 1000);
  return ethers.keccak256(
    coder.encode(
      ["bytes32", "bytes32", "uint8", "bytes32", "bytes32", "uint64"],
      [ethers.id(payload.applicationId), payload.documentHash, types[payload.decisionType], ref, payload.nonce, issued]
    )
  );
}

const http = axios.create({ baseURL: API, timeout: 30000, validateStatus: () => true });

async function login(email, password) {
  const r = await http.post("/auth/login", { email, password });
  assert.strictEqual(r.status, 200, `Login failed for ${email}: ${r.status} ${JSON.stringify(r.data)}`);
  return { Authorization: `Bearer ${r.data.token}` };
}

async function resetAndLoad() {
  const r = await http.post("/demo/reset", { loadSample: true });
  assert.strictEqual(r.status, 200, `reset failed: ${r.status} ${JSON.stringify(r.data)}`);
  return { contractAddress: r.data.contractAddress, ids: r.data.sample };
}

async function initialReview(paoHeaders, appId, outcome = "COMPLETE", remarks = "") {
  const r = await http.post(
    `/pao/applications/${appId}/initial-review`,
    remarks ? { outcome, remarks } : { outcome },
    { headers: paoHeaders }
  );
  assert.strictEqual(r.status, 200, `initial-review ${appId} failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

async function fetchPayload(paoHeaders, appId, decisionType) {
  const r = await http.get(`/pao/applications/${appId}/decision-payload`, {
    headers: paoHeaders,
    params: { decisionType },
  });
  assert.strictEqual(r.status, 200, `decision-payload ${appId} failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

async function signAndSend(paoHeaders, appId, decisionType, wallet = paoWallet) {
  const dp = await fetchPayload(paoHeaders, appId, decisionType);
  const sig = await wallet.signMessage(ethers.getBytes(dp.digest));
  const endpoint = decisionType === "APPROVE" ? "approval" : "decision";
  const r = await http.post(
    `/pao/applications/${appId}/${endpoint}`,
    { payload: dp.payload, signature: sig },
    { headers: paoHeaders }
  );
  return { res: r, payload: dp.payload, digest: dp.digest, signature: sig };
}

async function submitCustom(headers, fields, fileBuf, filename = "doc.txt") {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append("document", fileBuf, { filename, contentType: "text/plain" });
  const r = await http.post("/applications", fd, { headers: { ...headers, ...fd.getHeaders() } });
  assert.strictEqual(r.status, 201, `submit failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.application;
}

async function verifyDoc(appId, fileBuf, filename = "check.txt") {
  const fd = new FormData();
  fd.append("applicationId", appId);
  fd.append("file", fileBuf, { filename, contentType: "text/plain" });
  const r = await http.post("/patents/verify-document", fd, { headers: fd.getHeaders() });
  assert.strictEqual(r.status, 200, `verify-document failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

function collectLatencies(bucket, app) {
  for (const tx of app.txHashes || []) {
    if (!tx.label) continue;
    if (!bucket[tx.label]) bucket[tx.label] = [];
    if (typeof tx.latencyMs === "number") bucket[tx.label].push(tx.latencyMs);
  }
}

function parseGasReport() {
  const out = {};
  if (!fs.existsSync(GAS_REPORT_PATH)) return out;
  const text = fs.readFileSync(GAS_REPORT_PATH, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const m = /PatentRegistry\s+[·|]\s+(\w+)\s+[·|]\s+[-\d]+\s+[·|]\s+[-\d]+\s+[·|]\s+(\d+)/.exec(line);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

async function main() {
  const results = [];
  const latencies = {};
  const observedGas = {};
  let tamperRate = "N/A";
  let avgVerifyMs = 0;

  async function runScenario(id, name, fn) {
    try {
      const detail = await fn();
      results.push({ id, name, ok: true, detail });
      console.log(`PASS  ${id}  ${name} — ${detail}`);
    } catch (e) {
      results.push({ id, name, ok: false, detail: e.message });
      console.error(`FAIL  ${id}  ${name} — ${e.message}`);
    }
  }

  function recordTxMetrics(app) {
    collectLatencies(latencies, app);
    for (const tx of app.txHashes || []) {
      if (tx.label && tx.gasUsed) {
        if (!observedGas[tx.label]) observedGas[tx.label] = [];
        observedGas[tx.label].push(tx.gasUsed);
      }
    }
  }

  console.log("==============================================================");
  console.log("  Patent Chain — Real End-to-End Suite (no mocks)");
  console.log(`  API: ${API}   RPC: ${RPC_URL}`);
  console.log("==============================================================\n");

  const { contractAddress, ids } = await resetAndLoad();
  const alice = await login("alice@example.com", "Demo#12345");
  const bob = await login("bob@example.com", "Demo#12345");
  const pao = await login("pao@patentoffice.test", "PaoPass#123");

  // E1: Normal path with P3
  await runScenario("E1", "Normal path (P3)", async () => {
    const ir = await initialReview(pao, ids.P3);
    assert.strictEqual(ir.route, "NORMAL");
    const { res } = await signAndSend(pao, ids.P3, "APPROVE");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.application.chainStatus, "APPROVED_PAO_SIGNED");
    recordTxMetrics(res.data.application);

    const v = await http.get(`/patents/${ids.P3}/verify`);
    assert.strictEqual(v.data.valid, true);
    assert.strictEqual(v.data.status, "APPROVED_PAO_SIGNED");
    const h = await http.get(`/patents/${ids.P3}/history`);
    assert.strictEqual(h.data.history.length, 1);
    const p = await http.get(`/patents/${ids.P3}`);
    const expectedHash = sha256Hex(fs.readFileSync(path.join(DEMO_DIR, "P3.txt")));
    assert.strictEqual(p.data.patent.docHash.toLowerCase(), expectedHash.toLowerCase());
    return `${ids.P3} APPROVED_PAO_SIGNED, valid=true, history=1, docHash matched`;
  });

  // E2: Case I outcome A (P1/P2)
  await runScenario("E2", "Case I outcome A (P1/P2 -> OVERLAP_PROVED)", async () => {
    const ir2 = await initialReview(pao, ids.P2);
    assert.strictEqual(ir2.route, "NORMAL");
    const appr2 = await signAndSend(pao, ids.P2, "APPROVE");
    assert.strictEqual(appr2.res.status, 200);
    const p2HistBefore = (await http.get(`/patents/${ids.P2}/history`)).data.history;
    assert.strictEqual(p2HistBefore.length, 1);
    const entry0 = p2HistBefore[0];

    const ir1 = await initialReview(pao, ids.P1);
    assert.strictEqual(ir1.route, "CONFLICT_OLDER", `expected CONFLICT_OLDER got ${ir1.route}`);
    assert.strictEqual(ir1.application.chainStatus, "APPROVED_FILING_PRIORITY");
    recordTxMetrics(ir1.application);

    // P1 had NO PAO signature step
    const p1Hist = (await http.get(`/patents/${ids.P1}/history`)).data.history;
    assert.strictEqual(p1Hist[0].signature, "0x");
    assert.strictEqual(p1Hist[0].decisionType, "PRIORITY");

    // P2 is now PENDING_CONFLICT_REVIEW and verify=false
    const v2Mid = (await http.get(`/patents/${ids.P2}/verify`)).data;
    assert.strictEqual(v2Mid.valid, false);
    assert.strictEqual(v2Mid.status, "PENDING_CONFLICT_REVIEW");

    // Visible in /conflicts and /conflicts/:id
    const cList = await http.get("/conflicts", { headers: pao });
    assert.strictEqual(cList.status, 200);
    const cDet = await http.get(`/conflicts/${ids.P2}`, { headers: pao });
    assert.strictEqual(cDet.status, 200);
    assert.strictEqual(cDet.body ? cDet.body.older : cDet.data.conflict.older.applicationId, ids.P1);
    assert.strictEqual(cDet.data.conflict.later.applicationId, ids.P2);
    assert(cDet.data.conflict.claimOverlap > 0);

    // PAO signs OVERLAP_PROVED for P2
    const dec = await signAndSend(pao, ids.P2, "OVERLAP_PROVED");
    assert.strictEqual(dec.res.status, 200);
    assert.strictEqual(dec.res.data.application.chainStatus, "INVALID");
    assert.strictEqual(dec.res.data.application.supersededBy, ids.P1);
    recordTxMetrics(dec.res.data.application);

    // P1 stays valid
    assert.strictEqual((await http.get(`/patents/${ids.P1}/verify`)).data.valid, true);
    assert.strictEqual((await http.get(`/patents/${ids.P2}/verify`)).data.valid, false);

    // P2 history strictly [APPROVED_PAO_SIGNED, PENDING_CONFLICT_REVIEW, INVALID] with entry 0 intact
    const p2HistAfter = (await http.get(`/patents/${ids.P2}/history`)).data.history;
    assert.deepStrictEqual(
      p2HistAfter.map((e) => e.status),
      ["APPROVED_PAO_SIGNED", "PENDING_CONFLICT_REVIEW", "INVALID"]
    );
    assert.strictEqual(p2HistAfter[0].status, entry0.status);
    assert.strictEqual(p2HistAfter[0].decisionHash, entry0.decisionHash);
    assert.strictEqual(p2HistAfter[0].signature, entry0.signature);
    assert.strictEqual(p2HistAfter[0].timestamp, entry0.timestamp);

    // Both applicants notified
    const aliceN = (await http.get("/notifications", { headers: alice })).data.items;
    const bobN = (await http.get("/notifications", { headers: bob })).data.items;
    assert(aliceN.length >= 1, "Alice should have notifications");
    assert(bobN.length >= 1, "Bob should have notifications");

    return `score=${ir1.similarityScore.toFixed(4)}, P1=APPROVED_FILING_PRIORITY, P2=[APPROVED_PAO_SIGNED->PENDING->INVALID]`;
  });

  // E3: Case I outcome B (P1B/P2B)
  await runScenario("E3", "Case I outcome B (P1B/P2B -> SIMILAR_NOT_SAME)", async () => {
    const ir2 = await initialReview(pao, ids.P2B);
    assert.strictEqual(ir2.route, "NORMAL");
    await signAndSend(pao, ids.P2B, "APPROVE");

    const ir1 = await initialReview(pao, ids.P1B);
    assert.strictEqual(ir1.route, "CONFLICT_OLDER");
    assert.strictEqual(ir1.application.chainStatus, "APPROVED_FILING_PRIORITY");
    recordTxMetrics(ir1.application);

    const dec = await signAndSend(pao, ids.P2B, "SIMILAR_NOT_SAME");
    assert.strictEqual(dec.res.status, 200);
    assert.strictEqual(dec.res.data.application.chainStatus, "APPROVED_SIMILAR");
    recordTxMetrics(dec.res.data.application);
    assert.strictEqual((await http.get(`/patents/${ids.P2B}/verify`)).data.valid, true);
    assert.strictEqual((await http.get(`/patents/${ids.P1B}/verify`)).data.valid, true);
    return `score=${ir1.similarityScore.toFixed(4)}, P1B valid, P2B=APPROVED_SIMILAR (valid=true)`;
  });

  // E4: Case I outcome C (invalid signature, then valid signature)
  await runScenario("E4", "Case I outcome C (wrong key -> 422, no tx, logged)", async () => {
    const p1c = await submitCustom(
      alice,
      {
        title: "Acoustic drone detector with directional microphone array",
        abstract: "A perimeter security sensor identifies hovering drones using a circular microphone array and harmonic bandpass analysis.",
        description: "The acoustic detector comprises eight MEMS microphones arranged on a baffle ring, a bandpass filter bank, and a digital signal processor. Sound captured by the array is correlated across channels to estimate azimuth and detect rotor harmonics of unmanned aerial vehicles.",
        claims: "1. A drone detector comprising a circular microphone array, a bandpass filter bank, and a processor configured to identify rotor harmonics and estimate azimuth. 2. The detector of claim 1 wherein eight MEMS microphones are mounted on a baffle ring.",
        filingDateOverride: "2026-01-10T09:00:00Z",
      },
      Buffer.from("Acoustic drone detector older filing")
    );
    const p2c = await submitCustom(
      bob,
      {
        title: "Directional microphone array for acoustic drone detection",
        abstract: "A security sensor detects hovering drones using a circular microphone array and harmonic bandpass processing.",
        description: "The acoustic detector comprises eight MEMS microphones on a baffle ring, a bandpass filter bank, and a digital signal processor. Captured audio is correlated across channels to estimate azimuth and identify rotor harmonics of unmanned aerial vehicles.",
        claims: "1. A drone detector comprising a circular microphone array, a bandpass filter bank, and a processor configured to identify rotor harmonics and estimate azimuth. 2. The detector of claim 1 wherein eight MEMS microphones are mounted on a baffle ring. 3. The detector of claim 1 further comprising an alarm siren.",
        filingDateOverride: "2026-01-12T09:00:00Z",
      },
      Buffer.from("Acoustic drone detector later filing")
    );

    await initialReview(pao, p2c.applicationId);
    await signAndSend(pao, p2c.applicationId, "APPROVE");
    const ir1 = await initialReview(pao, p1c.applicationId);
    assert.strictEqual(ir1.route, "CONFLICT_OLDER");

    const histBefore = (await http.get(`/patents/${p2c.applicationId}/history`)).data.history;
    assert.strictEqual(histBefore.length, 2);

    const bad = await signAndSend(pao, p2c.applicationId, "OVERLAP_PROVED", wrongWallet);
    assert.strictEqual(bad.res.status, 422);
    assert.strictEqual(bad.res.data.error.code, "INVALID_SIGNATURE");

    // No new history entry, still PENDING_CONFLICT_REVIEW
    const histAfterBad = (await http.get(`/patents/${p2c.applicationId}/history`)).data.history;
    assert.strictEqual(histAfterBad.length, 2);
    assert.strictEqual((await http.get(`/patents/${p2c.applicationId}/verify`)).data.status, "PENDING_CONFLICT_REVIEW");

    // Failure logged in audit endpoint
    const audit = (await http.get("/pao/audit/failed-decisions", { headers: pao })).data.items;
    assert(
      audit.some((a) => a.applicationId === p2c.applicationId && a.code === "INVALID_SIGNATURE"),
      "FailedDecision audit entry missing"
    );

    // Now correct PAO signature succeeds
    const good = await signAndSend(pao, p2c.applicationId, "OVERLAP_PROVED", paoWallet);
    assert.strictEqual(good.res.status, 200);
    assert.strictEqual(good.res.data.application.chainStatus, "INVALID");
    return `wrong key -> 422 INVALID_SIGNATURE (audit logged, history stayed 2); valid key -> INVALID`;
  });

  // E5: Case II outcome A (Q1/Q2)
  await runScenario("E5", "Case II outcome A (Q1/Q2 -> OVERLAP_PROVED)", async () => {
    const ir1 = await initialReview(pao, ids.Q1);
    assert.strictEqual(ir1.route, "NORMAL");
    await signAndSend(pao, ids.Q1, "APPROVE");

    const ir2 = await initialReview(pao, ids.Q2);
    assert.strictEqual(ir2.route, "CONFLICT_LATER");
    assert.strictEqual(ir2.application.chainStatus, "PENDING_CONFLICT_REVIEW");
    recordTxMetrics(ir2.application);
    assert.strictEqual((await http.get(`/patents/${ids.Q1}/verify`)).data.status, "APPROVED_PAO_SIGNED");

    const dec = await signAndSend(pao, ids.Q2, "OVERLAP_PROVED");
    assert.strictEqual(dec.res.status, 200);
    assert.strictEqual(dec.res.data.application.chainStatus, "INVALID");
    assert.strictEqual(dec.res.data.application.supersededBy, ids.Q1);
    recordTxMetrics(dec.res.data.application);
    return `score=${ir2.similarityScore.toFixed(4)}, Q1 untouched, Q2=INVALID supersededBy=${ids.Q1}`;
  });

  // E6: Case II outcome B (Q1B/Q2B)
  await runScenario("E6", "Case II outcome B (Q1B/Q2B -> SIMILAR_NOT_SAME)", async () => {
    const ir1 = await initialReview(pao, ids.Q1B);
    assert.strictEqual(ir1.route, "NORMAL");
    await signAndSend(pao, ids.Q1B, "APPROVE");

    const ir2 = await initialReview(pao, ids.Q2B);
    assert.strictEqual(ir2.route, "CONFLICT_LATER");
    recordTxMetrics(ir2.application);

    const dec = await signAndSend(pao, ids.Q2B, "SIMILAR_NOT_SAME");
    assert.strictEqual(dec.res.status, 200);
    assert.strictEqual(dec.res.data.application.chainStatus, "APPROVED_SIMILAR");
    recordTxMetrics(dec.res.data.application);
    assert.strictEqual((await http.get(`/patents/${ids.Q2B}/verify`)).data.valid, true);
    return `score=${ir2.similarityScore.toFixed(4)}, Q2B=APPROVED_SIMILAR (valid=true)`;
  });

  // E9: Return for correction (T1) — executed before E7 so T1 is approved on-chain for tamper check
  const t1CorrectedBuf = Buffer.from(
    fs.readFileSync(path.join(DEMO_DIR, "T1.txt"), "utf8") + "\nRevised claim detail: weatherproof USB-C charging port.\n",
    "utf8"
  );
  await runScenario("E9", "Return for correction & resubmit (T1)", async () => {
    const before = (await http.get(`/applications/${ids.T1}`, { headers: alice })).data.application;
    const ret = await initialReview(pao, ids.T1, "INCOMPLETE", "Please clarify charging port spec.");
    assert.strictEqual(ret.application.workflowState, "RETURNED_FOR_CORRECTION");

    const fd = new FormData();
    fd.append("document", t1CorrectedBuf, { filename: "T1-corrected.txt", contentType: "text/plain" });
    const resub = await http.put(`/applications/${ids.T1}/resubmit`, fd, {
      headers: { ...alice, ...fd.getHeaders() },
    });
    assert.strictEqual(resub.status, 200);
    assert.strictEqual(resub.data.application.workflowState, "SUBMITTED");
    assert.strictEqual(resub.data.application.filingTimestamp, before.filingTimestamp);
    assert.notStrictEqual(resub.data.application.documentHash, before.documentHash);
    assert.strictEqual(resub.data.application.documentHash.toLowerCase(), sha256Hex(t1CorrectedBuf).toLowerCase());

    // Approve T1 onto chain so E7 can verify it
    const ir = await initialReview(pao, ids.T1);
    assert.strictEqual(ir.route, "NORMAL");
    const appr = await signAndSend(pao, ids.T1, "APPROVE");
    assert.strictEqual(appr.res.status, 200);
    return `filingTimestamp preserved (${before.filingTimestamp}), hash updated, approved on chain`;
  });

  // E7: Tamper detection (T1) — original + 1-char edit + 25 random edits
  await runScenario("E7", "Tamper detection (T1 + 25 random edits)", async () => {
    const ok = await verifyDoc(ids.T1, t1CorrectedBuf, "T1.txt");
    assert.strictEqual(ok.match, true);
    assert.strictEqual(ok.computedHash.toLowerCase(), ok.onChainHash.toLowerCase());

    const oneChar = Buffer.from(t1CorrectedBuf);
    oneChar[0] = oneChar[0] === 0x54 ? 0x74 : 0x54; // flip 'T' <-> 't'
    const bad1 = await verifyDoc(ids.T1, oneChar, "T1-tampered.txt");
    assert.strictEqual(bad1.match, false);
    assert.notStrictEqual(bad1.computedHash, bad1.onChainHash);

    let detected = 0;
    const total = 25;
    for (let i = 0; i < total; i += 1) {
      const mod = Buffer.from(t1CorrectedBuf);
      const pos = Math.floor(Math.random() * mod.length);
      mod[pos] = mod[pos] ^ (1 + Math.floor(Math.random() * 254));
      const r = await verifyDoc(ids.T1, mod, `tamper-${i}.txt`);
      if (!r.match && r.computedHash !== r.onChainHash) detected += 1;
    }
    tamperRate = `${detected}/${total} (${((detected / total) * 100).toFixed(1)}%)`;
    assert.strictEqual(detected, total, `Expected ${total}/${total} tampers detected, got ${detected}`);
    return `original MATCH, 1-char MISMATCH, random tamper detection ${tamperRate}`;
  });

  // E8: Replay / forgery set
  await runScenario("E8", "Replay & forgery set (422 + 409 + contract nonce used)", async () => {
    const f1 = await submitCustom(
      alice,
      {
        title: "Ultrasonic milk freshness probe for kitchen containers",
        abstract: "A handheld kitchen probe measures ultrasonic attenuation in milk to indicate spoilage before consumption.",
        description: "The probe emits low power ultrasonic pulses through the side of a glass bottle and reads echo amplitude to estimate acidity and bacterial clumping.",
        claims: "1. A freshness probe comprising an ultrasonic transducer and a microcontroller estimating milk spoilage from echo attenuation.",
      },
      Buffer.from("Ultrasonic freshness probe document")
    );
    await initialReview(pao, f1.applicationId);
    const dp = await fetchPayload(pao, f1.applicationId, "APPROVE");

    // 1. Tampered hash -> 422
    const badHashP = { ...dp.payload, documentHash: sha256Hex(Buffer.from("tampered")) };
    const badHashSig = await paoWallet.signMessage(ethers.getBytes(digestOf(badHashP)));
    const rHash = await http.post(
      `/pao/applications/${f1.applicationId}/approval`,
      { payload: badHashP, signature: badHashSig },
      { headers: pao }
    );
    assert.strictEqual(rHash.status, 422);
    assert.strictEqual(rHash.data.error.code, "HASH_MISMATCH");

    // 2. Unissued nonce -> 422
    const badNonceP = { ...dp.payload, nonce: "0x" + crypto.randomBytes(32).toString("hex") };
    const badNonceSig = await paoWallet.signMessage(ethers.getBytes(digestOf(badNonceP)));
    const rNonce = await http.post(
      `/pao/applications/${f1.applicationId}/approval`,
      { payload: badNonceP, signature: badNonceSig },
      { headers: pao }
    );
    assert.strictEqual(rNonce.status, 422);
    assert.strictEqual(rNonce.data.error.code, "NONCE_INVALID");

    // 3. Approve legitimately, then replay -> 409 BAD_STATE
    const goodSig = await paoWallet.signMessage(ethers.getBytes(dp.digest));
    const ok = await http.post(
      `/pao/applications/${f1.applicationId}/approval`,
      { payload: dp.payload, signature: goodSig },
      { headers: pao }
    );
    assert.strictEqual(ok.status, 200);
    const replay = await http.post(
      `/pao/applications/${f1.applicationId}/approval`,
      { payload: dp.payload, signature: goodSig },
      { headers: pao }
    );
    assert.strictEqual(replay.status, 409);
    assert.strictEqual(replay.data.error.code, "BAD_STATE");

    // 4. Direct contract call reusing the consumed nonce -> reverts "nonce used"
    const artifact = JSON.parse(fs.readFileSync(ARTIFACT_PATH, "utf8"));
    const provider = new ethers.JsonRpcProvider(RPC_URL, 31337, { staticNetwork: true, cacheTimeout: -1 });
    const backendSigner = new ethers.Wallet(BACKEND_KEY, provider);
    const reg = new ethers.Contract(contractAddress, artifact.abi, backendSigner);
    const otherId = ethers.id("PAT-REPLAY-DIRECT");
    const otherDoc = sha256Hex(Buffer.from("other"));
    const issuedAt = Math.floor(new Date(dp.payload.issuedAt).getTime() / 1000);
    const otherDigest = await reg.computeDigest(otherId, otherDoc, 1, ethers.ZeroHash, dp.payload.nonce, issuedAt);
    const otherSig = await paoWallet.signMessage(ethers.getBytes(otherDigest));
    let revertedMsg = "";
    try {
      const tx = await reg.registerPatent(otherId, paoWallet.address, otherDoc, 1768035600, {
        nonce: dp.payload.nonce,
        issuedAt,
        sig: otherSig,
      });
      await tx.wait();
    } catch (e) {
      revertedMsg = e.message || String(e);
    }
    assert(revertedMsg.includes("nonce used"), `Expected 'nonce used' revert, got: ${revertedMsg}`);
    return `tampered=422, unissued=422, replay=409, direct contract='nonce used'`;
  });

  // E10: Joint application (R1)
  await runScenario("E10", "Joint application (R1 with Beta Labs)", async () => {
    const r1 = (await http.get(`/applications/${ids.R1}`, { headers: pao })).data.application;
    assert.strictEqual(r1.applicationType, "JOINT");
    assert(r1.coApplicants.includes("Beta Labs"));
    const ir = await initialReview(pao, ids.R1);
    assert.strictEqual(ir.route, "NORMAL");
    const appr = await signAndSend(pao, ids.R1, "APPROVE");
    assert.strictEqual(appr.res.status, 200);
    assert.strictEqual((await http.get(`/patents/${ids.R1}/verify`)).data.valid, true);
    return `${ids.R1} JOINT [${r1.coApplicants.join(", ")}] -> APPROVED_PAO_SIGNED`;
  });

  // E11: Access control
  await runScenario("E11", "Access control (403/401/public 200)", async () => {
    assert.strictEqual((await http.get(`/applications/${ids.P1}`, { headers: bob })).status, 403);
    assert.strictEqual((await http.get("/pao/queue?type=initial", { headers: bob })).status, 403);
    assert.strictEqual((await http.get("/applications")).status, 401);
    assert.strictEqual((await http.get(`/patents/${ids.P3}`)).status, 200);
    assert.strictEqual((await http.get(`/patents/${ids.P3}/verify`)).status, 200);
    assert.strictEqual((await http.get(`/patents/${ids.P3}/history`)).status, 200);
    return `other user=403, non-PAO=403, no token=401, public /patents/*=200`;
  });

  // Verify read latency benchmark (25 calls)
  const vTimes = [];
  for (let i = 0; i < 25; i += 1) {
    const t0 = Date.now();
    const r = await http.get(`/patents/${ids.P3}/verify`);
    assert.strictEqual(r.status, 200);
    vTimes.push(Date.now() - t0);
  }
  avgVerifyMs = vTimes.reduce((a, b) => a + b, 0) / vTimes.length;

  // E12: Repeatability (reset and re-run E1 + E2)
  await runScenario("E12", "Repeatability (reset + re-run E1 & E2)", async () => {
    const fresh = await resetAndLoad();
    const fPao = await login("pao@patentoffice.test", "PaoPass#123");
    const r3 = await initialReview(fPao, fresh.ids.P3);
    assert.strictEqual(r3.route, "NORMAL");
    assert.strictEqual((await signAndSend(fPao, fresh.ids.P3, "APPROVE")).res.status, 200);
    assert.strictEqual((await http.get(`/patents/${fresh.ids.P3}/verify`)).data.valid, true);

    await initialReview(fPao, fresh.ids.P2);
    await signAndSend(fPao, fresh.ids.P2, "APPROVE");
    const r1 = await initialReview(fPao, fresh.ids.P1);
    assert.strictEqual(r1.route, "CONFLICT_OLDER");
    const dec = await signAndSend(fPao, fresh.ids.P2, "OVERLAP_PROVED");
    assert.strictEqual(dec.res.data.application.chainStatus, "INVALID");
    return `fresh contract ${fresh.contractAddress}: E1 & E2 passed again`;
  });

  // Summary table
  console.log("\n==============================================================");
  console.log("  E2E SUMMARY TABLE");
  console.log("==============================================================");
  console.log("  ID   | Result | Scenario");
  console.log("  -----+--------+---------------------------------------------");
  for (const r of results) {
    console.log(`  ${r.id.padEnd(4)} | ${(r.ok ? "PASS" : "FAIL").padEnd(6)} | ${r.name}`);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log("--------------------------------------------------------------");
  console.log(`  Passed: ${passed}/${results.length}`);

  // Measured metrics
  const gasReport = parseGasReport();
  console.log("\n  MEASURED METRICS");
  console.log("  ------------------------------------------------------------");
  console.log("  Function           | Avg latency (ms) | Avg gas (report / observed)");
  for (const fn of ["registerPatent", "approveByPriority", "flagPending", "recordPending", "applyDecision"]) {
    const lArr = latencies[fn] || [];
    const avgL = lArr.length ? (lArr.reduce((a, b) => a + b, 0) / lArr.length).toFixed(1) : "—";
    const gArr = observedGas[fn] || [];
    const obsG = gArr.length ? Math.round(gArr.reduce((a, b) => a + b, 0) / gArr.length).toLocaleString() : "—";
    const repG = gasReport[fn] ? gasReport[fn].toLocaleString() : "—";
    console.log(`  ${fn.padEnd(18)} | ${String(avgL).padStart(16)} | ${repG} / ${obsG}`);
  }
  console.log(`  Avg /verify read time (25 calls): ${avgVerifyMs.toFixed(1)} ms`);
  console.log(`  Tamper detection rate           : ${tamperRate}`);
  console.log("==============================================================\n");

  if (passed !== results.length) process.exit(1);
}

main().catch((err) => {
  console.error("E2E FATAL:", err.message);
  process.exit(1);
});
