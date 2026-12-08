/**
 * Email verification and password reset, with EMAIL_VERIFICATION enabled
 * and the backend's real mail transport (nodemailer over SMTP) sending to
 * a local SMTP stub.
 */
const harness = require("../utils/harness");
const { startSmtpStub } = require("../utils/smtp-stub");
const { userDataKey } = require("../utils/crypto-reference");
const { registerCleanup } = require("../utils/cleanup");

const { request, getBinary, uploadFile, parseSetCookies, cookieHeader } = harness;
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

const mailTo = (email) => smtp.messages.filter((m) => m.to.includes(email));
const tokenFromMail = (message, route) => {
  const match = message.body.match(new RegExp(`${REMOTE_URL}/${route}/([A-Za-z0-9_\\-\\.]+)`));
  if (!match) throw new Error(`no ${route} link in: ${message.body}`);
  return match[1];
};
const userRow = (email) => ctx.collections.users.findOne({ email });

describe("email verification", () => {
  test("account creation sends a verification mail through the configured SMTP server", async () => {
    const res = await request()
      .post("/user-service/create")
      .send({ email: "verify-me@example.com", password: "secret-pass" });
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(true);
    expect(res.body.user.emailVerified).toBe(false);
    const [mail] = mailTo("verify-me@example.com");
    expect(mail.from).toBe("no-reply@drive.example.test");
    expect(mail.user).toBe("smtp-user");
    expect(mail.subject).toBe("myDrive Email Verification");
    expect(mail.body).toContain(`Please navigate to the following link to verify your email address: ${REMOTE_URL}/verify-email/`);
    expect((await userRow("verify-me@example.com")).emailToken).toMatch(/^[0-9a-f]+$/);
  });

  test("the mailed token verifies the email and logs the user in", async () => {
    await request().post("/user-service/create").send({ email: "v2@example.com", password: "secret-pass" });
    const token = tokenFromMail(mailTo("v2@example.com")[0], "verify-email");
    const res = await request().patch("/user-service/verify-email").set("uuid", "verify-browser").send({ emailToken: token });
    expect(res.status).toBe(200);
    expect(Object.keys(parseSetCookies(res)).sort()).toEqual(["access-token", "refresh-token"]);
    const row = await userRow("v2@example.com");
    expect(row.emailVerified).toBe(true);
    expect(row.tokens.map((t) => t.uuid)).toContain("verify-browser");
    const me = await request().get("/user-service/user-detailed").set("Cookie", cookieHeader(res));
    expect(me.body.emailVerified).toBe(true);

    // Single use: the token is cleared and does not verify (or log in) again.
    expect(row.emailToken).toBeUndefined();
    const again = await request().patch("/user-service/verify-email").send({ emailToken: token });
    expect(again.status).toBe(403);
    expect(again.headers["set-cookie"]).toBeUndefined();
    // Once verified, resending is refused.
    const resend = await request().patch("/user-service/resend-verify-email").set("Cookie", cookieHeader(res));
    expect(resend.status).toBe(403);
    expect(resend.text).toBe("Email Already Authorized");
  });

  test("resend replaces the token: the old one stops working", async () => {
    const created = await request().post("/user-service/create").send({ email: "v3@example.com", password: "secret-pass" });
    const first = tokenFromMail(mailTo("v3@example.com")[0], "verify-email");
    const resend = await request().patch("/user-service/resend-verify-email").set("Cookie", cookieHeader(created));
    expect(resend.status).toBe(200);
    const mails = mailTo("v3@example.com");
    expect(mails).toHaveLength(2);
    const second = tokenFromMail(mails[1], "verify-email");
    expect((await request().patch("/user-service/verify-email").send({ emailToken: first })).status).toBe(403);
    expect((await request().patch("/user-service/verify-email").send({ emailToken: second })).status).toBe(200);
  });

  test("a garbage or foreign token is a 403", async () => {
    const res = await request().patch("/user-service/verify-email").send({ emailToken: "garbage" });
    expect(res.status).toBe(403);
    expect(res.text).toBe("Invalid or expired link");
    const jwt = require("jsonwebtoken");
    const unknownUser = jwt.sign({ _id: "5f7e5d8d1f962d5a0f5e8a9e", iv: Buffer.alloc(16) }, ctx.env.passwordAccess);
    const res2 = await request().patch("/user-service/verify-email").send({ emailToken: unknownUser });
    expect(res2.status).toBe(403);
  });

  // EMAIL_VERIFICATION sends the verification mail and turns on password
  // reset by mail; the app shows the verification state but does not lock
  // out unverified accounts, and neither does the server.
  test("an unverified user has full access (verification is informational)", async () => {
    const created = await request().post("/user-service/create").send({ email: "unverified@example.com", password: "secret-pass" });
    const cookie = cookieHeader(created);
    const up = await uploadFile(cookie, { name: "u.txt", data: Buffer.from("unverified upload") });
    expect(up.status).toBe(200);
    const down = await getBinary(`/file-service/download/${up.body._id}`, cookie);
    expect(down.body.toString()).toBe("unverified upload");
  });
});

describe("password reset", () => {
  const resetMails = (email) => mailTo(email).filter((m) => m.subject === "myDrive Password Reset");
  const resetFor = async (email) => {
    const before = resetMails(email).length;
    const res = await request().patch("/user-service/send-password-reset").send({ email });
    expect(res.status).toBe(200);
    // The mail goes out after the answer (see the timing test below).
    await harness.waitFor(() => resetMails(email).length > before);
    const mails = resetMails(email);
    return tokenFromMail(mails[mails.length - 1], "reset-password");
  };

  test("reset mail, new password, sessions revoked, files still decrypt, token single-use", async () => {
    const created = await request()
      .post("/user-service/create")
      .set("uuid", "old-browser")
      .send({ email: "reset@example.com", password: "old-password" });
    const cookie = cookieHeader(created);
    const data = Buffer.from("must survive a password reset");
    const up = await uploadFile(cookie, { name: "keep.txt", data });
    const before = await userRow("reset@example.com");

    const token = await resetFor("reset@example.com");
    expect((await userRow("reset@example.com")).passwordResetToken).toMatch(/^[0-9a-f]+$/);

    const res = await request().patch("/user-service/reset-password").send({ passwordToken: token, password: "new-password" });
    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toBeUndefined();

    const after = await userRow("reset@example.com");
    expect(after.tokens).toEqual([]);
    expect(after.tempTokens).toEqual([]);
    expect(after.passwordResetToken).toBeUndefined();
    expect(userDataKey(after, process.env.KEY).equals(userDataKey(before, process.env.KEY))).toBe(true);

    const refreshCookie = `refresh-token=${parseSetCookies(created)["refresh-token"].value}`;
    expect((await request().post("/user-service/get-token").set("Cookie", refreshCookie)).status).toBe(401);
    // The old access token is refused at once.
    expect((await request().get("/user-service/user").set("Cookie", cookie)).status).toBe(401);

    expect((await harness.login({ email: "reset@example.com", password: "old-password" })).res.status).toBe(401);
    const login = await harness.login({ email: "reset@example.com", password: "new-password" });
    expect(login.res.status).toBe(200);
    const down = await getBinary(`/file-service/download/${up.body._id}`, login.cookie);
    expect(down.body.equals(data)).toBe(true);

    const reuse = await request().patch("/user-service/reset-password").send({ passwordToken: token, password: "third-password" });
    expect(reuse.status).toBe(403);
  });

  test("a newer reset mail invalidates the older token", async () => {
    await request().post("/user-service/create").send({ email: "reset2@example.com", password: "old-password" });
    const first = await resetFor("reset2@example.com");
    const second = await resetFor("reset2@example.com");
    expect((await request().patch("/user-service/reset-password").send({ passwordToken: first, password: "x-password" })).status).toBe(403);
    expect((await request().patch("/user-service/reset-password").send({ passwordToken: second, password: "y-password" })).status).toBe(200);
  });

  test("an unknown email gets the same answer as a known one, and no mail", async () => {
    await request().post("/user-service/create").send({ email: "known@example.com", password: "old-password" });
    const known = await request().patch("/user-service/send-password-reset").send({ email: "known@example.com" });
    const unknown = await request().patch("/user-service/send-password-reset").send({ email: "nobody@example.com" });
    expect(unknown.status).toBe(known.status);
    expect(unknown.text).toBe(known.text);
    expect(unknown.status).toBe(200);
    expect(mailTo("nobody@example.com")).toEqual([]);
  });

  test("the answer does not wait for the mail (known and unknown addresses take the same time)", async () => {
    await request().post("/user-service/create").send({ email: "slow-mail@example.com", password: "old-password" });
    smtp.delayMs = 3000;
    try {
      const started = Date.now();
      const res = await request().patch("/user-service/send-password-reset").send({ email: "slow-mail@example.com" });
      expect(res.status).toBe(200);
      expect(Date.now() - started).toBeLessThan(1500);
      expect(resetMails("slow-mail@example.com")).toEqual([]);
      // The mail still arrives, with a working token.
      await harness.waitFor(() => resetMails("slow-mail@example.com").length === 1, 10000);
    } finally {
      smtp.delayMs = 0;
    }
    const token = tokenFromMail(resetMails("slow-mail@example.com")[0], "reset-password");
    const reset = await request().patch("/user-service/reset-password").send({ passwordToken: token, password: "new-password" });
    expect(reset.status).toBe(200);
  });

  test("an operator instead of an address is refused and mails nobody", async () => {
    await request().post("/user-service/create").send({ email: "victim@example.com", password: "old-password" });
    const before = smtp.messages.length;
    const tokenBefore = (await userRow("victim@example.com")).passwordResetToken;
    for (const email of [{ $ne: null }, { $regex: "^vic" }, ["victim@example.com"], "not-an-address"]) {
      const res = await request().patch("/user-service/send-password-reset").send({ email });
      expect({ email, status: res.status }).toEqual({ email, status: 400 });
    }
    await new Promise((r) => setTimeout(r, 300));
    expect(smtp.messages.length).toBe(before);
    expect((await userRow("victim@example.com")).passwordResetToken).toBe(tokenBefore);
  });

  test("reset-password and verify-email refuse tokens and passwords that are not strings", async () => {
    for (const body of [
      {},
      { passwordToken: { $ne: null }, password: "abcdefgh" },
      { passwordToken: ["x"], password: "abcdefgh" },
      { passwordToken: "x", password: { length: 8 } },
      { passwordToken: "x", password: "short" },
    ]) {
      const res = await request().patch("/user-service/reset-password").send(body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    for (const emailToken of [undefined, ["x"], { $gt: "" }]) {
      const res = await request().patch("/user-service/verify-email").send({ emailToken });
      expect({ emailToken, status: res.status }).toEqual({ emailToken, status: 400 });
    }
  });

  test("an expired reset token (after 1 hour) is refused", async () => {
    await request().post("/user-service/create").send({ email: "reset3@example.com", password: "old-password" });
    const token = await resetFor("reset3@example.com");
    harness.useFakeDate(Date.now() + 61 * 60 * 1000);
    try {
      const res = await request().patch("/user-service/reset-password").send({ passwordToken: token, password: "z-password" });
      expect(res.status).toBe(403);
      expect(res.text).toBe("Invalid or expired link");
    } finally {
      jest.useRealTimers();
    }
    expect((await harness.login({ email: "reset3@example.com", password: "old-password" })).res.status).toBe(200);
  });
});
