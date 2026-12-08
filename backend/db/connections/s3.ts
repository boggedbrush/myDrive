import { S3Client } from "@aws-sdk/client-s3";
import env from "../../enviroment/env";

// Credentials come from S3_ID / S3_KEY; without them the SDK's default
// provider chain (AWS_ACCESS_KEY_ID, instance roles, ...) is used.
const credentials =
  env.s3ID && env.s3Key
    ? { accessKeyId: env.s3ID, secretAccessKey: env.s3Key }
    : undefined;

const s3 = new S3Client({
  credentials,
  // The bucket's region is not configured: like the previous SDK, start from
  // AWS_REGION (or us-east-1) and follow S3's redirect to the bucket's region.
  // An endpoint, e.g. for an S3-compatible store, can be set with the SDK's
  // AWS_ENDPOINT_URL_S3 environment variable.
  region: process.env.AWS_REGION || "us-east-1",
  followRegionRedirects: true,
  // Only add request checksums / validate response checksums where S3 needs
  // them, as the previous SDK did (S3-compatible stores often reject more).
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

export default s3;
module.exports = s3;
