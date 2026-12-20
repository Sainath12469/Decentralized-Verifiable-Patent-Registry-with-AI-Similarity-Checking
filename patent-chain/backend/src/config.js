/* Configuration. Values come from backend/.env (see .env.example) and the process environment.
 *
 * DEMO_MODE is a DEMO-ONLY switch: it enables filingDateOverride, /demo/* endpoints and the
 * public Hardhat test keys below. NEVER enable it in real use.
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

// Public Hardhat test accounts #0 and #1 - LOCAL TEST KEYS ONLY, no value on any real network.
const HARDHAT_BACKEND_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const HARDHAT_PAO_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const HARDHAT_BACKEND_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const HARDHAT_PAO_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const bool = (v, d = false) => (v === undefined || v === "" ? d : String(v).toLowerCase() === "true");

function readDeployment(deploymentPath) {
  try {
    return JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
  } catch (e) {
    return null;
  }
}

/**
 * Builds the config object. `overrides` (used by tests) win over the environment.
 */
function loadConfig(overrides = {}) {
  const env = { ...process.env, ...(overrides.env || {}) };
  const root = path.resolve(__dirname, "..", "..");
  const deploymentPath = overrides.deploymentPath || path.join(root, "contracts", "deployment.json");
  const deployment = readDeployment(deploymentPath);
  const demoMode = overrides.demoMode !== undefined ? overrides.demoMode : bool(env.DEMO_MODE, false);

  const cfg = {
    port: Number(env.PORT || 5000),
    mongoUri: env.MONGO_URI || "",
    jwtSecret: env.JWT_SECRET || "",
    jwtExpiresIn: env.JWT_EXPIRES_IN || "8h",
    rpcUrl: env.RPC_URL || "http://127.0.0.1:8545",
    chainId: Number(env.CHAIN_ID || 31337),
    similarityUrl: env.SIMILARITY_URL || "http://localhost:8000",
    similarityThreshold: Number(env.SIMILARITY_THRESHOLD || 0.4),
    uploadDir: path.resolve(path.join(__dirname, ".."), env.UPLOAD_DIR || "./uploads"),
    maxUploadBytes: 10 * 1024 * 1024,
    demoMode,
    frontendOrigin: env.FRONTEND_ORIGIN || "http://localhost:5173",
    authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX || 300),
    deploymentPath,
    artifactPath: path.join(root, "contracts", "artifacts", "contracts", "PatentRegistry.sol", "PatentRegistry.json"),
    demoDir: path.join(root, "demo"),
    contractAddress: env.CONTRACT_ADDRESS || (deployment && deployment.address) || "",
    backendPrivateKey: env.BACKEND_PRIVATE_KEY || "",
    paoAddress: env.PAO_ADDRESS || (deployment && deployment.pao) || "",
    localTestKeysInUse: false,
    ...overrides.values,
  };

  if (!cfg.jwtSecret) {
    if (demoMode || env.NODE_ENV === "test") {
      cfg.jwtSecret = "demo-only-jwt-secret-change-me";
    } else {
      throw new Error("JWT_SECRET is required (set it in backend/.env)");
    }
  }
  if (!cfg.backendPrivateKey) {
    if (demoMode) {
      cfg.backendPrivateKey = HARDHAT_BACKEND_KEY; // local test key only
      cfg.localTestKeysInUse = true;
    } else {
      throw new Error("BACKEND_PRIVATE_KEY is required when DEMO_MODE is not enabled");
    }
  }
  if (!cfg.paoAddress) {
    if (demoMode) {
      cfg.paoAddress = HARDHAT_PAO_ADDRESS; // local test key only
      cfg.localTestKeysInUse = true;
    } else {
      throw new Error("PAO_ADDRESS (or contracts/deployment.json) is required when DEMO_MODE is not enabled");
    }
  }
  return cfg;
}

module.exports = {
  loadConfig,
  HARDHAT_BACKEND_KEY,
  HARDHAT_PAO_KEY,
  HARDHAT_BACKEND_ADDRESS,
  HARDHAT_PAO_ADDRESS,
};
