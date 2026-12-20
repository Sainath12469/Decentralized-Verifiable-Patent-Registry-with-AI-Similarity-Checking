/* Cross-platform helpers shared by the root orchestration scripts. */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const isWin = process.platform === "win32";

function tryPython(cmd, args) {
  try {
    const r = spawnSync(cmd, [...args, "--version"], { encoding: "utf8" });
    if (r.status !== 0) return null;
    const m = /Python (\d+)\.(\d+)\.(\d+)/.exec(`${r.stdout}${r.stderr}`);
    if (!m) return null;
    const [maj, min] = [Number(m[1]), Number(m[2])];
    if (maj < 3 || (maj === 3 && min < 10)) return null;
    return { cmd, args, version: `${m[1]}.${m[2]}.${m[3]}` };
  } catch (e) {
    return null;
  }
}

/** Finds a working Python >= 3.10. Honours the PYTHON env var. Skips the Windows Store stub. */
function findPython() {
  const candidates = [];
  if (process.env.PYTHON) candidates.push([process.env.PYTHON, []]);
  candidates.push(["python3", []], ["python", []]);
  if (isWin) {
    candidates.push(["py", ["-3"]]);
    const local = process.env.LOCALAPPDATA;
    if (local) {
      const base = path.join(local, "Programs", "Python");
      if (fs.existsSync(base)) {
        for (const d of fs.readdirSync(base).sort().reverse()) {
          candidates.push([path.join(base, d, "python.exe"), []]);
        }
      }
    }
  }
  for (const [cmd, args] of candidates) {
    const found = tryPython(cmd, args);
    if (found) return found;
  }
  return null;
}

/** Path to the python executable inside the similarity virtualenv. */
function venvPython() {
  const venv = path.join(ROOT, "similarity", "venv");
  return isWin ? path.join(venv, "Scripts", "python.exe") : path.join(venv, "bin", "python");
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: isWin && /\.(cmd|bat)$|^(npm|npx)$/i.test(cmd),
    cwd: opts.cwd || ROOT,
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (r.status !== 0) {
    throw new Error(`Command failed (${r.status}): ${cmd} ${args.join(" ")}`);
  }
}

const npm = isWin ? "npm.cmd" : "npm";

module.exports = { ROOT, isWin, findPython, venvPython, run, npm };
