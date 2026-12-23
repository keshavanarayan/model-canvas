/**
 * Zoho WorkDrive Service
 * Encapsulates network communication, OAuth popup flow, and error decoding for Zoho WorkDrive.
 */

import { showToast } from '../../../shared/EventBus';
import { CONFIG } from '../../../shared/Config';
import {
  getCachedZohoToken,
  setCachedZohoToken,
  getZohoRegion,
  setZohoRegion,
  getZohoHost
} from '../../../shared/cloud-auth/ZohoAuthStorage';

export { getCachedZohoToken, setCachedZohoToken, getZohoRegion, setZohoRegion, getZohoHost };

export interface ZohoItem {
  id: string;
  name: string;
  type: 'folder' | 'file';
  extension?: string;
  folderKind?: 'private' | 'team';
}

export interface ZohoPickedFile {
  id: string;
  name: string;
  downloadUrl: string;
  token?: string;
  isPrivate?: boolean;
}

const ZOHO_CLIENT_ID = import.meta.env.VITE_ZOHO_CLIENT_ID || '';
const REDIRECT_URI = window.location.origin;
const SCOPE = 'WorkDrive.files.ALL,WorkDrive.workspace.ALL';

/**
 * Request a fresh Zoho OAuth access token via popup.
 */
export async function requestZohoToken(region?: string): Promise<string> {
  return executeZohoPopupAuth(region);
}

/**
 * Opens a popup window to complete Zoho OAuth authentication in the specified region.
 */
export function executeZohoPopupAuth(region?: string): Promise<string> {
  const activeRegion = region || getZohoRegion();
  setZohoRegion(activeRegion);

  const accountsDomain = activeRegion === 'com' ? 'accounts.zoho.com' : `accounts.zoho.${activeRegion}`;
  const authUrl = `https://${accountsDomain}/oauth/v2/auth?` +
    `response_type=token` +
    `&client_id=${encodeURIComponent(ZOHO_CLIENT_ID)}` +
    `&scope=${encodeURIComponent(SCOPE)}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&prompt=consent`;

  return new Promise<string>((resolve, reject) => {
    const popup = window.open(authUrl, 'ZohoAuth', 'width=600,height=700');
    if (!popup) {
      reject(new Error('Popup blocked. Please allow popups for Prevue to sign in to Zoho.'));
      return;
    }

    const checkPopup = setInterval(() => {
      try {
        if (!popup || popup.closed) {
          clearInterval(checkPopup);
          reject(new Error('Zoho sign-in window was closed.'));
          return;
        }

        if (popup.location.href.includes('access_token=')) {
          const hash = popup.location.hash.substring(1) || popup.location.search.substring(1);
          const params = new URLSearchParams(hash);
          const token = params.get('access_token');
          if (token) {
            setCachedZohoToken(token);
            try { popup.close(); } catch {}
            clearInterval(checkPopup);
            resolve(token);
          }
        }
      } catch (_) {
        // Cross-origin restriction until redirected to REDIRECT_URI
      }
    }, 500);
  });
}

/**
 * Fetch a Zoho API URL via the worker proxy.
 * WorkDrive API does not allow browser-origin CORS requests with Authorization headers,
 * so requests must pass through the proxy.
 */
export async function zohoFetch(url: string, onAuthExpired?: () => void): Promise<Response> {
  const PROXY_BASE = CONFIG.PROXY_BASE;
  const token = getCachedZohoToken();
  const res = await fetch(`${PROXY_BASE}/zoho?url=${encodeURIComponent(url)}`, {
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      Accept: 'application/vnd.api+json'
    }
  });

  if (!res.ok) {
    try {
      const errText = await res.clone().text();
      console.error(`[ZohoService] zohoFetch error: ${res.status}`, errText);
      if (res.status === 401 || errText.includes('INVALID_TICKET') || errText.includes('F000')) {
        setCachedZohoToken(null);
        if (onAuthExpired) onAuthExpired();
        showToast('Zoho session expired. Please reconnect.', 'error');
      }
    } catch {}
  }
  return res;
}

/**
 * Fetches the Private Space root folder.
 */
export async function fetchPrivateSpace(host: string, onAuthExpired?: () => void): Promise<ZohoItem | null> {
  try {
    const res = await zohoFetch(`https://${host}/api/v1/users/me/privatespace`, onAuthExpired);
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.data) return null;
    const dataObj = Array.isArray(json.data) ? json.data[0] : json.data;
    const rootFolderId = dataObj?.attributes?.folder_id
      || dataObj?.relationships?.folder?.data?.id
      || dataObj?.id;
    const rootName = dataObj?.attributes?.name || 'My WorkDrive';
    if (rootFolderId) {
      return { id: rootFolderId, name: rootName, type: 'folder', folderKind: 'private' };
    }
  } catch (err) {
    console.warn('[ZohoService] Private space fetch error:', err);
  }
  return null;
}

/**
 * Fetches all accessible team folders.
 */
export async function fetchTeamFolders(host: string, onAuthExpired?: () => void): Promise<ZohoItem[]> {
  const items: ZohoItem[] = [];
  try {
    const res = await zohoFetch(`https://${host}/api/v1/users/me/teamfolders`, onAuthExpired);
    if (!res.ok) return items;
    const json = await res.json();
    const records: any[] = Array.isArray(json.data) ? json.data : (json.data ? [json.data] : []);
    for (const rec of records) {
      const attrs = rec.attributes || {};
      const folderId = attrs.folder_id || rec.id;
      items.push({
        id: folderId,
        name: attrs.name || 'Team Folder',
        type: 'folder',
        folderKind: 'team'
      });
    }
  } catch (err) {
    console.warn('[ZohoService] Team folder fetch error:', err);
  }
  return items;
}

/**
 * Lists the contents of a specific folder or team folder.
 */
export async function fetchFolderContents(host: string, folderId: string, onAuthExpired?: () => void): Promise<ZohoItem[]> {
  let res = await zohoFetch(`https://${host}/api/v1/files/${folderId}/files`, onAuthExpired);
  if (!res.ok && res.status === 404) {
    res = await zohoFetch(`https://${host}/api/v1/teamfolders/${folderId}/files`, onAuthExpired);
  }

  if (!res.ok) {
    let errDetail = '';
    try {
      const errJson = await res.json();
      errDetail = errJson.errors?.[0]?.title || errJson.message || JSON.stringify(errJson);
    } catch {
      errDetail = await res.text();
    }
    throw new Error(`Zoho API returned status ${res.status}: ${errDetail}`);
  }

  const json = await res.json();
  const records: any[] = Array.isArray(json.data) ? json.data : (json.data ? [json.data] : []);
  const items: ZohoItem[] = [];
  for (const rec of records) {
    const attrs = rec.attributes || {};
    const type = attrs.type === 'folder' || rec.type === 'folders' ? 'folder' : 'file';
    items.push({
      id: rec.id,
      name: attrs.name || 'Untitled',
      type,
      extension: attrs.extn || ''
    });
  }
  return items;
}
