const express = require("express");
const fs = require("fs");
const Application = require("../models/Application");
const { E, asyncHandler } = require("../errors");
const { v, validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/auth");
const { documentUpload, removeFile } = require("../middleware/upload");
const { sha256File } = require("../services/hash");
const {
  ownerAddressFor,
  createApplicationRecord,
  getApplication,
  assertCanView,
} = require("../services/applications");

const run = (mw, req, res) =>
  new Promise((resolve, reject) => mw(req, res, (err) => (err ? reject(err) : resolve())));

function parseCoApplicants(raw) {
  if (raw === undefined || raw === null || raw === "") return [];
  let list = raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : raw.split(",");
    } catch (e) {
      list = raw.split(",");
    }
  }
  if (!Array.isArray(list)) throw E.badRequest("coApplicants must be a list of names");
  const out = list.map((s) => String(s).trim()).filter(Boolean);
  if (out.length > 10) throw E.badRequest("At most 10 co-applicants are allowed");
  if (out.some((s) => s.length > 150)) throw E.badRequest("Each co-applicant name must be at most 150 characters");
  return out;
}

const textFields = {
  title: v.string({ min: 3, max: 250 }),
  abstract: v.string({ min: 10, max: 5000 }),
  description: v.string({ min: 10, max: 100000 }),
  claims: v.string({ min: 5, max: 100000 }),
};

module.exports = function applicationRoutes({ config, blockchain }) {
  const router = express.Router();
  const auth = authenticate(config);
  const upload = documentUpload(config);

  // ------------------------------------------------------------- submit
  router.post(
    "/",
    auth,
    requireRole("APPLICANT"),
    asyncHandler(async (req, res) => {
      await run(upload, req, res);
      try {
        if (!req.file) throw E.badRequest("A PDF or TXT document is required (multipart field: document)");
        const body = validate(req.body, {
          ...textFields,
          applicationType: v.oneOf(["INDIVIDUAL", "JOINT"], { optional: true }),
          filingDateOverride: v.isoDate({ optional: true }),
        });
        const applicationType = body.applicationType || "INDIVIDUAL";
        const coApplicants = parseCoApplicants(req.body.coApplicants);
        if (applicationType === "JOINT") {
          if (req.user.role !== "ORGANISATION") {
            throw E.badRequest("Only ORGANISATION accounts can file a JOINT application");
          }
          if (coApplicants.length === 0) throw E.badRequest("A JOINT application needs at least one co-applicant");
        } else if (coApplicants.length > 0) {
          throw E.badRequest("Co-applicants are only allowed on JOINT applications");
        }

        // The filing timestamp is fixed here, by the server. Only DEMO_MODE honours an override.
        const filingTimestamp = config.demoMode && body.filingDateOverride ? body.filingDateOverride : new Date();

        const app = await createApplicationRecord({
          applicantId: req.user._id,
          applicationType,
          coApplicants,
          title: body.title,
          abstract: body.abstract,
          description: body.description,
          claims: body.claims,
          documentPath: req.file.path,
          documentName: req.file.originalname,
          documentHash: await sha256File(req.file.path),
          filingTimestamp,
          ownerAddress: ownerAddressFor(req.user),
        });
        res.status(201).json({ application: app.toJSON() });
      } catch (e) {
        removeFile(req.file);
        throw e;
      }
    })
  );

  // --------------------------------------------------------------- list
  router.get(
    "/",
    auth,
    asyncHandler(async (req, res) => {
      const q = validate(req.query, {
        workflowState: v.oneOf(Application.WORKFLOW_STATES, { optional: true }),
        status: v.oneOf(Application.CHAIN_STATUSES, { optional: true }),
        page: v.positiveInt({ fallback: 1, max: 100000 }),
        limit: v.positiveInt({ fallback: 50, max: 200 }),
      });
      const filter = {};
      if (req.user.role !== "PAO") filter.applicantId = req.user._id;
      if (q.workflowState) filter.workflowState = q.workflowState;
      if (q.status) filter.chainStatus = q.status;
      const [items, total] = await Promise.all([
        Application.find(filter)
          .sort({ seq: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit),
        Application.countDocuments(filter),
      ]);
      res.json({ items: items.map((a) => a.toJSON()), page: q.page, limit: q.limit, total });
    })
  );

  // ----------------------------------------------------------- one item
  router.get(
    "/:id",
    auth,
    asyncHandler(async (req, res) => {
      const app = await getApplication(req.params.id);
      assertCanView(req.user, app);
      res.json({ application: app.toJSON() });
    })
  );

  router.get(
    "/:id/status",
    auth,
    asyncHandler(async (req, res) => {
      const app = await getApplication(req.params.id);
      assertCanView(req.user, app);
      res.json({
        applicationId: app.applicationId,
        workflowState: app.workflowState,
        chainStatus: app.chainStatus,
        conflictsWith: app.conflictsWith,
        supersededBy: app.supersededBy,
        remarks: app.remarks,
        txHashes: app.txHashes,
      });
    })
  );

  router.get(
    "/:id/similarity-report",
    auth,
    asyncHandler(async (req, res) => {
      const app = await getApplication(req.params.id);
      assertCanView(req.user, app);
      res.json({
        applicationId: app.applicationId,
        similarityScore: app.similarityScore,
        threshold: config.similarityThreshold,
        report: app.similarityReport,
      });
    })
  );

  router.get(
    "/:id/history",
    auth,
    asyncHandler(async (req, res) => {
      const app = await getApplication(req.params.id);
      assertCanView(req.user, app);
      const history = await blockchain.getHistory(app.applicationId);
      if (history.length === 0) throw E.notOnChain();
      res.json({ applicationId: app.applicationId, history });
    })
  );

  router.get(
    "/:id/document",
    auth,
    asyncHandler(async (req, res) => {
      const app = await getApplication(req.params.id);
      assertCanView(req.user, app);
      if (!fs.existsSync(app.documentPath)) throw E.notFound("The stored document file is missing");
      res.download(app.documentPath, app.documentName);
    })
  );

  // ----------------------------------------------------------- resubmit
  router.put(
    "/:id/resubmit",
    auth,
    requireRole("APPLICANT"),
    asyncHandler(async (req, res) => {
      await run(upload, req, res);
      try {
        const app = await getApplication(req.params.id);
        assertCanView(req.user, app);
        if (app.workflowState !== "RETURNED_FOR_CORRECTION") {
          throw E.badState(`Only applications returned for correction can be resubmitted (state: ${app.workflowState})`);
        }
        if (!req.file) throw E.badRequest("A corrected PDF or TXT document is required (multipart field: document)");
        const body = validate(req.body, {
          title: v.string({ min: 3, max: 250, optional: true }),
          abstract: v.string({ min: 10, max: 5000, optional: true }),
          description: v.string({ min: 10, max: 100000, optional: true }),
          claims: v.string({ min: 5, max: 100000, optional: true }),
        });
        const oldPath = app.documentPath;
        Object.assign(app, body);
        app.documentPath = req.file.path;
        app.documentName = req.file.originalname;
        app.documentHash = await sha256File(req.file.path); // recomputed; filingTimestamp is immutable
        app.workflowState = "SUBMITTED";
        await app.save();
        if (oldPath !== req.file.path) removeFile({ path: oldPath });
        res.json({ application: app.toJSON() });
      } catch (e) {
        removeFile(req.file);
        throw e;
      }
    })
  );

  return router;
};
