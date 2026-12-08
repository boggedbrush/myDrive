/**
 * TRUST_PROXY warnings (backend/server/proxy-warnings.ts): behind a
 * reverse proxy with TRUST_PROXY unset, every client shares the proxy's
 * address and so one rate-limit budget; TRUST_PROXY=true lets clients pick
 * their own address. The default (unset) stays as it is; the server says
 * so in its log instead.
 */
const harness = require("../utils/harness");

const { request } = harness;

beforeAll(async () => {
  await harness.startApp();
});

const proxyWarnings = (spy) =>
  spy.mock.calls.filter((args) => String(args[0]).includes("X-Forwarded-For header, but TRUST_PROXY"));

test("with TRUST_PROXY unset, the first request with X-Forwarded-For logs one warning, and only once", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await request().get("/user-service/user");
  expect(proxyWarnings(warn)).toHaveLength(0);
  for (let i = 0; i < 3; i++) {
    await request().get("/user-service/user").set("X-Forwarded-For", `203.0.113.${i}`);
  }
  expect(proxyWarnings(warn)).toHaveLength(1);
  expect(proxyWarnings(warn)[0][0]).toContain("TRUST_PROXY=1");
});

test("no warning when a proxy is trusted", () => {
  const { createUntrustedProxyWarning } = harness.distRequire("server/proxy-warnings");
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  for (const trusted of [1, true, "loopback"]) {
    const middleware = createUntrustedProxyWarning(trusted);
    middleware({ headers: { "x-forwarded-for": "203.0.113.9" } }, {}, () => {});
  }
  expect(proxyWarnings(warn)).toHaveLength(0);
});

test("TRUST_PROXY=true gets a startup warning; a hop count or unset does not", () => {
  const { trustProxyStartupWarning } = harness.distRequire("server/proxy-warnings");
  expect(trustProxyStartupWarning("true")).toContain("clients can choose the address");
  for (const value of [undefined, "", "false", "1", "2", "loopback"]) {
    expect(trustProxyStartupWarning(value)).toBeNull();
  }
});
