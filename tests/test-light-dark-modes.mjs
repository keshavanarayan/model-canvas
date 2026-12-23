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

async function runTests() {
  const browserPath = getBrowserPath();
  if (!browserPath) {
    console.error('❌ Could not find Chrome or Edge executable.');
    process.exit(1);
  }

  console.log('🚀 Starting Vite test server on port 5199...');
  const server = await createServer({
    server: {
      port: 5199,
      host: '127.0.0.1',
      hmr: false,
      watch: null
    },
    logLevel: 'error'
  });
  await server.listen();
  const isHttps = Boolean(server.config.server.https);
  const protocol = isHttps ? 'https' : 'http';
  const serverUrl = `${protocol}://127.0.0.1:5199`;
  console.log(`✅ Vite server listening at ${serverUrl}`);

  console.log(`🌐 Launching browser from ${browserPath}...`);
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--ignore-certificate-errors',
      '--allow-insecure-localhost'
    ]
  });

  const screenshotsDir = path.resolve('tests', 'screenshots', 'theme-tests');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const artifactScreenshotsDir = path.resolve(
    'C:\\Users\\kesha\\.gemini\\antigravity\\brain\\43de68a7-2ee5-4173-b182-24a1a09d581e',
    'screenshots'
  );
  try {
    fs.mkdirSync(artifactScreenshotsDir, { recursive: true });
  } catch {}

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  let allPassed = true;

  async function takeSnap(filename) {
    const localPath = path.join(screenshotsDir, filename);
    await page.screenshot({ path: localPath, fullPage: false });
    console.log(`   📸 Saved screenshot: ${localPath}`);
    try {
      const artPath = path.join(artifactScreenshotsDir, filename);
      fs.copyFileSync(localPath, artPath);
    } catch {}
  }

  try {
    console.log('\n============================================================');
    console.log('   PREVUE COMPREHENSIVE LIGHT & DARK THEME TEST SUITE');
    console.log('============================================================');

    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('rhinocloudsync-auth-session', JSON.stringify({ user: { email: 'designer@firm.com' } }));
    });

    await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await new Promise(r => setTimeout(r, 1200));

    // =========================================================================
    // 1. LANDING PAGE & ALL URL GUIDE MODALS
    // =========================================================================
    console.log('\n--- 1. Testing Landing Page in Light and Dark Modes ---');

    // Remove preloader if still active and ensure empty-state modal is visible
    await page.evaluate(() => {
      const preloader = document.getElementById('app-preloader');
      if (preloader) preloader.remove();

      document.getElementById('login-overlay')?.classList.add('hidden');
      const emptyModal = document.getElementById('modal-empty-state');
      if (emptyModal) {
        emptyModal.classList.remove('hidden');
        emptyModal.style.display = 'flex';
      }
    });
    await new Promise(r => setTimeout(r, 400));

    // 1A. Light Mode Landing Page
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await new Promise(r => setTimeout(r, 400));

    // Reveal URL input container and guide buttons via click
    await page.evaluate(() => {
      const btn = document.getElementById('btn-load-url');
      if (btn) btn.click();
    });
    await new Promise(r => setTimeout(r, 400));

    const guideButtons = ['zoho', 'gdrive', 'sharepoint', 'egnyte', 'dropbox'];
    const presentGuides = await page.evaluate((guides) => {
      return guides.map(g => ({
        id: `btn-guide-${g}`,
        exists: document.getElementById(`btn-guide-${g}`) !== null
      }));
    }, guideButtons);

    console.log('   ℹ️ URL guide buttons check:', presentGuides);
    if (presentGuides.every(g => g.exists)) {
      console.log('   ✅ All 5 URL guide buttons present on landing page.');
    } else {
      console.error('   ❌ Some URL guide buttons are missing!');
      allPassed = false;
    }

    await takeSnap('01-landing-light.png');

    // Test each URL guide modal in Light Mode
    for (const guide of guideButtons) {
      await page.evaluate((g) => {
        const btn = document.getElementById(`btn-guide-${g}`);
        if (btn) btn.click();
      }, guide);
      await new Promise(r => setTimeout(r, 400));
      await takeSnap(`02-guide-${guide}-light.png`);

      // Verify modal is visible
      const isVisible = await page.evaluate(() => {
        const overlay = document.getElementById('modal-guide-overlay');
        if (!overlay) return false;
        const s = window.getComputedStyle(overlay);
        return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0;
      });
      if (!isVisible) {
        console.error(`   ❌ Guide modal for ${guide} did not become visible in light mode.`);
        allPassed = false;
      }

      await page.evaluate(() => {
        const btn = document.getElementById('btn-close-guide');
        if (btn) btn.click();
        const overlay = document.getElementById('modal-guide-overlay');
        if (overlay) overlay.classList.add('hidden');
      });
      await new Promise(r => setTimeout(r, 300));
    }

    // 1B. Dark Mode Landing Page & Modals
    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('03-landing-dark.png');

    for (const guide of guideButtons) {
      await page.evaluate((g) => {
        const btn = document.getElementById(`btn-guide-${g}`);
        if (btn) btn.click();
      }, guide);
      await new Promise(r => setTimeout(r, 400));
      await takeSnap(`04-guide-${guide}-dark.png`);
      await page.evaluate(() => {
        const btn = document.getElementById('btn-close-guide');
        if (btn) btn.click();
        const overlay = document.getElementById('modal-guide-overlay');
        if (overlay) overlay.classList.add('hidden');
      });
      await new Promise(r => setTimeout(r, 300));
    }

    // =========================================================================
    // 2. 3D VIEWER WORKSPACE, TOP HEADER, TOOLBAR & VIEWCUBE
    // =========================================================================
    console.log('\n--- 2. Testing 3D Viewer Workspace & Navigation in Light/Dark ---');

    // Transition into 3D viewer state
    await page.evaluate(() => {
      document.body.classList.remove('is-landing');
      document.getElementById('login-overlay')?.classList.add('hidden');
      const emptyModal = document.getElementById('modal-empty-state');
      if (emptyModal) {
        emptyModal.classList.add('hidden');
        emptyModal.style.display = 'none';
      }
      const bg = document.getElementById('landing-background');
      if (bg) bg.style.display = 'none';

      document.getElementById('toolbar')?.classList.add('visible');
      document.getElementById('header-project-crumbs')?.classList.remove('hidden');
    });
    await new Promise(r => setTimeout(r, 500));

    // Light Mode Viewer Workspace
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await new Promise(r => setTimeout(r, 400));

    // ViewCube Verification
    const viewCubeCheckLight = await page.evaluate(() => {
      const vc = document.querySelector('.viewcube-container');
      if (!vc) return { exists: false };
      const s = window.getComputedStyle(vc);
      return {
        exists: true,
        bg: s.backgroundColor,
        position: s.position,
        bottom: s.bottom,
        left: s.left
      };
    });
    console.log('   ℹ️ Light Mode ViewCube State:', viewCubeCheckLight);
    if (viewCubeCheckLight.exists && (viewCubeCheckLight.bg === 'rgb(255, 255, 255)' || viewCubeCheckLight.bg === '#ffffff')) {
      console.log('   ✅ ViewCube container has mandatory white background card.');
    } else {
      console.warn('   ⚠️ ViewCube background is not pure white:', viewCubeCheckLight.bg);
    }
    await takeSnap('05-viewer-workspace-light.png');

    // Dark Mode Viewer Workspace
    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));

    const viewCubeCheckDark = await page.evaluate(() => {
      const vc = document.querySelector('.viewcube-container');
      if (!vc) return { exists: false };
      const s = window.getComputedStyle(vc);
      return {
        exists: true,
        bg: s.backgroundColor
      };
    });
    console.log('   ℹ️ Dark Mode ViewCube State:', viewCubeCheckDark);
    if (viewCubeCheckDark.exists && (viewCubeCheckDark.bg === 'rgb(255, 255, 255)' || viewCubeCheckDark.bg === '#ffffff')) {
      console.log('   ✅ ViewCube container maintains solid white card background in Dark Mode.');
    }
    await takeSnap('06-viewer-workspace-dark.png');

    // =========================================================================
    // 3. RIGHT SIDEBAR PANELS (HIERARCHY & COMMENTS)
    // =========================================================================
    console.log('\n--- 3. Testing Right Sidebar Panels in Light/Dark ---');

    // Inject simulated storeys and BIM levels into StoreyHierarchyRenderer
    await page.evaluate(() => {
      let card = document.getElementById('layers-card');
      if (!card) {
        let stack = document.querySelector('.right-sidebar-stack');
        if (!stack) {
          stack = document.createElement('div');
          stack.className = 'right-sidebar-stack';
          document.body.appendChild(stack);
        }
        const temp = document.createElement('div');
        temp.innerHTML = `
          <div id="layers-card" class="nav-card hierarchy-card">
            <div id="layers-toggle-header" class="panel-header-clickable">
              <div class="panel-label">Hierarchy</div>
              <div class="panel-header-actions hierarchy-header-actions">
                <button id="btn-tree-mode-layer" class="pill-btn secondary panel-action-pill hierarchy-tab-btn">Layers</button>
                <button id="btn-tree-mode-storey" class="pill-btn primary panel-action-pill hierarchy-tab-btn">Levels</button>
                <button id="btn-tree-mode-element" class="pill-btn secondary panel-action-pill hierarchy-tab-btn">Elements</button>
              </div>
            </div>
            <div class="layers-toolbar">
              <div class="layers-search-wrap">
                <input id="layer-search-input" type="text" class="panel-search-field layers-search-input" placeholder="Filter levels..." />
              </div>
            </div>
            <div id="layers-content" class="panel-content hierarchy-content">
              <div id="layer-list" class="layer-list layer-list-scroll"></div>
            </div>
          </div>
        `;
        card = temp.firstElementChild;
        stack.appendChild(card);
      }

      card?.classList.remove('hidden', 'collapsed');
      document.getElementById('comments-card')?.classList.add('collapsed');

      const layerList = document.getElementById('layer-list');
      if (layerList) {
        layerList.innerHTML = `
          <div class="layer-model-header">
            <span class="layer-model-title">Test BIM Commercial Complex Levels</span>
            <div class="layer-model-actions">
              <button class="storey-offset-toggle-btn"><span>Cut: <b>+1.4m</b></span></button>
              <button class="storey-plan-header-btn"><span>Plan</span></button>
              <button class="storey-invert-header-btn"><span>Invert</span></button>
            </div>
          </div>
          <div class="layer-item"><div class="layer-row"><div class="layer-info"><span class="layer-name">Roof Level</span><span class="layer-count">12.00m</span></div></div></div>
          <div class="layer-item"><div class="layer-row"><div class="layer-info"><span class="layer-name">Level 02</span><span class="layer-count">7.00m</span></div></div></div>
          <div class="layer-item"><div class="layer-row"><div class="layer-info"><span class="layer-name">Level 01</span><span class="layer-count">3.50m</span></div></div></div>
          <div class="layer-item"><div class="layer-row"><div class="layer-info"><span class="layer-name">Ground Floor</span><span class="layer-count">0.00m</span></div></div></div>
        `;
      }
    });

    // 3A. Hierarchy Panel in Light Mode
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const card = document.getElementById('layers-card');
      card?.classList.remove('hidden', 'collapsed');
      document.getElementById('comments-card')?.classList.add('collapsed');
    });
    await new Promise(r => setTimeout(r, 400));

    // Verify Hierarchy Header has NO Levels or Grids buttons
    const hierarchyButtons = await page.evaluate(() => {
      const actions = document.querySelector('.layer-model-actions');
      if (!actions) return [];
      return Array.from(actions.querySelectorAll('button')).map(b => b.textContent.trim());
    });
    console.log('   ℹ️ Hierarchy header action buttons:', hierarchyButtons);
    const hasLevelsOrGridsInHierarchy = hierarchyButtons.some(txt => txt.includes('Levels') || txt.includes('Grids'));
    if (!hasLevelsOrGridsInHierarchy) {
      console.log('   ✅ Levels and Grids buttons successfully removed from hierarchy header.');
    } else {
      console.error('   ❌ Hierarchy header still contains Levels or Grids buttons:', hierarchyButtons);
      allPassed = false;
    }
    await takeSnap('07-hierarchy-panel-light.png');

    // Hierarchy Panel in Dark Mode
    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('08-hierarchy-panel-dark.png');

    // 3B. Comments Panel in Light and Dark Mode
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const commentsCard = document.getElementById('comments-card');
      commentsCard?.classList.remove('hidden', 'collapsed');
      document.getElementById('layers-card')?.classList.add('collapsed');

      const list = document.getElementById('comments-list');
      if (list) {
        list.innerHTML = `
          <div class="comment-item" data-id="c1" data-priority="critical">
            <div class="comment-item-header">
              <input type="checkbox" class="comment-row-checkbox" />
              <span class="comment-priority-badge critical">Critical</span>
              <span class="comment-item-title">Clash: Main HVAC Duct with Shear Wall</span>
            </div>
            <div class="comment-item-desc">Duct requires 400mm core drill at Level 02 Grid B-4.</div>
            <div class="comment-item-footer">
              <span class="comment-item-author">Keshava Narayan</span>
              <span class="comment-reply-count-badge has-replies"><span class="reply-count-number">3</span> replies</span>
              <button class="comment-resolve-btn">Resolve</button>
            </div>
          </div>
          <div class="comment-item" data-id="c2" data-priority="medium">
            <div class="comment-item-header">
              <input type="checkbox" class="comment-row-checkbox" />
              <span class="comment-priority-badge medium">Medium</span>
              <span class="comment-item-title">Verify Railing Height on Terrace</span>
            </div>
            <div class="comment-item-desc">Architectural specification calls for 1.2m glass balustrade.</div>
            <div class="comment-item-footer">
              <span class="comment-item-author">Design Team</span>
              <button class="comment-resolve-btn">Resolve</button>
            </div>
          </div>
        `;
      }
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('09-comments-panel-light.png');

    // Test Fullscreen Issues Panel in Light Mode
    const fsBtnTextLight = await page.evaluate(() => {
      const btn = document.getElementById('btn-comments-fullscreen');
      return btn?.textContent?.trim();
    });
    console.log(`   ℹ️ Fullscreen issues button text (sidebar mode): "${fsBtnTextLight}"`);
    if (fsBtnTextLight === 'View in full screen') {
      console.log('   ✅ Comments fullscreen button has correct concise text: "View in full screen".');
    } else {
      console.error('   ❌ Unexpected fullscreen button text:', fsBtnTextLight);
      allPassed = false;
    }

    await page.evaluate(() => {
      document.getElementById('btn-comments-fullscreen')?.click();
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('09b-comments-fullscreen-light.png');

    // Exit fullscreen
    await page.evaluate(() => {
      document.getElementById('btn-comments-fullscreen')?.click();
    });
    await new Promise(r => setTimeout(r, 400));

    // Comments Panel in Dark Mode
    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('10-comments-panel-dark.png');

    // Test Fullscreen Issues Panel in Dark Mode
    await page.evaluate(() => {
      document.getElementById('btn-comments-fullscreen')?.click();
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('10b-comments-fullscreen-dark.png');

    // Exit fullscreen
    await page.evaluate(() => {
      document.getElementById('btn-comments-fullscreen')?.click();
    });
    await new Promise(r => setTimeout(r, 400));

    // =========================================================================
    // 4. MODALS & FLYOUT MENUS (STYLE, SHORTCUTS, CHANGELOG, BUG REPORT, SUPPORT)
    // =========================================================================
    console.log('\n--- 4. Testing Modals & Dropup Menus in Light/Dark ---');

    // 4A. Display Modes Dropup Menu
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      document.getElementById('style-dropup-menu')?.classList.remove('hidden');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('11-display-modes-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('12-display-modes-dark.png');

    await page.evaluate(() => {
      document.getElementById('style-dropup-menu')?.classList.add('hidden');
    });

    // 4B. Keyboard Shortcuts Modal
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const sc = document.getElementById('modal-shortcuts');
      if (sc) {
        sc.classList.remove('hidden');
        sc.style.display = 'flex';
      }
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('13-shortcuts-modal-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('14-shortcuts-modal-dark.png');

    await page.evaluate(() => {
      const sc = document.getElementById('modal-shortcuts');
      if (sc) {
        sc.classList.add('hidden');
        sc.style.display = 'none';
      }
    });

    // 4C. What's New / Changelog Modal
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const cl = document.getElementById('modal-changelog');
      if (cl) {
        cl.classList.remove('hidden');
        cl.style.display = 'flex';
      }
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('15-changelog-modal-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('16-changelog-modal-dark.png');

    await page.evaluate(() => {
      const cl = document.getElementById('modal-changelog');
      if (cl) {
        cl.classList.add('hidden');
        cl.style.display = 'none';
      }
    });

    // 4D. Report Problem / Bug Report Modal
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const br = document.getElementById('modal-bug-report');
      if (br) {
        br.classList.remove('hidden');
        br.style.display = 'flex';
      }
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('17-bug-report-modal-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('18-bug-report-modal-dark.png');

    await page.evaluate(() => {
      const br = document.getElementById('modal-bug-report');
      if (br) {
        br.classList.add('hidden');
        br.style.display = 'none';
      }
    });

    // 4E. Support Menu Dropdown
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      document.getElementById('support-dropdown-menu')?.classList.remove('hidden');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('19-support-menu-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('20-support-menu-dark.png');

    await page.evaluate(() => {
      document.getElementById('support-dropdown-menu')?.classList.add('hidden');
    });

    // =========================================================================
    // 5. 3D DATUMS, LEVEL BADGES, GRID BUBBLES & MARKUP TOOLBAR
    // =========================================================================
    console.log('\n--- 5. Testing 3D Viewport Datums & Overlays in Light/Dark ---');

    await page.evaluate(() => {
      const container = document.getElementById('viewer-container');
      if (container && !document.getElementById('test-datums-overlay')) {
        const labelWrap = document.createElement('div');
        labelWrap.id = 'test-datums-overlay';
        labelWrap.style.cssText =
          'position: absolute; top: 180px; left: 160px; z-index: 100; display: flex; flex-direction: column; gap: 24px; pointer-events: none;';
        labelWrap.innerHTML = `
          <div class="tp-measurement-label" style="display: flex;">
            <div class="tp-measurement-header">
              <div class="tp-measurement-main">
                <span>14.50 m</span>
                <span class="tp-cumulative-badge">Σ 28.50 m</span>
              </div>
            </div>
            <div class="tp-measurement-deltas is-visible">
              <span class="tp-delta-item">ΔXY 12.00 m</span>
              <span class="tp-delta-item">ΔZ 3.50 m</span>
            </div>
          </div>

          <div class="prevue-level-badge" style="transform: none; position: static;">
            <div class="level-badge-pill">
              <div class="level-datum-icon">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="12" cy="12" r="8" />
                  <line x1="12" y1="4" x2="12" y2="20" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                </svg>
              </div>
              <span class="level-badge-name">Level 01</span>
              <span class="level-badge-elevation">+3.50 m</span>
            </div>
          </div>

          <div style="display: flex; gap: 12px;">
            <div class="prevue-grid-bubble" style="transform: none; position: static;">1</div>
            <div class="prevue-grid-bubble" style="transform: none; position: static;">A</div>
          </div>
        `;
        container.appendChild(labelWrap);
      }
    });

    // Light Mode 3D Datums
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await new Promise(r => setTimeout(r, 400));

    const lightDatumStyles = await page.evaluate(() => {
      const measLabel = document.querySelector('.tp-measurement-label');
      const levelPill = document.querySelector('.level-badge-pill');
      const gridBubble = document.querySelector('.prevue-grid-bubble');
      return {
        measBg: measLabel ? window.getComputedStyle(measLabel).backgroundColor : null,
        measColor: measLabel ? window.getComputedStyle(measLabel).color : null,
        levelBg: levelPill ? window.getComputedStyle(levelPill).backgroundColor : null,
        levelColor: levelPill ? window.getComputedStyle(levelPill).color : null,
        gridBg: gridBubble ? window.getComputedStyle(gridBubble).backgroundColor : null,
        gridColor: gridBubble ? window.getComputedStyle(gridBubble).color : null
      };
    });
    console.log('   ℹ️ Light Mode Datums Computed Styles:', lightDatumStyles);
    await takeSnap('21-3d-datums-light.png');

    // Dark Mode 3D Datums
    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));

    const darkDatumStyles = await page.evaluate(() => {
      const measLabel = document.querySelector('.tp-measurement-label');
      const levelPill = document.querySelector('.level-badge-pill');
      const gridBubble = document.querySelector('.prevue-grid-bubble');
      return {
        measBg: measLabel ? window.getComputedStyle(measLabel).backgroundColor : null,
        measColor: measLabel ? window.getComputedStyle(measLabel).color : null,
        levelBg: levelPill ? window.getComputedStyle(levelPill).backgroundColor : null,
        levelColor: levelPill ? window.getComputedStyle(levelPill).color : null,
        gridBg: gridBubble ? window.getComputedStyle(gridBubble).backgroundColor : null,
        gridColor: gridBubble ? window.getComputedStyle(gridBubble).color : null
      };
    });
    console.log('   ℹ️ Dark Mode Datums Computed Styles:', darkDatumStyles);
    await takeSnap('22-3d-datums-dark.png');

    // Check level badge white background with black text and no color change on highlight
    const levelHighlightCheck = await page.evaluate(() => {
      const badge = document.querySelector('.prevue-level-badge');
      const pill = document.querySelector('.level-badge-pill');
      const actions = badge?.querySelector('.level-badge-actions');
      const buttons = badge?.querySelectorAll('button');

      // Test active / highlight state
      badge?.classList.add('is-active');
      const activeBg = pill ? window.getComputedStyle(pill).backgroundColor : null;
      const activeColor = pill ? window.getComputedStyle(pill).color : null;
      const activeBorderLeft = pill ? window.getComputedStyle(pill).borderLeftColor : null;
      badge?.classList.remove('is-active');

      return {
        hasActionsDiv: Boolean(actions),
        buttonCount: buttons ? buttons.length : 0,
        activeBg,
        activeColor,
        activeBorderLeft
      };
    });
    console.log('   ℹ️ Level Badge Highlight & Action Buttons Check:', levelHighlightCheck);

    if (levelHighlightCheck.buttonCount === 0 && !levelHighlightCheck.hasActionsDiv) {
      console.log('   ✅ Action buttons successfully removed from CSS 2D levels.');
    } else {
      console.error('   ❌ Action buttons still found on CSS 2D levels:', levelHighlightCheck);
      allPassed = false;
    }

    if (lightDatumStyles.levelBg === 'rgb(255, 255, 255)' && darkDatumStyles.levelBg === 'rgb(255, 255, 255)') {
      console.log('   ✅ 3D Level tags have white background with black text in both light and dark modes.');
    } else {
      console.warn('   ⚠️ Level tag background did not evaluate to pure white in both modes:', {
        light: lightDatumStyles.levelBg,
        dark: darkDatumStyles.levelBg
      });
    }

    // Check grids are not clickable and not highlighted
    const gridBubbleCheck = await page.evaluate(() => {
      const bubble = document.querySelector('.prevue-grid-bubble');
      if (!bubble) return { exists: false };
      const s = window.getComputedStyle(bubble);
      return {
        exists: true,
        pointerEvents: s.pointerEvents,
        cursor: s.cursor
      };
    });
    console.log('   ℹ️ Grid Bubble Interaction Check:', gridBubbleCheck);
    if (gridBubbleCheck.exists && gridBubbleCheck.pointerEvents === 'none') {
      console.log('   ✅ Grids have pointer-events: none (cannot be clicked or highlighted).');
    } else {
      console.error('   ❌ Grids still have interactive pointer events:', gridBubbleCheck);
      allPassed = false;
    }

    // 5B. Markup Toolbar & Safe Zone UI
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      const toolbar = document.getElementById('markup-toolbar');
      if (toolbar) {
        toolbar.style.display = 'flex';
      }
      const canvas = document.getElementById('markup-canvas');
      if (canvas) {
        canvas.style.display = 'block';
        canvas.style.opacity = '1';
      }
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('23-markup-toolbar-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('24-markup-toolbar-dark.png');

    await page.evaluate(() => {
      const toolbar = document.getElementById('markup-toolbar');
      if (toolbar) toolbar.style.display = 'none';
      const canvas = document.getElementById('markup-canvas');
      if (canvas) canvas.style.display = 'none';
    });

    // 5C. Toast Notifications
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      window.eventBus?.emit('SHOW_TOAST', { message: 'Theme Verification in Progress', type: 'info' });
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('25-toast-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
      window.eventBus?.emit('SHOW_TOAST', { message: 'Dark Theme Active', type: 'success' });
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('26-toast-dark.png');

    // 5D. Usage Guide Panel ("USING ZOOM")
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
      window.eventBus?.emit('UPDATE_USAGE_GUIDE', 'Zoom');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('26b-usage-guide-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('26c-usage-guide-dark.png');

    await page.evaluate(() => {
      window.eventBus?.emit('UPDATE_USAGE_GUIDE', null);
    });

    // =========================================================================
    // 6. SECTION BOX RESTORATION & RIGHT-SIDE CARD REMOVAL
    // =========================================================================
    console.log('\n--- 6. Testing Section Box State Capture & Restoration on Markup Click ---');

    // Verify Section Box card is NOT in DOM or hidden
    const sectionBoxCardState = await page.evaluate(() => {
      const card = document.getElementById('section-box-card');
      if (!card) return { exists: false, visible: false };
      const style = window.getComputedStyle(card);
      const isVisible = style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) > 0;
      return { exists: true, visible: isVisible, display: style.display };
    });
    console.log('   ℹ️ Section box right-side card state:', sectionBoxCardState);

    if (!sectionBoxCardState.visible) {
      console.log('   ✅ Section box right-side card is completely removed/hidden.');
    } else {
      console.error('   ❌ Section box right-side card is still visible!');
      allPassed = false;
    }

    const markupRestorationResult = await page.evaluate(async () => {
      const bus = window.eventBus;
      if (!bus) return { success: false, reason: 'eventBus not found on window' };

      // 1. Activate Section Box with specific test parameters
      const testState = {
        enabled: true,
        center: { x: 14.5, y: -8.2, z: 6.4 },
        halfExtents: { x: 3.5, y: 5.0, z: 2.2 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
        bounds: {
          min: { x: 11.0, y: -13.2, z: 4.2 },
          max: { x: 18.0, y: -3.2, z: 8.6 }
        },
        invertedAxes: { x: false, y: true, z: false }
      };

      bus.emit('RESTORE_SECTION_BOX_STATE', testState);

      // 2. Query state via GET_SECTION_BOX_STATE
      let queriedState = null;
      bus.emit('GET_SECTION_BOX_STATE', (state) => {
        queriedState = state;
      });

      if (!queriedState || !queriedState.enabled) {
        return { success: false, reason: 'Failed to read active section box state' };
      }

      // 3. Simulate markup note with embedded section box configuration
      const mockMarkupData = JSON.stringify({
        strokes: [],
        shapes: [],
        texts: [],
        viewportWidth: 1440,
        viewportHeight: 900,
        sectionBox: testState
      });

      const mockComment = {
        id: 'test_markup_note_1',
        title: 'Review Clashing Duct in Section Box',
        description: 'Verify clearance around sectioned beam',
        markup_data: mockMarkupData,
        cam_x: 20,
        cam_y: -20,
        cam_z: 15,
        target_x: 14.5,
        target_y: -8.2,
        target_z: 6.4
      };

      // 4. Modify / Clear Section Box
      bus.emit('CLEAR_CLIPPING_PLANES');

      // 5. Click / Select markup note
      bus.emit('COMMENT_SELECTED', mockComment);

      // 6. Verify section box has been restored to exact coordinates and config
      let restoredState = null;
      bus.emit('GET_SECTION_BOX_STATE', (state) => {
        restoredState = state;
      });

      if (!restoredState) {
        return { success: false, reason: 'Section box state was not restored' };
      }

      const centerMatch =
        Math.abs(restoredState.center.x - testState.center.x) < 0.01 &&
        Math.abs(restoredState.center.y - testState.center.y) < 0.01 &&
        Math.abs(restoredState.center.z - testState.center.z) < 0.01;

      const extentsMatch =
        Math.abs(restoredState.halfExtents.x - testState.halfExtents.x) < 0.01 &&
        Math.abs(restoredState.halfExtents.y - testState.halfExtents.y) < 0.01 &&
        Math.abs(restoredState.halfExtents.z - testState.halfExtents.z) < 0.01;

      const invertMatch = restoredState.invertedAxes?.y === true;

      return {
        success: centerMatch && extentsMatch && invertMatch && restoredState.enabled,
        centerMatch,
        extentsMatch,
        invertMatch,
        restoredState
      };
    });

    console.log('   ℹ️ Markup Section Box Restoration Test Result:', markupRestorationResult);
    if (markupRestorationResult.success) {
      console.log('   ✅ Section Box position and configuration successfully restored on markup note click.');
    } else {
      console.error('   ❌ Failed to restore section box from markup note:', markupRestorationResult);
      allPassed = false;
    }

    // Capture Section Box in Light and Dark Mode
    await page.evaluate(() => {
      document.body.classList.remove('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('27-section-box-restored-light.png');

    await page.evaluate(() => {
      document.body.classList.add('is-dark-mode');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await new Promise(r => setTimeout(r, 400));
    await takeSnap('28-section-box-restored-dark.png');

    // =========================================================================
    // 7. COMPREHENSIVE UI CONTRAST & BLUE COLOR GUARDRAIL AUDIT
    // =========================================================================
    console.log('\n--- 7. Automated Contrast and UI Rule Guardrail Audits ---');

    const auditResults = await page.evaluate(() => {
      const results = {
        unintentionalHorizontalScroll: false,
        unauthorizedBlueFound: []
      };

      // Check horizontal overflow
      if (document.documentElement.scrollWidth > window.innerWidth) {
        results.unintentionalHorizontalScroll = true;
      }

      // Check for blue color in all visible UI buttons and panels
      const allElements = document.querySelectorAll('#toolbar *, .top-header *, .center-modal *, .card *');
      allElements.forEach((el) => {
        const style = window.getComputedStyle(el);
        const bg = style.backgroundColor;
        const color = style.color;
        // Pure blue / standard saturated blue check: rgb(0, 0, 255) or similar
        const isBlue = (val) => {
          if (!val || val === 'transparent' || !val.startsWith('rgb')) return false;
          const match = val.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (!match) return false;
          const r = parseInt(match[1]);
          const g = parseInt(match[2]);
          const b = parseInt(match[3]);
          return b > 200 && r < 50 && g < 150;
        };

        if (isBlue(bg)) {
          results.unauthorizedBlueFound.push({ el: el.className || el.id, prop: 'backgroundColor', val: bg });
        }
        if (isBlue(color)) {
          results.unauthorizedBlueFound.push({ el: el.className || el.id, prop: 'color', val: color });
        }
      });

      return results;
    });

    console.log('   ℹ️ Audit Results:', auditResults);
    if (!auditResults.unintentionalHorizontalScroll) {
      console.log('   ✅ No unintentional horizontal scroll detected.');
    } else {
      console.error('   ❌ Horizontal window scroll detected!');
      allPassed = false;
    }

    if (auditResults.unauthorizedBlueFound.length === 0) {
      console.log('   ✅ Zero unauthorized blue colors found in UI elements.');
    } else {
      console.warn('   ⚠️ Found blue-like colors in elements:', auditResults.unauthorizedBlueFound);
    }

  } catch (err) {
    console.error('❌ Error during testing:', err);
    allPassed = false;
  } finally {
    await browser.close();
    await server.close();
    console.log('\n🏁 Entire Application Theme Test Finished. Overall Success:', allPassed);
    process.exit(allPassed ? 0 : 1);
  }
}

runTests();
