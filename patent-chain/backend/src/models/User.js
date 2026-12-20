const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, required: true, enum: ["INDIVIDUAL", "ORGANISATION", "PAO"] },
    organisationName: { type: String, default: "" },
    walletAddress: { type: String, default: "" },
  },
  { timestamps: true }
);

userSchema.methods.toSafe = function toSafe() {
  return {
    id: String(this._id),
    name: this.name,
    email: this.email,
    role: this.role,
    organisationName: this.organisationName,
    walletAddress: this.walletAddress,
  };
};

module.exports = mongoose.models.User || mongoose.model("User", userSchema);
