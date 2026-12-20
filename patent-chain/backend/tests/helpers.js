/* Shared helpers for Jest + Supertest backend tests. */
const os = require("os");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { ethers } = require("ethers");
const request = require("supertest");
const {
  loadConfig,
  HARDHAT_BACKEND_KEY,
  HARDHAT_PAO_KEY,
  HARDHAT_PAO_ADDRESS,
} = require("../src/config");
const db = require("../src/db");
const { Blockchain } = require("../src/services/blockchain");
const { createApp } = require("../src/app");
const { seedUsers } = require("../src/services/demo");

// Public Hardhat test account #2 (wrong signer for tests)
const WRONG_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const PAO_WALLET = new ethers.Wallet(HARDHAT_PAO_KEY);
const WRONG_WALLET = new ethers.Wallet(WRONG_KEY);

function makeTempDir(prefix = "patent-chain-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSimilarityStub(fn) {
  return {
    async evaluate(application, corpus) {
      if (fn) return fn(application, corpus);
      return { score: 0, matches: [] };
    },
    async health() {
      return true;
    },
  };
}

async function setupTestApp({
  demoMode = true,
  similarityFn = null,
  jwtExpiresIn = "8h",
  deployContract = true,
  dbName = "patentchain_test_" + crypto.randomBytes(4).toString("hex"),
} = {}) {
  const uploadDir = makeTempDir();
  const deploymentPath = path.join(uploadDir, "deployment.json");
  const config = loadConfig({
    demoMode,
    deploymentPath,
    env: {
      NODE_ENV: "test",
      MONGO_URI: process.env.TEST_MONGO_URI,
      RPC_URL: process.env.TEST_RPC_URL,
      JWT_SECRET: "test-jwt-secret-1234567890",
      JWT_EXPIRES_IN: jwtExpiresIn,
      UPLOAD_DIR: uploadDir,
      SIMILARITY_THRESHOLD: "0.40",
      AUTH_RATE_LIMIT_MAX: "10000",
      BACKEND_PRIVATE_KEY: HARDHAT_BACKEND_KEY,
      PAO_ADDRESS: HARDHAT_PAO_ADDRESS,
    },
    values: { uploadDir },
  });

  await db.connect(config, dbName);
  const blockchain = new Blockchain(config);
  if (deployContract) await blockchain.deployFresh();
  await seedUsers(config);

  const similarity = makeSimilarityStub(similarityFn);
  const app = createApp({ config, blockchain, similarity });

  async function login(email, password) {
    const res = await request(app).post("/api/v1/auth/login").send({ email, password });
    if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.token;
  }

  async function cleanup() {
    await db.dropAll();
    await db.disconnect();
    try {
      fs.rmSync(uploadDir, { recursive: true, force: true });
    } catch (e) {
      /* ignore */
    }
  }

  return { app, config, blockchain, similarity, uploadDir, login, cleanup };
}

function sha256Buffer(buf) {
  return "0x" + crypto.createHash("sha256").update(buf).digest("hex");
}

async function signDigest(digest, wallet = PAO_WALLET) {
  return wallet.signMessage(ethers.getBytes(digest));
}

module.exports = {
  HARDHAT_PAO_KEY,
  HARDHAT_PAO_ADDRESS,
  HARDHAT_BACKEND_KEY,
  WRONG_KEY,
  PAO_WALLET,
  WRONG_WALLET,
  setupTestApp,
  sha256Buffer,
  signDigest,
  makeSimilarityStub,
};
