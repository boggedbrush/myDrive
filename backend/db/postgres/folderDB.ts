import { query } from "./pool";
import { isValidId, newId, parseId, requestString, validIds } from "../ids";
import { FolderDoc, validFolderName } from "../../models/folder-model";
import { FolderListQueryType } from "../../types/folder-types";
import { likeContains } from "./search";

export type FolderRow = {
  id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  created_at: Date;
  updated_at: Date;
  trashed: boolean;
  trashed_at: Date | null;
  trashed_with: string | null;
  deleting: string | null;
};

export const FOLDER_COLUMNS = `id, owner_id, parent_id, name, created_at, updated_at,
  trashed, trashed_at, trashed_with, deleting`;

/**
 * Folders can be nested at most this many levels deep (a folder at the
 * root is at level 1). Enforced when a folder is created or moved; data
 * imported from 4.x may hold deeper trees, which still read, trash, restore
 * and delete normally.
 */
export const MAX_FOLDER_DEPTH = 100;

export const folderDepthError = () =>
  `Folders cannot be nested more than ${MAX_FOLDER_DEPTH} levels deep`;

/**
 * Builds root-to-folder chains from parent links (id -> parent id, null at
 * the root). Each folder is resolved once and shared chains are reused, so
 * the work is proportional to the folders involved and the length of the
 * chains returned. A parent link that loops (only possible in damaged
 * data) ends the walk where it would revisit a folder, as a cycle-aware
 * query would; such chains are not reused for other folders.
 */
export const chainsFromParents = (
  parentOf: Map<string, string | null>,
  starts: Iterable<string>
) => {
  const resolved = new Map<string, string[]>();
  const chains = new Map<string, string[]>();
  for (const start of starts) {
    if (!parentOf.has(start)) continue;
    const known = resolved.get(start);
    if (known) {
      chains.set(start, known);
      continue;
    }
    // Upwards from start until the root, a resolved folder, a missing
    // folder or a folder already on this walk (a loop).
    const path: string[] = [];
    const onPath = new Set<string>();
    let base: string[] = [];
    let looped = false;
    let current: string | null = start;
    while (current !== null && parentOf.has(current)) {
      const shared = resolved.get(current);
      if (shared) {
        base = shared;
        break;
      }
      if (onPath.has(current)) {
        looped = true;
        break;
      }
      onPath.add(current);
      path.push(current);
      current = parentOf.get(current) ?? null;
    }
    if (looped) {
      chains.set(start, path.reverse());
      continue;
    }
    let chain = base;
    for (let i = path.length - 1; i >= 0; i--) {
      chain = [...chain, path[i]];
      resolved.set(path[i], chain);
    }
    chains.set(start, chain);
  }
  return chains;
};

/**
 * For each given folder, the ids of the folders from the root down to it
 * (inclusive), following parent_id. One round trip for any number of
 * folders: the query collects the parent links of the folders and of all
 * their ancestors (each folder once, so it ends on looping data too), and
 * the chains are put together from them in memory. Missing folders are
 * absent from the result.
 */
export const folderChains = async (folderIDs: Iterable<string>) => {
  const ids = [...new Set(folderIDs)];
  if (!ids.length) return new Map<string, string[]>();
  // id::text: an array of the object_id domain would reach node-postgres
  // as an unparsed string.
  const { rows } = await query<{ id: string; parent_id: string | null }>(
    `WITH RECURSIVE up (id, parent_id) AS (
       SELECT id, parent_id FROM folders WHERE id = ANY($1::text[])
       UNION
       SELECT p.id, p.parent_id FROM up CROSS JOIN LATERAL (
         SELECT f.id, f.parent_id FROM folders f WHERE f.id = up.parent_id OFFSET 0
       ) p
     )
     SELECT id::text AS id, parent_id::text AS parent_id FROM up`,
    [ids]
  );
  const parentOf = new Map<string, string | null>();
  for (const row of rows) parentOf.set(row.id, row.parent_id);
  return chainsFromParents(parentOf, ids);
};

/** The parentList of an item whose parent folder has this chain. */
export const parentListOf = (chain: string[] | undefined) => ["/", ...(chain ?? [])];

/** Folder rows as documents, with their parentList derived. */
export const toFolderDocs = async (rows: FolderRow[]) => {
  const chains = await folderChains(
    rows.flatMap((row) => (row.parent_id ? [row.parent_id] : []))
  );
  return rows.map(
    (row) =>
      new FolderDoc({
        _id: row.id,
        name: row.name,
        parent: row.parent_id ?? "/",
        owner: row.owner_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        parentList: parentListOf(
          row.parent_id ? chains.get(row.parent_id) : undefined
        ),
        trashed: row.trashed ? true : undefined,
        trashedAt: row.trashed_at ?? undefined,
        trashedWith: row.trashed_with ?? undefined,
        deleting: row.deleting ?? undefined,
      })
  );
};

const oneFolder = async (rows: FolderRow[]) =>
  rows.length ? (await toFolderDocs(rows))[0] : null;

/**
 * The condition "column is the folder `parent`" for a parent from a request:
 * "/" is the root (NULL). Any other string is compared as it was in 4.x,
 * where parent fields were plain strings: one that is not an id matches
 * nothing.
 */
export const parentCondition = (
  parent: unknown,
  column: string,
  add: (value: unknown) => string
) => {
  const value = requestString(parent);
  if (value === "/") return `${column} IS NULL`;
  if (!isValidId(value)) return "false";
  return `${column} = ${add(value.toLowerCase())}`;
};

/**
 * The ids of the folders in the subtrees of the given folders (themselves
 * included), at any depth and in any trash state. As a SQL fragment
 * (parameters: $owner, $roots) for use inside other statements.
 *
 * Each level looks up the children of the previous one in the
 * (owner_id, parent_id) index. The planner cannot know how few rows a level
 * has and would otherwise join each level against all of the user's
 * folders, which costs depth x folders on deep trees; OFFSET 0 keeps the
 * lookup per row. UNION visits each folder once, so it ends on looping
 * parent links too. The same holds for the upward walk in folderChains.
 */
export const subtreeCTE = (ownerParam: string, rootsParam: string) =>
  `subtree (id) AS (
     SELECT id FROM folders WHERE owner_id = ${ownerParam} AND id = ANY(${rootsParam}::text[])
     UNION
     SELECT c.id FROM subtree s CROSS JOIN LATERAL (
       SELECT f.id FROM folders f
        WHERE f.owner_id = ${ownerParam} AND f.parent_id = s.id OFFSET 0
     ) c
   )`;

const folderOrder = (sortBy: string) => {
  // Folder names were sorted without a collation in 4.x (by code point,
  // upper case before lower case); kept as it was.
  switch (sortBy) {
    case "alp_asc":
      return `name COLLATE "C" ASC, id ASC`;
    case "alp_desc":
      return `name COLLATE "C" DESC, id DESC`;
    case "date_asc":
      return "created_at ASC, id ASC";
    default:
      return "created_at DESC, id DESC";
  }
};

/**
 * Which trashed items a trash listing shows.
 *
 * At the top of the trash: the items that were trashed themselves (they
 * have trashed_at and no trashed_with). Items trashed by myDrive 4.0.x carry
 * no trash record; that version moved a trashed item to the root, so those
 * are the trashed items at the root.
 *
 * Inside a trashed folder: its trashed children, except those that were
 * trashed separately (they are listed at the top of the trash instead), so
 * every trashed item is listed exactly once.
 */
export const TRASH_ROOT_CONDITION = `trashed_with IS NULL AND (trashed_at IS NOT NULL OR parent_id IS NULL)`;
export const TRASH_FOLDER_CONDITION = `(trashed_with IS NOT NULL OR trashed_at IS NULL)`;

class FolderDB {
  // READ

  getFolderSearchList = async (
    userID: string,
    search: string,
    trashMode: boolean
  ) => {
    const { rows } = await query<FolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM folders
        WHERE owner_id = $1 AND ${trashMode ? "trashed" : "NOT trashed"}
          AND mydrive_search_key(name) LIKE mydrive_search_key($2)
        ORDER BY id LIMIT 10`,
      [userID, likeContains(search)]
    );
    return toFolderDocs(rows);
  };

  getFolderInfo = async (folderID: unknown, userID: string) => {
    const id = parseId(folderID);
    if (!id) return null;
    const { rows } = await query<FolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM folders WHERE owner_id = $1 AND id = $2`,
      [userID, id]
    );
    return oneFolder(rows);
  };

  getFolderList = async (
    { userID, search, parent, trashMode }: FolderListQueryType,
    sortBy: string
  ) => {
    const params: unknown[] = [userID];
    const add = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const where = ["owner_id = $1", trashMode ? "trashed" : "NOT trashed"];
    if (search && search !== "") {
      params.push(likeContains(requestString(search)));
      where.push(`mydrive_search_key(name) LIKE mydrive_search_key($${params.length})`);
    } else {
      if (trashMode && parent === "/") {
        where.push(TRASH_ROOT_CONDITION);
      } else {
        where.push(parentCondition(parent, "parent_id", add));
        if (trashMode) where.push(TRASH_FOLDER_CONDITION);
      }
    }
    const { rows } = await query<FolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM folders WHERE ${where.join(" AND ")}
        ORDER BY ${folderOrder(sortBy)}`,
      params
    );
    return toFolderDocs(rows);
  };

  /**
   * Folders the client may move items into: not in the trash, and neither
   * one of folderIDs nor below one. Without a search, the children of
   * `parent`; with one, matching folders anywhere.
   */
  getMoveFolderList = async (
    userID: string,
    parent = "/",
    search?: string,
    folderIDs?: string[]
  ) => {
    const excluded = (Array.isArray(folderIDs) ? folderIDs : []).filter(
      (id): id is string => typeof id === "string"
    );
    const params: unknown[] = [userID, validIds(excluded)];
    const where = ["f.owner_id = $1", "NOT f.trashed", "f.id NOT IN (SELECT id FROM subtree)"];
    if (search && search !== "") {
      params.push(likeContains(requestString(search)));
      where.push(`mydrive_search_key(f.name) LIKE mydrive_search_key($${params.length})`);
    } else {
      where.push(
        parentCondition(parent, "f.parent_id", (value) => {
          params.push(value);
          return `$${params.length}`;
        })
      );
    }
    const { rows } = await query<FolderRow>(
      `WITH RECURSIVE ${subtreeCTE("$1", "$2")}
       SELECT ${FOLDER_COLUMNS.replace(/(\w+)/g, "f.$1")} FROM folders f
        WHERE ${where.join(" AND ")}
        ORDER BY f.created_at DESC, f.id DESC`,
      params
    );
    return toFolderDocs(rows);
  };

  /** Every folder below folderID, at any depth and in any trash state. */
  getDescendantFolders = async (userID: string, folderID: string) =>
    this.getDescendantFoldersOfMany(userID, [folderID]);

  /** Every folder below any of folderIDs, at any depth. */
  getDescendantFoldersOfMany = async (userID: string, folderIDs: string[]) => {
    if (!folderIDs.length) return [];
    const { rows } = await query<FolderRow>(
      `WITH RECURSIVE ${subtreeCTE("$1", "$2")}
       SELECT ${FOLDER_COLUMNS} FROM folders
        WHERE owner_id = $1 AND id IN (SELECT id FROM subtree)
          AND id <> ALL($2::text[])
        ORDER BY id`,
      [userID, validIds(folderIDs)]
    );
    return toFolderDocs(rows);
  };

  getTrashedFolders = async (userID: string) => {
    const { rows } = await query<FolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM folders WHERE owner_id = $1 AND trashed ORDER BY id`,
      [userID]
    );
    return toFolderDocs(rows);
  };

  /** True when any of the given folders is in the trash. */
  anyTrashed = async (userID: string, folderIDs: string[]) => {
    const ids = validIds(folderIDs);
    if (!ids.length) return false;
    const { rows } = await query(
      `SELECT 1 FROM folders WHERE owner_id = $1 AND id = ANY($2::text[]) AND trashed LIMIT 1`,
      [userID, ids]
    );
    return rows.length > 0;
  };

  /** Whether folderID is startID or one of startID's ancestors. */
  isAncestorOrSelf = async (userID: string, folderID: string, startID: string) => {
    const chain = (await folderChains([startID])).get(startID) ?? [];
    return chain.includes(folderID);
  };

  /**
   * How many levels the subtree of folderID spans (1 for a folder without
   * sub-folders), counting at most `limit` levels. Folders in the trash
   * count too: they go back to their place when restored.
   */
  subtreeHeight = async (userID: string, folderID: string, limit: number) => {
    const { rows } = await query<{ height: number | null }>(
      `WITH RECURSIVE sub (id, level) AS (
         SELECT id, 1 FROM folders WHERE owner_id = $1 AND id = $2
         UNION ALL
         SELECT c.id, s.level + 1 FROM sub s CROSS JOIN LATERAL (
           SELECT f.id FROM folders f
            WHERE f.owner_id = $1 AND f.parent_id = s.id OFFSET 0
         ) c
          WHERE s.level < $3
       )
       SELECT max(level) AS height FROM sub`,
      [userID, folderID, limit]
    );
    return rows[0]?.height ?? 0;
  };

  getFoldersByIDs = async (userID: string, folderIDs: unknown[]) => {
    const ids = validIds(folderIDs);
    if (!ids.length) return [];
    const { rows } = await query<FolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM folders WHERE owner_id = $1 AND id = ANY($2::text[])`,
      [userID, ids]
    );
    return toFolderDocs(rows);
  };

  getClaimedIDs = async (userID: string, claimID: string) => {
    const { rows } = await query<{ id: string }>(
      "SELECT id FROM folders WHERE owner_id = $1 AND deleting = $2 ORDER BY id",
      [userID, claimID]
    );
    return rows.map((row) => row.id);
  };

  // UPDATE

  renameFolder = async (folderID: unknown, userID: string, title: string) => {
    const id = parseId(folderID);
    if (!id) return null;
    if (!validFolderName(title)) {
      throw new Error(
        "Name is required and length must be greater than 0 and 256 characters max"
      );
    }
    const { rows } = await query<FolderRow>(
      `UPDATE folders SET name = $3, updated_at = now()
        WHERE id = $1 AND owner_id = $2 RETURNING ${FOLDER_COLUMNS}`,
      [id, userID, title]
    );
    return oneFolder(rows);
  };

  /**
   * Moves the folder to the trash as a top-level trash item and every
   * folder below it that is not already in the trash along with it.
   */
  trashFolderTree = async (folderID: string, userID: string, date: Date) => {
    await query(
      `UPDATE folders SET trashed = true, trashed_at = $3, trashed_with = NULL, updated_at = now()
        WHERE id = $1 AND owner_id = $2`,
      [folderID, userID, date]
    );
    await query(
      `WITH RECURSIVE ${subtreeCTE("$2", "ARRAY[$1]")}
       UPDATE folders SET trashed = true, trashed_at = $3, trashed_with = $1, updated_at = now()
        WHERE owner_id = $2 AND id IN (SELECT id FROM subtree) AND id <> $1 AND NOT trashed`,
      [folderID, userID, date]
    );
  };

  /** Takes one folder out of the trash unless it is being deleted for good. */
  restoreFolder = async (folderID: string, userID: string) => {
    const result = await query(
      `UPDATE folders SET trashed = false, trashed_at = NULL, trashed_with = NULL, updated_at = now()
        WHERE id = $1 AND owner_id = $2 AND deleting IS NULL`,
      [folderID, userID]
    );
    return { matchedCount: result.rowCount ?? 0 };
  };

  /**
   * Takes out of the trash the folders below folderID that went there in
   * the same trash operation as it (trashed_with = operationID: folderID
   * itself when it was trashed directly, or the ancestor it was trashed
   * with). For a folder trashed by myDrive 4.0.x (no trashed_at), that is
   * every trashed folder below it that carries no trash record of its own.
   */
  restoreFoldersTrashedWith = async (
    folderID: string,
    userID: string,
    legacy: boolean,
    operationID: string = folderID
  ) => {
    await query(
      `WITH RECURSIVE ${subtreeCTE("$2", "ARRAY[$1]")}
       UPDATE folders SET trashed = false, trashed_at = NULL, trashed_with = NULL, updated_at = now()
        WHERE owner_id = $2 AND id IN (SELECT id FROM subtree) AND id <> $1
          AND trashed AND deleting IS NULL
          AND ${legacy ? "trashed_at IS NULL" : "trashed_with = $3"}`,
      legacy ? [folderID, userID] : [folderID, userID, operationID]
    );
  };

  /** Puts the folder under a new parent (NULL = the root). */
  setParent = async (folderID: string, userID: string, parentID: string | null) => {
    await query(
      `UPDATE folders SET parent_id = $3, updated_at = now()
        WHERE id = $1 AND owner_id = $2 AND parent_id IS DISTINCT FROM $3`,
      [folderID, userID, parentID]
    );
  };

  /** Claims folders for deletion (see StorageService). */
  claimForDeletion = async (userID: string, folderIDs: string[], claimID: string) => {
    if (!folderIDs.length) return;
    await query(
      `UPDATE folders SET deleting = $3 WHERE owner_id = $1 AND id = ANY($2::text[])`,
      [userID, folderIDs, claimID]
    );
  };

  releaseClaims = async (userID: string, claimID: string) => {
    await query(
      "UPDATE folders SET deleting = NULL WHERE owner_id = $1 AND deleting = $2",
      [userID, claimID]
    );
  };

  /** Removes the given folders that are still claimed with claimID. */
  deleteClaimed = async (userID: string, claimID: string, folderIDs: string[]) => {
    if (!folderIDs.length) return 0;
    const result = await query(
      `DELETE FROM folders WHERE owner_id = $1 AND deleting = $2 AND id = ANY($3::text[])`,
      [userID, claimID, folderIDs]
    );
    return result.rowCount ?? 0;
  };

  // CREATE

  createFolder = async (folderData: {
    name: string;
    /** "/" or a folder id. */
    parent: string;
    owner: string;
  }) => {
    if (!validFolderName(folderData.name)) {
      throw new Error(
        "Name is required and length must be greater than 0 and 256 characters max"
      );
    }
    const { rows } = await query<FolderRow>(
      `INSERT INTO folders (id, owner_id, parent_id, name, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $5)
       RETURNING ${FOLDER_COLUMNS}`,
      [
        newId(),
        folderData.owner,
        folderData.parent === "/" ? null : folderData.parent,
        folderData.name,
        new Date(),
      ]
    );
    return (await oneFolder(rows))!;
  };
}

export default FolderDB;
