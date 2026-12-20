/* Routing after a COMPLETE initial review.
 * The AI similarity score only ROUTES the application. It never approves, rejects or invalidates.
 * Priority always comes from stored filing timestamps, never from review order. */
const Application = require("../models/Application");
const { notify } = require("./notify");

const CORPUS_STATUSES = ["APPROVED_PAO_SIGNED", "APPROVED_FILING_PRIORITY", "APPROVED_SIMILAR", "PENDING_CONFLICT_REVIEW"];

const unix = (d) => Math.floor(new Date(d).getTime() / 1000);

const toText = (a) => ({
  id: a.applicationId,
  title: a.title,
  abstract: a.abstract,
  description: a.description,
  claims: a.claims,
  filingTimestamp: new Date(a.filingTimestamp).toISOString(),
});

function recordTx(app, tx) {
  app.txHashes.push({
    label: tx.label,
    hash: tx.hash,
    at: tx.at,
    gasUsed: tx.gasUsed,
    latencyMs: tx.latencyMs,
  });
}

/**
 * @param {Application} app          application whose initial review was COMPLETE
 * @param {{similarity, blockchain, config}} deps
 * @returns {Promise<{route: "NORMAL"|"CONFLICT_OLDER"|"CONFLICT_LATER", score: number, matches: object[], conflictWith?: string}>}
 */
async function routeApplication(app, { similarity, blockchain, config }) {
  const threshold = config.similarityThreshold;
  const others = await Application.find({
    _id: { $ne: app._id },
    chainStatus: { $in: CORPUS_STATUSES },
  });
  const corpus = others.map(toText);

  let result = { score: 0, matches: [] };
  if (corpus.length > 0) result = await similarity.evaluate(toText(app), corpus);

  const score = Number(result.score) || 0;
  const matches = result.matches || [];
  app.similarityScore = score;
  app.similarityReport = {
    threshold,
    score,
    corpusSize: corpus.length,
    evaluatedAt: new Date().toISOString(),
    matches: matches.map((m) => {
      const other = others.find((o) => o.applicationId === m.applicationId);
      return { ...m, title: other ? other.title : "", chainStatus: other ? other.chainStatus : "" };
    }),
  };

  // 3. NORMAL route
  if (corpus.length === 0 || score < threshold || matches.length === 0) {
    app.workflowState = "AWAITING_PAO_APPROVAL";
    app.similarityReport.route = "NORMAL";
    await app.save();
    return { route: "NORMAL", score, matches };
  }

  // 4. conflict: Y = top match, X = this application
  const y = others.find((o) => o.applicationId === matches[0].applicationId);
  if (!y) {
    app.workflowState = "AWAITING_PAO_APPROVAL";
    app.similarityReport.route = "NORMAL";
    await app.save();
    return { route: "NORMAL", score, matches };
  }
  const xTs = unix(app.filingTimestamp);
  const yTs = unix(y.filingTimestamp);

  if (xTs < yTs) {
    // Case I: X (this one) was filed strictly earlier than Y
    const t1 = await blockchain.approveByPriority({
      applicationId: app.applicationId,
      owner: app.ownerAddress,
      docHash: app.documentHash,
      filingTs: xTs,
      otherId: y.applicationId,
    });
    app.chainStatus = "APPROVED_FILING_PRIORITY";
    app.workflowState = "COMPLETED";
    app.conflictsWith = y.applicationId;
    app.pendingPayload = null;
    app.similarityReport.route = "CONFLICT_OLDER";
    recordTx(app, t1);
    await app.save();

    if (y.chainStatus !== "PENDING_CONFLICT_REVIEW") {
      const t2 = await blockchain.flagPending({ applicationId: y.applicationId, otherId: app.applicationId });
      y.chainStatus = "PENDING_CONFLICT_REVIEW";
      y.workflowState = "AWAITING_PAO_DECISION";
      y.conflictsWith = app.applicationId;
      y.pendingPayload = null;
      recordTx(y, t2);
      await y.save();
    }
    await notify(
      app.applicantId,
      app.applicationId,
      `${app.applicationId} was approved by filing priority: it was filed earlier than ${y.applicationId}, which has been sent to the PAO for conflict review.`
    );
    await notify(
      y.applicantId,
      y.applicationId,
      `${y.applicationId} is similar to the earlier-filed ${app.applicationId} and is now pending PAO conflict review.`
    );
    return { route: "CONFLICT_OLDER", score, matches, conflictWith: y.applicationId };
  }

  // Case II: X is later-filed (or filed at the same time)
  const t = await blockchain.recordPending({
    applicationId: app.applicationId,
    owner: app.ownerAddress,
    docHash: app.documentHash,
    filingTs: xTs,
    otherId: y.applicationId,
  });
  app.chainStatus = "PENDING_CONFLICT_REVIEW";
  app.workflowState = "AWAITING_PAO_DECISION";
  app.conflictsWith = y.applicationId;
  app.pendingPayload = null;
  app.similarityReport.route = "CONFLICT_LATER";
  recordTx(app, t);
  await app.save();
  await notify(
    app.applicantId,
    app.applicationId,
    `${app.applicationId} is similar to the earlier-filed ${y.applicationId} and is pending PAO conflict review.`
  );
  return { route: "CONFLICT_LATER", score, matches, conflictWith: y.applicationId };
}

module.exports = { routeApplication, CORPUS_STATUSES, recordTx };
