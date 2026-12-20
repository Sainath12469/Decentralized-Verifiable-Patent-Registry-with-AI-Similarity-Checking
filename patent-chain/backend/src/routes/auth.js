const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { E, asyncHandler } = require("../errors");
const { v, validate } = require("../middleware/validate");
const { authenticate, signToken } = require("../middleware/auth");

module.exports = function authRoutes({ config }) {
  const router = express.Router();

  router.post(
    "/register",
    asyncHandler(async (req, res) => {
      const body = validate(req.body, {
        name: v.string({ min: 2, max: 100 }),
        email: v.email(),
        password: v.password(),
        role: v.oneOf(["INDIVIDUAL", "ORGANISATION"]),
        organisationName: v.string({ min: 2, max: 150, optional: true }),
        walletAddress: v.ethAddress({ optional: true }),
      });
      if (body.role === "ORGANISATION" && !body.organisationName) {
        throw E.badRequest("organisationName is required for an ORGANISATION account");
      }
      if (await User.findOne({ email: body.email })) {
        throw E.exists("An account with this email already exists");
      }
      const user = await User.create({
        name: body.name,
        email: body.email,
        role: body.role,
        organisationName: body.role === "ORGANISATION" ? body.organisationName : "",
        walletAddress: body.walletAddress || "",
        passwordHash: await bcrypt.hash(body.password, 10),
      });
      res.status(201).json({ token: signToken(user, config), user: user.toSafe() });
    })
  );

  router.post(
    "/login",
    asyncHandler(async (req, res) => {
      const body = validate(req.body, { email: v.email(), password: v.string({ max: 128, trim: false }) });
      const user = await User.findOne({ email: body.email });
      if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) throw E.badLogin();
      res.json({ token: signToken(user, config), user: user.toSafe() });
    })
  );

  router.get("/me", authenticate(config), (req, res) => {
    res.json({ user: req.user.toSafe() });
  });

  return router;
};
