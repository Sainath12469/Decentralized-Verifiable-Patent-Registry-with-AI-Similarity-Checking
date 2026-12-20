/* Decision payloads, digests and the three-check verification of PAO signatures.
 *
 * Digest (identical to PatentRegistry.computeDigest):
 *   keccak256(abi.encode(id, docHash, uint8(type), ref, nonce, issuedAt))
 * The PAO signs the 32 raw digest bytes with EIP-191 personal_sign. */
const crypto = require("crypto");
const { ethers } = require("ethers");
const { E } = require("../errors");

const DECISION_TYPES = {
  NONE: 0,
  APPROVE: 1,
  PRIORITY: 2,
  FLAG: 3,
  OVERLAP_PROVED: 4,
  SIMILAR_NOT_SAME: 5,
};
const coder = ethers.AbiCoder.defaultAbiCoder();

/** On-chain storage key for an application id. */
const chainIdOf = (applicationId) => ethers.id(applicationId);

const unixOf = (iso) => Math.floor(new Date(iso).getTime() / 1000);

/** Decision types the PAO may sign in each workflow state. */
function allowedTypesFor(workflowState) {
  if (workflowState === "AWAITING_PAO_APPROVAL") return ["APPROVE"];
  if (workflowState === "AWAITING_PAO_DECISION") return ["OVERLAP_PROVED", "SIMILAR_NOT_SAME"];
  return [];
}

function digestOf(payload) {
  const type = DECISION_TYPES[payload.decisionType];
  if (!type) throw E.badRequest("payload.decisionType is not a valid decision type");
  if (typeof payload.applicationId !== "string" || !payload.applicationId) {
    throw E.badRequest("payload.applicationId is required");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(payload.documentHash || "")) {
    throw E.badRequest("payload.documentHash must be a 32-byte hex string");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(payload.nonce || "")) {
    throw E.badRequest("payload.nonce must be a 32-byte hex string");
  }
  const issued = unixOf(payload.issuedAt);
  if (!Number.isFinite(issued) || issued <= 0) throw E.badRequest("payload.issuedAt must be an ISO date");
  const ref = payload.referenceApplicationId ? chainIdOf(payload.referenceApplicationId) : ethers.ZeroHash;
  return ethers.keccak256(
    coder.encode(
      ["bytes32", "bytes32", "uint8", "bytes32", "bytes32", "uint64"],
      [chainIdOf(payload.applicationId), payload.documentHash, type, ref, payload.nonce, issued]
    )
  );
}

/** Creates the payload the PAO must sign (stored by the caller as the application's pendingPayload). */
function newPayload(app, decisionType) {
  const payload = {
    applicationId: app.applicationId,
    documentHash: app.documentHash,
    decisionType,
    referenceApplicationId: decisionType === "APPROVE" ? "" : app.conflictsWith,
    nonce: "0x" + crypto.randomBytes(32).toString("hex"),
    issuedAt: new Date().toISOString(),
  };
  return { payload, digest: digestOf(payload) };
}

/** Recovers the signer of `digest` (EIP-191 over the 32 raw bytes). Returns null for malformed signatures. */
function recoverSigner(digest, signature) {
  try {
    return ethers.verifyMessage(ethers.getBytes(digest), signature);
  } catch (e) {
    return null;
  }
}

const sameHex = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();

/**
 * Three checks; ANY failure throws an AppError (HTTP 422) and the caller must NOT send a transaction.
 *  1. recovered signer == registered PAO address                  (INVALID_SIGNATURE)
 *  2. applicationId + documentHash match the stored application, and for non-APPROVE the
 *     referenceApplicationId == conflictsWith                      (HASH_MISMATCH / WRONG_REFERENCE)
 *  3. decisionType allowed for the current state and the payload equals the issued pendingPayload
 *                                                                  (BAD_DECISION_TYPE / NONCE_INVALID)
 * Returns { digest, decisionType, chain: { nonce, issuedAt, sig } } on success.
 */
function verifyDecision({ app, payload, signature, paoAddress }) {
  if (!payload || typeof payload !== "object") throw E.badRequest("payload is required");
  if (typeof signature !== "string" || !signature) throw E.badRequest("signature is required");

  const digest = digestOf(payload);

  // 1. signature
  const signer = recoverSigner(digest, signature);
  if (!signer || !sameHex(signer, paoAddress)) throw E.invalidSignature();

  // 2. binding to the stored application
  if (payload.applicationId !== app.applicationId || !sameHex(payload.documentHash, app.documentHash)) {
    throw E.hashMismatch();
  }

  // 3. type allowed for state, reference binding, and payload was issued by this system
  const allowed = allowedTypesFor(app.workflowState);
  if (!allowed.includes(payload.decisionType)) {
    throw E.badDecisionType(
      `Decision type ${payload.decisionType} is not allowed while the application is ${app.workflowState}` +
        (allowed.length ? ` (allowed: ${allowed.join(", ")})` : "")
    );
  }
  if (payload.decisionType === "APPROVE") {
    if (payload.referenceApplicationId) throw E.wrongReference("An APPROVE decision must not reference another application");
  } else if (!app.conflictsWith || payload.referenceApplicationId !== app.conflictsWith) {
    throw E.wrongReference();
  }
  const issued = app.pendingPayload;
  if (
    !issued ||
    !sameHex(issued.nonce, payload.nonce) ||
    issued.issuedAt !== payload.issuedAt ||
    issued.decisionType !== payload.decisionType ||
    issued.applicationId !== payload.applicationId ||
    !sameHex(issued.documentHash, payload.documentHash) ||
    (issued.referenceApplicationId || "") !== (payload.referenceApplicationId || "")
  ) {
    throw E.nonceInvalid();
  }

  return {
    digest,
    decisionType: payload.decisionType,
    chain: { nonce: payload.nonce, issuedAt: unixOf(payload.issuedAt), sig: signature },
  };
}

module.exports = {
  DECISION_TYPES,
  chainIdOf,
  unixOf,
  allowedTypesFor,
  digestOf,
  newPayload,
  recoverSigner,
  verifyDecision,
};
