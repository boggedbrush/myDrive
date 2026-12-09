import express, { NextFunction, Request, Response } from "express";
import path from "path";
import userRouter from "../express-routers/user-router";
import fileRouter from "../express-routers/file-router";
import folderRouter from "../express-routers/folder-router";
import https from "https";
import fs from "fs";
import { createSecurityHeaders } from "./security-headers";
import busboy from "connect-busboy";
import compression from "compression";
import http from "http";
import cookieParser from "cookie-parser";
import env from "../enviroment/env";
import { middlewareErrorHandler } from "../middleware/utils/middleware-utils";
import rejectOperatorKeys from "../middleware/utils/reject-operator-keys";
import rejectNulCharacters from "../middleware/utils/reject-nul-characters";
import {
  createUntrustedProxyWarning,
  trustProxyStartupWarning,
} from "./proxy-warnings";
import cors from "cors";
// import requestIp from "request-ip";

const app = express();
const publicPath = path.join(__dirname, "..", "..", "dist-frontend");

let server: any;
let serverHttps: any;

if (process.env.SSL === "true") {
  const certPath = env.httpsCrtPath || "certificate.crt"
  const caPath = env.httpsCaPath || "certificate.ca-bundle"
  const keyPath = env.httpsKeyPath || "certificate.key"
  const cert = fs.readFileSync(certPath);
  const ca = fs.readFileSync(caPath);
  const key = fs.readFileSync(keyPath);

  const options = {
    cert,
    ca,
    key,
  };

  serverHttps = https.createServer(options, app);
}

server = http.createServer(app);


// Behind a reverse proxy, TRUST_PROXY tells Express which proxies' headers
// (X-Forwarded-For, X-Forwarded-Proto) to believe; the client address they
// give is what the rate limits count by. Unset = no proxy is trusted.
const parseTrustProxy = (value: string | undefined) => {
  if (!value || value === "false") return false;
  if (value === "true") return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};
const trustProxy = parseTrustProxy(env.trustProxy);
app.set("trust proxy", trustProxy);
const trustProxyWarning = trustProxyStartupWarning(env.trustProxy);
if (trustProxyWarning) console.warn(trustProxyWarning);
app.use(createUntrustedProxyWarning(trustProxy));

// Express 5 parses query strings with the "simple" parser by default; the
// API relies on the nested/array syntax of the "extended" (qs) one, e.g.
// folderIDs[]=a&folderIDs[]=b.
app.set("query parser", "extended");

// The web app is served from this server's own origin (and through the
// Vite proxy in development), so no CORS headers are sent by default.
// CORS_ORIGINS lists other origins (comma-separated) that may call the API
// with the user's cookies, for a frontend hosted elsewhere.
const corsOrigins = (env.corsOrigins || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);
if (corsOrigins.length) {
  app.use(cors({ origin: corsOrigins, credentials: true }));
}
app.use(cookieParser(env.passwordCookie));
app.use(createSecurityHeaders(publicPath));
app.use(compression());
// JSON bodies are capped at express.json()'s default of 100kb (a larger one
// is answered with 413 by the error handler).
app.use(express.json());
app.use(express.static(publicPath, { index: false }));
app.use(
  express.urlencoded({
    limit: "50mb",
    extended: true,
    parameterLimit: 50000,
  })
);
// Express 4 always gave handlers an object in req.body, even for requests
// without a body (or a multipart one); Express 5 leaves it undefined.
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.body === undefined) req.body = {};
  next();
});
// Keys like "$ne" in a JSON body or query string are refused (see there).
app.use(rejectOperatorKeys);
// So are NUL characters, which PostgreSQL text cannot hold (see there).
app.use(rejectNulCharacters);
// app.use(requestIp.mw());

app.use(
  busboy({
    highWaterMark: 2 * 1024 * 1024,
    // Browsers send file names as UTF-8 in multipart headers.
    defParamCharset: "utf8",
  })
);

app.use(userRouter, fileRouter, folderRouter);

// Unknown API paths get a JSON 404 (never the web app's index.html).
app.use(
  ["/user-service", "/file-service", "/folder-service"],
  (_req: Request, res: Response) => {
    res.status(404).json({ error: "Not Found" });
  }
);

app.use(middlewareErrorHandler);

//const nodeMode = process.env.NODE_ENV ? "Production" : "Development/Testing";

//console.log("Node Enviroment Mode:", nodeMode);

if (process.env.NODE_ENV === "production") {
  app.get("/{*splat}", (_: Request, res: Response) => {
    res.sendFile(path.join(publicPath, "index.html"));
  });
}

export default { server, serverHttps };
