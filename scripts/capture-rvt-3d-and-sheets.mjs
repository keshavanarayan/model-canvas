import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { initSync, RvtWasmEngine } from '../src/packages/rvt-wasm/rvt_wasm.js';

function getBrowserPath() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const rvtPath = path.resolve('test-models', 'RVT - Revit', '2022 racbasicsampleproject.rvt');
const screenshotsDir = path.resolve('screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const screenshot3dPath = path.join(screenshotsDir, 'rvt-3d-view.png');
const screenshotSheetsPath = path.join(screenshotsDir, 'rvt-sheets-view.png');

// 1. Extract sheets from rvt-wasm
const wasmBytes = fs.readFileSync(path.resolve('public', 'rvt_wasm_bg.wasm'));
initSync({ module: wasmBytes });
const rvtBytes = new Uint8Array(fs.readFileSync(rvtPath));
const engine = new RvtWasmEngine(rvtBytes);
const sheets = engine.extractSheets();
engine.clearCache();
engine.free();
console.log(`Extracted ${Array.isArray(sheets) ? sheets.length : 0} sheets from ${path.basename(rvtPath)}`);

// 2. Launch Vite + Puppeteer
const browserPath = getBrowserPath();
if (!browserPath) {
  throw new Error('Could not find Chrome or Edge executable.');
}

const server = await createServer({
  server: { port: 5193, host: '127.0.0.1' },
  logLevel: 'error',
});
await server.listen();
const serverUrl = server.resolvedUrls?.local?.[0] || 'https://127.0.0.1:5193/';

const browser = await puppeteer.launch({
  executablePath: browserPath,
  headless: true,
  ignoreHTTPSErrors: true,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--ignore-certificate-errors',
    '--allow-insecure-localhost',
    '--window-size=1600,960',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 960 });

await page.evaluateOnNewDocument(() => {
  localStorage.setItem(
    'rhinocloudsync-auth-session',
    JSON.stringify({
      access_token: 'mock-token-for-testing',
      refresh_token: 'mock-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      token_type: 'bearer',
      user: {
        id: 'test-user-id-rvt',
        aud: 'authenticated',
        role: 'authenticated',
        email: 'ar.keshavanarayan@gmail.com',
        user_metadata: { full_name: 'Keshavanarayan', avatar_url: '' },
      },
    })
  );

  const origFetch = window.fetch;
  window.fetch = async (...args) => {
    const url = String(args[0] || '');
    if (url.includes('/auth/v1/user') || url.includes('/auth/v1/token')) {
      return new Response(
        JSON.stringify({
          id: 'test-user-id-rvt',
          aud: 'authenticated',
          role: 'authenticated',
          email: 'ar.keshavanarayan@gmail.com',
          user_metadata: { full_name: 'Keshavanarayan', avatar_url: '' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return origFetch.apply(this, args);
  };
});

try {
  // Capture 3D view in Prevue
  await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => {
    const p = document.getElementById('app-preloader');
    return !p || p.classList.contains('fade-out') || p.style.display === 'none';
  }, { timeout: 15000 }).catch(() => {});

  await new Promise((r) => setTimeout(r, 1000));
  await page.waitForSelector('#file-input-center', { timeout: 10000 });
  const fileInput = await page.$('#file-input-center');
  await fileInput.uploadFile(rvtPath);

  await page.waitForFunction(() => {
    const isNotLanding = !document.body.classList.contains('is-landing');
    const emptyModalHidden = document.getElementById('modal-empty-state')?.classList.contains('hidden');
    const loadingGone =
      !document.getElementById('loading-overlay') ||
      document.getElementById('loading-overlay')?.classList.contains('hidden');
    return isNotLanding && emptyModalHidden && loadingGone;
  }, { timeout: 90000 });

  await new Promise((r) => setTimeout(r, 3000));

  const sceneStats = await page.evaluate(() => {
    document.querySelectorAll('#toast-container, .toast').forEach((el) => el.remove());
    const promptCard = document.querySelector('.feedback-modal, .feedback-prompt, .prompt-card');
    if (promptCard) promptCard.remove();
    document.getElementById('model-review-modal')?.classList.add('hidden');

    const core = window.__viewerCore;
    let meshCount = 0;
    let layers = [];
    let levels = [];
    core?.world?.scene?.three?.traverse((obj) => {
      if (obj.isMesh) meshCount++;
      if (obj.userData?.format === 'rvt') {
        layers = obj.userData.layers || [];
        levels = obj.userData.storeys || obj.userData.levels || [];
      }
    });
    return {
      meshCount,
      layerCount: layers.length,
      levelCount: levels.length,
    };
  });
  console.log('Scene stats:', sceneStats);

  await page.screenshot({ path: screenshot3dPath, fullPage: false });
  console.log('Saved 3D view screenshot:', screenshot3dPath);

  // Capture rendered Revit sheets layout
  const sheetsPage = await browser.newPage();
  await sheetsPage.setViewport({ width: 1600, height: 1080 });
  await sheetsPage.setContent(`
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <style>
          * { box-sizing: border-box; }
          body {
            margin: 0;
            padding: 24px;
            background: #18181b;
            color: #fafafa;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          }
          h1 { margin: 0 0 4px 0; font-size: 18px; font-weight: 600; }
          .sub { margin: 0 0 18px 0; font-size: 13px; color: #a1a1aa; }
          .grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 18px;
          }
          .card {
            background: #27272a;
            border: 1px solid #3f3f46;
            border-radius: 10px;
            overflow: hidden;
            display: flex;
            flex-direction: column;
          }
          .card-head {
            padding: 10px 14px;
            border-bottom: 1px solid #3f3f46;
            display: flex;
            align-items: center;
            gap: 8px;
          }
          .sheet-num {
            font-weight: 700;
            font-size: 12px;
            background: #3f3f46;
            color: #fafafa;
            padding: 2px 8px;
            border-radius: 4px;
          }
          .sheet-name {
            font-size: 13px;
            font-weight: 500;
            flex: 1;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .sheet-id { font-size: 11px; color: #a1a1aa; }
          .canvas-wrap {
            background: #f4f4f5;
            padding: 10px;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          svg.sheet-svg {
            width: 100%;
            height: 330px;
            background: #ffffff;
            border: 1px solid #d4d4d8;
            box-shadow: 0 2px 6px rgba(0,0,0,0.12);
          }
          .meta {
            padding: 10px 14px;
            font-size: 11px;
            color: #d4d4d8;
            background: #202023;
            border-top: 1px solid #3f3f46;
            line-height: 1.5;
          }
        </style>
      </head>
      <body>
        <h1>Revit Sheets Layout — 2022 racbasicsampleproject.rvt</h1>
        <p class="sub">Extracted via RvtWasmEngine.extractSheets() (${sheets.length} sheets: viewports, label positions, scales, and title block assets)</p>
        <div class="grid" id="grid"></div>
        <script>
          const sheets = ${JSON.stringify(sheets)};
          const grid = document.getElementById('grid');
          const svgNS = 'http://www.w3.org/2000/svg';

          function formatScale(s) {
            if (!s || s === 1) return 'NTS';
            return '1:' + Math.round(1 / s);
          }

          function computeSheetBounds(sheet) {
            let minX = 0, minY = 0, maxX = 2.75, maxY = 1.95;
            const expand = (x, y) => {
              if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            };
            if (sheet.title_block?.origin) {
              expand(sheet.title_block.origin[0], sheet.title_block.origin[1]);
            }
            for (const img of sheet.title_block?.images || []) {
              if (Array.isArray(img.center) && Array.isArray(img.size)) {
                expand(img.center[0] - img.size[0] / 2, img.center[1] - img.size[1] / 2);
                expand(img.center[0] + img.size[0] / 2, img.center[1] + img.size[1] / 2);
              }
            }
            for (const vp of sheet.viewports || []) {
              if (Array.isArray(vp.rect) && vp.rect.length === 2) {
                expand(vp.rect[0][0], vp.rect[0][1]);
                expand(vp.rect[1][0], vp.rect[1][1]);
              }
              if (Array.isArray(vp.label_origin)) {
                expand(vp.label_origin[0], vp.label_origin[1]);
              }
            }
            const pad = 0.08;
            return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
          }

          for (const s of sheets) {
            const card = document.createElement('div');
            card.className = 'card';

            const head = document.createElement('div');
            head.className = 'card-head';
            head.innerHTML = '<span class="sheet-num">' + s.number + '</span>'
              + '<span class="sheet-name">' + s.name + '</span>'
              + '<span class="sheet-id">#' + s.id + '</span>';
            card.appendChild(head);

            const wrap = document.createElement('div');
            wrap.className = 'canvas-wrap';

            const b = computeSheetBounds(s);
            const vw = b.maxX - b.minX;
            const vh = b.maxY - b.minY;

            const svg = document.createElementNS(svgNS, 'svg');
            svg.setAttribute('class', 'sheet-svg');
            svg.setAttribute('viewBox', b.minX + ' ' + (-b.maxY) + ' ' + vw + ' ' + vh);
            svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

            const sheetRect = document.createElementNS(svgNS, 'rect');
            sheetRect.setAttribute('x', '0');
            sheetRect.setAttribute('y', '-1.92');
            sheetRect.setAttribute('width', '2.72');
            sheetRect.setAttribute('height', '1.92');
            sheetRect.setAttribute('fill', '#ffffff');
            sheetRect.setAttribute('stroke', '#18181b');
            sheetRect.setAttribute('stroke-width', '0.008');
            svg.appendChild(sheetRect);

            const tbLine = document.createElementNS(svgNS, 'line');
            tbLine.setAttribute('x1', '2.34');
            tbLine.setAttribute('y1', '-1.92');
            tbLine.setAttribute('x2', '2.34');
            tbLine.setAttribute('y2', '0');
            tbLine.setAttribute('stroke', '#52525b');
            tbLine.setAttribute('stroke-width', '0.005');
            svg.appendChild(tbLine);

            for (const img of s.title_block?.images || []) {
              if (img.data_url && Array.isArray(img.center) && Array.isArray(img.size)) {
                const el = document.createElementNS(svgNS, 'image');
                const [cx, cy] = img.center;
                const [w, h] = img.size;
                el.setAttribute('href', img.data_url);
                el.setAttribute('x', String(cx - w / 2));
                el.setAttribute('y', String(-(cy + h / 2)));
                el.setAttribute('width', String(w));
                el.setAttribute('height', String(h));
                svg.appendChild(el);
              }
            }

            const tbNum = document.createElementNS(svgNS, 'text');
            tbNum.setAttribute('x', '2.53');
            tbNum.setAttribute('y', '-0.12');
            tbNum.setAttribute('text-anchor', 'middle');
            tbNum.setAttribute('font-size', '0.09');
            tbNum.setAttribute('font-weight', '700');
            tbNum.setAttribute('fill', '#18181b');
            tbNum.textContent = s.number;
            svg.appendChild(tbNum);

            const tbTitle = document.createElementNS(svgNS, 'text');
            tbTitle.setAttribute('x', '2.53');
            tbTitle.setAttribute('y', '-0.24');
            tbTitle.setAttribute('text-anchor', 'middle');
            tbTitle.setAttribute('font-size', '0.042');
            tbTitle.setAttribute('fill', '#52525b');
            tbTitle.textContent = s.name;
            svg.appendChild(tbTitle);

            for (const vp of s.viewports || []) {
              let rx, ry, rw, rh;
              const hasRect = Array.isArray(vp.rect) && vp.rect.length === 2;
              if (hasRect) {
                const [p1, p2] = vp.rect;
                rx = Math.min(p1[0], p2[0]);
                const yBottom = Math.min(p1[1], p2[1]);
                const yTop = Math.max(p1[1], p2[1]);
                rw = Math.abs(p2[0] - p1[0]);
                rh = yTop - yBottom;
                ry = -yTop;
              } else {
                const lx = vp.label_origin ? vp.label_origin[0] : vp.position[0] - 0.25;
                const ly = vp.label_origin ? vp.label_origin[1] : vp.position[1] - 0.15;
                rw = 0.62;
                rh = 0.34;
                rx = lx;
                ry = -(ly + rh + 0.03);
              }

              const rect = document.createElementNS(svgNS, 'rect');
              rect.setAttribute('x', String(rx));
              rect.setAttribute('y', String(ry));
              rect.setAttribute('width', String(rw));
              rect.setAttribute('height', String(rh));
              rect.setAttribute('fill', hasRect ? 'rgba(24,24,27,0.05)' : 'rgba(113,113,122,0.08)');
              rect.setAttribute('stroke', '#3f3f46');
              rect.setAttribute('stroke-width', '0.006');
              if (!hasRect) rect.setAttribute('stroke-dasharray', '0.025 0.015');
              svg.appendChild(rect);

              const lx = vp.label_origin ? vp.label_origin[0] : rx;
              const ly = vp.label_origin ? -vp.label_origin[1] : ry + rh + 0.055;

              const circle = document.createElementNS(svgNS, 'circle');
              circle.setAttribute('cx', String(lx + 0.04));
              circle.setAttribute('cy', String(ly));
              circle.setAttribute('r', '0.038');
              circle.setAttribute('fill', '#18181b');
              svg.appendChild(circle);

              const numTxt = document.createElementNS(svgNS, 'text');
              numTxt.setAttribute('x', String(lx + 0.04));
              numTxt.setAttribute('y', String(ly + 0.014));
              numTxt.setAttribute('text-anchor', 'middle');
              numTxt.setAttribute('font-size', '0.042');
              numTxt.setAttribute('font-weight', '700');
              numTxt.setAttribute('fill', '#ffffff');
              numTxt.textContent = vp.detail_number || '';
              svg.appendChild(numTxt);

              const labelTxt = document.createElementNS(svgNS, 'text');
              labelTxt.setAttribute('x', String(lx + 0.095));
              labelTxt.setAttribute('y', String(ly + 0.012));
              labelTxt.setAttribute('font-size', '0.045');
              labelTxt.setAttribute('font-weight', '600');
              labelTxt.setAttribute('fill', '#18181b');
              labelTxt.textContent = vp.view_name + ' (' + vp.view_kind + ', ' + formatScale(vp.scale) + ')';
              svg.appendChild(labelTxt);
            }

            wrap.appendChild(svg);
            card.appendChild(wrap);

            const meta = document.createElement('div');
            meta.className = 'meta';
            const vpSummary = (s.viewports || [])
              .map(v => v.detail_number + ': ' + v.view_name)
              .join(' · ');
            meta.textContent = (s.viewports?.length || 0) + ' viewports — ' + vpSummary;
            card.appendChild(meta);

            grid.appendChild(card);
          }
        </script>
      </body>
    </html>
  `);

  await new Promise((r) => setTimeout(r, 500));
  await sheetsPage.screenshot({ path: screenshotSheetsPath, fullPage: true });
  console.log('Saved sheets screenshot:', screenshotSheetsPath);
  await sheetsPage.close();
} finally {
  await page.close();
  await browser.close();
  await server.close();
}
