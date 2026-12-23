import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { formatMeasurement } from '../../shared/UnitUtils';
import type { UnitMode } from '../../shared/Types';
import { getMeshSpatialInfo, isRenderableObject } from '../layers/LayerMeshFinder';
import badgeTemplateHtml from './level-badge.html?raw';
import './levels-3d.css';

export interface LevelItem {
    name: string;
    elevation: number;
    expressId?: number;
    meshCount: number;
    id?: string;
    isCustom?: boolean;
}

export interface GridItem {
    name: string;
    start: [number, number, number];
    end: [number, number, number];
    isSynthesized?: boolean;
}

export interface UnifiedDatumBounds {
    rawMinX: number;
    rawMaxX: number;
    rawMinY: number;
    rawMaxY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
}

interface LevelVisualEntry {
    item: LevelItem;
    planeMesh: THREE.Mesh;
    borderLine: THREE.Line;
    labelObj: CSS2DObject;
    element: HTMLElement;
}

interface GridVisualEntry {
    item: GridItem;
    line: THREE.Line;
    bubbleStart?: CSS2DObject;
    bubbleEnd?: CSS2DObject;
    elementStart?: HTMLElement;
    elementEnd?: HTMLElement;
}

/**
 * Level3DManager
 * Manages interactive 3D horizontal level reference planes, elevation datum badges,
 * and structural grid lines with circular bubble tags in the Three.js viewport.
 */
export class Level3DManager {
    private static readonly EXCLUDED_BOUND_CATEGORIES = new Set([
        'levels',
        'grids',
        'structural_grids',
        'structural grids',
        'rooms',
        'room',
        'spaces',
        'space',
        'areas',
        'area',
        'room tags',
        'annotations',
        'generic annotations',
        'detail items',
        'dimensions',
        'text notes',
        'area boundary lines',
        'room separation lines',
        'model lines',
        'reference planes',
        'reference lines',
        'ifcopeningelement',
        'ifcspace'
    ]);

    private world: any;
    private rootGroup: THREE.Group;
    private levelGroup: THREE.Group;
    private gridGroup: THREE.Group;
    private models = new Map<string, THREE.Object3D>();
    private levelEntries: LevelVisualEntry[] = [];
    private gridEntries: GridVisualEntry[] = [];
    private isLevelsVisible = true;
    private isGridsVisible = true;
    private activeLevelName: string | null = null;
    private currentUnitMode: UnitMode = 'auto';
    private modelUnitId = 4; // Default meters
    private unsubs: (() => void)[] = [];

    constructor(world: any, _container?: HTMLElement) {
        this.world = world;

        this.rootGroup = new THREE.Group();
        this.rootGroup.name = 'Prevue_3D_Datums_Root';
        this.rootGroup.userData = { isHelper: true, isGizmo: true };

        this.levelGroup = new THREE.Group();
        this.levelGroup.name = 'Prevue_3D_Levels_Group';
        this.levelGroup.userData = { isHelper: true, isGizmo: true };

        this.gridGroup = new THREE.Group();
        this.gridGroup.name = 'Prevue_3D_Grids_Group';
        this.gridGroup.userData = { isHelper: true, isGizmo: true };

        this.rootGroup.add(this.levelGroup);
        this.rootGroup.add(this.gridGroup);
        this.world.scene.three.add(this.rootGroup);

        this.initEvents();
    }

    private initEvents(): void {
        const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
            if (data?.model && data?.project) {
                if (!data.incremental) {
                    this.models.clear();
                    if (typeof data.units === 'number') {
                        this.modelUnitId = data.units;
                    }
                }
                this.models.set(data.project.id, data.model);
                this.rebuild();
            }
        });

        const unsubRemoved = eventBus.on('PROJECT_REMOVED', (projectId: string) => {
            if (this.models.has(projectId)) {
                this.models.delete(projectId);
                this.rebuild();
            }
        });

        const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', () => {
            this.clear();
            this.models.clear();
            this.updateToolbarVisibility(false);
        });

        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
            this.clear();
            this.models.clear();
            this.updateToolbarVisibility(false);
        });

        const unsubToggleLevels = eventBus.on('TOGGLE_3D_LEVELS', () => {
            this.toggleLevels();
        });

        const unsubToggleGrids = eventBus.on('TOGGLE_3D_GRIDS', () => {
            this.toggleGrids();
        });

        const unsubSetLevelsVis = eventBus.on('SET_3D_LEVELS_VISIBLE', (data: { visible: boolean }) => {
            this.setLevelsVisible(data.visible);
        });

        const unsubSetGridsVis = eventBus.on('SET_3D_GRIDS_VISIBLE', (data: { visible: boolean }) => {
            this.setGridsVisible(data.visible);
        });

        const unsubReqDatumVis = eventBus.on('REQUEST_3D_DATUM_VISIBILITY', (cb: (state: { hasLevels: boolean; hasGrids: boolean; levelsVisible: boolean; gridsVisible: boolean }) => void) => {
            if (typeof cb === 'function') {
                cb({
                    hasLevels: this.levelEntries.length > 0,
                    hasGrids: this.gridEntries.length > 0,
                    levelsVisible: this.isLevelsVisible,
                    gridsVisible: this.isGridsVisible
                });
            }
        });

        const unsubUnit = eventBus.on('UNIT_MODE_CHANGED', (data: { mode: UnitMode }) => {
            if (data?.mode) {
                this.currentUnitMode = data.mode;
                this.updateElevationBadges();
            }
        });

        const unsubSlice = eventBus.on('SLICE_STOREY_ELEVATION', (data: { name: string }) => {
            if (data?.name) {
                this.highlightLevel(data.name);
            }
        });

        const unsubClearSlice = eventBus.on('CLEAR_CLIPPING_PLANES', () => {
            this.highlightLevel(null);
        });

        const unsubCustomLevels = eventBus.on('CUSTOM_LEVELS_UPDATED', () => {
            this.rebuild();
        });

        this.unsubs.push(
            unsubLoaded,
            unsubRemoved,
            unsubUnloaded,
            unsubHome,
            unsubToggleLevels,
            unsubToggleGrids,
            unsubSetLevelsVis,
            unsubSetGridsVis,
            unsubReqDatumVis,
            unsubUnit,
            unsubSlice,
            unsubClearSlice,
            unsubCustomLevels
        );
    }

    /**
     * Rebuilds 3D levels and structural grids from all loaded models.
     */
    public rebuild(): void {
        this.clear();

        if (this.models.size === 0) {
            this.updateToolbarVisibility(false);
            return;
        }

        const levels = this.collectLevels();
        const hasDatums = levels.length > 0;

        if (!hasDatums) {
            this.updateToolbarVisibility(false);
            return;
        }

        this.updateToolbarVisibility(true);

        const modelBox = this.computeModelGeometryBounds();
        if (modelBox.isEmpty()) return;

        const groundZ = levels[0]?.elevation ?? modelBox.min.z;
        const explicitGrids = this.collectExplicitGrids(groundZ);
        const unifiedBounds = this.computeUnifiedDatumBounds(modelBox, explicitGrids);

        // 1. Build Levels using the single unified bounding rectangle across model and grids
        this.buildLevelVisuals(levels, unifiedBounds);
        this.setLevelsVisible(this.isLevelsVisible);

        // 2. Build Grids
        const grids = explicitGrids.length > 0 ? explicitGrids : this.synthesizeGrids(unifiedBounds, groundZ);
        this.buildGridVisuals(grids);
        this.setGridsVisible(this.isGridsVisible);
    }

    /**
     * Computes world-space bounds from visible 3D model geometry, excluding
     * raw Revit level extents, grid helpers, and annotation/spatial outliers.
     */
    private computeModelGeometryBounds(): THREE.Box3 {
        const modelBox = new THREE.Box3();
        const scratchBox = new THREE.Box3();

        const isExcludedCategory = (rawName: unknown): boolean => {
            const clean = String(rawName || '').trim().toLowerCase();
            return Boolean(clean) && (
                Level3DManager.EXCLUDED_BOUND_CATEGORIES.has(clean) ||
                clean.startsWith('prevuesync_')
            );
        };

        const walk = (obj: any, parentVisible: boolean): void => {
            if (!obj || !parentVisible || obj.visible === false) return;
            const ud = obj.userData || {};
            if (
                ud.isHelper ||
                ud.isGizmo ||
                ud.isGridGroup ||
                ud.isGridLine ||
                ud.isGridBubble ||
                ud.isCornerPost ||
                ud.isLevelBorder ||
                ud.isLevelPlane ||
                ud.isAnnotation ||
                obj.name === 'Structural_Grids' ||
                String(obj.name || '').trim().toLowerCase().startsWith('prevuesync_')
            ) {
                return;
            }

            if (
                isExcludedCategory(ud.category) ||
                isExcludedCategory(ud.layer) ||
                isExcludedCategory(ud.attributes?.layerName) ||
                isExcludedCategory(ud.ifcType)
            ) {
                return;
            }

            if (isRenderableObject(obj)) {
                if ((obj as any).isInstancedMesh) {
                    const inst = obj as THREE.InstancedMesh;
                    if (!inst.boundingBox) inst.computeBoundingBox();
                    if (inst.boundingBox && !inst.boundingBox.isEmpty()) {
                        scratchBox.copy(inst.boundingBox).applyMatrix4(inst.matrixWorld);
                        modelBox.union(scratchBox);
                    }
                } else if ((obj as any).geometry) {
                    const geo = (obj as any).geometry as THREE.BufferGeometry;
                    if (!geo.boundingBox) geo.computeBoundingBox();
                    if (geo.boundingBox && !geo.boundingBox.isEmpty()) {
                        scratchBox.copy(geo.boundingBox).applyMatrix4(obj.matrixWorld);
                        if (
                            Number.isFinite(scratchBox.min.x) && Number.isFinite(scratchBox.max.x) &&
                            Number.isFinite(scratchBox.min.y) && Number.isFinite(scratchBox.max.y) &&
                            Number.isFinite(scratchBox.min.z) && Number.isFinite(scratchBox.max.z)
                        ) {
                            modelBox.union(scratchBox);
                        }
                    }
                }
            }

            if (Array.isArray(obj.children)) {
                for (let i = 0; i < obj.children.length; i++) {
                    walk(obj.children[i], true);
                }
            }
        };

        this.models.forEach((model) => {
            model.updateMatrixWorld(true);
            walk(model, true);
        });

        if (modelBox.isEmpty()) {
            this.models.forEach((model) => {
                modelBox.expandByObject(model);
            });
        }

        return modelBox;
    }

    /**
     * Computes a unified XY bounding rectangle across the 3D model and any explicit structural grids.
     */
    public computeUnifiedDatumBounds(modelBox: THREE.Box3, explicitGrids: GridItem[] = []): UnifiedDatumBounds {
        const unified = modelBox.clone();
        const gridPt = new THREE.Vector3();

        for (const g of explicitGrids) {
            if (Number.isFinite(g.start[0]) && Number.isFinite(g.start[1])) {
                gridPt.set(g.start[0], g.start[1], modelBox.min.z);
                unified.expandByPoint(gridPt);
            }
            if (Number.isFinite(g.end[0]) && Number.isFinite(g.end[1])) {
                gridPt.set(g.end[0], g.end[1], modelBox.min.z);
                unified.expandByPoint(gridPt);
            }
        }

        const rawMinX = unified.min.x;
        const rawMaxX = unified.max.x;
        const rawMinY = unified.min.y;
        const rawMaxY = unified.max.y;
        const spanX = Math.max(rawMaxX - rawMinX, 5);
        const spanY = Math.max(rawMaxY - rawMinY, 5);
        const pad = Math.max(1.5, Math.max(spanX, spanY) * 0.08);

        return {
            rawMinX,
            rawMaxX,
            rawMinY,
            rawMaxY,
            minX: rawMinX - pad,
            maxX: rawMaxX + pad,
            minY: rawMinY - pad,
            maxY: rawMaxY + pad,
            minZ: modelBox.min.z,
            maxZ: modelBox.max.z
        };
    }

    /**
     * Scans loaded models and collects levels with elevations.
     */
    public collectLevels(): LevelItem[] {
        const levelMap = new Map<string, LevelItem>();

        this.models.forEach((model) => {
            const rawStoreys: any[] = model.userData?.storeys || model.userData?.levels || [];
            const meshElevationMap = new Map<string, number>();
            const meshCountMap = new Map<string, number>();
            const storeyMeshMinZMap = new Map<string, number>();

            model.traverse((child: any) => {
                if (!isRenderableObject(child)) return;
                const info = getMeshSpatialInfo(child);
                const sName = info.storeyName;
                if (!sName || sName === 'Unassigned Level') return;

                meshCountMap.set(sName, (meshCountMap.get(sName) || 0) + 1);

                if (typeof info.storeyElevation === 'number' && !meshElevationMap.has(sName)) {
                    meshElevationMap.set(sName, info.storeyElevation);
                }

                if (child instanceof THREE.Mesh && child.geometry) {
                    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
                    const bb = child.geometry.boundingBox;
                    if (bb) {
                        const worldZ = bb.min.z * model.scale.z + model.position.z;
                        const curMin = storeyMeshMinZMap.get(sName);
                        if (curMin === undefined || worldZ < curMin) {
                            storeyMeshMinZMap.set(sName, worldZ);
                        }
                    }
                }
            });

            if (Array.isArray(rawStoreys) && rawStoreys.length > 0) {
                for (const s of rawStoreys) {
                    const name = typeof s === 'string' ? s : (s.name || s.Name || String(s));
                    if (!name || name === 'Unassigned Level') continue;

                    let elevation = typeof s.elevation === 'number' ? s.elevation : undefined;
                    if (elevation === undefined) {
                        elevation = meshElevationMap.get(name) ?? storeyMeshMinZMap.get(name);
                    }

                    if (elevation !== undefined && !isNaN(elevation)) {
                        const existing = levelMap.get(name);
                        const count = meshCountMap.get(name) || 0;
                        if (!existing) {
                            levelMap.set(name, {
                                name,
                                elevation,
                                expressId: s.expressId,
                                meshCount: count,
                                id: s.id,
                                isCustom: Boolean(s.isCustom)
                            });
                        } else {
                            existing.meshCount += count;
                        }
                    }
                }
            }

            meshElevationMap.forEach((elev, name) => {
                if (!levelMap.has(name) && !isNaN(elev)) {
                    levelMap.set(name, {
                        name,
                        elevation: elev,
                        meshCount: meshCountMap.get(name) || 0
                    });
                }
            });
        });

        const result = Array.from(levelMap.values());
        result.sort((a, b) => a.elevation - b.elevation);
        return result;
    }

    /**
     * Extracts explicit structural grids with valid start/end coordinates from model metadata.
     */
    private collectExplicitGrids(groundZ: number): GridItem[] {
        const explicitGrids: GridItem[] = [];

        this.models.forEach((model) => {
            const rawGrids = model.userData?.grids || model.userData?.structuralGrids;
            if (Array.isArray(rawGrids) && rawGrids.length > 0) {
                for (const g of rawGrids) {
                    const name = String(g.name || g.label || g.Name || g.id || '').trim();
                    const start = g.start || g.start_point || g.startPoint || g.p1;
                    const end = g.end || g.end_point || g.endPoint || g.p2;
                    if (!start || !end) continue;

                    const x1 = Array.isArray(start) ? Number(start[0]) : Number(start.x);
                    const y1 = Array.isArray(start) ? Number(start[1]) : Number(start.y);
                    const z1 = Array.isArray(start) ? Number(start[2] ?? groundZ) : Number(start.z ?? groundZ);
                    const x2 = Array.isArray(end) ? Number(end[0]) : Number(end.x);
                    const y2 = Array.isArray(end) ? Number(end[1]) : Number(end.y);
                    const z2 = Array.isArray(end) ? Number(end[2] ?? groundZ) : Number(end.z ?? groundZ);

                    if (
                        !Number.isFinite(x1) || !Number.isFinite(y1) ||
                        !Number.isFinite(x2) || !Number.isFinite(y2)
                    ) {
                        continue;
                    }
                    const spanSq = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
                    if (spanSq < 1e-6) continue;

                    explicitGrids.push({
                        name: name || `G${explicitGrids.length + 1}`,
                        start: [x1, y1, Number.isFinite(z1) ? z1 : groundZ],
                        end: [x2, y2, Number.isFinite(z2) ? z2 : groundZ],
                        isSynthesized: false
                    });
                }
            }
        });

        return explicitGrids;
    }

    /**
     * Synthesizes architectural grid lines spanning the unified datum rectangle.
     */
    private synthesizeGrids(bounds: UnifiedDatumBounds, groundZ: number): GridItem[] {
        const spanX = Math.max(bounds.rawMaxX - bounds.rawMinX, 5);
        const spanY = Math.max(bounds.rawMaxY - bounds.rawMinY, 5);
        const synthesized: GridItem[] = [];

        // Longitudinal axis: numbered lines (1, 2, 3...) running along X
        const numY = Math.min(5, Math.max(3, Math.round(spanY / 6)));
        for (let j = 0; j <= numY; j++) {
            const y = bounds.rawMinY + (spanY * j) / numY;
            synthesized.push({
                name: String(j + 1),
                start: [bounds.minX, y, groundZ],
                end: [bounds.maxX, y, groundZ],
                isSynthesized: true
            });
        }

        // Transverse axis: lettered lines (A, B, C...) running along Y
        const numX = Math.min(5, Math.max(3, Math.round(spanX / 6)));
        for (let i = 0; i <= numX; i++) {
            const x = bounds.rawMinX + (spanX * i) / numX;
            synthesized.push({
                name: String.fromCharCode(65 + i),
                start: [x, bounds.minY, groundZ],
                end: [x, bounds.maxY, groundZ],
                isSynthesized: true
            });
        }

        return synthesized;
    }

    /**
     * Extracts explicit structural grids from model metadata, or synthesizes building footprint grids.
     */
    public collectGrids(combinedBox: THREE.Box3, groundZ: number): GridItem[] {
        const explicitGrids = this.collectExplicitGrids(groundZ);
        if (explicitGrids.length > 0) {
            return explicitGrids;
        }
        const bounds = this.computeUnifiedDatumBounds(combinedBox, []);
        return this.synthesizeGrids(bounds, groundZ);
    }

    /**
     * Builds Three.js horizontal level perimeter lines, vertical corner datum posts, and CSS2D datum markers.
     * Accurately reproduces AEC isometric wireframe 3D levels with dashed perimeters and corner datum posts.
     */
    private buildLevelVisuals(levels: LevelItem[], bounds: UnifiedDatumBounds): void {
        const { minX, maxX, minY, maxY, minZ, maxZ } = bounds;

        const width = maxX - minX;
        const height = maxY - minY;
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;

        // Vertical bounds for corner datum posts
        const minElev = levels[0].elevation;
        const maxElev = levels[levels.length - 1].elevation;
        const postBottomZ = Math.min(minElev, minZ);
        const postTopZ = Math.max(maxElev, maxZ) + Math.max(1.0, (maxElev - minElev) * 0.08);

        // Helper: Generates dotted line points for vertical corner posts
        const createDottedPoints = (p1: THREE.Vector3, p2: THREE.Vector3, dotSpacing = 0.5): THREE.Vector3[] => {
            const dir = new THREE.Vector3().subVectors(p2, p1);
            const dist = dir.length();
            if (dist <= 0.001) return [p1.clone(), p2.clone()];
            dir.normalize();

            const points: THREE.Vector3[] = [];
            const dotLen = 0.12;
            let cur = 0;
            while (cur < dist) {
                const dotEnd = Math.min(cur + dotLen, dist);
                points.push(
                    p1.clone().addScaledVector(dir, cur),
                    p1.clone().addScaledVector(dir, dotEnd)
                );
                cur += dotSpacing;
            }
            return points;
        };

        // Helper: Generates dashed line points for perimeter edges
        const createDashedEdgePoints = (p1: THREE.Vector3, p2: THREE.Vector3): THREE.Vector3[] => {
            const dir = new THREE.Vector3().subVectors(p2, p1);
            const dist = dir.length();
            if (dist <= 0.001) return [p1.clone(), p2.clone()];
            dir.normalize();

            const dashLen = Math.min(1.2, Math.max(0.5, dist * 0.06));
            const gapLen = Math.min(0.4, Math.max(0.18, dist * 0.025));

            const points: THREE.Vector3[] = [];
            let cur = 0;
            while (cur < dist) {
                const dashEnd = Math.min(cur + dashLen, dist);
                points.push(
                    p1.clone().addScaledVector(dir, cur),
                    p1.clone().addScaledVector(dir, dashEnd)
                );
                cur += dashLen + gapLen;
            }
            return points;
        };

        // Build 4 vertical corner datum posts
        const corners = [
            new THREE.Vector2(minX, minY), // Front-left datum post
            new THREE.Vector2(maxX, minY), // Front-right post
            new THREE.Vector2(maxX, maxY), // Back-right post
            new THREE.Vector2(minX, maxY)  // Back-left post
        ];

        const cornerPostPoints: THREE.Vector3[] = [];
        corners.forEach((c) => {
            cornerPostPoints.push(
                ...createDottedPoints(
                    new THREE.Vector3(c.x, c.y, postBottomZ),
                    new THREE.Vector3(c.x, c.y, postTopZ)
                )
            );
        });

        if (cornerPostPoints.length > 0) {
            const cornerGeo = new THREE.BufferGeometry().setFromPoints(cornerPostPoints);
            const cornerMat = new THREE.LineBasicMaterial({
                color: 0x52525b,
                transparent: true,
                opacity: 0.55
            });
            const cornerLines = new THREE.LineSegments(cornerGeo, cornerMat);
            cornerLines.userData = { isHelper: true, isGizmo: true, isCornerPost: true };
            this.levelGroup.add(cornerLines);
        }

        levels.forEach((level) => {
            const z = level.elevation;

            // Transparent reference plane (zero shade fill across model)
            const planeGeo = new THREE.PlaneGeometry(width, height);
            const planeMat = new THREE.MeshBasicMaterial({
                color: 0x71717a,
                transparent: true,
                opacity: 0,
                side: THREE.DoubleSide,
                depthWrite: false
            });
            const planeMesh = new THREE.Mesh(planeGeo, planeMat);
            planeMesh.position.set(centerX, centerY, z);
            planeMesh.visible = false;
            planeMesh.userData = { isHelper: true, isGizmo: true, isLevelPlane: true, levelName: level.name, elevation: z };
            this.levelGroup.add(planeMesh);

            // Dashed perimeter outline tracing the 4 building footprint edges
            const p1 = new THREE.Vector3(minX, minY, z);
            const p2 = new THREE.Vector3(maxX, minY, z);
            const p3 = new THREE.Vector3(maxX, maxY, z);
            const p4 = new THREE.Vector3(minX, maxY, z);

            const borderPoints: THREE.Vector3[] = [
                ...createDashedEdgePoints(p1, p2),
                ...createDashedEdgePoints(p2, p3),
                ...createDashedEdgePoints(p3, p4),
                ...createDashedEdgePoints(p4, p1)
            ];

            const lineGeo = new THREE.BufferGeometry().setFromPoints(borderPoints);
            const lineMat = new THREE.LineBasicMaterial({
                color: 0x52525b,
                transparent: true,
                opacity: 0.85
            });
            const borderLine = new THREE.LineSegments(lineGeo, lineMat);
            borderLine.userData = { isHelper: true, isGizmo: true, isLevelBorder: true, levelName: level.name };
            this.levelGroup.add(borderLine);

            // CSS2D Datum Marker Badge anchored at the front-left datum post (minX, minY, z)
            const temp = document.createElement('div');
            temp.innerHTML = badgeTemplateHtml
                .replace(/\{\{name\}\}/g, level.name)
                .replace(/\{\{elevation\}\}/g, this.formatElevationString(z));

            const badgeEl = temp.firstElementChild as HTMLElement;
            this.bindBadgeInteractions(badgeEl, level, planeMesh, borderLine as any);

            const labelObj = new CSS2DObject(badgeEl);
            labelObj.position.set(minX, minY, z);
            (labelObj as any).userData = { isLevelBadge: true, levelName: level.name };
            this.levelGroup.add(labelObj);

            this.levelEntries.push({
                item: level,
                planeMesh,
                borderLine: borderLine as any,
                labelObj,
                element: badgeEl
            });
        });
    }

    /**
     * Builds Three.js grid lines and CSS2D circular bubble tags.
     * Uses authentic AEC dash-dot centerline geometry matching structural drafting standards.
     */
    private buildGridVisuals(grids: GridItem[]): void {
        const createDashDotPoints = (p1: THREE.Vector3, p2: THREE.Vector3): THREE.Vector3[] => {
            const dir = new THREE.Vector3().subVectors(p2, p1);
            const totalDist = dir.length();
            if (totalDist <= 0.001) return [p1.clone(), p2.clone()];
            dir.normalize();

            // AEC Centerline Pattern: Long dash (1.4m), gap (0.35m), dot (0.18m), gap (0.35m)
            const dashLen = Math.min(1.4, Math.max(0.6, totalDist * 0.08));
            const gapLen = Math.min(0.35, Math.max(0.15, totalDist * 0.02));
            const dotLen = Math.min(0.18, Math.max(0.08, totalDist * 0.01));

            const points: THREE.Vector3[] = [];
            let cur = 0;
            while (cur < totalDist) {
                // Long dash segment
                const dashEnd = Math.min(cur + dashLen, totalDist);
                points.push(
                    p1.clone().addScaledVector(dir, cur),
                    p1.clone().addScaledVector(dir, dashEnd)
                );
                cur += dashLen + gapLen;
                if (cur >= totalDist) break;

                // Short dot segment
                const dotEnd = Math.min(cur + dotLen, totalDist);
                points.push(
                    p1.clone().addScaledVector(dir, cur),
                    p1.clone().addScaledVector(dir, dotEnd)
                );
                cur += dotLen + gapLen;
            }

            return points.length > 0 ? points : [p1.clone(), p2.clone()];
        };

        grids.forEach((grid) => {
            const p1 = new THREE.Vector3(...grid.start);
            const p2 = new THREE.Vector3(...grid.end);

            const points = createDashDotPoints(p1, p2);
            const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
            const lineMat = new THREE.LineBasicMaterial({
                color: 0x52525b,
                transparent: true,
                opacity: 0.75
            });
            const line = new THREE.LineSegments(lineGeo, lineMat);
            line.userData = { isHelper: true, isGizmo: true, isGridLine: true, gridName: grid.name };
            this.gridGroup.add(line);

            // Circular end bubbles (Start and End)
            const makeBubble = (pos: THREE.Vector3) => {
                const bubbleEl = document.createElement('div');
                bubbleEl.className = 'prevue-grid-bubble';
                bubbleEl.textContent = grid.name;

                const obj = new CSS2DObject(bubbleEl);
                obj.position.copy(pos);
                (obj as any).userData = { isGridBubble: true, gridName: grid.name };
                this.gridGroup.add(obj);

                return { element: bubbleEl, labelObj: obj };
            };

            const startBubble = makeBubble(p1);
            const endBubble = makeBubble(p2);

            this.gridEntries.push({
                item: grid,
                line,
                bubbleStart: startBubble.labelObj,
                bubbleEnd: endBubble.labelObj,
                elementStart: startBubble.element,
                elementEnd: endBubble.element
            });
        });
    }

    private bindBadgeInteractions(
        badgeEl: HTMLElement,
        _level: LevelItem,
        _planeMesh: THREE.Mesh,
        borderLine: THREE.Line
    ): void {
        const pill = badgeEl.querySelector('.level-badge-pill') as HTMLElement | null;

        const onHover = () => {
            (borderLine.material as THREE.LineBasicMaterial).opacity = 0.85;
            badgeEl.classList.add('is-hovered');
        };

        const onLeave = () => {
            (borderLine.material as THREE.LineBasicMaterial).opacity = 0.55;
            badgeEl.classList.remove('is-hovered');
        };

        badgeEl.addEventListener('mouseenter', onHover);
        badgeEl.addEventListener('mouseleave', onLeave);

        if (pill) {
            pill.onclick = (e) => {
                e.stopPropagation();
            };
        }
    }

    public highlightLevel(name: string | null): void {
        this.activeLevelName = name;

        this.levelEntries.forEach((entry) => {
            const isActive = entry.item.name === name;
            entry.element.classList.toggle('is-active', isActive);

            const lineMat = entry.borderLine.material as THREE.LineBasicMaterial;
            lineMat.opacity = isActive ? 0.85 : 0.55;
        });
    }

    public getActiveLevelName(): string | null {
        return this.activeLevelName;
    }

    public toggleLevels(): boolean {
        return this.setLevelsVisible(!this.isLevelsVisible);
    }

    public setLevelsVisible(visible: boolean): boolean {
        this.isLevelsVisible = visible;
        this.levelGroup.visible = visible;

        this.levelEntries.forEach((entry) => {
            entry.element.classList.toggle('hidden', !visible);
        });

        const btnToolbar = document.getElementById('btn-toggle-3d-levels');
        if (btnToolbar) {
            btnToolbar.classList.toggle('active', visible);
        }

        document.querySelectorAll('.storey-3d-toggle-btn:not(.storey-3d-grid-toggle-btn)').forEach((btn) => {
            btn.classList.toggle('is-active', visible);
        });
        eventBus.emit('LEVELS_3D_VISIBILITY_CHANGED', { visible, hasLevels: this.levelEntries.length > 0 });

        showToast(`3D Levels: ${visible ? 'ON' : 'OFF'}`, 'info');
        return visible;
    }

    public toggleGrids(): boolean {
        return this.setGridsVisible(!this.isGridsVisible);
    }

    public setGridsVisible(visible: boolean): boolean {
        this.isGridsVisible = visible;
        this.gridGroup.visible = visible;

        this.gridEntries.forEach((entry) => {
            if (entry.elementStart) entry.elementStart.classList.toggle('hidden', !visible);
            if (entry.elementEnd) entry.elementEnd.classList.toggle('hidden', !visible);
        });

        const btnToolbar = document.getElementById('btn-toggle-3d-grids');
        if (btnToolbar) {
            btnToolbar.classList.toggle('active', visible);
        }

        document.querySelectorAll('.storey-3d-grid-toggle-btn').forEach((btn) => {
            btn.classList.toggle('is-active', visible);
        });
        this.models.forEach((model) => {
            model.traverse((child: any) => {
                if (child.userData?.isGridGroup) child.visible = visible;
            });
        });
        eventBus.emit('GRIDS_3D_VISIBILITY_CHANGED', { visible, hasGrids: this.gridEntries.length > 0 });

        showToast(`3D Grids: ${visible ? 'ON' : 'OFF'}`, 'info');
        return visible;
    }

    private updateElevationBadges(): void {
        this.levelEntries.forEach((entry) => {
            const elevSpan = entry.element.querySelector('.level-badge-elevation');
            if (elevSpan) {
                elevSpan.textContent = this.formatElevationString(entry.item.elevation);
            }
        });
    }

    private formatElevationString(meters: number): string {
        const formatted = formatMeasurement(meters, this.modelUnitId, this.currentUnitMode);
        const prefix = meters >= 0 ? '+' : '';
        return `${prefix}${formatted}`;
    }

    private updateToolbarVisibility(hasDatums: boolean): void {
        const btnLevels = document.getElementById('btn-toggle-3d-levels');
        if (btnLevels) {
            btnLevels.classList.toggle('hidden', !hasDatums);
            btnLevels.classList.toggle('active', hasDatums && this.isLevelsVisible);
        }

        const btnGrids = document.getElementById('btn-toggle-3d-grids');
        if (btnGrids) {
            btnGrids.classList.toggle('hidden', !hasDatums);
            btnGrids.classList.toggle('active', hasDatums && this.isGridsVisible);
        }
    }

    /**
     * Clears all visual 3D level and grid objects from the scene.
     */
    public clear(): void {
        this.levelEntries.forEach((entry) => {
            if (entry.planeMesh.geometry) entry.planeMesh.geometry.dispose();
            if (entry.planeMesh.material) (entry.planeMesh.material as THREE.Material).dispose();
            if (entry.borderLine.geometry) entry.borderLine.geometry.dispose();
            if (entry.borderLine.material) (entry.borderLine.material as THREE.Material).dispose();

            if (entry.labelObj.parent) entry.labelObj.parent.remove(entry.labelObj);
            if (entry.element.parentNode) entry.element.parentNode.removeChild(entry.element);
        });

        this.gridEntries.forEach((entry) => {
            if (entry.line.geometry) entry.line.geometry.dispose();
            if (entry.line.material) (entry.line.material as THREE.Material).dispose();

            if (entry.bubbleStart?.parent) entry.bubbleStart.parent.remove(entry.bubbleStart);
            if (entry.bubbleEnd?.parent) entry.bubbleEnd.parent.remove(entry.bubbleEnd);
            if (entry.elementStart?.parentNode) entry.elementStart.parentNode.removeChild(entry.elementStart);
            if (entry.elementEnd?.parentNode) entry.elementEnd.parentNode.removeChild(entry.elementEnd);
        });

        while (this.levelGroup.children.length > 0) {
            this.levelGroup.remove(this.levelGroup.children[0]);
        }
        while (this.gridGroup.children.length > 0) {
            this.gridGroup.remove(this.gridGroup.children[0]);
        }

        this.levelEntries = [];
        this.gridEntries = [];
        this.activeLevelName = null;
    }

    /**
     * Completely disposes of Level3DManager and unregisters all events.
     */
    public dispose(): void {
        this.clear();
        if (this.rootGroup.parent) {
            this.rootGroup.parent.remove(this.rootGroup);
        }
        this.unsubs.forEach((unsub) => unsub());
        this.unsubs = [];
    }
}
