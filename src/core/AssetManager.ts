import * as THREE from 'three';
import { RhinoModelLoader } from './loaders/RhinoModelLoader';
import { SkpModelLoader } from './loaders/SkpModelLoader';
import { IfcModelLoader } from './loaders/IfcModelLoader';
import { RvtModelLoader } from './loaders/RvtModelLoader';
import { DxfModelLoader } from './loaders/DxfModelLoader';
import { DwgModelLoader } from './loaders/DwgModelLoader';
import { PdfModelLoader } from './loaders/PdfModelLoader';
import { IngetrazoModelLoader } from './loaders/IngetrazoModelLoader';
import { BlendModelLoader } from './loaders/BlendModelLoader';
import { resolveProxyUrl, fetchWithCache, getCachedProcessedModelWithMeta, setCachedProcessedModel, getCachedRvtSheets, setCachedRvtSheets, getCachedRvtMetadata, setCachedRvtMetadata, getCachedRvtSheetLinework, setCachedRvtSheetLinework, clearCachedProcessedModel, isExplicitlyUnsupportedFile, formatFileSize } from '../shared/Utilities';
import { setLoadingSubtext, showLoading, hideLoading } from '../shared/DOMUtils';
import { setCachedGoogleToken } from '../shared/cloud-auth/GoogleAuthStorage';
import { HEAVY_MESH_FACE_THRESHOLD, MICRO_MESH_PRUNE_RATIO, MICRO_MESH_CULL_RATIO } from '../shared/Constants';
import type {
    DocUserText,
    RvtCachedMetadata,
    RvtMetadataSection,
    RvtSheet,
    RvtSheetLinework
} from '../shared/Types';
import { showLayerFilterModal } from '../features/layers/LayerFilterModal';

/**
 * Handles model loading logic, proxy resolution, caching in IndexedDB,
 * and dispatching to format-specific loaders (.3dm, .skp, .ifc, .rvt).
 */
export class AssetManager {
    private rhinoLoader: RhinoModelLoader;
    private skpLoader: SkpModelLoader;
    private ifcLoader: IfcModelLoader;
    private rvtLoader: RvtModelLoader;
    private dxfLoader: DxfModelLoader;
    private dwgLoader: DwgModelLoader;
    private pdfLoader: PdfModelLoader;
    private ingetrazoLoader: IngetrazoModelLoader;
    private blendLoader: BlendModelLoader;
    private activeRvtCacheKey: string | null = null;
    private activeRvtSourceBuffer: ArrayBuffer | null = null;

    constructor() {
        this.rhinoLoader = new RhinoModelLoader();
        this.skpLoader = new SkpModelLoader();
        this.ifcLoader = new IfcModelLoader();
        this.rvtLoader = new RvtModelLoader();
        this.dxfLoader = new DxfModelLoader();
        this.dwgLoader = new DwgModelLoader();
        this.pdfLoader = new PdfModelLoader();
        this.ingetrazoLoader = new IngetrazoModelLoader();
        this.blendLoader = new BlendModelLoader();
    }

    /**
     * Pre-warms all 3D format loaders, Web Workers, and WebAssembly modules.
     */
    public prewarmAll(): void {
        if (typeof window === 'undefined') return;
        const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 100));
        schedule(() => {
            this.rhinoLoader.prewarm();
            this.ifcLoader.prewarm();
            this.skpLoader.prewarm();
            this.rvtLoader.prewarm();
            this.dxfLoader.prewarm();
            this.dwgLoader.prewarm();
            this.pdfLoader.prewarm();
            this.ingetrazoLoader.prewarm();
            this.blendLoader.prewarm();
        });
    }

    /**
     * Loads a .3dm, .skp, .ifc, or .rvt model from a URL or blob.
     */
    public async loadModel(
        url: string,
        force: boolean,
        onProgress?: (msg: string, pct: number) => void,
        fileName?: string,
        headers?: Record<string, string>,
        format?: string,
        onChunk?: (chunkMeshes: THREE.Mesh[], count: number, total: number, root?: THREE.Object3D) => void,
        cacheVersion?: string
    ): Promise<{ model: THREE.Object3D, units: number, docStrings: DocUserText[], processedBuffer?: ArrayBuffer }> {

        // Early reject explicitly unsupported file formats before performing network fetch
        const targetIdentifier = fileName || url;
        const normalizedFmt = (format || '').toLowerCase().replace('.', '');
        const hasValidFormat = ['3dm', 'skp', 'ifc', 'rvt', 'dxf', 'dwg', 'pdf', 'igz', 'ingetrazo', 'blend'].includes(normalizedFmt);

        if (!hasValidFormat && isExplicitlyUnsupportedFile(targetIdentifier)) {
            throw new Error(`Unsupported file format. Prevue supports Rhino (.3dm), SketchUp (.skp), IFC (.ifc), Revit (.rvt), DXF (.dxf), DWG (.dwg), PDF (.pdf), IngeTrazo (.igz), and Blender (.blend) models only.`);
        }

        // Always resolve through proxy.
        let resolvedUrl = resolveProxyUrl(url);

        // Headers passed explicitly by the caller (e.g. immediate picker action)
        const finalHeaders = { ...(headers || {}) };
        const isGoogleDriveRequest = resolvedUrl.includes('/gdrive?') ||
            resolvedUrl.includes('googleapis.com') ||
            url.includes('drive.google.com');

        // If downloading from Zoho WorkDrive via proxy, ensure token is attached or prompt user
        if (resolvedUrl.includes('/zoho?') && !finalHeaders['Authorization']) {
            try {
                const { getCachedZohoToken, requestZohoToken } = await import('../features/landing/zoho/ZohoWorkDrivePicker');
                let zToken = getCachedZohoToken();
                if (!zToken) {
                    hideLoading(); // Dismiss loading overlay so user can select region and sign in
                    zToken = await requestZohoToken();
                    showLoading('Downloading model...');
                }
                if (zToken) {
                    finalHeaders['Authorization'] = `Zoho-oauthtoken ${zToken}`;
                }
            } catch (authErr: any) {
                console.warn('[AssetManager] Zoho re-authentication prompt was dismissed or failed:', authErr);
            }
        }

        let response = await fetchWithCache(
            resolvedUrl,
            force,
            finalHeaders,
            (loaded, total) => {
                if (!onProgress) return;
                if (total > 0) {
                    const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
                    const mbTotal = (total / (1024 * 1024)).toFixed(1);
                    const pct = Math.min(45, Math.round(20 + (loaded / total) * 25));
                    onProgress(`Downloading model (${mbLoaded} / ${mbTotal} MB)...`, pct);
                    if (total > 100 * 1024 * 1024) {
                        setLoadingSubtext(`Large file (${formatFileSize(total)}): First download may take longer.`, true);
                    }
                } else {
                    const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
                    onProgress(`Downloading model (${mbLoaded} MB)...`, 25);
                }
            }
        );

        // If Zoho returns 400, 401 or 500 (Zoho F7003 Invalid OAuth token or expired ticket), clear token and prompt to reconnect once
        if (!response.ok && (response.status === 400 || response.status === 401 || response.status === 500) && resolvedUrl.includes('/zoho?')) {
            try {
                const { setCachedZohoToken, requestZohoToken } = await import('../features/landing/zoho/ZohoWorkDrivePicker');
                setCachedZohoToken(null);
                const freshToken = await requestZohoToken();
                if (freshToken) {
                    finalHeaders['Authorization'] = `Zoho-oauthtoken ${freshToken}`;
                    const retryUrl = resolvedUrl.includes('&token=')
                        ? resolvedUrl.replace(/&token=[^&]+/, `&token=${encodeURIComponent(freshToken)}`)
                        : `${resolvedUrl}&token=${encodeURIComponent(freshToken)}`;
                    response = await fetchWithCache(retryUrl, true, finalHeaders);
                }
            } catch (retryErr) {
                console.warn('[AssetManager] Retry after Zoho re-auth failed:', retryErr);
            }
        }

        // ── INSERT GOOGLE DRIVE RETRY HERE ──
        if (!response.ok && (response.status === 401 || response.status === 403) && isGoogleDriveRequest) {
            try {
                const { getGoogleAccessToken } = await import('../features/landing/google/GoogleDrivePicker');
                hideLoading();
                setCachedGoogleToken(null);
                let freshToken: string | null = null;
                try {
                    freshToken = await getGoogleAccessToken(true);
                } finally {
                    showLoading('Downloading model...');
                }

                if (freshToken) {
                    finalHeaders['Authorization'] = `Bearer ${freshToken}`;
                    const retryUrl = resolvedUrl.includes('&token=')
                        ? resolvedUrl.replace(/([?&]token=)[^&]+/, `$1${encodeURIComponent(freshToken)}`)
                        : (resolvedUrl.includes('?') ? `${resolvedUrl}&token=${encodeURIComponent(freshToken)}` : `${resolvedUrl}?token=${encodeURIComponent(freshToken)}`);
                    response = await fetchWithCache(retryUrl, true, finalHeaders);
                }
            } catch (retryErr) {
                console.warn('[AssetManager] Retry after Google Drive auth failed:', retryErr);
            }
        }

        if (!response.ok) {
            let detail = response.statusText || `HTTP ${response.status}`;
            if (resolvedUrl.includes('/zoho?')) {
                if (response.status === 401 || response.status === 500) {
                    detail = 'Zoho session expired or unauthorized. Please connect your Zoho WorkDrive account.';
                } else if (response.status === 400) {
                    detail = 'Zoho rejected the download request (HTTP 400). Please ensure your account region matches this file and you have download permissions.';
                }
            }
            throw new Error(`Failed to fetch model (${response.status}): ${detail}`);
        }

        if (onProgress) onProgress('Reading 3D geometry...', 20);
        const buffer = await response.arrayBuffer();

        // Guard against HTML error or preview pages returned instead of binary 3D geometry
        if (buffer.byteLength > 0 && buffer.byteLength < 500000) {
            const checkBytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 512));
            const checkStr = String.fromCharCode(...checkBytes).toLowerCase();
            if (checkStr.includes('<!doctype html') || checkStr.includes('<html')) {
                throw new Error('This link returned a web page instead of a 3D file. Please ensure it is a direct download link.');
            }
            if (checkStr.startsWith('{') && (checkStr.includes('"error"') || checkStr.includes('"message"'))) {
                try {
                    const jsonErr = JSON.parse(new TextDecoder().decode(buffer));
                    const errMsg = jsonErr.error_description || jsonErr.error?.message || jsonErr.error || jsonErr.message || 'Access denied';
                    throw new Error(`Cloud storage returned error: ${errMsg}`);
                } catch (pe: any) {
                    if (pe.message && pe.message.startsWith('Cloud storage')) throw pe;
                }
            }
        }

        const isLocal = url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('file:');
        const fileIdentifier = fileName || url;

        // Combine size, boundary bytes, and available file-version metadata to reduce stale cache hits.
        let contentSig = '';
        if (buffer.byteLength > 0) {
            const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
            const tail = new Uint8Array(buffer, Math.max(0, buffer.byteLength - 8), Math.min(buffer.byteLength, 8));
            for (let i = 0; i < head.length; i++) contentSig += head[i].toString(16).padStart(2, '0');
            for (let i = 0; i < tail.length; i++) contentSig += tail[i].toString(16).padStart(2, '0');
        }
        const cacheKey = `${fileIdentifier}_${buffer.byteLength}_${contentSig}${cacheVersion ? `_${cacheVersion}` : ''}`;
        const legacyKey = `${fileIdentifier}_${buffer.byteLength}`;

        // Helper to test multiple identifiers (file name, source url)
        const matchesFormat = (detector: (id: string, buf: ArrayBuffer) => boolean) => {
            return detector(fileIdentifier, buffer) || (fileName ? detector(fileName, buffer) : false) || detector(url, buffer);
        };

        const normalizedFormat = (format || '').toLowerCase().replace('.', '');
        const isRvtFile = normalizedFormat === 'rvt' || matchesFormat((id, buf) => this.rvtLoader.isRvtFile(id, buf));

        // Enable caching if we have a valid named file or a persistent cloud URL,
        // but skip caching for local .rvt file opens so they always parse fresh
        const canCache = (Boolean(fileName) || !isLocal) && !(isLocal && isRvtFile);
        let cachedMeta = canCache ? await getCachedProcessedModelWithMeta(cacheKey) : null;
        if (canCache && !cachedMeta && !cacheVersion) {
            cachedMeta = await getCachedProcessedModelWithMeta(legacyKey);
        }
        let cachedBuffer = cachedMeta ? cachedMeta.buffer : null;

        if (cachedBuffer) {
            setLoadingSubtext(null);
        } else if (buffer.byteLength > 100 * 1024 * 1024) {
            setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
        }

        // 1. Check if file is IFC (.ifc)
        if (normalizedFormat === 'ifc' || matchesFormat((id, buf) => this.ifcLoader.isIfcFile(id, buf))) {
            let selectedCategories: Set<string> | null = null;
            if (buffer.byteLength > 100 * 1024 * 1024) {
                try {
                    let categories: Array<{ index: number; name: string; count?: number; visible?: boolean }> = [];
                    if (cachedMeta && cachedMeta.layerNames && cachedMeta.layerNames.length > 1) {
                        categories = cachedMeta.layerNames.map((name: string, index: number) => ({
                            index,
                            name,
                            visible: true
                        }));
                    } else {
                        showLoading('Reading building categories...');
                        categories = this.ifcLoader.extractIfcCategories(buffer);
                    }
                    if (categories.length > 1) {
                        hideLoading();
                        const selectedIndices = await showLayerFilterModal({
                            fileName: fileIdentifier.split('/').pop()?.split('\\').pop() || fileIdentifier,
                            fileSizeMB: Math.round(buffer.byteLength / 1024 / 1024),
                            layers: categories
                        });
                        if (selectedIndices) {
                            selectedCategories = new Set(
                                categories.filter(c => selectedIndices.has(c.index)).map(c => c.name)
                            );
                        }
                        showLoading(cachedBuffer ? 'Loading geometry...' : 'Processing building elements...');
                    }
                } catch (filterErr) {
                    console.warn('[AssetManager] IFC category filter note:', filterErr);
                }
            }
            let effectiveIfcCacheKey = cacheKey;
            if (selectedCategories && selectedCategories.size > 0) {
                const catSuffix = `_cat_${Array.from(selectedCategories).sort().join('-')}`;
                effectiveIfcCacheKey = `${cacheKey}${catSuffix}`;
                if (canCache) {
                    const catCached = await getCachedProcessedModelWithMeta(effectiveIfcCacheKey);
                    if (catCached && catCached.buffer) {
                        cachedBuffer = catCached.buffer;
                        cachedMeta = catCached;
                    }
                }
            }
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.ifcLoader.load(cachedBuffer, onProgress, onChunk, selectedCategories);
                    if (cachedMeta) {
                        if (cachedMeta.bounds) {
                            res.model.userData.sceneBounds = cachedMeta.bounds;
                        }
                        if (cachedMeta.storeys) {
                            res.model.userData.storeys = cachedMeta.storeys;
                        }
                    }
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached IFC model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(effectiveIfcCacheKey).catch(() => {});
                    if (buffer.byteLength > 100 * 1024 * 1024) {
                        setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                    }
                    res = await this.ifcLoader.load(buffer, onProgress, onChunk, selectedCategories);
                }
            } else {
                if (buffer.byteLength > 100 * 1024 * 1024) {
                    setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                }
                res = await this.ifcLoader.load(buffer, onProgress, onChunk, selectedCategories);
            }
            if (canCache && !cachedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                if (res.processedBuffer) {
                    setCachedProcessedModel(effectiveIfcCacheKey, res.processedBuffer, metadata).catch(() => { });
                } else if (typeof (res as any).exportGLB === 'function') {
                    this.scheduleBackgroundCache(effectiveIfcCacheKey, (res as any).exportGLB, metadata);
                }
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 2. Check if file is Revit (.rvt)
        if (isRvtFile) {
            let effectiveRvtCacheKey = cacheKey;
            let rvtCacheWrite = Promise.resolve();
            const queueRvtCacheWrite = (processedBuffer: ArrayBuffer, metadata?: { layerNames?: string[]; bounds?: any; storeys?: any }) => {
                rvtCacheWrite = rvtCacheWrite.then(() => setCachedProcessedModel(effectiveRvtCacheKey, processedBuffer, metadata));
            };
            const progressiveMetadata: RvtCachedMetadata = {};
            let progressiveSheets: RvtSheet[] = [];
            let rvtLoadComplete = false;
            const collectRvtMetadata = (section: RvtMetadataSection, value: unknown) => {
                if (!Array.isArray(value)) return;
                switch (section) {
                    case 'phases':
                        progressiveMetadata.phases = value;
                        break;
                    case 'views':
                        progressiveMetadata.views = value;
                        break;
                    case 'rooms':
                        progressiveMetadata.rooms = value;
                        break;
                    case 'spaces':
                        progressiveMetadata.spaces = value;
                        break;
                    case 'areas':
                        progressiveMetadata.areas = value;
                        break;
                    case 'annotations':
                        progressiveMetadata.annotations = value;
                        break;
                    case 'symbols':
                        progressiveMetadata.symbols = value;
                        break;
                    case 'demolishedIds':
                    case 'designOptions':
                        break;
                    case 'sheets':
                        progressiveSheets = value;
                        if (rvtLoadComplete && canCache) {
                            setCachedRvtSheets(effectiveRvtCacheKey, progressiveSheets).catch(() => { });
                        }
                        break;
                    case 'levels':
                    case 'categories':
                        break;
                }
            };
            this.activeRvtCacheKey = canCache ? effectiveRvtCacheKey : null;
            this.activeRvtSourceBuffer = buffer;
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.rvtLoader.load(cachedBuffer, onProgress);
                    if (cachedMeta) {
                        if (cachedMeta.bounds) {
                            res.model.userData.sceneBounds = cachedMeta.bounds;
                        }
                        if (cachedMeta.storeys) {
                            res.model.userData.storeys = cachedMeta.storeys;
                        }
                        if (cachedMeta.layerNames && cachedMeta.layerNames.length > 0 && (!res.model.userData.layers || res.model.userData.layers.length === 0)) {
                            res.model.userData.layers = cachedMeta.layerNames.map((name, idx) => ({
                                id: idx,
                                index: idx,
                                name,
                                color: '#d8d6d0',
                                visible: true
                            }));
                        }
                        const cachedSheets = await getCachedRvtSheets(effectiveRvtCacheKey);
                        if (cachedSheets && cachedSheets.length > 0) {
                            res.model.userData.sheets = cachedSheets;
                        }
                        const cachedRvtMeta = await getCachedRvtMetadata(effectiveRvtCacheKey);
                        if (cachedRvtMeta) {
                            this.rvtLoader.applyRvtMetadata(res.model, cachedRvtMeta, false);
                        }
                    }
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached Revit model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(effectiveRvtCacheKey).catch(() => {});
                    if (buffer.byteLength > 100 * 1024 * 1024) {
                        setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                    }
                    res = await this.rvtLoader.load(
                        buffer,
                        onProgress,
                        onChunk,
                        canCache ? (glb) => queueRvtCacheWrite(glb) : undefined,
                        collectRvtMetadata,
                        true
                    );
                }
            } else {
                setLoadingSubtext('Revit (.rvt) files take a while to load. Please wait while we process the model...', true);
                res = await this.rvtLoader.load(
                    buffer,
                    onProgress,
                    onChunk,
                    canCache ? (glb) => queueRvtCacheWrite(glb) : undefined,
                    collectRvtMetadata,
                    true
                );
            }
            rvtLoadComplete = true;
            if (canCache && !cachedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                const sheets = res.model.userData?.sheets || progressiveSheets;
                if (Array.isArray(sheets) && sheets.length > 0) {
                    setCachedRvtSheets(effectiveRvtCacheKey, sheets).catch(() => { });
                }
                setCachedRvtMetadata(effectiveRvtCacheKey, {
                    phases: res.model.userData?.phases ?? progressiveMetadata.phases,
                    views: res.model.userData?.views ?? progressiveMetadata.views,
                    rooms: res.model.userData?.rooms ?? progressiveMetadata.rooms,
                    spaces: res.model.userData?.spaces ?? progressiveMetadata.spaces,
                    areas: res.model.userData?.areas ?? progressiveMetadata.areas,
                    annotations: res.model.userData?.annotations ?? progressiveMetadata.annotations,
                    symbols: res.model.userData?.symbols ?? progressiveMetadata.symbols
                }).catch(() => { });
                if (res.processedBuffer) {
                    queueRvtCacheWrite(res.processedBuffer, metadata);
                } else if (typeof (res as any).exportGLB === 'function') {
                    this.scheduleBackgroundCache(effectiveRvtCacheKey, (res as any).exportGLB, metadata);
                }
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 3. Check if file is SketchUp (.skp)
        if (normalizedFormat === 'skp' || matchesFormat((id, buf) => this.skpLoader.isSkpFile(id, buf))) {
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.skpLoader.load(cachedBuffer, onProgress);
                    if (cachedMeta) {
                        if (cachedMeta.bounds) {
                            res.model.userData.sceneBounds = cachedMeta.bounds;
                        }
                        if (cachedMeta.layerNames && cachedMeta.layerNames.length > 0 && (!res.model.userData.layers || res.model.userData.layers.length === 0)) {
                            res.model.userData.layers = cachedMeta.layerNames.map((name, idx) => ({
                                id: `skp-layer-${idx}`,
                                index: idx,
                                name,
                                color: { r: 200, g: 200, b: 200 },
                                visible: true
                            }));
                        }
                    }
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached SKP model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(cacheKey).catch(() => {});
                    if (buffer.byteLength > 100 * 1024 * 1024) {
                        setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                    }
                    res = await this.skpLoader.load(buffer, onProgress);
                }
            } else {
                if (buffer.byteLength > 100 * 1024 * 1024) {
                    setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                }
                res = await this.skpLoader.load(buffer, onProgress);
            }
            if (canCache && !cachedBuffer && res.processedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                setCachedProcessedModel(cacheKey, res.processedBuffer, metadata).catch(() => { });
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 4. Check if file is Rhino (.3dm)
        if (normalizedFormat === '3dm' || matchesFormat((id, buf) => this.rhinoLoader.isRhinoFile(id, buf))) {
            let selectedLayers: Set<number> | null = null;
            if (buffer.byteLength > 100 * 1024 * 1024) {
                try {
                    let layers: any[] = [];
                    if (cachedMeta && cachedMeta.layerNames && cachedMeta.layerNames.length > 1) {
                        layers = cachedMeta.layerNames.map((name: string, index: number) => ({
                            index,
                            name,
                            color: { r: 200, g: 200, b: 200 },
                            visible: true
                        }));
                    } else {
                        showLoading('Reading model layers...');
                        layers = await this.rhinoLoader.extractLayers(buffer);
                    }
                    if (layers.length > 1) {
                        hideLoading();
                        selectedLayers = await showLayerFilterModal({
                            fileName: fileIdentifier.split('/').pop()?.split('\\').pop() || fileIdentifier,
                            fileSizeMB: Math.round(buffer.byteLength / 1024 / 1024),
                            layers
                        });
                        showLoading(cachedBuffer ? 'Loading geometry...' : 'Opening model...');
                    }
                } catch (filterErr) {
                    console.warn('[AssetManager] Layer filter modal note:', filterErr);
                }
            }
            let effectiveRhinoCacheKey = cacheKey;
            if (selectedLayers && selectedLayers.size > 0) {
                const layerKeySuffix = `_layers_${Array.from(selectedLayers).sort((a, b) => a - b).join('-')}`;
                effectiveRhinoCacheKey = `${cacheKey}${layerKeySuffix}`;
                if (canCache) {
                    const layerCached = await getCachedProcessedModelWithMeta(effectiveRhinoCacheKey);
                    if (layerCached && layerCached.buffer) {
                        cachedBuffer = layerCached.buffer;
                        cachedMeta = layerCached;
                    }
                }
            }
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.rhinoLoader.load(cachedBuffer, onProgress, onChunk, selectedLayers);
                    if (cachedMeta) {
                        if (cachedMeta.bounds) {
                            res.model.userData.sceneBounds = cachedMeta.bounds;
                        }
                        if (cachedMeta.layerNames && cachedMeta.layerNames.length > 0) {
                            const isGeneric = !res.model.userData.layers || res.model.userData.layers.length === 0 ||
                                res.model.userData.layers.every((l: any) => /^layer\s*\d+$/i.test(l.name));
                            if (isGeneric) {
                                res.model.userData.layers = cachedMeta.layerNames.map((name, idx) => ({
                                    id: `rhino-layer-${idx}`,
                                    index: idx,
                                    name,
                                    color: { r: 200, g: 200, b: 200 },
                                    visible: true
                                }));
                            }
                        }
                    }
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached Rhino model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(effectiveRhinoCacheKey).catch(() => {});
                    if (buffer.byteLength > 100 * 1024 * 1024) {
                        setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                    }
                    res = await this.rhinoLoader.load(buffer, onProgress, onChunk, selectedLayers);
                }
            } else {
                if (buffer.byteLength > 100 * 1024 * 1024) {
                    setLoadingSubtext(`Large file (${formatFileSize(buffer.byteLength)}): Initial load may take longer to process.`, true);
                }
                res = await this.rhinoLoader.load(buffer, onProgress, onChunk, selectedLayers);
            }
            if (canCache && !cachedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                if ((res as any).processedBuffer) {
                    setCachedProcessedModel(effectiveRhinoCacheKey, (res as any).processedBuffer, metadata).catch(() => { });
                } else if (typeof (res as any).exportGLB === 'function') {
                    this.scheduleBackgroundCache(effectiveRhinoCacheKey, (res as any).exportGLB, metadata);
                }
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 5. Check if file is DXF (.dxf)
        if (normalizedFormat === 'dxf' || matchesFormat((id, buf) => this.dxfLoader.isDxfFile(id, buf))) {
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.dxfLoader.load(cachedBuffer, onProgress);
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached DXF model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(cacheKey).catch(() => {});
                    res = await this.dxfLoader.load(buffer, onProgress);
                }
            } else {
                res = await this.dxfLoader.load(buffer, onProgress);
            }
            if (canCache && !cachedBuffer && res.processedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                setCachedProcessedModel(cacheKey, res.processedBuffer, metadata).catch(() => {});
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 6. Check if file is DWG (.dwg)
        const isDwg = normalizedFormat.includes('dwg') || matchesFormat((id, buf) => this.dwgLoader.isDwgFile(id, buf));
        console.info('[AssetManager] Checking format for DWG:', {
            normalizedFormat,
            isDwg,
            fileIdentifier,
            fileName
        });
        if (isDwg) {
            setLoadingSubtext(null);
            console.info('[AssetManager] Dispatched to DwgModelLoader.load()');
            const res = await this.dwgLoader.load(buffer, onProgress);
            console.info('[AssetManager] DwgModelLoader returned model:', {
                units: res.units,
                childrenCount: res.model.children.length,
                sceneBounds: res.model.userData?.sceneBounds
            });
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 7. Check if file is PDF (.pdf)
        if (normalizedFormat === 'pdf' || matchesFormat((id, buf) => this.pdfLoader.isPdfFile(id, buf))) {
            let selectedPages: number[] | undefined;
            let effectivePdfCacheKey = cacheKey;
            const pageCount = await this.pdfLoader.getPageCount(buffer);
            if (pageCount > 1) {
                const { showPdfPageSelectorModal } = await import('../features/pdf/PdfPageSelectorModal');
                hideLoading();
                const picked = await showPdfPageSelectorModal({
                    fileName: fileIdentifier.split('/').pop()?.split('\\').pop() || fileIdentifier,
                    buffer,
                    pageCount
                });
                if (!picked || picked.length === 0) {
                    throw new Error('PDF loading cancelled.');
                }
                selectedPages = picked;
                effectivePdfCacheKey = `${cacheKey}_pages_${selectedPages.join('-')}`;
                if (canCache) {
                    const pageCached = await getCachedProcessedModelWithMeta(effectivePdfCacheKey);
                    cachedBuffer = pageCached?.buffer || null;
                }
                showLoading('Rendering PDF sheets...');
            }
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.pdfLoader.load(cachedBuffer, onProgress);
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached PDF model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(effectivePdfCacheKey).catch(() => {});
                    res = await this.pdfLoader.load(buffer, onProgress, selectedPages);
                }
            } else {
                res = await this.pdfLoader.load(buffer, onProgress, selectedPages);
            }
            if (canCache && !cachedBuffer && res.processedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                setCachedProcessedModel(effectivePdfCacheKey, res.processedBuffer, metadata).catch(() => {});
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 8. Check if file is IngeTrazo (.igz, .ingetrazo)
        if (normalizedFormat === 'igz' || normalizedFormat === 'ingetrazo' || matchesFormat((id, buf) => this.ingetrazoLoader.isIgzFile(id, buf))) {
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.ingetrazoLoader.load(cachedBuffer, onProgress);
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached IngeTrazo model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(cacheKey).catch(() => {});
                    res = await this.ingetrazoLoader.load(buffer, onProgress);
                }
            } else {
                res = await this.ingetrazoLoader.load(buffer, onProgress);
            }
            if (canCache && !cachedBuffer && res.processedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                setCachedProcessedModel(cacheKey, res.processedBuffer, metadata).catch(() => {});
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // 9. Check if file is Blender (.blend)
        if (normalizedFormat === 'blend' || matchesFormat((id, buf) => this.blendLoader.isBlendFile(id, buf))) {
            let res;
            if (cachedBuffer) {
                setLoadingSubtext(null);
                try {
                    res = await this.blendLoader.load(cachedBuffer, onProgress);
                } catch (cacheErr) {
                    console.warn('[AssetManager] Cached Blender model failed to load. Retrying from source buffer:', cacheErr);
                    clearCachedProcessedModel(cacheKey).catch(() => {});
                    res = await this.blendLoader.load(buffer, onProgress);
                }
            } else {
                res = await this.blendLoader.load(buffer, onProgress);
            }
            if (canCache && !cachedBuffer && res.processedBuffer) {
                const metadata = {
                    layerNames: res.model.userData?.layers?.map((l: any) => l.name) || [],
                    bounds: res.model.userData?.sceneBounds || null,
                    storeys: res.model.userData?.storeys || null
                };
                setCachedProcessedModel(cacheKey, res.processedBuffer, metadata).catch(() => {});
            }
            setLoadingSubtext(null);
            this.pruneDegenerateMeshes(res.model);
            return res;
        }

        // Log diagnostics before throwing to help diagnose cloud payload discrepancies
        const sampleHeader = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 120)));
        console.error('[AssetManager] Unsupported file payload:', {
            url,
            fileName,
            resolvedUrl,
            byteLength: buffer.byteLength,
            sampleHeader
        });

        // If neither filename nor binary header matches supported formats, reject cleanly
        throw new Error(`Unsupported file format. Prevue supports Rhino (.3dm), SketchUp (.skp), IFC (.ifc), Revit (.rvt), DXF (.dxf), DWG (.dwg), PDF (.pdf), IngeTrazo (.igz), and Blender (.blend) models only.`);
    }

    /**
     * Single-pass mesh processor:
     * - Removes degenerate (zero-vertex / empty bounding box) meshes permanently
     * - Fast-path: Uses precomputed bounding sphere radius ($O(1)$) to avoid scanning vertices
     * - For dense models (> 5,000 meshes), removes micro-prune meshes permanently (< MICRO_MESH_PRUNE_RATIO of model diagonal)
     * - Collects micro-cull meshes (PRUNE_RATIO <= halfDiag < CULL_RATIO) for orbit-time hiding
     * - Collects heavy meshes (>= HEAVY_MESH_FACE_THRESHOLD faces) for orbit-time hiding + proxy boxes
     * - Stores cull + heavy lists on root.userData for ViewModeManager reuse (eliminates re-traversal)
     */
    private pruneDegenerateMeshes(root: THREE.Object3D): void {
        type MeshRecord = { mesh: THREE.Mesh; halfDiag: number; faceCount: number };
        const validRecords: MeshRecord[] = [];
        const degenerate: THREE.Mesh[] = [];

        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

        root.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return;
            const geom = child.geometry;
            const pos = geom?.attributes?.position;

            // Degenerate: missing geometry or fewer than 3 vertices
            if (!geom || !pos || pos.count < 3) {
                degenerate.push(child);
                return;
            }

            // Fast-path: Reuse existing bounding sphere or bounding box to avoid looping over vertices
            let halfDiag = 0;
            const s = geom.boundingSphere;
            const b = geom.boundingBox;

            if (s && s.radius > 0) {
                halfDiag = s.radius;
                const cx = s.center.x, cy = s.center.y, cz = s.center.z, r = s.radius;
                if (cx - r < minX) minX = cx - r;
                if (cy - r < minY) minY = cy - r;
                if (cz - r < minZ) minZ = cz - r;
                if (cx + r > maxX) maxX = cx + r;
                if (cy + r > maxY) maxY = cy + r;
                if (cz + r > maxZ) maxZ = cz + r;
            } else if (b && !b.isEmpty()) {
                halfDiag = b.min.distanceTo(b.max) * 0.5;
                if (b.min.x < minX) minX = b.min.x;
                if (b.min.y < minY) minY = b.min.y;
                if (b.min.z < minZ) minZ = b.min.z;
                if (b.max.x > maxX) maxX = b.max.x;
                if (b.max.y > maxY) maxY = b.max.y;
                if (b.max.z > maxZ) maxZ = b.max.z;
            } else {
                geom.computeBoundingSphere();
                const freshSphere = geom.boundingSphere;
                if (freshSphere && freshSphere.radius > 0) {
                    halfDiag = freshSphere.radius;
                    const cx = freshSphere.center.x, cy = freshSphere.center.y, cz = freshSphere.center.z, r = freshSphere.radius;
                    if (cx - r < minX) minX = cx - r;
                    if (cy - r < minY) minY = cy - r;
                    if (cz - r < minZ) minZ = cz - r;
                    if (cx + r > maxX) maxX = cx + r;
                    if (cy + r > maxY) maxY = cy + r;
                    if (cz + r > maxZ) maxZ = cz + r;
                } else {
                    degenerate.push(child);
                    return;
                }
            }

            const faceCount = geom.index
                ? geom.index.count / 3
                : pos.count / 3;

            validRecords.push({ mesh: child, halfDiag, faceCount });
        });

        // Remove degenerate meshes
        for (const mesh of degenerate) {
            if (mesh.parent) mesh.parent.remove(mesh);
            mesh.geometry?.dispose();
        }

        const totalMeshes = validRecords.length;
        const modelDiag = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) : 0;

        // Only prune micro-meshes when total mesh count is dense (> 5,000) to protect small parts in detailed models
        const shouldPruneMicro = totalMeshes > 5000 && modelDiag > 0;
        const pruneThreshold = shouldPruneMicro ? modelDiag * MICRO_MESH_PRUNE_RATIO : 0;
        const cullThreshold = modelDiag > 0 ? modelDiag * MICRO_MESH_CULL_RATIO : 0;

        const microPrune: THREE.Mesh[] = [];
        const microCull: THREE.Mesh[] = [];
        const heavyMeshes: THREE.Mesh[] = [];

        for (const { mesh, halfDiag, faceCount } of validRecords) {
            if (pruneThreshold > 0 && halfDiag > 0 && halfDiag < pruneThreshold) {
                microPrune.push(mesh);
            } else if (cullThreshold > 0 && halfDiag > 0 && halfDiag < cullThreshold) {
                microCull.push(mesh);
            } else if (faceCount >= HEAVY_MESH_FACE_THRESHOLD) {
                heavyMeshes.push(mesh);
            }
        }

        for (const mesh of microPrune) {
            if (mesh.parent) mesh.parent.remove(mesh);
            mesh.geometry?.dispose();
        }

        if (degenerate.length > 0) {
            console.log(`[AssetManager] Pruned ${degenerate.length} degenerate meshes.`);
        }
        if (microPrune.length > 0) {
            console.log(`[AssetManager] Pruned ${microPrune.length} micro-meshes permanently (< ${(MICRO_MESH_PRUNE_RATIO * 100).toFixed(2)}% of diagonal = ${pruneThreshold.toFixed(2)} units).`);
        }
        if (microCull.length > 0) {
            console.log(`[AssetManager] Tagged ${microCull.length} micro-meshes for orbit culling.`);
        }

        // Cache results on root for ViewModeManager reuse
        root.userData._prevueHeavyMeshes = heavyMeshes;
        root.userData._prevueCullMeshes = microCull;
        root.userData._prevueTotalMeshCount = validRecords.length - microPrune.length;
    }

    /**
     * Schedules asynchronous GLB export and IndexedDB caching in the background
     * without blocking user interaction or initial scene rendering.
     */
    private scheduleBackgroundCache(
        cacheKey: string,
        exportGLB: () => Promise<ArrayBuffer | undefined>,
        metadata?: { layerNames?: string[]; bounds?: any }
    ): void {
        if (typeof window === 'undefined') return;

        setTimeout(() => {
            const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 200));
            schedule(async () => {
                try {
                    const glb = await exportGLB();
                    if (glb && glb.byteLength > 0) {
                        await setCachedProcessedModel(cacheKey, glb, metadata);
                        console.info(`[AssetManager] Background GLB caching complete for: ${cacheKey} (${(glb.byteLength / 1024 / 1024).toFixed(1)} MB)`);
                    }
                } catch (err) {
                    console.warn('[AssetManager] Background caching note:', err);
                }
            }, { timeout: 180000 });
        }, 800);
    }

    public async getRvtSheetLinework(sheetId: number): Promise<RvtSheetLinework | null> {
        const key = this.activeRvtCacheKey;
        if (key) {
            const cached = await getCachedRvtSheetLinework(key, sheetId);
            if (cached) return cached;
        }
        if (this.activeRvtSourceBuffer) {
            await this.rvtLoader.ensureSheetEngine(this.activeRvtSourceBuffer);
        }
        const linework = await this.rvtLoader.getSheetLinework(sheetId);
        if (linework && key) {
            setCachedRvtSheetLinework(key, sheetId, linework).catch(() => { });
        }
        return linework;
    }
}
