/**
 * A password change or reset rewraps the user's data key for the new
 * password in the same database write that stores the new password hash.
 * The data key itself and its stored format stay the same, so every file
 * uploaded before still decrypts; a failed or concurrent change cannot
 * leave a password whose hash does not unwrap the stored key.
 */
const bcrypt = require("bcryptjs");
const harness = require("../utils/harness");
const { startSmtpStub } = require("../utils/smtp-stub");
const { userDataKey, deterministicBytes } = require("../utils/crypto-reference");
const { registerCleanup } = require("../utils/cleanup");

const { request, getBinary, uploadFile, cookieHeader } = harness;
const REMOTE_URL = "http://drive.example.test";
let ctx;
let smtp;

beforeAll(async () => {
  smtp = await startSmtpStub();
  registerCleanup(() => smtp.close());
  Object.assign(process.env, {
    EMAIL_VERIFICATION: "true",
    EMAIL_HOST: "127.0.0.1",
    EMAIL_PORT: String(smtp.port),
    EMAIL_DOMAIN: "smtp-user",
    EMAIL_API_KEY: "smtp-password",
    EMAIL_ADDRESS: "no-reply@drive.example.test",
    REMOTE_URL,
  });
  ctx = await harness.startApp();
});

const userRow = (email) => ctx.db.user(email);
const resetMails = (email) => smtp.messages.filter((m) => m.to.includes(email) && m.subject.includes("Password Reset"));
const resetToken = async (email) => {
  const before = resetMails(email).length;
  const res = await request().patch("/user-service/send-password-reset").send({ email });
  expect(res.status).toBe(200);
  await harness.waitFor(() => resetMails(email).length > before);
  const mails = resetMails(email);
  return mails[mails.length - 1].body.match(new RegExp(`${REMOTE_URL}/reset-password/([A-Za-z0-9_\\-\\.]+)`))[1];
};
const createUser = async (email, password) => {
  const res = await request().post("/user-service/create").set("uuid", "pk").send({ email, password });
  expect(res.status).toBe(201);
  return cookieHeader(res);
};
const changePassword = (cookie, oldPassword, newPassword) =>
  request().patch("/user-service/change-password").set("Cookie", cookie).set("uuid", "pk").send({ oldPassword, newPassword });
const resetPassword = (passwordToken, password) =>
  request().patch("/user-service/reset-password").send({ passwordToken, password });

/** Logs in and checks that every uploaded file decrypts to its content. */
const expectFilesDecrypt = async (email, password, uploads) => {
  const login = await harness.login({ email, password, uuid: "pk" });
  expect(login.res.status).toBe(200);
  for (const { id, data } of uploads) {
    const down = await getBinary(`/file-service/download/${id}`, login.cookie);
    expect(down.status).toBe(200);
    expect(down.body.equals(data)).toBe(true);
  }
  return login.cookie;
};

const expectStoredFormat = (row) => {
  expect(row.password).toMatch(/^\$2[aby]\$08\$/);
  expect(row.publicKey).toMatch(/^[0-9a-f]{32}$/);
  expect(row.privateKey).toMatch(/^[0-9a-f]{128}$/);
};

test("change, reset and change again: the data key is unchanged and earlier uploads decrypt", async () => {
  const email = "keys@example.com";
  let cookie = await createUser(email, "first-password");
  const original = await userRow(email);
  const key = userDataKey(original, process.env.KEY);
  const uploads = [];
  const upload = async (name, data) => {
    const res = await uploadFile(cookie, { name, data });
    expect(res.status).toBe(200);
    uploads.push({ id: res.body._id, data });
  };
  await upload("small.txt", Buffer.from("before any change"));
  await upload("big.bin", deterministicBytes(3 * 1024 * 1024 + 17, "pk-big"));

  // Change (with surrounding spaces, which are trimmed as before).
  const changed = await changePassword(cookie, "first-password", "  second-password  ");
  expect(changed.status).toBe(200);
  let row = await userRow(email);
  expectStoredFormat(row);
  expect(await bcrypt.compare("second-password", row.password)).toBe(true);
  expect(row.publicKey).not.toBe(original.publicKey);
  expect(userDataKey(row, process.env.KEY).equals(key)).toBe(true);
  expect(row.tokens.map((t) => t.uuid)).toEqual(["pk"]);
  expect(row.tempTokens).toEqual([]);
  expect(row.passwordLastModified).toEqual(expect.any(Number));
  cookie = cookieHeader(changed);
  await upload("after-change.txt", Buffer.from("after the change"));

  // Reset.
  const token = await resetToken(email);
  const reset = await resetPassword(token, "third-password");
  expect(reset.status).toBe(200);
  row = await userRow(email);
  expectStoredFormat(row);
  expect(row.passwordResetToken).toBeUndefined();
  expect(row.tokens).toEqual([]);
  expect(userDataKey(row, process.env.KEY).equals(key)).toBe(true);
  expect((await resetPassword(token, "fourth-password")).status).toBe(403);
  cookie = await expectFilesDecrypt(email, "third-password", uploads);
  await upload("after-reset.txt", Buffer.from("after the reset"));

  // Change once more.
  expect((await changePassword(cookie, "third-password", "fifth-password")).status).toBe(200);
  expect(userDataKey(await userRow(email), process.env.KEY).equals(key)).toBe(true);
  await expectFilesDecrypt(email, "fifth-password", uploads);
  expect((await harness.login({ email, password: "third-password" })).res.status).toBe(401);
});

test("a new password that is too short after trimming is refused and changes nothing", async () => {
  const email = "short@example.com";
  const cookie = await createUser(email, "first-password");
  const before = await userRow(email);
  const res = await changePassword(cookie, "first-password", "  abc   ");
  expect(res.status).toBeGreaterThanOrEqual(400);
  const after = await userRow(email);
  expect(after.password).toBe(before.password);
  expect(after.privateKey).toBe(before.privateKey);
  expect(after.tokens).toHaveLength(1);
});

test("if the write that stores the rewrapped key fails, the old password and key stay in use", async () => {
  const email = "failing@example.com";
  const cookie = await createUser(email, "first-password");
  const data = Buffer.from("must stay readable");
  const up = await uploadFile(cookie, { name: "f.txt", data });

  // Fail whichever write carries the new wrapped key, in the database
  // itself, so the failure happens wherever the backend writes it.
  await ctx.db.query(`
    CREATE FUNCTION test_fail_key_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.private_key IS DISTINCT FROM OLD.private_key THEN
        RAISE EXCEPTION 'injected write failure';
      END IF;
      RETURN NEW;
    END $$`);
  await ctx.db.query(
    "CREATE TRIGGER test_fail_key_write BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION test_fail_key_write()"
  );
  jest.spyOn(console, "log").mockImplementation(() => {});

  const res = await changePassword(cookie, "first-password", "second-password");
  expect(res.status).toBe(500);
  jest.restoreAllMocks();
  await ctx.db.query("DROP TRIGGER test_fail_key_write ON users");
  await ctx.db.query("DROP FUNCTION test_fail_key_write()");

  await expectFilesDecrypt(email, "first-password", [{ id: up.body._id, data }]);
  expect((await harness.login({ email, password: "second-password" })).res.status).toBe(401);
});

test("concurrent password changes: one wins, and its password unwraps the key", async () => {
  const email = "race@example.com";
  const cookie = await createUser(email, "first-password");
  const key = userDataKey(await userRow(email), process.env.KEY);
  const data = Buffer.from("raced");
  const up = await uploadFile(cookie, { name: "r.txt", data });

  const results = await Promise.all(
    ["pass-a-123", "pass-b-123", "pass-c-123"].map((p) => changePassword(cookie, "first-password", p))
  );
  const winners = results.map((r, i) => (r.status === 200 ? ["pass-a-123", "pass-b-123", "pass-c-123"][i] : null)).filter(Boolean);
  expect(winners).toHaveLength(1);
  for (const r of results) if (r.status !== 200) expect([401, 409]).toContain(r.status);

  expect(userDataKey(await userRow(email), process.env.KEY).equals(key)).toBe(true);
  await expectFilesDecrypt(email, winners[0], [{ id: up.body._id, data }]);
});

test("a reset link used twice at once resets the password once", async () => {
  const email = "reset-race@example.com";
  const cookie = await createUser(email, "first-password");
  const data = Buffer.from("reset race");
  const up = await uploadFile(cookie, { name: "r.txt", data });
  const token = await resetToken(email);

  const results = await Promise.all([resetPassword(token, "pass-a-123"), resetPassword(token, "pass-b-123")]);
  const winners = results.map((r, i) => (r.status === 200 ? ["pass-a-123", "pass-b-123"][i] : null)).filter(Boolean);
  expect(winners).toHaveLength(1);
  for (const r of results) if (r.status !== 200) expect([403, 409]).toContain(r.status);
  await expectFilesDecrypt(email, winners[0], [{ id: up.body._id, data }]);
});
