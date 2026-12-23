/**
 * ── Network Utilities & Cloud Resolvers ─────────────────────────────────────
 * Transparent caching, proxy URL routing, and cloud drive ID extractors.
 */

import {
    RHINO_MODEL_CACHE,
    PROCESSED_MODEL_CACHE,
    purgeModelCache,
    clearCachedProcessedModel,
    type CachedModelData,
    getCachedProcessedModel,
    getCachedProcessedModelWithMeta,
    setCachedProcessedModel,
    setCachedRvtSheets,
    getCachedRvtSheets,
    setCachedRvtMetadata,
    getCachedRvtMetadata,
    setCachedRvtSheetLinework,
    getCachedRvtSheetLinework,
    clearAllModelCaches,
} from './ModelCacheStorage';

export {
    RHINO_MODEL_CACHE,
    PROCESSED_MODEL_CACHE,
    purgeModelCache,
    clearCachedProcessedModel,
    type CachedModelData,
    getCachedProcessedModel,
    getCachedProcessedModelWithMeta,
    setCachedProcessedModel,
    setCachedRvtSheets,
    getCachedRvtSheets,
    setCachedRvtMetadata,
    getCachedRvtMetadata,
    setCachedRvtSheetLinework,
    getCachedRvtSheetLinework,
    clearAllModelCaches,
};
export * from './CloudUrlResolver';

function scheduleDeferredCache(url: string, responseClone: Response, lastMod: string | null): void {
    if (typeof window === 'undefined' || !url || url.startsWith('blob:') || url.startsWith('data:')) return;

    try {
        localStorage.setItem(`cache_time_${url}`, Date.now().toString());
        if (lastMod) {
            localStorage.setItem(`cache_lastmod_${url}`, lastMod);
        }
    } catch { }

    const save = async () => {
        try {
            const cache = await caches.open(RHINO_MODEL_CACHE);
            await cache.put(url, responseClone);
            localStorage.setItem(`cache_time_${url}`, Date.now().toString());
            if (lastMod) {
                localStorage.setItem(`cache_lastmod_${url}`, lastMod);
            }
        } catch { }
    };

    // Defer writing to disk until browser idle time after 3D model has rendered
    const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 1000));
    schedule(() => save());
}

/**
 * Fetches data with transparent caching in IndexedDB/Cache API.
 */
export async function fetchWithCache(
    url: string,
    force: boolean = false,
    headers?: Record<string, string>,
    onDownloadProgress?: (loaded: number, total: number) => void
): Promise<Response> {
    // 1. Skip caching for local blobs or data URIs (not supported by Cache API)
    if (url.startsWith('blob:') || url.startsWith('data:')) {
        return fetch(url, { headers });
    }

    const cache = await caches.open(RHINO_MODEL_CACHE);

    if (force) {
        await cache.delete(url);
        try { localStorage.removeItem(`cache_time_${url}`); } catch { }
        try { localStorage.removeItem(`cache_lastmod_${url}`); } catch { }
        try { localStorage.removeItem(`rhino_meta_${url}`); } catch { }
        await clearCachedProcessedModel(url);
    } else {
        const cachedResponse = await cache.match(url);
        if (cachedResponse) {
            // Zoho WorkDrive API URLs are authenticated and do not reliably support HEAD checks.
            // Serve cached response immediately to avoid 2-8s preflight latency.
            const isZohoUrl = url.includes('workdrive.zoho') || url.includes('workdrive.zohoexternal');
            if (isZohoUrl) {
                return cachedResponse.clone();
            }

            const isGoogleDriveUrl = url.includes('/gdrive?') || url.includes('drive.google.com') || url.includes('googleapis.com');

            // Cloudflare proxy optimization: if cached within the last 15 minutes,
            // serve cache directly without issuing a conditional HEAD request to the worker proxy.
            // NOTE: Skip 15-minute blind cache for Google Drive to detect remote updates immediately via fast metadata HEAD.
            if (!isGoogleDriveUrl) {
                try {
                    const storedTime = localStorage.getItem(`cache_time_${url}`);
                    if (storedTime) {
                        const elapsedMs = Date.now() - parseInt(storedTime, 10);
                        if (elapsedMs < 15 * 60 * 1000) { // 15 minutes fresh window
                            return cachedResponse.clone();
                        }
                    }
                } catch { }
            }

            const etag = cachedResponse.headers.get('ETag');
            const cachedLastModHeader = cachedResponse.headers.get('Last-Modified');
            const storedLastMod = localStorage.getItem(`cache_lastmod_${url}`);
            const storedTime = localStorage.getItem(`cache_time_${url}`);
            const lastMod = cachedLastModHeader || storedLastMod || (storedTime ? new Date(parseInt(storedTime, 10)).toUTCString() : null);

            // Send lightweight conditional HEAD request to verify if source file changed
            try {
                const checkHeaders: Record<string, string> = { ...(headers || {}) };
                if (etag) checkHeaders['If-None-Match'] = etag;
                if (lastMod) checkHeaders['If-Modified-Since'] = lastMod;

                const checkRes = await fetch(url, { method: 'HEAD', headers: checkHeaders });
                // If 304 Not Modified, the cached file is still current — refresh the cache timestamp
                if (checkRes.status === 304) {
                    try {
                        localStorage.setItem(`cache_time_${url}`, Date.now().toString());
                        if (lastMod) localStorage.setItem(`cache_lastmod_${url}`, lastMod);
                    } catch { }
                    return cachedResponse.clone();
                }

                // If 200 OK, check if file actually changed before invalidating cache
                if (checkRes.status === 200) {
                    const newEtag = checkRes.headers.get('ETag');
                    const newLength = checkRes.headers.get('content-length');
                    const newLastMod = checkRes.headers.get('Last-Modified');
                    const cachedLength = cachedResponse.headers.get('content-length');

                    let isUpdated = false;

                    if (newLastMod) {
                        const newModTime = new Date(newLastMod).getTime();
                        const cachedModTime = lastMod ? new Date(lastMod).getTime() : (storedTime ? parseInt(storedTime, 10) : 0);
                        if (!isNaN(newModTime) && cachedModTime > 0) {
                            // Remote modified date is newer by more than 1000ms
                            if (newModTime > (cachedModTime + 1000)) {
                                isUpdated = true;
                            } else if (newModTime <= cachedModTime) {
                                isUpdated = false;
                            }
                        } else if (!isNaN(newModTime) && newModTime > 0) {
                            isUpdated = true;
                        }
                    }

                    // Fallback checks if Last-Modified header was omitted
                    if (!isUpdated && !newLastMod) {
                        if (etag && newEtag && etag !== newEtag) {
                            isUpdated = true;
                        } else if (cachedLength && newLength && cachedLength !== newLength) {
                            isUpdated = true;
                        }
                    }

                    if (!isUpdated) {
                        try {
                            localStorage.setItem(`cache_time_${url}`, Date.now().toString());
                            if (newLastMod) localStorage.setItem(`cache_lastmod_${url}`, newLastMod);
                        } catch { }
                        return cachedResponse.clone();
                    }

                    console.info(`[fetchWithCache] Remote model updated (${newLastMod || newEtag || 'size change'}). Refreshing cache:`, url);
                    await cache.delete(url);
                    try { localStorage.removeItem(`cache_time_${url}`); } catch { }
                    try { localStorage.removeItem(`cache_lastmod_${url}`); } catch { }
                    try { localStorage.removeItem(`rhino_meta_${url}`); } catch { }
                    await clearCachedProcessedModel(url);
                } else if (checkRes.status === 404 || checkRes.status === 410 || isParentCloudFileDeleted(checkRes)) {
                    console.warn(`[fetchWithCache] Remote source file was deleted (${checkRes.status}). Purging local cache:`, url);
                    await cache.delete(url);
                    try { localStorage.removeItem(`cache_time_${url}`); } catch { }
                    try { localStorage.removeItem(`cache_lastmod_${url}`); } catch { }
                    try { localStorage.removeItem(`rhino_meta_${url}`); } catch { }
                    await clearCachedProcessedModel(url);
                    return checkRes;
                } else {
                    return cachedResponse.clone();
                }
            } catch {
                // Network failure or CORS limitation on HEAD — serve cache safely
                return cachedResponse.clone();
            }
        }
    }

    const response = await fetch(url, { headers });
    if (!response.ok) {
        return response;
    }

    // Stream download progress if reader is available and progress callback is provided (skip for local blob/data with zero network latency)
    if (onDownloadProgress && response.body && !url.startsWith('blob:') && !url.startsWith('data:')) {
        const contentLength = response.headers.get('content-length');
        const total = contentLength ? parseInt(contentLength, 10) : 0;
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        let lastProgressAt = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
                chunks.push(value);
                loaded += value.length;
                const now = performance.now();
                if (now - lastProgressAt >= 100 || (total > 0 && loaded >= total)) {
                    lastProgressAt = now;
                    onDownloadProgress(loaded, total);
                }
            }
        }
        onDownloadProgress(loaded, total);

        const blob = new Blob(chunks as any);

        const responseHeaders = new Headers(response.headers);
        const reconstructed = new Response(blob, {
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders
        });

        scheduleDeferredCache(url, reconstructed.clone(), reconstructed.headers.get('Last-Modified'));
        return reconstructed;
    }

    scheduleDeferredCache(url, response.clone(), response.headers.get('Last-Modified'));
    return response;
}


/**
 * Detects if an HTTP error or exception indicates that the parent file was deleted or not found
 * in cloud storage (Google Drive, Zoho WorkDrive, SharePoint, OneDrive, Egnyte, Dropbox).
 * Excludes transient connection failures, authentication expirations (401), or rate limits.
 */
export function isParentCloudFileDeleted(errOrResponse: any): boolean {
    if (!errOrResponse) return false;

    // Check Response object
    if (typeof errOrResponse.status === 'number') {
        if (errOrResponse.status === 404 || errOrResponse.status === 410) {
            return true;
        }
    }

    // Check Error object / message string
    const msg = (errOrResponse.message || String(errOrResponse)).toLowerCase();

    // Must not match authentication or permission errors unless explicit trash signal is present
    if (
        msg.includes('401') ||
        msg.includes('unauthorized') ||
        msg.includes('session expired') ||
        msg.includes('access_denied') ||
        msg.includes('permission denied') ||
        msg.includes('insufficientpermissions')
    ) {
        if (!msg.includes('trash') && !msg.includes('trashed') && !msg.includes('fileintrash')) {
            return false;
        }
    }

    // Match explicit file-not-found / deleted signals
    if (
        msg.includes('404') ||
        msg.includes('410') ||
        msg.includes('file not found') ||
        msg.includes('filenotfound') ||
        msg.includes('notfound') ||
        msg.includes('itemnotfound') ||
        msg.includes('resource not found') ||
        msg.includes('resourcenotfound') ||
        msg.includes('does not exist') ||
        msg.includes('trashed') ||
        msg.includes('in trash') ||
        msg.includes('fileintrash') ||
        msg.includes('path/not_found') ||
        msg.includes('file has been deleted') ||
        msg.includes('file was deleted') ||
        msg.includes('file is deleted') ||
        msg.includes('cannot find the file')
    ) {
        return true;
    }

    return false;
}
