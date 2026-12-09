/**
 * Request fields that reach a MongoDB query must be plain strings: an
 * object such as {"$ne": null} would be read as a query operator. Every
 * route validates its fields, and a request whose JSON body or query string
 * carries a key starting with "$" is refused as a whole (400).
 */
const harness = require("../utils/harness");

const { request, uploadFile, createFolder } = harness;
let ctx;
let user;
let file;
let folder;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
  folder = await createFolder(user.cookie, "F");
  file = (await uploadFile(user.cookie, { name: "f.txt", data: Buffer.from("f") })).body;
});

const patch = (url, body) => request().patch(url).set("Cookie", user.cookie).send(body);
const del = (url, body) => request().delete(url).set("Cookie", user.cookie).send(body);
const get = (url) => request().get(url).set("Cookie", user.cookie);

describe("keys starting with $ are refused anywhere in the body or query", () => {
  test.each([
    ["PATCH /file-service/rename", () => patch("/file-service/rename", { id: { $ne: null }, title: "x" })],
    ["PATCH /file-service/move", () => patch("/file-service/move", { id: file._id, parentID: { $gt: "" } })],
    ["PATCH /folder-service/move", () => patch("/folder-service/move", { id: folder._id, parentID: "/", extra: [{ $where: "1" }] })],
    ["POST /user-service/login", () => request().post("/user-service/login").send({ email: { $gt: "" }, password: "password1234" })],
    ["GET /file-service/list", () => get("/file-service/list?parent[$ne]=x")],
    ["GET /folder-service/list", () => get("/folder-service/list?search[$regex]=.")],
    ["GET /folder-service/download-zip", () => get(`/folder-service/download-zip?fileIDs[0][$ne]=x`)],
    ["GET /folder-service/move-folder-list", () => get("/folder-service/move-folder-list?folderIDs[0][$gt]=")],
  ])("%s", async (_name, send) => {
    const res = await send();
    expect(res.status).toBe(400);
  });

  test("values containing $ are fine", async () => {
    const created = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "$money", parent: "/" });
    expect(created.status).toBe(201);
    const up = await uploadFile(user.cookie, { name: "$price.txt", data: Buffer.from("1") });
    expect(up.status).toBe(200);
    const search = await get("/file-service/list?search=%24price");
    expect(search.body.map((f) => f.filename)).toEqual(["$price.txt"]);
  });
});

describe("items of the *-multi endpoints", () => {
  const routes = [
    ["PATCH", "/file-service/trash-multi"],
    ["PATCH", "/file-service/restore-multi"],
    ["PATCH", "/file-service/move-multi"],
    ["DELETE", "/file-service/remove-multi"],
  ];

  test.each(routes)("%s %s refuses ids that are not strings and unknown types", async (method, url) => {
    const send = (items) => (method === "PATCH" ? patch(url, { items, parentID: "/" }) : del(url, { items }));
    for (const items of [
      [{ type: "file", id: { id: "aaaaaaaaaaaa" } }],
      [{ type: "folder", id: ["x"] }],
      [{ type: "file", id: 5 }],
      [{ type: "secret", id: file._id }],
      [{ id: file._id }],
    ]) {
      const res = await send(items);
      expect({ items, status: res.status }).toEqual({ items, status: 400 });
    }
    // Nothing was changed.
    const row = await ctx.db.file(file._id);
    expect(row.metadata.trashed).toBeFalsy();
  });

  test("only type and id are needed", async () => {
    const res = await patch("/file-service/trash-multi", { items: [{ type: "file", id: file._id }] });
    expect(res.status).toBe(200);
    const back = await patch("/file-service/restore-multi", { items: [{ type: "file", id: file._id }] });
    expect(back.status).toBe(200);
  });
});

test("download-zip and move-folder-list take only string ids", async () => {
  expect((await get("/folder-service/download-zip?fileIDs[0][a]=x")).status).toBe(400);
  expect((await get("/folder-service/move-folder-list?folderIDs[0][a]=x")).status).toBe(400);
  const list = await get(`/folder-service/move-folder-list?folderIDs[]=${folder._id}`);
  expect(list.status).toBe(200);
});

describe("NUL characters, which PostgreSQL text cannot hold, are refused with 400", () => {
  const nulError = (location, path) => ({
    errors: [{ type: "field", msg: "Must not contain NUL characters", path, location }],
  });

  test.each([
    ["GET /file-service/list search", () => get("/file-service/list?search=a%00b&limit=5"), "query", "search"],
    ["GET /file-service/list startAtName", () => get("/file-service/list?sortBy=alp_asc&startAtName=a%00b"), "query", "startAtName"],
    ["GET /file-service/suggested-list", () => get("/file-service/suggested-list?search=a%00b"), "query", "search"],
    ["GET /folder-service/list", () => get("/folder-service/list?search=a%00b"), "query", "search"],
    ["POST /folder-service/create", () => request().post("/folder-service/create").set("Cookie", user.cookie).send({ name: "a\u0000b", parent: "/" }), "body", "name"],
    ["PATCH /folder-service/rename", () => patch("/folder-service/rename", { id: folder._id, title: "a\u0000b" }), "body", "title"],
    ["PATCH /file-service/rename", () => patch("/file-service/rename", { id: file._id, title: "a\u0000b" }), "body", "title"],
    ["POST /user-service/login", () => request().post("/user-service/login").send({ email: "a\u0000@example.com", password: "password1234" }), "body", "email"],
  ])("%s", async (_name, send, location, path) => {
    const res = await send();
    expect(res.status).toBe(400);
    expect(res.body).toEqual(nulError(location, path));
  });

  test("in a route parameter", async () => {
    const res = await request().get(`/file-service/public/info/${file._id}/a%00b`);
    expect(res.status).toBe(400);
  });

  test("in the name of an uploaded file, and nothing is kept", async () => {
    const before = harness.storedFileNames();
    const files = await ctx.db.countFiles({ owner: user.id });
    // Percent-encoded (RFC 5987), as a client may send any character.
    const boundary = "nul-boundary";
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="parent"',
      "",
      "/",
      `--${boundary}`,
      "Content-Disposition: form-data; name=\"file\"; filename*=UTF-8''x%00y.txt",
      "Content-Type: text/plain",
      "",
      "hi",
      `--${boundary}--`,
      "",
    ].join("\r\n");
    const encoded = await request()
      .post("/file-service/upload")
      .set("Cookie", user.cookie)
      .set("Content-Type", `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(encoded.status).toBe(400);
    expect(encoded.text).toBe("File name must not contain NUL characters");
    // Raw in the part header, which is not valid multipart at all.
    const raw = await uploadFile(user.cookie, { name: "x\u0000y.txt", data: Buffer.from("hi") });
    expect(raw.status).toBe(400);
    expect(raw.text).toMatch(/^Malformed upload/);
    expect(harness.storedFileNames()).toEqual(before);
    expect(await ctx.db.countFiles({ owner: user.id })).toBe(files);
  });

  test("in a path of a folder upload, and nothing is kept", async () => {
    const before = harness.storedFileNames();
    const folders = await ctx.db.countFolders({ owner: user.id });
    const res = await harness.uploadFolder(user.cookie, [{ path: "Up\u0000load/f.txt", data: Buffer.from("f") }]);
    expect(res.status).toBe(400);
    expect(harness.storedFileNames()).toEqual(before);
    expect(await ctx.db.countFolders({ owner: user.id })).toBe(folders);
  });

  test("names that merely look odd still work", async () => {
    const res = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "tab\there \\0 and %00", parent: "/" });
    expect(res.status).toBe(201);
  });
});

describe("the page size of file listings", () => {
  let lister;

  beforeAll(async () => {
    lister = await harness.createUser();
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      await uploadFile(lister.cookie, { name, data: Buffer.from(name) });
    }
  });

  const listed = async (url) => {
    const res = await request().get(url).set("Cookie", lister.cookie);
    expect(res.status).toBe(200);
    return res.body.length;
  };

  test("a negative, zero, huge or unreadable limit is answered, not a 500", async () => {
    expect(await listed("/file-service/list?limit=-1")).toBe(1);
    expect(await listed("/file-service/list?limit=0")).toBe(3);
    expect(await listed("/file-service/list?limit=99999999999999999999999")).toBe(3);
    expect(await listed("/file-service/list?limit=abc")).toBe(3);
    expect(await listed("/file-service/quick-list?limit=-3")).toBe(1);
    expect(await listed("/file-service/quick-list?limit=99999999999999999999999")).toBe(3);
    expect(await listed("/file-service/quick-list?limit=1000000")).toBe(3);
  });

  test("valid limits work as before", async () => {
    expect(await listed("/file-service/list?limit=2")).toBe(2);
    expect(await listed("/file-service/list")).toBe(3);
    expect(await listed("/file-service/quick-list?limit=1")).toBe(1);
    expect(await listed("/file-service/quick-list")).toBe(3);
  });
});
