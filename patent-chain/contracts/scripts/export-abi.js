/* Exports the ABI + bytecode of the compiled PatentRegistry to contracts/abi/PatentRegistry.json */
const fs = require("fs");
const path = require("path");

const artifactPath = path.join(
  __dirname,
  "..",
  "artifacts",
  "contracts",
  "PatentRegistry.sol",
  "PatentRegistry.json"
);
if (!fs.existsSync(artifactPath)) {
  console.error("Artifact not found. Run `npm run compile` in contracts first.");
  process.exit(1);
}
const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
const outDir = path.join(__dirname, "..", "abi");
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "PatentRegistry.json");
fs.writeFileSync(
  out,
  JSON.stringify({ contractName: artifact.contractName, abi: artifact.abi, bytecode: artifact.bytecode }, null, 2)
);
console.log("ABI exported to", out);
