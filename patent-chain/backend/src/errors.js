/* Central error type and Express error handling. Every error response has the shape
 * { "error": { "code", "message" } }. */

class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const E = {
  badRequest: (m, d) => new AppError(400, "BAD_REQUEST", m, d),
  noToken: () => new AppError(401, "NO_TOKEN", "Authentication required: send an Authorization: Bearer <token> header"),
  badToken: (m = "Invalid or expired token") => new AppError(401, "BAD_TOKEN", m),
  badLogin: () => new AppError(401, "BAD_LOGIN", "Incorrect email or password"),
  forbidden: (m = "You do not have permission to do this") => new AppError(403, "FORBIDDEN", m),
  notFound: (m = "Not found") => new AppError(404, "NOT_FOUND", m),
  notOnChain: (m = "No on-chain record exists for this application") => new AppError(404, "NOT_ON_CHAIN", m),
  badState: (m) => new AppError(409, "BAD_STATE", m),
  exists: (m) => new AppError(409, "EXISTS", m),
  invalidSignature: (m = "Signature was not made by the registered PAO key") =>
    new AppError(422, "INVALID_SIGNATURE", m),
  hashMismatch: (m = "Decision payload does not match the stored application or document hash") =>
    new AppError(422, "HASH_MISMATCH", m),
  wrongReference: (m = "Decision payload references a different conflicting application") =>
    new AppError(422, "WRONG_REFERENCE", m),
  badDecisionType: (m) => new AppError(422, "BAD_DECISION_TYPE", m),
  nonceInvalid: (m = "Decision payload was not issued by this system, or was already used") =>
    new AppError(422, "NONCE_INVALID", m),
  similarityDown: (m = "The similarity service is not reachable") => new AppError(502, "SIMILARITY_DOWN", m),
  chainRevert: (m) => new AppError(500, "CHAIN_REVERT", m),
  server: (m = "Unexpected server error") => new AppError(500, "SERVER_ERROR", m),
};

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function notFoundHandler(req, res, next) {
  next(E.notFound(`Route not found: ${req.method} ${req.originalUrl.split("?")[0]}`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let out = err;
  if (!(err instanceof AppError)) {
    if (err && err.type === "entity.parse.failed") {
      out = E.badRequest("Request body is not valid JSON");
    } else if (err && err.name === "MulterError") {
      out = E.badRequest(
        err.code === "LIMIT_FILE_SIZE" ? "File is too large (maximum 10 MB)" : `Upload error: ${err.message}`
      );
    } else if (err && err.name === "ValidationError") {
      out = E.badRequest(Object.values(err.errors || {}).map((e) => e.message).join("; ") || "Validation failed");
    } else if (err && err.name === "CastError") {
      out = E.badRequest("Malformed identifier");
    } else if (err && err.code === 11000) {
      out = E.exists("A record with these details already exists");
    } else {
      if (process.env.NODE_ENV !== "test") console.error("[server error]", err);
      out = E.server();
    }
  }
  res.status(out.status).json({ error: { code: out.code, message: out.message } });
}

module.exports = { AppError, E, asyncHandler, errorHandler, notFoundHandler };
