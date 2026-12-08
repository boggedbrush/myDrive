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
  <p>Host myDrive on your own server or trusted platform and then access myDrive through your web browser. MyDrive uses mongoDB to store file/folder metadata, and supports multiple databases to store the file chunks, such as Amazon S3, or the Filesystem.</p>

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
- Node.js, Express and MongoDB
- Jest

<span id="running"></span>

## Running

<span id="docker"></span>

### 🐳 Docker

> [!IMPORTANT]
> Requirements
> - Docker
> - MongoDB (optional, comes with `docker-compose.yml`)

#### **Docker Compose**

1. Make folder for docker-compose.yml and env file.
2. Copy [`docker-compose.yml`](./docker-compose.yml) and [`.env.example`](./.env.example) to your directory.
3. Rename `.env.example` to `.env` and fill in / change the values. The container reads its configuration only from the environment (`env_file` / `environment` in the compose file, `--env-file` / `-e` with `docker run`); an env file under `backend/config/` is not copied into locally built images. Behind a reverse proxy, see the upgrade note on `TRUST_PROXY` below.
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
  -e MONGODB_URL=mongodb://127.0.0.1:27017/mydrive \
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
> - MongoDB (Unless using a service like Atlas)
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

Simply remove the .example from the end of the filename, and fill in the values.  
> Note: In most cases you will only have to change FE enviroment variables for development purposes.

3. Run the build command

```sh
npm run build
```

4. Start the server

```sh
npm run start
```

#### Reverse proxy, CORS and rate limits

These settings are read at startup from the same env file (all optional):

- `TRUST_PROXY`: set it when myDrive runs behind a reverse proxy (usually `TRUST_PROXY=1`, the number of proxies in front of it). Clients' addresses are then read from `X-Forwarded-For`. Leave it empty when clients connect directly; otherwise anyone could pick their own address by sending that header.

> [!IMPORTANT]
> **Upgrade note for installations behind a reverse proxy** (nginx, Traefik, Caddy, a load balancer): this version limits failed logins and other sensitive requests per client address. Set `TRUST_PROXY` (usually `TRUST_PROXY=1`). Without it, every client appears to have the proxy's address and all of them share one budget, so ten failed logins by anyone block every login for 15 minutes. The server logs a warning the first time a proxied request (one with `X-Forwarded-For`) arrives while `TRUST_PROXY` is not set. Do not use `TRUST_PROXY=true`: it believes `X-Forwarded-For` from anyone, so clients can choose the address they are counted by (the server warns about this at startup).
- `CORS_ORIGINS`: the web app is served by myDrive itself (and through the Vite proxy by `npm run dev`), so cross-origin API requests are refused by default. List other origins, comma-separated, only if you host the frontend elsewhere.
- `RATE_LIMIT_*`: per-client limits on sign-in failures (10 per 15 minutes), account creation (10 per hour), password reset and email verification (20 per hour), session refresh (300 per 15 minutes) and public link requests (300 per 15 minutes). Each `RATE_LIMIT_<NAME>` overrides one number; `RATE_LIMIT_ENABLED=false` turns them off. Counters are kept in memory, per server process.

See [`.env.example`](./.env.example) for details.

#### Development

`npm run dev` starts everything needed to work on myDrive locally: a development MongoDB (stored in `.local-data`, no separate install needed), the backend on port 3000 with the TypeScript compiler in watch mode, and the Vite dev server on port 5173 with hot reload. Copy `backend/config/.env.development.example` to `backend/config/.env.development` first, then open http://localhost:5173.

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

The tests run the real backend app over HTTP against an in-memory MongoDB, a temporary storage directory and, for the S3 path, an in-process S3-compatible server. They need no env file: each test file generates its own throwaway secrets, and rate limits are off except in `tests/integration/rate-limit.test.js` and `tests/integration/cors-and-proxy.test.js`. Tests marked `test.failing` document known bugs and start failing (as a reminder to drop the marker) once the bug is fixed. `tests/fixtures/stored-data-v4` holds data written by myDrive 4.0.2; the tests that load it prove that existing installations' data still opens, and the fixtures must never be regenerated to make a failing test pass.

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

If you are upgrading from myDrive 3 there is some data migration and scripts you must run for myDrive 4 to work properly.

> Run the migration script <br />
> Note: Make sure you have env variables set

```sh
npm run migrate-to-mydrive4
```

Also, if you are updating from myDrive 3, or if you did not have video thumbnails enabled and would like to enable them now you can do so by running the following command:<br />
Note: Make sure you have video thumbnails enabled in your env variables and FFMPEG installed.

```sh
npm run create-video-thumbnails
```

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
- An alternative to using mongoDB
- Dark mode
- Enhance service worker, currently only caches thumbnails. This includes potentially adding offline support.
- Typescript type cleanup
- Better error handling
- Logging
- More test coverage (currently only basic backend tests)
- Some tailwind classes still need some slight tweaking
