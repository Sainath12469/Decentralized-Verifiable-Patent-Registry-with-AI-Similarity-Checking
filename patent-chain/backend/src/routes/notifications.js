const express = require("express");
const Notification = require("../models/Notification");
const { E, asyncHandler } = require("../errors");
const { authenticate } = require("../middleware/auth");

module.exports = function notificationRoutes({ config }) {
  const router = express.Router();
  router.use(authenticate(config));

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const items = await Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(200);
      res.json({ items: items.map((n) => n.toJSON()), unread: items.filter((n) => !n.read).length });
    })
  );

  router.patch(
    "/:id/read",
    asyncHandler(async (req, res) => {
      if (!/^[0-9a-fA-F]{24}$/.test(req.params.id)) throw E.badRequest("Malformed notification id");
      const n = await Notification.findOne({ _id: req.params.id, userId: req.user._id });
      if (!n) throw E.notFound("Notification not found");
      n.read = true;
      await n.save();
      res.json({ notification: n.toJSON() });
    })
  );

  return router;
};
