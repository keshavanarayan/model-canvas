import { CONFIG, STORAGE_KEYS } from './Config';
import { getCachedGoogleToken } from './cloud-auth/GoogleAuthStorage';

/**
 * ── Cloud URL Resolvers & ID Extractors ──────────────────────────────────────
 * Unified resolver for Google Drive, Zoho WorkDrive, SharePoint, OneDrive,
 * Egnyte, and Dropbox links.
 */

/**
 * Extracts the Google Drive file ID from standard Google Drive URLs or file URLs.
 */
export function extractGoogleDriveFileId(url: string): string | null {
    if (!url) return null;

    // Match /file/d/{fileId}
    const fileDMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileDMatch && fileDMatch[1]) {
        return fileDMatch[1];
    }

    // Match direct API /files/{fileId}
    const apiMatch = url.match(/googleapis\.com\/drive\/v3\/files\/([a-zA-Z0-9_-]+)/);
    if (apiMatch && apiMatch[1]) {
        return apiMatch[1];
    }

    // Match /d/{fileId}
    const driveIdMatch = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (driveIdMatch && driveIdMatch[1]) {
        return driveIdMatch[1];
    }

    // Match id={fileId} query parameter
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        if (parsed.hostname.includes('drive.google.com') || parsed.hostname.includes('googleapis.com')) {
            const id = parsed.searchParams.get('id');
            if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
                return id;
            }
        }
    } catch { }

    return null;
}

/**
 * Extracts Zoho WorkDrive resource ID from a URL or file URL.
 */
export function extractZohoFileId(url: string): string | null {
    if (!url) return null;

    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        if (parsed.hostname.includes('workdrive.zoho') || parsed.hostname.includes('workdrive.zohoexternal') || parsed.hostname.includes('zohodl.com')) {
            // Format 1: /file/{fileId}
            const matchFile = url.match(/\/file\/([a-zA-Z0-9_-]+)/);
            if (matchFile && matchFile[1]) return matchFile[1].split('#')[0].split('?')[0];

            // Format 2: /download/{fileId}
            const matchDl = url.match(/\/download\/([a-zA-Z0-9_-]+)/);
            if (matchDl && matchDl[1]) return matchDl[1].split('#')[0].split('?')[0];

            // Format 3: /open/{fileId}
            const matchOpen = url.match(/\/open\/([a-zA-Z0-9_-]+)/);
            if (matchOpen && matchOpen[1]) return matchOpen[1].split('#')[0].split('?')[0];

            // Format 4: Query parameter ?id={fileId}
            const queryId = parsed.searchParams.get('id');
            if (queryId && /^[a-zA-Z0-9_-]+$/.test(queryId)) return queryId;
        }
    } catch { }

    return null;
}

/**
 * Checks if a URL belongs to Zoho WorkDrive.
 */
export function isZohoDriveUrl(url: string): boolean {
    if (!url) return false;
    return /zoho\.[a-z.]+\/(file|home|workdrive|download|open)/i.test(url) || url.includes('zohodl.com');
}

/**
 * Checks if a URL belongs to Egnyte.
 */
export function isEgnyteUrl(url: string): boolean {
    if (!url) return false;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        return parsed.hostname.endsWith('egnyte.com') || parsed.hostname.endsWith('egnyte.eu');
    } catch {
        return false;
    }
}

/**
 * Extracts Egnyte file ID or share link ID from an Egnyte URL.
 */
export function extractEgnyteFileId(url: string): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        if (parsed.hostname.endsWith('egnyte.com') || parsed.hostname.endsWith('egnyte.eu')) {
            const match = parsed.pathname.match(/\/(?:fl|dl)\/([a-zA-Z0-9_-]+)/);
            const matchApi = parsed.pathname.match(/\/pubapi\/v1\/fs(?:-content)?\/(.+)/);
            if (matchApi && matchApi[1]) return matchApi[1].split('#')[0].split('?')[0];
            if (match && match[1]) return match[1].split('#')[0].split('?')[0];
        }
    } catch { }
    return null;
}

/**
 * Checks if a URL belongs to Dropbox.
 */
/**
 * Checks if a URL belongs to Microsoft SharePoint or OneDrive.
 */
export function isSharePointUrl(url: string): boolean {
    if (!url) return false;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        return parsed.hostname.includes('sharepoint.com') ||
               parsed.hostname.includes('1drv.ms') ||
               parsed.hostname.includes('onedrive.live.com');
    } catch {
        return false;
    }
}

export function isDropboxUrl(url: string): boolean {
    if (!url) return false;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        return parsed.hostname.includes('dropbox.com') || parsed.hostname.includes('dropboxusercontent.com');
    } catch {
        return false;
    }
}

export function isBoxUrl(url: string): boolean {
    if (!url) return false;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        return parsed.hostname === 'box.com' ||
               parsed.hostname.endsWith('.box.com') ||
               parsed.hostname === 'boxcloud.com' ||
               parsed.hostname.endsWith('.boxcloud.com');
    } catch {
        return false;
    }
}

/**
 * Extracts Dropbox share or file ID from a URL.
 */
export function extractDropboxFileId(url: string): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url.includes('://') ? url : `https://${url}`);
        if (parsed.hostname.includes('dropbox.com')) {
            // Pattern 1: /s/<id>/filename
            const matchS = url.match(/\/s\/([a-zA-Z0-9_-]+)/);
            if (matchS && matchS[1]) return matchS[1];
            // Pattern 2: /scl/fi/<id>/filename
            const matchScl = url.match(/\/scl\/fi\/([a-zA-Z0-9_-]+)/);
            if (matchScl && matchScl[1]) return matchScl[1];
        }
    } catch { }
    return null;
}

/**
 * Returns a user-friendly provider display name from a cloud storage URL.
 */
export function getCloudProviderName(url?: string | null): string {
    if (!url) return 'Cloud';
    const lower = url.toLowerCase();
    if (lower.includes('egnyte.com') || lower.includes('egnyte.eu') || lower.includes('egnyte')) return 'Egnyte';
    if (lower.includes('drive.google') || lower.includes('googleapis.com')) return 'Google Drive';
    if (lower.includes('workdrive.zoho') || lower.includes('zohodl.com')) return 'Zoho WorkDrive';
    if (lower.includes('sharepoint.com')) return 'SharePoint';
    if (lower.includes('1drv.ms') || lower.includes('onedrive.live.com') || lower.includes('api.onedrive.com')) return 'OneDrive';
    if (lower.includes('dropbox.com') || lower.includes('dropboxusercontent.com')) return 'Dropbox';
    if (lower.includes('box.com') || lower.includes('boxcloud.com')) return 'Box';
    if (lower.startsWith('blob:') || lower.startsWith('data:')) return 'Local Session';
    return 'Cloud';
}

/**
 * Resolves a target URL to a proxy-friendly URL.
 * Handles Google Drive, Microsoft SharePoint/OneDrive, Zoho WorkDrive, and generic CORS-limited URLs.
 */
export function resolveProxyUrl(targetUrl: string): string {
    const PROXY_BASE = CONFIG.PROXY_BASE;

    // 1. Skip proxy for local/direct sources, or if ALREADY routed through the proxy
    if (
        targetUrl.startsWith('blob:') ||
        targetUrl.startsWith('data:') ||
        targetUrl.includes('localhost') ||
        (PROXY_BASE && targetUrl.startsWith(PROXY_BASE)) ||
        targetUrl.includes('rhino-viewer-proxy.prevueapp.workers.dev') ||
        targetUrl.includes('rhino-viewer-proxy.rhinocloudsync.workers.dev')
    ) {
        return targetUrl;
    }

    const apiKeyParam = CONFIG.GOOGLE_API_KEY ? `&key=${CONFIG.GOOGLE_API_KEY}` : '';

    // 2. Match standard Google Drive share links (/file/d/<id>)
    const gDriveFileMatch = targetUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (gDriveFileMatch && gDriveFileMatch[1]) {
        const parsed = targetUrl.includes('?') ? new URL(targetUrl) : null;
        const tokenParam = parsed?.searchParams.get('token') ? `&token=${encodeURIComponent(parsed.searchParams.get('token')!)}` : '';
        return `${PROXY_BASE}/gdrive?id=${gDriveFileMatch[1]}${tokenParam}${apiKeyParam}`;
    }

    // 3. Match direct Google Drive API links (/drive/v3/files/<id>)
    const gDriveApiMatch = targetUrl.match(/googleapis\.com\/drive\/v3\/files\/([a-zA-Z0-9_-]+)/);
    if (gDriveApiMatch && gDriveApiMatch[1]) {
        const parsed = targetUrl.includes('?') ? new URL(targetUrl) : null;
        const tokenParam = parsed?.searchParams.get('token') ? `&token=${encodeURIComponent(parsed.searchParams.get('token')!)}` : '';
        return `${PROXY_BASE}/gdrive?id=${gDriveApiMatch[1]}${tokenParam}${apiKeyParam}`;
    }

    try {
        const parsed = new URL(targetUrl);

        // 4. Match drive.google.com query URLs (?id=<id>)
        if (parsed.hostname.includes("drive.google.com")) {
            const id = parsed.searchParams.get("id");
            if (id) {
                const tokenParam = parsed.searchParams.get('token') ? `&token=${encodeURIComponent(parsed.searchParams.get('token')!)}` : '';
                return `${PROXY_BASE}/gdrive?id=${id}${tokenParam}${apiKeyParam}`;
            }
        }

        // 5. Microsoft SharePoint direct download handling
        if (parsed.hostname.includes("sharepoint.com")) {
            parsed.searchParams.set("download", "1");
            return `${PROXY_BASE}/?url=${encodeURIComponent(parsed.toString())}`;
        }

        // 6. Microsoft OneDrive direct download handling (resolved by worker proxy)
        if (parsed.hostname.includes("1drv.ms") || parsed.hostname.includes("onedrive.live.com")) {
            return `${PROXY_BASE}/?url=${encodeURIComponent(targetUrl)}`;
        }

        // 7. Zoho WorkDrive download mapping
        if (parsed.hostname.includes("workdrive.zoho") || parsed.hostname.includes("zohodl.com")) {
            // External public share links do not use OAuth API — append directDownload=true and proxy directly
            if (
                parsed.hostname.includes("workdrive.zohoexternal") ||
                parsed.hostname.includes("zohodl.com") ||
                parsed.searchParams.has("directDownload") ||
                parsed.pathname.includes("/external/")
            ) {
                parsed.searchParams.set("directDownload", "true");
                return `${PROXY_BASE}/?url=${encodeURIComponent(parsed.toString())}`;
            }

            const zohoFileMatch = parsed.pathname.match(/\/file\/([a-zA-Z0-9_-]+)/);
            if (zohoFileMatch && zohoFileMatch[1]) {
                const fileId = zohoFileMatch[1].split('#')[0].split('?')[0];
                let regionHost = parsed.hostname;
                try {
                    const savedRegion = localStorage.getItem(STORAGE_KEYS.ZOHO_REGION) || sessionStorage.getItem(STORAGE_KEYS.ZOHO_REGION);
                    if (savedRegion) {
                        regionHost = savedRegion === 'com' ? 'workdrive.zoho.com' : `workdrive.zoho.${savedRegion}`;
                    }
                } catch { }
                const downloadUrl = `https://${regionHost}/api/v1/download/${fileId}`;
                return `${PROXY_BASE}/zoho?url=${encodeURIComponent(downloadUrl)}`;
            }

            // If already a direct download URL or other WorkDrive API link, strip hash before routing to proxy
            const cleanUrl = parsed.toString().split('#')[0];
            return `${PROXY_BASE}/zoho?url=${encodeURIComponent(cleanUrl)}`;
        }

        // 8. Egnyte file and shared link handling
        if (parsed.hostname.includes("egnyte.com") || parsed.hostname.includes("egnyte.eu")) {
            const cleanUrl = parsed.toString().split('#')[0];
            return `${PROXY_BASE}/?url=${encodeURIComponent(cleanUrl)}`;
        }

        // 9. Dropbox file and shared link handling
        if (parsed.hostname.includes("dropbox.com") || parsed.hostname.includes("dropboxusercontent.com")) {
            parsed.searchParams.set("dl", "1");
            return `${PROXY_BASE}/?url=${encodeURIComponent(parsed.toString())}`;
        }

        // 10. Box file and shared link handling
        if (isBoxUrl(targetUrl)) {
            const cleanUrl = parsed.toString().split('#')[0];
            return `${PROXY_BASE}/?url=${encodeURIComponent(cleanUrl)}`;
        }
    } catch (e) { }

    // Fallback for generic cross-origin assets
    return `${PROXY_BASE}/?url=${encodeURIComponent(targetUrl)}`;
}

/**
 * Resolves authentication headers for supported cloud storage providers (Google Drive, Zoho WorkDrive).
 */
export async function resolveCloudHeaders(
    fileUrl: string,
    options?: { promptIfMissing?: boolean }
): Promise<Record<string, string> | undefined> {
    if (!fileUrl) return undefined;

    const isGoogle = fileUrl.includes('drive.google.com') || fileUrl.includes('/gdrive?') || fileUrl.includes('googleapis.com');
    if (isGoogle) {
        let token = getCachedGoogleToken();
        if (!token && options?.promptIfMissing) {
            const { getGoogleAccessToken } = await import('../features/landing/google/GoogleDrivePicker');
            token = await getGoogleAccessToken(true).catch(() => null);
        }
        if (token) return { Authorization: `Bearer ${token}` };
    } else if (fileUrl.includes('workdrive.zoho') && !fileUrl.includes('zohoexternal')) {
        const { getCachedZohoToken, requestZohoToken, setZohoRegion } = await import('../features/landing/zoho/ZohoWorkDrivePicker');
        try {
            const parsed = new URL(fileUrl);
            const hostname = parsed.hostname.toLowerCase();
            if (hostname.endsWith('.zoho.com.au')) {
                setZohoRegion('com.au');
            } else {
                const zohoMatch = hostname.match(/\.zoho\.([a-z]{2,3})$/);
                if (zohoMatch && ['in', 'eu', 'jp', 'ca'].includes(zohoMatch[1])) {
                    setZohoRegion(zohoMatch[1]);
                }
            }
        } catch { }

        let token = getCachedZohoToken();
        if (!token && options?.promptIfMissing) {
            token = await requestZohoToken();
        }
        if (token) return { Authorization: `Zoho-oauthtoken ${token}` };
    } else if (isEgnyteUrl(fileUrl)) {
        const { getCachedEgnyteToken, setCachedEgnyteToken, getCachedEgnyteDomain, setCachedEgnyteDomain } = await import('./cloud-auth/EgnyteAuthStorage');
        const { normalizeEgnyteDomain } = await import('../features/landing/egnyte/EgnyteService');
        const { loadEgnyteTokenFromCloud, saveEgnyteTokenToCloud } = await import('./cloud-auth/EgnyteTokenStore');

        let token = getCachedEgnyteToken();

        // Extract domain from the file URL itself or fallback to cached domain
        let domainToTry = getCachedEgnyteDomain();
        try {
            const parsed = new URL(fileUrl.includes('://') ? fileUrl : `https://${fileUrl}`);
            const domainFromUrl = normalizeEgnyteDomain(parsed.hostname);
            if (domainFromUrl) domainToTry = domainFromUrl;
        } catch { }

        // Always sync with Supabase so tokens work seamlessly across all sessions and devices
        if (domainToTry) {
            try {
                const cloudToken = await loadEgnyteTokenFromCloud(domainToTry);
                if (cloudToken) {
                    token = cloudToken;
                    setCachedEgnyteDomain(domainToTry);
                    setCachedEgnyteToken(token);
                } else if (token) {
                    // Backfill to Supabase if token was present only in local storage
                    saveEgnyteTokenToCloud(domainToTry, token).catch(() => {});
                }
            } catch (err) {
                console.warn('[CloudUrlResolver] Egnyte Supabase token sync error:', err);
            }
        }

        // If still missing and interactive prompt requested, prompt user for OAuth sign-in
        if (!token && options?.promptIfMissing && domainToTry) {
            try {
                const { executeEgnytePopupAuth } = await import('../features/landing/egnyte/EgnyteService');
                const authRes = await executeEgnytePopupAuth(domainToTry);
                if (authRes?.token) {
                    token = authRes.token;
                    setCachedEgnyteDomain(domainToTry);
                    setCachedEgnyteToken(token);
                }
            } catch (authErr) {
                console.warn('[CloudUrlResolver] Egnyte OAuth re-authentication dismissed or failed:', authErr);
            }
        }

        if (token) return { Authorization: `Bearer ${token}` };
    }

    return undefined;
}
