/* Deploys PatentRegistry. Account #0 = backend writer, account #1 = PAO signer.
 * Hardhat accounts are the public test accounts: LOCAL CHAIN ONLY, never use on a real network. */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const signers = await hre.ethers.getSigners();
  const backend = signers[0];
  const pao = signers[1];
  const Factory = await hre.ethers.getContractFactory("PatentRegistry", backend);
  const registry = await Factory.deploy(backend.address, pao.address);
  await registry.waitForDeployment();
  const address = await registry.getAddress();
  const net = await hre.ethers.provider.getNetwork();

  const out = {
    address,
    backend: backend.address,
    pao: pao.address,
    chainId: Number(net.chainId),
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(__dirname, "..", "deployment.json"), JSON.stringify(out, null, 2));
  console.log("PatentRegistry deployed:", JSON.stringify(out));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
