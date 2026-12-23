import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(rootDir, 'public', 'assets');

async function optimize() {
  const sharp = (await import('sharp')).default;

  // 1. Remove dead unreferenced heavy files
  const deadFiles = [
    'Gemini_Generated_Image_eka0heeka0heeka0.png',
    'Gemini_Generated_Image_au032iau032iau03.png',
    'Gemini_Generated_Image_z7yynjz7yynjz7yy.png',
    'Gemini_Generated_Image_z7yynjz7yynjz7yy - Copy.png',
    'Beige Classic Circular Fashion Fashion Animated Logo.mp4',
    'e49f409d791bff855c268ef41636af0f.jpg',
    'e7505a759e3d86c671432d8973db19bb.jpg'
  ];

  let freedBytes = 0;
  for (const file of deadFiles) {
    const fullPath = path.join(assetsDir, file);
    if (fs.existsSync(fullPath)) {
      const stat = fs.statSync(fullPath);
      freedBytes += stat.size;
      fs.unlinkSync(fullPath);
      console.log(`[Deleted unused file] ${file} (${(stat.size / 1024 / 1024).toFixed(2)} MB freed)`);
    }
  }

  // 2. Optimize logos to crisp 64x64 PNGs (covers 4x Retina for 15-18px badges)
  const logosToOptimize = [
    'antigravity_logo.png',
    'sharepoint_logo.png',
    'claude_logo.png',
    'gdrive_logo.png',
    'cursor_logo.png',
    'zoho_logo.png',
    'onedrive_logo.png',
    'rhinoceros-3d-logo-png_seeklogo-282934.png',
    'sketchup-logo-png_seeklogo-428440.png'
  ];

  for (const file of logosToOptimize) {
    const fullPath = path.join(assetsDir, file);
    if (fs.existsSync(fullPath)) {
      const beforeStat = fs.statSync(fullPath);
      const buffer = await sharp(fullPath)
        .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png({ compressionLevel: 9, effort: 10, palette: true })
        .toBuffer();
      
      fs.writeFileSync(fullPath, buffer);
      const afterStat = fs.statSync(fullPath);
      const savings = ((1 - afterStat.size / beforeStat.size) * 100).toFixed(1);
      console.log(`[Optimized logo] ${file}: ${(beforeStat.size / 1024).toFixed(1)} KB -> ${(afterStat.size / 1024).toFixed(1)} KB (${savings}% saved)`);
    }
  }

  // 3. Optimize guide images (PNG with max compression)
  const guideImages = ['gdrive_guide.png', 'zoho_guide.png'];
  for (const file of guideImages) {
    const fullPath = path.join(assetsDir, file);
    if (fs.existsSync(fullPath)) {
      const beforeStat = fs.statSync(fullPath);
      const buffer = await sharp(fullPath)
        .png({ compressionLevel: 9, effort: 10, palette: true })
        .toBuffer();
      fs.writeFileSync(fullPath, buffer);
      const afterStat = fs.statSync(fullPath);
      console.log(`[Optimized guide] ${file}: ${(beforeStat.size / 1024).toFixed(1)} KB -> ${(afterStat.size / 1024).toFixed(1)} KB`);
    }
  }

  console.log(`\n Total bandwidth saved: ${(freedBytes / 1024 / 1024).toFixed(2)} MB!`);
}

optimize().catch(err => {
  console.error('Optimization failed:', err);
  process.exit(1);
});
