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
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const rvtPath = path.resolve('test-models', 'RVT - Revit', '2022 racbasicsampleproject.rvt');
const screenshotsDir = path.resolve('screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

if (!fs.existsSync(rvtPath)) {
  throw new Error(`Missing test RVT file at ${rvtPath}`);
}

const browserPath = getBrowserPath();
if (!browserPath) {
  throw new Error('Could not find Chrome or Edge executable.');
}

const server = await createServer({
  server: { port: 5195, host: '127.0.0.1', hmr: false },
  logLevel: 'error',
});
await server.listen();
const serverUrl = server.resolvedUrls?.local?.[0] || 'https://127.0.0.1:5195/';
console.log(`[E2E] Vite server ready: ${serverUrl}`);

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

const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    const txt = msg.text();
    if (!txt.includes('favicon.ico') && !txt.includes('ERR_FAILED')) {
      consoleErrors.push(txt);
    }
  }
});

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

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

try {
  await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => {
    const p = document.getElementById('app-preloader');
    return !p || p.classList.contains('fade-out') || p.style.display === 'none';
  }, { timeout: 20000 }).catch(() => {});

  // Clear caches so fresh WASM parse runs cleanly
  await page.evaluate(async () => {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names.map((n) => caches.delete(n)));
    }
  });

  await page.waitForSelector('#file-input-center', { timeout: 15000 });

  // Verify only Google Drive & Egnyte drive buttons/guides are enabled on Landing
  const driveBtnStates = await page.evaluate(() => {
    const isDisabled = (id) => {
      const el = document.getElementById(id);
      return Boolean(!el || el.hasAttribute('disabled') || el.classList.contains('disabled'));
    };
    return {
      gdriveEnabled: !isDisabled('btn-pick-gdrive') && !isDisabled('btn-guide-gdrive'),
      egnyteEnabled: !isDisabled('btn-pick-egnyte') && !isDisabled('btn-guide-egnyte'),
      otherDisabled:
        isDisabled('btn-pick-zoho') &&
        isDisabled('btn-pick-sharepoint') &&
        isDisabled('btn-pick-dropbox') &&
        isDisabled('btn-pick-box') &&
        isDisabled('btn-guide-zoho') &&
        isDisabled('btn-guide-sharepoint') &&
        isDisabled('btn-guide-dropbox'),
    };
  });
  console.log('[E2E] Landing Drive Button States:', driveBtnStates);
  assert(driveBtnStates.gdriveEnabled && driveBtnStates.egnyteEnabled && driveBtnStates.otherDisabled, 'Only Google Drive and Egnyte drive buttons/guides should be enabled');

  const fileInput = await page.$('#file-input-center');
  await fileInput.uploadFile(rvtPath);

  await page.waitForFunction(() => {
    const isNotLanding = !document.body.classList.contains('is-landing');
    const emptyHidden = document.getElementById('modal-empty-state')?.classList.contains('hidden');
    const loadingGone =
      !document.getElementById('loading-overlay') ||
      document.getElementById('loading-overlay')?.classList.contains('hidden');
    return isNotLanding && emptyHidden && loadingGone;
  }, { timeout: 120000 });

  await new Promise((r) => setTimeout(r, 2000));

  await page.waitForFunction(() => {
    const names = Array.from(document.querySelectorAll('#layer-list .layer-name')).map((el) => el.textContent?.trim());
    return names.includes('Levels') && names.includes('Grids');
  }, { timeout: 15000 });

  const uiChecks = await page.evaluate(() => {
    document.querySelectorAll('#toast-container, .toast, #model-review-modal').forEach((el) => el.remove());

    const commentsCard = document.getElementById('comments-card');
    const btnChat = document.getElementById('btn-chat');
    const btnRoomsAdd = document.getElementById('btn-rooms-add');
    const btnCreateLevel = document.querySelector('.storey-create-level-btn');
    const btnSheets = document.getElementById('btn-rvt-sheets');
    const sheetsCount = document.getElementById('rvt-sheets-count')?.textContent?.trim();

    const groupTitles = Array.from(document.querySelectorAll('#layer-list .layer-category-group-title')).map((el) => el.textContent?.trim());
    const modelGroup = document.querySelector('#layer-list .layer-category-group[data-group="model"]');
    const annGroup = document.querySelector('#layer-list .layer-category-group[data-group="annotation"]');
    const modelGroupNames = modelGroup ? Array.from(modelGroup.querySelectorAll('.layer-name')).map((el) => el.textContent?.trim()) : [];
    const annGroupNames = annGroup ? Array.from(annGroup.querySelectorAll('.layer-name')).map((el) => el.textContent?.trim()) : [];

    // Sample room mesh userData and default visibility in 3D scene
    const sampleRooms = [];
    let visibleRoomMeshes = 0;
    window.__viewerCore?.world?.scene?.three?.traverse((obj) => {
      if (obj.userData?.category === 'Rooms' || String(obj.name).startsWith('Rooms_')) {
        if (obj.visible) visibleRoomMeshes++;
        if (sampleRooms.length < 3) {
          sampleRooms.push({ name: obj.name, visible: obj.visible, userData: obj.userData });
        }
      }
    });
    const visibleRoomPills = document.querySelectorAll('.room-tag-pill:not(.hidden)').length;

    const scrollWrap = document.querySelector('#layers-card .layer-list-scroll');
    if (scrollWrap) {
      scrollWrap.scrollTop = scrollWrap.scrollHeight;
    }

    return {
      commentsHidden: !commentsCard || commentsCard.classList.contains('hidden'),
      chatHidden: Boolean(btnChat?.classList.contains('hidden')),
      noAddRoomBtn: !btnRoomsAdd,
      noCreateLevelBtn: !btnCreateLevel,
      noBottomLevelsBtn: !document.getElementById('btn-toggle-3d-levels'),
      noBottomGridsBtn: !document.getElementById('btn-toggle-3d-grids'),
      noBottomRoomsBtn: !document.getElementById('btn-room-tags'),
      sheetsBtnVisible: Boolean(btnSheets && !btnSheets.classList.contains('hidden')),
      sheetsCount,
      groupTitles,
      modelGroupNames,
      annGroupNames,
      hasModelEye: Boolean(modelGroup?.querySelector('.layer-group-toggle')),
      hasAnnEye: Boolean(annGroup?.querySelector('.layer-group-toggle')),
      roomPillCount: document.querySelectorAll('.room-tag-pill').length,
      visibleRoomPills,
      visibleRoomMeshes,
      sampleRooms,
    };
  });

  console.log('[E2E] UI & Hierarchy Checks:', JSON.stringify(uiChecks));
  assert(uiChecks.commentsHidden, 'Comments card must remain hidden');
  assert(uiChecks.chatHidden, 'Chat toolbar button must remain hidden');
  assert(uiChecks.noAddRoomBtn, '+ Add Room button must be removed');
  assert(uiChecks.noCreateLevelBtn, '+ Level button must be removed');
  assert(uiChecks.noBottomLevelsBtn && uiChecks.noBottomGridsBtn && uiChecks.noBottomRoomsBtn, 'Bottom Levels, Grids, and Rooms buttons must be removed');
  assert(uiChecks.visibleRoomPills === 0, `Room sprites must be hidden by default (got ${uiChecks.visibleRoomPills})`);
  assert(uiChecks.visibleRoomMeshes === 0, `Room geometry must be hidden by default (got ${uiChecks.visibleRoomMeshes})`);
  assert(uiChecks.sheetsBtnVisible && Number(uiChecks.sheetsCount) > 0, `Sheets button should be visible (got ${uiChecks.sheetsCount})`);
  assert(uiChecks.groupTitles.includes('Model Categories') && uiChecks.groupTitles.includes('Annotation Categories'), 'Hierarchy must separate Model Categories and Annotation Categories');
  assert(uiChecks.hasModelEye && uiChecks.hasAnnEye, 'Both Model Categories and Annotation Categories must have group eye toggles');
  assert(!uiChecks.modelGroupNames.includes('Grids') && !uiChecks.modelGroupNames.includes('Dimensions'), 'Grids and Dimensions must NOT sit in Model Categories');
  assert(uiChecks.annGroupNames.includes('Levels') && uiChecks.annGroupNames.includes('Grids') && uiChecks.annGroupNames.includes('Dimensions'), 'Levels, Grids, and Dimensions must be inside Annotation Categories');

  // Assert real room data extracted for 2D CSS badges
  assert(uiChecks.annGroupNames.some((n) => n.includes('Kitchen & Dining')), `Expected real room name in Annotation Categories Rooms list, got: ${uiChecks.annGroupNames.join(', ')}`);

  // Test Annotation Categories group eye toggle
  const annToggleRes = await page.evaluate(() => {
    const eye = document.querySelector('#layer-list .layer-category-group[data-group="annotation"] .layer-group-toggle');
    if (!eye) return { ok: false };
    eye.click();
    let gridVisOff = null;
    window.__viewerCore?.world?.scene?.three?.traverse((obj) => {
      if (obj.userData?.isGridGroup) gridVisOff = obj.visible;
    });
    eye.click();
    let gridVisOn = null;
    window.__viewerCore?.world?.scene?.three?.traverse((obj) => {
      if (obj.userData?.isGridGroup) gridVisOn = obj.visible;
    });
    return { ok: true, gridVisOff, gridVisOn };
  });
  console.log('[E2E] Annotation Group Eye Toggle:', annToggleRes);
  assert(annToggleRes.ok && annToggleRes.gridVisOff === false && annToggleRes.gridVisOn === true, 'Annotation Categories group eye must toggle annotation & grid visibility');

  // Dismiss feedback modal only after waiting and re-check cleanly
  await page.evaluate(() => {
    document.querySelectorAll('#toast-container, .toast, #model-review-modal').forEach((el) => el.remove());
  });

  const s1 = path.join(screenshotsDir, '01-rvt-3d-hierarchy.png');
  await page.screenshot({ path: s1, fullPage: false });
  console.log('[E2E] Saved:', s1);

  // Open Revit 2D Sheets
  await page.click('#btn-rvt-sheets');
  await page.waitForFunction(() => {
    return (
      document.body.classList.contains('is-sheets-mode') &&
      document.getElementById('sheets-loading-pill')?.classList.contains('hidden')
    );
  }, { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 800));

  const inspectCurrentSheet = async () => page.evaluate(() => {
    const svg = document.getElementById('sheets-svg-canvas');
    const layer = document.getElementById('sheets-drawing-layer');
    const svgRect = svg?.getBoundingClientRect();
    let bbox = { x: 0, y: 0, width: 0, height: 0 };
    try {
      const b = layer?.getBBox();
      if (b) bbox = { x: b.x, y: b.y, width: b.width, height: b.height };
    } catch {}
    return {
      title: document.getElementById('sheets-active-title')?.textContent?.trim(),
      viewBox: svg?.getAttribute('viewBox'),
      svgWidth: svgRect?.width || 0,
      svgHeight: svgRect?.height || 0,
      bbox,
      rectCount: document.querySelectorAll('#sheets-drawing-layer rect').length,
      pathCount: document.querySelectorAll('#sheets-drawing-layer path').length,
      cutPathCount: document.querySelectorAll('#sheets-drawing-layer path.sheet-cut-path').length,
      projPathCount: document.querySelectorAll('#sheets-drawing-layer path.sheet-proj-path').length,
      vpCount: document.querySelectorAll('#sheets-drawing-layer .sheet-vp-group').length,
      imageCount: document.querySelectorAll('#sheets-drawing-layer image').length,
      textCount: document.querySelectorAll('#sheets-drawing-layer text').length,
    };
  });

  // Verify ViewCube, Navigation pill, Rooms card, and Hierarchy are hidden cleanly in Sheets Mode
  const sheetsOverlayClean = await page.evaluate(() => {
    const isHidden = (el) => !el || getComputedStyle(el).display === 'none';
    return {
      viewCubeHidden: isHidden(document.querySelector('.viewcube-container')),
      navHintHidden: isHidden(document.getElementById('nav-hint')),
      roomsCardHidden: isHidden(document.getElementById('rooms-card')),
      rightStackHidden: isHidden(document.querySelector('.right-sidebar-stack')),
    };
  });
  console.log('[E2E] Sheets Overlay Isolation:', sheetsOverlayClean);
  assert(sheetsOverlayClean.viewCubeHidden && sheetsOverlayClean.navHintHidden && sheetsOverlayClean.roomsCardHidden && sheetsOverlayClean.rightStackHidden, '3D overlays must hide in Sheets Mode');

  const sheet1Metrics = await inspectCurrentSheet();
  console.log('[E2E] Sheet 1 Metrics:', JSON.stringify(sheet1Metrics));
  await page.screenshot({ path: path.join(screenshotsDir, '02-rvt-sheets-sheet1.png'), fullPage: false });

  // Assert uniform paper rect size across all project sheets
  const firstPaperDims = await page.evaluate(() => {
    const r = document.querySelector('#sheets-drawing-layer .sheet-paper-rect');
    return { w: Number(r?.getAttribute('width')), h: Number(r?.getAttribute('height')) };
  });

  // Cycle through remaining sheets and capture Plans sheet (A102) or multi-viewport sheet (A104)
  const sheetButtonsCount = await page.evaluate(() => document.querySelectorAll('#sheets-list-items .sheets-list-item').length);
  let planIdx = -1;
  for (let i = 1; i < sheetButtonsCount; i++) {
    const prevTitle = await page.evaluate(() => document.getElementById('sheets-active-title')?.textContent?.trim());
    await page.evaluate((idx) => {
      document.querySelectorAll('#sheets-list-items .sheets-list-item')[idx]?.click();
    }, i);
    await page.waitForFunction((pt) => {
      return (
        document.getElementById('sheets-active-title')?.textContent?.trim() !== pt &&
        document.getElementById('sheets-loading-pill')?.classList.contains('hidden')
      );
    }, { timeout: 60000 }, prevTitle);
    await new Promise((r) => setTimeout(r, 700));
    const m = await inspectCurrentSheet();
    const curPaperDims = await page.evaluate(() => {
      const r = document.querySelector('#sheets-drawing-layer .sheet-paper-rect');
      return { w: Number(r?.getAttribute('width')), h: Number(r?.getAttribute('height')) };
    });
    assert(Math.abs(curPaperDims.w - firstPaperDims.w) < 0.1 && Math.abs(curPaperDims.h - firstPaperDims.h) < 0.1, `Paper size must match across sheets (expected ${firstPaperDims.w}x${firstPaperDims.h}, got ${curPaperDims.w}x${curPaperDims.h})`);
    console.log(`[E2E] Sheet ${i + 1} Metrics:`, JSON.stringify(m));
    if (m.title?.includes('A102')) {
      planIdx = i;
      await page.screenshot({ path: path.join(screenshotsDir, '03-rvt-sheets-plan.png'), fullPage: false });
    } else if (m.pathCount > 0 && planIdx === -1) {
      planIdx = i;
    }
  }

  assert(planIdx !== -1, 'At least one sheet must render vector linework paths');

  // Switch back to the plan sheet with vector paths to test Measure + Markup
  const curTitle = await page.evaluate(() => document.getElementById('sheets-active-title')?.textContent?.trim());
  await page.evaluate((idx) => {
    document.querySelectorAll('#sheets-list-items .sheets-list-item')[idx]?.click();
  }, planIdx);
  await page.waitForFunction((pt) => {
    const sameAlready = document.querySelectorAll('#sheets-list-items .sheets-list-item.is-active').length > 0;
    return sameAlready && document.getElementById('sheets-loading-pill')?.classList.contains('hidden') && document.querySelectorAll('#sheets-drawing-layer path').length > 0;
  }, { timeout: 30000 }, curTitle);
  await new Promise((r) => setTimeout(r, 500));

  // Scale-Aware Measurement on Sheet
  await page.click('#btn-measurement');
  await new Promise((r) => setTimeout(r, 200));
  const vpBox = await page.evaluate(() => {
    const vp = document.querySelector('#sheets-drawing-layer .sheet-vp-frame');
    if (!vp) return null;
    const r = vp.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  assert(vpBox && vpBox.w > 30 && vpBox.h > 30, 'Viewport frame bounding rect must be visible');
  await page.mouse.click(vpBox.x + vpBox.w * 0.3, vpBox.y + vpBox.h * 0.5);
  await new Promise((r) => setTimeout(r, 150));
  await page.mouse.click(vpBox.x + vpBox.w * 0.7, vpBox.y + vpBox.h * 0.5);
  await new Promise((r) => setTimeout(r, 250));

  const dimLabel = await page.evaluate(() => document.querySelector('#sheets-measure-layer .sheet-dim-badge-text')?.textContent?.trim() || null);
  console.log('[E2E] Sheet Dimension Label:', dimLabel);
  assert(dimLabel && dimLabel.includes('(1:'), `Sheet dimension label must show viewport scale (got ${dimLabel})`);

  // Direct Markup (K) on Sheet
  await page.click('#btn-mode-markup');
  await new Promise((r) => setTimeout(r, 250));
  const pinHiddenAfterEnable = await page.evaluate(() => Boolean(document.getElementById('btn-markup-repin')?.classList.contains('hidden')));
  assert(pinHiddenAfterEnable, 'Pin button must remain hidden when Markup toolbar activates');
  await page.mouse.move(vpBox.x + vpBox.w * 0.25, vpBox.y + vpBox.h * 0.25);
  await page.mouse.down();
  await page.mouse.move(vpBox.x + vpBox.w * 0.55, vpBox.y + vpBox.h * 0.4, { steps: 8 });
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 300));

  await page.screenshot({ path: path.join(screenshotsDir, '04-rvt-sheets-measure-markup.png'), fullPage: false });

  // Exit markup and test Open in 3D
  await page.click('#btn-markup-close');
  await new Promise((r) => setTimeout(r, 200));
  await page.click('#btn-sheet-open-3d');
  await new Promise((r) => setTimeout(r, 700));
  const returnedTo3d = await page.evaluate(() => !document.body.classList.contains('is-sheets-mode'));
  assert(returnedTo3d, 'Open in 3D must exit Sheets Mode');

  // Focus Kitchen & Dining room in Annotation Categories to reveal its sprite, click sprite, and verify Properties metadata
  await page.evaluate(() => {
    const annGroup = document.querySelector('#layer-list .layer-category-group[data-group="annotation"]');
    const chevron = annGroup?.querySelector('.layer-row .layer-chevron');
    chevron?.closest('.layer-row')?.click();
    const roomRows = Array.from(annGroup?.querySelectorAll('.layer-children .layer-row') || []);
    const targetRow = roomRows.find((r) => r.textContent?.includes('Kitchen & Dining')) || roomRows[0];
    targetRow?.click();
  });
  await new Promise((r) => setTimeout(r, 700));

  const spriteAndProps = await page.evaluate(() => {
    const visiblePills = Array.from(document.querySelectorAll('.room-tag-pill:not(.hidden)'));
    const pillWithData = visiblePills.find((p) => p.querySelector('.room-tag-data') !== null);
    const kitchenPill = visiblePills.find((p) => p.textContent?.includes('Kitchen & Dining')) || visiblePills[0];
    const pillNumber = kitchenPill?.querySelector('.room-tag-number')?.textContent?.trim() || '';
    const pillName = kitchenPill?.querySelector('.room-tag-name')?.textContent?.trim() || '';
    kitchenPill?.click();

    const panel = document.getElementById('properties-panel');
    const propText = document.getElementById('prop-core')?.textContent || '';
    return {
      visiblePillCount: visiblePills.length,
      hasDataInPill: Boolean(pillWithData),
      pillNumber,
      pillName,
      propsOpen: Boolean(panel && !panel.classList.contains('hidden') && !panel.classList.contains('collapsed')),
      propText,
    };
  });
  console.log('[E2E] Room Sprite & Properties:', JSON.stringify(spriteAndProps));
  assert(spriteAndProps.visiblePillCount > 0 && !spriteAndProps.hasDataInPill, 'Room sprite must show only room number and name without extra chips');
  assert(spriteAndProps.pillName.includes('Kitchen') && spriteAndProps.propsOpen && spriteAndProps.propText.includes('73.35'), 'Clicking room sprite must open Properties with room metadata');

  await page.screenshot({ path: path.join(screenshotsDir, '05-rvt-rooms-2d-css.png'), fullPage: false });

  assert(pageErrors.length === 0, `Page errors occurred: ${pageErrors.join(' | ')}`);
  console.log('[E2E] ALL CHECKS PASSED!');
} finally {
  await browser.close();
  await server.close();
}
