/**
 * Backend test configuration.
 *
 * The tests drive the compiled backend in dist-backend (run `npm test`, whose
 * pretest step compiles it). Every test file gets its own throwaway secrets,
 * its own MongoDB database on one shared in-memory server and its own
 * temporary storage directory (see tests/utils/test-env.js), so no local env
 * file is needed and test files do not depend on each other or on order.
 *
 * @type {import('jest').Config}
 */
const config = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.js"],

  // Run dist-backend exactly as Node runs it in production: no Babel pass over
  // the code under test (the root .babelrc exists for the frontend only).
  transform: {},

  globalSetup: "<rootDir>/tests/utils/global-setup.js",
  globalTeardown: "<rootDir>/tests/utils/global-teardown.js",
  setupFilesAfterEnv: ["<rootDir>/tests/utils/test-env.js"],

  testTimeout: 60000,
  clearMocks: true,
  restoreMocks: true,

  coverageProvider: "v8",
  coverageDirectory: "coverage",
  collectCoverageFrom: ["dist-backend/**/*.js"],
  coverageReporters: ["text-summary", "lcov", "json-summary"],
};

module.exports = config;
