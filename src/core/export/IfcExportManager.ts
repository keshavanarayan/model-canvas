import * as THREE from 'three';
import { showToast, showExportProgress, hideExportProgress } from '../../shared/DOMUtils';
import { extractFileExtension } from '../../shared/Utilities';
import { eventBus } from '../../shared/EventBus';
import { getStoredCustomLevels, setStoredCustomLevels } from '../ProjectService';
import type { CustomLevelMetadata, UnitMode } from '../../shared/Types';
import type { MeshPayload, ExportPayload } from './IfcExportWorker';
import {
    IFC_SKIP_CATEGORY,
    assignLevelByElevation,
    isNativeBimFormatIdentifier,
    sortLevelsAscending,
    type ExportLevelInput
} from './IfcExportConstants';
import { showIfcExportModal, type ExportLayerSummary } from './IfcExportModal';

const LAYER_MAP_STORAGE_PREFIX = 'prevue_ifc_layer_map_';
const LOCAL_LEVELS_STORAGE_PREFIX = 'prevue_ifc_export_levels_';

/**
 * IfcExportManager
 * Coordinates non-blocking IFC4 export from Three.js scene geometry using a background Web Worker.
 * Preserves 60 FPS viewport interaction during export without blocking user camera navigation (orbit / pan / zoom).
 */
export class IfcExportManager {
    private static worker: Worker | null = null;
    private static isExporting = false;

    /**
     * Resolves a human-readable layer name across Rhino, SketchUp, IngeTrazo, Blender, DXF, RVT, and IFC meshes.
     */
    private static resolveMeshLayerName(obj: THREE.Object3D): string {
        const ud = obj.userData || {};
        const attrs = ud.attributes || {};
        const direct = ud.layer ?? ud.layerName ?? attrs.layerName ?? attrs.layer;
        if (typeof direct === 'string' && direct.trim()) {
            return direct.trim();
        }

        const layerIdx = ud.layerIndex ?? attrs.layerIndex ?? attrs.LayerIndex;
        if (layerIdx !== undefined && layerIdx !== null) {
            let cur: THREE.Object3D | null = obj;
            while (cur) {
                const layers = cur.userData?.layers;
                if (Array.isArray(layers) && layers.length > 0) {
                    const matched = layers.find(
                        (l: any, idx: number) =>
                            l?.index === layerIdx ||
                            l?.originalIndex === layerIdx ||
                            l?.id === layerIdx ||
                            idx === Number(layerIdx)
                    );
                    if (matched?.name && typeof matched.name === 'string') {
                        return matched.name.trim();
                    }
                    break;
                }
                cur = cur.parent;
            }
        }

        const fallbackCat = ud.category ?? ud.ifcType;
        if (typeof fallbackCat === 'string' && fallbackCat.trim()) {
            return fallbackCat.trim();
        }
        return 'Default';
    }

    /**
     * Resolves a hex display color from an object's material or RGBA array for UI swatches.
     */
    private static resolveLayerColorHex(rgba?: [number, number, number, number], obj?: THREE.Object3D): string {
        if (rgba && rgba.length >= 3) {
            const c = new THREE.Color(rgba[0], rgba[1], rgba[2]);
            return `#${c.getHexString()}`;
        }
        const mat = obj
            ? (Array.isArray((obj as any).material) ? (obj as any).material[0] : (obj as any).material)
            : undefined;
        if (mat?.color && typeof mat.color.getHexString === 'function') {
            return `#${mat.color.getHexString()}`;
        }
        return '#a1a1aa';
    }

    /**
     * Extracts world-space geometry payload from a Three.js Mesh.
     */
    private static extractMeshPayload(mesh: THREE.Mesh): MeshPayload | null {
        const geom = mesh.geometry;
        if (!geom || !geom.getAttribute('position')) return null;

        const posAttr = geom.getAttribute('position');
        const numVertices = posAttr.count;
        if (numVertices === 0) return null;

        mesh.updateMatrixWorld(true);
        const worldMatrix = mesh.matrixWorld;

        // Transform vertices to world space (Z-Up convention preserved, 1 unit = 1 meter)
        const positions = new Float32Array(numVertices * 3);
        const v = new THREE.Vector3();
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let i = 0; i < numVertices; i++) {
            v.fromBufferAttribute(posAttr, i);
            v.applyMatrix4(worldMatrix);
            positions[i * 3] = v.x;
            positions[i * 3 + 1] = v.y;
            positions[i * 3 + 2] = v.z;
            if (v.z < minZ) minZ = v.z;
            if (v.z > maxZ) maxZ = v.z;
        }

        let indices: Uint32Array;
        if (geom.index) {
            indices = new Uint32Array(geom.index.array);
        } else {
            indices = new Uint32Array(numVertices);
            for (let i = 0; i < numVertices; i++) indices[i] = i;
        }

        let color: [number, number, number, number] | undefined;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (mat) {
            const m = mat as any;
            if (m.color && typeof m.color.r === 'number') {
                color = [m.color.r, m.color.g, m.color.b, m.opacity ?? 1.0];
            }
        }
        if (!color && mesh.userData?.color) {
            const c = mesh.userData.color;
            if (Array.isArray(c) && c.length >= 3) {
                color = [c[0], c[1], c[2], c.length > 3 ? c[3] : 1.0];
            }
        }

        const layerName = this.resolveMeshLayerName(mesh);
        const rawStorey = mesh.userData?.storeyName || mesh.userData?.storey;
        const storeyName = typeof rawStorey === 'string' && rawStorey !== 'Unassigned Level' ? rawStorey.trim() : undefined;
        const ifcType = mesh.userData?.ifcType || (mesh.name?.startsWith('Ifc') ? mesh.name.split('_')[0] : undefined);
        const expressId = mesh.userData?.expressId || undefined;

        return {
            name: mesh.name || layerName,
            layerName,
            ifcType,
            storeyName,
            minZ: Number.isFinite(minZ) ? minZ : 0,
            maxZ: Number.isFinite(maxZ) ? maxZ : 0,
            positions,
            indices,
            color,
            expressId,
            userAttributes: mesh.userData?.attributes || undefined
        };
    }

    /**
     * Extracts instances from an InstancedMesh into individual mesh payloads.
     */
    private static extractInstancedMeshPayloads(instMesh: THREE.InstancedMesh): MeshPayload[] {
        const geom = instMesh.geometry;
        if (!geom || !geom.getAttribute('position') || instMesh.count === 0) return [];

        instMesh.updateMatrixWorld(true);
        const baseWorldMatrix = instMesh.matrixWorld;
        const posAttr = geom.getAttribute('position');
        const numVertices = posAttr.count;

        let baseIndices: Uint32Array;
        if (geom.index) {
            baseIndices = new Uint32Array(geom.index.array);
        } else {
            baseIndices = new Uint32Array(numVertices);
            for (let i = 0; i < numVertices; i++) baseIndices[i] = i;
        }

        const mat = Array.isArray(instMesh.material) ? instMesh.material[0] : instMesh.material;
        let defaultColor: [number, number, number, number] | undefined;
        if (mat) {
            const m = mat as any;
            if (m.color) defaultColor = [m.color.r, m.color.g, m.color.b, m.opacity ?? 1.0];
        }

        const results: MeshPayload[] = [];
        const instanceMat4 = new THREE.Matrix4();
        const combinedMat4 = new THREE.Matrix4();
        const v = new THREE.Vector3();
        const instanceColor = new THREE.Color();
        const layerName = this.resolveMeshLayerName(instMesh);
        const rawStorey = instMesh.userData?.storeyName || instMesh.userData?.storey;
        const storeyName = typeof rawStorey === 'string' && rawStorey !== 'Unassigned Level' ? rawStorey.trim() : undefined;

        for (let instIdx = 0; instIdx < instMesh.count; instIdx++) {
            instMesh.getMatrixAt(instIdx, instanceMat4);
            combinedMat4.multiplyMatrices(baseWorldMatrix, instanceMat4);

            const positions = new Float32Array(numVertices * 3);
            let minZ = Infinity;
            let maxZ = -Infinity;
            for (let i = 0; i < numVertices; i++) {
                v.fromBufferAttribute(posAttr, i);
                v.applyMatrix4(combinedMat4);
                positions[i * 3] = v.x;
                positions[i * 3 + 1] = v.y;
                positions[i * 3 + 2] = v.z;
                if (v.z < minZ) minZ = v.z;
                if (v.z > maxZ) maxZ = v.z;
            }

            let color = defaultColor;
            if (instMesh.instanceColor) {
                instMesh.getColorAt(instIdx, instanceColor);
                color = [instanceColor.r, instanceColor.g, instanceColor.b, 1.0];
            }

            results.push({
                name: `${instMesh.name}_instance_${instIdx}`,
                layerName,
                ifcType: instMesh.userData?.ifcType || 'IfcElement',
                storeyName,
                minZ: Number.isFinite(minZ) ? minZ : 0,
                maxZ: Number.isFinite(maxZ) ? maxZ : 0,
                positions,
                indices: new Uint32Array(baseIndices),
                color,
                expressId: instMesh.userData?.expressIds?.[instIdx] || undefined
            });
        }

        return results;
    }

    /**
     * Gathers meshes for export based on user selection or visibility.
     */
    public static collectMeshes(
        world: any,
        forceSelectedOnly: boolean = false
    ): { meshes: MeshPayload[]; isSelection: boolean } {
        const payloadList: MeshPayload[] = [];

        // 1. Check for active selection in world or selection managers
        const selectedObjects: THREE.Object3D[] = [];
        world.scene.three.traverse((obj: THREE.Object3D) => {
            if ((obj as any)._isSelected || (obj as any).userData?._isSelected) {
                selectedObjects.push(obj);
            }
        });

        const hasSelection = selectedObjects.length > 0;
        const useSelection = forceSelectedOnly || hasSelection;

        if (useSelection) {
            for (const obj of selectedObjects) {
                if (this.isExcludedHelper(obj)) continue;
                if (obj instanceof THREE.InstancedMesh) {
                    payloadList.push(...this.extractInstancedMeshPayloads(obj));
                } else if (obj instanceof THREE.Mesh) {
                    const p = this.extractMeshPayload(obj);
                    if (p) payloadList.push(p);
                }
            }
            return { meshes: payloadList, isSelection: true };
        }

        // 2. Fallback: Collect all visible meshes in scene
        world.scene.three.traverse((child: THREE.Object3D) => {
            if (!child.visible) return;
            if (this.isExcludedHelper(child)) return;

            if (child instanceof THREE.InstancedMesh) {
                payloadList.push(...this.extractInstancedMeshPayloads(child));
            } else if (child instanceof THREE.Mesh) {
                const p = this.extractMeshPayload(child);
                if (p) payloadList.push(p);
            }
        });

        return { meshes: payloadList, isSelection: false };
    }

    public static isExcludedHelper(obj: THREE.Object3D): boolean {
        let cur: THREE.Object3D | null = obj;
        while (cur) {
            if (
                cur.userData?.isHelper ||
                cur.userData?.isGizmo ||
                cur.userData?.isGridBubble ||
                cur.userData?.isGridGroup
            ) {
                return true;
            }
            if (
                cur.name?.includes('Helper') ||
                cur.name?.includes('Gizmo') ||
                cur.name?.includes('GroundShadow') ||
                cur.name?.startsWith('Prevue_Datum') ||
                cur.name === 'Structural_Grids'
            ) {
                return true;
            }
            cur = cur.parent;
        }
        return false;
    }

    /**
     * Checks if the active source model format is Revit (.rvt) or IFC (.ifc).
     */
    private static isNativeBimSource(world: any, project?: any): boolean {
        if (
            isNativeBimFormatIdentifier(project?.format) ||
            isNativeBimFormatIdentifier(project?.name) ||
            isNativeBimFormatIdentifier(project?.file_url)
        ) {
            return true;
        }

        const sceneChildren: THREE.Object3D[] = world?.scene?.three?.children || [];
        const modelRoots = sceneChildren.filter((c) => !this.isExcludedHelper(c) && (c.children.length > 0 || c instanceof THREE.Mesh));
        if (modelRoots.length > 0) {
            return modelRoots.every((root) =>
                isNativeBimFormatIdentifier(root.userData?.format) || isNativeBimFormatIdentifier(root.name)
            );
        }
        return false;
    }

    /**
     * Returns a stable storage key for local browser caching of export mappings and levels.
     */
    private static getProjectCacheKey(project?: any): string {
        const raw = project?.id || project?.file_url || project?.name || 'default';
        return String(raw).replace(/[^a-zA-Z0-9_.-]/g, '_');
    }

    /**
     * Reads cached layer-to-category mappings from localStorage.
     */
    private static getCachedLayerMapping(cacheKey: string): Record<string, string> {
        try {
            const raw = localStorage.getItem(`${LAYER_MAP_STORAGE_PREFIX}${cacheKey}`);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') return parsed;
            }
        } catch { }
        return {};
    }

    /**
     * Saves layer-to-category mappings to localStorage.
     */
    private static setCachedLayerMapping(cacheKey: string, mapping: Record<string, string>): void {
        try {
            localStorage.setItem(`${LAYER_MAP_STORAGE_PREFIX}${cacheKey}`, JSON.stringify(mapping));
        } catch { }
    }

    /**
     * Collects existing building levels from loaded models, project metadata, and local cache.
     */
    private static collectExistingLevels(world: any, project?: any, cacheKey?: string): ExportLevelInput[] {
        const levelMap = new Map<string, ExportLevelInput>();

        const addEntry = (raw: any) => {
            if (!raw) return;
            const name = String(raw.name || raw.Name || '').trim();
            const elevation = typeof raw.elevation === 'number' ? raw.elevation : parseFloat(raw.elevation);
            if (!name || name === 'Unassigned Level' || !Number.isFinite(elevation)) return;
            const key = name.toLowerCase();
            if (!levelMap.has(key)) {
                levelMap.set(key, { name, elevation });
            }
        };

        const sceneChildren: THREE.Object3D[] = world?.scene?.three?.children || [];
        for (const root of sceneChildren) {
            if (this.isExcludedHelper(root)) continue;
            if (Array.isArray(root.userData?.storeys)) root.userData.storeys.forEach(addEntry);
            if (Array.isArray(root.userData?.levels)) root.userData.levels.forEach(addEntry);
            if (Array.isArray(root.userData?.embeddedLevels)) root.userData.embeddedLevels.forEach(addEntry);
        }

        if (Array.isArray(project?.custom_levels)) {
            project.custom_levels.forEach(addEntry);
        }
        if (project?.id) {
            getStoredCustomLevels(project.id).forEach(addEntry);
        }
        if (cacheKey) {
            try {
                const raw = localStorage.getItem(`${LOCAL_LEVELS_STORAGE_PREFIX}${cacheKey}`);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) parsed.forEach(addEntry);
                }
            } catch { }
        }

        return sortLevelsAscending(Array.from(levelMap.values()));
    }

    /**
     * Caches newly created levels locally (without writing to Supabase) and binds elements in the scene to their level.
     */
    private static cacheAndApplyLevels(
        world: any,
        project: any | undefined,
        cacheKey: string,
        levels: ExportLevelInput[]
    ): void {
        const sorted = sortLevelsAscending(levels);
        const customEntries: CustomLevelMetadata[] = sorted.map((lvl, idx) => ({
            id: `export-lvl-${Date.now()}-${idx}`,
            name: lvl.name,
            elevation: lvl.elevation,
            created_at: new Date().toISOString()
        }));

        if (project?.id) {
            setStoredCustomLevels(project.id, customEntries);
        }
        try {
            localStorage.setItem(`${LOCAL_LEVELS_STORAGE_PREFIX}${cacheKey}`, JSON.stringify(customEntries));
        } catch { }

        if (project) {
            project.custom_levels = customEntries;
        }

        const sceneChildren: THREE.Object3D[] = world?.scene?.three?.children || [];
        const tempBox = new THREE.Box3();
        let primaryModel: THREE.Object3D | undefined;

        for (const root of sceneChildren) {
            if (this.isExcludedHelper(root)) continue;
            if (root.children.length === 0 && !(root instanceof THREE.Mesh)) continue;
            if (!primaryModel) primaryModel = root;

            root.userData.storeys = customEntries.map((lvl) => ({
                id: lvl.id,
                name: lvl.name,
                elevation: lvl.elevation,
                isCustom: true
            }));

            root.traverse((child: any) => {
                if (!(child instanceof THREE.Mesh)) return;
                if (this.isExcludedHelper(child)) return;
                if (child.userData?.storeyName && child.userData.storeyName !== 'Unassigned Level') return;

                if (!child.geometry) return;
                if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
                if (!child.geometry.boundingBox) return;

                child.updateMatrixWorld(true);
                tempBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
                const assigned = assignLevelByElevation(tempBox.min.z, sorted);
                if (assigned) {
                    child.userData.storeyName = assigned.name;
                    child.userData.storey = assigned.name;
                    child.userData.storeyElevation = assigned.elevation;
                }
            });
        }

        eventBus.emit('CUSTOM_LEVELS_UPDATED');
        if (primaryModel) {
            eventBus.emit('HIERARCHY_READY', { model: primaryModel });
        }
    }

    /**
     * Builds unique layer summaries and overall Z elevation bounds from collected mesh payloads.
     */
    private static summarizeExportLayers(
        world: any,
        meshes: MeshPayload[]
    ): { layers: ExportLayerSummary[]; modelMinZ: number; modelMaxZ: number } {
        const layerColorByName = new Map<string, string>();
        const sceneChildren: THREE.Object3D[] = world?.scene?.three?.children || [];
        for (const root of sceneChildren) {
            if (Array.isArray(root.userData?.layers)) {
                for (const l of root.userData.layers) {
                    if (!l?.name) continue;
                    let hex = '#a1a1aa';
                    if (typeof l.color === 'string') {
                        hex = l.color;
                    } else if (l.color && typeof l.color.r === 'number') {
                        const r = l.color.r > 1 ? l.color.r / 255 : l.color.r;
                        const g = l.color.g > 1 ? l.color.g / 255 : l.color.g;
                        const b = l.color.b > 1 ? l.color.b / 255 : l.color.b;
                        hex = `#${new THREE.Color(r, g, b).getHexString()}`;
                    }
                    layerColorByName.set(String(l.name).trim(), hex);
                }
            }
        }

        const counts = new Map<string, { count: number; colorHex: string }>();
        let modelMinZ = Infinity;
        let modelMaxZ = -Infinity;

        for (const m of meshes) {
            const name = m.layerName || 'Default';
            const existing = counts.get(name);
            if (existing) {
                existing.count++;
            } else {
                const hex = layerColorByName.get(name) || this.resolveLayerColorHex(m.color);
                counts.set(name, { count: 1, colorHex: hex });
            }
            if (typeof m.minZ === 'number' && m.minZ < modelMinZ) modelMinZ = m.minZ;
            if (typeof m.maxZ === 'number' && m.maxZ > modelMaxZ) modelMaxZ = m.maxZ;
        }

        const layers: ExportLayerSummary[] = Array.from(counts.entries()).map(([name, meta]) => ({
            name,
            meshCount: meta.count,
            colorHex: meta.colorHex
        }));
        layers.sort((a, b) => a.name.localeCompare(b.name));

        return {
            layers,
            modelMinZ: Number.isFinite(modelMinZ) ? modelMinZ : 0,
            modelMaxZ: Number.isFinite(modelMaxZ) ? modelMaxZ : 0
        };
    }

    /**
     * Starts the non-blocking IFC4 export process.
     */
    public static async startExport(options: {
        world: any;
        project?: any;
        forceSelectedOnly?: boolean;
        unitMode?: UnitMode;
        modelUnitId?: number;
    }): Promise<void> {
        if (this.isExporting) {
            showToast('Export already in progress.', 'warning');
            return;
        }

        const { world, project, forceSelectedOnly, unitMode, modelUnitId } = options;
        const collected = this.collectMeshes(world, forceSelectedOnly);
        let meshes = collected.meshes;
        const isSelection = collected.isSelection;

        if (meshes.length === 0) {
            showToast('No visible geometry available to export.', 'warning');
            return;
        }

        const titleEl = typeof document !== 'undefined' ? document.getElementById('header-project-title') : null;
        const rawName = project?.name || titleEl?.textContent?.trim() || 'Prevue_Model';
        const cleanName = rawName.replace(/\.[a-zA-Z0-9]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Prevue_Model';
        const cacheKey = this.getProjectCacheKey(project || { name: cleanName });

        let levels: ExportLevelInput[] | undefined;
        let layerCategoryMap: Record<string, string> | undefined;

        const isNativeBim = this.isNativeBimSource(world, project);
        if (!isNativeBim) {
            const existingLevels = this.collectExistingLevels(world, project, cacheKey);
            const { layers, modelMinZ, modelMaxZ } = this.summarizeExportLayers(world, meshes);
            const savedCategoryMap = this.getCachedLayerMapping(cacheKey);

            const setupResult = await showIfcExportModal({
                projectName: rawName,
                layers,
                savedCategoryMap,
                hasExistingLevels: existingLevels.length > 0,
                modelMinZ,
                modelMaxZ,
                modelUnitId: modelUnitId ?? 4,
                unitMode: unitMode ?? 'auto'
            });

            if (!setupResult) {
                return;
            }

            layerCategoryMap = setupResult.layerCategoryMap;
            this.setCachedLayerMapping(cacheKey, layerCategoryMap);

            // Exclude skipped layers
            meshes = meshes.filter((m) => layerCategoryMap![m.layerName] !== IFC_SKIP_CATEGORY);
            if (meshes.length === 0) {
                showToast('All layers were skipped. Nothing to export.', 'warning');
                return;
            }

            if (setupResult.createdLevels && setupResult.createdLevels.length > 0) {
                levels = sortLevelsAscending(setupResult.createdLevels);
                this.cacheAndApplyLevels(world, project, cacheKey, levels);
            } else {
                levels = existingLevels;
            }

            // Ensure every exported mesh carries its assigned level name
            const validLevelNames = new Set(levels.map((l) => l.name.trim().toLowerCase()));
            for (const m of meshes) {
                const hasValidStorey = m.storeyName && validLevelNames.has(m.storeyName.trim().toLowerCase());
                if (!hasValidStorey) {
                    const assigned = assignLevelByElevation(m.minZ ?? 0, levels);
                    if (assigned) {
                        m.storeyName = assigned.name;
                    }
                }
            }
        }

        this.isExporting = true;
        const scopeText = isSelection ? 'selected' : 'visible';
        showExportProgress(`Exporting ${scopeText} geometry to IFC4`, 5);

        // Check if current project originates from an IFC file
        let baseIfcText: string | undefined;
        const ext = extractFileExtension(project?.name || project?.file_url || '');
        if (ext === 'ifc' && project?.file_url) {
            try {
                showExportProgress('Reading base IFC structure', 15);
                const resp = await fetch(project.file_url);
                if (resp.ok) {
                    baseIfcText = await resp.text();
                }
            } catch (err) {
                console.warn('[IfcExportManager] Could not fetch raw base IFC text; exporting clean IFC4 instead:', err);
            }
        }

        try {
            // Instantiate background Web Worker using Vite standard worker syntax
            if (!this.worker) {
                this.worker = new Worker(new URL('./IfcExportWorker.ts', import.meta.url), { type: 'module' });
            }

            const worker = this.worker;

            await new Promise<void>((resolve, reject) => {
                const handleMessage = (e: MessageEvent) => {
                    const data = e.data;
                    if (data.type === 'PROGRESS') {
                        showExportProgress('Exporting IFC4', data.pct);
                    } else if (data.type === 'COMPLETE') {
                        cleanup();
                        const blob = new Blob([data.buffer], { type: 'application/x-step' });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = data.fileName || 'model_export.ifc';
                        document.body.appendChild(link);
                        link.click();
                        setTimeout(() => {
                            document.body.removeChild(link);
                            URL.revokeObjectURL(url);
                        }, 200);

                        hideExportProgress();
                        showToast(`Exported IFC4 file (${meshes.length} elements)`, 'success');
                        resolve();
                    } else if (data.type === 'ERROR') {
                        cleanup();
                        hideExportProgress();
                        showToast(`IFC Export failed: ${data.error}`, 'error');
                        reject(new Error(data.error));
                    }
                };

                const handleError = (err: ErrorEvent) => {
                    cleanup();
                    hideExportProgress();
                    showToast('IFC Export worker encountered an error.', 'error');
                    reject(err);
                };

                const cleanup = () => {
                    worker.removeEventListener('message', handleMessage);
                    worker.removeEventListener('error', handleError);
                };

                worker.addEventListener('message', handleMessage);
                worker.addEventListener('error', handleError);

                const payload: ExportPayload = {
                    projectName: cleanName,
                    unitId: 4, // World-space coordinates & level elevations are normalized to meters
                    meshes,
                    levels,
                    layerCategoryMap,
                    baseIfcText,
                    timestamp: new Date().toISOString()
                };

                worker.postMessage({ type: 'START_EXPORT', payload });
            });
        } catch (err: any) {
            console.error('[IfcExportManager] Export failed:', err);
            hideExportProgress();
        } finally {
            this.isExporting = false;
        }
    }
}
