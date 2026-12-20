/* CI-style full end-to-end runner:
 *   starts Hardhat node -> deploys contract -> starts similarity -> starts backend (DEMO_MODE=true)
 *   -> runs e2e/run-e2e.js -> tears down every process cleanly -> exits with E2E exit code. */
const path = require("path");
const { spawn } = require("child_process");
const axios = require("axios");
const { ROOT, isWin, venvPython, run } = require("./lib");

const children = [];

function killTree(child) {
  return new Promise((resolve) => {
    if (!child || !child.pid) return resolve();
    if (isWin) {
      const k = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      k.on("exit", () => resolve());
      k.on("error", () => resolve());
    } else {
      try {
        child.kill("SIGTERM");
      } catch (e) {
        /* ignore */
      }
      setTimeout(resolve, 400);
    }
  });
}

function start(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, {
    cwd: opts.cwd || ROOT,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const quiet = opts.quiet !== false;
  child.stdout.on("data", (d) => {
    if (!quiet) process.stdout.write(`[${name}] ${d}`);
  });
  child.stderr.on("data", (d) => {
    process.stderr.write(`[${name}] ${d}`);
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
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for RPC at ${url}`);
}

async function waitForHealth(url, timeoutMs = 90000, predicate = () => true) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await axios.get(url, { timeout: 3000 });
      if (r.status === 200 && predicate(r.data)) return;
    } catch (e) {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const contractsDir = path.join(ROOT, "contracts");
  const hardhatBin = path.join(contractsDir, "node_modules", "hardhat", "internal", "cli", "bootstrap.js");
  let exitCode = 1;
  try {
    console.log("[e2e:full] Starting Hardhat node (127.0.0.1:8545)...");
    start("chain", process.execPath, [hardhatBin, "node", "--hostname", "127.0.0.1", "--port", "8545"], {
      cwd: contractsDir,
      env: { HARDHAT_DISABLE_TELEMETRY_PROMPT: "true" },
    });
    await waitForRpc("http://127.0.0.1:8545");

    console.log("[e2e:full] Deploying PatentRegistry...");
    run(process.execPath, [hardhatBin, "run", "scripts/deploy.js", "--network", "localhost"], {
      cwd: contractsDir,
      env: { HARDHAT_DISABLE_TELEMETRY_PROMPT: "true" },
    });

    console.log("[e2e:full] Starting similarity service (127.0.0.1:8000)...");
    start("similarity", venvPython(), ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000"], {
      cwd: path.join(ROOT, "similarity"),
    });
    await waitForHealth("http://127.0.0.1:8000/health", 60000, (d) => d && d.status === "ok");

    console.log("[e2e:full] Starting backend API (127.0.0.1:5000, DEMO_MODE=true)...");
    start("backend", process.execPath, ["src/server.js"], {
      cwd: path.join(ROOT, "backend"),
      quiet: false,
      env: {
        DEMO_MODE: "true",
        MONGO_URI: "",
        PORT: "5000",
        RPC_URL: "http://127.0.0.1:8545",
        SIMILARITY_URL: "http://127.0.0.1:8000",
      },
    });
    await waitForHealth(
      "http://127.0.0.1:5000/api/v1/health",
      240000,
      (d) => d && d.backend === "ok" && d.mongo === "ok" && d.chain === "ok" && d.similarity === "ok"
    );

    console.log("[e2e:full] Running e2e/run-e2e.js...\n");
    const e2eExit = await new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(ROOT, "e2e", "run-e2e.js")], {
        cwd: ROOT,
        stdio: "inherit",
        env: { ...process.env, API_URL: "http://127.0.0.1:5000/api/v1", RPC_URL: "http://127.0.0.1:8545" },
      });
      p.on("exit", (code) => resolve(code ?? 1));
    });
    exitCode = e2eExit;
  } catch (err) {
    console.error("[e2e:full] FAILED:", err.message);
    exitCode = 1;
  } finally {
    console.log("\n[e2e:full] Stopping spawned services...");
    await Promise.all(children.reverse().map(killTree));
    // Give Windows a brief moment to release TCP ports between consecutive runs.
    await new Promise((r) => setTimeout(r, 800));
  }
  process.exit(exitCode);
}

main();
