/* Seeds the demo users into the configured MongoDB (MONGO_URI must be set; an in-memory database
 * would vanish when this process exits). `npm run demo` seeds automatically on backend start. */
const { loadConfig } = require("../src/config");
const db = require("../src/db");
const { seedUsers, SEED_USERS } = require("../src/services/demo");

(async () => {
  const config = loadConfig();
  if (!config.mongoUri) {
    console.error("MONGO_URI is empty: seeding an in-memory database from a separate process is pointless.");
    console.error("Set MONGO_URI in backend/.env, or run `npm run demo` which seeds on backend start.");
    process.exit(1);
  }
  await db.connect(config);
  const users = await seedUsers(config);
  console.log(`Seeded/verified ${users.length} users:`);
  for (const u of SEED_USERS) console.log(`  ${u.role.padEnd(12)} ${u.email}  /  ${u.password}`);
  await db.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
