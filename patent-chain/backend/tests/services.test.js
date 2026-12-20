const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("ethers");
const Application = require("../src/models/Application");
const Notification = require("../src/models/Notification");
const { sha256Bytes, sha256File } = require("../src/services/hash");
const {
  DECISION_TYPES,
  chainIdOf,
  unixOf,
  digestOf,
  newPayload,
  verifyDecision,
} = require("../src/services/signature");
const { routeApplication } = require("../src/services/routing");
const {
  setupTestApp,
  PAO_WALLET,
  WRONG_WALLET,
  HARDHAT_PAO_ADDRESS,
  signDigest,
} = require("./helpers");

describe("Stage 5: Backend services (hash, signature, routing)", () => {
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestApp({ deployContract: true });
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  afterEach(async () => {
    await Application.deleteMany({});
    await Notification.deleteMany({});
  });

  test("hash service matches independent SHA-256 for bytes and file", async () => {
    const data = Buffer.from("Patent Chain integrity test payload 12345");
    const expected = "0x" + crypto.createHash("sha256").update(data).digest("hex");
    expect(sha256Bytes(data)).toBe(expected);

    const tmp = path.join(os.tmpdir(), `pc-hash-${Date.now()}.txt`);
    fs.writeFileSync(tmp, data);
    try {
      expect(await sha256File(tmp)).toBe(expected);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });

  test("backend digestOf matches PatentRegistry.computeDigest on-chain for all decision types", async () => {
    const baseApp = {
      applicationId: "PAT-2026-0001",
      documentHash: sha256Bytes(Buffer.from("doc-content")),
      conflictsWith: "PAT-2026-0002",
    };

    for (const type of ["APPROVE", "OVERLAP_PROVED", "SIMILAR_NOT_SAME"]) {
      const { payload, digest } = newPayload(baseApp, type);
      const refHash = payload.referenceApplicationId ? chainIdOf(payload.referenceApplicationId) : ethers.ZeroHash;
      const onChainDigest = await ctx.blockchain.computeDigest(
        chainIdOf(payload.applicationId),
        payload.documentHash,
        DECISION_TYPES[type],
        refHash,
        payload.nonce,
        unixOf(payload.issuedAt)
      );
      expect(digest).toBe(onChainDigest);
      expect(digestOf(payload)).toBe(onChainDigest);
    }
  });

  test("verifyDecision succeeds for valid signature and rejects every failure code", async () => {
    const docHash = sha256Bytes(Buffer.from("valid-doc"));
    const baseApp = {
      applicationId: "PAT-2026-0010",
      documentHash: docHash,
      workflowState: "AWAITING_PAO_DECISION",
      conflictsWith: "PAT-2026-0009",
      pendingPayload: null,
    };

    const { payload, digest } = newPayload(baseApp, "OVERLAP_PROVED");
    baseApp.pendingPayload = payload;
    const validSig = await signDigest(digest, PAO_WALLET);

    // Valid
    const ok = verifyDecision({ app: baseApp, payload, signature: validSig, paoAddress: HARDHAT_PAO_ADDRESS });
    expect(ok.digest).toBe(digest);
    expect(ok.decisionType).toBe("OVERLAP_PROVED");

    // 1. Wrong signer -> INVALID_SIGNATURE
    const badSig = await signDigest(digest, WRONG_WALLET);
    expect(() =>
      verifyDecision({ app: baseApp, payload, signature: badSig, paoAddress: HARDHAT_PAO_ADDRESS })
    ).toThrow(expect.objectContaining({ status: 422, code: "INVALID_SIGNATURE" }));

    // 2a. Tampered documentHash -> HASH_MISMATCH
    const tamperedHashPayload = { ...payload, documentHash: sha256Bytes(Buffer.from("tampered")) };
    const tamperedHashSig = await signDigest(digestOf(tamperedHashPayload), PAO_WALLET);
    expect(() =>
      verifyDecision({
        app: baseApp,
        payload: tamperedHashPayload,
        signature: tamperedHashSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "HASH_MISMATCH" }));

    // 2b. Wrong applicationId -> HASH_MISMATCH
    const wrongAppPayload = { ...payload, applicationId: "PAT-2026-9999" };
    const wrongAppSig = await signDigest(digestOf(wrongAppPayload), PAO_WALLET);
    expect(() =>
      verifyDecision({
        app: baseApp,
        payload: wrongAppPayload,
        signature: wrongAppSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "HASH_MISMATCH" }));

    // 2c. Wrong reference -> WRONG_REFERENCE
    const wrongRefPayload = { ...payload, referenceApplicationId: "PAT-2026-0001" };
    const wrongRefSig = await signDigest(digestOf(wrongRefPayload), PAO_WALLET);
    expect(() =>
      verifyDecision({
        app: baseApp,
        payload: wrongRefPayload,
        signature: wrongRefSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "WRONG_REFERENCE" }));

    // 3a. Wrong decisionType for state -> BAD_DECISION_TYPE
    const wrongTypePayload = { ...payload, decisionType: "APPROVE", referenceApplicationId: "" };
    const wrongTypeSig = await signDigest(digestOf(wrongTypePayload), PAO_WALLET);
    expect(() =>
      verifyDecision({
        app: baseApp,
        payload: wrongTypePayload,
        signature: wrongTypeSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "BAD_DECISION_TYPE" }));

    // 3b. Unissued / wrong nonce -> NONCE_INVALID
    const badNoncePayload = { ...payload, nonce: "0x" + "11".repeat(32) };
    const badNonceSig = await signDigest(digestOf(badNoncePayload), PAO_WALLET);
    expect(() =>
      verifyDecision({
        app: baseApp,
        payload: badNoncePayload,
        signature: badNonceSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "NONCE_INVALID" }));

    // 3c. Missing pendingPayload (already consumed) -> NONCE_INVALID
    expect(() =>
      verifyDecision({
        app: { ...baseApp, pendingPayload: null },
        payload,
        signature: validSig,
        paoAddress: HARDHAT_PAO_ADDRESS,
      })
    ).toThrow(expect.objectContaining({ status: 422, code: "NONCE_INVALID" }));
  });

  describe("routing unit tests (mocked similarity & blockchain)", () => {
    const aliceId = "507f1f77bcf86cd799439011";
    const bobId = "507f1f77bcf86cd799439012";

    async function makeApp(seq, applicationId, filingDate, chainStatus = "SUBMITTED", applicantId = aliceId) {
      return Application.create({
        seq,
        applicationId,
        chainId: chainIdOf(applicationId),
        applicantId,
        applicationType: "INDIVIDUAL",
        title: `Title ${applicationId}`,
        abstract: "Abstract text for testing routing rules.",
        description: "Description text for testing routing rules.",
        claims: "1. Claim text for testing routing rules.",
        documentPath: "/tmp/fake.txt",
        documentHash: sha256Bytes(Buffer.from(applicationId)),
        filingTimestamp: new Date(filingDate),
        ownerAddress: "0x0000000000000000000000000000000000000001",
        chainStatus,
        workflowState: chainStatus === "SUBMITTED" ? "SUBMITTED" : "COMPLETED",
      });
    }

    function mockChain() {
      const tx = (label) => ({ label, hash: "0x" + "ab".repeat(32), gasUsed: 100000, latencyMs: 5, at: new Date() });
      return {
        approveByPriority: jest.fn(async () => tx("approveByPriority")),
        flagPending: jest.fn(async () => tx("flagPending")),
        recordPending: jest.fn(async () => tx("recordPending")),
      };
    }

    test("empty corpus routes NORMAL with no chain calls", async () => {
      const app = await makeApp(1, "PAT-2026-0001", "2026-01-10T09:00:00Z");
      const chain = mockChain();
      const sim = { evaluate: jest.fn() };
      const r = await routeApplication(app, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("NORMAL");
      expect(app.workflowState).toBe("AWAITING_PAO_APPROVAL");
      expect(sim.evaluate).not.toHaveBeenCalled();
      expect(chain.approveByPriority).not.toHaveBeenCalled();
    });

    test("score below threshold routes NORMAL", async () => {
      await makeApp(1, "PAT-2026-0001", "2026-01-10T09:00:00Z", "APPROVED_PAO_SIGNED");
      const app = await makeApp(2, "PAT-2026-0002", "2026-01-12T09:00:00Z");
      const chain = mockChain();
      const sim = {
        evaluate: jest.fn(async () => ({
          score: 0.12,
          matches: [{ applicationId: "PAT-2026-0001", score: 0.12, claimOverlap: 0.05 }],
        })),
      };
      const r = await routeApplication(app, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("NORMAL");
      expect(app.workflowState).toBe("AWAITING_PAO_APPROVAL");
      expect(chain.recordPending).not.toHaveBeenCalled();
    });

    test("Case I (CONFLICT_OLDER): calls approveByPriority + flagPending and notifies both", async () => {
      const y = await makeApp(1, "PAT-2026-0002", "2026-01-12T09:00:00Z", "APPROVED_PAO_SIGNED", bobId);
      const x = await makeApp(2, "PAT-2026-0001", "2026-01-10T09:00:00Z", "SUBMITTED", aliceId);
      const chain = mockChain();
      const sim = {
        evaluate: jest.fn(async () => ({
          score: 0.55,
          matches: [{ applicationId: "PAT-2026-0002", score: 0.55, claimOverlap: 0.6 }],
        })),
      };
      const r = await routeApplication(x, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("CONFLICT_OLDER");
      expect(chain.approveByPriority).toHaveBeenCalledTimes(1);
      expect(chain.flagPending).toHaveBeenCalledTimes(1);
      expect(x.chainStatus).toBe("APPROVED_FILING_PRIORITY");
      expect(x.workflowState).toBe("COMPLETED");
      const freshY = await Application.findById(y._id);
      expect(freshY.chainStatus).toBe("PENDING_CONFLICT_REVIEW");
      expect(freshY.workflowState).toBe("AWAITING_PAO_DECISION");
      expect(await Notification.countDocuments()).toBe(2);
    });

    test("Case I when Y is already PENDING_CONFLICT_REVIEW: skips flagPending", async () => {
      await makeApp(1, "PAT-2026-0002", "2026-01-12T09:00:00Z", "PENDING_CONFLICT_REVIEW", bobId);
      const x = await makeApp(2, "PAT-2026-0001", "2026-01-10T09:00:00Z", "SUBMITTED", aliceId);
      const chain = mockChain();
      const sim = {
        evaluate: jest.fn(async () => ({
          score: 0.6,
          matches: [{ applicationId: "PAT-2026-0002", score: 0.6, claimOverlap: 0.65 }],
        })),
      };
      const r = await routeApplication(x, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("CONFLICT_OLDER");
      expect(chain.approveByPriority).toHaveBeenCalledTimes(1);
      expect(chain.flagPending).not.toHaveBeenCalled();
    });

    test("Case II (CONFLICT_LATER): X later than Y calls recordPending", async () => {
      await makeApp(1, "PAT-2026-0001", "2026-01-10T09:00:00Z", "APPROVED_PAO_SIGNED", aliceId);
      const x = await makeApp(2, "PAT-2026-0002", "2026-01-12T09:00:00Z", "SUBMITTED", bobId);
      const chain = mockChain();
      const sim = {
        evaluate: jest.fn(async () => ({
          score: 0.72,
          matches: [{ applicationId: "PAT-2026-0001", score: 0.72, claimOverlap: 0.8 }],
        })),
      };
      const r = await routeApplication(x, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("CONFLICT_LATER");
      expect(chain.recordPending).toHaveBeenCalledTimes(1);
      expect(x.chainStatus).toBe("PENDING_CONFLICT_REVIEW");
      expect(x.workflowState).toBe("AWAITING_PAO_DECISION");
    });

    test("equal filing timestamps route as CONFLICT_LATER (recordPending)", async () => {
      await makeApp(1, "PAT-2026-0001", "2026-01-10T09:00:00Z", "APPROVED_PAO_SIGNED", aliceId);
      const x = await makeApp(2, "PAT-2026-0002", "2026-01-10T09:00:00Z", "SUBMITTED", bobId);
      const chain = mockChain();
      const sim = {
        evaluate: jest.fn(async () => ({
          score: 0.65,
          matches: [{ applicationId: "PAT-2026-0001", score: 0.65, claimOverlap: 0.7 }],
        })),
      };
      const r = await routeApplication(x, { similarity: sim, blockchain: chain, config: { similarityThreshold: 0.4 } });
      expect(r.route).toBe("CONFLICT_LATER");
      expect(chain.recordPending).toHaveBeenCalledTimes(1);
      expect(chain.approveByPriority).not.toHaveBeenCalled();
    });
  });
});
