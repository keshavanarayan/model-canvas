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

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

const rvtPath = process.env.RVT_FIXTURE || path.resolve('test-models', 'RVT - Revit', 'VPAC.rvt');
if (!fs.existsSync(rvtPath)) {
  throw new Error(`Missing large Revit fixture at ${rvtPath}. Set RVT_FIXTURE to a local .rvt file.`);
}

const browserPath = getBrowserPath();
if (!browserPath) throw new Error('Could not find Chrome or Edge executable.');

const server = await createServer({
  server: { port: 5195, host: '127.0.0.1', hmr: false },
  logLevel: 'error',
});
await server.listen();
const serverUrl = server.resolvedUrls?.local?.[0] || 'https://127.0.0.1:5195/';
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
  await page.setViewport({ width: 1600, height: 960 });
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error?.message || String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.evaluateOnNewDocument(() => {
    const user = {
      id: 'large-rvt-e2e-user',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'large-rvt-e2e@example.com',
      user_metadata: { full_name: 'Large Revit E2E' },
    };
    localStorage.setItem('rhinocloudsync-auth-session', JSON.stringify({
      access_token: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJsYXJnZS1ydnQtZTJlLXVzZXIiLCJhdWQiOiJhdXRoZW50aWNhdGVkIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQiLCJleHAiOjk5OTk5OTk5OTl9.signature',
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

  await page.evaluate(async () => {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  });

  const progressSamples = [];
  let sampleProgress = true;
  const sampler = (async () => {
    while (sampleProgress) {
      try {
        const sample = await page.evaluate(() => {
          const overlay = document.getElementById('loading-overlay');
          const fill = document.getElementById('loading-progress');
          return {
            visible: Boolean(overlay && !overlay.classList.contains('hidden')),
            message: document.getElementById('loading-text')?.textContent?.trim() || '',
            indeterminate: Boolean(fill?.classList.contains('indeterminate')),
          };
        });
        if (sample.visible) progressSamples.push(sample);
      } catch {
        // The page can be busy while the large file is being parsed.
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  })();

  const loadFile = async () => {
    await page.$eval('#file-input-center', (input) => { input.value = ''; });
    const startedAt = Date.now();
    await (await page.$('#file-input-center')).uploadFile(rvtPath);
    try {
      await page.waitForFunction(
        (loadedMessage) => Array.from(document.querySelectorAll('.toast'))
          .some((toast) => toast.textContent?.includes(loadedMessage)),
        { timeout: 180000 },
        `Loaded ${path.basename(rvtPath)}`
      );
    } catch (error) {
      const state = await page.evaluate(() => ({
        landing: document.body.classList.contains('is-landing'),
        loadingText: document.getElementById('loading-text')?.textContent?.trim(),
        loadingSubtext: document.getElementById('loading-subtext')?.textContent?.trim(),
        layerCount: document.querySelectorAll('#layer-list .layer-name').length,
        toasts: Array.from(document.querySelectorAll('.toast')).map((toast) => toast.textContent?.trim()),
      }));
      throw new Error(`${error.message}; load state: ${JSON.stringify(state)}; console errors: ${consoleErrors.join(' | ')}`);
    }
    return +((Date.now() - startedAt) / 1000).toFixed(2);
  };

  const bumpNextUploadTimestamp = async () => {
    await page.evaluate(() => {
      window.addEventListener('change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.id !== 'file-input-center' || !input.files?.[0]) return;

        const source = input.files[0];
        const versionedFile = new File([source], source.name, {
          type: source.type,
          lastModified: source.lastModified + 1000,
        });
        const transfer = new DataTransfer();
        transfer.items.add(versionedFile);
        input.files = transfer.files;
      }, { capture: true, once: true });
    });
  };

  const waitForProcessedCacheCount = async (count) => {
    await page.waitForFunction(async (minimumCount) => {
      const names = await caches.keys();
      let found = 0;
      for (const name of names) {
        if (!name.includes('processed-cache')) continue;
        const cache = await caches.open(name);
        const keys = await cache.keys();
        found += keys.filter((key) => key.url.includes('/processed/VPAC.rvt_')).length;
      }
      return found >= minimumCount;
    }, { timeout: 120000 }, count);
  };

  const coldSeconds = await loadFile();
  sampleProgress = false;
  await sampler;

  const coldState = await page.evaluate(() => {
    let visibleMeshes = 0;
    window.__viewerCore?.world?.scene?.three?.traverse((object) => {
      if (object.isMesh && object.visible) visibleMeshes++;
    });
    return {
      layerCount: document.querySelectorAll('#layer-list .layer-name').length,
      visibleMeshes,
    };
  });
  assert(coldSeconds < 180, `Cold load took ${coldSeconds}s; expected under 180s.`);
  assert(coldState.layerCount > 0 && coldState.visibleMeshes > 0, 'Cold load should produce visible model geometry and layers.');
  assert(progressSamples.some((sample) => sample.message === 'Indexing Revit records...' && sample.indeterminate),
    'Loading overlay should show indeterminate progress during Revit indexing.');
  assert(progressSamples.some((sample) => sample.message.includes('Generating 3D surfaces')),
    'Loading overlay should show geometry-generation progress.');

  await waitForProcessedCacheCount(1);

  await page.click('#btn-home');
  await page.waitForFunction(() => document.body.classList.contains('is-landing'), { timeout: 30000 });
  await page.waitForSelector('#file-input-center', { timeout: 15000 });
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((toast) => toast.remove()));

  await bumpNextUploadTimestamp();
  const changedVersionSeconds = await loadFile();
  assert(changedVersionSeconds < 180, `Changed-version load took ${changedVersionSeconds}s; expected under 180s.`);
  await waitForProcessedCacheCount(2);

  await page.click('#btn-home');
  await page.waitForFunction(() => document.body.classList.contains('is-landing'), { timeout: 30000 });
  await page.waitForSelector('#file-input-center', { timeout: 15000 });
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((toast) => toast.remove()));
  await bumpNextUploadTimestamp();

  const warmSeconds = await loadFile();
  const warmState = await page.evaluate(() => {
    let visibleMeshes = 0;
    window.__viewerCore?.world?.scene?.three?.traverse((object) => {
      if (object.isMesh && object.visible) visibleMeshes++;
    });
    return {
      layerCount: document.querySelectorAll('#layer-list .layer-name').length,
      visibleMeshes,
    };
  });
  assert(warmSeconds < 15, `Cached reopen took ${warmSeconds}s; expected under 15s.`);
  assert(warmState.layerCount > 0 && warmState.visibleMeshes > 0, 'Cached reopen should restore model geometry and layers.');
  assert(pageErrors.length === 0, `Browser page errors: ${pageErrors.join(' | ')}`);

  console.log(JSON.stringify({ coldSeconds, changedVersionSeconds, warmSeconds, coldState, warmState, progressSamples }, null, 2));
} finally {
  await browser.close();
  await server.close();
}
