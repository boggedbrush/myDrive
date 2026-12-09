/**
 * A session refresh running at the same time as logout-all, a password
 * change or a password reset of the same user.
 *
 * All of them take their locks in one order (the user's refresh lock, the
 * user's row, then refresh_tokens rows; see lockUserSessions), so they run
 * one after the other. In another order, a refresh that has already marked
 * its refresh entry used and is about to insert the new one (which locks
 * the user's row for the foreign key) and a logout-all that has locked the
 * user's row and is about to delete the refresh entries wait for each
 * other: PostgreSQL detects the deadlock and one of the two requests fails
 * with a 500.
 *
 * The test makes that interleaving happen: a row lock held by the test
 * stops the refresh after it marked its entry (at the clean-up of old
 * entries), the other request is started and given time to take what it
 * takes first, then the test lets the refresh continue.
 */
const { Client } = require("pg");
const harness = require("../utils/harness");

const { request, parseSetCookies } = harness;
let ctx;

beforeAll(async () => {
  ctx = await harness.startApp();
});

const cookieFor = (res, name) => `${name}=${encodeURIComponent(parseSetCookies(res)[name].value)}`;

/** App connections waiting for a lock, with their statement. */
const waiting = () =>
  ctx.db.query(
    `SELECT pid, query FROM pg_stat_activity
      WHERE datname = current_database() AND application_name = 'mydrive'
        AND wait_event_type = 'Lock'`
  );

const scenarios = [
  [
    "logout-all",
    (u) => request().post("/user-service/logout-all").set("Cookie", u.cookie),
    200,
  ],
  [
    "a password change",
    (u) =>
      request()
        .patch("/user-service/change-password")
        .set("Cookie", u.cookie)
        .set("uuid", "s")
        .send({ oldPassword: u.password, newPassword: "a-new-password-1" }),
    200,
  ],
];

test.each(scenarios)("a refresh and %s at the same time both complete", async (_name, other, otherStatus) => {
  const u = await harness.createUser({ uuid: "s" });
  const [entry] = await ctx.db.query("SELECT sid FROM refresh_tokens WHERE user_id = $1", [u.id]);

  // An entry of the session rotated long ago: the refresh deletes it after
  // marking the presented entry used. The test holds a lock on it.
  await ctx.db.query(
    `INSERT INTO refresh_tokens (user_id, token, uuid, time, sid, rotated_at)
     VALUES ($1, 'old entry', 'elsewhere', $2, $3, 0)`,
    [u.id, Date.now(), entry.sid]
  );
  const holder = new Client({ connectionString: process.env.DATABASE_URL });
  holder.on("error", () => {});
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM refresh_tokens WHERE token = 'old entry' FOR UPDATE");

    // (.then() sends a supertest request.)
    const refreshing = request()
      .post("/user-service/get-token")
      .set("Cookie", cookieFor(u.res, "refresh-token"))
      .set("uuid", "s")
      .then((res) => res);
    await harness.waitFor(async () => (await waiting()).length === 1, 10000, 10);

    const competing = other(u).then((res) => res);
    await harness.waitFor(async () => (await waiting()).length === 2, 10000, 10);

    await holder.query("ROLLBACK");
    const [refreshed, competed] = await Promise.all([refreshing, competing]);

    expect(refreshed.status).toBe(201);
    expect(competed.status).toBe(otherStatus);
  } finally {
    await holder.end();
  }
  // Whatever came second left a consistent state: the competing request
  // ended every session it saw, the refresh's entry included.
  const sessions = await ctx.db.query(
    "SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1 AND sid = $2",
    [u.id, entry.sid]
  );
  expect(sessions[0].n).toBe(0);
});
