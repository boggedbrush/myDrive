-- Index on files.thumbnail_id.
--
-- Deleting a thumbnail makes PostgreSQL find the files that reference it
-- (ON DELETE SET NULL of files.thumbnail_id); without an index that is a
-- scan of the whole files table for every thumbnail deleted. Only files
-- with a thumbnail are indexed.
--
-- The other foreign keys already have an index that starts with, or
-- covers, their columns: refresh_tokens and video_tokens (user_id, sid),
-- folders and files (owner_id, parent_id) for both owner_id and
-- (parent_id, owner_id), thumbnails (owner_id).
CREATE INDEX files_thumbnail_idx ON files (thumbnail_id)
  WHERE thumbnail_id IS NOT NULL;
