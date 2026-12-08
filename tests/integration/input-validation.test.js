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
    const row = await ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(file._id) });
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
