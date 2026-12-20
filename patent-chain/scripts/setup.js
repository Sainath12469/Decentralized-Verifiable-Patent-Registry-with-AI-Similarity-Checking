/* Cross-platform project setup: installs deps, sets up Python venv, compiles contracts, copies .env files. */
const fs = require("fs");
const path = require("path");
const { ROOT, findPython, venvPython, run, npm } = require("./lib");

function copyIfMissing(src, dest) {
  if (!fs.existsSync(src)) return;
  if (fs.existsSync(dest)) {
    console.log(`[setup] Keeping existing ${path.relative(ROOT, dest)}`);
    return;
  }
  fs.copyFileSync(src, dest);
  console.log(`[setup] Created ${path.relative(ROOT, dest)} from example`);
}

function main() {
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 20) {
    throw new Error(`Node.js >= 20 is required (found ${process.versions.node})`);
  }
  console.log(`[setup] Node.js ${process.versions.node}`);

  const py = findPython();
  if (!py) {
    throw new Error("Python >= 3.10 is required. Install Python 3.10+ or set PYTHON=/path/to/python");
  }
  console.log(`[setup] Python ${py.version} (${py.cmd})`);

  // Install root, contracts, backend, frontend dependencies
  console.log("[setup] Installing root orchestration dependencies...");
  run(npm, ["install", "--no-audit", "--no-fund"], { cwd: ROOT });

  for (const dir of ["contracts", "backend", "frontend"]) {
    const full = path.join(ROOT, dir);
    if (fs.existsSync(path.join(full, "package.json"))) {
      console.log(`[setup] Installing ${dir} dependencies...`);
      run(npm, ["install", "--no-audit", "--no-fund"], { cwd: full });
    }
  }

  // Python venv + similarity dependencies
  const simDir = path.join(ROOT, "similarity");
  const vpy = venvPython();
  if (!fs.existsSync(vpy)) {
    console.log("[setup] Creating Python virtual environment in similarity/venv...");
    run(py.cmd, [...py.args, "-m", "venv", "venv"], { cwd: simDir });
  } else {
    console.log("[setup] Python venv already exists in similarity/venv");
  }
  console.log("[setup] Installing similarity Python dependencies...");
  run(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "-r", "requirements.txt"], { cwd: simDir });

  // Compile contracts and export ABI
  console.log("[setup] Compiling smart contract...");
  run(npm, ["run", "compile"], { cwd: path.join(ROOT, "contracts") });
  console.log("[setup] Exporting contract ABI...");
  run(npm, ["run", "export-abi"], { cwd: path.join(ROOT, "contracts") });

  // Copy .env.example files if missing
  copyIfMissing(path.join(ROOT, "backend", ".env.example"), path.join(ROOT, "backend", ".env"));
  copyIfMissing(path.join(ROOT, "frontend", ".env.example"), path.join(ROOT, "frontend", ".env"));

  // Generate sample .txt files
  console.log("[setup] Generating sample patent .txt documents...");
  run(process.execPath, [path.join(ROOT, "demo", "generate-txt.js")], { cwd: ROOT });

  console.log("\n[setup] Setup complete! Run `npm run demo` to start Patent Chain.");
}

try {
  main();
} catch (err) {
  console.error("[setup] FAILED:", err.message);
  process.exit(1);
}
