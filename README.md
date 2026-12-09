# ![MyDrive Homepage](docs/screenshots/my-drive-grid.png)


<div align="center">
  <a href="https://github.com/subnub/myDrive/stargazers"><img alt="GitHub Repo stars" src="https://img.shields.io/github/stars/subnub/myDrive?label=myDrive"></a>
  <a href="https://github.com/subnub/myDrive/issues"><img alt="Issues" src="https://img.shields.io/github/issues/subnub/myDrive" /></a>
  <a href="https://github.com/subnub/myDrive/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/subnub/myDrive"></a>
  <a href="https://github.com/subnub/myDrive/graphs/contributors"><img alt="Contributors" src="https://img.shields.io/github/contributors/subnub/myDrive" /></a>
</div>

<div align="center">
  <h1>☁️ MyDrive</h1>
  <strong>Open Source cloud file storage server (Similar To Google Drive)</strong>
  <p>Host myDrive on your own server or trusted platform and then access myDrive through your web browser. MyDrive uses PostgreSQL to store file/folder metadata, and supports multiple places to store the encrypted file data, such as Amazon S3, or the Filesystem.</p>

  <a href="https://mydrive-storage.com/">Website</a>
  <span> | </span>
  <a href="http://143.244.181.219:3000/">Live demo</a>
</div>

## 🔍 Index

- [Features](#features)
- [Tech stack](#tech-stack)
- [Running](#running)
  - [Docker](#docker)
  - [Non-Docker](#non-docker)
- [Common installation issues](#common-installation-issues)
- [Screenshots](#screenshots)
- [Video](#video)
- [Live demo](#live-demo)
- [Feature requests/bug reports](#bugs)
- [Updating from a previous version of myDrive](#updating)
- [Backups](#backups)
- [Known issues and future improvments](#known-issues)

<span id="features"></span>

## ⭐️ Features

- Upload Files
- Download Files
- Upload Folders
- Download Folders (Automatically converts to zip)
- Multiple DB Support (Amazon S3, Filesystem)
- Photo, Video Viewer and Media Gallery
- Generated Photo And Video Thumbnails
- File Sharing
- PWA Support
- AES256 Encryption
- Service Worker
- Mobile Support
- Docker
- Email Verification
- JWT (Access and Refresh Tokens)

<span id="tech-stack"></span>

## 👨‍🔬 Tech Stack

- React 19 and TypeScript
- Vite 8
- Tailwind CSS 4 and Sass
- TanStack Query 5, React Router 7 and Redux Toolkit
- Material Symbols icons, Figtree and Roboto fonts (self-hosted)
- Node.js, Express and PostgreSQL
- Jest

<span id="running"></span>

## Running

<span id="docker"></span>

### 🐳 Docker

> [!IMPORTANT]
> Requirements
> - Docker
> - PostgreSQL 16 or newer (comes with `docker-compose.yml`)

#### **Docker Compose**

1. Make folder for docker-compose.yml and env file.
2. Copy [`docker-compose.yml`](./docker-compose.yml) and [`.env.example`](./.env.example) to your directory.
3. Rename `.env.example` to `.env` and fill in / change the values. Set `POSTGRES_PASSWORD` to a long random string (for example the output of `openssl rand -hex 24`): the `postgres` service creates the database with it and myDrive connects with it; `docker compose` refuses to start without it. The container reads its configuration only from the environment (`env_file` / `environment` in the compose file, `--env-file` / `-e` with `docker run`); an env file under `backend/config/` is not copied into locally built images. Behind a reverse proxy, see the upgrade note on `TRUST_PROXY` below.
4. Run the following command:

```sh
docker compose up -d
```
5. Access the app at `http://localhost:3000` 

---

#### **Docker Run**

1. Pull the image

```sh
docker pull kylehoell/mydrive:latest
```

2. Run the image

Using `.env` file. Copy the `.env.example` file and fill in the values.

```sh
docker run -d \
  -p 3000:3000 \
  --env-file ./.env \
  -v /path/example/mydrive/data/:/data/ \
  -v /path/example/mydrive/temp/:/temp/ \
  --name mydrive \
  kylehoell/mydrive:latest
```

Or directly pass in the environment variables

```sh
docker run -d \
  -p 3000:3000 \
  -e DATABASE_URL=postgresql://mydrive:password@db.example.com:5432/mydrive \
  -e DB_TYPE=fs \
  -e PASSWORD_ACCESS=secretaccesspassword \
  -e PASSWORD_REFRESH=secretrefreshpassword \
  -e PASSWORD_COOKIE=secretcookiepassword \
  -e KEY=encryptionkey \
  -e VIDEO_THUMBNAILS_ENABLED=true \
  -e TEMP_VIDEO_THUMBNAIL_LIMIT=5000000000 \
  -v /path/example/mydrive/data/:/data/ \
  -v /path/example/mydrive/temp/:/temp/ \
  --name mydrive \
  kylehoell/mydrive:latest
```

3. Access the app at `http://localhost:3000`

<span id="non-docker"></span>

### 💻 Non - Docker

> [!IMPORTANT]
> Requirements
> - Node.js 22.12 or newer
> - PostgreSQL 16 or newer, with ICU support and the `pg_trgm` extension (both are part of the official packages and images). The database user must own the database: myDrive creates and updates its tables when it starts.
> - FFMPEG (Optional, used for video thumbnails)
> - build-essential package (If using linux)

1. Install dependencies

```sh
npm install
```

2. Create Environment Variables

You can find enviroment variable examples under: <br />  
[`backend/config`](backend/config) -> Backend Enviroment Variables  
[`src/config`](src/config) -> Frontend Enviroment Variables

Simply remove the .example from the end of the filename, and fill in the values. The backend connects to PostgreSQL with `DATABASE_URL` (or the standard `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` variables).

TLS to the database is set with `DATABASE_SSL`: `true` (also `1`, `yes`, `on`, `require`, `verify-full`) encrypts and verifies the server certificate against the system CAs, or against `DATABASE_SSL_CA` (a PEM file) for a private CA; `no-verify` encrypts without checking the certificate (only on a trusted network); empty or `false` means no TLS. Any other value stops the server at startup rather than connecting without TLS. Note that `require` verifies the certificate here, unlike libpq's `sslmode=require`. TLS can instead be set in the URL (`?sslmode=verify-full&sslrootcert=/path/ca.pem`, as node-postgres reads it); then leave `DATABASE_SSL` empty, since the URL's setting would override it and setting both is refused.

Time limits of the database connections, in seconds (`0` turns one off): `DATABASE_CONNECT_TIMEOUT_SECONDS` (opening a connection, default 10), `DATABASE_STATEMENT_TIMEOUT_SECONDS` (one statement, default 300), `DATABASE_LOCK_TIMEOUT_SECONDS` (waiting for a lock, e.g. behind another operation on the same user's folders, default 60) and `DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS` (default 60). A request that runs into one fails with a server error and the server keeps running; schema migrations and the import tool are not limited by them.  
> Note: In most cases you will only have to change FE enviroment variables for development purposes.

3. Run the build command

```sh
npm run build
```

4. Start the server

```sh
npm run start
```

At startup the server waits for PostgreSQL (up to `DATABASE_WAIT_SECONDS`, default 120, logging each attempt), applies any pending schema migrations (`backend/db/migrations`), and only then accepts requests. Several server processes may start at once: the migrations are applied once, under a lock.

On `SIGTERM` (e.g. `docker stop`) or `SIGINT` (Ctrl+C) the server stops accepting connections, lets the requests in progress finish for up to `SHUTDOWN_TIMEOUT_SECONDS` (default 8, below the 10 seconds Docker waits before it kills a container), closes its database connections and exits.

#### Reverse proxy, CORS and rate limits

These settings are read at startup from the same env file (all optional):

- `TRUST_PROXY`: set it when myDrive runs behind a reverse proxy (usually `TRUST_PROXY=1`, the number of proxies in front of it). Clients' addresses are then read from `X-Forwarded-For`. Leave it empty when clients connect directly; otherwise anyone could pick their own address by sending that header.

> [!IMPORTANT]
> **Upgrade note for installations behind a reverse proxy** (nginx, Traefik, Caddy, a load balancer): this version limits failed logins and other sensitive requests per client address. Set `TRUST_PROXY` (usually `TRUST_PROXY=1`). Without it, every client appears to have the proxy's address and all of them share one budget, so ten failed logins by anyone block every login for 15 minutes. The server logs a warning the first time a proxied request (one with `X-Forwarded-For`) arrives while `TRUST_PROXY` is not set. Do not use `TRUST_PROXY=true`: it believes `X-Forwarded-For` from anyone, so clients can choose the address they are counted by (the server warns about this at startup).
- `CORS_ORIGINS`: the web app is served by myDrive itself (and through the Vite proxy by `npm run dev`), so cross-origin API requests are refused by default. List other origins, comma-separated, only if you host the frontend elsewhere.
- `RATE_LIMIT_*`: per-client limits on sign-in failures (10 per 15 minutes), account creation (10 per hour), password reset and email verification (20 per hour), session refresh (300 per 15 minutes) and public link requests (300 per 15 minutes). Each `RATE_LIMIT_<NAME>` overrides one number; `RATE_LIMIT_ENABLED=false` turns them off. Counters are kept in memory, per server process.

See [`.env.example`](./.env.example) for details.

#### Development

`npm run dev` starts everything needed to work on myDrive locally: a development PostgreSQL (stored in `.local-data/postgres`, listening on 127.0.0.1:5433, no separate install needed; it uses the binaries of the `embedded-postgres` dev dependency), the backend on port 3000 with the TypeScript compiler in watch mode, and the Vite dev server on port 5173 with hot reload. Copy `backend/config/.env.development.example` to `backend/config/.env.development` first (its `DATABASE_URL` points at that database), then open http://localhost:5173.

```sh
npm run dev
```

Other useful scripts: `npm run typecheck`, `npm run lint`, `npm test` and `npm run generate:icons` (regenerates the icon set in `src/components/ui/Icon/paths.ts`).

#### Testing

```sh
npm test               # compiles the backend (and the frontend if dist-frontend is missing), then runs the suite
npm run test:coverage  # the same with a coverage report in coverage/
npm run typecheck:backend
npm run lint:backend   # ESLint for backend/, tests/ and serverUtils/
```

The tests run the real backend app over HTTP against a real PostgreSQL server, a temporary storage directory and, for the S3 path, an in-process S3-compatible server. They need no env file: each test file generates its own throwaway secrets, and rate limits are off except in `tests/integration/rate-limit.test.js` and `tests/integration/cors-and-proxy.test.js`. Tests marked `test.failing` document known bugs and start failing (as a reminder to drop the marker) once the bug is fixed. `tests/fixtures/stored-data-v4` holds data written by myDrive 4.0.2; the tests load it through the 4.x import tool and prove that existing installations' data still opens, and the fixtures must never be regenerated to make a failing test pass.

`npm test` starts its own throwaway PostgreSQL server (a temporary data directory, a free port on 127.0.0.1) from the binaries that `npm install` puts in place with the `embedded-postgres` dev dependency, and gives every test file its own database. Nothing needs to be installed or configured, locally or in CI. PostgreSQL refuses to run as root: when the tests run as root (for example in a container), the server is started as the system user `postgres` (or the user named in `MYDRIVE_TEST_PG_USER`), which must exist (`useradd postgres`). Instead of the embedded binaries, `MYDRIVE_TEST_PG_BIN` can name a directory with `initdb` and `postgres`, or `MYDRIVE_TEST_DATABASE_URL` an existing server on which the tests may create and drop databases.

<span id="common-installation-issues"></span>

#### Possible installation issues

Make issue

```sh
npm error gyp ERR! stack Error: not found: make
```

This is because you do not have the build essentials installed which is required for Linux. You can install them by running the following command:

```sh
sudo apt-get install build-essential
```

Memory issue

```sh
Aborted (core dumped)
```

When running the `npm run build` command it may take more memory than node allows by default. You will get the above error in such a case. To fix this, you can run the following command instead when building:

```sh
NODE_OPTIONS="--max-old-space-size=4096" npm run build
```

You can read more about this issue [here](https://stackoverflow.com/questions/38558989/node-js-heap-out-of-memory).

<span id="docker"></span>

<span id="screenshots"></span>

## 📸 Screenshots

My Drive (grid and list, light and dark)
![My Drive grid](docs/screenshots/my-drive-grid.png)
![My Drive list](docs/screenshots/my-drive-list.png)
![My Drive list, dark theme](docs/screenshots/my-drive-list-dark.png)

Home
![Home](docs/screenshots/home.png)

Folders and breadcrumbs
![Folder with breadcrumbs](docs/screenshots/folder-breadcrumbs.png)

Upload files
![New menu](docs/screenshots/new-menu.png)
![Upload panel](docs/screenshots/upload-panel.png)

Multi-select
![Multi-select](docs/screenshots/multi-select.png)

Context menu
![Context menu](docs/screenshots/context-menu.png)

Details panel
![Details panel](docs/screenshots/details-panel.png)

Search For Files/Folders
![Search](docs/screenshots/search-suggestions.png)

Share Files
![Share](docs/screenshots/share-dialog.png)

Move File/Folders
![Move](docs/screenshots/move-dialog.png)

Rename
![Rename](docs/screenshots/rename-dialog.png)

Image Viewer
![Image Viewer](docs/screenshots/image-preview.png)

Files without a preview
![No preview](docs/screenshots/no-preview.png)

Media Gallery
![Media gallery](docs/screenshots/media-gallery.png)

Storage
![Storage](docs/screenshots/storage.png)

Trash
![Trash](docs/screenshots/trash.png)

Settings
![Settings, appearance](docs/screenshots/settings-appearance-dark.png)

Sign in
![Sign in](docs/screenshots/sign-in.png)

Download Files (public link)
![Public download](docs/screenshots/public-download.png)

Mobile
<p>
  <img src="docs/screenshots/mobile-list.png" width="200" alt="Mobile list" />
  <img src="docs/screenshots/mobile-drawer.png" width="200" alt="Mobile drawer" />
  <img src="docs/screenshots/mobile-context-sheet-dark.png" width="200" alt="Mobile item menu" />
  <img src="docs/screenshots/mobile-viewer-dark.png" width="200" alt="Mobile viewer" />
</p>

<span id="video"></span>

## 🎥 Video

I created a short YouTube video, showing off myDrives design and features:

[![myDrive 4 (open source Google Drive alternative) - UI and feature overview
](https://github.com/subnub/myDrive/blob/master/github_images/youtube-video.jpeg?raw=true)](https://www.youtube.com/watch?v=IqmTvAFBszg "myDrive 4 (open source Google Drive alternative) - UI and feature overview
")

<span id="live-demo"></span>

## 🕹️ Live demo

[Demo](http://143.244.181.219:3000/)

Note: Creating, deleting and other features are disabled in the demo. Also the service worker is not enabled in the demo, images thumbnails are not cached because of this.

Also this is just a 512mb RAM droplet go easy on her.

<span id="bugs"></span>

## 👾 Bug reports and feature requests

Please only open issues for actual bugs, feature requests or discussions should happen in Discussions or via my email.

Contact Email: kyle.hoell@gmail.com

<span id="updating"></span>

## ⬆️ Updating from a previous version of myDrive

### From myDrive 4.x (MongoDB)

This version keeps the file and folder metadata, accounts and sessions in PostgreSQL instead of MongoDB. The stored files (on disk or in S3) stay where they are and are not re-encrypted; the import copies the metadata once, keeping every id, password hash, wrapped key, IV and storage path as it is, so files still decrypt, users stay signed in and public links keep working. Keep the same `KEY`, `PASSWORD_ACCESS`, `PASSWORD_REFRESH`, `PASSWORD_COOKIE`, `DB_TYPE`, `FS_DIRECTORY` and S3 settings: without the same `KEY` no file can be decrypted.

> [!IMPORTANT]
> No longer supported: `DB_TYPE=mongo` (file data stored in MongoDB GridFS) and Amazon DocumentDB (`USE_DOCUMENT_DB`, `DOCUMENT_DB_BUNDLE`). Files stored in GridFS are reported by the import and cannot be carried over. `MONGODB_URL` is only read by the import tool.

1. Back up the MongoDB database (`mongodump`) and the data directory or bucket.
2. Stop myDrive 4.x (`docker compose stop app`) and leave MongoDB running. The import must not run while the old server is still changing the data.
3. Replace `docker-compose.yml` with the new one, and add `POSTGRES_PASSWORD` to `.env` (see [`.env.example`](./.env.example)). Until the import is verified, keep the `mongo` service (and its `db-data` volume) from your old compose file in the new one, so the import can reach it.
4. Check what will be imported (writes nothing):

```sh
docker compose up -d postgres
docker compose run --rm app npm run import:mongo -- --dry-run \
  --mongo-url "mongodb://username:password@mongo:27017/mydrive?authSource=admin"
```

5. Import, then compare the two databases record by record:

```sh
docker compose run --rm app npm run import:mongo -- \
  --mongo-url "mongodb://username:password@mongo:27017/mydrive?authSource=admin"
docker compose run --rm app npm run import:mongo -- --verify \
  --mongo-url "mongodb://username:password@mongo:27017/mydrive?authSource=admin"
```

6. Start myDrive: `docker compose up -d`. Once everything works, remove the `mongo` service (and later its volume).

Without Docker: run `npm run build`, set `DATABASE_URL` in `backend/config/.env.production`, and use `npm run import:mongo -- --mongo-url ...` (it also reads `MONGODB_URL` from the env file when `--mongo-url` is not given).

What the import does:

- It creates the tables, then writes everything in one transaction, into an empty database only. If it fails, nothing is written; it refuses to run again on a database that already holds data (use `--verify` to compare).
- Records that cannot be imported (files without data location, i.e. in GridFS, or without IV; items of users that no longer exist; invalid names; two accounts with the same email) are listed and stop the import. `--skip-invalid` imports everything else and lists what was left out.
- What it repairs, it lists: items whose parent folder no longer exists, and folders that are inside themselves, are moved to the root; deletions that were interrupted are reset (the items stay in the trash and can be deleted again); thumbnail references to thumbnails that no longer exist are dropped; email addresses are stored lowercased.
- `--report <file>` writes every finding to a JSON file. `--verify` compares every user, session, folder, file and thumbnail and exits with code 1 on any difference (after the server has been used, new sessions and changes are of course differences). When there is no difference but the source holds records that cannot be imported (left out with `--skip-invalid`), it lists them and exits with code 3: PostgreSQL then holds everything that can be imported, not everything MongoDB holds. Exit code 0 means PostgreSQL holds exactly the MongoDB data.
- After writing, the import updates the table statistics (`ANALYZE`). If only that fails, the data is imported and complete; the import says so with a warning (run `ANALYZE` later, or let PostgreSQL's autovacuum do it).
- Folders imported from 4.x may be nested deeper than this version allows for new folders (100 levels). They are kept as they are and can be opened, moved up, trashed, restored and deleted; only new folders, moves and uploads that would go deeper than 100 levels are refused.
- Items trashed by myDrive 4.0.x keep their old trash behaviour, as in 4.x.

#### Maintenance scripts

The MongoDB maintenance scripts that were in `serverUtils` (backup, restore, temporary backup collections, index creation, clean-up, token removal, server setup, changing the encryption password) are gone, as they worked on the MongoDB collections. What replaces them:

- Backup and restore (`backupDatabase.js`, `restoreDatabase.js`, `createTempDirectory.js`, `restoreFromTempDirectory.js`, `deleteTempDatabase.js`): `pg_dump` and `pg_restore`, see [Backups](#backups).
- Indexes (`createIndexes.js`): created and updated by the schema migrations when the server starts.
- Server setup (`setupServer.js`): copy the env example files (see above) and fill them in.
- Removing everyone's sessions (`removeTokens.js`): change `PASSWORD_REFRESH` (and `PASSWORD_ACCESS`), which logs every user out; a user can end their own sessions with "Sign out of all devices" in the settings or with a password change.

The other scripts (`changeEncryptionPassword.js`, `cleanDatabase.js`, `createThumbnailBuffer.js`, `removeOldPersonalData.js`, `removeOldSubscriptionData.js`, `deleteDatabase.js`) have no replacement. `npm run create-video-thumbnails` is still available (see below).

### From myDrive 3

Upgrade to myDrive 4.0.x first and run its `npm run migrate-to-mydrive4` script there, then follow the steps above.

### Video thumbnails

If you are updating from myDrive 3, or if you did not have video thumbnails enabled and would like to enable them now you can do so by running the following command:<br />
Note: Make sure you have video thumbnails enabled in your env variables and FFMPEG installed.

```sh
npm run create-video-thumbnails
```

<span id="backups"></span>

## 💾 Backups

Back up the PostgreSQL database together with the stored files (the data volume or directory, or the S3 bucket), and keep `KEY` somewhere safe: the files cannot be decrypted without it.

```sh
# Back up (custom format, compressed):
docker compose exec -T postgres pg_dump -U mydrive -Fc mydrive > mydrive-$(date +%F).dump

# Restore into the (stopped) installation:
docker compose stop app
docker compose exec -T postgres pg_restore -U mydrive -d mydrive --clean --if-exists < mydrive-2025-01-01.dump
docker compose start app
```

Without Docker, use `pg_dump` / `pg_restore` with the same connection settings as the server.

<span id="known-issues"></span>

## 🔮 Known issues and future improvments

#### Issues

- Video streaming does not always work, especially on Safari.
- PWA downloads does not work on iOS (This may be a current iOS limitation and not a myDrive issue).
- Upload folder will sometimes fail on complex folder structures.
- Generating video thumbnails with the default method will often fail, requiring the whole file to be downloaded to temporary storage and then the thumbnail generated from that.

#### Future improvments

- OIDC Support (Top priority)
- Option to disable encryption
- File sync from a local device
- Dark mode
- Enhance service worker, currently only caches thumbnails. This includes potentially adding offline support.
- Typescript type cleanup
- Better error handling
- Logging
- More test coverage (currently only basic backend tests)
- Some tailwind classes still need some slight tweaking
