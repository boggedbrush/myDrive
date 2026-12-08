/**
 * A file larger than one multipart part (the S3 client uploads streams in
 * 5 MB parts) round-trips through S3: the stored object is the encrypted blob
 * and ranged reads inside and across part boundaries return the right bytes.
 */
const harness = require("../utils/harness");
const { startS3, configureSdkEndpoint } = require("../utils/s3-local");
const { registerCleanup } = require("../utils/cleanup");
const { userDataKey, decryptBlob, encryptedSize, deterministicBytes } = require("../utils/crypto-reference");

const { request, getBinary, uploadFile } = harness;
const BUCKET = "mydrive-test-multipart";
const SIZE = 12 * 1024 * 1024 + 123;
const data = deterministicBytes(SIZE, "s3-multipart");
let ctx;
let s3;
let user;
let id;
let doc;

beforeAll(async () => {
  s3 = await startS3(BUCKET);
  registerCleanup(() => s3.close());
  Object.assign(process.env, { DB_TYPE: "s3", S3_ID: "S3RVER", S3_KEY: "S3RVER", S3_BUCKET: BUCKET });
  configureSdkEndpoint(s3.endpoint);
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "s3-multipart@example.com" });
  const up = await uploadFile(user.cookie, { name: "big.bin", data });
  expect(up.status).toBe(200);
  id = up.body._id;
  doc = await ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(id) });
});

test("the stored object is the whole encrypted blob", async () => {
  const userKey = userDataKey(await ctx.collections.users.findOne({ email: user.email }), process.env.KEY);
  const object = await s3.getObject(doc.metadata.s3ID);
  expect(object.length).toBe(encryptedSize(SIZE));
  expect(decryptBlob(object, userKey, doc.metadata.IV).equals(data)).toBe(true);
});

test("download returns the original bytes", async () => {
  const down = await getBinary(`/file-service/download/${id}`, user.cookie);
  expect(down.status).toBe(200);
  expect(down.body.equals(data)).toBe(true);
});

test.each([
  [5 * 1024 * 1024 - 10, 5 * 1024 * 1024 + 10],
  [10 * 1024 * 1024 + 7, SIZE - 1],
  [1, 6 * 1024 * 1024],
])("ranged read bytes=%d-%d", async (start, end) => {
  const tok = await request().get("/file-service/download/access-token-stream-video").set("Cookie", user.cookie);
  const videoCookie = harness.cookieHeader(tok);
  const res = await getBinary(`/file-service/stream-video/${id}`, videoCookie).set("Range", `bytes=${start}-${end}`);
  expect(res.status).toBe(206);
  expect(res.body.equals(data.subarray(start, end + 1))).toBe(true);
});
