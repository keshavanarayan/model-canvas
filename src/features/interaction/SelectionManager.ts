import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import * as OBF from "@thatopen/components-front";
import { createHighlightMeshMaterial } from '../../shared/Materials';
import { getNormalizedPointerCoords } from '../../shared/DOMUtils';
import { ViewportManager } from '../viewports/ViewportManager';

/**
 * SelectionManager handles 3D object picking, highlighting, 
 * and the "Focus Mode" (ghosting of non-selected elements).
 */
export class SelectionManager {
    private world: OBC.World;
    
    public selectedMeshes: Set<THREE.Object3D> = new Set();
    private originalMaterialsMap = new Map<THREE.Object3D, THREE.Material | THREE.Material[]>();
    private hoverMaterialsMap = new Map<THREE.Object3D, THREE.Material | THREE.Material[]>();
    
    private selectionMaterial = createHighlightMeshMaterial();

    private raycaster = new THREE.Raycaster();
    private mouse = new THREE.Vector2();
    private static readonly _scratchBox = new THREE.Box3();
    public selectedInstanceId: number | null = null;
    private instanceProxyMesh: THREE.Mesh | null = null;

    // Focus Mode State
    public isFocusMode = false;
    public focusOpacity = 0.2;
    private ghostMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.2,
        roughness: 0.1,
        metalness: 0.1,
        side: THREE.DoubleSide
    });
    private lineSelectionMaterial = new THREE.LineBasicMaterial({
        color: 0x10b981,
        linewidth: 2
    });
    private focusGhostOriginals = new Map<string, THREE.Material | THREE.Material[]>();

    constructor(world: OBC.World) {
        this.world = world;
        (this.raycaster as any).firstHitOnly = true;
        if (this.raycaster.params) {
            (this.raycaster.params as any).Line = { threshold: 0.2 };
        }
    }

    public get selectedMesh(): THREE.Object3D | null {
        return this.selectedMeshes.size > 0 ? Array.from(this.selectedMeshes)[0] : null;
    }

    public setHover(meshes: any[]) {
        this.clearHover();
        for (const mesh of meshes) {
            if (!mesh || !(mesh instanceof THREE.Object3D)) continue;
            if (this.selectedMeshes.has(mesh)) continue;
            this.hoverMaterialsMap.set(mesh, (mesh as any).material);
            if ((mesh as any).isLine || mesh instanceof THREE.Line) {
                (mesh as any).material = this.lineSelectionMaterial;
            } else {
                (mesh as any).material = this.selectionMaterial;
            }
        }
    }

    public clearHover() {
        if (this.hoverMaterialsMap.size === 0) return;
        for (const [mesh, orig] of this.hoverMaterialsMap.entries()) {
            if (!this.selectedMeshes.has(mesh)) {
                (mesh as any).material = orig;
            }
        }
        this.hoverMaterialsMap.clear();
    }

    public select(mesh: any, multiSelect = false) {
        this.clearHover();
        if (!multiSelect) {
            this.clear();
            this.addMesh(mesh);
        } else {
            if (this.selectedMeshes.has(mesh)) {
                this.removeMesh(mesh);
            } else {
                this.addMesh(mesh);
            }
        }
        this.updateOutlines();
    }

    /**
     * Fast batch selection of multiple meshes with a single outline update.
     * Prevents UI hangs and avoids O(n^2) postproduction updates on large selections.
     */
    public selectBatch(meshes: any[], multiSelect = false) {
        this.clearHover();
        if (!multiSelect) {
            this.clear();
            for (const m of meshes) {
                if (m && m instanceof THREE.Object3D) {
                    this.addMesh(m);
                }
            }
        } else {
            for (const m of meshes) {
                if (m && m instanceof THREE.Object3D) {
                    if (this.selectedMeshes.has(m)) {
                        this.removeMesh(m);
                    } else {
                        this.addMesh(m);
                    }
                }
            }
        }
        this.updateOutlines();
    }

    public selectMultiple(meshes: any[]) {
        this.selectBatch(meshes, false);
    }

    private clearInstanceProxy() {
        if (this.instanceProxyMesh) {
            this.instanceProxyMesh.removeFromParent();
            this.instanceProxyMesh = null;
        }
    }

    private addMesh(mesh: any) {
        if (this.selectedMeshes.has(mesh)) return;
        this.selectedMeshes.add(mesh);
        mesh.userData.isSelected = true;

        if (mesh instanceof THREE.InstancedMesh && this.selectedInstanceId !== null) {
            this.clearInstanceProxy();
            const matrix = new THREE.Matrix4();
            mesh.getMatrixAt(this.selectedInstanceId, matrix);
            mesh.updateWorldMatrix(true, false);
            const worldMat = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, matrix);

            this.instanceProxyMesh = new THREE.Mesh(mesh.geometry, this.selectionMaterial);
            this.instanceProxyMesh.applyMatrix4(worldMat);
            this.instanceProxyMesh.name = 'Prevue-InstanceSelectionProxy';
            this.instanceProxyMesh.raycast = () => {};
            this.world.scene.three.add(this.instanceProxyMesh);

            mesh.userData._selectedInstanceId = this.selectedInstanceId;
            mesh.userData._selectedInstanceMatrix = worldMat;
        } else {
            this.originalMaterialsMap.set(mesh, (mesh as any).material);
            if ((mesh as any).isLine || mesh instanceof THREE.Line) {
                (mesh as any).material = this.lineSelectionMaterial;
            } else {
                (mesh as any).material = this.selectionMaterial;
            }
        }
    }

    private removeMesh(mesh: any) {
        if (!this.selectedMeshes.has(mesh)) return;
        if (mesh instanceof THREE.InstancedMesh) {
            this.clearInstanceProxy();
            delete mesh.userData._selectedInstanceId;
            delete mesh.userData._selectedInstanceMatrix;
        } else {
            const orig = this.originalMaterialsMap.get(mesh);
            if (orig) {
                (mesh as any).material = orig;
            }
            this.originalMaterialsMap.delete(mesh);
        }
        mesh.userData.isSelected = false;
        this.selectedMeshes.delete(mesh);
    }

    /**
     * Clears current selection and restores original materials.
     */
    public clear() {
        this.clearHover();
        this.clearInstanceProxy();
        this.selectedInstanceId = null;
        for (const mesh of this.selectedMeshes) {
            if (mesh instanceof THREE.InstancedMesh) {
                delete mesh.userData._selectedInstanceId;
                delete mesh.userData._selectedInstanceMatrix;
            } else {
                const orig = this.originalMaterialsMap.get(mesh);
                if (orig) {
                    (mesh as any).material = orig;
                }
            }
            mesh.userData.isSelected = false;
        }
        this.selectedMeshes.clear();
        this.originalMaterialsMap.clear();

        if (this.isFocusMode) {
            this.isFocusMode = false;
            this.updateFocusMode();
        }

        const renderer = this.world.renderer as OBF.PostproductionRenderer;
        if (renderer && renderer.postproduction) {
            try {
                const pp = renderer.postproduction as any;
                const outlinePass = pp._simpleOutlinePass || pp.outlinePass;
                if (outlinePass) {
                    outlinePass.selectedObjects = [];
                }
            } catch {
                // Outline pass not initialized
            }
        }
        if (this.world?.renderer) {
            (this.world.renderer as any).needsUpdate = true;
            if (typeof (this.world.renderer as any).update === 'function') {
                (this.world.renderer as any).update();
            }
        }
    }

    private updateOutlines() {
        const renderer = this.world.renderer as OBF.PostproductionRenderer;
        if (renderer && renderer.postproduction) {
            try {
                const pp = renderer.postproduction as any;
                const outlinePass = pp._simpleOutlinePass || pp.outlinePass;
                if (outlinePass) {
                    const selectedArray = Array.from(this.selectedMeshes);
                    // Cap outline pass targets to prevent GPU pipeline stalling on massive selections
                    const outlineTargets = selectedArray.slice(0, 80);
                    outlinePass.selectedObjects = outlineTargets;
                    outlineTargets.forEach(mesh => {
                        mesh.traverse((obj: THREE.Object3D) => obj.layers.enable(1));
                    });
                    renderer.postproduction.update();
                }
            } catch {
                // Outline pass not initialized
            }
        }
        if (this.world?.renderer) {
            (this.world.renderer as any).needsUpdate = true;
            if (typeof (this.world.renderer as any).update === 'function') {
                (this.world.renderer as any).update();
            }
        }
    }

    /**
     * Toggles Focus Mode (ghosting all non-selected meshes).
     * @returns Returns the new state of focus mode.
     */
    public toggleFocusMode(): boolean {
        this.isFocusMode = !this.isFocusMode;
        this.updateFocusMode();
        return this.isFocusMode;
    }

    /**
     * Applies ghost materials or restores originals based on isFocusMode state.
     */
    public updateFocusMode() {
        if (!this.world || !this.world.meshes) return;

        for (const mesh of this.world.meshes) {
            if (!(mesh instanceof THREE.Mesh)) continue;
            
            // Skip currently selected meshes
            if (this.selectedMeshes.has(mesh)) continue;

            if (this.isFocusMode) {
                if (!this.focusGhostOriginals.has(mesh.uuid)) {
                    this.focusGhostOriginals.set(mesh.uuid, mesh.material);
                }
                mesh.material = this.ghostMaterial;
            } else {
                const original = this.focusGhostOriginals.get(mesh.uuid);
                if (original) {
                    mesh.material = original;
                }
            }
        }

        if (!this.isFocusMode) {
            this.focusGhostOriginals.clear();
        }
    }

    /**
     * Dynamic update for ghosting opacity.
     */
    public setGhostOpacity(opacity: number) {
        this.focusOpacity = opacity;
        this.ghostMaterial.opacity = opacity;
    }

    /**
     * Performs raycasting to pick a mesh from the container.
     * Bounding-box pre-filter eliminates O(n) full-mesh scan on large models (#2).
     */
    public pick(event: MouseEvent, container: HTMLElement): THREE.Object3D | null {
        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this.world.camera.three as THREE.PerspectiveCamera;
        if (vm) {
            const target = vm.resolvePointerTarget(event);
            this.mouse.copy(target.ndc);
            camera = target.camera;
        } else {
            getNormalizedPointerCoords(event, container, this.mouse);
        }

        this.raycaster.setFromCamera(this.mouse, camera);

        const visibleMeshes = Array.from(this.world.meshes).filter(
            m => (m.visible || m.userData._wasVisibleBeforeOrbit) && (m as any).geometry
        );

        // Pre-filter: only test meshes whose bounding box intersects the ray (#2)
        const box = SelectionManager._scratchBox;
        const candidates = visibleMeshes.filter(m => {
            const geo = (m as any).geometry;
            if (geo?.boundingBox) {
                box.copy(geo.boundingBox).applyMatrix4(m.matrixWorld);
                return this.raycaster.ray.intersectsBox(box);
            }
            return true; // no bounding box: include as candidate
        });

        const meshesToTest = candidates.length > 0 ? candidates : visibleMeshes;
        const intersects = this.raycaster.intersectObjects(meshesToTest);

        if (intersects.length > 0) {
            const hit = intersects[0];
            if (hit.object instanceof THREE.InstancedMesh && hit.instanceId !== undefined) {
                this.selectedInstanceId = hit.instanceId;
            } else {
                this.selectedInstanceId = null;
            }
            return hit.object;
        }

        this.selectedInstanceId = null;
        return null;
    }
}
