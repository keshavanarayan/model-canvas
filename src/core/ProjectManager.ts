import * as THREE from 'three';
import { ViewerCore } from './ViewerCore';
import { AssetManager } from './AssetManager';
import { eventBus } from '../shared/EventBus';
import type { Project } from '../shared/Types';
import { RHINO_UNIT_SYSTEMS } from '../shared/RhinoUtils';
import { disposeObject3D } from '../shared/ThreeDisposal';
import { sanitizeMeshMaterials } from '../shared/Materials';
import { applyCadLineThemeToModels } from './CadThemeUtils';
import { hideLoading, showStreamingPill, hideStreamingPill } from '../shared/DOMUtils';

// Module-level static scratch objects to eliminate GC allocations during camera framing
const _scratchSphere = new THREE.Sphere();
const _scratchBox = new THREE.Box3();
const _scratchVec1 = new THREE.Vector3();
const _scratchVec2 = new THREE.Vector3();

/**
 * Orchestrates high-level project tasks.
 * Coordinates between assets, the viewer engine, and global state.
 */
export class ProjectManager {
    public currentProjectId: string | null = null;
    public currentProject: Project | null = null;

    // Track multiple models for linking/federation
    public loadedModels: Map<string, THREE.Object3D> = new Map();
    public loadedFragmentModels: Map<string, any> = new Map();
    public modelUnitId: number = 4; // Default to Meters

    private viewer: ViewerCore;
    private assetManager: AssetManager;
    private cachedCombinedBounds: THREE.Box3 | null = null;

    constructor(viewer: ViewerCore, assetManager: AssetManager) {
        this.viewer = viewer;
        this.assetManager = assetManager;

        eventBus.on('LAYER_VISIBILITY_CHANGED', () => this.invalidateCombinedBounds());
        eventBus.on('MODEL_ALIGNMENT_CONFIRMED', () => this.invalidateCombinedBounds());
        eventBus.on('THEME_CHANGED', ({ isDark }: { isDark: boolean }) => {
            this.applyCadLineTheme(isDark);
        });
        eventBus.on('PROJECT_LOADED', () => {
            this.invalidateCombinedBounds();
            if (this.is2DOnlyScene()) {
                const pp = this.viewer.world.renderer?.postproduction as any;
                if (pp) pp.enabled = false;
            }
        });
        eventBus.on('VIEW_MODE_CHANGED', () => {
            if (this.is2DOnlyScene()) {
                const pp = this.viewer.world.renderer?.postproduction as any;
                if (pp) pp.enabled = false;
            }
        });
    }

    public applyCadLineTheme(isDark?: boolean): void {
        applyCadLineThemeToModels(this.loadedModels.values(), isDark);
    }

    public invalidateCombinedBounds(): void {
        this.cachedCombinedBounds = null;
    }

    /**
     * Loads a project by ID and URL.
     */
    public async loadProject(
        project: Project,
        options: { force?: boolean, incremental?: boolean, headers?: Record<string, string> } = {},
        onProgress?: (msg: string, pct: number) => void
    ) {
        const { force = false, incremental = false, headers } = options;
        if (import.meta.env.DEV) {
            console.info(`[ProjectManager] loadProject (id: ${project.id}, incremental: ${incremental})`, { project, options });
            console.debug(`[ProjectManager] Starting load process for project: ${project.name}`);
        }

        if (!incremental) {
            this.unloadAllModels();
            this.currentProjectId = project.id;
            this.currentProject = project;
        }

        try {
            if (import.meta.env.DEV) {
                console.debug(`[ProjectManager] Fetching assets for: ${project.file_url}`);
            }

            let streamingActive = false;
            let streamingModelAdded = false;

            const handleChunk = (chunkMeshes: THREE.Mesh[], count: number, total: number, streamRoot?: THREE.Object3D) => {
                if (!streamingActive) {
                    streamingActive = true;
                    // Dismiss the full-screen modal immediately on the very first chunk!
                    hideStreamingPill();
            hideLoading();
                    document.body.classList.remove('is-landing');
                    document.getElementById('modal-empty-state')?.classList.add('hidden');

                    if (streamRoot && !streamingModelAdded) {
                        streamingModelAdded = true;
                        this.viewer.world.scene.three.add(streamRoot);
                    }

                    showStreamingPill(`Streaming building geometry (${count.toLocaleString()}/${total.toLocaleString()})...`);

                    try {
                        this.zoomExtents(false, true);
                    } catch { }
                } else {
                    showStreamingPill(`Streaming building geometry (${count.toLocaleString()}/${total.toLocaleString()})...`);
                }

                for (const mesh of chunkMeshes) {
                    if (mesh instanceof THREE.Mesh) {
                        mesh.frustumCulled = true;
                        sanitizeMeshMaterials(mesh);
                        this.viewer.world.meshes.add(mesh);
                    }
                }
            };
            const { model, units, docStrings, processedBuffer: _processedBuffer } = await this.assetManager.loadModel(
                project.file_url,
                force,
                (msg, pct) => {
                    if (onProgress) onProgress(msg, pct);
                    eventBus.emit('PROJECT_LOADING_PROGRESS', { msg, pct });
                },
                project.name,
                headers,
                project.format,
                handleChunk,
                project.file_url.startsWith('blob:') ? project.file_modified_at : undefined
            );

            // Use project ID as unique key
            const modelKey = project.id;
            model.name = project.name; // Keep for UI labeling
            if (project.format) {
                model.userData.format = project.format;
            }

            this.loadedModels.set(modelKey, model);

            // If primary model, set active workspace units
            if (!incremental) {
                this.modelUnitId = units;
            }

            // ── Real-World Scale Normalization ──
            // Each federated model can have different original units (e.g. Model A in mm, Model B in meters)
            // Scaling each model by its unit factor normalizes the shared 3D Three.js world space to 1 unit = 1 meter.
            const unitInfo = RHINO_UNIT_SYSTEMS[units] || RHINO_UNIT_SYSTEMS[4];
            const factor = unitInfo.factor;

            model.matrixAutoUpdate = true;
            model.scale.setScalar(factor);
            model.updateMatrix();
            model.updateWorldMatrix(true, true);

            // 1. Add to Three.js scene
            if (!this.viewer.world.scene.three.children.includes(model)) {
                this.viewer.world.scene.three.add(model);
            }

            // 2. Register all meshes with the viewer world
            model.traverse((child) => {
                if (child !== model) {
                    child.matrixAutoUpdate = false;
                }
                const isRenderable = (child as any).isMesh || (child as any).isLine || (child as any).isPoints || child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
                if (isRenderable) {
                    child.frustumCulled = true;
                    if ((child as any).geometry && (child as any).geometry.attributes?.position && (child as any).geometry.attributes.position.count > 0) {
                        // Bounding sphere is needed for Three.js frustum culling.
                        // Bounding box is deferred to on-demand calculation to minimize initial load time.
                        if (!(child as any).geometry.boundingSphere) (child as any).geometry.computeBoundingSphere();
                    }
                    if (child instanceof THREE.Mesh) {
                        sanitizeMeshMaterials(child);
                    }
                    this.viewer.world.meshes.add(child as THREE.Mesh);
                }
            });



            this.invalidateCombinedBounds();
            console.info('[ProjectManager] Model registered in scene:', {
                modelName: model.name,
                childrenCount: model.children.length,
                sceneBounds: model.userData?.sceneBounds,
                scale: model.scale.toArray(),
                is2D: this.is2DOnlyScene()
            });
            console.info(`[ProjectManager] Federated model loaded. Total models: ${this.loadedModels.size}`);

            // Apply 2D navigation constraints for 2D CAD formats (DWG, DXF, PDF)
            await this.applyCameraNavigationConstraints();

            // Apply correct contrast colors to CAD lines for current theme
            this.applyCadLineTheme();

            // Auto-zoom to combined extents immediately with standard Top-Front-Right isometric orientation
            try {
                await this.zoomExtents(false, true);
            } catch (zoomErr) {
                console.warn('[ProjectManager] Initial zoomExtents skipped:', zoomErr);
            }

            // Dismiss loading overlay immediately so 3D model is visible without waiting for secondary feature subscribers
            hideStreamingPill();
            hideLoading();
            document.body.classList.remove('is-landing');
            document.getElementById('modal-empty-state')?.classList.add('hidden');

            eventBus.emit('PROJECT_LOADED', { project, model, units, docStrings, incremental });
        } catch (error: any) {
            hideStreamingPill();
            console.error('[ProjectManager] Failed to load project:', error);
            eventBus.emit('PROJECT_LOAD_ERROR', error.message);
            throw error;
        }
    }

    public unloadAllModels() {
        hideStreamingPill();
        console.warn('[ProjectManager] Purging all models from scene.');
        this.loadedModels.forEach((model) => {
            this.viewer.world.scene.three.remove(model);
            disposeObject3D(model);
        });

        // Dispose ThatOpen fragment models
        this.loadedFragmentModels.forEach((fragModel, key) => {
            try {
                if (typeof fragModel.dispose === 'function') fragModel.dispose();
                this.viewer.fragments?.list?.delete(key);
            } catch (err) {
                console.warn('[ProjectManager] Error disposing fragment model:', err);
            }
        });

        this.loadedModels.clear();
        this.loadedFragmentModels.clear();
        this.viewer.world.meshes.clear(); // Complete wipe for new primary model

        this.currentProjectId = null;
        this.currentProject = null;
        this.invalidateCombinedBounds();

        this.applyCameraNavigationConstraints();
        eventBus.emit('PROJECT_UNLOADED');
    }

    /**
     * Checks if the active scene contains only 2D drawings (DWG, DXF, PDF).
     */
    public is2DOnlyScene(): boolean {
        if (this.loadedModels.size === 0) return false;
        for (const [id, model] of this.loadedModels.entries()) {
            const format = (model.userData?.format || (this.currentProject?.id === id ? this.currentProject?.format : '') || '').toLowerCase().replace('.', '');
            const name = (model.name || '').toLowerCase();
            const is2D = format.includes('dwg') || format.includes('dxf') || format.includes('pdf') || /\.(dwg|dxf|pdf)$/i.test(name);
            if (!is2D) return false;
        }
        return true;
    }

    /**
     * Locks 3D orbit for standalone 2D drawings (DWG, DXF, PDF) and enables pure 2D pan and zoom.
     * Restores standard 3D orbit when 3D models are present.
     */
    public async applyCameraNavigationConstraints(): Promise<void> {
        const controls = (this.viewer.world.camera.controls as any);
        if (!controls) return;

        const viewCubeEl = document.getElementById('viewcube-container');

        if (this.is2DOnlyScene()) {
            if (this.viewer.world.camera?.projection) {
                try {
                    await this.viewer.world.camera.projection.set('Orthographic');
                    eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Orthographic' });
                } catch { }
            }

            const activeCam = this.viewer.world.camera?.three as any;
            if (activeCam) {
                activeCam.up.set(0, 1, 0);
                if (typeof controls.updateCameraUp === 'function') {
                    controls.updateCameraUp();
                }
            }

            // Set camera to direct top-down view (North up) before locking rotation speeds
            const curTarget = new THREE.Vector3();
            if (typeof controls.getTarget === 'function') {
                controls.getTarget(curTarget);
            }
            controls.setLookAt(
                curTarget.x, curTarget.y - 0.0001, curTarget.z + 100,
                curTarget.x, curTarget.y, curTarget.z,
                false
            );

            // Lock 3D orbit: Left-click and right-click pan the drawing canvas
            controls.mouseButtons.left = 2; // ACTION.TRUCK (pan)
            controls.mouseButtons.right = 2; // ACTION.TRUCK (pan)
            if (controls.touches) {
                controls.touches.one = 128; // ACTION.TOUCH_TRUCK
            }
            controls.azimuthRotateSpeed = 0;
            controls.polarRotateSpeed = 0;
            controls.minPolarAngle = 0;
            controls.maxPolarAngle = Math.PI;
            controls.minAzimuthAngle = -Infinity;
            controls.maxAzimuthAngle = Infinity;

            if (activeCam && activeCam.isOrthographicCamera) {
                activeCam.near = -50000;
                activeCam.far = 50000;
                activeCam.updateProjectionMatrix();
            }

            const pp = this.viewer.world.renderer?.postproduction as any;
            if (pp) {
                pp.enabled = false;
                if (typeof pp.updateCamera === 'function') pp.updateCamera();
                if (activeCam && pp._basePass) pp._basePass.camera = activeCam;
            }

            viewCubeEl?.classList.remove('hidden');
            viewCubeEl?.classList.add('is-locked');
        } else {
            const threeCam = this.viewer.world.camera?.three;
            if (threeCam) {
                threeCam.up.set(0, 0, 1);
                if (typeof controls.updateCameraUp === 'function') {
                    controls.updateCameraUp();
                }
            }
            // Restore standard 3D orbit controls
            controls.mouseButtons.left = 1; // ACTION.ROTATE
            controls.mouseButtons.right = 2; // ACTION.TRUCK
            if (controls.touches) {
                controls.touches.one = 64; // ACTION.TOUCH_ROTATE
            }
            controls.azimuthRotateSpeed = 1;
            controls.polarRotateSpeed = 1;
            controls.minPolarAngle = 0;
            controls.maxPolarAngle = Math.PI;
            controls.minAzimuthAngle = -Infinity;
            controls.maxAzimuthAngle = Infinity;

            const pp = this.viewer.world.renderer?.postproduction as any;
            if (pp) {
                pp.enabled = true;
                if (typeof pp.updateCamera === 'function') pp.updateCamera();
                const activeCam = this.viewer.world.camera?.three;
                if (activeCam && pp._basePass) pp._basePass.camera = activeCam;
            }

            viewCubeEl?.classList.remove('is-locked');
        }
    }

    public unloadModel(projectId: string) {
        const model = this.loadedModels.get(projectId);
        if (model) {
            this.viewer.world.scene.three.remove(model);
            disposeObject3D(model);
            this.loadedModels.delete(projectId);
            this.invalidateCombinedBounds();

            // Re-sync mesh registry (expensive but necessary for multi-model deletion)
            this.viewer.world.meshes.clear();
            this.loadedModels.forEach(m => {
                m.traverse(child => {
                    const isRenderable = (child as any).isMesh || (child as any).isLine || (child as any).isPoints || child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
                    if (isRenderable) {
                        if (child instanceof THREE.Mesh) {
                            sanitizeMeshMaterials(child);
                        }
                        this.viewer.world.meshes.add(child as THREE.Mesh);
                    }
                });
            });
        }

        if (this.loadedModels.size === 0) {
            this.unloadAllModels();
        } else {
            this.zoomExtents(false);
        }
    }

    public async zoomExtents(transition: boolean = true, resetDirection: boolean = false): Promise<void> {
        if (!this.viewer?.world?.camera) return;
        await this.applyCameraNavigationConstraints();

        // Ensure camera aspect ratio matches current viewport dimensions
        if (typeof this.viewer.world.camera.updateAspect === 'function') {
            this.viewer.world.camera.updateAspect();
        }

        let combinedBox = this.cachedCombinedBounds ? this.cachedCombinedBounds.clone() : null;

        if (!combinedBox) {
            combinedBox = new THREE.Box3();

            // Fast-path 0: Check if loaded models provide precomputed scene bounds
            let hasPrecomputedBounds = false;
            if (this.loadedModels.size > 0) {
                this.loadedModels.forEach((model) => {
                    const sb = model.userData?.sceneBounds;
                    if (sb && sb.min && sb.max) {
                        model.updateWorldMatrix(true, false);
                        const bMin = sb.min;
                        const bMax = sb.max;
                        const corners = [
                            _scratchVec1.set(bMin[0], bMin[1], bMin[2]),
                            _scratchVec2.set(bMin[0], bMin[1], bMax[2]),
                            new THREE.Vector3(bMin[0], bMax[1], bMin[2]),
                            new THREE.Vector3(bMin[0], bMax[1], bMax[2]),
                            new THREE.Vector3(bMax[0], bMin[1], bMin[2]),
                            new THREE.Vector3(bMax[0], bMin[1], bMax[2]),
                            new THREE.Vector3(bMax[0], bMax[1], bMin[2]),
                            new THREE.Vector3(bMax[0], bMax[1], bMax[2])
                        ];
                        for (const c of corners) {
                            c.applyMatrix4(model.matrixWorld);
                            combinedBox!.expandByPoint(c);
                        }
                        hasPrecomputedBounds = true;
                    }
                });
            }

            // 1. Gather bounding box from registered world meshes (using fast-path bounding spheres/boxes)
            if (!hasPrecomputedBounds && this.viewer.world.meshes && this.viewer.world.meshes.size > 0) {
                this.viewer.world.meshes.forEach((mesh: THREE.Mesh) => {
                    if (!mesh.visible) return;
                    mesh.updateWorldMatrix(true, false);
                    const geom = mesh.geometry;
                    if (geom) {
                        if (geom.boundingBox) {
                            _scratchBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
                            combinedBox!.union(_scratchBox);
                            return;
                        }
                        if (!geom.boundingBox && typeof geom.computeBoundingBox === 'function') {
                            geom.computeBoundingBox();
                        }
                        if (geom.boundingBox) {
                            _scratchBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
                            combinedBox!.union(_scratchBox);
                            return;
                        }
                        if (geom.boundingSphere) {
                            _scratchSphere.copy(geom.boundingSphere).applyMatrix4(mesh.matrixWorld);
                            const r = _scratchSphere.radius;
                            const { x, y, z } = _scratchSphere.center;
                            _scratchVec1.set(x - r, y - r, z - r);
                            _scratchVec2.set(x + r, y + r, z + r);
                            combinedBox!.expandByPoint(_scratchVec1);
                            combinedBox!.expandByPoint(_scratchVec2);
                            return;
                        }
                    }
                    const box = new THREE.Box3().setFromObject(mesh);
                    if (!box.isEmpty() && Number.isFinite(box.min.x)) {
                        combinedBox!.union(box);
                    }
                });
            }

            // 2. Fallback to loaded models if world meshes is empty
            if (combinedBox.isEmpty() && this.loadedModels.size > 0) {
                this.loadedModels.forEach((model) => {
                    model.updateWorldMatrix(true, true);
                    const box = new THREE.Box3().setFromObject(model);
                    if (!box.isEmpty() && Number.isFinite(box.min.x)) {
                        combinedBox!.union(box);
                    }
                });
            }

            if (!combinedBox.isEmpty() && Number.isFinite(combinedBox.min.x)) {
                this.cachedCombinedBounds = combinedBox.clone();
            }
        }

        if (combinedBox.isEmpty() || !Number.isFinite(combinedBox.min.x)) {
            console.warn('[ProjectManager] Zoom Extents: Combined box is empty.');
            return;
        }

        // Expand flat 2D bounding box in Z to ensure non-degenerate volume for camera-controls
        if (this.is2DOnlyScene() && (combinedBox.max.z - combinedBox.min.z < 0.01)) {
            combinedBox.min.z -= 0.5;
            combinedBox.max.z += 0.5;
        }

        const center = new THREE.Vector3();
        combinedBox.getCenter(center);

        const sphere = new THREE.Sphere();
        combinedBox.getBoundingSphere(sphere);
        const radius = Math.max(sphere.radius, 0.5);
        const maxDim = radius * 2;

        const threeCamera = (this.viewer.world.camera.three as any);
        if (threeCamera) {
            if (threeCamera.isOrthographicCamera) {
                threeCamera.near = -50000;
                threeCamera.far = 50000;
                threeCamera.updateProjectionMatrix();
            } else if (threeCamera.isPerspectiveCamera) {
                threeCamera.near = Math.max(0.01, maxDim / 5000);
                threeCamera.far = Math.max(2000, maxDim * 50);
                threeCamera.updateProjectionMatrix();
            }
        }

        const controls = (this.viewer.world.camera.controls as any);
        if (!controls) return;

        if (typeof controls.fitToBox === 'function') {
            if (this.is2DOnlyScene()) {
                const activeCam = this.viewer.world.camera?.three as any;
                if (activeCam) {
                    activeCam.up.set(0, 1, 0);
                    if (typeof controls.updateCameraUp === 'function') {
                        controls.updateCameraUp();
                    }
                }
                controls.setLookAt(
                    center.x, center.y - 0.0001, center.z + 100,
                    center.x, center.y, center.z,
                    false
                );
            } else if (resetDirection) {
                const initDistance = Math.max(radius * 2, 10);
                const isoDir = new THREE.Vector3(1, -1, 1).normalize();
                const eyePos = center.clone().add(isoDir.multiplyScalar(initDistance));
                controls.setLookAt(
                    eyePos.x, eyePos.y, eyePos.z,
                    center.x, center.y, center.z,
                    false
                );
            }
            controls.fitToBox(combinedBox, transition, {
                paddingLeft: 0.08,
                paddingRight: this.is2DOnlyScene() ? 0.28 : 0.08,
                paddingTop: 0.08,
                paddingBottom: 0.08
            });
            if (typeof controls.update === 'function') {
                controls.update(0);
            }
            const pp = this.viewer.world.renderer?.postproduction as any;
            if (pp) {
                if (this.is2DOnlyScene()) {
                    pp.enabled = false;
                }
                if (typeof pp.updateCamera === 'function') pp.updateCamera();
                const activeCam = this.viewer.world.camera?.three;
                if (activeCam && pp._basePass) pp._basePass.camera = activeCam;
            }
            return;
        }

        // Calculate framing distance with 15% margin
        let distance: number;
        if (typeof controls.getDistanceToFitSphere === 'function') {
            distance = controls.getDistanceToFitSphere(radius * 1.15);
        } else {
            const fov = ((threeCamera?.fov || 50) * Math.PI) / 180;
            distance = (radius * 1.15) / Math.sin(fov / 2);
        }
        distance = Math.max(distance, 1);

        const orthoCam = this.viewer.world.camera.three as THREE.OrthographicCamera;
        if (orthoCam && (orthoCam as any).isOrthographicCamera) {
            const width = orthoCam.right - orthoCam.left;
            const height = orthoCam.top - orthoCam.bottom;
            const diameter = radius * 2 * 1.15;
            const zoom = Math.min(width / diameter, height / diameter);
            if (Number.isFinite(zoom) && zoom > 0) {
                controls.zoomTo(zoom, transition);
            }
        }

        // Determine camera viewing direction vector from target to camera
        const currentPos = new THREE.Vector3();
        const currentTarget = new THREE.Vector3();
        if (typeof controls.getPosition === 'function') {
            controls.getPosition(currentPos);
        } else if (threeCamera) {
            currentPos.copy(threeCamera.position);
        }
        if (typeof controls.getTarget === 'function') {
            controls.getTarget(currentTarget);
        }

        let dir = this.is2DOnlyScene()
            ? new THREE.Vector3(0, -0.0001, 1).normalize()
            : (resetDirection || !Number.isFinite(currentPos.x))
            ? new THREE.Vector3(1, -1, 1)
            : currentPos.clone().sub(currentTarget);

        // Fallback to standard Top-Front-Right isometric angle if direction is degenerate
        if (!Number.isFinite(dir.x) || dir.lengthSq() < 1e-4) {
            dir.set(1, -1, 1);
        }
        dir.normalize();

        // Prevent gimbal singularity when looking directly along Z-up axis
        if (Math.abs(dir.x) < 1e-4 && Math.abs(dir.y) < 1e-4) {
            dir.y += 0.0001;
            dir.normalize();
        }

        const newPos = center.clone().add(dir.multiplyScalar(distance));

        if (typeof controls.setFocalOffset === 'function') {
            controls.setFocalOffset(0, 0, 0, false);
        }

        controls.setLookAt(
            newPos.x, newPos.y, newPos.z,
            center.x, center.y, center.z,
            transition
        );

        // Synchronously update camera matrices when transition is false
        if (typeof controls.update === 'function') {
            controls.update(0);
        }
    }

    public getUnitAbbreviation(): string {
        const system = RHINO_UNIT_SYSTEMS[this.modelUnitId];
        return typeof system === 'object' ? system.name : (system || 'm');
    }
}
