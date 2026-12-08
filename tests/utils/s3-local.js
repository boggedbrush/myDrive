/**
 * An in-process S3-compatible server (s3rver, filesystem-backed) for the S3
 * storage path, plus SDK-independent helpers that read the bucket over
 * plain HTTP (S3 REST API), so assertions never depend on the AWS SDK.
 *
 * Pointing the app at it: the backend's S3 client (db/connections/s3.ts)
 * takes only credentials from its env and no endpoint. With AWS SDK v2 the
 * endpoint and path-style addressing come from the SDK's global config,
 * which configureSdkEndpoint() sets before the app is loaded. That function
 * is the ONLY SDK-specific line in the tests: when the backend moves to AWS
 * SDK v3, replace it with whatever the new client needs to reach `endpoint`
 * with path-style addressing (v3 honours AWS_ENDPOINT_URL_S3; path style
 * needs forcePathStyle on the client). Every assertion in s3-storage.test.js
 * stays as it is.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const S3rver = require("s3rver");

const startS3 = async (bucket) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mydrive-test-s3-"));
  const server = new S3rver({
    port: 0,
    address: "127.0.0.1",
    silent: true,
    directory,
    configureBuckets: [{ name: bucket }],
  });
  const { port } = await server.run();
  const endpoint = `http://127.0.0.1:${port}`;

  const rawGet = (p) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: p }, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
        })
        .on("error", reject);
    });

  return {
    endpoint,
    /** Keys currently in the bucket. */
    listKeys: async () => {
      const res = await rawGet(`/${bucket}?list-type=2`);
      return [...res.body.toString().matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).sort();
    },
    /** Raw stored bytes of an object, or null if it does not exist. */
    getObject: async (key) => {
      const res = await rawGet(`/${bucket}/${encodeURIComponent(key)}`);
      return res.status === 200 ? res.body : null;
    },
    /** Deletes an object behind the app's back (a missing-blob case). */
    deleteObject: (key) =>
      new Promise((resolve, reject) => {
        http
          .request({ host: "127.0.0.1", port, path: `/${bucket}/${encodeURIComponent(key)}`, method: "DELETE" }, (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
          })
          .on("error", reject)
          .end();
      }),
    close: async () => {
      await server.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
};

/** SDK-specific: see the comment at the top of this file. */
const configureSdkEndpoint = (endpoint) => {
  process.env.AWS_ENDPOINT_URL_S3 = endpoint;
  require("aws-sdk").config.update({ endpoint, s3ForcePathStyle: true, region: "us-east-1" });
};

module.exports = { startS3, configureSdkEndpoint };
