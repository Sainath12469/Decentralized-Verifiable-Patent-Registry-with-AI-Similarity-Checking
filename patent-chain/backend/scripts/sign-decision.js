/* CLI helper that plays the PAO: logs in, fetches the decision payload, signs it, submits it.
 *
 *   node scripts/sign-decision.js <applicationId> <APPROVE|OVERLAP_PROVED|SIMILAR_NOT_SAME> [--key 0x..]
 *
 * DEMO ONLY: without --key it signs with the public Hardhat test account #1 (LOCAL TEST KEY).
 * Passing a wrong key demonstrates the 422 INVALID_SIGNATURE rejection. */
const axios = require("axios");
const { ethers } = require("ethers");

const HARDHAT_PAO_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const API = process.env.API_URL || "http://localhost:5000/api/v1";
const PAO_EMAIL = process.env.PAO_EMAIL || "pao@patentoffice.test";
const PAO_PASSWORD = process.env.PAO_PASSWORD || "PaoPass#123";

function usage() {
  console.error(
    "Usage: node scripts/sign-decision.js <applicationId> <APPROVE|OVERLAP_PROVED|SIMILAR_NOT_SAME> [--key 0x..]"
  );
  process.exit(2);
}

async function main() {
  const args = process.argv.slice(2);
  const keyIdx = args.indexOf("--key");
  let key = HARDHAT_PAO_KEY;
  if (keyIdx !== -1) {
    key = args[keyIdx + 1];
    args.splice(keyIdx, 2);
    if (!key) usage();
  }
  const [applicationId, decisionType] = args;
  if (!applicationId || !["APPROVE", "OVERLAP_PROVED", "SIMILAR_NOT_SAME"].includes(decisionType)) usage();

  const wallet = new ethers.Wallet(key);
  console.log(`Signing as ${wallet.address}${key === HARDHAT_PAO_KEY ? " (public Hardhat test key, local chain only)" : ""}`);

  const login = await axios.post(`${API}/auth/login`, { email: PAO_EMAIL, password: PAO_PASSWORD });
  const headers = { Authorization: `Bearer ${login.data.token}` };

  const { data } = await axios.get(`${API}/pao/applications/${applicationId}/decision-payload`, {
    headers,
    params: { decisionType },
  });
  console.log("Digest to sign:", data.digest);
  const signature = await wallet.signMessage(ethers.getBytes(data.digest));

  const endpoint = decisionType === "APPROVE" ? "approval" : "decision";
  try {
    const res = await axios.post(
      `${API}/pao/applications/${applicationId}/${endpoint}`,
      { payload: data.payload, signature },
      { headers }
    );
    const a = res.data.application;
    console.log(`OK: ${a.applicationId} -> workflow ${a.workflowState}, chain status ${a.chainStatus}`);
    console.log("Transaction:", res.data.transactionHash);
  } catch (e) {
    if (e.response) {
      const err = e.response.data.error || {};
      console.error(`REJECTED (HTTP ${e.response.status}): ${err.code} - ${err.message}`);
      console.error("No transaction was sent; the application status is unchanged.");
      process.exit(1);
    }
    throw e;
  }
}

main().catch((e) => {
  console.error(e.response ? JSON.stringify(e.response.data) : e.message);
  process.exit(1);
});
