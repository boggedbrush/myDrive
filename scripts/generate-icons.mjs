// Generates src/components/ui/Icon/paths.ts from the Material Symbols
// (Apache-2.0) SVG package `@material-symbols/svg-400` (outlined, weight 400).
//
// Usage: npm run generate:icons
// To add an icon: add an entry to ICONS below (app name -> Material Symbols
// file name), optionally list it in FILLED, then re-run the script and commit
// the regenerated paths.ts. The SVG package is a devDependency only; the app
// ships just the path strings it uses.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(
  root,
  "node_modules/@material-symbols/svg-400/outlined"
);
const outFile = path.join(root, "src/components/ui/Icon/paths.ts");

/** app icon name -> Material Symbols outlined file name */
const ICONS = {
  // Navigation
  home: "home",
  "my-drive": "hard_drive_2",
  computers: "computer",
  shared: "group",
  recent: "schedule",
  starred: "star",
  spam: "report",
  trash: "delete",
  storage: "cloud",
  media: "photo_library",
  menu: "menu",
  // Actions
  add: "add",
  "upload-file": "upload_file",
  "upload-folder": "drive_folder_upload",
  "new-folder": "create_new_folder",
  download: "download",
  rename: "drive_file_rename",
  edit: "edit",
  share: "person_add",
  link: "link",
  move: "drive_file_move",
  copy: "content_copy",
  info: "info",
  delete: "delete",
  "delete-forever": "delete_forever",
  restore: "restore_from_trash",
  "more-vert": "more_vert",
  close: "close",
  check: "check",
  search: "search",
  tune: "tune",
  filter: "filter_list",
  settings: "settings",
  help: "help",
  apps: "apps",
  "arrow-upward": "arrow_upward",
  "arrow-downward": "arrow_downward",
  "arrow-back": "arrow_back",
  sort: "sort",
  "chevron-left": "chevron_left",
  "chevron-right": "chevron_right",
  "expand-more": "keyboard_arrow_down",
  "expand-less": "keyboard_arrow_up",
  "arrow-drop-down": "arrow_drop_down",
  "arrow-right": "arrow_right",
  "list-view": "view_list",
  "grid-view": "grid_view",
  "details-panel": "info",
  "side-panel": "dock_to_left",
  logout: "logout",
  account: "account_circle",
  "manage-account": "manage_accounts",
  "dark-mode": "dark_mode",
  "light-mode": "light_mode",
  "system-theme": "brightness_auto",
  keyboard: "keyboard",
  "open-in-new": "open_in_new",
  visibility: "visibility",
  lock: "lock",
  public: "public",
  error: "error",
  warning: "warning",
  "check-circle": "check_circle",
  play: "play_arrow",
  refresh: "refresh",
  "select-all": "select_all",
  "visibility-off": "visibility_off",
  "more-horiz": "more_horiz",
  timer: "timer",
  "zoom-in": "zoom_in",
  "zoom-out": "zoom_out",
  "fit-screen": "fit_screen",
  "broken-image": "broken_image",
  // File types
  folder: "folder",
  "folder-open": "folder_open",
  "folder-shared": "folder_shared",
  image: "image",
  video: "movie",
  audio: "audio_file",
  pdf: "picture_as_pdf",
  document: "description",
  spreadsheet: "table",
  presentation: "slideshow",
  archive: "folder_zip",
  code: "code",
  file: "draft",
};

/** Icons that also get a filled variant (`<Icon name="home" filled />`). */
const FILLED = [
  "home",
  "my-drive",
  "computers",
  "shared",
  "recent",
  "starred",
  "spam",
  "trash",
  "storage",
  "media",
  "folder",
  "folder-shared",
  "image",
  "video",
  "audio",
  "pdf",
  "document",
  "spreadsheet",
  "presentation",
  "archive",
  "file",
  "info",
  "settings",
  "help",
  "account",
  "check-circle",
  "error",
  "warning",
  "star",
  "lock",
  "public",
  "delete",
].filter((name) => name in ICONS);

const readPath = (file) => {
  const svg = fs.readFileSync(path.join(srcDir, `${file}.svg`), "utf8");
  const paths = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  if (!paths.length) throw new Error(`No path in ${file}.svg`);
  return paths.join(" ");
};

let out = `// GENERATED FILE - do not edit by hand. Run \`npm run generate:icons\`.
// Source: Material Symbols Outlined, weight 400 (@material-symbols/svg-400),
// Apache License 2.0. viewBox for every path: "0 -960 960 960".

export const iconPaths = {\n`;
for (const [name, file] of Object.entries(ICONS)) {
  out += `  ${JSON.stringify(name)}: ${JSON.stringify(readPath(file))},\n`;
}
out += `} as const;\n\nexport const filledIconPaths: Partial<Record<keyof typeof iconPaths, string>> = {\n`;
for (const name of FILLED) {
  out += `  ${JSON.stringify(name)}: ${JSON.stringify(readPath(`${ICONS[name]}-fill`))},\n`;
}
out += `};\n\nexport type IconName = keyof typeof iconPaths;\n\nexport const iconNames = Object.keys(iconPaths) as IconName[];\n`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, out);
console.log(
  `Wrote ${Object.keys(ICONS).length} icons (${FILLED.length} filled) to ${path.relative(root, outFile)}`
);
