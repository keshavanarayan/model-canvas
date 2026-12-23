import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

function getBrowserPath() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const DWG_TEST_FILES = [
  {
    name: 'kga.dwg',
    path: path.resolve('test-models', 'kga.dwg'),
    screenshot: 'kga-dwg-viewport.png',
    closeupScreenshot: 'kga-dwg-closeup.png',
    closeupTarget: { x: 300, y: 405, zoom: 0.22 }
  },
  {
    name: 'KGA - TEMPLATE.dwg',
    path: path.resolve('test-models', 'KGA - TEMPLATE.dwg'),
    screenshot: 'kga-template-dwg-viewport.png',
    closeupScreenshot: 'kga-template-dwg-closeup.png',
    closeupTarget: { x: -7.6, y: 16.5, zoom: 0.55 }
  }
];

async function runDwgViewportTests() {
  const browserPath = getBrowserPath();
  if (!browserPath) {
    console.error('❌ Could not find Chrome or Edge executable.');
    process.exit(1);
  }

  const screenshotsDir = path.resolve('tests', 'screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  console.log(`🚀 Starting Vite local test server on port 5192...`);
  const server = await createServer({
    server: { port: 5192, host: '127.0.0.1' },
    logLevel: 'error'
  });
  await server.listen();
  const serverUrl = server.resolvedUrls?.local?.[0] || 'https://127.0.0.1:5192/';
  console.log(`✅ Vite test server running at: ${serverUrl}`);

  console.log(`🌐 Launching headless browser: ${browserPath}`);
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
      '--window-size=1600,960'
    ]
  });

  console.log('⚡ Performing initial server warmup...');
  const warmupPage = await browser.newPage();
  try {
    await warmupPage.goto(serverUrl, { waitUntil: 'networkidle2', timeout: 30000 });
  } catch (err) {
    console.log(`   Warmup note: ${err.message}`);
  }
  await warmupPage.close();

  const results = [];

  for (const dwg of DWG_TEST_FILES) {
    console.log(`\n======================================================`);
    console.log(`📂 Testing DWG File: ${dwg.name}`);
    console.log(`   Path: ${dwg.path}`);
    if (!fs.existsSync(dwg.path)) {
      console.error(`   ❌ File not found: ${dwg.path}`);
      continue;
    }

    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 960 });

    page.on('console', msg => {
      const text = msg.text();
      if (
        text.includes('[dwg.worker]') ||
        text.includes('[DwgModelLoader]') ||
        text.includes('[ProjectManager]') ||
        text.includes('[AssetManager]') ||
        text.includes('[Main]') ||
        text.toLowerCase().includes('error')
      ) {
        console.log(`   [Browser] ${text}`);
      }
    });

    page.on('pageerror', err => {
      console.error(`   [Browser Page Error] ${err.message}`);
    });

    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('rhinocloudsync-auth-session', JSON.stringify({
        access_token: 'mock-token-for-testing',
        refresh_token: 'mock-refresh-token',
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        token_type: 'bearer',
        user: {
          id: 'test-user-id-dwg',
          aud: 'authenticated',
          role: 'authenticated',
          email: 'ar.keshavanarayan@gmail.com',
          user_metadata: { full_name: 'Keshavanarayan', avatar_url: '' }
        }
      }));

      const origFetch = window.fetch;
      window.fetch = async (...args) => {
        const url = String(args[0] || '');
        if (url.includes('/auth/v1/user') || url.includes('/auth/v1/token')) {
          return new Response(JSON.stringify({
            id: 'test-user-id-dwg',
            aud: 'authenticated',
            role: 'authenticated',
            email: 'ar.keshavanarayan@gmail.com',
            user_metadata: { full_name: 'Keshavanarayan', avatar_url: '' }
          }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return origFetch.apply(this, args);
      };
    });

    try {
      console.log(`   Navigating to Prevue at ${serverUrl}...`);
      await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

      await page.waitForFunction(() => {
        const p = document.getElementById('app-preloader');
        return !p || p.classList.contains('fade-out') || p.style.display === 'none';
      }, { timeout: 10000 }).catch(() => {});

      await new Promise(r => setTimeout(r, 1000));

      console.log(`   Locating file input...`);
      await page.waitForSelector('#file-input-center', { timeout: 10000 });
      const fileInput = await page.$('#file-input-center');
      if (!fileInput) {
        throw new Error('Could not find #file-input-center element in DOM');
      }

      console.log(`   Uploading DWG file to input...`);
      await fileInput.uploadFile(dwg.path);

      console.log(`   Waiting for DWG model parsing and scene load...`);
      await page.waitForFunction(() => {
        const isNotLanding = !document.body.classList.contains('is-landing');
        const emptyModalHidden = document.getElementById('modal-empty-state')?.classList.contains('hidden');
        const loadingGone = !document.getElementById('loading-overlay') || document.getElementById('loading-overlay')?.classList.contains('hidden');
        return isNotLanding && emptyModalHidden && loadingGone;
      }, { timeout: 60000 });

      await new Promise(r => setTimeout(r, 2500));

      // Clean transient UI elements so viewport is clear
      await page.evaluate(() => {
        document.querySelectorAll('#toast-container, .toast').forEach(el => el.remove());
        const promptCard = document.querySelector('.feedback-modal, .feedback-prompt, .prompt-card');
        if (promptCard) promptCard.remove();
        const reviewModal = document.getElementById('model-review-modal');
        if (reviewModal) reviewModal.classList.add('hidden');
      });

      // Overview screenshot
      const outScreenshotPath = path.join(screenshotsDir, dwg.screenshot);
      await page.screenshot({ path: outScreenshotPath, fullPage: false });
      console.log(`   📸 Viewport overview captured: ${outScreenshotPath}`);

      // Capture isolated high-resolution screenshot of the ViewCube container
      const viewCubeElement = await page.$('#viewcube-container');
      if (viewCubeElement) {
        // Temporarily hide toolbar so isolated ViewCube card is completely unobstructed
        await page.evaluate(() => {
          const tb = document.getElementById('toolbar');
          if (tb) tb.style.visibility = 'hidden';
        });

        const vcFilename = dwg.name.toLowerCase().includes('template') ? 'kga-template-dwg-viewcube.png' : 'kga-dwg-viewcube.png';
        const vcPath = path.join(screenshotsDir, vcFilename);
        await viewCubeElement.screenshot({ path: vcPath });
        console.log(`   📸 ViewCube isolated captured: ${vcPath}`);

        await page.evaluate(() => {
          const tb = document.getElementById('toolbar');
          if (tb) tb.style.visibility = '';
        });
      }

      // Detailed close-up zoom on key drawing geometry
      await page.evaluate((target) => {
        const win = window;
        const core = win.__viewerCore;
        const controls = core?.world?.camera?.controls;
        if (controls) {
          controls.moveTo(target.x, target.y, 0, false);
          if (target.zoom && typeof controls.zoomTo === 'function') {
            controls.zoomTo(target.zoom, false);
          } else if (typeof controls.zoom === 'function') {
            controls.zoom(target.zoomMultiplier || 2, false);
          }
          controls.update(0);
        }
      }, dwg.closeupTarget);

      await new Promise(r => setTimeout(r, 1200));

      const outCloseupPath = path.join(screenshotsDir, dwg.closeupScreenshot);
      await page.screenshot({ path: outCloseupPath, fullPage: false });
      console.log(`   📸 Viewport close-up captured: ${outCloseupPath}`);

      results.push({
        file: dwg.name,
        screenshot: outScreenshotPath,
        closeup: outCloseupPath,
        success: true
      });

    } catch (err) {
      console.error(`   ❌ Failed while testing ${dwg.name}:`, err);
      const errScreenshotPath = path.join(screenshotsDir, `error-${dwg.screenshot}`);
      await page.screenshot({ path: errScreenshotPath }).catch(() => {});
    } finally {
      await page.close();
    }
  }

  await browser.close();
  await server.close();

  console.log(`\n======================================================`);
  console.log(`🏁 DWG VIEWPORT TESTS COMPLETE`);
}

runDwgViewportTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
