/**
 * Serializes changes to one user's folder tree and trash.
 *
 * Operations that read the tree, decide, and then write (move a folder
 * after checking it is not moved into itself, upload into a folder after
 * checking it is not in the trash, delete what is in the trash, restore
 * from it, ...) run one at a time per user, so no other such operation of
 * the same user can change what was checked before the write. Operations of
 * different users run in parallel.
 *
 * SCOPE: this lock lives in this server process. It does not coordinate
 * several server processes sharing one database; there, the conditional
 * database writes in the services (deletion claims, the move guard in
 * FolderService) are what prevents the worst outcomes (see the comments
 * there for what they do and do not cover).
 *
 * The lock is not reentrant: code running under it must call the unlocked
 * variants of other locked operations.
 */
const tails = new Map<string, Promise<void>>();

export const withUserLock = async <T>(
  userID: string | { toString(): string },
  fn: () => Promise<T>
): Promise<T> => {
  const key = String(userID);
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  tails.set(key, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
};

export default withUserLock;
