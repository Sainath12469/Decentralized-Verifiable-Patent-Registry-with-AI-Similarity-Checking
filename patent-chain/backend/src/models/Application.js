const mongoose = require("mongoose");

const CHAIN_STATUSES = [
  "SUBMITTED", // off-chain only
  "PENDING_CONFLICT_REVIEW",
  "APPROVED_PAO_SIGNED",
  "APPROVED_FILING_PRIORITY",
  "APPROVED_SIMILAR",
  "INVALID",
];
const WORKFLOW_STATES = [
  "SUBMITTED",
  "RETURNED_FOR_CORRECTION",
  "AWAITING_PAO_APPROVAL",
  "AWAITING_PAO_DECISION",
  "COMPLETED",
];

const applicationSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, unique: true },
    applicationId: { type: String, required: true, unique: true }, // PAT-YYYY-NNNN
    chainId: { type: String, required: true, index: true }, // keccak256(utf8(applicationId))
    applicantId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    applicationType: { type: String, enum: ["INDIVIDUAL", "JOINT"], required: true },
    coApplicants: { type: [String], default: [] },
    title: { type: String, required: true, trim: true },
    abstract: { type: String, required: true },
    description: { type: String, required: true },
    claims: { type: String, required: true },
    documentPath: { type: String, required: true },
    documentName: { type: String, default: "document.txt" },
    documentHash: { type: String, required: true }, // "0x" + sha256 of file bytes
    filingTimestamp: { type: Date, required: true, immutable: true },
    ownerAddress: { type: String, required: true },
    workflowState: { type: String, enum: WORKFLOW_STATES, default: "SUBMITTED", index: true },
    remarks: { type: String, default: "" },
    chainStatus: { type: String, enum: CHAIN_STATUSES, default: "SUBMITTED", index: true },
    conflictsWith: { type: String, default: "" }, // applicationId
    supersededBy: { type: String, default: "" }, // applicationId
    txHashes: {
      type: [
        {
          _id: false,
          label: String,
          hash: String,
          at: Date,
          gasUsed: Number,
          latencyMs: Number,
        },
      ],
      default: [],
    },
    similarityScore: { type: Number, default: null },
    similarityReport: { type: mongoose.Schema.Types.Mixed, default: null },
    pendingPayload: { type: mongoose.Schema.Types.Mixed, default: null },
    sampleKey: { type: String, default: "" }, // demo-only: key of the sample patent this was loaded from
  },
  { timestamps: true }
);

applicationSchema.set("toJSON", {
  transform(doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    delete ret.documentPath; // never leak server paths
    delete ret.pendingPayload; // internal: nonce for the PAO signature
    delete ret.seq;
    return ret;
  },
});

module.exports = mongoose.models.Application || mongoose.model("Application", applicationSchema);
module.exports.CHAIN_STATUSES = CHAIN_STATUSES;
module.exports.WORKFLOW_STATES = WORKFLOW_STATES;
