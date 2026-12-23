import * as THREE from 'three';

export interface MeshSpatialInfo {
    layerName: string;
    storeyName: string;
    layerIndex?: number;
    layerId?: string;
    storeyElevation?: number;
}

export type RenderableObject = THREE.Mesh | THREE.Line | THREE.LineSegments | THREE.LineLoop | THREE.Points;

const ANNOTATION_CATEGORY_PATTERNS = [
    'annotation',
    'dimension',
    'detail item',
    'text note',
    'model line',
    'separation line',
    'area boundary',
    'boundary line',
    'reference plane',
    'reference line',
    'callout',
    'section line',
    'elevation mark',
    'symbol',
    'keynote',
    'scope box',
    'grid',
    'level',
    'room tag',
    'space tag',
    'area tag',
    'spot elevation',
    'independent tag',
    'drafting'
];

const DATUM_CATEGORY_NAMES = new Set([
    'level',
    'levels',
    'grid',
    'grids',
    'structural grid',
    'structural grids',
    'structural_grid',
    'structural_grids'
]);

export function isDatumCategoryOrLayer(name: string): boolean {
    return typeof name === 'string' && DATUM_CATEGORY_NAMES.has(name.trim().toLowerCase());
}

export function isAnnotationCategoryOrLayer(name: string): boolean {
    if (!name || typeof name !== 'string') return false;
    const clean = name.trim().toLowerCase();
    return ANNOTATION_CATEGORY_PATTERNS.some((pattern) => clean.includes(pattern));
}

/**
 * Determines if a BIM category or CAD layer should be hidden by default in 3D views.
 */
export function isDefaultHiddenCategoryOrLayer(name: string, isAnnotation = false): boolean {
    if (!name || typeof name !== 'string') return false;
    const clean = name.trim().toLowerCase();
    if (isDatumCategoryOrLayer(clean)) return false;
    if (
        clean === 'model line' ||
        clean === 'model lines' ||
        clean === 'detail item' ||
        clean === 'detail items' ||
        clean === 'filled region' ||
        clean === 'filled regions'
    ) {
        return false;
    }
    // Opening elements (IFC voids / penetrations)
    if (clean.startsWith('ifcopening') || clean.includes('openingelement') || clean.includes('opening_element')) {
        return true;
    }
    // Rooms and spatial volumes (Revit Rooms, Spaces, Areas, IFC Spaces)
    if (
        clean === 'rooms' ||
        clean === 'room' ||
        clean === 'ifcspace' ||
        clean === 'spaces' ||
        clean === 'space' ||
        clean === 'areas' ||
        clean === 'area'
    ) {
        return true;
    }
    return isAnnotation || isAnnotationCategoryOrLayer(clean);
}

/**
 * Hides default-hidden layers and meshes unless the user has explicitly set their visibility.
 */
export function applyDefaultLayerVisibility(object: THREE.Object3D): void {
    if (!object) return;
    const layers = (object as any).userData?.layers as any[] | undefined;
    const hiddenLayerIndices = new Set<number>();
    const hiddenLayerNames = new Set<string>();

    if (layers && Array.isArray(layers)) {
        layers.forEach((layer) => {
            if (isDefaultHiddenCategoryOrLayer(layer.name, layer.isAnnotation === true)) {
                if (layer._userVisibilitySet === undefined) {
                    layer.visible = false;
                }
                if (layer.visible === false) {
                    if (layer.id !== undefined) hiddenLayerIndices.add(Number(layer.id));
                    if (layer.originalIndex !== undefined) hiddenLayerIndices.add(Number(layer.originalIndex));
                    if (layer.index !== undefined) hiddenLayerIndices.add(Number(layer.index));
                    if (layer.name) hiddenLayerNames.add(layer.name.trim().toLowerCase());
                }
            }
        });
    }

    object.traverse((child: any) => {
        if (!isRenderableObject(child)) return;
        const info = getMeshSpatialInfo(child);
        const categoryNames = [
            child.userData?.ifcType,
            child.userData?.category,
            info.layerName
        ].filter((name): name is string => typeof name === 'string' && name.length > 0);
        const isDatum = categoryNames.some(isDatumCategoryOrLayer);
        const isAnnotation = !isDatum && Boolean(child.userData?.isAnnotation || child.userData?.attributes?.isAnnotation);
        const shouldBeHidden = categoryNames.some((name) => isDefaultHiddenCategoryOrLayer(name, isAnnotation)) ||
            (info.layerName && hiddenLayerNames.has(info.layerName.trim().toLowerCase())) ||
            (info.layerIndex !== undefined && hiddenLayerIndices.has(Number(info.layerIndex)));

        if (shouldBeHidden && child.userData._userVisibilitySet === undefined) {
            child.visible = false;
        }
    });
}

export function isRenderableObject(obj: any): obj is RenderableObject {
    if (!obj || !(obj instanceof THREE.Object3D)) return false;
    return !!(
        (obj as any).isMesh ||
        (obj as any).isLine ||
        (obj as any).isLineSegments ||
        (obj as any).isLineLoop ||
        (obj as any).isPoints ||
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.Points
    );
}

/**
 * Extracts normalized layer and spatial storey metadata from a 3D mesh or curve.
 */
export function getMeshSpatialInfo(mesh: THREE.Object3D): MeshSpatialInfo {
    const userData = mesh.userData || {};
    const attrs = userData.attributes || {};
    const storeyName = userData.storeyName || 'Unassigned Level';
    const layerName = userData.layer ?? userData.category ?? userData.ifcType ?? attrs.layerName ?? attrs.layer ?? 'General';
    const layerIndex = attrs.layerIndex ?? attrs.LayerIndex ?? userData.layerIndex;
    const layerId = attrs.layerId ?? userData.layerId;
    const storeyElevation = userData.storeyElevation;

    return {
        layerName,
        storeyName,
        layerIndex,
        layerId,
        storeyElevation
    };
}

/**
 * Clears any pre-computed layer mesh cache on a model root.
 */
export function invalidateLayerMeshIndex(object: THREE.Object3D): void {
    if (object && (object as any).userData) {
        delete (object as any).userData._layerMeshMap;
    }
}

/**
 * Pre-indexes all renderable meshes and curves by their layer identifiers in a single O(N) pass.
 * Eliminates repeated O(L x N) scene graph traversals.
 */
export function buildLayerMeshIndex(object: THREE.Object3D): Map<string, any[]> {
    if (!object) return new Map();
    const isPending = !!(object as any).userData?.hierarchyPending;
    if (!isPending && (object as any).userData?._layerMeshMap) {
        const cached = (object as any).userData._layerMeshMap as Map<string, any[]>;
        if (cached && cached.size > 0) {
            return cached;
        }
    }

    const map = new Map<string, any[]>();
    const register = (key: any, child: any) => {
        if (key === undefined || key === null || key === '') return;
        const clean = String(key).trim().toLowerCase();
        let arr = map.get(clean);
        if (!arr) {
            arr = [];
            map.set(clean, arr);
        }
        arr.push(child);
    };

    const rawLayers = ((object as any).userData?.layers as any[]) || [];

    object.traverse((child: any) => {
        if (!isRenderableObject(child)) return;
        const info = getMeshSpatialInfo(child);
        if (info.layerName) register(info.layerName, child);
        if (info.layerIndex !== undefined) {
            register(info.layerIndex, child);
            register(String(info.layerIndex), child);
            if (rawLayers.length > 0) {
                const fromArr = rawLayers[info.layerIndex];
                if (fromArr) {
                    if (fromArr.id) register(fromArr.id, child);
                    if (fromArr.name) register(fromArr.name, child);
                }
            }
        }
        if (info.layerId) register(info.layerId, child);
    });

    if (!object.userData) object.userData = {};
    if (!isPending && map.size > 0) {
        object.userData._layerMeshMap = map;
    }
    return map;
}

/**
 * Collects all meshes and curves in an Object3D hierarchy that match a specific layer.
 */
export function getMeshesForLayer(layer: any, object: THREE.Object3D, visibleOnly = true): any[] {
    if (!object) return [];
    const index = buildLayerMeshIndex(object);

    const keys = new Set<string>();
    const collectNode = (node: any) => {
        if (!node) return;
        if (node.index !== undefined && typeof node.index === 'number') keys.add(String(node.index));
        if (node.originalIndex !== undefined && typeof node.originalIndex === 'number') keys.add(String(node.originalIndex));
        if (node.name && typeof node.name === 'string') keys.add(node.name.trim().toLowerCase());
        if (node.id) keys.add(String(node.id).trim().toLowerCase());
        if (Array.isArray(node.children)) {
            node.children.forEach(collectNode);
        }
    };
    collectNode(layer);

    const matchedMeshes = new Set<any>();
    for (const k of keys) {
        const arr = index.get(k);
        if (arr) {
            for (let i = 0; i < arr.length; i++) {
                matchedMeshes.add(arr[i]);
            }
        }
    }

    const result = Array.from(matchedMeshes);
    return visibleOnly ? result.filter(m => m.visible) : result;
}

/**
 * Collects all meshes and curves in an Object3D hierarchy for a specific storey and layer type.
 */
export function getMeshesForStoreyType(
    object: THREE.Object3D,
    targetStorey: string,
    targetType: string,
    visibleOnly = true
): any[] {
    const meshes: any[] = [];

    object.traverse((child: any) => {
        if (!isRenderableObject(child)) return;
        if (visibleOnly && !child.visible) return;

        const info = getMeshSpatialInfo(child);
        if (info.storeyName === targetStorey && info.layerName === targetType) {
            meshes.push(child);
        }
    });

    return meshes;
}
