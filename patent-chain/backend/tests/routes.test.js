const fs = require("fs");
const path = require("path");
const request = require("supertest");
const FailedDecision = require("../src/models/FailedDecision");
const { digestOf } = require("../src/services/signature");
const {
  setupTestApp,
  sha256Buffer,
  signDigest,
  PAO_WALLET,
  WRONG_WALLET,
} = require("./helpers");

describe("Stages 6 & 7: Routes, RBAC, DEMO_MODE=false, conflict flows, demo data", () => {
  let ctx;
  let aliceToken;
  let bobToken;
  let acmeToken;
  let paoToken;
  let similarityScores = {};

  function simFn(app, corpus) {
    const matches = corpus
      .map((c) => {
        const key = [app.title, c.title].sort().join("|");
        const s = similarityScores[key] || 0.02;
        return { applicationId: c.id, score: s, claimOverlap: s };
      })
      .sort((a, b) => b.score - a.score);
    return { score: matches[0] ? matches[0].score : 0, matches };
  }

  beforeEach(async () => {
    similarityScores = {};
    ctx = await setupTestApp({ demoMode: true, similarityFn: simFn });
    aliceToken = await ctx.login("alice@example.com", "Demo#12345");
    bobToken = await ctx.login("bob@example.com", "Demo#12345");
    acmeToken = await ctx.login("acme@example.com", "Demo#12345");
    paoToken = await ctx.login("pao@patentoffice.test", "PaoPass#123");
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  async function submitApp(token, { title, fileText = "sample patent text", filename = "patent.txt", extra = {} }) {
    const buf = Buffer.from(fileText);
    let req = request(ctx.app)
      .post("/api/v1/applications")
      .set("Authorization", `Bearer ${token}`)
      .field("title", title)
      .field("abstract", "Abstract describing the technical invention clearly.")
      .field("description", "Detailed description of the invention and how it operates.")
      .field("claims", "1. A device comprising an element configured to perform the function.")
      .attach("document", buf, { filename, contentType: "text/plain" });
    for (const [k, v] of Object.entries(extra)) req = req.field(k, v);
    const res = await req;
    return { res, buf };
  }

  async function approveApp(appId) {
    const pRes = await request(ctx.app)
      .get(`/api/v1/pao/applications/${appId}/decision-payload`)
      .query({ decisionType: "APPROVE" })
      .set("Authorization", `Bearer ${paoToken}`);
    expect(pRes.status).toBe(200);
    const sig = await signDigest(pRes.body.digest, PAO_WALLET);
    const aRes = await request(ctx.app)
      .post(`/api/v1/pao/applications/${appId}/approval`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: pRes.body.payload, signature: sig });
    expect(aRes.status).toBe(200);
    return { payload: pRes.body.payload, signature: sig, app: aRes.body.application };
  }

  test("submission validation, independent SHA-256 hash, and JOINT role restriction", async () => {
    // Missing file
    const noFile = await request(ctx.app)
      .post("/api/v1/applications")
      .set("Authorization", `Bearer ${aliceToken}`)
      .field("title", "No File Patent")
      .field("abstract", "Valid abstract text here.")
      .field("description", "Valid description text here.")
      .field("claims", "1. Valid claim text.");
    expect(noFile.status).toBe(400);

    // Unsupported file type
    const badFile = await request(ctx.app)
      .post("/api/v1/applications")
      .set("Authorization", `Bearer ${aliceToken}`)
      .field("title", "Bad File Patent")
      .field("abstract", "Valid abstract text here.")
      .field("description", "Valid description text here.")
      .field("claims", "1. Valid claim text.")
      .attach("document", Buffer.from("exe"), { filename: "bad.exe", contentType: "application/octet-stream" });
    expect(badFile.status).toBe(400);

    // INDIVIDUAL cannot file JOINT
    const badJoint = await submitApp(aliceToken, {
      title: "Individual Joint Try",
      extra: { applicationType: "JOINT", coApplicants: "Partner Co" },
    });
    expect(badJoint.res.status).toBe(400);

    // ORGANISATION can file JOINT with coApplicants
    const { res, buf } = await submitApp(acmeToken, {
      title: "Org Joint Patent",
      fileText: "exact bytes for hashing check",
      extra: { applicationType: "JOINT", coApplicants: JSON.stringify(["Beta Labs"]) },
    });
    expect(res.status).toBe(201);
    expect(res.body.application.applicationType).toBe("JOINT");
    expect(res.body.application.coApplicants).toEqual(["Beta Labs"]);
    expect(res.body.application.documentHash).toBe(sha256Buffer(buf));
    expect(res.body.application.workflowState).toBe("SUBMITTED");
    expect(res.body.application.chainStatus).toBe("SUBMITTED");
  });

  test("ownership & RBAC: applicants isolated, non-PAO blocked from /pao & /conflicts", async () => {
    const { res } = await submitApp(aliceToken, { title: "Alice Private Patent" });
    const appId = res.body.application.applicationId;

    // Unauthenticated -> 401
    expect((await request(ctx.app).get(`/api/v1/applications/${appId}`)).status).toBe(401);

    // Bob cannot access Alice's application endpoints
    for (const p of [
      `/api/v1/applications/${appId}`,
      `/api/v1/applications/${appId}/status`,
      `/api/v1/applications/${appId}/similarity-report`,
      `/api/v1/applications/${appId}/history`,
      `/api/v1/applications/${appId}/document`,
    ]) {
      expect((await request(ctx.app).get(p).set("Authorization", `Bearer ${bobToken}`)).status).toBe(403);
    }
    expect(
      (
        await request(ctx.app)
          .put(`/api/v1/applications/${appId}/resubmit`)
          .set("Authorization", `Bearer ${bobToken}`)
          .attach("document", Buffer.from("hack"), { filename: "hack.txt", contentType: "text/plain" })
      ).status
    ).toBe(403);

    // Bob cannot call /pao/* or /conflicts/*
    expect((await request(ctx.app).get("/api/v1/pao/queue?type=initial").set("Authorization", `Bearer ${bobToken}`)).status).toBe(403);
    expect((await request(ctx.app).get("/api/v1/conflicts").set("Authorization", `Bearer ${bobToken}`)).status).toBe(403);
  });

  test("return for correction & resubmission preserves exact filingTimestamp", async () => {
    const { res } = await submitApp(aliceToken, {
      title: "Return Test Patent",
      fileText: "version 1 text",
      extra: { filingDateOverride: "2026-01-16T09:00:00Z" },
    });
    const appId = res.body.application.applicationId;
    const origTs = res.body.application.filingTimestamp;
    const origHash = res.body.application.documentHash;

    // Resubmitting while SUBMITTED fails with 409
    const earlyResub = await request(ctx.app)
      .put(`/api/v1/applications/${appId}/resubmit`)
      .set("Authorization", `Bearer ${aliceToken}`)
      .attach("document", Buffer.from("version 2 text"), { filename: "v2.txt", contentType: "text/plain" });
    expect(earlyResub.status).toBe(409);

    // INCOMPLETE without remarks -> 400
    expect(
      (
        await request(ctx.app)
          .post(`/api/v1/pao/applications/${appId}/initial-review`)
          .set("Authorization", `Bearer ${paoToken}`)
          .send({ outcome: "INCOMPLETE" })
      ).status
    ).toBe(400);

    // INCOMPLETE with remarks -> RETURNED_FOR_CORRECTION + notification
    const ret = await request(ctx.app)
      .post(`/api/v1/pao/applications/${appId}/initial-review`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ outcome: "INCOMPLETE", remarks: "Add clearer claims." });
    expect(ret.status).toBe(200);
    expect(ret.body.application.workflowState).toBe("RETURNED_FOR_CORRECTION");

    // Resubmit with new file -> same timestamp, new hash, SUBMITTED
    const newBuf = Buffer.from("version 2 corrected text");
    const resub = await request(ctx.app)
      .put(`/api/v1/applications/${appId}/resubmit`)
      .set("Authorization", `Bearer ${aliceToken}`)
      .attach("document", newBuf, { filename: "v2.txt", contentType: "text/plain" });
    expect(resub.status).toBe(200);
    expect(resub.body.application.workflowState).toBe("SUBMITTED");
    expect(resub.body.application.filingTimestamp).toBe(origTs);
    expect(resub.body.application.documentHash).not.toBe(origHash);
    expect(resub.body.application.documentHash).toBe(sha256Buffer(newBuf));

    // Notifications read & mark as read
    const notifs = await request(ctx.app).get("/api/v1/notifications").set("Authorization", `Bearer ${aliceToken}`);
    expect(notifs.status).toBe(200);
    expect(notifs.body.unread).toBeGreaterThanOrEqual(1);
    const nid = notifs.body.items[0].id;
    const marked = await request(ctx.app)
      .patch(`/api/v1/notifications/${nid}/read`)
      .set("Authorization", `Bearer ${aliceToken}`);
    expect(marked.status).toBe(200);
    expect(marked.body.notification.read).toBe(true);
  });

  test("Case I (OVERLAP_PROVED) + verify-document match/mismatch + double-decision 409", async () => {
    similarityScores["Case1 Later|Case1 Older"] = 0.65;
    const p1 = (
      await submitApp(aliceToken, {
        title: "Case1 Older",
        fileText: "older doc bytes",
        extra: { filingDateOverride: "2026-01-10T09:00:00Z" },
      })
    ).res.body.application;
    const p2Sub = await submitApp(bobToken, {
      title: "Case1 Later",
      fileText: "later doc bytes",
      extra: { filingDateOverride: "2026-01-12T09:00:00Z" },
    });
    const p2 = p2Sub.res.body.application;

    // P2 reviewed first -> NORMAL -> approved
    const r2 = await request(ctx.app)
      .post(`/api/v1/pao/applications/${p2.applicationId}/initial-review`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ outcome: "COMPLETE" });
    expect(r2.body.route).toBe("NORMAL");
    await approveApp(p2.applicationId);

    // Public verify-document match & mismatch
    const matchRes = await request(ctx.app)
      .post("/api/v1/patents/verify-document")
      .field("applicationId", p2.applicationId)
      .attach("file", p2Sub.buf, { filename: "p2.txt", contentType: "text/plain" });
    expect(matchRes.status).toBe(200);
    expect(matchRes.body.match).toBe(true);

    const mismatchRes = await request(ctx.app)
      .post("/api/v1/patents/verify-document")
      .field("applicationId", p2.applicationId)
      .attach("file", Buffer.from("Later doc bytes"), { filename: "p2.txt", contentType: "text/plain" });
    expect(mismatchRes.status).toBe(200);
    expect(mismatchRes.body.match).toBe(false);
    expect(mismatchRes.body.computedHash).not.toBe(mismatchRes.body.onChainHash);

    // P1 reviewed second -> CONFLICT_OLDER
    const r1 = await request(ctx.app)
      .post(`/api/v1/pao/applications/${p1.applicationId}/initial-review`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ outcome: "COMPLETE" });
    expect(r1.body.route).toBe("CONFLICT_OLDER");
    expect(r1.body.application.chainStatus).toBe("APPROVED_FILING_PRIORITY");

    // Conflicts list and detail
    const cList = await request(ctx.app).get("/api/v1/conflicts").set("Authorization", `Bearer ${paoToken}`);
    expect(cList.status).toBe(200);
    expect(cList.body.items.length).toBe(1);
    const cDet = await request(ctx.app)
      .get(`/api/v1/conflicts/${p2.applicationId}`)
      .set("Authorization", `Bearer ${paoToken}`);
    expect(cDet.status).toBe(200);
    expect(cDet.body.conflict.older.applicationId).toBe(p1.applicationId);
    expect(cDet.body.conflict.later.applicationId).toBe(p2.applicationId);

    // PAO signs OVERLAP_PROVED for P2
    const dp = await request(ctx.app)
      .get(`/api/v1/pao/applications/${p2.applicationId}/decision-payload`)
      .query({ decisionType: "OVERLAP_PROVED" })
      .set("Authorization", `Bearer ${paoToken}`);
    const sig = await signDigest(dp.body.digest, PAO_WALLET);
    const dec = await request(ctx.app)
      .post(`/api/v1/pao/applications/${p2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: dp.body.payload, signature: sig });
    expect(dec.status).toBe(200);
    expect(dec.body.application.chainStatus).toBe("INVALID");
    expect(dec.body.application.supersededBy).toBe(p1.applicationId);

    // Double decision -> 409 BAD_STATE
    const dup = await request(ctx.app)
      .post(`/api/v1/pao/applications/${p2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: dp.body.payload, signature: sig });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("BAD_STATE");

    // Public patent endpoints reflect chain state
    const hist = await request(ctx.app).get(`/api/v1/patents/${p2.applicationId}/history`);
    expect(hist.status).toBe(200);
    expect(hist.body.history.map((h) => h.status)).toEqual([
      "APPROVED_PAO_SIGNED",
      "PENDING_CONFLICT_REVIEW",
      "INVALID",
    ]);
    expect((await request(ctx.app).get(`/api/v1/patents/${p2.applicationId}/verify`)).body.valid).toBe(false);
    expect((await request(ctx.app).get(`/api/v1/patents/${p1.applicationId}/verify`)).body.valid).toBe(true);
  });

  test("Case II + all route-level 422 failures leave chain untouched and write FailedDecision audit rows", async () => {
    similarityScores["Case2 Earlier|Case2 Later"] = 0.72;
    const q1 = (
      await submitApp(acmeToken, {
        title: "Case2 Earlier",
        extra: { filingDateOverride: "2026-01-10T09:00:00Z" },
      })
    ).res.body.application;
    const q2 = (
      await submitApp(aliceToken, {
        title: "Case2 Later",
        extra: { filingDateOverride: "2026-01-12T09:00:00Z" },
      })
    ).res.body.application;

    await request(ctx.app)
      .post(`/api/v1/pao/applications/${q1.applicationId}/initial-review`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ outcome: "COMPLETE" });
    await approveApp(q1.applicationId);

    const r2 = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/initial-review`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ outcome: "COMPLETE" });
    if (r2.status !== 200) throw new Error(`r2 failed (${r2.status}): ${JSON.stringify(r2.body)}`);
    expect(r2.body.route).toBe("CONFLICT_LATER");
    expect(r2.body.application.chainStatus).toBe("PENDING_CONFLICT_REVIEW");

    const dp = await request(ctx.app)
      .get(`/api/v1/pao/applications/${q2.applicationId}/decision-payload`)
      .query({ decisionType: "SIMILAR_NOT_SAME" })
      .set("Authorization", `Bearer ${paoToken}`);
    const issued = dp.body.payload;

    // 1. Wrong key -> 422 INVALID_SIGNATURE
    const badKey = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: issued, signature: await signDigest(dp.body.digest, WRONG_WALLET) });
    expect(badKey.status).toBe(422);
    expect(badKey.body.error.code).toBe("INVALID_SIGNATURE");

    // 2. Tampered hash -> 422 HASH_MISMATCH
    const badHashP = { ...issued, documentHash: sha256Buffer(Buffer.from("wrong")) };
    const badHash = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: badHashP, signature: await signDigest(digestOf(badHashP), PAO_WALLET) });
    expect(badHash.status).toBe(422);
    expect(badHash.body.error.code).toBe("HASH_MISMATCH");

    // 3. Wrong reference -> 422 WRONG_REFERENCE
    const badRefP = { ...issued, referenceApplicationId: "PAT-2026-9999" };
    const badRef = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: badRefP, signature: await signDigest(digestOf(badRefP), PAO_WALLET) });
    expect(badRef.status).toBe(422);
    expect(badRef.body.error.code).toBe("WRONG_REFERENCE");

    // 4. Wrong decision type -> 422 BAD_DECISION_TYPE
    const badTypeP = { ...issued, decisionType: "APPROVE", referenceApplicationId: "" };
    const badType = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: badTypeP, signature: await signDigest(digestOf(badTypeP), PAO_WALLET) });
    expect(badType.status).toBe(422);
    expect(badType.body.error.code).toBe("BAD_DECISION_TYPE");

    // 5. Unissued nonce -> 422 NONCE_INVALID
    const badNonceP = { ...issued, nonce: "0x" + "22".repeat(32) };
    const badNonce = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: badNonceP, signature: await signDigest(digestOf(badNonceP), PAO_WALLET) });
    expect(badNonce.status).toBe(422);
    expect(badNonce.body.error.code).toBe("NONCE_INVALID");

    // Chain state untouched (still 1 history entry: PENDING_CONFLICT_REVIEW)
    const hist = await ctx.blockchain.getHistory(q2.applicationId);
    expect(hist.length).toBe(1);
    expect(hist[0].status).toBe("PENDING_CONFLICT_REVIEW");

    // All 5 failures logged in FailedDecision & visible on audit route
    expect(await FailedDecision.countDocuments()).toBe(5);
    const audit = await request(ctx.app)
      .get("/api/v1/pao/audit/failed-decisions")
      .set("Authorization", `Bearer ${paoToken}`);
    expect(audit.status).toBe(200);
    expect(audit.body.items.length).toBe(5);

    // Legitimate SIMILAR_NOT_SAME now succeeds
    const ok = await request(ctx.app)
      .post(`/api/v1/pao/applications/${q2.applicationId}/decision`)
      .set("Authorization", `Bearer ${paoToken}`)
      .send({ payload: issued, signature: await signDigest(dp.body.digest, PAO_WALLET) });
    expect(ok.status).toBe(200);
    expect(ok.body.application.chainStatus).toBe("APPROVED_SIMILAR");
  });

  test("Stage 7 gate: /demo/reset + /demo/load-sample creates all 11 samples with exact filing dates", async () => {
    const reset = await request(ctx.app).post("/api/v1/demo/reset").send({});
    expect(reset.status).toBe(200);
    expect(reset.body.ok).toBe(true);

    const load = await request(ctx.app).post("/api/v1/demo/load-sample").send({});
    expect(load.status).toBe(200);
    expect(load.body.created.length).toBe(11);

    const expected = JSON.parse(
      fs.readFileSync(path.join(__dirname, "..", "..", "demo", "patents.json"), "utf8")
    );
    const newPaoToken = await ctx.login("pao@patentoffice.test", "PaoPass#123");
    const list = await request(ctx.app)
      .get("/api/v1/applications?limit=100")
      .set("Authorization", `Bearer ${newPaoToken}`);
    expect(list.body.total).toBe(11);

    for (const sample of expected) {
      const appId = load.body.applications[sample.key];
      const found = list.body.items.find((a) => a.applicationId === appId);
      expect(found).toBeDefined();
      expect(new Date(found.filingTimestamp).toISOString()).toBe(new Date(sample.filingDate).toISOString());
      expect(found.applicationType).toBe(sample.applicationType);
      expect(found.workflowState).toBe("SUBMITTED");
      if (sample.coApplicants) expect(found.coApplicants).toEqual(sample.coApplicants);
    }
  });

  test("DEMO_MODE=false ignores filingDateOverride and hides /demo/* endpoints", async () => {
    await ctx.cleanup();
    const prod = await setupTestApp({ demoMode: false, deployContract: true });
    ctx = prod;
    const token = await prod.login("alice@example.com", "Demo#12345");
    const before = Date.now();
    const res = await request(prod.app)
      .post("/api/v1/applications")
      .set("Authorization", `Bearer ${token}`)
      .field("title", "Prod Mode Patent")
      .field("abstract", "Valid abstract text for production mode check.")
      .field("description", "Valid description text for production mode check.")
      .field("claims", "1. Claim text.")
      .field("filingDateOverride", "2020-01-01T00:00:00Z")
      .attach("document", Buffer.from("prod doc"), { filename: "prod.txt", contentType: "text/plain" });
    expect(res.status).toBe(201);
    const ts = new Date(res.body.application.filingTimestamp).getTime();
    expect(ts).toBeGreaterThanOrEqual(before - 5000);

    expect((await request(prod.app).post("/api/v1/demo/reset")).status).toBe(404);
    expect((await request(prod.app).post("/api/v1/demo/load-sample")).status).toBe(404);
  });
});
