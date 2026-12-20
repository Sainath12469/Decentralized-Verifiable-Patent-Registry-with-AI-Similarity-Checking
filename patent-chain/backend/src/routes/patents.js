const express = require("express");
const { E, asyncHandler } = require("../errors");
const { memoryUpload } = require("../middleware/upload");
const { sha256Bytes } = require("../services/hash");

const run = (mw, req, res) =>
  new Promise((resolve, reject) => mw(req, res, (err) => (err ? reject(err) : resolve())));

/** Public endpoints. They read directly from the chain: the blockchain is the source of truth. */
module.exports = function patentRoutes({ config, blockchain }) {
  const router = express.Router();
  const upload = memoryUpload(config);

  // NOTE: declared before "/:id" so "verify-document" is not captured as an id.
  router.post(
    "/verify-document",
    asyncHandler(async (req, res) => {
      await run(upload, req, res);
      const applicationId = String((req.body && req.body.applicationId) || "").trim();
      if (!applicationId) throw E.badRequest("applicationId is required");
      if (!req.file) throw E.badRequest("A file is required (multipart field: file)");
      const patent = await blockchain.getPatent(applicationId);
      if (!patent) throw E.notOnChain();
      const computedHash = sha256Bytes(req.file.buffer);
      res.json({
        applicationId,
        match: computedHash.toLowerCase() === patent.docHash.toLowerCase(),
        computedHash,
        onChainHash: patent.docHash,
      });
    })
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      const patent = await blockchain.getPatent(req.params.id);
      if (!patent) throw E.notOnChain();
      res.json({ patent: { ...patent, valid: await blockchain.verify(req.params.id) } });
    })
  );

  router.get(
    "/:id/history",
    asyncHandler(async (req, res) => {
      const history = await blockchain.getHistory(req.params.id);
      if (history.length === 0) throw E.notOnChain();
      res.json({ applicationId: req.params.id, history });
    })
  );

  router.get(
    "/:id/verify",
    asyncHandler(async (req, res) => {
      const patent = await blockchain.getPatent(req.params.id);
      const valid = patent ? await blockchain.verify(req.params.id) : false;
      res.json({ applicationId: req.params.id, valid, status: patent ? patent.status : "NONE" });
    })
  );

  return router;
};
