import * as THREE from 'three';
import { getMeshSpatialInfo, isRenderableObject } from './LayerMeshFinder';
import { eventBus } from '../../shared/EventBus';

export interface IndexedElement {
    mesh: any;
    id: string;
    name: string;
    category: string;
    layer: string;
    storey: string;
    modelName: string;
    properties: Record<string, string | number>;
    searchableText: string;
}

export interface ElementSearchResult {
    element: IndexedElement;
    score: number;
    matchedBadges?: string[];
}

interface SearchClause {
    type: 'text' | 'keyval' | 'comparison';
    raw: string;
    key?: string;
    val?: string | number;
    operator?: '>' | '<' | '>=' | '<=' | '=';
}

/**
 * Extracts and normalizes CAD/BIM properties across Rhino, SketchUp, IFC, Revit, DWG, DXF, and Blender.
 */
export function extractMeshProperties(mesh: THREE.Mesh): Record<string, string | number> {
    const props: Record<string, string | number> = {};
    if (!mesh) return props;

    const attrs = mesh.userData?.attributes || {};
    const ud = mesh.userData || {};

    // 1. Core and CAD Entity Attributes
    if (attrs.name || mesh.name) props['name'] = String(attrs.name || mesh.name);
    if (ud.definitionName || attrs.definitionName) props['component'] = String(ud.definitionName || attrs.definitionName);
    if (ud.blockName) props['block'] = String(ud.blockName);
    if (ud.ifcType || attrs.ifcType || attrs.objectType) props['type'] = String(ud.ifcType || attrs.ifcType || attrs.objectType);
    if (ud.category || attrs.category) props['category'] = String(ud.category || attrs.category);
    if (ud.familyName || ud.family || attrs.familyName || attrs.family) props['family'] = String(ud.familyName || ud.family || attrs.familyName || attrs.family);
    if (ud.symbolName || ud.typeName || attrs.symbolName || attrs.typeName) props['symbol'] = String(ud.symbolName || ud.typeName || attrs.symbolName || attrs.typeName);
    if (ud.phaseCreated || attrs.phaseCreated) props['phase'] = String(ud.phaseCreated || attrs.phaseCreated);
    if (ud.annotationKind || attrs.annotationKind) props['annotation'] = String(ud.annotationKind || attrs.annotationKind);
    if (ud.text || attrs.text) props['text'] = String(ud.text || attrs.text);
    if (ud.spatialKind || attrs.spatialKind) props['spatialkind'] = String(ud.spatialKind || attrs.spatialKind);
    if (ud.number !== undefined && ud.number !== null && String(ud.number).trim() !== '') props['number'] = String(ud.number).trim();
    if (ud.storeyName || attrs.storeyName) props['level'] = String(ud.storeyName || attrs.storeyName);
    if (typeof ud.storeyElevation === 'number') props['elevation'] = Number(ud.storeyElevation);
    else if (typeof attrs.storeyElevation === 'number') props['elevation'] = Number(attrs.storeyElevation);
    if (ud.globalId || attrs.globalId) props['guid'] = String(ud.globalId || attrs.globalId);
    if (ud.expressId) props['expressid'] = Number(ud.expressId);

    // 2. Rhino User Strings (userStrings array of [key, value])
    if (Array.isArray(attrs.userStrings)) {
        attrs.userStrings.forEach(([k, v]: [any, any]) => {
            if (k && v !== undefined) {
                const cleanKey = String(k).trim().toLowerCase();
                const num = Number(v);
                props[cleanKey] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
            }
        });
    }

    // 3. User Dictionaries (Rhino / SketchUp / Generic attributes)
    if (attrs.userDictionary && typeof attrs.userDictionary === 'object') {
        Object.entries(attrs.userDictionary).forEach(([k, v]) => {
            if (k && v !== undefined) {
                const cleanKey = String(k).trim().toLowerCase();
                const num = Number(v);
                props[cleanKey] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
            }
        });
    }

    // 4. SketchUp Dynamic & Component Attributes
    if (ud.attributeDictionaries && typeof ud.attributeDictionaries === 'object') {
        Object.entries(ud.attributeDictionaries).forEach(([dictName, dict]: [string, any]) => {
            if (dict && typeof dict === 'object') {
                Object.entries(dict).forEach(([k, v]) => {
                    const cleanKey = `${dictName}.${k}`.toLowerCase();
                    const num = Number(v);
                    props[cleanKey] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
                    props[String(k).toLowerCase()] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
                });
            }
        });
    }

    // 5. IFC Property Sets (Psets)
    if (ud.psets && typeof ud.psets === 'object') {
        Object.entries(ud.psets).forEach(([psetName, pset]: [string, any]) => {
            if (pset && typeof pset === 'object') {
                Object.entries(pset).forEach(([k, v]) => {
                    const cleanKey = `${psetName}.${k}`.toLowerCase();
                    const num = Number(v);
                    props[cleanKey] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
                    props[String(k).toLowerCase()] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
                });
            }
        });
    }

    // 6. Revit Parameters
    if (ud.parameters && typeof ud.parameters === 'object') {
        Object.entries(ud.parameters).forEach(([k, v]) => {
            if (k && v !== undefined) {
                const cleanKey = String(k).trim().toLowerCase();
                const num = Number(v);
                props[cleanKey] = (!isNaN(num) && String(num) === String(v).trim()) ? num : String(v).trim();
            }
        });
    }

    // 7. Bounding Box Dimensions
    if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
            const size = new THREE.Vector3();
            mesh.geometry.boundingBox.getSize(size);
            props['width'] = Number(size.x.toFixed(2));
            props['depth'] = Number(size.y.toFixed(2));
            props['height'] = Number(size.z.toFixed(2));
        }
    }

    // 8. Material Name
    if (mesh.material) {
        if (Array.isArray(mesh.material)) {
            const names = mesh.material.map((m: any) => m.name || '').filter(Boolean).join(', ');
            if (names) props['material'] = names;
        } else if ((mesh.material as any).name) {
            props['material'] = String((mesh.material as any).name);
        }
    }

    return props;
}

/**
 * ElementSearchService
 * Indexes and queries 3D CAD and BIM elements across Rhino, SketchUp, IFC, Revit, DWG, and Blender models.
 * Supports keyword queries, key-value filters (e.g. material:steel), and numeric comparisons (e.g. height>3).
 * Uses background time-slicing and interaction auto-pausing to maintain 60 FPS camera orbiting.
 */
export class ElementSearchService {
    private indexedElements: IndexedElement[] = [];
    private isIndexing = false;
    private isCameraActive = false;
    private pendingMeshes: { mesh: THREE.Mesh; modelName: string }[] = [];
    private indexBuildToken = 0;

    constructor() {
        // Monitor camera activity to auto-pause background indexing during active orbit
        if (typeof window !== 'undefined') {
            window.addEventListener('pointerdown', (e) => {
                if (e.buttons === 1 || e.buttons === 2) {
                    this.isCameraActive = true;
                }
            });
            window.addEventListener('pointerup', () => {
                this.isCameraActive = false;
            });
        }
    }

    /**
     * Builds an in-memory search index of all meshes across active models.
     * Can run synchronously or resume partial background indexing.
     */
    public buildIndex(models: Map<string, THREE.Object3D>): void {
        this.indexBuildToken++;
        this.indexedElements = [];
        this.pendingMeshes = [];
        this.isIndexing = false;

        models.forEach((model) => {
            const modelName = model.name || 'Model';
            model.traverse((child) => {
                if (isRenderableObject(child) && child instanceof THREE.Mesh) {
                    this.indexSingleMesh(child, modelName);
                }
            });
        });
    }

    /**
     * Starts background non-blocking indexing immediately after model load.
     * Slices processing into 8ms chunks during idle time.
     * Auto-pauses whenever camera is orbiting.
     */
    public buildIndexAsync(
        models: Map<string, THREE.Object3D>,
        onComplete?: () => void
    ): void {
        const token = ++this.indexBuildToken;
        this.indexedElements = [];
        this.pendingMeshes = [];
        this.isIndexing = true;

        // Gather qualifying meshes
        models.forEach((model) => {
            const modelName = model.name || 'Model';
            model.traverse((child) => {
                if (isRenderableObject(child) && child instanceof THREE.Mesh) {
                    this.pendingMeshes.push({ mesh: child, modelName });
                }
            });
        });

        let cursor = 0;
        const total = this.pendingMeshes.length;

        const processSlice = () => {
            if (this.indexBuildToken !== token) return; // Superseded by new model load

            // If user is actively orbiting or dragging the camera, pause until camera rests
            if (this.isCameraActive) {
                scheduleNext(50);
                return;
            }

            const start = performance.now();
            const maxSliceMs = 8; // Enforce 8ms budget to safeguard 60 FPS

            while (cursor < total && (performance.now() - start) < maxSliceMs) {
                const item = this.pendingMeshes[cursor];
                this.indexSingleMesh(item.mesh, item.modelName);
                cursor++;
            }

            if (cursor < total) {
                scheduleNext();
            } else {
                this.isIndexing = false;
                this.pendingMeshes = [];
                onComplete?.();
                eventBus.emit('ELEMENT_SEARCH_INDEX_READY', { count: this.indexedElements.length });
            }
        };

        const scheduleNext = (delayMs?: number) => {
            if (typeof window !== 'undefined' && 'requestIdleCallback' in window && !delayMs) {
                (window as any).requestIdleCallback(processSlice, { timeout: 1500 });
            } else {
                setTimeout(processSlice, delayMs || 16);
            }
        };

        scheduleNext();
    }

    private indexSingleMesh(child: THREE.Mesh, modelName: string): void {
        const attrs = child.userData?.attributes || {};
        const spatialInfo = getMeshSpatialInfo(child);

        const category = String(
            child.userData?.category ||
            child.userData?.ifcType ||
            attrs.category ||
            attrs.objectType ||
            attrs.type ||
            (child.userData?.definitionName ? 'Component' : 'Geometry')
        );

        const name = String(
            attrs.name ||
            child.name ||
            child.userData?.definitionName ||
            `${category} [${child.id}]`
        );

        const id = String(
            attrs.id ||
            child.userData?.globalId ||
            child.userData?.expressId ||
            child.userData?.id ||
            child.uuid
        );

        const layer = spatialInfo.layerName || 'Default';
        const storey = spatialInfo.storeyName || 'Unassigned';
        const family = String(child.userData?.family || child.userData?.familyName || attrs.family || attrs.familyName || '');
        const type = String(child.userData?.type || child.userData?.typeName || attrs.type || attrs.typeName || '');

        const properties = extractMeshProperties(child);
        const propTokens = Object.entries(properties)
            .map(([k, v]) => `${k}:${v}`)
            .join(' ');

        const searchableText = `${name} ${category} ${family} ${type} ${layer} ${storey} ${id} ${modelName} ${propTokens}`.toLowerCase();

        this.indexedElements.push({
            mesh: child,
            id,
            name,
            category,
            layer,
            storey,
            modelName,
            properties,
            searchableText
        });
    }

    /**
     * Parses a search query into structured text, key-value, and comparison clauses.
     */
    private parseQueryClauses(cleanQuery: string): SearchClause[] {
        const tokens = cleanQuery.split(/\s+/).filter(Boolean);
        const clauses: SearchClause[] = [];

        for (const token of tokens) {
            // Case 1: Numeric comparison operators (>=, <=, >, <)
            const compMatch = token.match(/^([a-zA-Z0-9_.-]+)(>=|<=|>|<)([0-9.-]+)$/);
            if (compMatch) {
                const key = compMatch[1].toLowerCase();
                const operator = compMatch[2] as '>' | '<' | '>=' | '<=';
                const val = parseFloat(compMatch[3]);
                if (!isNaN(val)) {
                    clauses.push({ type: 'comparison', raw: token, key, operator, val });
                    continue;
                }
            }

            // Case 2: Key-value matching (key:val or key=val)
            const kvMatch = token.match(/^([a-zA-Z0-9_.-]+)[:=](.+)$/);
            if (kvMatch) {
                const key = kvMatch[1].toLowerCase();
                const valStr = kvMatch[2].toLowerCase();
                clauses.push({ type: 'keyval', raw: token, key, val: valStr });
                continue;
            }

            // Case 3: Plain text token
            clauses.push({ type: 'text', raw: token.toLowerCase() });
        }

        return clauses;
    }

    /**
     * Queries the index for elements matching text, key-value, and numeric comparison filters.
     */
    public search(query: string, maxResults = 80): ElementSearchResult[] {
        const clean = query.trim();
        if (!clean) return [];

        // If background indexing is still running, flush remaining pending meshes immediately
        if (this.isIndexing && this.pendingMeshes.length > 0) {
            while (this.pendingMeshes.length > 0) {
                const item = this.pendingMeshes.pop();
                if (item) this.indexSingleMesh(item.mesh, item.modelName);
            }
            this.isIndexing = false;
        }

        const clauses = this.parseQueryClauses(clean);
        const results: ElementSearchResult[] = [];

        for (const element of this.indexedElements) {
            let matchedAll = true;
            let score = 0;
            const matchedBadges: string[] = [];

            for (const clause of clauses) {
                if (clause.type === 'comparison') {
                    const targetKey = clause.key!;
                    const targetVal = clause.val as number;
                    const op = clause.operator!;

                    let foundMatch = false;
                    for (const [propKey, propVal] of Object.entries(element.properties)) {
                        if (propKey.includes(targetKey) && typeof propVal === 'number') {
                            let pass = false;
                            if (op === '>') pass = propVal > targetVal;
                            else if (op === '<') pass = propVal < targetVal;
                            else if (op === '>=') pass = propVal >= targetVal;
                            else if (op === '<=') pass = propVal <= targetVal;

                            if (pass) {
                                foundMatch = true;
                                score += 40;
                                matchedBadges.push(`${propKey}: ${propVal}`);
                                break;
                            }
                        }
                    }

                    if (!foundMatch) {
                        matchedAll = false;
                        break;
                    }
                } else if (clause.type === 'keyval') {
                    const targetKey = clause.key!;
                    const targetVal = String(clause.val).toLowerCase();

                    // Check metadata shortcuts (name, layer, storey, category)
                    let foundMatch = false;
                    if (targetKey === 'layer' && element.layer.toLowerCase().includes(targetVal)) {
                        foundMatch = true;
                        score += 35;
                        matchedBadges.push(`Layer: ${element.layer}`);
                    } else if (targetKey === 'level' && element.storey.toLowerCase().includes(targetVal)) {
                        foundMatch = true;
                        score += 35;
                        matchedBadges.push(`Level: ${element.storey}`);
                    } else if (targetKey === 'type' && element.category.toLowerCase().includes(targetVal)) {
                        foundMatch = true;
                        score += 35;
                        matchedBadges.push(`Type: ${element.category}`);
                    } else {
                        // Check custom properties dictionary
                        for (const [propKey, propVal] of Object.entries(element.properties)) {
                            if (propKey.includes(targetKey) && String(propVal).toLowerCase().includes(targetVal)) {
                                foundMatch = true;
                                score += 35;
                                matchedBadges.push(`${propKey}: ${propVal}`);
                                break;
                            }
                        }
                    }

                    if (!foundMatch) {
                        matchedAll = false;
                        break;
                    }
                } else {
                    // Plain text search token
                    const token = clause.raw;
                    const idx = element.searchableText.indexOf(token);
                    if (idx === -1) {
                        matchedAll = false;
                        break;
                    }

                    // Score weighting
                    if (element.name.toLowerCase() === token) score += 50;
                    else if (element.category.toLowerCase() === token) score += 40;
                    else if (element.name.toLowerCase().startsWith(token)) score += 25;
                    else if (element.category.toLowerCase().startsWith(token)) score += 20;
                    else if (element.layer.toLowerCase().includes(token)) score += 10;
                    else score += 5;
                }
            }

            if (matchedAll) {
                results.push({ element, score, matchedBadges });
            }
        }

        results.sort((a, b) => b.score - a.score);
        return results.slice(0, maxResults);
    }

    /**
     * Gets total indexed element count.
     */
    public get totalElements(): number {
        return this.indexedElements.length + this.pendingMeshes.length;
    }

    /**
     * Isolates a collection of meshes in the scene.
     */
    public isolateMeshes(models: Map<string, THREE.Object3D>, targetMeshes: THREE.Mesh[]): void {
        const targetSet = new Set(targetMeshes);
        models.forEach((model) => {
            model.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                    child.visible = targetSet.has(child);
                }
            });
        });
    }

    /**
     * Restores full visibility of all meshes in the scene.
     */
    public restoreVisibility(models: Map<string, THREE.Object3D>): void {
        models.forEach((model) => {
            model.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                    child.visible = true;
                }
            });
        });
    }
}
