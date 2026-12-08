import crypto from "crypto";

/**
 * Wraps a user's data key the way it is stored (user.privateKey and
 * user.publicKey): AES-256-CBC with sha256 of the stored password hash,
 * then AES-256-CBC with sha256 of the server KEY, both with one random IV,
 * which is stored as publicKey (hex). The stored format must not change:
 * existing users' keys are unwrapped with user.getEncryptionKey.
 */
export const wrapDataKey = (
  passwordHash: string,
  dataKey: Buffer,
  masterPassword: string
) => {
  const iv = crypto.randomBytes(16);
  const USER_CIPHER_KEY = crypto
    .createHash("sha256")
    .update(passwordHash)
    .digest();
  const cipher = crypto.createCipheriv("aes-256-cbc", USER_CIPHER_KEY, iv);
  let encryptedText = cipher.update(dataKey);
  encryptedText = Buffer.concat([encryptedText, cipher.final()]);

  const MASTER_CIPHER_KEY = crypto
    .createHash("sha256")
    .update(masterPassword)
    .digest();
  const masterCipher = crypto.createCipheriv(
    "aes-256-cbc",
    MASTER_CIPHER_KEY,
    iv
  );
  const masterEncryptedText = masterCipher.update(encryptedText);

  return {
    privateKey: Buffer.concat([
      masterEncryptedText,
      masterCipher.final(),
    ]).toString("hex"),
    publicKey: iv.toString("hex"),
  };
};
