import { query } from "./pool";
import { newId, parseId } from "../ids";
import { ThumbnailInterface } from "../../models/thumbnail-model";

type ThumbnailRow = {
  id: string;
  owner_id: string;
  name: string;
  path: string | null;
  s3_id: string | null;
  iv: Buffer | null;
  created_at: Date;
  updated_at: Date;
};

const toThumbnail = (row: ThumbnailRow): ThumbnailInterface => ({
  _id: row.id,
  name: row.name,
  owner: row.owner_id,
  ...(row.path !== null ? { path: row.path } : {}),
  IV: row.iv!,
  ...(row.s3_id !== null ? { s3ID: row.s3_id } : {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

class ThumbnailDB {
  getThumbnailInfo = async (userID: string, thumbnailID: unknown) => {
    const id = parseId(thumbnailID);
    if (!id) return null;
    const { rows } = await query<ThumbnailRow>(
      "SELECT * FROM thumbnails WHERE id = $1 AND owner_id = $2",
      [id, userID]
    );
    return rows[0] ? toThumbnail(rows[0]) : null;
  };

  createThumbnail = async (fields: {
    name: string;
    owner: string;
    IV: Buffer;
    path: string;
    s3ID: string;
  }) => {
    const now = new Date();
    const { rows } = await query<ThumbnailRow>(
      `INSERT INTO thumbnails (id, owner_id, name, path, s3_id, iv, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING *`,
      [newId(), fields.owner, fields.name, fields.path, fields.s3ID, fields.IV, now]
    );
    return toThumbnail(rows[0]);
  };

  removeThumbnail = async (userID: string, thumbnailID: string) => {
    await query("DELETE FROM thumbnails WHERE id = $1 AND owner_id = $2", [
      thumbnailID,
      userID,
    ]);
  };
}

export default ThumbnailDB;
