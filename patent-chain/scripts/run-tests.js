/* Cross-platform test runner: contracts | similarity | backend | all */
const path = require("path");
const { ROOT, venvPython, run, npm } = require("./lib");

const target = (process.argv[2] || "all").toLowerCase();

function runContracts() {
  console.log("\n=== Running contract tests ===");
  run(npm, ["test"], { cwd: path.join(ROOT, "contracts") });
}

function runSimilarity() {
  console.log("\n=== Running similarity service tests (pytest) ===");
  const vpy = venvPython();
  run(vpy, ["-m", "pytest", "-q"], { cwd: path.join(ROOT, "similarity") });
}

function runBackend() {
  console.log("\n=== Running backend tests (jest) ===");
  run(npm, ["test"], { cwd: path.join(ROOT, "backend") });
}

try {
  if (target === "contracts") runContracts();
  else if (target === "similarity") runSimilarity();
  else if (target === "backend") runBackend();
  else if (target === "all") {
    runContracts();
    runSimilarity();
    runBackend();
    console.log("\n=== All test suites passed! ===");
  } else {
    console.error(`Unknown test target "${target}". Use: contracts | similarity | backend | all`);
    process.exit(2);
  }
} catch (err) {
  console.error("\n[test] FAILED:", err.message);
  process.exit(1);
}
