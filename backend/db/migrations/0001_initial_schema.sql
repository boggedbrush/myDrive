-- myDrive schema, version 1.
--
-- Ids are the 24-character lowercase hex strings myDrive has always used
-- (MongoDB ObjectIds in 4.x): they appear in URLs, in signed tokens that are
-- already out in the world (sessions, public links without expiry, emailed
-- links) and in data imported from 4.x, so they keep that exact form.
--
-- The folder tree is stored as an adjacency list: every folder and file
-- points at its parent folder (NULL = the root, "/" in the API). Ancestor
-- lists (the API's parentList) are derived when a response needs them, so
-- moving a folder rewrites one row, not its whole subtree.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Case-insensitive, accent-sensitive ordering of file names (ICU, level 2):
-- the ordering MongoDB gave with collation { locale: "en", strength: 2 }.
CREATE COLLATION IF NOT EXISTS mydrive_name_ci (
  provider = icu, locale = 'en-u-ks-level2', deterministic = false
);
-- Unicode case mapping for search, independent of the database's locale.
CREATE COLLATION IF NOT EXISTS mydrive_unicode (provider = icu, locale = 'und');

CREATE DOMAIN object_id AS text COLLATE "C"
  CHECK (VALUE ~ '^[0-9a-f]{24}$');

-- Search key of a name: case-insensitive matching as the "i" flag of a
-- MongoDB regular expression did (Unicode simple case folding). lower() is
-- full lowercasing, which differs from folding in two places that are
-- evened out here: U+0130 (capital I with dot) only matches itself, and
-- final sigma matches sigma.
CREATE FUNCTION mydrive_search_key(value text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN replace(
    lower(replace(value, U&'\0130', U&'\E000') COLLATE mydrive_unicode),
    U&'\03C2', U&'\03C3'
  );

CREATE TABLE users (
  id                     object_id PRIMARY KEY,
  email                  text NOT NULL,
  -- bcrypt hash; the user's data key is wrapped with a hash of this exact
  -- string, so it is stored and moved byte for byte.
  password               text NOT NULL,
  private_key            text,
  public_key             text,
  email_verified         boolean,
  email_token            text,
  password_reset_token   text,
  password_last_modified bigint,
  tokens_valid_after     bigint,
  created_at             timestamptz NOT NULL,
  updated_at             timestamptz NOT NULL
);
CREATE UNIQUE INDEX users_email_key ON users (email);

-- Refresh tokens (one row per issued token; a session is the chain of rows
-- sharing a sid).
CREATE TABLE refresh_tokens (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    object_id NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token      text NOT NULL,
  uuid       text NOT NULL,
  time       bigint NOT NULL,
  -- NULL on tokens issued by myDrive 4.0.x, before sessions had ids.
  sid        text,
  rotated_at bigint
);
CREATE INDEX refresh_tokens_user_sid_idx ON refresh_tokens (user_id, sid);

-- Video streaming tokens.
CREATE TABLE video_tokens (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id object_id NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token   text NOT NULL,
  uuid    text NOT NULL,
  time    bigint NOT NULL,
  sid     text
);
CREATE INDEX video_tokens_user_sid_idx ON video_tokens (user_id, sid);

-- Trash state (folders and files alike):
--   trashed       the item is in the trash
--   trashed_at    when it went there (NULL on items trashed by myDrive 4.0.x)
--   trashed_with  the folder whose trash operation took it there; NULL when
--                 it was trashed itself (a top-level item of the trash)
--   deleting      claim id while it is being deleted for good (its blobs
--                 are removed outside any transaction; restore refuses it)
CREATE TABLE folders (
  id           object_id PRIMARY KEY,
  owner_id     object_id NOT NULL REFERENCES users (id),
  parent_id    object_id,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  trashed      boolean NOT NULL DEFAULT false,
  trashed_at   timestamptz,
  trashed_with object_id,
  deleting     uuid,
  UNIQUE (id, owner_id),
  -- A folder's parent belongs to the same user. When a parent is deleted
  -- for good while something trashed separately below it stays in the
  -- trash, that item is left at the root.
  FOREIGN KEY (parent_id, owner_id) REFERENCES folders (id, owner_id)
    ON DELETE SET NULL (parent_id)
) WITH (fillfactor = 90);
CREATE INDEX folders_owner_parent_idx ON folders (owner_id, parent_id);
CREATE INDEX folders_trashed_idx ON folders (owner_id) WHERE trashed;
CREATE INDEX folders_name_search_idx ON folders
  USING gin (mydrive_search_key(name) gin_trgm_ops);

CREATE TABLE thumbnails (
  id         object_id PRIMARY KEY,
  owner_id   object_id NOT NULL REFERENCES users (id),
  name       text NOT NULL,
  path       text,
  s3_id      text,
  iv         bytea,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX thumbnails_owner_idx ON thumbnails (owner_id);

CREATE TABLE files (
  id              object_id PRIMARY KEY,
  owner_id        object_id NOT NULL REFERENCES users (id),
  parent_id       object_id,
  filename        text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
  length          bigint NOT NULL,
  -- Legacy GridFS field, kept only when imported.
  chunk_size      integer,
  upload_date     timestamptz NOT NULL,
  size            bigint NOT NULL,
  iv              bytea NOT NULL,
  has_thumbnail   boolean NOT NULL DEFAULT false,
  is_video        boolean NOT NULL DEFAULT false,
  thumbnail_id    object_id REFERENCES thumbnails (id) ON DELETE SET NULL,
  link_type       text,
  link            text,
  -- Where the encrypted blob is (filesystem path or S3 key), verbatim.
  file_path       text,
  s3_id           text,
  trashed         boolean NOT NULL DEFAULT false,
  trashed_at      timestamptz,
  trashed_with    object_id,
  -- Set by versions before 4.0 while an upload was in progress; such rows
  -- are not listed.
  processing_file boolean NOT NULL DEFAULT false,
  deleting        uuid,
  FOREIGN KEY (parent_id, owner_id) REFERENCES folders (id, owner_id)
    ON DELETE SET NULL (parent_id)
) WITH (fillfactor = 90);

-- Every file of a folder in any state (subtree operations, foreign key).
CREATE INDEX files_owner_parent_idx ON files (owner_id, parent_id) INCLUDE (length);
-- Folder listings (only what a listing shows: not trashed, not processing).
-- The root has separate indexes: "parent_id IS NULL" cannot provide the
-- sort order from a composite index.
CREATE INDEX files_list_name_idx ON files
  (owner_id, parent_id, filename COLLATE mydrive_name_ci, id)
  WHERE NOT trashed AND NOT processing_file;
CREATE INDEX files_list_date_idx ON files
  (owner_id, parent_id, upload_date DESC, id DESC)
  WHERE NOT trashed AND NOT processing_file;
CREATE INDEX files_root_name_idx ON files
  (owner_id, filename COLLATE mydrive_name_ci, id)
  WHERE parent_id IS NULL AND NOT trashed AND NOT processing_file;
CREATE INDEX files_root_date_idx ON files
  (owner_id, upload_date DESC, id DESC)
  WHERE parent_id IS NULL AND NOT trashed AND NOT processing_file;
-- Recent files (home page) and the media gallery.
CREATE INDEX files_recent_idx ON files (owner_id, upload_date DESC, id DESC)
  WHERE NOT trashed AND NOT processing_file;
CREATE INDEX files_media_idx ON files (owner_id, upload_date DESC, id DESC)
  WHERE has_thumbnail AND NOT trashed AND NOT processing_file;
CREATE INDEX files_trashed_idx ON files (owner_id) WHERE trashed;
CREATE INDEX files_name_search_idx ON files
  USING gin (mydrive_search_key(filename) gin_trgm_ops);
