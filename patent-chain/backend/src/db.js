/* Database connection. If MONGO_URI is empty an in-memory MongoDB is started (demo/test default). */
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

let memoryServer = null;

async function connect(config, dbName = "patentchain") {
  let uri = config.mongoUri;
  let inMemory = false;
  if (!uri) {
    const { MongoMemoryServer } = require("mongodb-memory-server");
    const opts = {};
    const cacheDir = path.join(__dirname, "..", "node_modules", ".cache", "mongodb-memory-server");
    if (fs.existsSync(cacheDir)) {
      const bin = fs.readdirSync(cacheDir).find((f) => /^mongod/i.test(f));
      if (bin) opts.binary = { systemBinary: path.join(cacheDir, bin) };
    }
    memoryServer = await MongoMemoryServer.create(opts);
    uri = memoryServer.getUri();
    inMemory = true;
  }
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 15000 });
  return { uri, inMemory };
}

async function disconnect() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

async function dropAll() {
  const collections = await mongoose.connection.db.collections();
  for (const c of collections) await c.deleteMany({});
}

module.exports = { connect, disconnect, dropAll };
