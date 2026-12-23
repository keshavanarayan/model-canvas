import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_REPO = 'OpenAEC-Foundation/revit-dll';

/**
 * Queries GitHub commits API for the tracked revit-dll repository and prints
 * a terminal notice if newer upstream commits exist compared to src/packages/rvt-wasm/package.json.
 */
function checkRevitDllUpdate() {
  try {
    const rvtPkgPath = path.join(__dirname, '..', 'src', 'packages', 'rvt-wasm', 'package.json');
    if (!fs.existsSync(rvtPkgPath)) return;

    const rvtPkg = JSON.parse(fs.readFileSync(rvtPkgPath, 'utf8'));
    const repo = rvtPkg.revitDll?.repo || DEFAULT_REPO;
    const localCommit = String(rvtPkg.revitDll?.commit || '').trim();
    const localDate = String(rvtPkg.revitDll?.date || '').trim();

    const headers = {
      'User-Agent': 'prevue-dev-update-check',
      'Accept': 'application/vnd.github+json',
    };
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const req = https.get(
      `https://api.github.com/repos/${repo}/commits?per_page=1`,
      { headers, timeout: 2500 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return;
        }
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const commits = JSON.parse(data);
            const latest = Array.isArray(commits) ? commits[0] : null;
            const latestSha = String(latest?.sha || '');
            const shortSha = latestSha.slice(0, 7);
            const latestDate = String(latest?.commit?.committer?.date || latest?.commit?.author?.date || '');
            const latestMsg = String(latest?.commit?.message || '').split('\n')[0].trim();

            if (!shortSha) return;

            const isSameCommit =
              Boolean(localCommit) &&
              (latestSha.startsWith(localCommit) || localCommit.startsWith(shortSha));

            if (!isSameCommit && (!localDate || !latestDate || Date.parse(latestDate) > Date.parse(localDate))) {
              console.log(
                '\x1b[33m%s\x1b[0m',
                `\n[revit-dll Update] New commit on ${repo}: ${shortSha} (${latestDate.slice(0, 10)}) - "${latestMsg}"`
              );
              if (localCommit) {
                console.log(
                  '\x1b[36m%s\x1b[0m',
                  `Local rvt-wasm baseline: ${localCommit} (${localDate ? localDate.slice(0, 10) : 'unknown'}).`
                );
              }
              console.log('\x1b[36m%s\x1b[0m', `Inspect changes at: https://github.com/${repo}\n`);
            } else {
              console.log(
                '\x1b[32m%s\x1b[0m',
                `[revit-dll] Up to date with ${repo} (${shortSha}, ${latestDate.slice(0, 10)}).`
              );
            }
          } catch {
            // Ignore malformed JSON responses
          }
        });
      }
    );

    req.on('error', () => {});
    req.on('timeout', () => {
      req.destroy();
    });
  } catch {
    // Fail silently so offline/dev startup never breaks
  }
}

checkRevitDllUpdate();
