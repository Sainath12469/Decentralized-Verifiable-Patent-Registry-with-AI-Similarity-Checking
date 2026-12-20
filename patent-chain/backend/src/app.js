const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const { errorHandler, notFoundHandler } = require("./errors");

/**
 * Builds the Express app. Dependencies are injected so tests can substitute the similarity
 * client or blockchain wrapper.
 */
function createApp({ config, blockchain, similarity }) {
  const app = express();
  const ctx = { config, blockchain, similarity };

  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  const allowedOrigins = [config.frontendOrigin, "http://127.0.0.1:5173", "http://localhost:5173"];
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      exposedHeaders: ["Content-Disposition"],
    })
  );
  app.use(express.json({ limit: "1mb" }));

  const api = express.Router();
  api.use(
    "/auth",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: config.authRateLimitMax,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: "RATE_LIMITED", message: "Too many authentication attempts, try again later" } },
    }),
    require("./routes/auth")(ctx)
  );
  api.use("/applications", require("./routes/applications")(ctx));
  api.use("/pao", require("./routes/pao")(ctx));
  api.use("/conflicts", require("./routes/conflicts")(ctx));
  api.use("/patents", require("./routes/patents")(ctx));
  api.use("/notifications", require("./routes/notifications")(ctx));
  api.use("/", require("./routes/system")(ctx));
  if (config.demoMode) api.use("/demo", require("./routes/demo")(ctx)); // DEMO ONLY
  api.use(notFoundHandler);

  app.use("/api/v1", api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
