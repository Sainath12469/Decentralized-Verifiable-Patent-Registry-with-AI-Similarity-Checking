const express = require("express");
const Application = require("../models/Application");
const { E, asyncHandler } = require("../errors");
const { authenticate, requireRole } = require("../middleware/auth");
const { getApplication } = require("../services/applications");

const brief = (a) => ({
  applicationId: a.applicationId,
  title: a.title,
  abstract: a.abstract,
  claims: a.claims,
  applicationType: a.applicationType,
  filingTimestamp: a.filingTimestamp,
  documentHash: a.documentHash,
  chainStatus: a.chainStatus,
  workflowState: a.workflowState,
  conflictsWith: a.conflictsWith,
  supersededBy: a.supersededBy,
});

/** Builds the PAO comparison view for the pair (a, b). Priority is from stored filing timestamps. */
function pairView(a, b) {
  const aUnix = Math.floor(a.filingTimestamp.getTime() / 1000);
  const bUnix = Math.floor(b.filingTimestamp.getTime() / 1000);
  // strictly older first; equal filing times: the one with the lower sequence number counts as "older"
  const aOlder = aUnix < bUnix || (aUnix === bUnix && a.seq < b.seq);
  const older = aOlder ? a : b;
  const later = aOlder ? b : a;

  let match = null;
  for (const src of [later, older]) {
    const m = ((src.similarityReport && src.similarityReport.matches) || []).find((x) =>
      x.applicationId === (src === later ? older : later).applicationId
    );
    if (m) {
      match = { ...m, reportOf: src.applicationId };
      break;
    }
  }
  return {
    id: later.applicationId,
    older: brief(older),
    later: brief(later),
    olderFiledFirst: true,
    laterStatus: later.chainStatus,
    similarityScore: match ? match.score : null,
    claimOverlap: match ? match.claimOverlap : null,
    reportOf: match ? match.reportOf : null,
    report: (later.similarityReport && later.similarityReport.matches ? later.similarityReport : older.similarityReport) || null,
    pendingDecision: later.workflowState === "AWAITING_PAO_DECISION",
  };
}

module.exports = function conflictRoutes({ config }) {
  const router = express.Router();
  router.use(authenticate(config), requireRole("PAO"));

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const withConflict = await Application.find({ conflictsWith: { $ne: "" } });
      const byId = new Map();
      const pairs = new Map();
      for (const a of withConflict) {
        byId.set(a.applicationId, a);
      }
      for (const a of withConflict) {
        let b = byId.get(a.conflictsWith);
        if (!b) b = await Application.findOne({ applicationId: a.conflictsWith });
        if (!b) continue;
        const key = [a.applicationId, b.applicationId].sort().join("|");
        if (!pairs.has(key)) pairs.set(key, pairView(a, b));
      }
      const items = [...pairs.values()].sort((x, y) => (x.pendingDecision === y.pendingDecision ? 0 : x.pendingDecision ? -1 : 1));
      res.json({ items });
    })
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      const a = await getApplication(req.params.id);
      let other = a.conflictsWith ? await Application.findOne({ applicationId: a.conflictsWith }) : null;
      if (!other) {
        other = await Application.findOne({ conflictsWith: a.applicationId });
      }
      if (!other) throw E.notFound(`Application ${a.applicationId} is not part of a conflict`);
      res.json({ conflict: pairView(a, other) });
    })
  );

  return router;
};
