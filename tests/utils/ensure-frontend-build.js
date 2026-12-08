/**
 * pretest helper: the production HTTP-surface test serves the built SPA
 * shell from dist-frontend. Build the frontend once if it is missing (a
 * fresh clone); an existing build is left as it is.
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const index = path.join(__dirname, "..", "..", "dist-frontend", "index.html");
if (!fs.existsSync(index)) {
  console.log("dist-frontend/index.html not found: running npm run build:frontend");
  execSync("npm run build:frontend", { stdio: "inherit", cwd: path.join(__dirname, "..", "..") });
}
