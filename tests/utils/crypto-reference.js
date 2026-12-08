/**
 * An independent, test-side description of the on-disk / in-database crypto
 * format written by the current backend. It deliberately does NOT call
 * backend code: if an upgrade changes the format, tests that compare the
 * backend against this reference fail.
 *
 * Format (as written today):
 * - master key   = hex(md5(KEY))                         (env KEY string)
 * - user key     = 32 random bytes, stored in users.privateKey as
 *                  hex( AES-256-CBC_{sha256(master), iv}(
 *                         AES-256-CBC_{sha256(users.password), iv}(userKey) ) )
 *                  with iv = users.publicKey (hex, 16 bytes) and
 *                  users.password = the stored bcrypt hash string
 * - file content = AES-256-CBC (PKCS#7) with key sha256(userKey) and
 *                  iv = fs.files.metadata.IV (16 bytes), stored as one blob
 * - thumbnails   = same key, iv = thumbnails.IV
 * - refresh and video tokens in users.tokens / users.tempTokens:
 *                  hex( AES-256-CBC_{sha256(userKey), iv}(jwt) ) with iv
 *                  taken from the JWT's own "iv" claim
 */
const crypto = require("crypto");

const toBuffer = (value) => {
  if (Buffer.isBuffer(value)) return value;
  if (value && value.buffer && typeof value.value === "function") {
    // mongodb Binary
    return Buffer.from(value.buffer);
  }
  if (value && value.type === "Buffer" && Array.isArray(value.data)) {
    return Buffer.from(value.data);
  }
  if (value && value.buffer instanceof ArrayBuffer) return Buffer.from(value.buffer);
  throw new Error("cannot convert value to Buffer");
};

const sha256 = (data) => crypto.createHash("sha256").update(data).digest();

const masterKeyFromEnvKey = (envKey) =>
  crypto.createHash("md5").update(envKey).digest("hex");

const aesCbc = (decrypt, key, iv, data) => {
  const c = decrypt
    ? crypto.createDecipheriv("aes-256-cbc", key, iv)
    : crypto.createCipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([c.update(data), c.final()]);
};

/** The user's 32-byte data key, from a raw users document and env KEY. */
const userDataKey = (userDoc, envKey) => {
  const iv = Buffer.from(userDoc.publicKey, "hex");
  const outer = aesCbc(
    true,
    sha256(masterKeyFromEnvKey(envKey)),
    iv,
    Buffer.from(userDoc.privateKey, "hex")
  );
  return aesCbc(true, sha256(userDoc.password), iv, outer);
};

/** Decrypts a stored blob (file content or thumbnail). */
const decryptBlob = (encrypted, userKey, iv) =>
  aesCbc(true, sha256(userKey), toBuffer(iv), encrypted);

/** Encrypted size of a plaintext of n bytes under AES-CBC with PKCS#7. */
const encryptedSize = (n) => (Math.floor(n / 16) + 1) * 16;

/** What the backend stores in users.tokens[].token for a given JWT. */
const storedTokenFor = (jwtString, userKey) => {
  const payload = JSON.parse(
    Buffer.from(jwtString.split(".")[1], "base64url").toString()
  );
  return aesCbc(false, sha256(userKey), toBuffer(payload.iv), Buffer.from(jwtString)).toString("hex");
};

/** Deterministic pseudo-random bytes (sha256 in counter mode). */
const deterministicBytes = (length, seed = "seed") => {
  const out = Buffer.alloc(length);
  let offset = 0;
  let counter = 0;
  while (offset < length) {
    const block = sha256(`${seed}:${counter++}`);
    block.copy(out, offset, 0, Math.min(32, length - offset));
    offset += 32;
  }
  return out;
};

module.exports = {
  toBuffer,
  sha256,
  masterKeyFromEnvKey,
  userDataKey,
  decryptBlob,
  encryptedSize,
  storedTokenFor,
  deterministicBytes,
};
