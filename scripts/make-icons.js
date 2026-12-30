/**
 * Makes the icon files from the two drawings in src/renderer/assets:
 *   icon.svg        the logo
 *   icon-small.svg  fewer, thicker antler points, for 32 pixels and under
 *
 *   npm run icons
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'src', 'renderer', 'assets');
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

function png(size) {
  const drawing = path.join(ASSETS, size <= 32 ? 'icon-small.svg' : 'icon.svg');
  return sharp(drawing, { density: 144 }).resize(size, size).png().toBuffer();
}

/** A Windows .ico holding one PNG per size. */
function ico(sizes, images) {
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const entry = 6 + 16 * i;
    header[entry] = header[entry + 1] = size % 256; // 0 means 256
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(images[i].length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += images[i].length;
  });
  return Buffer.concat([header, ...images]);
}

async function main() {
  const large = await png(512);
  const windows = ico(ICO_SIZES, await Promise.all(ICO_SIZES.map(png)));
  const files = {
    'build/icon.png': large, // macOS and Linux builds
    'build/icon.ico': windows, // the Windows app and installer
    'src/renderer/assets/icon.png': await png(256), // window icon
    'src/renderer/assets/icon.ico': windows // window icon on Windows
  };
  for (const [file, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(ROOT, file), data);
    console.log(`${file}  ${Math.round(data.length / 1024)} KB`);
  }
}

main();
