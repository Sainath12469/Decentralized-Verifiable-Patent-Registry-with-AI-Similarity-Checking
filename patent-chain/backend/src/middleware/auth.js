const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { E, asyncHandler } = require("../errors");

function signToken(user, config) {
  return jwt.sign({ sub: String(user._id), role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

/** Verifies the bearer token and attaches req.user (a Mongoose User document). */
function authenticate(config) {
  return asyncHandler(async (req, res, next) => {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (!header || scheme !== "Bearer" || !token) throw E.noToken();
    let decoded;
    try {
      decoded = jwt.verify(token, config.jwtSecret);
    } catch (e) {
      throw E.badToken(e.name === "TokenExpiredError" ? "Token has expired, please log in again" : "Invalid token");
    }
    const user = await User.findById(decoded.sub);
    if (!user) throw E.badToken("Account no longer exists, please log in again");
    req.user = user;
    next();
  });
}

/** Restricts a route to the listed roles. Use "APPLICANT" as shorthand for INDIVIDUAL + ORGANISATION. */
function requireRole(...roles) {
  const expanded = roles.flatMap((r) => (r === "APPLICANT" ? ["INDIVIDUAL", "ORGANISATION"] : [r]));
  return (req, res, next) => {
    if (!req.user || !expanded.includes(req.user.role)) {
      return next(E.forbidden("Your account role is not allowed to use this endpoint"));
    }
    next();
  };
}

module.exports = { authenticate, requireRole, signToken };
