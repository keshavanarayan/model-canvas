import fs from 'fs';
import path from 'path';

const artifactDir = 'C:\\Users\\kesha\\.gemini\\antigravity\\brain\\4316919b-dbf4-4d94-9b3f-2c44db948ed5';
const srcDir = path.resolve('tests', 'screenshots');

const files = [
  'kga-dwg-viewport.png',
  'kga-dwg-closeup.png',
  'kga-dwg-viewcube.png',
  'kga-template-dwg-viewport.png',
  'kga-template-dwg-closeup.png',
  'kga-template-dwg-viewcube.png'
];

if (!fs.existsSync(artifactDir)) {
  fs.mkdirSync(artifactDir, { recursive: true });
}

for (const file of files) {
  const src = path.join(srcDir, file);
  const dst = path.join(artifactDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`Copied ${file} to artifact folder.`);
  }
}
