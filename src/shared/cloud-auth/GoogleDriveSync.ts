/**
 * Google Drive Permissions Synchronizer
 * Enables Prevue to grant and revoke reader permissions on Google Drive files
 * when project collaborators are added or removed.
 */

import { setCachedGoogleToken } from './GoogleAuthStorage';

async function getAccessToken(interactive: boolean = false): Promise<string | null> {
  try {
    const { getGoogleAccessToken } = await import('../../features/landing/google/GoogleDrivePicker');
    return await getGoogleAccessToken(interactive);
  } catch (err) {
    return null;
  }
}

export { extractGoogleDriveFileId } from '../Utilities';

/**
 * Grants permission on a Google Drive file to an email address.
 * Defaults to 'writer' (editor) so direct streaming and editing work reliably without 502/interstitials.
 */
export async function grantGoogleDrivePermission(
  fileId: string,
  email: string,
  role: 'reader' | 'writer' = 'writer',
  interactive: boolean = false
): Promise<{ success: boolean; error?: string; unauthenticated?: boolean }> {
  try {
    const token = await getAccessToken(interactive);
    if (!token) {
      console.info(`[GoogleDriveSync] No Google Drive token. Skipping permission sync for ${email}.`);
      return { success: false, unauthenticated: true, error: 'Google Drive account not connected.' };
    }

    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=false`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role,
          type: 'user',
          emailAddress: email.trim().toLowerCase(),
        }),
      }
    );

    if (response.status === 401) {
      setCachedGoogleToken(null);
      console.warn('[GoogleDriveSync] Token expired (401). Cleared cached token.');
      return { success: false, unauthenticated: true, error: 'Google Drive session expired.' };
    }

    if (response.status === 403) {
      console.warn(`[GoogleDriveSync] 403 Forbidden on ${fileId} for email ${email}. Active Google account lacks owner/editor access.`);
      return { success: false, error: 'Current Google account lacks permission to update this file.' };
    }

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const message = errData.error?.message || `Status ${response.status}`;
      console.warn(`[GoogleDriveSync] Failed to grant permission to ${email}:`, message);
      return { success: false, error: message };
    }

    console.info(`[GoogleDriveSync] Granted ${role} access to ${email} on file ${fileId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[GoogleDriveSync] Error granting permission to ${email}:`, err);
    return { success: false, error: err.message };
  }
}

/**
 * Grants link sharing permission so anyone with the link can edit ('writer').
 * Enables the proxy and collaborators to stream large files without view-only restrictions or interstitials.
 */
export async function grantGoogleDriveLinkPermission(
  fileId: string,
  role: 'reader' | 'writer' = 'reader',
  interactive: boolean = false
): Promise<{ success: boolean; error?: string; unauthenticated?: boolean }> {
  try {
    const token = await getAccessToken(interactive);
    if (!token) {
      console.info(`[GoogleDriveSync] No Google Drive token available. Skipping link permission grant.`);
      return { success: false, unauthenticated: true, error: 'Google Drive account not connected.' };
    }

    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}/permissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role,
          type: 'anyone',
          allowFileDiscovery: false,
        }),
      }
    );

    if (response.status === 401) {
      setCachedGoogleToken(null);
      console.warn('[GoogleDriveSync] Google Drive token is unauthorized (401). Cleared cached token.');
      return { success: false, unauthenticated: true, error: 'Google Drive authorization expired.' };
    }

    if (response.status === 403) {
      console.warn(`[GoogleDriveSync] 403 Forbidden on file ${fileId}. Active Google account lacks owner/editor access.`);
      return { success: false, error: 'Current Google account lacks permission to update this file.' };
    }

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const message = errData.error?.message || `Status ${response.status}`;
      console.warn(`[GoogleDriveSync] Failed to grant link permission:`, message);
      return { success: false, error: message };
    }

    console.info(`[GoogleDriveSync] Granted link permission (role: ${role}) on file ${fileId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[GoogleDriveSync] Error granting link permission:`, err);
    return { success: false, error: err.message };
  }
}

/**
 * Revokes access for a specific email on a Google Drive file.
 */
export async function revokeGoogleDrivePermission(
  fileId: string,
  email: string
): Promise<{ success: boolean; error?: string; unauthenticated?: boolean }> {
  try {
    const token = await getAccessToken(false);
    if (!token) {
      return { success: false, unauthenticated: true, error: 'Google Drive account not connected.' };
    }
    const cleanEmail = email.trim().toLowerCase();

    // 1. List current permissions on the file to locate the matching permission ID
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}/permissions?fields=permissions(id,emailAddress,role)`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    if (listRes.status === 401) {
      setCachedGoogleToken(null);
      return { success: false, unauthenticated: true, error: 'Google Drive authorization expired.' };
    }

    if (!listRes.ok) {
      const errData = await listRes.json().catch(() => ({}));
      const message = errData.error?.message || `Status ${listRes.status}`;
      return { success: false, error: message };
    }

    const data = await listRes.json();
    const permissions: Array<{ id: string; emailAddress?: string; role: string }> = data.permissions || [];
    const target = permissions.find(p => p.emailAddress && p.emailAddress.toLowerCase() === cleanEmail);

    if (!target) {
      console.info(`[GoogleDriveSync] No explicit Google Drive permission found for ${cleanEmail}`);
      return { success: true };
    }

    // 2. Delete the permission by ID
    const delRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}/permissions/${target.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    if (delRes.status === 401) {
      setCachedGoogleToken(null);
      return { success: false, unauthenticated: true, error: 'Google Drive authorization expired.' };
    }

    if (!delRes.ok && delRes.status !== 404) {
      const errData = await delRes.json().catch(() => ({}));
      const message = errData.error?.message || `Status ${delRes.status}`;
      return { success: false, error: message };
    }

    console.info(`[GoogleDriveSync] Revoked permission ID ${target.id} for ${cleanEmail} on file ${fileId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[GoogleDriveSync] Error revoking permission for ${email}:`, err);
    return { success: false, error: err.message };
  }
}
