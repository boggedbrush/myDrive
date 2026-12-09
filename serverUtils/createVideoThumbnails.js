/**
 * Creates thumbnails for the videos that have none (for example videos
 * uploaded while VIDEO_THUMBNAILS_ENABLED was off). Uses the server's
 * configuration; run after `npm run build:backend`:
 *
 *   npm run create-video-thumbnails
 */
const getEnvVariables = require("../dist-backend/enviroment/get-env-variables");
getEnvVariables();
const { prepareDatabase } = require("../dist-backend/db/postgres/startup");
const { query, closePool } = require("../dist-backend/db/postgres/pool");
const FileDB = require("../dist-backend/db/postgres/fileDB").default;
const UserDB = require("../dist-backend/db/postgres/userDB").default;
const createVideoThumbnail =
  require("../dist-backend/services/chunk-service/utils/createVideoThumbnail").default;
const getKey = require("../dist-backend/key/get-key").default;

const VIDEO_NAME = "\\.(mp4|mov|avi|mkv|webm|wmv|flv|mpg|mpeg|3gp|3g2|mxf|ogv|ogg|m4v)$";

const main = async () => {
  console.log(`Creating video thumbnails, env is ${process.env.NODE_ENV}`);
  await getKey();
  await prepareDatabase();

  const fileDB = new FileDB();
  const userDB = new UserDB();
  const { rows } = await query(
    `SELECT id, owner_id FROM files
      WHERE NOT has_thumbnail AND NOT processing_file
        AND filename ~* $1
      ORDER BY id`,
    [VIDEO_NAME]
  );
  console.log("Found", rows.length, "videos without thumbnail");

  for (let i = 0; i < rows.length; i++) {
    console.log(`Progress ${i + 1}/${rows.length}`);
    try {
      const file = await fileDB.getFileInfo(rows[i].id, rows[i].owner_id);
      const user = await userDB.getUserInfo(rows[i].owner_id);
      if (file && user) await createVideoThumbnail(file, file.filename, user);
    } catch (e) {
      console.log("error creating video thumbnail", e);
    }
  }
  console.log("Done");
  await closePool();
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
