import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

function getBrowserPath() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function findRvtFixture() {
  if (process.env.RVT_FIXTURE && fs.existsSync(process.env.RVT_FIXTURE)) {
    return process.env.RVT_FIXTURE;
  }
  const preferred = path.resolve('test-models', 'RVT - Revit', 'VPAC.rvt');
  if (fs.existsSync(preferred)) return preferred;

  const searchDir = path.resolve('test-models');
  if (fs.existsSync(searchDir)) {
    const stack = [searchDir];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.toLowerCase().endsWith('.rvt')) return full;
      }
    }
  }
  return null;
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

const rvtPath = findRvtFixture();
if (!rvtPath) {
  throw new Error('No .rvt fixture found in test-models/. Set RVT_FIXTURE to a local .rvt file.');
}

const browserPath = getBrowserPath();
if (!browserPath) throw new Error('Could not find Chrome or Edge executable.');

const outDir = path.resolve('tests', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const server = await createServer({
  server: { port: 5196, host: '127.0.0.1', hmr: false },
  logLevel: 'error',
});
await server.listen();
const serverUrl = server.resolvedUrls?.local?.[0] || 'https://127.0.0.1:5196/';

const browser = await puppeteer.launch({
  executablePath: browserPath,
  headless: true,
  ignoreHTTPSErrors: true,
  protocolTimeout: 180000,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--ignore-certificate-errors',
    '--allow-insecure-localhost',
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error?.message || String(error)));

  await page.evaluateOnNewDocument(() => {
    const user = {
      id: 'clash-rvt-e2e-user',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'clash-rvt-e2e@example.com',
      user_metadata: { full_name: 'Clash Revit E2E' },
    };
    localStorage.setItem('rhinocloudsync-auth-session', JSON.stringify({
      access_token: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJjbGFzaC1ydnQtZTJlLXVzZXIiLCJhdWQiOiJhdXRoZW50aWNhdGVkIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQiLCJleHAiOjk5OTk5OTk5OTl9.signature',
      refresh_token: 'mock-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      token_type: 'bearer',
      user,
    }));

    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const url = String(args[0] || '');
      if (url.includes('/auth/v1/user') || url.includes('/auth/v1/token')) {
        return new Response(JSON.stringify(user), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch.apply(window, args);
    };
  });

  await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('#file-input-center', { timeout: 60000 });

  await (await page.$('#file-input-center')).uploadFile(rvtPath);
  await page.waitForFunction(
    (loadedMessage) => Array.from(document.querySelectorAll('.toast'))
      .some((toast) => toast.textContent?.includes(loadedMessage)),
    { timeout: 180000 },
    `Loaded ${path.basename(rvtPath)}`
  );
  await new Promise((r) => setTimeout(r, 1200));

  const shotLoaded = path.join(outDir, 'clash-e2e-1-loaded.png');
  await page.screenshot({ path: shotLoaded });

  // Open Clash Modal and run Clash Detection
  await page.click('#btn-clash-detect');
  await page.waitForSelector('#modal-clash-detect:not(.hidden)', { timeout: 15000 });
  await page.click('#btn-clash-modal-run');

  // Wait for clash card to appear (or zero-clash status)
  await page.waitForFunction(
    () => {
      const card = document.getElementById('clash-card');
      const items = document.querySelectorAll('#clash-items-list .clash-item-card');
      const status = document.getElementById('clash-status-modal');
      return (card && !card.classList.contains('hidden') && items.length > 0) ||
             (status && !status.classList.contains('hidden') && status.textContent?.includes('Zero'));
    },
    { timeout: 120000 }
  );
  await new Promise((r) => setTimeout(r, 1000));

  const shotDetected = path.join(outDir, 'clash-e2e-2-detected.png');
  await page.screenshot({ path: shotDetected });

  const clashCount = await page.$$eval('#clash-items-list .clash-item-card', (els) => els.length);
  const controlsHiddenByDefault = await page.$eval('#clash-controls-bar', (el) => el.classList.contains('hidden'));
  assert(controlsHiddenByDefault, 'Expected #clash-controls-bar to be hidden by default');

  let shotIsolated = null;
  if (clashCount > 0) {
    await page.click('#clash-items-list .clash-item-card');
    await new Promise((r) => setTimeout(r, 1000));
    const isActive = await page.$eval('#clash-items-list .clash-item-card', (el) => el.classList.contains('is-active'));
    assert(isActive, 'Expected clicked clash card to have .is-active');

    shotIsolated = path.join(outDir, 'clash-e2e-3-isolated-zoom.png');
    await page.screenshot({ path: shotIsolated });

    // Test left close button
    await page.click('#btn-clash-close');
    await new Promise((r) => setTimeout(r, 300));
    const isClosed = await page.$eval('#clash-card', (el) => el.classList.contains('hidden'));
    assert(isClosed, 'Expected #btn-clash-close to hide #clash-card');
  }

  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

  console.log(JSON.stringify({
    fixture: rvtPath,
    clashCount,
    controlsHiddenByDefault,
    screenshots: [shotLoaded, shotDetected, shotIsolated].filter(Boolean),
  }, null, 2));
} finally {
  await browser.close();
  await server.close();
}
