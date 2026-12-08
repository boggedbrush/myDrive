/**
 * Per-test-file cleanup registry. test-env.js runs the registered functions
 * (last registered first) after all tests of the file have finished.
 */
const cleanups = [];

const registerCleanup = (fn) => {
  cleanups.push(fn);
};

const runCleanups = async () => {
  const errors = [];
  while (cleanups.length) {
    const fn = cleanups.pop();
    try {
      await fn();
    } catch (e) {
      errors.push(e);
    }
  }
  if (errors.length) throw errors[0];
};

module.exports = { registerCleanup, runCleanups };
