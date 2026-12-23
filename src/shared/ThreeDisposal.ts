import * as THREE from 'three';

/**
 * ThreeDisposal
 * Provides systematic traversal and disposal of Three.js objects,
 * geometries, materials, and attached textures to prevent GPU VRAM leaks.
 */

export function disposeMaterial(material: THREE.Material): void {
    if (!material) return;

    // Dispose any textures attached to the material
    for (const key of Object.keys(material)) {
        const val = (material as any)[key];
        if (val && typeof val === 'object' && val.isTexture && typeof val.dispose === 'function') {
            val.dispose();
        }
    }

    material.dispose();
}

export function disposeMesh(mesh: THREE.Mesh): void {
    if (!mesh) return;

    // Dispose geometry and its buffer attributes
    if (mesh.geometry) {
        for (const attrName in mesh.geometry.attributes) {
            const attr = mesh.geometry.attributes[attrName];
            if (attr && typeof (attr as any).dispose === 'function') {
                (attr as any).dispose();
            }
        }
        mesh.geometry.dispose();
    }

    // Dispose material(s)
    if (mesh.material) {
        if (Array.isArray(mesh.material)) {
            mesh.material.forEach((mat) => disposeMaterial(mat));
        } else {
            disposeMaterial(mesh.material);
        }
    }
}

export function disposeObject3D(root: THREE.Object3D): void {
    if (!root) return;

    root.traverse((child) => {
        if (child instanceof THREE.Mesh) {
            disposeMesh(child);
        } else if (child instanceof THREE.Line || child instanceof THREE.Points) {
            if (child.geometry) child.geometry.dispose();
            if (child.material) {
                if (Array.isArray(child.material)) {
                    child.material.forEach((mat) => disposeMaterial(mat));
                } else {
                    disposeMaterial(child.material);
                }
            }
        } else if (child instanceof THREE.Light && typeof (child as any).dispose === 'function') {
            (child as any).dispose();
        }
    });

    if (root.parent) {
        root.parent.remove(root);
    }
}
