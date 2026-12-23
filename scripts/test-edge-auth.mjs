import puppeteer from 'puppeteer-core';
import fs from 'fs';

const edgePaths = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Users\\kesha\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe'
];

const executablePath = edgePaths.find(p => fs.existsSync(p));
if (!executablePath) {
  console.error('Microsoft Edge executable not found.');
  process.exit(1);
}

console.log('Using Edge at:', executablePath);

const browser = await puppeteer.launch({
  executablePath,
  headless: false,
  defaultViewport: null,
  args: ['--start-maximized']
});

const page = await browser.newPage();

page.on('console', msg => console.log(`[PAGE ${msg.type().toUpperCase()}]`, msg.text()));
page.on('pageerror', err => console.error('[PAGE ERROR]', err.message));
page.on('requestfailed', req => console.warn('[REQUEST FAILED]', req.url(), req.failure()?.errorText));

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) {
    const url = frame.url();
    console.log('[MAIN FRAME NAVIGATED TO]', url);
    if (url.includes('error=')) {
      console.error('[DETECTED OAUTH ERROR IN URL]', url);
    }
    if (url.includes('access_token=') || url.includes('code=')) {
      console.log('[DETECTED AUTH SUCCESS/CODE IN URL]', url);
    }
  }
});

const testUrl = 'http://localhost:5173';
console.log('Navigating to', testUrl, '...');
try {
  await page.goto(testUrl, { waitUntil: 'networkidle2', timeout: 20000 });
} catch (e) {
  console.warn('Navigation note:', e.message);
}

await new Promise(r => setTimeout(r, 2000));

console.log('Triggering Google login...');
await page.evaluate(() => {
  const btn = document.getElementById('btn-login-google');
  if (btn) btn.click();
});

console.log('>>> Edge is now on the Google Sign-In page.');
console.log('>>> Please click your account in the Edge window on your screen.');
console.log('>>> Monitoring the redirect for 90 seconds...');

const startTime = Date.now();
while (Date.now() - startTime < 90000) {
  const currentUrl = page.url();
  if (currentUrl.startsWith('http://localhost:5173') && (currentUrl.includes('#') || currentUrl.includes('?'))) {
    console.log('[REDIRECTED BACK TO LOCALHOST WITH PARAMS]', currentUrl);
    // Wait 5 more seconds to capture all auth events
    await new Promise(r => setTimeout(r, 5000));
    break;
  }
  await new Promise(r => setTimeout(r, 1000));
}

console.log('Final page URL:', page.url());

// Evaluate auth state in local storage
const authSession = await page.evaluate(() => {
  return localStorage.getItem('rhinocloudsync-auth-session');
});
console.log('Auth session in localStorage:', authSession ? 'FOUND (SUCCESS!)' : 'NONE');

await browser.close();
console.log('Interactive Edge test completed.');
