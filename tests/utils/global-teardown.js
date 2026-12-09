module.exports = async () => {
  const server = globalThis.__MYDRIVE_TEST_POSTGRES__;
  if (server) {
    globalThis.__MYDRIVE_TEST_POSTGRES__ = null;
    await server.stop();
  }
};
