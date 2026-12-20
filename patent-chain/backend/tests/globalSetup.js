/* Jest global setup: starts a real Hardhat node (port 8546) and an in-memory MongoDB shared by all test files. */
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const PORT = 8546;

function rpc(method, params = []) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const req = http.request(
      { host: "127.0.0.1", port: PORT, method: "POST", headers: { "Content-Type": "application/json" } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function waitForNode(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await rpc("eth_chainId");
      if (r.result) return;
    } catch (e) {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Hardhat node did not start in time");
}

module.exports = async () => {
  const contractsDir = path.resolve(__dirname, "..", "..", "contracts");
  const bin = path.join(contractsDir, "node_modules", "hardhat", "internal", "cli", "bootstrap.js");
  const child = spawn(process.execPath, [bin, "node", "--hostname", "127.0.0.1", "--port", String(PORT)], {
    cwd: contractsDir,
    stdio: "ignore",
    env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: "true" },
  });
  globalThis.__HARDHAT_NODE__ = child;
  await waitForNode();

  const { MongoMemoryServer } = require("mongodb-memory-server");
  const mongo = await MongoMemoryServer.create();
  globalThis.__MONGO__ = mongo;
  process.env.TEST_MONGO_URI = mongo.getUri();
  process.env.TEST_RPC_URL = `http://127.0.0.1:${PORT}`;
  process.env.NODE_ENV = "test";
};
