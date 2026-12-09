/**
 * Reads a myDrive 4.x MongoDB database for the importer. This is the only
 * module that uses the mongodb driver; the server never loads it.
 */
import { MongoClient } from "mongodb";
import type { CollectionName, ImportSource } from "./importer";

/** The URL without user name and password, for messages. */
export const redactMongoUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return "(the MongoDB URL)";
  }
};

export const openMongoSource = async (
  url: string,
  { tlsCAFile }: { tlsCAFile?: string } = {}
): Promise<ImportSource & { close: () => Promise<void> }> => {
  const client = new MongoClient(url, {
    // Unless the URL sets its own.
    ...(/[?&]serverSelectionTimeoutMS=/i.test(url) ? {} : { serverSelectionTimeoutMS: 15000 }),
    ...(tlsCAFile ? { tls: true, tlsCAFile } : {}),
  });
  await client.connect();
  // The database named in the URL (as myDrive 4.x used it).
  const db = client.db();
  const collection = (name: CollectionName) => db.collection(name);

  return {
    description: redactMongoUrl(url),
    count: (name) => collection(name).countDocuments(),
    // In id order, so an interrupted read is easy to reason about and
    // reports are stable.
    documents: (name) => collection(name).find({}, { sort: { _id: 1 } }),
    gridfsChunks: async () => {
      const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      let total = 0;
      for (const name of names.filter((n) => /(^|\.)chunks$/.test(n))) {
        total += await db.collection(name).estimatedDocumentCount();
      }
      return total;
    },
    close: () => client.close(),
  };
};
