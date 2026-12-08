// Rasterises public/images/logo-mark.svg into favicon / PWA / touch icons.
// Usage: node scripts/generate-brand-icons.mjs   (uses sharp, already a dependency)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const img = (name) => path.join(root, "public/images", name);
const mark = fs.readFileSync(img("logo-mark.svg"));

const render = (size) =>
  sharp(mark, { density: Math.ceil((72 * size) / 48) * 2 })
    .resize(size, size)
    .png()
    .toBuffer();

// Icon centred on a solid square, `scale` = share of the side used by the mark.
const onBackground = async (size, scale, background) => {
  const inner = Math.round(size * scale);
  return sharp({
    create: { width: size, height: size, channels: 4, background },
  })
    .composite([{ input: await render(inner), gravity: "centre" }])
    .png()
    .toBuffer();
};

fs.copyFileSync(img("logo-mark.svg"), img("favicon.svg"));
fs.writeFileSync(img("favicon-32.png"), await render(32));
fs.writeFileSync(img("pwa-192.png"), await render(192));
fs.writeFileSync(img("pwa-512.png"), await render(512));
// Maskable icons need the artwork inside the central 80% safe zone.
fs.writeFileSync(
  img("pwa-maskable-512.png"),
  await onBackground(512, 0.62, "#f8fafd")
);
fs.writeFileSync(
  img("apple-touch-icon.png"),
  await onBackground(180, 0.78, "#ffffff")
);
console.log("Brand icons written to public/images/");
