import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const possiblePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];

let executablePath = null;
for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
        executablePath = p;
        break;
    }
}

if (!executablePath) {
    console.error('No browser executable found!');
    process.exit(1);
}

console.log('Using browser:', executablePath);

const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
});

const page = await browser.newPage();

page.on('console', msg => {
    console.log(`[BROWSER ${msg.type().toUpperCase()}]`, msg.text());
});

page.on('pageerror', err => {
    console.error('[BROWSER PAGE ERROR]', err);
});

page.on('workercreated', worker => {
    console.log('[WORKER CREATED]', worker.url());
    worker.on('console', msg => {
        console.log(`[WORKER ${msg.type().toUpperCase()}]`, msg.text());
    });
});

console.log('Navigating to http://localhost:5173 ...');
await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 15000 });

console.log('Page loaded successfully. Checking upload elements...');

// Find file input
const fileInput = await page.$('input[type="file"]');
if (!fileInput) {
    console.error('File input element not found on page!');
    await browser.close();
    process.exit(1);
}

const testFilePath = 'f:\\RhinoCloudSync\\test-models\\28.08.2026_Houser Sites_32, 63.skp';
console.log('Uploading test model:', testFilePath);
await fileInput.uploadFile(testFilePath);
await fileInput.evaluate((el) => {
    if (typeof el.onchange === 'function') {
        el.onchange();
    } else {
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }
});

console.log('File assigned to input. Monitoring for 40 seconds...');
const start = performance.now();

// Poll loading text
const interval = setInterval(async () => {
    try {
        const text = await page.evaluate(() => {
            const el = document.querySelector('.loading-text') || document.querySelector('#loading-text') || document.querySelector('.loading-stage-text');
            const sub = document.querySelector('.loading-subtext') || document.querySelector('#loading-subtext');
            return `${el?.textContent || ''} | ${sub?.textContent || ''}`;
        });
        const elapsed = ((performance.now() - start) / 1000).toFixed(1);
        console.log(`[${elapsed}s] Loading status: ${text}`);
    } catch { }
}, 2000);

await new Promise(r => setTimeout(r, 45000));
clearInterval(interval);

await browser.close();
console.log('Puppeteer test finished.');
