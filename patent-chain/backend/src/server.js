const { loadConfig } = require("./config");
const db = require("./db");
const { Blockchain } = require("./services/blockchain");
const { createSimilarityClient } = require("./services/similarity");
const { createApp } = require("./app");
const { seedUsers } = require("./services/demo");

async function main() {
  const config = loadConfig();
  const { inMemory } = await db.connect(config);
  console.log(`MongoDB: ${inMemory ? "in-memory (data is lost on exit)" : "connected"}`);

  const blockchain = new Blockchain(config);
  if (!blockchain.address) {
    if (!config.demoMode) throw new Error("CONTRACT_ADDRESS is not set and contracts/deployment.json was not found");
    console.log("No deployed contract found: deploying a fresh PatentRegistry (DEMO_MODE).");
    await blockchain.deployFresh();
  }
  const similarity = createSimilarityClient(config);

  if (config.demoMode || inMemory) {
    const users = await seedUsers(config);
    console.log(`Seeded ${users.length} users (alice, bob, acme, pao).`);
  }

  const app = createApp({ config, blockchain, similarity });
  app.listen(config.port, () => {
    console.log(`Patent Chain backend listening on http://localhost:${config.port}/api/v1`);
    console.log(`  contract : ${blockchain.address}`);
    console.log(`  PAO      : ${config.paoAddress}`);
    console.log(`  chain    : ${config.rpcUrl} (id ${config.chainId})`);
    console.log(`  similarity service: ${config.similarityUrl}, threshold ${config.similarityThreshold}`);
    if (config.demoMode) {
      console.warn("  *** DEMO_MODE is ON: filing-date override, /demo/* endpoints and public Hardhat test keys are enabled.");
      console.warn("  *** NEVER enable DEMO_MODE in real use.");
    }
  });
}

main().catch((e) => {
  console.error("Failed to start backend:", e.message);
  process.exit(1);
});
