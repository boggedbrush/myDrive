/**
 * One-time import of a myDrive 4.x MongoDB database into PostgreSQL.
 *
 * The source is anything that yields the 4.x documents per collection (the
 * MongoDB driver in mongo-source.ts, or a parsed dump in tests); the target
 * is a pool on a PostgreSQL database whose schema is up to date.
 *
 * importDocuments() writes everything in ONE transaction, after taking an
 * exclusive lock on the tables and checking that they are empty: an import
 * either happens completely or not at all, it never mixes with existing
 * data, and running it again on an imported database is refused (nothing
 * changes). Records that cannot be imported (see convert.ts) make it roll
 * back unless skipInvalid is set, in which case they are left out and
 * listed.
 *
 * verifyImport() compares the source with the target, record by record,
 * without writing anything.
 */
import type { Pool, PoolClient } from "pg";
import { checkout, disableTimeouts } from "../db/postgres/pool";
import {
  Doc,
  FileContext,
  FileRow,
  FolderRow,
  ImportReport,
  ThumbnailRow,
  TokenRow,
  UserRow,
  convertFile,
  convertFolders,
  convertThumbnails,
  convertUsers,
} from "./convert";

export type CollectionName = "users" | "folders" | "thumbnails" | "fs.files";

export interface ImportSource {
  /** Where the documents come from, for messages (no credentials). */
  description: string;
  count(collection: CollectionName): Promise<number>;
  documents(collection: CollectionName): AsyncIterable<Doc>;
  /** Number of documents in GridFS chunk collections (data not imported). */
  gridfsChunks(): Promise<number>;
}

/** Source over documents already in memory (e.g. EJSON.parse of a dump). */
export const documentSource = (
  collections: Partial<Record<CollectionName, Doc[]>> & Record<string, Doc[] | undefined>,
  description = "documents"
): ImportSource => ({
  description,
  count: async (name) => (collections[name] || []).length,
  documents: async function* (name) {
    yield* collections[name] || [];
  },
  gridfsChunks: async () =>
    Object.entries(collections)
      .filter(([name]) => /(^|\.)chunks$/.test(name))
      .reduce((sum, [, docs]) => sum + (docs || []).length, 0),
});

export interface ImportCounts {
  users: number;
  refreshTokens: number;
  videoTokens: number;
  folders: number;
  thumbnails: number;
  files: number;
}

export interface ImportResult {
  /** Documents per collection in the source. */
  source: Record<CollectionName, number>;
  /** Rows written (or, in a dry run, that would be written). */
  imported: ImportCounts;
  report: ImportReport;
  gridfsChunks: number;
  committed: boolean;
  /**
   * Problems after the data was committed that do not undo the import
   * (e.g. the statistics refresh failed).
   */
  warnings: string[];
}

const BATCH = 2000;

const collect = async (source: ImportSource, name: CollectionName) => {
  const docs: Doc[] = [];
  for await (const doc of source.documents(name)) docs.push(doc);
  return docs;
};

const sourceCounts = async (source: ImportSource) => ({
  users: await source.count("users"),
  folders: await source.count("folders"),
  thumbnails: await source.count("thumbnails"),
  "fs.files": await source.count("fs.files"),
});

/** Converts users, folders and thumbnails (small) in memory. */
const convertSmall = async (source: ImportSource, report: ImportReport) => {
  const { users, tokens, videoTokens } = convertUsers(await collect(source, "users"), report);
  const userIDs = new Set(users.map((u) => u.id));
  const folders = convertFolders(await collect(source, "folders"), userIDs, report);
  const thumbnails = convertThumbnails(await collect(source, "thumbnails"), userIDs, report);
  const context: FileContext = {
    userIDs,
    folderOwners: new Map(folders.map((f) => [f.id, f.owner_id])),
    thumbnailIDs: new Set(thumbnails.map((t) => t.id)),
  };
  return { users, tokens, videoTokens, folders, thumbnails, context };
};

/** Files, converted in batches as they are read. */
async function* fileBatches(source: ImportSource, context: FileContext, report: ImportReport) {
  let batch: FileRow[] = [];
  for await (const doc of source.documents("fs.files")) {
    const row = convertFile(doc, context, report);
    if (row) batch.push(row);
    if (batch.length >= BATCH) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

// ------------------------------------------------------------ writing

type Column<R> = [keyof R & string, string];

const USER_COLUMNS: Column<UserRow>[] = [
  ["id", "text"],
  ["email", "text"],
  ["password", "text"],
  ["private_key", "text"],
  ["public_key", "text"],
  ["email_verified", "boolean"],
  ["email_token", "text"],
  ["password_reset_token", "text"],
  ["password_last_modified", "bigint"],
  ["tokens_valid_after", "bigint"],
  ["created_at", "timestamptz"],
  ["updated_at", "timestamptz"],
];
const TOKEN_COLUMNS: Column<TokenRow>[] = [
  ["user_id", "text"],
  ["token", "text"],
  ["uuid", "text"],
  ["time", "bigint"],
  ["sid", "text"],
];
const REFRESH_TOKEN_COLUMNS: Column<TokenRow>[] = [...TOKEN_COLUMNS, ["rotated_at", "bigint"]];
const FOLDER_COLUMNS: Column<FolderRow>[] = [
  ["id", "text"],
  ["owner_id", "text"],
  ["name", "text"],
  ["created_at", "timestamptz"],
  ["updated_at", "timestamptz"],
  ["trashed", "boolean"],
  ["trashed_at", "timestamptz"],
  ["trashed_with", "text"],
];
const THUMBNAIL_COLUMNS: Column<ThumbnailRow>[] = [
  ["id", "text"],
  ["owner_id", "text"],
  ["name", "text"],
  ["path", "text"],
  ["s3_id", "text"],
  ["iv", "bytea"],
  ["created_at", "timestamptz"],
  ["updated_at", "timestamptz"],
];
const FILE_COLUMNS: Column<FileRow>[] = [
  ["id", "text"],
  ["owner_id", "text"],
  ["parent_id", "text"],
  ["filename", "text"],
  ["length", "bigint"],
  ["chunk_size", "integer"],
  ["upload_date", "timestamptz"],
  ["size", "bigint"],
  ["iv", "bytea"],
  ["has_thumbnail", "boolean"],
  ["is_video", "boolean"],
  ["thumbnail_id", "text"],
  ["link_type", "text"],
  ["link", "text"],
  ["file_path", "text"],
  ["s3_id", "text"],
  ["trashed", "boolean"],
  ["trashed_at", "timestamptz"],
  ["trashed_with", "text"],
  ["processing_file", "boolean"],
];

/**
 * INSERT ... SELECT FROM unnest(one array parameter per column). Table and
 * column names are the constants above; every value is a parameter.
 */
const insertRows = async <R>(client: PoolClient, table: string, columns: Column<R>[], rows: R[]) => {
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH);
    await client.query(
      `INSERT INTO ${table} (${columns.map(([name]) => name).join(", ")})
       SELECT * FROM unnest(${columns.map(([, type], i) => `$${i + 1}::${type}[]`).join(", ")})`,
      columns.map(([name]) => batch.map((row) => row[name]))
    );
  }
};

const TABLES = ["users", "refresh_tokens", "video_tokens", "folders", "thumbnails", "files"];

/** Rows in the tables an import writes (0 for an empty database). */
export const targetRowCount = async (client: Pool | PoolClient) => {
  const { rows } = await client.query<{ n: number }>(
    `SELECT (${TABLES.map((t) => `(SELECT count(*) FROM ${t})`).join(" + ")})::bigint AS n`
  );
  return Number(rows[0].n);
};

export class TargetNotEmptyError extends Error {
  constructor(rows: number) {
    super(
      `The PostgreSQL database already holds data (${rows} rows). The import only writes into an empty database; ` +
        "it is not run twice. To compare it with the source, use --verify."
    );
    this.name = "TargetNotEmptyError";
  }
}

export class InvalidRecordsError extends Error {
  constructor(report: ImportReport) {
    super(
      `${report.errors.length} record(s) cannot be imported (listed above). Nothing was written. ` +
        "Fix them in MongoDB, or run again with --skip-invalid to import everything else."
    );
    this.name = "InvalidRecordsError";
  }
}

export interface ImportOptions {
  /** Convert and report only; nothing is written. */
  dryRun?: boolean;
  /** Leave out records that cannot be imported instead of refusing. */
  skipInvalid?: boolean;
  log?: (message: string) => void;
}

export const importDocuments = async (
  pool: Pool,
  source: ImportSource,
  { dryRun = false, skipInvalid = false, log = () => {} }: ImportOptions = {}
): Promise<ImportResult> => {
  const report = new ImportReport();
  const counts = await sourceCounts(source);
  const gridfsChunks = await source.gridfsChunks();
  log(
    `Source ${source.description}: ${counts.users} users, ${counts.folders} folders, ` +
      `${counts["fs.files"]} files, ${counts.thumbnails} thumbnails`
  );

  const small = await convertSmall(source, report);
  const imported: ImportCounts = {
    users: small.users.length,
    refreshTokens: small.tokens.length,
    videoTokens: small.videoTokens.length,
    folders: small.folders.length,
    thumbnails: small.thumbnails.length,
    files: 0,
  };

  if (dryRun) {
    for await (const batch of fileBatches(source, small.context, report)) imported.files += batch.length;
    return { source: counts, imported, report, gridfsChunks, committed: false, warnings: [] };
  }

  const checkedOut = await checkout(pool);
  const { client } = checkedOut;
  try {
    await client.query("BEGIN");
    // A large import runs longer than the server's statement limit, and
    // reads the source between statements.
    await disableTimeouts(client, true);
    // No server or second import may write while this one runs.
    await client.query(`LOCK TABLE ${TABLES.join(", ")} IN ACCESS EXCLUSIVE MODE`);
    const existing = await targetRowCount(client);
    if (existing > 0) throw new TargetNotEmptyError(existing);

    await insertRows(client, "users", USER_COLUMNS, small.users);
    await insertRows(client, "refresh_tokens", REFRESH_TOKEN_COLUMNS, small.tokens);
    await insertRows(client, "video_tokens", TOKEN_COLUMNS, small.videoTokens);
    await insertRows(client, "thumbnails", THUMBNAIL_COLUMNS, small.thumbnails);
    // Folders without parents first, then their parents (a parent may come
    // after its children in the source).
    await insertRows(client, "folders", FOLDER_COLUMNS, small.folders);
    const nested = small.folders.filter((f) => f.parent_id);
    for (let start = 0; start < nested.length; start += BATCH) {
      const batch = nested.slice(start, start + BATCH);
      await client.query(
        `UPDATE folders f SET parent_id = v.parent_id
           FROM unnest($1::text[], $2::text[]) AS v (id, parent_id)
          WHERE f.id = v.id`,
        [batch.map((f) => f.id), batch.map((f) => f.parent_id)]
      );
    }
    log(`Imported ${imported.users} users, ${imported.folders} folders, ${imported.thumbnails} thumbnails`);

    for await (const batch of fileBatches(source, small.context, report)) {
      await insertRows(client, "files", FILE_COLUMNS, batch);
      imported.files += batch.length;
      if (imported.files % (BATCH * 10) === 0) log(`... ${imported.files} files`);
    }
    log(`Imported ${imported.files} files`);

    if (report.errors.length && !skipInvalid) throw new InvalidRecordsError(report);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => checkedOut.markBroken());
    if (error instanceof InvalidRecordsError || error instanceof TargetNotEmptyError) {
      Object.assign(error, {
        result: { source: counts, imported, report, gridfsChunks, committed: false, warnings: [] },
      });
    }
    throw error;
  } finally {
    checkedOut.release();
  }
  // Fresh statistics for the planner. The import is committed by now: if
  // this fails, the data is complete and the server works (PostgreSQL's
  // autovacuum gathers the statistics later), so it is only a warning.
  const warnings: string[] = [];
  try {
    await analyzeTables(pool);
  } catch (error) {
    warnings.push(
      `The data was imported, but updating the table statistics failed (${
        error instanceof Error ? error.message : String(error)
      }). Run ANALYZE on the database later, or let autovacuum do it.`
    );
  }
  return { source: counts, imported, report, gridfsChunks, committed: true, warnings };
};

/** ANALYZE of the imported tables, without the server's time limits. */
const analyzeTables = async (pool: Pool) => {
  const checkedOut = await checkout(pool);
  const { client } = checkedOut;
  try {
    await client.query("BEGIN");
    await disableTimeouts(client, true);
    await client.query(`ANALYZE ${TABLES.join(", ")}`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => checkedOut.markBroken());
    throw error;
  } finally {
    checkedOut.release();
  }
};

// ------------------------------------------------------------ verification

export interface VerifyResult {
  source: Record<CollectionName, number>;
  target: ImportCounts;
  expected: ImportCounts;
  /** Differences found, at most `limit` of them listed. */
  mismatches: string[];
  mismatchCount: number;
  report: ImportReport;
  /** The target holds exactly what an import of the source writes. */
  ok: boolean;
  /**
   * Source records that an import leaves out (they cannot be imported; see
   * --skip-invalid). They are not differences, but the target does not
   * hold everything the source has.
   */
  skipped: number;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (Buffer.isBuffer(a) || Buffer.isBuffer(b)) {
    return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);
  }
  if (a instanceof Date || b instanceof Date) {
    return new Date(a as Date).getTime() === new Date(b as Date).getTime();
  }
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return a === b;
};

const describe = (value: unknown) =>
  Buffer.isBuffer(value)
    ? `<${value.toString("hex")}>`
    : value instanceof Date
      ? value.toISOString()
      : JSON.stringify(value);

/**
 * Compares the source (converted as an import would) with the target, row
 * by row: every expected row must exist with the same values, and the
 * target must hold no other rows. Read-only on both sides.
 */
export const verifyImport = async (
  pool: Pool,
  source: ImportSource,
  { limit = 50, log = () => {} }: { limit?: number; log?: (message: string) => void } = {}
): Promise<VerifyResult> => {
  const report = new ImportReport();
  const counts = await sourceCounts(source);
  const small = await convertSmall(source, report);
  const mismatches: string[] = [];
  let mismatchCount = 0;
  const mismatch = (message: string) => {
    mismatchCount++;
    if (mismatches.length < limit) mismatches.push(message);
  };

  const compareRows = <R extends { id: string }>(
    table: string,
    columns: Column<R>[],
    expected: R[],
    actual: Map<string, Record<string, unknown>>
  ) => {
    for (const row of expected) {
      const stored = actual.get(row.id);
      if (!stored) {
        mismatch(`${table} ${row.id}: missing in PostgreSQL`);
        continue;
      }
      actual.delete(row.id);
      for (const [name] of columns) {
        if (!same(row[name], stored[name])) {
          mismatch(`${table} ${row.id}: ${name} is ${describe(stored[name])}, expected ${describe(row[name])}`);
        }
      }
    }
  };

  const tableRows = async (table: string) => {
    const { rows } = await pool.query(`SELECT * FROM ${table}`);
    return new Map<string, Record<string, unknown>>(rows.map((r) => [r.id, r]));
  };

  const users = await tableRows("users");
  const userCount = users.size;
  compareRows("users", USER_COLUMNS, small.users, users);
  for (const id of users.keys()) mismatch(`users ${id}: in PostgreSQL but not in the source`);

  const folders = await tableRows("folders");
  const folderCount = folders.size;
  compareRows("folders", [...FOLDER_COLUMNS, ["parent_id", "text"]], small.folders, folders);
  for (const id of folders.keys()) mismatch(`folders ${id}: in PostgreSQL but not in the source`);

  const thumbnails = await tableRows("thumbnails");
  const thumbnailCount = thumbnails.size;
  compareRows("thumbnails", THUMBNAIL_COLUMNS, small.thumbnails, thumbnails);
  for (const id of thumbnails.keys()) mismatch(`thumbnails ${id}: in PostgreSQL but not in the source`);

  // Session tokens have no id of their own: compared as a multiset per user.
  const tokenKey = (t: Partial<TokenRow>, withRotated: boolean) =>
    JSON.stringify([t.user_id, t.token, t.uuid, Number(t.time), t.sid ?? null, withRotated ? Number(t.rotated_at ?? -1) : 0]);
  const compareTokens = async (table: string, expected: TokenRow[], withRotated: boolean) => {
    const { rows } = await pool.query(`SELECT * FROM ${table}`);
    const remaining = new Map<string, number>();
    for (const row of rows) {
      const key = tokenKey(row, withRotated);
      remaining.set(key, (remaining.get(key) || 0) + 1);
    }
    for (const t of expected) {
      const key = tokenKey(t, withRotated);
      const n = remaining.get(key) || 0;
      if (!n) mismatch(`${table}: an entry of user ${t.user_id} (uuid ${t.uuid}) is missing in PostgreSQL`);
      else remaining.set(key, n - 1);
    }
    for (const [key, n] of remaining) {
      if (n > 0) mismatch(`${table}: ${n} entr${n === 1 ? "y" : "ies"} of user ${JSON.parse(key)[0]} not in the source`);
    }
    return rows.length;
  };
  const refreshCount = await compareTokens("refresh_tokens", small.tokens, true);
  const videoCount = await compareTokens("video_tokens", small.videoTokens, false);

  let expectedFiles = 0;
  const seen = new Set<string>();
  for await (const batch of fileBatches(source, small.context, report)) {
    expectedFiles += batch.length;
    const { rows } = await pool.query("SELECT * FROM files WHERE id = ANY($1::text[])", [batch.map((f) => f.id)]);
    const stored = new Map<string, Record<string, unknown>>(rows.map((r) => [r.id, r]));
    for (const f of batch) seen.add(f.id);
    compareRows("files", FILE_COLUMNS, batch, stored);
  }
  const fileCount = Number((await pool.query("SELECT count(*) AS n FROM files")).rows[0].n);
  if (fileCount > seen.size) {
    const { rows } = await pool.query("SELECT id FROM files WHERE NOT (id = ANY($1::text[])) LIMIT $2", [[...seen], limit]);
    mismatchCount += fileCount - seen.size - rows.length;
    for (const r of rows) mismatch(`files ${r.id}: in PostgreSQL but not in the source`);
  }
  log(`Compared ${small.users.length} users, ${small.folders.length} folders, ${small.thumbnails.length} thumbnails, ${expectedFiles} files`);

  const expected: ImportCounts = {
    users: small.users.length,
    refreshTokens: small.tokens.length,
    videoTokens: small.videoTokens.length,
    folders: small.folders.length,
    thumbnails: small.thumbnails.length,
    files: expectedFiles,
  };
  const target: ImportCounts = {
    users: userCount,
    refreshTokens: refreshCount,
    videoTokens: videoCount,
    folders: folderCount,
    thumbnails: thumbnailCount,
    files: fileCount,
  };
  return {
    source: counts,
    target,
    expected,
    mismatches,
    mismatchCount,
    report,
    ok: mismatchCount === 0,
    skipped: report.errors.length,
  };
};

/**
 * Exit code of a verification: 0 when the target holds exactly the source,
 * 1 on differences, 3 when it matches what an import writes but source
 * records were left out (they cannot be imported), so the target does not
 * hold all of the source.
 */
export const VERIFY_EXIT = { identical: 0, differences: 1, skipped: 3 } as const;

export const verifyExitCode = (result: Pick<VerifyResult, "ok" | "skipped">) =>
  !result.ok
    ? VERIFY_EXIT.differences
    : result.skipped > 0
      ? VERIFY_EXIT.skipped
      : VERIFY_EXIT.identical;
