const Notification = require("../models/Notification");

/** Creates an in-app notification for a user. */
async function notify(userId, applicationId, message) {
  if (!userId) return null;
  return Notification.create({ userId, applicationId: applicationId || "", message });
}

module.exports = { notify };
