export interface FileInterface {
  _id: string;
  length: number;
  chunkSize: number;
  uploadDate: string;
  filename: string;
  metadata: {
    owner: string;
    parent: string;
    parentList: string;
    hasThumbnail: boolean;
    isVideo: boolean;
    thumbnailID?: string;
    size: number;
    linkType?: "one" | "public";
    link?: string;
    personalFile?: boolean;
    trashed?: boolean;
    /** When it went to the trash (absent for items trashed before 4.1). */
    trashedAt?: string;
  };
}
