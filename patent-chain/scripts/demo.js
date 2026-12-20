/* Starts the full Patent Chain demo stack cross-platform:
 *   1. Hardhat local node (127.0.0.1:8545)
 *   2. Deploy PatentRegistry
 *   3. Python similarity service (127.0.0.1:8000)
 *   4. Express backend with DEMO_MODE=true & in-memory Mongo (127.0.0.1:5000)
 *   5. Vite React frontend (localhost:5173)
 *
 * Press Ctrl+C to stop all services cleanly. */
const path = require("path");
const { spawn } = require("child_process");
const axios = require("axios");
const { ROOT, isWin, venvPython, run, npm } = require("./lib");

const children = [];
let shuttingDown = false;

function killTree(child) {
  if (!child || !child.pid || child.killed) return;
  try {
    if (isWin) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  } catch (e) {
    /* already exited */
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[demo] Stopping all services...");
  for (const c of children) killTree(c);
  setTimeout(() => process.exit(code), 800);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function start(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, {
    cwd: opts.cwd || ROOT,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWin && /\.(cmd|bat)$|^npm$/i.test(cmd),
  });
  const prefix = `[${name}] `;
  child.stdout.on("data", (d) => {
    for (const line of String(d).split(/\r?\n/)) {
      if (line) console.log(prefix + line);
    }
  });
  child.stderr.on("data", (d) => {
    for (const line of String(d).split(/\r?\n/)) {
      if (line) console.error(prefix + line);
    }
  });
  child.on("exit", (code) => {
    if (!shuttingDown && code !== 0 && code !== null) {
      console.error(`${prefix}exited unexpectedly with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

async function waitForRpc(url, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await axios.post(url, { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }, { timeout: 2000 });
      if (r.data && r.data.result) return;
    } catch (e) {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for blockchain node at ${url}`);
}

async function waitForHttp(url, timeoutMs = 90000, predicate = () => true) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await axios.get(url, { timeout: 3000 });
      if (r.status >= 200 && r.status < 400 && predicate(r.data)) return r.data;
    } catch (e) {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const contractsDir = path.join(ROOT, "contracts");
  const hardhatBin = path.join(contractsDir, "node_modules", "hardhat", "internal", "cli", "bootstrap.js");

  console.log("[demo] Starting Hardhat local blockchain (127.0.0.1:8545)...");
  start("chain", process.execPath, [hardhatBin, "node", "--hostname", "127.0.0.1", "--port", "8545"], {
    cwd: contractsDir,
    env: { HARDHAT_DISABLE_TELEMETRY_PROMPT: "true" },
  });
  await waitForRpc("http://127.0.0.1:8545");

  console.log("[demo] Deploying PatentRegistry...");
  run(process.execPath, [hardhatBin, "run", "scripts/deploy.js", "--network", "localhost"], {
    cwd: contractsDir,
    env: { HARDHAT_DISABLE_TELEMETRY_PROMPT: "true" },
  });

  console.log("[demo] Starting similarity service (127.0.0.1:8000)...");
  start("similarity", venvPython(), ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000"], {
    cwd: path.join(ROOT, "similarity"),
  });
  await waitForHttp("http://127.0.0.1:8000/health", 60000, (d) => d && d.status === "ok");

  console.log("[demo] Starting backend API with DEMO_MODE=true & in-memory MongoDB (localhost:5000)...");
  start("backend", process.execPath, ["src/server.js"], {
    cwd: path.join(ROOT, "backend"),
    env: {
      DEMO_MODE: "true",
      MONGO_URI: "",
      PORT: "5000",
      RPC_URL: "http://127.0.0.1:8545",
      SIMILARITY_URL: "http://127.0.0.1:8000",
    },
  });
  await waitForHttp(
    "http://127.0.0.1:5000/api/v1/health",
    240000,
    (d) => d && d.backend === "ok" && d.mongo === "ok" && d.chain === "ok" && d.similarity === "ok"
  );
  const { data: cfg } = await axios.get("http://127.0.0.1:5000/api/v1/config");

  console.log("[demo] Starting frontend dev server (localhost:5173)...");
  start("frontend", npm, ["run", "dev"], { cwd: path.join(ROOT, "frontend") });
  await waitForHttp("http://127.0.0.1:5173", 60000);

  console.log("\n==============================================================");
  console.log("  PATENT CHAIN DEMO IS RUNNING  (DEMO_MODE=true - local only)");
  console.log("==============================================================");
  console.log("  Frontend   : http://localhost:5173");
  console.log("  Backend API: http://localhost:5000/api/v1");
  console.log("  Similarity : http://localhost:8000/health");
  console.log("  Blockchain : http://127.0.0.1:8545 (chainId 31337)");
  console.log(`  Contract   : ${cfg.contractAddress}`);
  console.log(`  PAO Wallet : ${cfg.paoAddress}`);
  console.log("--------------------------------------------------------------");
  console.log("  Seeded Demo Logins:");
  console.log("    INDIVIDUAL   alice@example.com      / Demo#12345");
  console.log("    INDIVIDUAL   bob@example.com        / Demo#12345");
  console.log("    ORGANISATION acme@example.com       / Demo#12345");
  console.log("    PAO          pao@patentoffice.test  / PaoPass#123");
  console.log("--------------------------------------------------------------");
  console.log("  Press Ctrl+C to stop all services.");
  console.log("==============================================================\n");
}

main().catch((err) => {
  console.error("[demo] FAILED:", err.message);
  shutdown(1);
});
