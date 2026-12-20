const mongoose = require("mongoose");

/** Audit log of PAO decisions that were rejected before any transaction was sent. */
const failedDecisionSchema = new mongoose.Schema(
  {
    applicationId: { type: String, default: "", index: true },
    code: { type: String, required: true },
    message: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: null },
    signature: { type: String, default: "" },
  },
  { timestamps: true }
);

failedDecisionSchema.set("toJSON", {
  transform(doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.models.FailedDecision || mongoose.model("FailedDecision", failedDecisionSchema);
