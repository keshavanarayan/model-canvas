/**
 * ── Analytics ──────────────────────────────────────────────────────────────
 * Thin wrapper over GA4 (gtag loaded in index.html).
 * Privacy rule: never send file names, emails, or other personal data.
 * Only send counts, formats, sources, and error codes.
 */

import { eventBus } from './EventBus';

type Params = Record<string, string | number | boolean | undefined>;

const GA_ID = 'G-NHZNCHHQRE';
const CLARITY_ID = 'yi8sbq6d09';
const CONSENT_STORAGE_KEY = 'prevue_analytics_consent';

let analyticsEnabled = false;
let scriptsInitialized = false;

export function getAnalyticsConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_STORAGE_KEY) === 'granted';
  } catch {
    return false;
  }
}

export function setAnalyticsConsent(enabled: boolean): void {
  analyticsEnabled = enabled;
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, enabled ? 'granted' : 'denied');
  } catch {
    console.warn('[Analytics] Could not persist analytics preference.');
  }

  const win = window as any;
  win[`ga-disable-${GA_ID}`] = !enabled;

  if (!enabled) {
    updateAnalyticsConsent(false);
    return;
  }

  initializeAnalyticsScripts();
  updateAnalyticsConsent(true);
  if (initialized) {
    trackEnvironment();
    trackUserRetention();
  }
}

function updateAnalyticsConsent(enabled: boolean): void {
  const win = window as any;
  const storageConsent = enabled ? 'granted' : 'denied';
  win.gtag?.('consent', 'update', {
    analytics_storage: storageConsent,
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });
  win.clarity?.('consentv2', {
    analytics_Storage: storageConsent,
    ad_Storage: 'denied'
  });
}

function initializeAnalyticsScripts(): void {
  if (scriptsInitialized) return;
  scriptsInitialized = true;

  const win = window as any;
  win.dataLayer = win.dataLayer || [];
  win.gtag = win.gtag || function () {
    win.dataLayer.push(arguments);
  };
  win.gtag('consent', 'default', {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });
  win.gtag('consent', 'update', { analytics_storage: 'granted' });
  win.gtag('js', new Date());
  win.gtag('config', GA_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });

  if (!document.getElementById('prevue-google-analytics')) {
    const script = document.createElement('script');
    script.id = 'prevue-google-analytics';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);
  }

  win.clarity = win.clarity || function () {
    (win.clarity.q = win.clarity.q || []).push(arguments);
  };
  win.clarity('consentv2', {
    analytics_Storage: 'granted',
    ad_Storage: 'denied'
  });
  if (!document.getElementById('prevue-microsoft-clarity')) {
    const script = document.createElement('script');
    script.id = 'prevue-microsoft-clarity';
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${CLARITY_ID}`;
    document.head.appendChild(script);
  }
}

/** Sends a GA4 custom event. Never throws. */
export function track(event: string, params: Params = {}): void {
  if (!analyticsEnabled) return;
  try {
    (window as any).gtag?.('event', event, params);
  } catch { /* analytics must never break the app */ }
}

/** Returns a lowercase file extension without personal data (e.g. "3dm"). */
export function fileExt(name?: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : 'unknown';
}

/** Buckets a byte size into a coarse range. */
export function sizeBucket(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'unknown';
  const mb = bytes / (1024 * 1024);
  if (mb < 5) return '<5MB';
  if (mb < 25) return '5-25MB';
  if (mb < 100) return '25-100MB';
  return '>100MB';
}

let initialized = false;
let loadStart = 0;

/** Installs global error, performance, and EventBus-based tracking. */
export function initAnalytics(): void {
  if (initialized) return;
  initialized = true;
  analyticsEnabled = getAnalyticsConsent();
  if (analyticsEnabled) {
    initializeAnalyticsScripts();
    updateAnalyticsConsent(true);
  }

  // ── Errors ──
  let errorCount = 0;
  const MAX_ERRORS = 10; // per session, to prevent event floods
  window.addEventListener('error', (e) => {
    if (errorCount++ >= MAX_ERRORS) return;
    track('js_error', { source: fileExt(e.filename) });
  });
  window.addEventListener('unhandledrejection', () => {
    if (errorCount++ >= MAX_ERRORS) return;
    track('js_error', { source: 'promise' });
  });

  // ── Environment / performance ──
  if (analyticsEnabled) trackEnvironment();

  // ── User Identity & Repeat Visits ──
  if (analyticsEnabled) trackUserRetention();

  // ── Auth ──
  let signedIn = false;
  eventBus.on('AUTH_STATE_CHANGED', (user) => {
    if (user?.id) {
      if (!signedIn) {
        signedIn = true;
        track('login_success');
      }
    } else if (signedIn) {
      signedIn = false;
      track('logout');
    }
  });

  // ── Model loading ──
  eventBus.on('PROJECT_LOADING_PROGRESS', (d) => {
    if (!loadStart && d && d.pct < 50) {
      loadStart = performance.now();
      track('model_load_start');
    }
  });
  eventBus.on('PROJECT_LOADED', (d) => {
    const secs = loadStart ? Math.round((performance.now() - loadStart) / 1000) : undefined;
    loadStart = 0;
    if (d?.incremental) return;
    track('model_load_success', {
      format: fileExt(d?.project?.name || d?.project?.file_name),
      source: d?.project?.source || d?.project?.provider || 'unknown',
      load_seconds: secs,
    });
  });
  eventBus.on('SHOW_TOAST', (d) => {
    if (d?.type !== 'error') return;
    if (loadStart) {
      loadStart = 0;
      track('model_load_error');
    } else {
      track('app_error_toast');
    }
  });

  // ── Tool usage ──
  eventBus.on('tool:activated', (tool) => { if (tool) track('tool_used', { tool }); });
  eventBus.on('VIEW_MODE_CHANGED', (d) => track('tool_used', { tool: 'display_mode', value: d?.name }));
  eventBus.on('CAMERA_PROJECTION_CHANGED', (d) => track('tool_used', { tool: 'projection', value: d?.projection }));
  eventBus.on('SHADOWS_CHANGED', (d) => track('tool_used', { tool: 'shadows', value: !!d?.enabled }));
  eventBus.on('LINES_CHANGED', (d) => track('tool_used', { tool: 'lines', value: !!d?.enabled }));
  eventBus.on('MAPBOX_STATE_CHANGED', (d) => track('tool_used', { tool: 'mapbox', value: !!d?.visible }));
  eventBus.on('UI_RUN_CLASH_DETECTION', () => track('tool_used', { tool: 'clash_detection' }));

  // ── Collaboration ──
  eventBus.on('COMMENT_ADDED', () => track('comment_added'));
}

function trackEnvironment(): void {
  try {
    const canvas = document.createElement('canvas');
    const webgl = canvas.getContext('webgl2') ? 'webgl2' : canvas.getContext('webgl') ? 'webgl1' : 'none';
    const w = window.innerWidth;
    const device = w <= 600 ? 'phone' : w <= 1024 ? 'tablet' : 'desktop';

    // Rough FPS sample over 2 seconds, after the page settles
    setTimeout(() => {
      let frames = 0;
      const start = performance.now();
      const tick = () => {
        frames++;
        if (performance.now() - start < 2000) requestAnimationFrame(tick);
        else {
          const fps = Math.round(frames / 2);
          const fpsBucket = fps < 20 ? '<20' : fps < 40 ? '20-40' : fps < 55 ? '40-55' : '55+';
          track('environment', {
            webgl,
            device,
            cores: (navigator as any).hardwareConcurrency || 0,
            memory_gb: (navigator as any).deviceMemory || 0,
            fps_bucket: fpsBucket,
          });
        }
      };
      requestAnimationFrame(tick);
    }, 5000);
} catch { /* ignore */ }
}

function trackUserRetention(): void {
  try {
    const STORAGE_KEY = 'prevue_analytics_visit';
    const now = Date.now();
    const stored = localStorage.getItem(STORAGE_KEY);
    
    let visitCount = 1;
    let daysSinceLastVisit = 0;
    let isReturning = false;

    if (stored) {
      try {
        const data = JSON.parse(stored);
        const lastVisit = data.lastVisit || now;
        const diffDays = Math.floor((now - lastVisit) / (1000 * 60 * 60 * 24));
        
        // Count as a new session visit if more than 30 minutes have elapsed
        const isNewSession = (now - lastVisit) > 30 * 60 * 1000;
        visitCount = (data.visitCount || 1) + (isNewSession ? 1 : 0);
        daysSinceLastVisit = diffDays;
        isReturning = true;
      } catch { }
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      visitCount,
      lastVisit: now,
    }));

    const userType = isReturning ? 'returning' : 'new';
    const visitBucket = visitCount === 1 ? '1' : visitCount <= 3 ? '2-3' : visitCount <= 10 ? '4-10' : '10+';

    // Set GA4 user properties
    try {
      (window as any).gtag?.('set', 'user_properties', {
        user_type: userType,
        visit_count_bucket: visitBucket,
        days_since_last_visit: daysSinceLastVisit,
      });
    } catch { }

    track('user_visit', {
      user_type: userType,
      visit_count: visitCount,
      days_since_last_visit: daysSinceLastVisit,
    });
  } catch { /* storage disabled or private browsing */ }
}
