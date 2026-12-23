import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const svgFiles = [
  { src: path.join(rootDir, 'public', 'favicon.svg'), base: 'prevue-logo' },
  { src: path.join(rootDir, 'public', 'favicon.svg'), base: 'favicon' },
  { src: path.join(rootDir, 'public', 'logo-concept-1.svg'), base: 'logo-concept-1' },
  { src: path.join(rootDir, 'public', 'logo-concept-2.svg'), base: 'logo-concept-2' },
  { src: path.join(rootDir, 'public', 'logo-concept-3.svg'), base: 'logo-concept-3' },
  { src: path.join(rootDir, 'public', 'logo-r-isometric.svg'), base: 'logo-r-isometric' },
  { src: path.join(rootDir, 'public', 'logo-r-3d.svg'), base: 'logo-r-3d' }
];

const sizes = [16, 32, 48, 128, 512];

for (const { src, base } of svgFiles) {
  if (fs.existsSync(src)) {
    for (const size of sizes) {
      const out = path.join(rootDir, 'public', `${base}-${size}.png`);
      try {
        execSync(`npx sharp-cli -i "${src}" -o "${out}" resize ${size} ${size}`, { stdio: 'ignore' });
      } catch (e) {
        console.warn(`Failed generating ${out}:`, e);
      }
    }
  }
}

// Copy official Chrome extension icons
const extIconDir = path.join(rootDir, 'extensions', 'chrome', 'icons');
if (!fs.existsSync(extIconDir)) fs.mkdirSync(extIconDir, { recursive: true });

for (const size of [16, 48, 128]) {
  const src = path.join(rootDir, 'public', `prevue-logo-${size}.png`);
  const dest = path.join(extIconDir, `icon${size}.png`);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  }
}

console.log('PNG logos successfully generated in public/ and extensions/chrome/icons/!');
