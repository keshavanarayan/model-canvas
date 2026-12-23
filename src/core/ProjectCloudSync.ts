import { supabase } from './Supabase';
import type { Project, LinkedModelReference } from '../shared/Types';
import { isValidUuid } from '../shared/Utilities';
import { CONFIG } from '../shared/Config';
import { resolveProxyUrl, resolveCloudHeaders, extractGoogleDriveFileId, extractZohoFileId } from '../shared/CloudUrlResolver';
import { isParentCloudFileDeleted, purgeModelCache } from '../shared/NetworkUtils';
import { getCachedGoogleToken } from '../shared/cloud-auth/GoogleAuthStorage';
import { deleteProject, invalidateProjectsCache, updateProjectLinks, updateProjectCacheModifiedAt } from './ProjectService';

/**
 * Checks whether a saved project's remote parent file still exists in cloud storage.
 * Returns 'ok' if file exists, 'deleted' if permanently removed or trashed, or 'unknown' if status is indeterminate.
 */
export async function checkCloudFileStatus(fileUrl: string): Promise<'ok' | 'deleted' | 'unknown'> {
    if (!fileUrl || fileUrl.startsWith('blob:') || fileUrl.startsWith('data:') || fileUrl.startsWith('file:')) {
        return 'ok';
    }

    try {
        // 1. Google Drive direct metadata check
        const gDriveId = extractGoogleDriveFileId(fileUrl);
        if (gDriveId) {
            try {
                const token = getCachedGoogleToken();
                const headers: Record<string, string> = {};
                if (token) headers['Authorization'] = `Bearer ${token}`;
                const keyParam = CONFIG.GOOGLE_API_KEY ? `&key=${CONFIG.GOOGLE_API_KEY}` : '';

                const metaUrl = `https://www.googleapis.com/drive/v3/files/${gDriveId}?fields=id,name,trashed${keyParam}`;
                const gRes = await fetch(metaUrl, {
                    method: 'GET',
                    headers,
                    signal: AbortSignal.timeout(6000)
                });

                if (gRes.status === 404 || gRes.status === 410) {
                    return 'deleted';
                }

                if (gRes.ok) {
                    const data = await gRes.json().catch(() => null);
                    if (data && data.trashed === true) {
                        return 'deleted';
                    }
                    if (data && data.id) {
                        return 'ok';
                    }
                } else {
                    const errText = await gRes.text().catch(() => '');
                    if (isParentCloudFileDeleted(errText)) {
                        return 'deleted';
                    }
                }
            } catch (gErr: any) {
                if (isParentCloudFileDeleted(gErr)) {
                    return 'deleted';
                }
            }
        }

        // 2. Generic probe via proxy or direct URL with lightweight Range header
        const fetchUrl = resolveProxyUrl(fileUrl);
        const resolvedHeaders = (await resolveCloudHeaders(fileUrl, { promptIfMissing: false })) || {};

        const checkRes = await fetch(fetchUrl, {
            method: 'GET',
            headers: {
                ...resolvedHeaders,
                Range: 'bytes=0-64'
            },
            signal: AbortSignal.timeout(7000)
        });

        if (checkRes.status === 404 || checkRes.status === 410) {
            return 'deleted';
        }

        if (checkRes.ok || checkRes.status === 206 || checkRes.status === 304) {
            // Guard against servers returning 200 OK with an HTML error page or JSON "not found"
            const textCheck = await checkRes.clone().text().catch(() => '');
            if (textCheck && textCheck.length < 2000 && isParentCloudFileDeleted(textCheck)) {
                return 'deleted';
            }
            return 'ok';
        }

        // Check error response body for deleted / trashed signals
        const errBody = await checkRes.text().catch(() => '');
        if (isParentCloudFileDeleted(errBody) || isParentCloudFileDeleted(checkRes)) {
            return 'deleted';
        }

        return 'unknown';
    } catch (e: any) {
        if (isParentCloudFileDeleted(e)) {
            return 'deleted';
        }
        return 'unknown';
    }
}

/**
 * Retrieves the remote file's last modified timestamp from the cloud provider
 * (Google Drive modifiedTime, Egnyte Last-Modified, or generic HTTP Last-Modified).
 * Returns an ISO 8601 string or null if unavailable.
 */
export async function getRemoteFileModifiedTime(fileUrl: string, headers?: Record<string, string>): Promise<string | null> {
    if (!fileUrl || fileUrl.startsWith('blob:') || fileUrl.startsWith('data:') || fileUrl.startsWith('file:')) {
        return null;
    }

    try {
        // 1. Google Drive direct API check
        const gDriveId = extractGoogleDriveFileId(fileUrl);
        if (gDriveId) {
            try {
                const token = getCachedGoogleToken();
                const authHeaders: Record<string, string> = {};
                if (token) authHeaders['Authorization'] = `Bearer ${token}`;
                const keyParam = CONFIG.GOOGLE_API_KEY ? `&key=${CONFIG.GOOGLE_API_KEY}` : '';

                const metaUrl = `https://www.googleapis.com/drive/v3/files/${gDriveId}?fields=id,name,modifiedTime,trashed${keyParam}`;
                const gRes = await fetch(metaUrl, {
                    method: 'GET',
                    headers: authHeaders,
                    signal: AbortSignal.timeout(6000)
                });

                if (gRes.ok) {
                    const data = await gRes.json().catch(() => null);
                    if (data && data.modifiedTime) {
                        return new Date(data.modifiedTime).toISOString();
                    }
                }
            } catch (gErr) {
                console.warn('[ProjectCloudSync] Google Drive modifiedTime direct check failed, falling back to proxy:', gErr);
            }
        }

        // 2. HTTP HEAD or Range request via proxy to get Last-Modified header (works for Egnyte, Zoho, OneDrive, etc.)
        const fetchUrl = resolveProxyUrl(fileUrl);
        const resolvedHeaders = headers || (await resolveCloudHeaders(fileUrl, { promptIfMissing: false })) || {};

        const res = await fetch(fetchUrl, {
            method: 'HEAD',
            headers: resolvedHeaders,
            signal: AbortSignal.timeout(6000)
        });

        const lastMod = res.headers.get('Last-Modified');
        if (lastMod) {
            const parsedDate = new Date(lastMod);
            if (!isNaN(parsedDate.getTime())) {
                return parsedDate.toISOString();
            }
        }

        // Fallback: If HEAD returned no date or is restricted, try lightweight Range bytes request
        if (!res.ok || !lastMod) {
            const rangeRes = await fetch(fetchUrl, {
                method: 'GET',
                headers: {
                    ...resolvedHeaders,
                    Range: 'bytes=0-0'
                },
                signal: AbortSignal.timeout(6000)
            });
            const rangeLastMod = rangeRes.headers.get('Last-Modified');
            if (rangeLastMod) {
                const parsedDate = new Date(rangeLastMod);
                if (!isNaN(parsedDate.getTime())) {
                    return parsedDate.toISOString();
                }
            }
        }
    } catch (e) {
        console.warn('[ProjectCloudSync] Could not retrieve remote file modified date:', e);
    }

    return null;
}

/**
 * Updates the file_modified_at timestamp for a project in Supabase and local cache.
 */
export async function updateProjectFileModifiedAt(projectId: string, modifiedAt: string): Promise<boolean> {
    if (!supabase || !isValidUuid(projectId) || !modifiedAt) return false;
    try {
        const { error } = await supabase
            .from('projects')
            .update({ file_modified_at: modifiedAt })
            .eq('id', projectId);

        if (error) {
            console.warn('[ProjectCloudSync] Failed to update file_modified_at in Supabase:', error.message);
            return false;
        }

        updateProjectCacheModifiedAt(projectId, modifiedAt);
        return true;
    } catch (e: any) {
        console.warn('[ProjectCloudSync] Exception updating file_modified_at:', e?.message);
        return false;
    }
}

/**
 * Verifies that remote cloud files for the given projects still exist.
 * If any parent file was deleted or trashed in cloud storage (Google Drive, Zoho, OneDrive, etc.),
 * purges the project from Supabase database and clears its model cache.
 * Returns the list of remaining active projects and the count of purged projects.
 */
export async function verifyAndPurgeCloudProjects(projects: Project[]): Promise<{ remaining: Project[]; deletedCount: number }> {
    if (!projects || projects.length === 0) {
        return { remaining: [], deletedCount: 0 };
    }

    const deletedIds = new Set<string>();

    await Promise.allSettled(
        projects.map(async (p) => {
            if (!p.file_url || p.file_url.startsWith('blob:') || p.file_url.startsWith('data:') || !isValidUuid(p.id)) {
                return;
            }

            try {
                const status = await checkCloudFileStatus(p.file_url);
                if (status === 'deleted') {
                    console.warn(`[ProjectCloudSync] Detected deleted cloud file for project "${p.name}" (${p.id}). Purging...`);
                    await purgeDeletedProject(p.id, p.file_url, p.name);
                    deletedIds.add(p.id);
                    return;
                }

                // Also verify linked models inside this active project
                if (Array.isArray(p.linked_models) && p.linked_models.length > 0) {
                    const validLinks: LinkedModelReference[] = [];
                    let hasDeletedLink = false;

                    for (const link of p.linked_models) {
                        const linkUrl = link.url || (link as any).file_url || '';
                        if (linkUrl && !linkUrl.startsWith('blob:') && !linkUrl.startsWith('data:')) {
                            const linkStatus = await checkCloudFileStatus(linkUrl);
                            if (linkStatus === 'deleted') {
                                console.warn(`[ProjectCloudSync] Detected deleted cloud file for linked model "${link.name}" (${link.id}) in project "${p.name}". Purging link...`);
                                hasDeletedLink = true;
                                if (link.id && isValidUuid(link.id)) {
                                    await purgeDeletedProject(link.id, linkUrl, link.name);
                                    deletedIds.add(link.id);
                                } else {
                                    await purgeModelCache([link.id, linkUrl, link.name].filter(Boolean));
                                }
                                continue;
                            }
                        }
                        validLinks.push(link);
                    }

                    if (hasDeletedLink) {
                        p.linked_models = validLinks;
                        await updateProjectLinks(p.id, validLinks).catch(() => {});
                    }
                }
            } catch (err) {
                console.warn(`[ProjectCloudSync] Error checking status for project "${p.name}":`, err);
            }
        })
    );

    // Also strip any deletedIds from remaining projects' linked_models
    const remaining = projects.filter(p => !deletedIds.has(p.id));
    if (deletedIds.size > 0) {
        for (const p of remaining) {
            if (Array.isArray(p.linked_models) && p.linked_models.some(l => deletedIds.has(l.id))) {
                p.linked_models = p.linked_models.filter(l => !deletedIds.has(l.id));
                await updateProjectLinks(p.id, p.linked_models).catch(() => {});
            }
        }
    }
    return { remaining, deletedCount: deletedIds.size };
}

/**
 * Purges a project whose parent drive file was deleted:
 * Removes from Supabase database, clears client model cache, and invalidates projects cache.
 */
export async function purgeDeletedProject(projectId: string, fileUrl?: string, projectName?: string): Promise<boolean> {
    if (!isValidUuid(projectId)) return false;
    try {
        await deleteProject(projectId);

        const idsToPurge = [
            projectId,
            fileUrl || '',
            projectName || '',
            fileUrl ? extractGoogleDriveFileId(fileUrl) || '' : '',
            fileUrl ? extractZohoFileId(fileUrl) || '' : '',
            fileUrl ? resolveProxyUrl(fileUrl) : ''
        ].filter(Boolean);

        await purgeModelCache(idsToPurge);
        invalidateProjectsCache();
        return true;
    } catch (err) {
        console.error('[ProjectCloudSync] Failed to purge deleted project:', err);
        return false;
    }
}
