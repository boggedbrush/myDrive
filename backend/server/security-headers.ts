import crypto from "crypto";
import fs from "fs";
import path from "path";
import helmet from "helmet";

// The built web app has one inline script in index.html (it applies the saved
// theme before first paint). Its sha256 is computed from the built file when
// the server starts, so the policy needs no 'unsafe-inline' for scripts and
// follows whatever the build produced.
const getInlineScriptHashes = (publicPath: string) => {
  let html: string;
  try {
    html = fs.readFileSync(path.join(publicPath, "index.html"), "utf8");
  } catch {
    return [];
  }

  const hashes: string[] = [];
  const inlineScript = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(inlineScript)) {
    if (!match[1].trim()) continue;
    const digest = crypto
      .createHash("sha256")
      .update(match[1], "utf8")
      .digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
};

/**
 * Security headers (helmet) for the API and the web app served by this server.
 *
 * Content-Security-Policy, for the built frontend:
 *  - scripts and the service worker: this origin, plus the hash of the one
 *    inline script above.
 *  - styles: this origin and inline styles (style attributes set by React and
 *    the UI libraries).
 *  - images/media: this origin, blob: and data: (previews and streaming).
 *  - fonts: this origin (self-hosted font files) and data:.
 *  - requests (XHR/fetch): this origin. A frontend hosted elsewhere
 *    (CORS_ORIGINS) is not governed by this policy.
 *  - upgrade-insecure-requests is left out: it would make browsers request
 *    http:// installs (a LAN address without TLS) over https and break them.
 */
export const createSecurityHeaders = (publicPath: string) =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...getInlineScriptHashes(publicPath)],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        mediaSrc: ["'self'", "blob:", "data:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'", "blob:"],
        workerSrc: ["'self'", "blob:"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    // Files and thumbnails may be loaded by a frontend on another origin
    // listed in CORS_ORIGINS; helmet 3 sent no Cross-Origin-Resource-Policy.
    crossOriginResourcePolicy: false,
    // Same max-age (180 days) as before the upgrade.
    strictTransportSecurity: { maxAge: 15552000, includeSubDomains: true },
  });
