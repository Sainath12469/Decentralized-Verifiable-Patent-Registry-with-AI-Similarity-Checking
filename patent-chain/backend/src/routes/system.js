const express = require("express");
const mongoose = require("mongoose");
const { asyncHandler } = require("../errors");

module.exports = function systemRoutes({ config, blockchain, similarity }) {
  const router = express.Router();

  router.get(
    "/health",
    asyncHandler(async (req, res) => {
      const [chain, sim] = await Promise.all([blockchain.health(), similarity.health()]);
      res.json({
        backend: "ok",
        mongo: mongoose.connection.readyState === 1 ? "ok" : "down",
        chain: chain ? "ok" : "down",
        similarity: sim ? "ok" : "down",
      });
    })
  );

  router.get("/config", (req, res) => {
    res.json({
      threshold: config.similarityThreshold,
      contractAddress: blockchain.address,
      paoAddress: config.paoAddress,
      chainId: config.chainId,
      demoMode: config.demoMode,
    });
  });

  return router;
};
