/**
 * Starts one in-memory MongoDB for the whole run. Each test file uses its own
 * database on it (see test-env.js), so files stay isolated from each other.
 */
const { MongoMemoryServer } = require("mongodb-memory-server");

module.exports = async () => {
  const mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
  globalThis.__MYDRIVE_TEST_MONGO__ = mongo;
  // Inherited by the Jest workers, which are started after global setup.
  process.env.MYDRIVE_TEST_MONGO_URI = mongo.getUri();
};
