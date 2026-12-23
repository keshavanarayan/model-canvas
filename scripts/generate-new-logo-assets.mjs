import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function run() {
  const sharp = (await import('sharp')).default;
  const sourceImage = path.join(rootDir, 'public', 'assets', 'Gemini_Generated_Image_z7yynjz7yynjz7yy - Copy.png');
  
  if (!fs.existsSync(sourceImage)) {
    console.error('Source image not found:', sourceImage);
    process.exit(1);
  }

  // Load image with sharp, trim white edges and ensure square with transparent background
  const img = sharp(sourceImage);
  const metadata = await img.metadata();
  console.log(`Source image size: ${metadata.width}x${metadata.height}`);

  const sizes = [16, 32, 48, 128, 192, 256, 512];
  
  for (const size of sizes) {
    const outPath = path.join(rootDir, 'public', `favicon-${size}.png`);
    await sharp(sourceImage)
      .resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toFile(outPath);
    console.log(`Generated: ${outPath}`);

    // Also write prevue-logo-{size}.png
    const logoOutPath = path.join(rootDir, 'public', `prevue-logo-${size}.png`);
    await sharp(sourceImage)
      .resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toFile(logoOutPath);
  }

  // Generate main logo PNG for public/assets/prevue-logo.png
  await sharp(sourceImage)
    .resize(512, 512, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .png()
    .toFile(path.join(rootDir, 'public', 'assets', 'prevue-logo.png'));

  // Copy Chrome extension icons
  const chromeIconsDir = path.join(rootDir, 'chrome', 'icons');
  if (!fs.existsSync(chromeIconsDir)) {
    fs.mkdirSync(chromeIconsDir, { recursive: true });
  }

  for (const size of [16, 48, 128]) {
    await sharp(sourceImage)
      .resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toFile(path.join(chromeIconsDir, `icon${size}.png`));
    console.log(`Generated Chrome icon: icon${size}.png`);
  }

  console.log('All logo assets generated successfully.');
}

run().catch((err) => {
  console.error('Error generating assets:', err);
  process.exit(1);
});
