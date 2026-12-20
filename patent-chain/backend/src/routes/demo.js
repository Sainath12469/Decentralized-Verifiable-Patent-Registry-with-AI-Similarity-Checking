/* DEMO-ONLY endpoints. Mounted only when DEMO_MODE=true; otherwise /demo/* returns 404. */
const express = require("express");
const { asyncHandler } = require("../errors");
const { reset, loadSample } = require("../services/demo");

module.exports = function demoRoutes({ config, blockchain }) {
  const router = express.Router();

  router.post(
    "/reset",
    asyncHandler(async (req, res) => {
      const withSample = !!(req.body && req.body.loadSample);
      const out = await reset({ config, blockchain, withSample });
      res.json({
        ok: true,
        contractAddress: out.contractAddress,
        sample: out.sample ? out.sample.applications : null,
        note: "DEMO ONLY: database wiped, fresh contract deployed, users re-seeded",
      });
    })
  );

  router.post(
    "/load-sample",
    asyncHandler(async (req, res) => {
      const out = await loadSample(config);
      res.json({ ok: true, ...out });
    })
  );

  return router;
};
