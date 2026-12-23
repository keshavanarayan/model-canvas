import * as THREE from 'three';

/**
 * Standard Prevue brand highlight materials (Amber Yellow 0xf59e0b).
 * Unified across 3D object selection, layer hierarchy hover, and inspection.
 */
export const PREVUE_HIGHLIGHT_COLOR = 0xf59e0b;

export const createHighlightMeshMaterial = (): THREE.MeshStandardMaterial => {
    return new THREE.MeshStandardMaterial({
        color: PREVUE_HIGHLIGHT_COLOR,
        transparent: true,
        opacity: 0.6,
        roughness: 0.1,
        metalness: 0.8,
        side: THREE.DoubleSide,
        emissive: PREVUE_HIGHLIGHT_COLOR,
        emissiveIntensity: 0.2
    });
};

export const createHighlightLineMaterial = (): THREE.LineBasicMaterial => {
    return new THREE.LineBasicMaterial({
        color: PREVUE_HIGHLIGHT_COLOR,
        linewidth: 2
    });
};

export const createHighlightPointsMaterial = (): THREE.PointsMaterial => {
    return new THREE.PointsMaterial({
        color: PREVUE_HIGHLIGHT_COLOR,
        size: 4
    });
};

/**
 * Creates default fallback AEC grey material with DoubleSide rendering.
 */
export const createFallbackStandardMaterial = (): THREE.MeshStandardMaterial => {
    return new THREE.MeshStandardMaterial({
        color: 0xd4d4d8,
        side: THREE.DoubleSide
    });
};

/**
 * Validates and sanitizes mesh materials, replacing missing, boolean, or corrupt materials
 * with standard AEC DoubleSide fallback materials.
 */
export const sanitizeMeshMaterials = (mesh: THREE.Mesh): void => {
    if (!mesh) return;

    if (!mesh.material || typeof mesh.material !== 'object' || (mesh.material as any) === true) {
        mesh.material = createFallbackStandardMaterial();
        return;
    }

    const sanitizeSingleMaterial = (mat: any): THREE.Material => {
        if (!mat || typeof mat !== 'object' || mat === true) {
            return createFallbackStandardMaterial();
        }
        return mat;
    };

    if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(sanitizeSingleMaterial);
    } else {
        mesh.material = sanitizeSingleMaterial(mesh.material);
    }
};
