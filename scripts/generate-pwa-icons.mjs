// Genera los PNG de la PWA (192, 512 y maskable) a partir de public/icon.svg
// de cada app. Requiere sharp (ya es dependencia del repo).
//
// Uso: node scripts/generate-pwa-icons.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const ROOT = join(import.meta.dirname, "..");
const APPS = ["cajero", "admin"];
const SIZES = [
  { file: "icon-192.png", size: 192 },
  { file: "icon-512.png", size: 512 },
  { file: "icon-maskable-512.png", size: 512 },
];

for (const app of APPS) {
  const dir = join(ROOT, "apps", app, "public");
  const svg = readFileSync(join(dir, "icon.svg"));
  for (const { file, size } of SIZES) {
    let src = svg;
    if (file.includes("maskable")) {
      // Deja el logo dentro de la zona segura (80%) y extiende el fondo.
      src = Buffer.from(
        svg
          .toString("utf8")
          .replace('viewBox="0 0 512 512"', 'viewBox="-64 -64 640 640"')
          .replace(
            '<rect width="512" height="512" fill="url(#bg)"/>',
            '<rect x="-64" y="-64" width="640" height="640" fill="url(#bg)"/>',
          ),
      );
    }
    await sharp(src, { density: 384 })
      .resize(size, size, { fit: "contain" })
      .png()
      .toFile(join(dir, file));
    console.log(`[pwa-icons] apps/${app}/public/${file}`);
  }
}

console.log("[pwa-icons] Listo.");
