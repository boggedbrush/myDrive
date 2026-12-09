/** A stored thumbnail (served as bytes, never as JSON). */
export interface ThumbnailInterface {
  _id: string;
  name: string;
  owner: string;
  path?: string;
  IV: Buffer;
  s3ID?: string;
  createdAt: Date;
  updatedAt: Date;
}
