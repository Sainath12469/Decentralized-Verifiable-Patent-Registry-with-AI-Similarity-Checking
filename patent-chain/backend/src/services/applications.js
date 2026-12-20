const { ethers } = require("ethers");
const Application = require("../models/Application");
const { E } = require("../errors");
const { chainIdOf } = require("./signature");

/** Loads an application by its PAT-YYYY-NNNN id or throws 404. */
async function getApplication(applicationId) {
  const app = await Application.findOne({ applicationId: String(applicationId) });
  if (!app) throw E.notFound(`Application ${applicationId} was not found`);
  return app;
}

/** Applicants may only access their own applications; the PAO may access all. */
function assertCanView(user, app) {
  if (user.role === "PAO") return;
  if (String(app.applicantId) !== String(user._id)) {
    throw E.forbidden("You can only access your own applications");
  }
}

/** On-chain owner address for a user: their registered wallet, or a deterministic identity address. */
function ownerAddressFor(user) {
  if (user.walletAddress && ethers.isAddress(user.walletAddress)) return ethers.getAddress(user.walletAddress);
  const h = ethers.keccak256(ethers.toUtf8Bytes(`patent-chain:user:${user._id}`));
  return ethers.getAddress("0x" + h.slice(26));
}

/** Creates an Application with the next sequence number and a PAT-YYYY-NNNN id. */
async function createApplicationRecord(fields) {
  const year = new Date(fields.filingTimestamp).getUTCFullYear();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const last = await Application.findOne().sort({ seq: -1 }).select("seq");
    const seq = (last ? last.seq : 0) + 1;
    const applicationId = `PAT-${year}-${String(seq).padStart(4, "0")}`;
    try {
      return await Application.create({
        ...fields,
        seq,
        applicationId,
        chainId: chainIdOf(applicationId),
        workflowState: "SUBMITTED",
        chainStatus: "SUBMITTED",
      });
    } catch (e) {
      if (e && e.code === 11000 && attempt < 7) continue; // lost a race for the sequence number
      throw e;
    }
  }
  return null;
}

module.exports = { ownerAddressFor, createApplicationRecord, getApplication, assertCanView };
