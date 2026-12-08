module.exports = async () => {
  const mongo = globalThis.__MYDRIVE_TEST_MONGO__;
  if (mongo) {
    await mongo.stop({ doCleanup: true, force: true });
  }
};
