import { STORAGE_KEYS } from './Config';
import { eventBus } from './EventBus';
import type { RvtCachedMetadata, RvtSheet, RvtSheetLinework } from './Types';

export const RHINO_MODEL_CACHE = 'rhino-model-cache-v2';
export const PROCESSED_MODEL_CACHE = 'prevue-processed-cache-v13';

// Automatically purge legacy cache versions on load whenever any cache version is updated
if (typeof caches !== 'undefined') {
    caches.keys().then(cacheNames => {
        const activeCaches = new Set([PROCESSED_MODEL_CACHE, RHINO_MODEL_CACHE]);
        cacheNames.forEach(name => {
            const lower = name.toLowerCase();
            const isModelCache = (
                lower.startsWith('prevue-processed-cache') ||
                lower.startsWith('rhino-model-cache') ||
                lower.startsWith('prevue-geometry-cache') ||
                lower.startsWith('prevue-model-cache')
            );
            if (isModelCache && !activeCaches.has(name)) {
                console.info(`[NetworkUtils] Purging obsolete cache bucket: ${name}`);
                caches.delete(name).catch((err) => {
                    console.warn(`[ModelCacheStorage] Failed to delete obsolete cache ${name}:`, err);
                });
            }
        });
    }).catch((err) => {
        console.warn('[ModelCacheStorage] Failed to enumerate caches during legacy cleanup:', err);
    });
}

// Invalidate localStorage cache metadata if the active cache version changed
const ACTIVE_CACHE_VERSION_KEY = 'prevue_active_cache_version';
const CURRENT_COMBINED_VERSION = `${RHINO_MODEL_CACHE}__${PROCESSED_MODEL_CACHE}`;
try {
    if (typeof localStorage !== 'undefined') {
        const storedVersion = localStorage.getItem(ACTIVE_CACHE_VERSION_KEY);
        if (storedVersion && storedVersion !== CURRENT_COMBINED_VERSION) {
            console.info(`[NetworkUtils] Cache version changed (${storedVersion} -> ${CURRENT_COMBINED_VERSION}). Purging outdated caches...`);
            clearAllModelCaches().catch((err) => {
                console.warn('[ModelCacheStorage] Failed to purge outdated caches on version change:', err);
            });
        }
        localStorage.setItem(ACTIVE_CACHE_VERSION_KEY, CURRENT_COMBINED_VERSION);
    }
} catch (err) {
    console.warn('[ModelCacheStorage] Failed to update cache version key:', err);
}

/**
 * Completely purges all cached model representations (raw buffers, processed GLB geometry,
 * timestamps, ETags, and metadata) across CacheStorage, localStorage, and sessionStorage
 * for any given identifiers (project ID, file URL, resolved proxy URL, file ID, or name).
 */
export async function purgeModelCache(identifiers: string | string[]): Promise<void> {
    const list = (Array.isArray(identifiers) ? identifiers : [identifiers])
        .filter(Boolean)
        .map(id => String(id).trim())
        .filter(id => id.length > 0);

    if (list.length === 0) return;

    // 1. Purge CacheStorage (PROCESSED_MODEL_CACHE, RHINO_MODEL_CACHE, and all geometry caches)
    if (typeof caches !== 'undefined') {
        try {
            const cacheNames = await caches.keys();
            for (const name of cacheNames) {
                if (
                    name === PROCESSED_MODEL_CACHE ||
                    name === RHINO_MODEL_CACHE ||
                    name.includes('model') ||
                    name.includes('processed') ||
                    name.includes('geometry') ||
                    name.includes('rhino')
                ) {
                    try {
                        const c = await caches.open(name);
                        const keys = await c.keys();
                        for (const req of keys) {
                            const reqUrl = req.url;
                            let decodedUrl = reqUrl;
                            try { decodedUrl = decodeURIComponent(reqUrl); } catch { }
                            const shouldDelete = list.some(id => {
                                const enc = encodeURIComponent(id);
                                return reqUrl.includes(id) || reqUrl.includes(enc) || decodedUrl.includes(id);
                            });
                            if (shouldDelete) {
                                await c.delete(req);
                            }
                        }
                    } catch (err) {
                        console.warn(`[ModelCacheStorage] Failed to purge cache bucket ${name}:`, err);
                    }
                }
            }
        } catch (err) {
            console.warn('[ModelCacheStorage] Failed to enumerate CacheStorage during purge:', err);
        }
    }

    // 2. Purge matching localStorage metadata keys
    try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key) {
                const matchesIdentifier = list.some(id => key.includes(id));
                if (
                    matchesIdentifier &&
                    (
                        key.startsWith('cache_time_') ||
                        key.startsWith('cache_lastmod_') ||
                        key.startsWith('rhino_meta_') ||
                        key.startsWith('model_cache_') ||
                        key.startsWith('prevue_cached_') ||
                        key.startsWith('prevue_linked_models_') ||
                        key.startsWith(STORAGE_KEYS.LINKED_MODELS_PREFIX)
                    )
                ) {
                    keysToRemove.push(key);
                }
            }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch { }

    // 3. Purge matching sessionStorage keys if any
    try {
        const sessionKeysToRemove: string[] = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key && list.some(id => key.includes(id))) {
                sessionKeysToRemove.push(key);
            }
        }
        sessionKeysToRemove.forEach(k => sessionStorage.removeItem(k));
    } catch { }

    console.info('[NetworkUtils] Successfully purged all caches for identifiers:', list);
}

/**
 * Invalidates cached pre-processed models matching a URL or file identifier.
 */
export async function clearCachedProcessedModel(identifier: string): Promise<void> {
    return purgeModelCache(identifier);
}

export interface CachedModelData {
    buffer: ArrayBuffer;
    layerNames?: string[];
    bounds?: any;
    storeys?: any;
}

/**
 * Retrieves a cached pre-processed model buffer with automatic gzip decompression.
 */
export async function getCachedProcessedModel(cacheKey: string): Promise<ArrayBuffer | null> {
    const res = await getCachedProcessedModelWithMeta(cacheKey);
    return res ? res.buffer : null;
}

/**
 * Retrieves a cached pre-processed model buffer along with attached metadata headers.
 */
export async function getCachedProcessedModelWithMeta(cacheKey: string): Promise<CachedModelData | null> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:')) return null;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/processed/${encodeURIComponent(cacheKey)}`;
        const match = await cache.match(reqUrl);
        if (match) {
            let layerNames: string[] | undefined;
            let bounds: any;
            let storeys: any;
            try {
                const rawLayers = match.headers.get('X-Prevue-Layers');
                if (rawLayers) layerNames = JSON.parse(decodeURIComponent(rawLayers));
                const rawBounds = match.headers.get('X-Prevue-Bounds');
                if (rawBounds) bounds = JSON.parse(decodeURIComponent(rawBounds));
                const rawStoreys = match.headers.get('X-Prevue-Storeys');
                if (rawStoreys) storeys = JSON.parse(decodeURIComponent(rawStoreys));
            } catch (err) {
                console.warn(`[ModelCacheStorage] Failed to parse cached metadata headers for ${cacheKey}:`, err);
            }

            const isGzip = match.headers.get('Content-Encoding') === 'gzip' && typeof DecompressionStream !== 'undefined';
            let buf: ArrayBuffer;
            if (isGzip && match.body) {
                const decompressed = match.body.pipeThrough(new DecompressionStream('gzip'));
                const res = new Response(decompressed);
                buf = await res.arrayBuffer();
            } else {
                buf = await match.arrayBuffer();
            }
            return { buffer: buf, layerNames, bounds, storeys };
        }
    } catch (err) {
        console.warn(`[ModelCacheStorage] Failed to read processed model cache for ${cacheKey}:`, err);
    }
    return null;
}

/**
 * Stores a pre-processed model buffer directly as raw binary with optional metadata headers.
 */
export async function setCachedProcessedModel(
    cacheKey: string,
    buffer: ArrayBuffer,
    metadata?: { layerNames?: string[]; bounds?: any; storeys?: any }
): Promise<void> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:')) return;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/processed/${encodeURIComponent(cacheKey)}`;
        const headers = new Headers({ 'Content-Type': 'model/gltf-binary' });
        if (metadata?.layerNames && metadata.layerNames.length > 0) {
            headers.set('X-Prevue-Layers', encodeURIComponent(JSON.stringify(metadata.layerNames)));
        }
        if (metadata?.bounds) {
            headers.set('X-Prevue-Bounds', encodeURIComponent(JSON.stringify(metadata.bounds)));
        }
        if (metadata?.storeys) {
            headers.set('X-Prevue-Storeys', encodeURIComponent(JSON.stringify(metadata.storeys)));
        }
        const res = new Response(buffer, { headers });
        await cache.put(reqUrl, res);
    } catch (err) {
        console.warn(`[ModelCacheStorage] Failed to store processed model cache for ${cacheKey}:`, err);
    }
}

/**
 * Caches extracted Revit sheet metadata (title blocks, viewports) alongside a processed model.
 */
export async function setCachedRvtSheets(cacheKey: string, sheets: RvtSheet[]): Promise<void> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:') || !Array.isArray(sheets) || sheets.length === 0) return;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-sheets/${encodeURIComponent(cacheKey)}`;
        await cache.put(reqUrl, new Response(JSON.stringify(sheets), { headers: { 'Content-Type': 'application/json' } }));
    } catch (err) {
        console.warn(`[ModelCacheStorage] Failed to cache Revit sheets for ${cacheKey}:`, err);
    }
}

/**
 * Retrieves cached Revit sheet metadata for a processed model.
 */
export async function getCachedRvtSheets(cacheKey: string): Promise<RvtSheet[] | null> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:')) return null;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-sheets/${encodeURIComponent(cacheKey)}`;
        const match = await cache.match(reqUrl);
        if (!match) return null;
        const parsed = await match.json();
        return Array.isArray(parsed) ? (parsed as RvtSheet[]) : null;
    } catch {
        return null;
    }
}

/**
 * Caches extracted Revit metadata (phases, views, rooms, spaces, areas, annotations, symbols).
 */
export async function setCachedRvtMetadata(cacheKey: string, metadata: RvtCachedMetadata): Promise<void> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:') || !metadata) return;
    try {
        const hasAny = Boolean(
            metadata.phases?.length ||
            metadata.views?.length ||
            metadata.rooms?.length ||
            metadata.spaces?.length ||
            metadata.areas?.length ||
            metadata.annotations?.length ||
            metadata.symbols?.length
        );
        if (!hasAny) return;
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-meta/${encodeURIComponent(cacheKey)}`;
        await cache.put(reqUrl, new Response(JSON.stringify(metadata), { headers: { 'Content-Type': 'application/json' } }));
    } catch (err) {
        console.warn(`[ModelCacheStorage] Failed to cache Revit metadata for ${cacheKey}:`, err);
    }
}

/**
 * Retrieves cached Revit metadata for a processed model.
 */
export async function getCachedRvtMetadata(cacheKey: string): Promise<RvtCachedMetadata | null> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:')) return null;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-meta/${encodeURIComponent(cacheKey)}`;
        const match = await cache.match(reqUrl);
        if (!match) return null;
        const parsed = await match.json();
        return parsed && typeof parsed === 'object' ? (parsed as RvtCachedMetadata) : null;
    } catch {
        return null;
    }
}

/**
 * Caches per-sheet 2D vector linework so switching sheets or reloading cached models is instant.
 */
export async function setCachedRvtSheetLinework(cacheKey: string, sheetId: number, linework: RvtSheetLinework): Promise<void> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:') || !linework) return;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-sheet-lw/${encodeURIComponent(cacheKey)}/${encodeURIComponent(String(sheetId))}`;
        await cache.put(reqUrl, new Response(JSON.stringify(linework), { headers: { 'Content-Type': 'application/json' } }));
    } catch (err) {
        console.warn(`[ModelCacheStorage] Failed to cache Revit sheet linework for ${cacheKey}/${sheetId}:`, err);
    }
}

/**
 * Retrieves cached 2D vector linework for a specific Revit sheet.
 */
export async function getCachedRvtSheetLinework(cacheKey: string, sheetId: number): Promise<RvtSheetLinework | null> {
    if (typeof caches === 'undefined' || !cacheKey || cacheKey.startsWith('blob:')) return null;
    try {
        const cache = await caches.open(PROCESSED_MODEL_CACHE);
        const reqUrl = `https://cache.prevue.local/rvt-sheet-lw/${encodeURIComponent(cacheKey)}/${encodeURIComponent(String(sheetId))}`;
        const match = await cache.match(reqUrl);
        if (!match) return null;
        return (await match.json()) as RvtSheetLinework;
    } catch {
        return null;
    }
}

/**
 * Completely purges all cached model representations and geometry across ALL versions,
 * formats (.3dm, .skp, .ifc, .rvt, .dwg, .dxf, .pdf), CacheStorage, IndexedDB, and localStorage.
 * Preserves user authentication tokens and active session credentials.
 */
export async function clearAllModelCaches(): Promise<void> {
    // 1. Clear all CacheStorage buckets across all legacy and current versions
    if (typeof caches !== 'undefined') {
        try {
            const cacheNames = await caches.keys();
            const targets = cacheNames.filter(name => {
                const lower = name.toLowerCase();
                return (
                    lower.includes('model') ||
                    lower.includes('processed') ||
                    lower.includes('geometry') ||
                    lower.includes('rhino') ||
                    lower.includes('prevue') ||
                    lower.includes('ifc') ||
                    lower.includes('rvt') ||
                    lower.includes('skp') ||
                    lower.includes('dwg') ||
                    lower.includes('dxf')
                );
            });
            await Promise.all(targets.map(name => caches.delete(name)));
        } catch (err) {
            console.warn('[ModelCacheStorage] Failed to clear CacheStorage buckets:', err);
        }
    }

    // 2. Clear all model and cache metadata keys in localStorage while preserving auth
    try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key) continue;
            const lower = key.toLowerCase();
            // Preserve authentication credentials and theme
            if (
                key === STORAGE_KEYS.AUTH_SESSION ||
                lower.includes('supabase.auth') ||
                key === STORAGE_KEYS.GOOGLE_DRIVE_TOKEN ||
                key === STORAGE_KEYS.GOOGLE_DRIVE_TOKEN_EXPIRY ||
                key === STORAGE_KEYS.ZOHO_TOKEN ||
                key.startsWith('prevue_egnyte_') ||
                key === 'prevue-theme'
            ) {
                continue;
            }

            // Remove all model caches, project list cache, timestamps, ETags, and format-specific metadata
            if (
                lower.startsWith('cache_') ||
                lower.startsWith('rhino_') ||
                lower.startsWith('model_') ||
                lower.startsWith('prevue_cached_') ||
                lower.startsWith('prevue_projects_cache') ||
                lower.includes('.3dm') ||
                lower.includes('.skp') ||
                lower.includes('.ifc') ||
                lower.includes('.rvt') ||
                lower.includes('.dwg') ||
                lower.includes('.dxf') ||
                lower.includes('.pdf') ||
                lower.includes('.glb')
            ) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch { }

    // 3. Purge all sessionStorage model fragments
    try {
        sessionStorage.clear();
    } catch { }

    // 4. Delete all model/geometry IndexedDB databases across all schema versions
    if (typeof indexedDB !== 'undefined' && indexedDB.databases) {
        try {
            const dbs = await indexedDB.databases();
            for (const db of dbs) {
                if (db.name) {
                    const lower = db.name.toLowerCase();
                    if (
                        lower.includes('model') ||
                        lower.includes('cache') ||
                        lower.includes('prevue') ||
                        lower.includes('processed') ||
                        lower.includes('geometry') ||
                        lower.includes('rhino') ||
                        lower.includes('ifc') ||
                        lower.includes('rvt') ||
                        lower.includes('skp')
                    ) {
                        indexedDB.deleteDatabase(db.name);
                    }
                }
            }
        } catch (err) {
            console.warn('[ModelCacheStorage] Failed to delete IndexedDB model caches:', err);
        }
    }

    // 5. Notify ProjectService to invalidate in-memory caches and reload projects
    try {
        eventBus.emit('PROJECTS_CACHE_CLEARED');
        eventBus.emit('PROJECT_MODIFIED');
    } catch { }
}
