import { spawnSync, execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

let ffmpegPath;
try {
  ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
} catch {
  console.log('Installing @ffmpeg-installer/ffmpeg temporarily...');
  execSync('npm install --no-save @ffmpeg-installer/ffmpeg', { stdio: 'inherit' });
  ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
}

const input = path.join(__dirname, '..', 'public', 'assets', 'Beige Classic Circular Fashion Fashion Animated Logo.mp4');
const output = path.join(__dirname, '..', 'public', 'assets', 'preloader-lowres.mp4');

console.log('Compressing video with ffmpeg at:', ffmpegPath);
const args = [
  '-y',
  '-i', input,
  '-vf', 'scale=720:720',
  '-c:v', 'libx264',
  '-crf', '22',
  '-preset', 'slow',
  '-movflags', '+faststart',
  '-an',
  output
];

const res = spawnSync(ffmpegPath, args, { stdio: 'inherit' });
if (res.status === 0 && fs.existsSync(output)) {
  const oldSize = fs.statSync(input).size / 1024;
  const newSize = fs.statSync(output).size / 1024;
  console.log(`Success! Compressed from ${oldSize.toFixed(1)} KB to ${newSize.toFixed(1)} KB`);
} else {
  console.error('Compression failed:', res.error || res.status);
}
