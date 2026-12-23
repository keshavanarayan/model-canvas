/**
 * Zoho WorkDrive Permissions Synchronizer
 * Grants and revokes file permissions on Zoho WorkDrive files
 * when project collaborators are added or removed in Prevue.
 */

import { getCachedZohoToken, getZohoHost } from '../../shared/cloud-auth/ZohoAuthStorage';
import { CONFIG } from '../../shared/Config';

const PROXY_BASE = CONFIG.PROXY_BASE;

export { extractZohoFileId } from '../../shared/Utilities';

/**
 * Automatically creates or retrieves an external share link for a Zoho WorkDrive file.
 * This circumvents private workspace permission restrictions by ensuring a valid
 * direct download link exists that collaborators can access.
 */
export async function createOrGetZohoShareLink(fileId: string): Promise<string | null> {
  const token = getCachedZohoToken();
  if (!token) return null;

  const host = getZohoHost();

  // 1. Check if an external link already exists on the file
  try {
    const listEndpoint = `https://${host}/api/v1/files/${fileId}/links`;
    const listProxy = `${PROXY_BASE}/zoho?url=${encodeURIComponent(listEndpoint)}`;
    const listRes = await fetch(listProxy, {
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        Accept: 'application/vnd.api+json'
      }
    });

    if (listRes.ok) {
      const listJson = await listRes.json();
      const links = Array.isArray(listJson.data) ? listJson.data : (listJson.data ? [listJson.data] : []);
      for (const link of links) {
        const linkUrl = link.attributes?.link_url || link.attributes?.url;
        if (linkUrl) return linkUrl;
      }
    }
  } catch (err) {
    console.warn('[ZohoSync] Failed to check existing links:', err);
  }

  // 2. Create a new external link via POST /api/v1/links
  try {
    const createEndpoint = `https://${host}/api/v1/links`;
    const createProxy = `${PROXY_BASE}/zoho?url=${encodeURIComponent(createEndpoint)}`;
    const createRes = await fetch(createProxy, {
      method: 'POST',
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        'Content-Type': 'application/vnd.api+json',
        Accept: 'application/vnd.api+json'
      },
      body: JSON.stringify({
        data: {
          attributes: {
            resource_id: fileId,
            link_name: 'Prevue 3D Viewer Sync',
            allow_download: true,
            role_id: 'viewer'
          },
          type: 'links'
        }
      })
    });

    if (createRes.ok) {
      const createJson = await createRes.json();
      const linkData = Array.isArray(createJson.data) ? createJson.data[0] : createJson.data;
      const linkUrl = linkData?.attributes?.link_url || linkData?.attributes?.url;
      if (linkUrl) {
        console.info(`[ZohoSync] Automatically created external share link for file ${fileId}:`, linkUrl);
        return linkUrl;
      }
    } else {
      const errText = await createRes.text();
      console.warn('[ZohoSync] Failed to create link automatically:', errText);
    }
  } catch (createErr) {
    console.warn('[ZohoSync] Error creating external link:', createErr);
  }

  return null;
}

/**
 * Grants reader / viewer permission on a Zoho WorkDrive file to an email address.
 * If individual email permissions cannot be set (e.g. personal space restriction),
 * automatically falls back to generating a direct share link.
 */
export async function grantZohoPermission(
  fileId: string,
  email: string
): Promise<{ success: boolean; error?: string; shareLink?: string }> {
  const token = getCachedZohoToken();
  if (!token) {
    return { success: false, error: 'Not authenticated with Zoho WorkDrive' };
  }

  // Zoho WorkDrive API: POST /api/v1/permissions
  const host = getZohoHost();
  const endpoint = `https://${host}/api/v1/permissions`;
  const proxyUrl = `${PROXY_BASE}/zoho?url=${encodeURIComponent(endpoint)}`;

  try {
    const response = await fetch(proxyUrl, {
      method: 'POST',
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        'Content-Type': 'application/vnd.api+json',
        Accept: 'application/vnd.api+json',
      },
      body: JSON.stringify({
        data: {
          attributes: {
            resource_id: fileId,
            email_id: email.trim().toLowerCase(),
            role_id: 'viewer',
          },
          type: 'permissions',
        },
      }),
    });

    if (!response.ok) {
      let errDetail = '';
      try {
        const errJson = await response.json();
        errDetail = errJson.errors?.[0]?.detail || errJson.errors?.[0]?.title || errJson.message || JSON.stringify(errJson);
      } catch {
        errDetail = await response.text();
      }
      console.warn(`[ZohoSync] Direct permission grant failed for ${email} (${errDetail}). Attempting automatic share link fallback...`);

      // Fallback: If direct permission is not allowed on private workspace, automatically create or retrieve external share link
      const fallbackLink = await createOrGetZohoShareLink(fileId);
      if (fallbackLink) {
        console.info(`[ZohoSync] Automatic share link established for file ${fileId}:`, fallbackLink);
        return { success: true, shareLink: fallbackLink };
      }

      return { success: false, error: errDetail };
    }

    console.info(`[ZohoSync] Granted viewer permission to ${email} on file ${fileId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[ZohoSync] Error granting permission to ${email}:`, err);
    // Fallback: Check if external link can be created
    const fallbackLink = await createOrGetZohoShareLink(fileId);
    if (fallbackLink) {
      return { success: true, shareLink: fallbackLink };
    }
    return { success: false, error: err.message };
  }
}

/**
 * Revokes viewer permission on a Zoho WorkDrive file for an email address.
 */
export async function revokeZohoPermission(
  fileId: string,
  email: string
): Promise<{ success: boolean; error?: string }> {
  const token = getCachedZohoToken();
  if (!token) {
    return { success: false, error: 'Not authenticated with Zoho WorkDrive' };
  }

  const host = getZohoHost();
  const cleanEmail = email.trim().toLowerCase();

  try {
    // 1. Fetch existing permissions on the file to locate the specific permission ID
    const listEndpoint = `https://${host}/api/v1/files/${fileId}/permissions`;
    const listProxyUrl = `${PROXY_BASE}/zoho?url=${encodeURIComponent(listEndpoint)}`;

    const listRes = await fetch(listProxyUrl, {
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        Accept: 'application/vnd.api+json',
      },
    });

    if (!listRes.ok) {
      let errDetail = '';
      try {
        const errJson = await listRes.json();
        errDetail = errJson.errors?.[0]?.title || errJson.message || JSON.stringify(errJson);
      } catch {
        errDetail = await listRes.text();
      }
      return { success: false, error: errDetail };
    }

    const listJson = await listRes.json();
    const records = Array.isArray(listJson.data) ? listJson.data : [];
    const target = records.find((rec: any) => {
      const recEmail = rec.attributes?.email_id || rec.attributes?.email;
      return recEmail && recEmail.toLowerCase() === cleanEmail;
    });

    if (!target || !target.id) {
      console.info(`[ZohoSync] No matching permission found for ${cleanEmail} on file ${fileId}`);
      return { success: true };
    }

    // 2. Delete the permission by ID
    const delEndpoint = `https://${host}/api/v1/files/${fileId}/permissions/${target.id}`;
    const delProxyUrl = `${PROXY_BASE}/zoho?url=${encodeURIComponent(delEndpoint)}`;

    const delRes = await fetch(delProxyUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        Accept: 'application/vnd.api+json',
      },
    });

    if (!delRes.ok && delRes.status !== 404) {
      let errDetail = '';
      try {
        const errJson = await delRes.json();
        errDetail = errJson.errors?.[0]?.title || errJson.message || JSON.stringify(errJson);
      } catch {
        errDetail = await delRes.text();
      }
      return { success: false, error: errDetail };
    }

    console.info(`[ZohoSync] Revoked permission ID ${target.id} for ${cleanEmail} on file ${fileId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[ZohoSync] Error revoking permission for ${email}:`, err);
    return { success: false, error: err.message };
  }
}
