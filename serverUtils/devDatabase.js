const fs = require("fs");
const path = require("path");
const { MongoMemoryServer } = require("mongodb-memory-server");

const databasePath = path.join(__dirname, "..", ".local-data", "mongo");
fs.mkdirSync(databasePath, { recursive: true });

let database;

const stopDatabase = async () => {
  if (database) {
    await database.stop({ doCleanup: false });
  }
};

const startDatabase = async () => {
  database = await MongoMemoryServer.create({
    instance: {
      dbName: "mydrive",
      dbPath: databasePath,
      ip: "127.0.0.1",
      port: 27017,
      portGeneration: false,
      storageEngine: "wiredTiger",
    },
  });

  console.log("Development MongoDB running on port 27017");
};

process.once("SIGINT", async () => {
  await stopDatabase();
  process.exit(0);
});

process.once("SIGTERM", async () => {
  await stopDatabase();
  process.exit(0);
});

startDatabase().catch((error) => {
  console.error("Unable to start development MongoDB", error);
  process.exit(1);
});
