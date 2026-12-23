/**
 * Egnyte File System Service
 * Handles network requests to Egnyte REST API through Prevue Worker Proxy.
 */

import { CONFIG } from '../../../shared/Config';
import { extractFileExtension } from '../../../shared/Utilities';
import {
    getCachedEgnyteDomain,
    setCachedEgnyteDomain,
    getCachedEgnyteToken,
    setCachedEgnyteToken,
    getEgnyteTokenStorageKey,
    getEgnyteTimestampStorageKey
} from '../../../shared/cloud-auth/EgnyteAuthStorage';

export {
    getCachedEgnyteDomain,
    setCachedEgnyteDomain,
    getCachedEgnyteToken,
    setCachedEgnyteToken,
    getEgnyteTokenStorageKey,
    getEgnyteTimestampStorageKey
};

/**
 * Executes OAuth 2.0 Implicit Grant authentication in a popup window for Egnyte.
 * Uses client_id from config and returns access_token.
 */
export function executeEgnytePopupAuth(domainInput?: string): Promise<{ token: string; domain: string }> {
    const rawDomain = (domainInput || getCachedEgnyteDomain() || '').trim();
    if (!rawDomain) {
        return Promise.reject(new Error('Please enter your Egnyte company domain (e.g. yourcompany.egnyte.com).'));
    }

    const fullDomain = normalizeEgnyteDomain(rawDomain);
    setCachedEgnyteDomain(fullDomain);

    const clientId = CONFIG.EGNYTE_CLIENT_ID || (import.meta as any).env?.VITE_EGNYTE_CLIENT_ID || '';
    if (!clientId) {
        return Promise.reject(new Error('Egnyte Client ID is not configured. Please check your .env settings.'));
    }

    const redirectUri = window.location.origin;
    const authUrl = `https://${fullDomain}/puboauth/token?` +
        `client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&scope=Egnyte.filesystem` +
        `&response_type=token`;

    return new Promise<{ token: string; domain: string }>((resolve, reject) => {
        let isDone = false;
        const startTime = Date.now();

        const tokenKey = getEgnyteTokenStorageKey();
        const tsKey = getEgnyteTimestampStorageKey();

        // Clear any stale token and timestamp
        localStorage.removeItem(tokenKey);
        localStorage.removeItem(tsKey);

        let bc: BroadcastChannel | null = null;
        try {
            bc = new BroadcastChannel('prevue_oauth_channel');
        } catch (_) {}

        const cleanup = () => {
            isDone = true;
            clearInterval(checkInterval);
            window.removeEventListener('message', handleMessage);
            window.removeEventListener('storage', handleStorage);
            if (bc) {
                try { bc.close(); } catch (_) {}
            }
        };

        const handleSuccess = (token: string) => {
            if (isDone) return;
            cleanup();
            setCachedEgnyteToken(token);
            setCachedEgnyteDomain(fullDomain);
            try { popup?.close(); } catch {}
            resolve({ token, domain: fullDomain });
        };

        // 1. BroadcastChannel: Works across tabs/windows on the same origin (even when window.opener is null due to COOP)
        if (bc) {
            bc.onmessage = (event) => {
                if (event.data?.type === 'EGNYTE_AUTH_SUCCESS' && event.data?.token) {
                    handleSuccess(event.data.token);
                }
            };
        }

        // 2. postMessage: Works if window.opener is preserved
        const handleMessage = (event: MessageEvent) => {
            if (event.data?.type === 'EGNYTE_AUTH_SUCCESS' && event.data?.token) {
                handleSuccess(event.data.token);
            }
        };
        window.addEventListener('message', handleMessage);

        // 3. Storage event: Triggers across tabs on localStorage change
        const handleStorage = (event: StorageEvent) => {
            if (event.key === tsKey && event.newValue) {
                const token = localStorage.getItem(tokenKey);
                if (token) handleSuccess(token);
            }
        };
        window.addEventListener('storage', handleStorage);

        const popup = window.open(authUrl, 'EgnyteAuth', 'width=620,height=720,menubar=no,toolbar=no');
        if (!popup) {
            cleanup();
            reject(new Error('Popup blocked. Please allow popups for Prevue to sign in to Egnyte.'));
            return;
        }

        // 4. Polling interval: checks localStorage timestamp and popup closed state
        const checkInterval = setInterval(() => {
            if (isDone) return;

            // Direct localStorage timestamp poll
            const ts = localStorage.getItem(tsKey);
            if (ts && parseInt(ts, 10) >= startTime) {
                const token = localStorage.getItem(tokenKey);
                if (token) {
                    handleSuccess(token);
                    return;
                }
            }

            // Check if popup was closed without completing auth
            try {
                if (!popup || popup.closed) {
                    cleanup();
                    reject(new Error('Egnyte sign-in window was closed.'));
                    return;
                }

                // Check for redirect back to redirectUri
                const popupHref = popup.location.href;
                if (popupHref) {
                    if (popupHref.includes('error=')) {
                        const hash = popup.location.hash.substring(1) || popup.location.search.substring(1);
                        const params = new URLSearchParams(hash);
                        const errorMsg = params.get('error_description') || params.get('error') || 'Egnyte authorization failed.';
                        cleanup();
                        try { popup.close(); } catch {}
                        reject(new Error(errorMsg));
                        return;
                    }

                    if (popupHref.includes('access_token=')) {
                        const rawHash = (popup.location.hash || '').replace(/^#[!/]?/, '');
                        let params = new URLSearchParams(rawHash);
                        let token = params.get('access_token');
                        if (!token && popup.location.search) {
                            params = new URLSearchParams(popup.location.search.replace(/^\?/, ''));
                            token = params.get('access_token');
                        }
                        if (token) {
                            handleSuccess(token);
                            return;
                        }
                    }
                }
            } catch (_) {
                // Cross-origin access restriction expected while on egnyte.com
            }
        }, 400);
    });
}


export interface EgnyteItem {
    id: string;
    name: string;
    path: string;
    type: 'folder' | 'file';
    size?: number;
    extension?: string;
}

export interface EgnytePickedFile {
    url: string;
    name: string;
    token?: string;
}

export function normalizeEgnyteDomain(domainInput: string): string {
    let clean = domainInput.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!clean.includes('.')) {
        clean = `${clean}.egnyte.com`;
    }
    return clean;
}

/**
 * Fetches folder contents from Egnyte File System API via Prevue proxy.
 */
export async function fetchEgnyteFolder(
    domain: string,
    folderPath: string = '/Shared',
    token: string,
    onAuthExpired?: () => void
): Promise<EgnyteItem[]> {
    const fullDomain = normalizeEgnyteDomain(domain);
    const PROXY_BASE = CONFIG.PROXY_BASE;
    const cleanPath = folderPath.startsWith('/') ? folderPath : `/${folderPath}`;
    const apiUrl = `https://${fullDomain}/pubapi/v1/fs${cleanPath}`;

    const proxyUrl = `${PROXY_BASE}/?url=${encodeURIComponent(apiUrl)}`;

    const response = await fetch(proxyUrl, {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json'
        }
    });

    if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        console.error(`[EgnyteService] API ${response.status} Error:`, errorText);
        if (response.status === 401) {
            setCachedEgnyteToken(null);
            if (onAuthExpired) onAuthExpired();
            throw new Error('Egnyte access token is invalid or expired. Please reconnect.');
        }
        if (response.status === 403) {
            throw new Error(`Egnyte permission error (403): ${errorText || 'Access to this folder was denied.'}`);
        }
        throw new Error(`Egnyte API returned error ${response.status}: ${errorText || response.statusText}`);
    }

    const data = await response.json();
    const items: EgnyteItem[] = [];

    // Add subfolders
    if (Array.isArray(data.folders)) {
        for (const f of data.folders) {
            items.push({
                id: f.folder_id || f.path,
                name: f.name,
                path: f.path,
                type: 'folder'
            });
        }
    }

    // Add files
    if (Array.isArray(data.files)) {
        for (const f of data.files) {
            const ext = extractFileExtension(f.name);
            items.push({
                id: f.entry_id || f.path,
                name: f.name,
                path: f.path,
                type: 'file',
                size: f.size,
                extension: ext ? ext.replace('.', '') : undefined
            });
        }
    }

    return items;
}

/**
 * Returns direct download API URL for an Egnyte file.
 */
export function getEgnyteDownloadUrl(domain: string, filePath: string): string {
    const fullDomain = normalizeEgnyteDomain(domain);
    const cleanPath = filePath.startsWith('/') ? filePath : `/${filePath}`;
    return `https://${fullDomain}/pubapi/v1/fs-content${cleanPath}`;
}
