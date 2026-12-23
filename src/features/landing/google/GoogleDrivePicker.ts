/**
 * Google Drive Picker integration for Prevue
 * Allows users to browse and open 3D models (.3dm, .skp, .ifc) directly from Google Drive.
 */

import { eventBus } from '../../../shared/EventBus';
import { isSupportedModelFile } from '../../../shared/Utilities';
import { showToast } from '../../../shared/DOMUtils';
import {
  closeGoogleConnectModal,
  showGoogleConnectOverlay,
  showGoogleDriveAccountModal as openGoogleDriveAccountModal,
  fetchGoogleUserEmail,
  attachPickerAccountBanner,
} from './GooglePickerUI';

export { closeGoogleConnectModal };

export function showGoogleDriveAccountModal(
  onFileSelected: (file: { id: string; name: string; token: string }) => void
): void {
  openGoogleDriveAccountModal(onFileSelected, {
    onOpenPicker: openGoogleDrivePicker,
    onSignOut: signOutGoogleDrive,
  });
}

// Around line 8:
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY || ''; // <--- ADD THIS
const SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';

import { getCachedGoogleToken, setCachedGoogleToken } from '../../../shared/cloud-auth/GoogleAuthStorage';
import { track, fileExt } from '../../../shared/Analytics';

// Cloud project number = numeric prefix of the OAuth Client ID. Required by Picker for drive.file scope.
const GOOGLE_APP_ID = (import.meta.env.VITE_GOOGLE_APP_ID as string) || GOOGLE_CLIENT_ID.split('-')[0] || '';

let isGapiLoaded = false;
let isGisLoaded = false;
let tokenClient: any = null;

export function signOutGoogleDrive(): void {
  setCachedGoogleToken(null);
  showToast('Disconnected from Google Drive.', 'info');
}

/**
 * Requests or returns an existing valid Google OAuth access token.
 */
export async function getGoogleAccessToken(promptConsent: boolean = false): Promise<string> {
  const cached = getCachedGoogleToken();
  if (cached && !promptConsent) {
    return cached;
  }

  if (!isGapiLoaded || !isGisLoaded || !tokenClient) {
    await initGoogleDrivePicker();
  }

  if (!tokenClient) {
    throw new Error('Google authentication client failed to initialize.');
  }

  return new Promise<string>((resolve, reject) => {
    tokenClient.callback = (response: any) => {
      if (response.error !== undefined) {
        console.warn('[GooglePicker] Auth response error:', response);
        reject(new Error(response.error_description || response.error || 'Google sign-in failed.'));
        return;
      }
      const expiresIn = response.expires_in ? Number(response.expires_in) : 3500;
      setCachedGoogleToken(response.access_token, expiresIn);
      resolve(response.access_token);
    };

    tokenClient.requestAccessToken({ prompt: promptConsent ? 'select_account' : '' });
  });
}

function loadScript(src: string): Promise<void> {
  // Check if SDK globals are already loaded
  const win = window as any;
  if (src.includes('gsi/client') && win.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (src.includes('api.js') && win.gapi) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement;
    if (existing) {
      if ((existing as any)._loaded || (existing as any).readyState === 'complete' || (existing as any).readyState === 'loaded') {
        return resolve();
      }
      if (src.includes('gsi/client') && win.google?.accounts) {
        (existing as any)._loaded = true;
        return resolve();
      }
      if (src.includes('api.js') && win.gapi) {
        (existing as any)._loaded = true;
        return resolve();
      }
      existing.addEventListener('load', () => {
        (existing as any)._loaded = true;
        resolve();
      });
      existing.addEventListener('error', (err) => reject(err));
      // Fallback timer: resolve if global appears within 500ms
      setTimeout(() => {
        if ((src.includes('gsi/client') && win.google?.accounts) || (src.includes('api.js') && win.gapi)) {
          (existing as any)._loaded = true;
          resolve();
        }
      }, 500);
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      (script as any)._loaded = true;
      resolve();
    };
    script.onerror = (err) => reject(err);
    document.head.appendChild(script);
  });
}

let initPromise: Promise<void> | null = null;

export async function initGoogleDrivePicker(): Promise<void> {
  if (isGapiLoaded && isGisLoaded && tokenClient) {
    console.debug('[GooglePicker] SDKs already fully initialized.');
    return;
  }
  if (initPromise) {
    console.debug('[GooglePicker] SDK initialization already in progress, awaiting promise...');
    return initPromise;
  }

  console.info('[GooglePicker] Initializing Google API and Identity Services...');
  initPromise = (async () => {
    if (!GOOGLE_CLIENT_ID) {
      console.error('[GooglePicker] VITE_GOOGLE_CLIENT_ID is missing in environment!');
      throw new Error(
        'VITE_GOOGLE_CLIENT_ID is missing. Please check your environment variables.'
      );
    }
    console.info(`[GooglePicker] Using Client ID: ${GOOGLE_CLIENT_ID.substring(0, 16)}...`);

    console.info('[GooglePicker] Loading api.js and gsi/client scripts...');
    await Promise.all([
      loadScript('https://apis.google.com/js/api.js'),
      loadScript('https://accounts.google.com/gsi/client')
    ]);
    console.info('[GooglePicker] Scripts loaded successfully.');

    const win = window as any;

    if (!win.gapi) {
      console.error('[GooglePicker] window.gapi is not available.');
      throw new Error('Google API (gapi) script could not be loaded.');
    }

    console.info('[GooglePicker] Loading Google Picker library (gapi.load)...');
    await new Promise<void>((resolve, reject) => {
      win.gapi.load('picker', {
        callback: () => {
          console.info('[GooglePicker] Google Picker library loaded successfully.');
          isGapiLoaded = true;
          resolve();
        },
        onerror: () => {
          console.error('[GooglePicker] gapi.load("picker") failed.');
          reject(new Error('Failed to load Google Picker library.'));
        }
      });
    });

    if (!win.google?.accounts?.oauth2) {
      console.error('[GooglePicker] window.google.accounts.oauth2 is not available.');
      throw new Error('Google Identity Services (google.accounts.oauth2) could not be loaded.');
    }

    console.info('[GooglePicker] Initializing OAuth token client (initTokenClient)...');
    tokenClient = win.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: '',
    });

    isGisLoaded = true;
    console.info('[GooglePicker] Google SDK initialization complete.');
  })().catch((err) => {
    console.error('[GooglePicker] Initialization failed:', err);
    initPromise = null;
    throw err;
  });

  return initPromise;
}

/**
 * Checks whether an access token is actively valid by querying Google's tokeninfo endpoint.
 */
export async function validateGoogleToken(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(`https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`);
    return res.ok;
  } catch {
    return false;
  }
}

export async function openGoogleDrivePicker(
  onFileSelected: (file: { id: string; name: string; token: string }) => void,
  forcePrompt: boolean = false
): Promise<void> {
  console.info('[GooglePicker] openGoogleDrivePicker called (forcePrompt:', forcePrompt, ')');
  track(forcePrompt ? 'gdrive_switch_account' : 'gdrive_click');
  try {
    const cachedToken = getCachedGoogleToken();

    // 1. If forcing account switch, revoke old session and clear cache
    if (forcePrompt) {
      if (cachedToken && (window as any).google?.accounts?.oauth2?.revoke) {
        try {
          (window as any).google.accounts.oauth2.revoke(cachedToken, () => {
            console.info('[GooglePicker] Previous Google session token revoked.');
          });
        } catch { }
      }
      setCachedGoogleToken(null);
    }

    let validToken: string | null = null;

    // 2. If we have a cached token and not forced to switch, verify if it is still valid
    if (cachedToken && !forcePrompt) {
      const isValid = await validateGoogleToken(cachedToken);
      if (isValid) {
        validToken = cachedToken;
      } else {
        console.warn('[GooglePicker] Cached token expired or invalid. Clearing cache.');
        setCachedGoogleToken(null);
      }
    }

    // 3. Fast path: token is valid and not switching accounts -> open picker directly
    if (validToken && !forcePrompt) {
      console.info('[GooglePicker] Using valid cached token. Launching picker directly.');
      if (!isGapiLoaded) {
        await initGoogleDrivePicker();
      }
      createPicker(validToken, onFileSelected);
      return;
    }

    // 4. Ensure SDKs are initialized
    console.info('[GooglePicker] Ensuring Google SDKs are initialized...');
    if (!isGapiLoaded || !isGisLoaded || !tokenClient) {
      await initGoogleDrivePicker();
    }

    if (!tokenClient) {
      throw new Error('Google authentication client failed to initialize.');
    }

    // 5. Auth popup helper
    const startAuth = (promptType: string) => {
      console.info('[GooglePicker] Requesting Google token (prompt:', promptType, ')...');
      tokenClient.callback = async (response: any) => {
        if (response.error !== undefined) {
          console.error('[GooglePicker] Auth error:', response);
          track('gdrive_auth_error', { error: String(response.error).slice(0, 60) });
          showToast(response.error_description || 'Google sign-in was cancelled.', 'error');
          return;
        }

        if (!response.access_token) {
          track('gdrive_auth_error', { error: 'no_access_token' });
          showToast('Failed to retrieve access token.', 'error');
          return;
        }

        track('gdrive_auth_success');

        const expiresIn = response.expires_in ? Number(response.expires_in) : 3500;
        setCachedGoogleToken(response.access_token, expiresIn);
        closeGoogleConnectModal();
        createPicker(response.access_token, onFileSelected);
      };

      // Request token with specified prompt
      tokenClient.requestAccessToken({
        prompt: promptType || undefined,
      });
    };

    // 6. If first-time connect, show confirmation overlay; otherwise jump straight to account chooser
    if (!validToken && !forcePrompt) {
      showGoogleConnectOverlay(() => {
        startAuth('select_account'); // Lets them pick which Google account to use
      });
      return;
    }

    startAuth('select_account');
  } catch (err: any) {
    console.error('[GooglePicker] Launch error:', err);
    const errStr = String(err?.message || '');
    const isBrave =
      typeof (navigator as any).brave !== 'undefined' ||
      ((navigator as any).userAgentData?.brands || []).some((b: any) => b.brand === 'Brave');
    const isOriginBlocked = errStr.includes('origin') || errStr.includes('403') || errStr.includes('GSI_LOGGER');
    track('gdrive_init_error', { reason: isOriginBlocked ? 'origin' : isBrave ? 'brave' : 'other' });
    const message = isOriginBlocked
      ? 'Google Client ID does not allow this origin. Add this URL to Authorized JavaScript Origins in Google Cloud Console.'
      : isBrave
      ? 'Google Drive was blocked by Brave Shields. Click the Lion icon in the address bar and turn Shields down for this site.'
      : (err.message || 'Could not launch Google Drive Picker');

    showToast(message, 'error');
  }
}

async function createPicker(
  oauthToken: string,
  onFileSelected: (file: { id: string; name: string; token: string }) => void
): Promise<void> {
  console.info('[GooglePicker] createPicker: Constructing Google Picker dialog...');
  const win = window as any;
  const google = win.google;

  // Retrieve connected user's email address in background
  const userEmail = await fetchGoogleUserEmail(oauthToken);
  console.info('[GooglePicker] createPicker: Account email resolved:', userEmail);

  // Standard Google Drive DocsView with normal folder and file browsing
  const docsView = new google.picker.DocsView()
    .setIncludeFolders(true)
    .setSelectFolderEnabled(false)
    .setMode(google.picker.DocsViewMode.LIST);

  let cleanupBanner: (() => void) | null = null;
  let isDismissed = false;

  const dismissPicker = () => {
    if (isDismissed) return;
    isDismissed = true;
    console.info('[GooglePicker] Dismissing Google Picker dialog.');

    if (cleanupBanner) {
      cleanupBanner();
      cleanupBanner = null;
    }

    try {
      picker.setVisible(false);
      if (typeof picker.dispose === 'function') {
        picker.dispose();
      }
    } catch { }

    // Remove picker iframe and backdrop elements from DOM
    document.querySelectorAll('.picker.modal-dialog, .picker-dialog-bg, .picker-dialog').forEach(el => el.remove());

    eventBus.emit('UI_MODAL_CLOSED');
  };

  const pickerBuilder = new google.picker.PickerBuilder()
    //.enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
    .enableFeature(google.picker.Feature.SUPPORT_DRIVES) // Needed for shared drives / modern auth
    .setOAuthToken(oauthToken)
    .setOrigin(window.location.origin)
    .addView(docsView)
    .setTitle('Select a 3D Model (.3dm, .skp, .ifc, .rvt)')
    .setCallback((data: any) => {
      console.debug('[GooglePicker] Picker callback event:', data);
      if (data.error) {
        console.error('[GooglePicker] Picker callback error:', data.error);
        track('gdrive_picker_error');
        dismissPicker();
        showToast('Google Drive Picker encountered an error.', 'error');
        return;
      }

      if (data[google.picker.Response.ACTION] === google.picker.Action.PICKED) {
        const doc = data[google.picker.Response.DOCUMENTS]?.[0];
        if (!doc) return;

        const fileId = doc[google.picker.Document.ID];
        const fileName = doc[google.picker.Document.NAME];
        const sizeBytes = Number(doc[google.picker.Document.SIZE_BYTES] || doc.sizeBytes || 0);
        console.info('[GooglePicker] File picked:', { fileName, fileId, sizeBytes });

        if (sizeBytes > 100 * 1024 * 1024) {
          const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
          showToast(`Large file (${mb} MB): First download and load may take longer.`, 'warning');
        }

        if (!isSupportedModelFile(fileName)) {
          track('gdrive_unsupported_file', { format: fileExt(fileName) });
          dismissPicker();
          showToast(`Unsupported file format: "${fileName}". Prevue supports .3dm, .skp, .ifc, and .rvt files only.`, 'error');
          return;
        }

        // 1. Close the picker window immediately
        dismissPicker();
        track('gdrive_file_picked', { format: fileExt(fileName) });

        // 2. Pass the file to your viewer loader
        onFileSelected({ id: fileId, name: fileName, token: oauthToken });
      } else if (data[google.picker.Response.ACTION] === google.picker.Action.CANCEL) {
        console.info('[GooglePicker] Picker cancelled by user.');
        track('gdrive_picker_cancel');
        dismissPicker();
      }
    });

  if (GOOGLE_API_KEY) {
    console.info('[GooglePicker] Using Google Developer Key.');
    pickerBuilder.setDeveloperKey(GOOGLE_API_KEY);
  } else {
    console.warn('[GooglePicker] VITE_GOOGLE_API_KEY is not set.');
  }

  if (GOOGLE_APP_ID) {
    pickerBuilder.setAppId(GOOGLE_APP_ID);
  }

  const picker = pickerBuilder.build();
  console.info('[GooglePicker] Launching Google Picker dialog on screen...');
  picker.setVisible(true);
  track('gdrive_picker_open');

  // Attach the user email badge & switch account button directly atop the picker dialog
  cleanupBanner = attachPickerAccountBanner(
    userEmail,
    () => {
      dismissPicker();
      // Ensure existing token is cleared before opening chooser
      setCachedGoogleToken(null);
      openGoogleDrivePicker(onFileSelected, true);
    },
    () => {
      dismissPicker();
    }
  );
}
