import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function checkOpenSkpUpdate() {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    if (!fs.existsSync(pkgPath)) return;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const currentVersion = (pkg.dependencies?.openskp || '').replace(/^[\^~]/, '');

    const req = https.get('https://registry.npmjs.org/openskp/latest', { timeout: 2000 }, (res) => {
      if (res.statusCode !== 200) return;
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const info = JSON.parse(data);
          const latestVersion = info.version;
          if (latestVersion && currentVersion && latestVersion !== currentVersion) {
            console.log('\x1b[33m%s\x1b[0m', `\n[OpenSKP Update] A new version of openskp is available: v${latestVersion} (installed: v${currentVersion})`);
            console.log('\x1b[36m%s\x1b[0m', `Run "npm install openskp@latest" to update.\n`);
          }
        } catch {
          // Ignore JSON errors
        }
      });
    });

    req.on('error', () => {});
    req.on('timeout', () => { req.destroy(); });
  } catch {
    // Fail silently so it never breaks dev or build
  }
}

function ensurePublicAssets() {
  try {
    const ifcLiteSrc = path.join(__dirname, '..', 'node_modules', '@ifc-lite', 'wasm', 'pkg', 'ifc-lite_bg.wasm');
    const ifcLiteDest = path.join(__dirname, '..', 'public', 'ifc-lite_bg.wasm');
    if (fs.existsSync(ifcLiteSrc) && !fs.existsSync(ifcLiteDest)) {
      fs.copyFileSync(ifcLiteSrc, ifcLiteDest);
    }
    const dwgWasmSrc = path.join(__dirname, '..', 'node_modules', '@mlightcad', 'libredwg-web', 'wasm', 'libredwg-web.wasm');
    const dwgWasmDest = path.join(__dirname, '..', 'public', 'libredwg-web.wasm');
    if (fs.existsSync(dwgWasmSrc) && !fs.existsSync(dwgWasmDest)) {
      fs.copyFileSync(dwgWasmSrc, dwgWasmDest);
    }
  } catch {
    // Fail silently
  }
}

function checkRevitDllUpdate() {
  try {
    const rvtDllDir = path.resolve(__dirname, '..', '..', 'rvt-parser', 'revit-dll');
    if (!fs.existsSync(path.join(rvtDllDir, '.git'))) return;

    const localSha = execFileSync(
      'git',
      ['-C', rvtDllDir, 'rev-parse', 'HEAD'],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();

    if (!localSha) return;

    const options = {
      timeout: 2500,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'prevue-revit-dll-checker'
      }
    };

    const req = https.get('https://api.github.com/repos/OpenAEC-Foundation/revit-dll/commits/main', options, (res) => {
      if (res.statusCode !== 200) return;
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const info = JSON.parse(data);
          const remoteSha = info?.sha;
          if (remoteSha && remoteSha !== localSha) {
            const msg = String(info?.commit?.message || '').split(/\r?\n/)[0] || '';
            console.log('\x1b[33m%s\x1b[0m', `\n[revit-dll Update] Upstream OpenAEC-Foundation/revit-dll has a new commit: ${remoteSha.slice(0, 9)} (local: ${localSha.slice(0, 9)})${msg ? ` — ${msg}` : ''}`);
            console.log('\x1b[36m%s\x1b[0m', `Run "npm run upstream:update" and "npm run push" in f:\\rvt-parser to update.\n`);
          }
        } catch {
          // Ignore JSON errors
        }
      });
    });

    req.on('error', () => {});
    req.on('timeout', () => { req.destroy(); });
  } catch {
    // Fail silently so it never breaks dev or build
  }
}

ensurePublicAssets();
checkOpenSkpUpdate();
checkRevitDllUpdate();
