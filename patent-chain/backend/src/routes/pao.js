const express = require("express");
const Application = require("../models/Application");
const FailedDecision = require("../models/FailedDecision");
const { E, AppError, asyncHandler } = require("../errors");
const { v, validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/auth");
const { getApplication } = require("../services/applications");
const { routeApplication, recordTx } = require("../services/routing");
const { notify } = require("../services/notify");
const { allowedTypesFor, newPayload, verifyDecision, unixOf } = require("../services/signature");

const QUEUES = {
  initial: "SUBMITTED",
  approval: "AWAITING_PAO_APPROVAL",
  conflict: "AWAITING_PAO_DECISION",
};

module.exports = function paoRoutes({ config, blockchain, similarity }) {
  const router = express.Router();
  router.use(authenticate(config), requireRole("PAO"));

  async function logFailure(applicationId, err, body) {
    try {
      await FailedDecision.create({
        applicationId: applicationId || "",
        code: err.code,
        message: err.message,
        payload: body && body.payload ? body.payload : null,
        signature: body && typeof body.signature === "string" ? body.signature : "",
      });
    } catch (e) {
      /* audit logging must never mask the original error */
    }
  }

  // --------------------------------------------------------------- queues
  router.get(
    "/queue",
    asyncHandler(async (req, res) => {
      const q = validate(req.query, { type: v.oneOf(Object.keys(QUEUES)) });
      const items = await Application.find({ workflowState: QUEUES[q.type] }).sort({ filingTimestamp: 1, seq: 1 });
      res.json({ type: q.type, items: items.map((a) => a.toJSON()) });
    })
  );

  // -------------------------------------------------------- initial review
  router.post(
    "/applications/:id/initial-review",
    asyncHandler(async (req, res) => {
      const body = validate(req.body, {
        outcome: v.oneOf(["COMPLETE", "INCOMPLETE"]),
        remarks: v.string({ max: 2000, optional: true }),
      });
      const app = await getApplication(req.params.id);
      if (app.workflowState !== "SUBMITTED") {
        throw E.badState(`Initial review is only possible for SUBMITTED applications (state: ${app.workflowState})`);
      }
      if (body.outcome === "INCOMPLETE") {
        if (!body.remarks) throw E.badRequest("remarks are required when returning an application for correction");
        app.workflowState = "RETURNED_FOR_CORRECTION";
        app.remarks = body.remarks;
        await app.save();
        await notify(
          app.applicantId,
          app.applicationId,
          `${app.applicationId} was returned for correction: ${body.remarks}`
        );
        return res.json({ application: app.toJSON(), route: null });
      }

      if (body.remarks) app.remarks = body.remarks;
      const result = await routeApplication(app, { similarity, blockchain, config });
      if (result.route === "NORMAL") {
        await notify(
          app.applicantId,
          app.applicationId,
          `${app.applicationId} passed initial review and is awaiting PAO approval.`
        );
      }
      const fresh = await getApplication(app.applicationId);
      res.json({
        application: fresh.toJSON(),
        route: result.route,
        similarityScore: result.score,
        conflictWith: result.conflictWith || null,
        matches: result.matches,
      });
    })
  );

  // --------------------------------------------------------- payload & sign
  router.get(
    "/applications/:id/decision-payload",
    asyncHandler(async (req, res) => {
      const q = validate(req.query, {
        decisionType: v.oneOf(["APPROVE", "OVERLAP_PROVED", "SIMILAR_NOT_SAME"], { optional: true }),
      });
      const app = await getApplication(req.params.id);
      const allowed = allowedTypesFor(app.workflowState);
      if (allowed.length === 0) {
        throw E.badState(`No PAO decision is pending for this application (state: ${app.workflowState})`);
      }
      let type = q.decisionType;
      if (!type) {
        if (allowed.length === 1) [type] = allowed;
        else throw E.badRequest(`decisionType is required (one of ${allowed.join(", ")})`);
      }
      if (!allowed.includes(type)) {
        throw E.badDecisionType(
          `Decision type ${type} is not allowed while the application is ${app.workflowState} (allowed: ${allowed.join(", ")})`
        );
      }
      const { payload, digest } = newPayload(app, type);
      app.pendingPayload = payload;
      app.markModified("pendingPayload");
      await app.save();
      res.json({ payload, digest });
    })
  );

  /** Shared by /approval and /decision: state check -> 3-check verification -> chain write. */
  async function handleSigned(req, res, kind) {
    const app = await getApplication(req.params.id);
    if (kind === "approval") {
      if (app.workflowState !== "AWAITING_PAO_APPROVAL") {
        throw E.badState(`Approval is only possible while AWAITING_PAO_APPROVAL (state: ${app.workflowState})`);
      }
    } else if (app.workflowState !== "AWAITING_PAO_DECISION" || app.chainStatus !== "PENDING_CONFLICT_REVIEW") {
      throw E.badState(
        `A conflict decision is only possible while AWAITING_PAO_DECISION and PENDING_CONFLICT_REVIEW (state: ${app.workflowState}, chain: ${app.chainStatus})`
      );
    }
    if (!req.body || typeof req.body.payload !== "object" || req.body.payload === null) {
      throw E.badRequest("payload is required");
    }

    let verified;
    try {
      verified = verifyDecision({
        app,
        payload: req.body.payload,
        signature: req.body.signature,
        paoAddress: config.paoAddress,
      });
    } catch (e) {
      if (e instanceof AppError && e.status === 422) await logFailure(app.applicationId, e, req.body);
      throw e; // NO transaction is sent when any check fails
    }

    // Atomically consume the issued payload so it can never be used twice.
    const claimed = await Application.findOneAndUpdate(
      { _id: app._id, "pendingPayload.nonce": verified.chain.nonce },
      { $set: { pendingPayload: null } }
    );
    if (!claimed) {
      const err = E.nonceInvalid();
      await logFailure(app.applicationId, err, req.body);
      throw err;
    }
    app.pendingPayload = null;

    let tx;
    try {
      if (kind === "approval") {
        tx = await blockchain.registerPatent({
          applicationId: app.applicationId,
          owner: app.ownerAddress,
          docHash: app.documentHash,
          filingTs: unixOf(app.filingTimestamp),
          decision: verified.chain,
        });
      } else {
        tx = await blockchain.applyDecision({
          applicationId: app.applicationId,
          decisionType: verified.decisionType,
          referenceId: app.conflictsWith,
          decision: verified.chain,
        });
      }
    } catch (e) {
      if (e instanceof AppError) await logFailure(app.applicationId, e, req.body);
      throw e;
    }

    recordTx(app, tx);
    app.workflowState = "COMPLETED";
    if (kind === "approval") {
      app.chainStatus = "APPROVED_PAO_SIGNED";
      await app.save();
      await notify(app.applicantId, app.applicationId, `${app.applicationId} was approved and recorded on the blockchain.`);
    } else {
      const reference = await Application.findOne({ applicationId: app.conflictsWith });
      if (verified.decisionType === "OVERLAP_PROVED") {
        app.chainStatus = "INVALID";
        app.supersededBy = app.conflictsWith;
      } else {
        app.chainStatus = "APPROVED_SIMILAR";
      }
      await app.save();
      const outcome =
        verified.decisionType === "OVERLAP_PROVED"
          ? `was declared INVALID: overlap with ${app.conflictsWith} was proved by the PAO`
          : `was approved as SIMILAR_NOT_SAME relative to ${app.conflictsWith}`;
      await notify(app.applicantId, app.applicationId, `${app.applicationId} ${outcome}.`);
      if (reference) {
        await notify(
          reference.applicantId,
          reference.applicationId,
          `The PAO resolved the conflict between ${reference.applicationId} and ${app.applicationId}: ${app.applicationId} ${outcome}.`
        );
      }
    }
    res.json({ application: app.toJSON(), transactionHash: tx.hash });
  }

  router.post("/applications/:id/approval", asyncHandler((req, res) => handleSigned(req, res, "approval")));
  router.post("/applications/:id/decision", asyncHandler((req, res) => handleSigned(req, res, "decision")));

  // ------------------------------------------------------------------ audit
  router.get(
    "/audit/failed-decisions",
    asyncHandler(async (req, res) => {
      const items = await FailedDecision.find().sort({ createdAt: -1 }).limit(200);
      res.json({ items: items.map((f) => f.toJSON()) });
    })
  );

  return router;
};
