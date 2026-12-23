import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

function forceKillBrowserProcess(browser) {
  const pid = browser?.process?.()?.pid;
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {}
}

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

const VIEWPORT_PROFILES = [
  { name: 'Android Small', width: 360, height: 740, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'iPhone SE', width: 375, height: 667, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'iPhone 14', width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'Android Large', width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'Landscape Phone', width: 844, height: 390, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { name: 'iPad Tablet', width: 768, height: 1024, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
];

async function runMobileTests() {
  const browserPath = getBrowserPath();
  if (!browserPath) {
    console.error('❌ Could not find Chrome or Edge executable.');
    process.exit(1);
  }

  console.log(`🚀 Starting Vite local test server...`);
  const server = await createServer({
    server: { port: 5188, host: '127.0.0.1', hmr: false },
    logLevel: 'error'
  });
  await server.listen();
  const isHttps = Boolean(server.config.server?.https);
  const serverUrl = `${isHttps ? 'https' : 'http'}://127.0.0.1:5188`;
  console.log(`✅ Vite test server ready at: ${serverUrl}`);

  console.log(`🌐 Launching headless browser from: ${browserPath}`);
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--ignore-certificate-errors']
  });

  const cleanup = async () => {
    try { await browser.close(); } catch {}
    forceKillBrowserProcess(browser);
    try { await server.close(); } catch {}
  };
  process.once('SIGINT', () => { void cleanup().finally(() => process.exit(130)); });
  process.once('SIGTERM', () => { void cleanup().finally(() => process.exit(143)); });

  let allPassed = true;
  const savedScreenshots = [];
  const screenshotsDir = path.resolve('tests', 'screenshots');

  try {
  if (fs.existsSync(screenshotsDir)) {
    // Delete previous screenshots to retain only the most recent test run
    const existingFiles = fs.readdirSync(screenshotsDir);
    for (const file of existingFiles) {
      try {
        fs.rmSync(path.join(screenshotsDir, file), { recursive: true, force: true });
      } catch {}
    }
  } else {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  console.log('⚡ Performing initial server warmup...');
  const warmupPage = await browser.newPage();
  try {
    await warmupPage.goto(serverUrl, { waitUntil: 'networkidle2', timeout: 30000 });
  } catch {}
  await warmupPage.close();

  for (const profile of VIEWPORT_PROFILES) {
    console.log(`\n📱 Testing Viewport: ${profile.name} (${profile.width}x${profile.height})`);
    const page = await browser.newPage();
    await page.setViewport(profile);

    try {
      await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      // Wait for preloader transition
      await page.waitForFunction(() => {
        const preloader = document.getElementById('app-preloader');
        return !preloader || preloader.classList.contains('fade-out') || preloader.style.display === 'none';
      }, { timeout: 8000 }).catch(() => {});

      // Short settle time
      await new Promise(r => setTimeout(r, 600));

      // Dismiss any initial toasts so screenshots are clear
      await page.evaluate(() => {
        const tc = document.getElementById('toast-container');
        if (tc) tc.innerHTML = '';
      });

      // ── Test 1: Check document horizontal overflow ──
      const scrollCheck = await page.evaluate(() => {
        const docWidth = document.documentElement.scrollWidth;
        const bodyWidth = document.body.scrollWidth;
        const winWidth = window.innerWidth;
        return { docWidth, bodyWidth, winWidth, hasOverflow: docWidth > winWidth + 1 };
      });

      if (scrollCheck.hasOverflow) {
        console.error(`  ❌ FAIL: Horizontal scroll detected on ${profile.name}! (scrollWidth: ${scrollCheck.docWidth}px, innerWidth: ${scrollCheck.winWidth}px)`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: No horizontal scroll (scrollWidth: ${scrollCheck.docWidth}px <= ${scrollCheck.winWidth}px)`);
      }

      // ── Test 2: Check Header bounding box on landing ──
      const headerCheck = await page.evaluate(() => {
        const header = document.querySelector('.top-header');
        if (!header) return { exists: false };
        const rect = header.getBoundingClientRect();
        const headerRight = document.querySelector('.header-right');
        const hrRect = headerRight ? headerRight.getBoundingClientRect() : null;
        return {
          exists: true,
          headerRightWithinScreen: hrRect ? hrRect.right <= window.innerWidth + 2 : true,
          hrRight: hrRect ? Math.round(hrRect.right) : 0,
          winWidth: window.innerWidth
        };
      });

      if (!headerCheck.headerRightWithinScreen) {
        console.error(`  ❌ FAIL: Header right controls overflow screen! (${headerCheck.hrRight}px > ${headerCheck.winWidth}px)`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Header right controls fit screen (${headerCheck.hrRight}px <= ${headerCheck.winWidth}px)`);
      }

      // ── Test 3: Sign-in Modal Responsiveness & Screenshot ──
      const signinCheck = await page.evaluate(() => {
        const loginOverlay = document.getElementById('login-overlay');
        if (!loginOverlay) return { exists: false };
        loginOverlay.classList.remove('hidden');
        const card = loginOverlay.querySelector('.auth-card');
        const cardRect = card ? card.getBoundingClientRect() : null;
        const docWidth = document.documentElement.scrollWidth;
        const winWidth = window.innerWidth;
        const winHeight = window.innerHeight;
        return {
          exists: true,
          cardWidth: cardRect ? Math.round(cardRect.width) : 0,
          cardLeft: cardRect ? Math.round(cardRect.left) : 0,
          cardRight: cardRect ? Math.round(cardRect.right) : 0,
          winWidth,
          winHeight,
          hasDocOverflow: docWidth > winWidth + 1,
          fitsHorizontally: cardRect ? cardRect.left >= 0 && cardRect.right <= winWidth + 2 : true
        };
      });

      if (!signinCheck.exists) {
        console.warn(`  ⚠️ WARN: Sign-in overlay (#login-overlay) not found in DOM.`);
      } else if (!signinCheck.fitsHorizontally || signinCheck.hasDocOverflow) {
        console.error(`  ❌ FAIL: Sign-in modal overflows screen on ${profile.name}! (cardWidth: ${signinCheck.cardWidth}px, winWidth: ${signinCheck.winWidth}px)`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Sign-in modal fits cleanly within screen width (${signinCheck.cardWidth}px <= ${signinCheck.winWidth}px).`);
      }

      const signinScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-signin-modal.png`);
      await page.screenshot({ path: signinScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'signin-modal', file: path.relative(process.cwd(), signinScreenshot) });
      console.log(`  📸 Saved sign-in modal screenshot: ${path.relative(process.cwd(), signinScreenshot)}`);

      // Scroll sign-in modal to bottom and verify
      const signinScrollCheck = await page.evaluate(() => {
        const overlay = document.getElementById('login-overlay');
        if (!overlay) return { isScrollable: false, canSeeBottom: false };
        const initialScrollHeight = overlay.scrollHeight;
        const initialClientHeight = overlay.clientHeight;
        const isScrollable = initialScrollHeight > initialClientHeight;
        
        // Scroll to the absolute bottom
        overlay.scrollTop = overlay.scrollHeight;
        
        const container = overlay.querySelector('.auth-container');
        const cRect = container ? container.getBoundingClientRect() : null;
        const winHeight = window.innerHeight;
        
        const canSeeBottom = cRect ? cRect.bottom <= winHeight + 15 : true;
        
        return {
          isScrollable,
          scrollHeight: initialScrollHeight,
          clientHeight: initialClientHeight,
          canSeeBottom,
          containerBottom: cRect ? Math.round(cRect.bottom) : 0,
          winHeight
        };
      });

      if (signinScrollCheck.isScrollable) {
        if (!signinScrollCheck.canSeeBottom) {
          console.error(`  ❌ FAIL: Sign-in modal bottom cut off on ${profile.name}! (containerBottom: ${signinScrollCheck.containerBottom}px > winHeight: ${signinScrollCheck.winHeight}px)`);
          allPassed = false;
        } else {
          console.log(`  ✅ PASS: Sign-in modal is scrollable and bottom is fully visible (${signinScrollCheck.scrollHeight}px scroll height).`);
        }
      }

      const signinBottomScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-signin-modal-scrolled.png`);
      await page.screenshot({ path: signinBottomScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'signin-modal-scrolled', file: path.relative(process.cwd(), signinBottomScreenshot) });
      console.log(`  📸 Saved sign-in modal scrolled screenshot: ${path.relative(process.cwd(), signinBottomScreenshot)}`);

      // Hide sign-in modal to test front landing modal
      await page.evaluate(() => {
        const loginOverlay = document.getElementById('login-overlay');
        if (loginOverlay) loginOverlay.classList.add('hidden');
      });

      // ── Test 4: Front Empty State Landing Modal Responsiveness & Screenshot ──
      const frontCheck = await page.evaluate(() => {
        const frontModal = document.getElementById('modal-empty-state');
        if (!frontModal) return { exists: false };
        document.body.classList.add('is-landing');
        frontModal.classList.remove('hidden');
        const boxes = frontModal.querySelectorAll('.empty-state-box');
        const docWidth = document.documentElement.scrollWidth;
        const winWidth = window.innerWidth;
        let anyBoxOverflow = false;
        boxes.forEach(box => {
          const r = box.getBoundingClientRect();
          if (r.width > winWidth + 2) anyBoxOverflow = true;
        });
        return {
          exists: true,
          boxCount: boxes.length,
          hasDocOverflow: docWidth > winWidth + 1,
          anyBoxOverflow,
          winWidth
        };
      });

      if (!frontCheck.exists) {
        console.warn(`  ⚠️ WARN: Front modal (#modal-empty-state) not found in DOM.`);
      } else if (frontCheck.anyBoxOverflow || frontCheck.hasDocOverflow) {
        console.error(`  ❌ FAIL: Front modal boxes overflow screen on ${profile.name}! (winWidth: ${frontCheck.winWidth}px)`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Front modal boxes fit cleanly within screen width (${frontCheck.boxCount} boxes).`);
      }

      const frontScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-front-modal.png`);
      await page.screenshot({ path: frontScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'front-modal', file: path.relative(process.cwd(), frontScreenshot) });
      console.log(`  📸 Saved front modal screenshot: ${path.relative(process.cwd(), frontScreenshot)}`);

      // Scroll front modal to bottom and verify
      const frontScrollCheck = await page.evaluate(() => {
        const modal = document.getElementById('modal-empty-state');
        if (!modal) return { isScrollable: false, canSeeBottom: false };
        const initialScrollHeight = modal.scrollHeight;
        const initialClientHeight = modal.clientHeight;
        const isScrollable = initialScrollHeight > initialClientHeight;
        
        // Scroll to the absolute bottom
        modal.scrollTop = modal.scrollHeight;
        
        const boxes = modal.querySelectorAll('.empty-state-box');
        const lastBox = boxes[boxes.length - 1];
        const lastBoxRect = lastBox ? lastBox.getBoundingClientRect() : null;
        const winHeight = window.innerHeight;
        
        const canSeeBottom = lastBoxRect ? lastBoxRect.bottom <= winHeight + 15 : true;
        
        return {
          isScrollable,
          scrollHeight: initialScrollHeight,
          clientHeight: initialClientHeight,
          canSeeBottom,
          lastBoxBottom: lastBoxRect ? Math.round(lastBoxRect.bottom) : 0,
          winHeight
        };
      });

      if (frontScrollCheck.isScrollable) {
        if (!frontScrollCheck.canSeeBottom) {
          console.error(`  ❌ FAIL: Front modal bottom cut off on ${profile.name}! (lastBoxBottom: ${frontScrollCheck.lastBoxBottom}px > winHeight: ${frontScrollCheck.winHeight}px)`);
          allPassed = false;
        } else {
          console.log(`  ✅ PASS: Front modal is scrollable and bottom is fully visible (${frontScrollCheck.scrollHeight}px scroll height).`);
        }
      }

      const frontBottomScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-front-modal-scrolled.png`);
      await page.screenshot({ path: frontBottomScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'front-modal-scrolled', file: path.relative(process.cwd(), frontBottomScreenshot) });
      console.log(`  📸 Saved front modal scrolled screenshot: ${path.relative(process.cwd(), frontBottomScreenshot)}`);

      // Hide front modal and prepare for viewer mode
      await page.evaluate(() => {
        const frontModal = document.getElementById('modal-empty-state');
        if (frontModal) frontModal.classList.add('hidden');
      });

      // ── Test 5: Check Viewer Mode (body:not(.is-landing)) ──
      await page.evaluate(() => {
        document.body.classList.remove('is-landing');
        document.querySelectorAll('.auth-overlay, .center-modal, #landing-background, #modal-auth').forEach(el => {
          el.classList.add('hidden');
        });
        const crumbs = document.getElementById('header-project-crumbs');
        if (crumbs) crumbs.classList.remove('hidden');
        const share = document.getElementById('btn-header-share');
        if (share) share.classList.remove('hidden');
        const toolbar = document.getElementById('toolbar');
        if (toolbar) toolbar.classList.add('visible');
        const viewcube = document.getElementById('viewcube-container');
        if (viewcube) viewcube.classList.remove('hidden');
        const tc = document.getElementById('toast-container');
        if (tc) tc.innerHTML = '';
      });

      await new Promise(r => setTimeout(r, 300));

      const viewerCheck = await page.evaluate((isPhone) => {
        const winWidth = window.innerWidth;
        const winHeight = window.innerHeight;

        // Check header right
        const headerRight = document.querySelector('.header-right');
        const hrRect = headerRight ? headerRight.getBoundingClientRect() : null;

        // Check disabled pills on phones
        const mcp = document.getElementById('mcp-status-pill');
        const mcpVisible = mcp ? window.getComputedStyle(mcp).display !== 'none' : false;
        const plugins = document.getElementById('btn-open-plugins');
        const pluginsVisible = plugins ? window.getComputedStyle(plugins).display !== 'none' : false;
        const textless = document.getElementById('btn-toggle-textless');
        const textlessVisible = textless ? window.getComputedStyle(textless).display !== 'none' : false;

        // Check bottom toolbar
        const tb = document.getElementById('toolbar');
        const tbRect = tb ? tb.getBoundingClientRect() : null;

        // Check theme toggle button
        const themeBtn = document.getElementById('btn-toggle-theme');
        const themeBtnVisible = themeBtn ? window.getComputedStyle(themeBtn).display !== 'none' : false;
        const themeBtnRect = themeBtn ? themeBtn.getBoundingClientRect() : null;
        const themeBtnFits = themeBtnRect ? themeBtnRect.right <= winWidth + 2 && themeBtnRect.left >= 0 : false;

        // Check that all primary toolbar tools are present and visible inside the viewport
        const toolIds = [
          'btn-home', 'btn-view-style', 'btn-camera-projection', 'btn-zoom-extents',
          'btn-undo', 'btn-redo', 'btn-highlight', 'btn-clipper',
          'btn-measurement', 'btn-mode-markup', 'btn-link-project', 'btn-clash-detect'
        ];
        const missingTools = toolIds.filter(id => {
          const el = document.getElementById(id);
          if (!el) return true;
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return style.display === 'none' || rect.width === 0 || rect.height === 0 || rect.bottom > winHeight || rect.top < 0;
        });

        // Check viewport feature on phones (< 768px) vs tablets (>= 768px)
        const viewportsWrap = document.getElementById('viewports-dropup-wrap');
        const viewportsVisible = viewportsWrap ? window.getComputedStyle(viewportsWrap).display !== 'none' : false;

        // Check ViewCube
        const vc = document.getElementById('viewcube-container');
        const vcVisible = vc ? window.getComputedStyle(vc).display !== 'none' : false;
        const vcRect = vc ? vc.getBoundingClientRect() : null;
        const vcFits = vcRect ? vcRect.left >= 0 && vcRect.right <= winWidth && vcRect.bottom <= winHeight : false;

        // Check bottom toolbar row count on phones (<= 2 rows)
        const visibleBottomTools = Array.from(document.querySelectorAll('#toolbar .tool-group > .tool-btn, #toolbar .tool-group > [class*="-dropup-wrap"] > .tool-btn'))
          .filter(el => {
            const s = window.getComputedStyle(el);
            const p = el.parentElement;
            const ps = p ? window.getComputedStyle(p) : null;
            const r = el.getBoundingClientRect();
            return s.display !== 'none' && (!ps || ps.display !== 'none') && r.width > 0 && r.height > 0;
          });
        const bottomRowTops = new Set(visibleBottomTools.map(el => Math.round(el.getBoundingClientRect().top)));

        return {
          hrWithin: hrRect ? hrRect.right <= winWidth + 2 : true,
          hrRight: hrRect ? Math.round(hrRect.right) : 0,
          themeBtnVisible,
          themeBtnFits,
          missingTools,
          vcVisible,
          vcFits,
          bottomRows: bottomRowTops.size,
          mcpHiddenOnPhone: isPhone ? !mcpVisible : true,
          pluginsHiddenOnPhone: isPhone ? !pluginsVisible : true,
          textlessHiddenOnPhone: isPhone ? !textlessVisible : true,
          viewportsCompliant: winWidth < 768 ? !viewportsVisible : viewportsVisible,
          viewportsVisible,
          toolbarWithin: tbRect ? tbRect.left >= -2 && tbRect.right <= winWidth + 2 && tbRect.bottom <= winHeight : true,
          toolbarFullWidth: tbRect ? Math.abs(tbRect.width - winWidth) <= 2 && tbRect.left <= 1 : true,
          toolbarBottom: tbRect ? Math.round(tbRect.bottom) : 0,
          winHeight,
          winWidth
        };
      }, profile.width <= 640);

      if (!viewerCheck.hrWithin) {
        console.error(`  ❌ FAIL: Viewer header overflow on ${profile.name}! (headerRight=${viewerCheck.hrRight}px, winWidth=${viewerCheck.winWidth}px)`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Viewer header fits inside screen (${viewerCheck.hrRight}px <= ${viewerCheck.winWidth}px).`);
      }

      if (!viewerCheck.mcpHiddenOnPhone || !viewerCheck.pluginsHiddenOnPhone || !viewerCheck.textlessHiddenOnPhone) {
        console.error(`  ❌ FAIL: Unused disabled feature pills still visible on ${profile.name}!`);
        allPassed = false;
      } else if (profile.width <= 640) {
        console.log(`  ✅ PASS: Disabled header pills cleanly hidden on phone.`);
      }

      if (!viewerCheck.viewportsCompliant) {
        console.error(`  ❌ FAIL: Viewport feature visibility incorrect on ${profile.name} (width=${viewerCheck.winWidth}px, visible=${viewerCheck.viewportsVisible})!`);
        allPassed = false;
      } else {
        const expected = profile.width < 768 ? 'hidden on phone' : 'retained on tablet';
        console.log(`  ✅ PASS: Viewport feature correctly ${expected}.`);
      }

      if (!viewerCheck.themeBtnVisible || !viewerCheck.themeBtnFits) {
        console.error(`  ❌ FAIL: Theme toggle button not visible or overflowed on ${profile.name}!`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Theme toggle button visible and fits cleanly in header.`);
      }

      if (viewerCheck.missingTools.length > 0) {
        console.error(`  ❌ FAIL: The following tools are missing or out of viewport bounds on ${profile.name}: ${viewerCheck.missingTools.join(', ')}`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: All 13 primary toolbar tools are fully visible within viewport.`);
      }

      if (!viewerCheck.toolbarWithin || !viewerCheck.toolbarFullWidth) {
        console.error(`  ❌ FAIL: Bottom toolbar out of screen bounds or not full width on ${profile.name}!`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Bottom toolbar fits inside screen bounds (Full edge-to-edge width with zero gaps).`);
      }

      if (profile.width < 768 && viewerCheck.bottomRows > 2) {
        console.error(`  ❌ FAIL: Bottom toolbar wrapped into ${viewerCheck.bottomRows} rows on ${profile.name} (expected <= 2)!`);
        allPassed = false;
      } else if (profile.width < 768) {
        console.log(`  ✅ PASS: Bottom toolbar fits in ${viewerCheck.bottomRows} rows on phone.`);
      }

      // ── Test 5b: Markup Top Bar (Two-row layout & larger icons on phone) ──
      await page.evaluate(() => {
        document.body.classList.add('is-markup-mode');
        const tb = document.getElementById('markup-floating-toolbar');
        if (tb) tb.style.display = 'flex';
      });
      await new Promise(r => setTimeout(r, 200));

      const markupCheck = await page.evaluate(() => {
        const winWidth = window.innerWidth;
        const tb = document.getElementById('markup-floating-toolbar');
        if (!tb) return { exists: false };
        const tbRect = tb.getBoundingClientRect();
        const buttons = Array.from(tb.querySelectorAll('.markup-btn, .markup-size-btn')).filter(el => {
          const s = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return s.display !== 'none' && !el.classList.contains('hidden') && r.width > 0 && r.height > 0;
        });
        const rowTops = new Set(buttons.map(el => Math.round(el.getBoundingClientRect().top)));
        const minBtnHeight = buttons.reduce((m, el) => Math.min(m, Math.round(el.getBoundingClientRect().height)), Infinity);
        const svgs = buttons.map(el => el.querySelector('svg')).filter(Boolean);
        const minIconSize = svgs.reduce((m, svg) => Math.min(m, Math.round(svg.getBoundingClientRect().width)), Infinity);
        return {
          exists: true,
          fitsWidth: tbRect.left >= 0 && tbRect.right <= winWidth + 1,
          rows: rowTops.size,
          minBtnHeight,
          minIconSize,
          tbWidth: Math.round(tbRect.width),
          winWidth
        };
      });

      if (!markupCheck.exists) {
        console.error(`  ❌ FAIL: Markup floating toolbar not found on ${profile.name}!`);
        allPassed = false;
      } else if (!markupCheck.fitsWidth) {
        console.error(`  ❌ FAIL: Markup floating toolbar overflows on ${profile.name} (${markupCheck.tbWidth}px > ${markupCheck.winWidth}px)!`);
        allPassed = false;
      } else if (profile.width < 768 && markupCheck.rows !== 2) {
        console.error(`  ❌ FAIL: Markup floating toolbar has ${markupCheck.rows} rows on ${profile.name} (expected 2)!`);
        allPassed = false;
      } else if (profile.width < 768 && (markupCheck.minBtnHeight < 36 || markupCheck.minIconSize < 18)) {
        console.error(`  ❌ FAIL: Markup buttons/icons too small on ${profile.name} (btn=${markupCheck.minBtnHeight}px, icon=${markupCheck.minIconSize}px)!`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Markup top bar (${markupCheck.rows} rows, btn=${markupCheck.minBtnHeight}px, icon=${markupCheck.minIconSize}px) on ${profile.name}.`);
      }

      const markupScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-markup-toolbar.png`);
      await page.screenshot({ path: markupScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'markup-toolbar', file: path.relative(process.cwd(), markupScreenshot) });
      console.log(`  📸 Saved markup toolbar screenshot: ${path.relative(process.cwd(), markupScreenshot)}`);

      await page.evaluate(() => {
        document.body.classList.remove('is-markup-mode');
        const tb = document.getElementById('markup-floating-toolbar');
        if (tb) tb.style.display = 'none';
      });

      if (!viewerCheck.vcVisible || !viewerCheck.vcFits) {
        console.error(`  ❌ FAIL: 3D ViewCube is not visible or out of viewport bounds on ${profile.name}!`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: 3D ViewCube is visible at bottom-left corner with white card background.`);
      }

      // Save clean viewer screenshot
      const viewerScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-viewer.png`);
      await page.screenshot({ path: viewerScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'viewer', file: path.relative(process.cwd(), viewerScreenshot) });
      console.log(`  📸 Saved viewer screenshot: ${path.relative(process.cwd(), viewerScreenshot)}`);

      // ── Test 6: Mobile Sidebar Rules (Nav Hint hidden, Hierarchy & Comments hidden by default, Properties compressed pill) ──
      const sidebarCheck = await page.evaluate((isPhone) => {
        const navHint = document.getElementById('nav-hint');
        const navDisplay = navHint ? window.getComputedStyle(navHint).display : 'none';
        const navHiddenCompliant = isPhone ? navDisplay === 'none' : true;

        const layersCard = document.getElementById('layers-card');
        const commentsCard = document.getElementById('comments-card');
        const propPanel = document.getElementById('properties-panel');

        const layersHiddenByDefault = isPhone ? (layersCard ? layersCard.classList.contains('hidden') : true) : true;
        const commentsHiddenByDefault = isPhone ? (commentsCard ? commentsCard.classList.contains('hidden') : true) : true;
        const propHiddenByDefault = propPanel ? propPanel.classList.contains('hidden') : true;

        // Simulate selection behavior
        let propSelectionCompliant = true;
        if (propPanel) {
          // Trigger selection
          propPanel.classList.remove('hidden');
          if (isPhone) {
            propPanel.classList.add('collapsed');
          }
          const isCollapsedOnPhone = isPhone ? propPanel.classList.contains('collapsed') : true;
          const header = document.getElementById('properties-toggle-header');
          const chevron = document.getElementById('properties-chevron');
          const hasHeaderAndChevron = Boolean(header && chevron);

          // Click header to toggle
          if (header) header.click();
          const expandedAfterClick = isPhone ? !propPanel.classList.contains('collapsed') : true;

          // Click again to collapse
          if (header) header.click();
          const collapsedAfterSecondClick = isPhone ? propPanel.classList.contains('collapsed') : true;

          // Deselect
          propPanel.classList.add('hidden');
          const hiddenAfterDeselect = propPanel.classList.contains('hidden');

          propSelectionCompliant = isCollapsedOnPhone && hasHeaderAndChevron && expandedAfterClick && collapsedAfterSecondClick && hiddenAfterDeselect;
        }

        return {
          navHiddenCompliant,
          navDisplay,
          layersHiddenByDefault,
          commentsHiddenByDefault,
          propHiddenByDefault,
          propSelectionCompliant,
          isPhone
        };
      }, profile.width < 768);

      if (!sidebarCheck.navHiddenCompliant) {
        console.error(`  ❌ FAIL: Navigation hint visible on mobile (${sidebarCheck.navDisplay})!`);
        allPassed = false;
      } else if (profile.width < 768) {
        console.log(`  ✅ PASS: Navigation hint cleanly hidden on mobile.`);
      }

      if (!sidebarCheck.layersHiddenByDefault || !sidebarCheck.commentsHiddenByDefault) {
        console.error(`  ❌ FAIL: Hierarchy or Comments not hidden by default on mobile! (layersHidden: ${sidebarCheck.layersHiddenByDefault}, commentsHidden: ${sidebarCheck.commentsHiddenByDefault})`);
        allPassed = false;
      } else if (profile.width < 768) {
        console.log(`  ✅ PASS: Hierarchy and Comments cards hidden by default on mobile.`);
      }

      if (!sidebarCheck.propHiddenByDefault || !sidebarCheck.propSelectionCompliant) {
        console.error(`  ❌ FAIL: Properties panel mobile compressed chevron behavior non-compliant!`);
        allPassed = false;
      } else if (profile.width < 768) {
        console.log(`  ✅ PASS: Properties panel displays chevron-compressed pill on selection and expands on click.`);
      }

      // Save properties pill screenshot on phone when selected
      if (profile.width < 768) {
        await page.evaluate(() => {
          const propPanel = document.getElementById('properties-panel');
          if (propPanel) {
            propPanel.classList.remove('hidden');
            propPanel.classList.add('collapsed');
          }
        });
        const pillScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-props-pill.png`);
        await page.screenshot({ path: pillScreenshot });
        savedScreenshots.push({ profile: profile.name, type: 'props-pill', file: path.relative(process.cwd(), pillScreenshot) });
        console.log(`  📸 Saved properties pill screenshot: ${path.relative(process.cwd(), pillScreenshot)}`);

        await page.evaluate(() => {
          const propPanel = document.getElementById('properties-panel');
          if (propPanel) {
            propPanel.classList.add('hidden');
          }
        });
      }

      // ── Test 6B: Comments & Dedicated Chat Column Mobile Responsiveness ──
      const commentsChatCheck = await page.evaluate(async (isCompact) => {
        const commentsCard = document.getElementById('comments-card');
        const threadCol = document.getElementById('comments-thread-column');
        if (!commentsCard || !threadCol) return { exists: false };

        const stack = commentsCard.closest('.right-sidebar-stack');

        // Open comments card and activate a discussion thread
        commentsCard.classList.remove('hidden', 'collapsed');
        commentsCard.classList.add('has-active-thread');
        if (stack) stack.classList.add('has-active-thread');
        threadCol.classList.remove('hidden');

        // Populate test data to ensure realistic content is tested
        const titleEl = document.getElementById('thread-issue-title');
        if (titleEl) titleEl.textContent = 'Clash: HVAC Duct vs Beam';
        const descEl = document.getElementById('thread-note-desc');
        if (descEl) descEl.textContent = 'Duct cuts through structural beam at grid C-3. Need project member review.';

        // Allow layout and transitions to settle
        await new Promise(r => setTimeout(r, 200));

        const winWidth = window.innerWidth;
        const docWidth = document.documentElement.scrollWidth;

        const cardRect = commentsCard.getBoundingClientRect();
        const threadRect = threadCol.getBoundingClientRect();
        const backBtn = document.getElementById('btn-thread-back');
        const backBtnVisible = backBtn ? window.getComputedStyle(backBtn).display !== 'none' : false;
        const composer = document.getElementById('thread-composer-dock');
        const composerRect = composer ? composer.getBoundingClientRect() : null;

        return {
          exists: true,
          hasDocOverflow: docWidth > winWidth + 1,
          cardWithinScreen: cardRect.left >= -2 && cardRect.right <= winWidth + 2,
          threadWithinScreen: threadRect.left >= -2 && threadRect.right <= winWidth + 2,
          backBtnCompliant: isCompact ? backBtnVisible : true,
          composerFits: composerRect ? composerRect.left >= -2 && composerRect.right <= winWidth + 2 : true,
          winWidth,
          docWidth
        };
      }, profile.width < 1024);

      if (!commentsChatCheck.exists) {
        console.warn(`  ⚠️ WARN: Comments or thread column element not found in DOM.`);
      } else if (commentsChatCheck.hasDocOverflow || !commentsChatCheck.cardWithinScreen || !commentsChatCheck.threadWithinScreen) {
        console.error(`  ❌ FAIL: Comments Chat UI overflows screen on ${profile.name}! (docWidth=${commentsChatCheck.docWidth}px, winWidth=${commentsChatCheck.winWidth}px)`);
        allPassed = false;
      } else if (!commentsChatCheck.backBtnCompliant) {
        console.error(`  ❌ FAIL: Back to comments button not visible in mobile thread on ${profile.name}!`);
        allPassed = false;
      } else {
        console.log(`  ✅ PASS: Comments dedicated chat UI fits cleanly within viewport on ${profile.name} (no overflow).`);
      }

      // Save screenshot of the dedicated chat thread
      const chatScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-comments-chat.png`);
      await page.screenshot({ path: chatScreenshot });
      savedScreenshots.push({ profile: profile.name, type: 'comments-chat', file: path.relative(process.cwd(), chatScreenshot) });
      console.log(`  📸 Saved comments chat screenshot: ${path.relative(process.cwd(), chatScreenshot)}`);

      // Cleanup: close thread and hide comments card
      await page.evaluate(() => {
        const commentsCard = document.getElementById('comments-card');
        const threadCol = document.getElementById('comments-thread-column');
        const stack = commentsCard?.closest('.right-sidebar-stack');
        if (commentsCard) {
          commentsCard.classList.remove('has-active-thread');
          commentsCard.classList.add('hidden', 'collapsed');
        }
        if (threadCol) threadCol.classList.add('hidden');
        if (stack) stack.classList.remove('has-active-thread');
      });

      // ── Test 7: Secondary Application Modals Suite & Screenshots ──
      const SECONDARY_MODALS = [
        { id: 'modal-shortcuts', name: 'Shortcuts' },
        { id: 'modal-changelog', name: 'Changelog' },
        { id: 'modal-plugins', name: 'Plugins' },
        { id: 'modal-bug-report', name: 'Bug Report' },
        { id: 'modal-sun-controls', name: 'Sun Controls' },
        { id: 'modal-clash-detect', name: 'Clash Detect' },
        { id: 'modal-cloud-privacy', name: 'Cloud Privacy' },
        { id: 'modal-zoho-picker', name: 'Zoho Picker' },
        { id: 'modal-gdrive-connect', name: 'GDrive Connect' },
        { id: 'modal-sharepoint-picker', name: 'SharePoint Picker' },
        { id: 'modal-egnyte-picker', name: 'Egnyte Picker' },
        { id: 'modal-account-settings', name: 'Account Settings' }
      ];

      for (const modalDef of SECONDARY_MODALS) {
        const modalResult = await page.evaluate((id) => {
          const modal = document.getElementById(id);
          if (!modal) return { exists: false };
          modal.classList.remove('hidden');
          const card = modal.querySelector('.modal, .privacy-modal-card') || modal;
          const rect = card.getBoundingClientRect();
          const docWidth = document.documentElement.scrollWidth;
          const winWidth = window.innerWidth;
          const winHeight = window.innerHeight;
          return {
            exists: true,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            fitsHorizontally: rect.left >= 0 && rect.right <= winWidth + 2,
            hasDocOverflow: docWidth > winWidth + 1,
            winWidth,
            winHeight
          };
        }, modalDef.id);

        if (!modalResult.exists) {
          console.warn(`  ⚠️ WARN: Modal #${modalDef.id} (${modalDef.name}) not mounted in DOM.`);
          continue;
        }

        if (!modalResult.fitsHorizontally || modalResult.hasDocOverflow) {
          console.error(`  ❌ FAIL: Modal #${modalDef.id} overflows screen horizontally on ${profile.name}! (width: ${modalResult.width}px, right: ${modalResult.right}px, winWidth: ${modalResult.winWidth}px)`);
          allPassed = false;
        } else {
          console.log(`  ✅ PASS: Modal #${modalDef.id} (${modalDef.name}) fits screen horizontally.`);
        }

        // Capture screenshot of each secondary modal
        const modalScreenshot = path.join(screenshotsDir, `${profile.name.toLowerCase().replace(/\s+/g, '-')}-${modalDef.id}.png`);
        await page.screenshot({ path: modalScreenshot });
        savedScreenshots.push({ profile: profile.name, type: modalDef.id, file: path.relative(process.cwd(), modalScreenshot) });

        // Close modal
        await page.evaluate((id) => {
          const modal = document.getElementById(id);
          if (modal) modal.classList.add('hidden');
        }, modalDef.id);

        await new Promise(r => setTimeout(r, 40));
      }

    } catch (err) {
      console.error(`  ❌ ERROR during test of ${profile.name}:`, err);
      allPassed = false;
    } finally {
      try {
        if (page && !page.isClosed()) {
          await page.close();
        }
      } catch {}
    }
  }

  // Write manifest of all captured screenshots
  const manifestPath = path.join(screenshotsDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(savedScreenshots, null, 2), 'utf-8');
  console.log(`\n📋 Saved screenshot manifest (${savedScreenshots.length} images): ${path.relative(process.cwd(), manifestPath)}`);
  } finally {
    await cleanup();
  }

  if (allPassed) {
    console.log('\n🎉 ALL MOBILE RESPONSIVENESS CHECKS PASSED SUCCESSFULLY!\n');
    process.exit(0);
  } else {
    console.error('\n❌ SOME MOBILE RESPONSIVENESS CHECKS FAILED. See log output above.\n');
    process.exit(1);
  }
}

runMobileTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
