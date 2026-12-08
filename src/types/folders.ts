export interface FolderInterface {
  _id: string;
  name: string;
  parent: string;
  owner: string;
  createdAt: Date;
  updatedAt: Date;
  parentList: string[];
  personalFolder?: boolean;
  trashed?: boolean;
  /** When it went to the trash (absent for items trashed before 4.1). */
  trashedAt?: string;
}
