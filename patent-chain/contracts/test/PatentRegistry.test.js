const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const Status = {
  NONE: 0,
  PENDING_CONFLICT_REVIEW: 1,
  APPROVED_PAO_SIGNED: 2,
  APPROVED_FILING_PRIORITY: 3,
  APPROVED_SIMILAR: 4,
  INVALID: 5,
};
const DT = { NONE: 0, APPROVE: 1, PRIORITY: 2, FLAG: 3, OVERLAP_PROVED: 4, SIMILAR_NOT_SAME: 5 };

const JAN10 = 1768035600; // 2026-01-10T09:00:00Z
const JAN12 = JAN10 + 2 * 86400;
const JAN11 = JAN10 + 86400;
const ZERO32 = ethers.ZeroHash;
const coder = ethers.AbiCoder.defaultAbiCoder();

const idOf = (s) => ethers.id(s);
const hashOf = (s) => ethers.sha256(ethers.toUtf8Bytes(s));

function jsDigest(id, docHash, t, ref, nonce, issuedAt) {
  return ethers.keccak256(
    coder.encode(
      ["bytes32", "bytes32", "uint8", "bytes32", "bytes32", "uint64"],
      [id, docHash, t, ref, nonce, issuedAt]
    )
  );
}

let nonceCounter = 0;
function freshNonce() {
  nonceCounter += 1;
  return ethers.keccak256(ethers.toUtf8Bytes("nonce-" + nonceCounter + "-" + Math.random()));
}

async function makeDecision(signer, id, docHash, t, ref = ZERO32, opts = {}) {
  const nonce = opts.nonce || freshNonce();
  const issuedAt = opts.issuedAt || 1768900000;
  const digest = jsDigest(id, docHash, t, ref, nonce, issuedAt);
  const sig = opts.sig || (await signer.signMessage(ethers.getBytes(digest)));
  return { digest, decision: { nonce, issuedAt, sig } };
}

async function deployFixture() {
  const [backend, pao, attacker, ownerA, ownerB] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory("PatentRegistry");
  const reg = await Registry.deploy(backend.address, pao.address);
  await reg.waitForDeployment();
  return { reg, backend, pao, attacker, ownerA, ownerB };
}

const P = {
  P1: { app: "PAT-2026-0001", doc: hashOf("doc-p1"), ts: JAN10 },
  P2: { app: "PAT-2026-0002", doc: hashOf("doc-p2"), ts: JAN12 },
  P3: { app: "PAT-2026-0003", doc: hashOf("doc-p3"), ts: JAN11 },
};
for (const k of Object.keys(P)) P[k].id = idOf(P[k].app);

async function registerNormal(ctx, p, owner) {
  const { decision } = await makeDecision(ctx.pao, p.id, p.doc, DT.APPROVE);
  return ctx.reg.connect(ctx.backend).registerPatent(p.id, owner.address, p.doc, p.ts, decision);
}

/** Case I up to the point where P2 is PENDING and P1 is APPROVED_FILING_PRIORITY. */
async function caseIConflict(ctx) {
  await registerNormal(ctx, P.P2, ctx.ownerB);
  const reg = ctx.reg.connect(ctx.backend);
  await reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
  await reg.flagPending(P.P2.id, P.P1.id);
}

describe("PatentRegistry", function () {
  describe("deployment", () => {
    it("stores immutable backend and pao addresses", async () => {
      const { reg, backend, pao } = await loadFixture(deployFixture);
      expect(await reg.backend()).to.equal(backend.address);
      expect(await reg.pao()).to.equal(pao.address);
    });
    it("rejects zero addresses", async () => {
      const [a] = await ethers.getSigners();
      const Registry = await ethers.getContractFactory("PatentRegistry");
      await expect(Registry.deploy(ethers.ZeroAddress, a.address)).to.be.revertedWith("zero address");
    });
  });

  describe("1-4. registerPatent (normal path)", () => {
    it("1. registers a patent as APPROVED_PAO_SIGNED with history length 1", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P3, ctx.ownerA);
      const patent = await ctx.reg.getPatent(P.P3.id);
      expect(patent.status).to.equal(Status.APPROVED_PAO_SIGNED);
      expect(patent.docHash).to.equal(P.P3.doc);
      expect(patent.owner).to.equal(ctx.ownerA.address);
      expect(patent.filingTimestamp).to.equal(P.P3.ts);
      expect(await ctx.reg.verify(P.P3.id)).to.equal(true);
      expect(await ctx.reg.exists(P.P3.id)).to.equal(true);
      expect((await ctx.reg.getHistory(P.P3.id)).length).to.equal(1);
    });

    it("2. rejects a signature from the wrong signer", async () => {
      const ctx = await loadFixture(deployFixture);
      const { decision } = await makeDecision(ctx.attacker, P.P3.id, P.P3.doc, DT.APPROVE);
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, decision)
      ).to.be.revertedWith("bad PAO signature");
      expect(await ctx.reg.exists(P.P3.id)).to.equal(false);
    });

    it("3. rejects a signature made over a different document hash", async () => {
      const ctx = await loadFixture(deployFixture);
      const { decision } = await makeDecision(ctx.pao, P.P3.id, hashOf("other document"), DT.APPROVE);
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, decision)
      ).to.be.revertedWith("bad PAO signature");
    });

    it("4. rejects nonce reuse", async () => {
      const ctx = await loadFixture(deployFixture);
      const nonce = freshNonce();
      const first = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE, ZERO32, { nonce });
      await ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, first.decision);
      const p4 = { id: idOf("PAT-2026-0004"), doc: hashOf("doc-p4"), ts: JAN11 };
      const second = await makeDecision(ctx.pao, p4.id, p4.doc, DT.APPROVE, ZERO32, { nonce });
      await expect(
        ctx.reg.registerPatent(p4.id, ctx.ownerA.address, p4.doc, p4.ts, second.decision)
      ).to.be.revertedWith("nonce used");
      expect(await ctx.reg.usedNonce(nonce)).to.equal(true);
    });

    it("rejects registering the same id twice", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P3, ctx.ownerA);
      const { decision } = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE);
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, decision)
      ).to.be.revertedWith("already recorded");
    });

    it("rejects malformed signature lengths, bad v and malleable high-s signatures", async () => {
      const ctx = await loadFixture(deployFixture);
      const good = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE);
      const sigBytes = ethers.getBytes(good.decision.sig);

      // too short
      const short = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE, ZERO32, {
        sig: ethers.hexlify(sigBytes.slice(0, 64)),
      });
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, short.decision)
      ).to.be.revertedWith("bad PAO signature");

      // bad v (not 27/28)
      const badV = Uint8Array.from(sigBytes);
      badV[64] = 29;
      const badVDec = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE, ZERO32, {
        sig: ethers.hexlify(badV),
      });
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, badVDec.decision)
      ).to.be.revertedWith("bad PAO signature");

      // malleable twin: s' = n - s, v flipped -> valid recovery but high-s, must be rejected
      const n = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
      const nonce = freshNonce();
      const issuedAt = 1768900000;
      const digest = jsDigest(P.P3.id, P.P3.doc, DT.APPROVE, ZERO32, nonce, issuedAt);
      const sig = ethers.Signature.from(await ctx.pao.signMessage(ethers.getBytes(digest)));
      const highS = n - BigInt(sig.s);
      const flippedV = sig.v === 27 ? 28 : 27;
      const malleable = ethers.concat([sig.r, ethers.toBeHex(highS, 32), ethers.toBeHex(flippedV, 1)]);
      // (ecrecover accepts this twin signature on its own: the contract must reject it for high-s)
      await expect(
        ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, {
          nonce,
          issuedAt,
          sig: malleable,
        })
      ).to.be.revertedWith("bad PAO signature");

      // the original, well-formed signature still works
      await ctx.reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, good.decision);
      expect(await ctx.reg.verify(P.P3.id)).to.equal(true);
    });
  });

  describe("5. only backend can write", () => {
    it("every write function reverts for a non-backend caller", async () => {
      const ctx = await loadFixture(deployFixture);
      const reg = ctx.reg.connect(ctx.attacker);
      const { decision } = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE);
      await expect(
        reg.registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, decision)
      ).to.be.revertedWith("not backend");
      await expect(
        reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id)
      ).to.be.revertedWith("not backend");
      await expect(reg.flagPending(P.P2.id, P.P1.id)).to.be.revertedWith("not backend");
      await expect(
        reg.recordPending(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, P.P1.id)
      ).to.be.revertedWith("not backend");
      await expect(reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision)).to.be.revertedWith(
        "not backend"
      );
    });

    it("even the PAO cannot write directly", async () => {
      const ctx = await loadFixture(deployFixture);
      const { decision } = await makeDecision(ctx.pao, P.P3.id, P.P3.doc, DT.APPROVE);
      await expect(
        ctx.reg.connect(ctx.pao).registerPatent(P.P3.id, ctx.ownerA.address, P.P3.doc, P.P3.ts, decision)
      ).to.be.revertedWith("not backend");
    });
  });

  describe("6-7. approveByPriority", () => {
    it("6. approves the older patent with APPROVED_FILING_PRIORITY and records conflictsWith", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P2, ctx.ownerB);
      await ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
      const p1 = await ctx.reg.getPatent(P.P1.id);
      expect(p1.status).to.equal(Status.APPROVED_FILING_PRIORITY);
      expect(p1.conflictsWith).to.equal(P.P2.id);
      expect(await ctx.reg.verify(P.P1.id)).to.equal(true);
      const h = await ctx.reg.getHistory(P.P1.id);
      expect(h.length).to.equal(1);
      expect(h[0].decisionType).to.equal(DT.PRIORITY);
      expect(h[0].signature).to.equal("0x"); // no PAO signature step
    });

    it("7a. rejects a patent that is not older", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA); // Jan 10
      await expect(
        ctx.reg.approveByPriority(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, P.P1.id)
      ).to.be.revertedWith("not older");
    });

    it("7b. rejects an equal timestamp", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      const twin = { id: idOf("PAT-2026-0099"), doc: hashOf("twin"), ts: P.P1.ts };
      await expect(
        ctx.reg.approveByPriority(twin.id, ctx.ownerB.address, twin.doc, twin.ts, P.P1.id)
      ).to.be.revertedWith("not older");
    });

    it("rejects an unknown other patent and an already recorded id", async () => {
      const ctx = await loadFixture(deployFixture);
      await expect(
        ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id)
      ).to.be.revertedWith("other not recorded");
      await registerNormal(ctx, P.P2, ctx.ownerB);
      await ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
      await expect(
        ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id)
      ).to.be.revertedWith("already recorded");
    });

    it("uses the supplied filing timestamp, never block.timestamp", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P2, ctx.ownerB);
      await ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
      const p1 = await ctx.reg.getPatent(P.P1.id);
      const h = await ctx.reg.getHistory(P.P1.id);
      expect(p1.filingTimestamp).to.equal(P.P1.ts);
      expect(h[0].timestamp).to.not.equal(p1.filingTimestamp); // history time is chain time
    });
  });

  describe("8. flagPending", () => {
    it("flags an approved later patent as PENDING and verify becomes false", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P2, ctx.ownerB);
      await ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(true);
      await ctx.reg.flagPending(P.P2.id, P.P1.id);
      const p2 = await ctx.reg.getPatent(P.P2.id);
      expect(p2.status).to.equal(Status.PENDING_CONFLICT_REVIEW);
      expect(p2.conflictsWith).to.equal(P.P1.id);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(false);
    });

    it("rejects unknown patents", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      await expect(ctx.reg.flagPending(P.P2.id, P.P1.id)).to.be.revertedWith("unknown patent");
      await expect(ctx.reg.flagPending(P.P1.id, P.P2.id)).to.be.revertedWith("unknown patent");
    });

    it("rejects a patent that is not in an approved state", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx); // P2 is now PENDING
      await expect(ctx.reg.flagPending(P.P2.id, P.P1.id)).to.be.revertedWith("not approved");
    });

    it("rejects flagging the older patent (not later) and an equal timestamp", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      await registerNormal(ctx, P.P2, ctx.ownerB);
      await expect(ctx.reg.flagPending(P.P1.id, P.P2.id)).to.be.revertedWith("not later");
      const twin = { id: idOf("PAT-2026-0098"), doc: hashOf("twin2"), ts: P.P1.ts };
      await registerNormal(ctx, twin, ctx.ownerB);
      await expect(ctx.reg.flagPending(twin.id, P.P1.id)).to.be.revertedWith("not later");
    });
  });

  describe("9. Case I outcome A (OVERLAP_PROVED)", () => {
    it("P2 becomes INVALID, superseded by P1, history preserved, P1 unchanged", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const p1Before = await ctx.reg.getPatent(P.P1.id);
      const h2Before = await ctx.reg.getHistory(P.P2.id);
      expect(h2Before.length).to.equal(2);

      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision);

      const p2 = await ctx.reg.getPatent(P.P2.id);
      expect(p2.status).to.equal(Status.INVALID);
      expect(p2.supersededBy).to.equal(P.P1.id);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(false);

      const p1After = await ctx.reg.getPatent(P.P1.id);
      expect(p1After.status).to.equal(Status.APPROVED_FILING_PRIORITY);
      expect(p1After.status).to.equal(p1Before.status);
      expect(p1After.docHash).to.equal(p1Before.docHash);
      expect(await ctx.reg.verify(P.P1.id)).to.equal(true);

      const h2 = await ctx.reg.getHistory(P.P2.id);
      expect(h2.map((e) => Number(e.status))).to.deep.equal([
        Status.APPROVED_PAO_SIGNED,
        Status.PENDING_CONFLICT_REVIEW,
        Status.INVALID,
      ]);
      // entry 0 is intact
      expect(h2[0].status).to.equal(h2Before[0].status);
      expect(h2[0].decisionHash).to.equal(h2Before[0].decisionHash);
      expect(h2[0].signature).to.equal(h2Before[0].signature);
      expect(h2[0].timestamp).to.equal(h2Before[0].timestamp);
      expect(h2[2].decisionType).to.equal(DT.OVERLAP_PROVED);
      expect(h2[2].ref).to.equal(P.P1.id);
      expect(h2[2].signature).to.equal(decision.sig);
    });
  });

  describe("10. Case I outcome B (SIMILAR_NOT_SAME)", () => {
    it("P2 becomes APPROVED_SIMILAR and valid, P1 unchanged", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.SIMILAR_NOT_SAME, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.SIMILAR_NOT_SAME, P.P1.id, decision);
      const p2 = await ctx.reg.getPatent(P.P2.id);
      expect(p2.status).to.equal(Status.APPROVED_SIMILAR);
      expect(p2.supersededBy).to.equal(ZERO32);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(true);
      expect((await ctx.reg.getPatent(P.P1.id)).status).to.equal(Status.APPROVED_FILING_PRIORITY);
      expect(await ctx.reg.verify(P.P1.id)).to.equal(true);
      expect((await ctx.reg.getHistory(P.P2.id)).length).to.equal(3);
    });
  });

  describe("11. applyDecision rejections", () => {
    it("rejects when the patent is not pending", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      const { decision } = await makeDecision(ctx.pao, P.P1.id, P.P1.doc, DT.OVERLAP_PROVED, P.P2.id);
      await expect(ctx.reg.applyDecision(P.P1.id, DT.OVERLAP_PROVED, P.P2.id, decision)).to.be.revertedWith(
        "not pending"
      );
    });

    it("rejects unknown patents", async () => {
      const ctx = await loadFixture(deployFixture);
      const { decision } = await makeDecision(ctx.pao, P.P1.id, P.P1.doc, DT.OVERLAP_PROVED, P.P2.id);
      await expect(ctx.reg.applyDecision(P.P1.id, DT.OVERLAP_PROVED, P.P2.id, decision)).to.be.revertedWith(
        "unknown patent"
      );
    });

    it("rejects a wrong reference", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const wrongRef = idOf("PAT-2026-0777");
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, wrongRef);
      await expect(ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, wrongRef, decision)).to.be.revertedWith(
        "wrong reference"
      );
    });

    it("rejects the APPROVE / PRIORITY / FLAG / NONE decision types", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      for (const t of [DT.NONE, DT.APPROVE, DT.PRIORITY, DT.FLAG]) {
        const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, t, P.P1.id);
        await expect(ctx.reg.applyDecision(P.P2.id, t, P.P1.id, decision)).to.be.revertedWith(
          "bad decision type"
        );
      }
    });

    it("rejects a wrong-signer decision and leaves the patent PENDING with no new history", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const { decision } = await makeDecision(ctx.attacker, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await expect(
        ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision)
      ).to.be.revertedWith("bad PAO signature");
      expect((await ctx.reg.getPatent(P.P2.id)).status).to.equal(Status.PENDING_CONFLICT_REVIEW);
      expect((await ctx.reg.getHistory(P.P2.id)).length).to.equal(2);
    });

    it("rejects a signature whose decision type differs from the applied type", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.SIMILAR_NOT_SAME, P.P1.id);
      await expect(
        ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision)
      ).to.be.revertedWith("bad PAO signature");
    });

    it("rejects replaying a decision (patent is no longer pending)", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision);
      await expect(
        ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision)
      ).to.be.revertedWith("not pending");
    });

    it("rejects reusing a nonce directly on the contract", async () => {
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const nonce = freshNonce();
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id, { nonce });
      await ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision);
      // second pending pair reusing the same nonce
      const a = { id: idOf("PAT-2026-0021"), doc: hashOf("a"), ts: JAN10 };
      const b = { id: idOf("PAT-2026-0022"), doc: hashOf("b"), ts: JAN12 };
      await registerNormal(ctx, a, ctx.ownerA);
      await ctx.reg.recordPending(b.id, ctx.ownerB.address, b.doc, b.ts, a.id);
      const replay = await makeDecision(ctx.pao, b.id, b.doc, DT.OVERLAP_PROVED, a.id, { nonce });
      await expect(ctx.reg.applyDecision(b.id, DT.OVERLAP_PROVED, a.id, replay.decision)).to.be.revertedWith(
        "nonce used"
      );
    });

    it("not later-filed guard is defence in depth: conflict links always point to an older-or-equal patent", async () => {
      // The 'not later-filed' require in applyDecision cannot be reached through the public API
      // because flagPending ('not later') and recordPending ('not later') enforce the same ordering
      // when conflictsWith is written. We assert the invariant that makes it unreachable.
      const ctx = await loadFixture(deployFixture);
      await caseIConflict(ctx);
      const p2 = await ctx.reg.getPatent(P.P2.id);
      const other = await ctx.reg.getPatent(p2.conflictsWith);
      expect(p2.filingTimestamp >= other.filingTimestamp).to.equal(true);
      // and trying to create a pending link to a LATER patent is refused
      const early = { id: idOf("PAT-2026-0031"), doc: hashOf("e"), ts: JAN10 };
      await expect(
        ctx.reg.recordPending(early.id, ctx.ownerA.address, early.doc, early.ts, P.P2.id)
      ).to.be.revertedWith("not later");
    });
  });

  describe("12. Case II (recordPending)", () => {
    it("records the later patent as PENDING; outcome A -> INVALID", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      await ctx.reg.recordPending(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, P.P1.id);
      const p2 = await ctx.reg.getPatent(P.P2.id);
      expect(p2.status).to.equal(Status.PENDING_CONFLICT_REVIEW);
      expect(p2.conflictsWith).to.equal(P.P1.id);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(false);
      expect((await ctx.reg.getPatent(P.P1.id)).status).to.equal(Status.APPROVED_PAO_SIGNED);

      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision);
      const after = await ctx.reg.getPatent(P.P2.id);
      expect(after.status).to.equal(Status.INVALID);
      expect(after.supersededBy).to.equal(P.P1.id);
      expect((await ctx.reg.getPatent(P.P1.id)).status).to.equal(Status.APPROVED_PAO_SIGNED);
      expect((await ctx.reg.getHistory(P.P2.id)).map((e) => Number(e.status))).to.deep.equal([
        Status.PENDING_CONFLICT_REVIEW,
        Status.INVALID,
      ]);
    });

    it("outcome B -> APPROVED_SIMILAR", async () => {
      const ctx = await loadFixture(deployFixture);
      await registerNormal(ctx, P.P1, ctx.ownerA);
      await ctx.reg.recordPending(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, P.P1.id);
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.SIMILAR_NOT_SAME, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.SIMILAR_NOT_SAME, P.P1.id, decision);
      expect((await ctx.reg.getPatent(P.P2.id)).status).to.equal(Status.APPROVED_SIMILAR);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(true);
    });

    it("accepts an equal timestamp but rejects an older patent; rejects unknown other / duplicates", async () => {
      const ctx = await loadFixture(deployFixture);
      await expect(
        ctx.reg.recordPending(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, P.P1.id)
      ).to.be.revertedWith("other not recorded");
      await registerNormal(ctx, P.P1, ctx.ownerA);
      const twin = { id: idOf("PAT-2026-0041"), doc: hashOf("t"), ts: P.P1.ts };
      await ctx.reg.recordPending(twin.id, ctx.ownerB.address, twin.doc, twin.ts, P.P1.id);
      await expect(
        ctx.reg.recordPending(twin.id, ctx.ownerB.address, twin.doc, twin.ts, P.P1.id)
      ).to.be.revertedWith("already recorded");
      await registerNormal(ctx, P.P2, ctx.ownerB);
      const older = { id: idOf("PAT-2026-0042"), doc: hashOf("o"), ts: JAN10 };
      await expect(
        ctx.reg.recordPending(older.id, ctx.ownerA.address, older.doc, older.ts, P.P2.id)
      ).to.be.revertedWith("not later");
    });
  });

  describe("13. verify() false for non-valid states", () => {
    it("is false for unknown ids, PENDING and INVALID", async () => {
      const ctx = await loadFixture(deployFixture);
      expect(await ctx.reg.verify(idOf("nope"))).to.equal(false);
      expect(await ctx.reg.exists(idOf("nope"))).to.equal(false);
      await caseIConflict(ctx);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(false); // PENDING
      const { decision } = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await ctx.reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, decision);
      expect(await ctx.reg.verify(P.P2.id)).to.equal(false); // INVALID
      expect((await ctx.reg.getPatent(idOf("nope"))).status).to.equal(Status.NONE);
    });
  });

  describe("14. computeDigest", () => {
    it("matches the digest computed in JavaScript", async () => {
      const { reg } = await loadFixture(deployFixture);
      const nonce = freshNonce();
      const cases = [
        [P.P1.id, P.P1.doc, DT.APPROVE, ZERO32, nonce, 1768900000],
        [P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id, nonce, 1768999999],
        [P.P3.id, P.P3.doc, DT.SIMILAR_NOT_SAME, P.P1.id, freshNonce(), 1],
      ];
      for (const c of cases) {
        expect(await reg.computeDigest(...c)).to.equal(jsDigest(...c));
      }
    });
  });

  describe("15. events and history contents", () => {
    it("emits StatusChanged with the right arguments for every transition", async () => {
      const ctx = await loadFixture(deployFixture);
      const reg = ctx.reg;
      const reg1 = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.APPROVE);
      await expect(reg.registerPatent(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, reg1.decision))
        .to.emit(reg, "StatusChanged")
        .withArgs(P.P2.id, Status.APPROVED_PAO_SIGNED, DT.APPROVE, reg1.digest, ZERO32);
      await expect(reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id))
        .to.emit(reg, "StatusChanged")
        .withArgs(P.P1.id, Status.APPROVED_FILING_PRIORITY, DT.PRIORITY, ZERO32, P.P2.id);
      await expect(reg.flagPending(P.P2.id, P.P1.id))
        .to.emit(reg, "StatusChanged")
        .withArgs(P.P2.id, Status.PENDING_CONFLICT_REVIEW, DT.FLAG, ZERO32, P.P1.id);
      const dec = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.OVERLAP_PROVED, P.P1.id);
      await expect(reg.applyDecision(P.P2.id, DT.OVERLAP_PROVED, P.P1.id, dec.decision))
        .to.emit(reg, "StatusChanged")
        .withArgs(P.P2.id, Status.INVALID, DT.OVERLAP_PROVED, dec.digest, P.P1.id);
    });

    it("history entries carry the correct decisionType / reference / signature / digest", async () => {
      const ctx = await loadFixture(deployFixture);
      const first = await makeDecision(ctx.pao, P.P2.id, P.P2.doc, DT.APPROVE);
      await ctx.reg.registerPatent(P.P2.id, ctx.ownerB.address, P.P2.doc, P.P2.ts, first.decision);
      await ctx.reg.approveByPriority(P.P1.id, ctx.ownerA.address, P.P1.doc, P.P1.ts, P.P2.id);
      await ctx.reg.flagPending(P.P2.id, P.P1.id);
      const h = await ctx.reg.getHistory(P.P2.id);
      expect(h[0].decisionType).to.equal(DT.APPROVE);
      expect(h[0].decisionHash).to.equal(first.digest);
      expect(h[0].ref).to.equal(ZERO32);
      expect(h[0].signature).to.equal(first.decision.sig);
      expect(h[1].decisionType).to.equal(DT.FLAG);
      expect(h[1].ref).to.equal(P.P1.id);
      expect(h[1].signature).to.equal("0x");
      const block = await ethers.provider.getBlock("latest");
      expect(h[1].timestamp).to.equal(block.timestamp);
    });

    it("exposes no function that can delete or edit history (append-only ABI)", async () => {
      const { reg } = await loadFixture(deployFixture);
      const writes = reg.interface.fragments
        .filter((f) => f.type === "function" && !["view", "pure"].includes(f.stateMutability))
        .map((f) => f.name)
        .sort();
      expect(writes).to.deep.equal(
        ["applyDecision", "approveByPriority", "flagPending", "recordPending", "registerPatent"].sort()
      );
    });
  });
});
