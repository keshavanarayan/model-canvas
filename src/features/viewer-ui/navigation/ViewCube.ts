import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { eventBus } from '../../../shared/EventBus';
import { PREVUE_HIGHLIGHT_COLOR, VIEWCUBE_EDGE_COLOR } from '../../../shared/Constants';
import { getNormalizedPointerCoords, showToast } from '../../../shared/DOMUtils';
import {
    VIEWCUBE_FACE_CONFIGS,
    VIEWCUBE_CORNER_COORDS,
    type FaceAxisData,
    type FaceTexturePair,
    calculateFaceAxes,
    createFaceTexture,
    updateFaceOrientations
} from './ViewCubeTexture';

/**
 * ViewCube
 * Lightweight, zero-dependency 3D navigation cube.
 * Synchronizes with main OBC camera rotation, displays standard AEC view labels
 * (TOP, BOTTOM, FRONT, BACK, RIGHT, LEFT), and supports smooth view alignment clicks.
 */
export class ViewCube {
    private container: HTMLElement;
    private world: OBC.World;
    private scene: THREE.Scene;
    private camera: THREE.OrthographicCamera;
    private renderer: THREE.WebGLRenderer;
    private cube: THREE.Mesh;
    private raycaster = new THREE.Raycaster();
    private mouse = new THREE.Vector2();
    private size = 152;

    // Face materials
    private materials: THREE.MeshBasicMaterial[] = [];
    private hoveredFaceIndex: number | null = null;
    private cornerMeshes: THREE.Mesh[] = [];
    private hoveredCornerIndex: number | null = null;

    // Dynamic upright text configuration
    private faceTextures: FaceTexturePair[] = [];
    private faceRotations: number[] = [0, 0, 0, 0, 0, 0];
    private faceAxes: FaceAxisData[] = [];

    // Active viewport tracking
    private activeViewName: 'perspective' | 'top' | 'front' | 'right' = 'perspective';
    private activeCamera: THREE.Camera | null = null;
    private unsubViewportActive: (() => void) | null = null;
    private unsubViewportLayout: (() => void) | null = null;
    private unsubViewportSync: (() => void) | null = null;

    constructor(world: OBC.World, parentContainer: HTMLElement) {
        this.world = world;

        // 1. Container Element
        this.container = document.createElement('div');
        this.container.id = 'viewcube-container';
        this.container.className = 'viewcube-container';
        this.container.title = 'Click a face or corner to orient view';
        parentContainer.appendChild(this.container);

        // 2. Scene & Orthographic Camera
        this.scene = new THREE.Scene();
        const aspect = 1;
        const frustum = 2.25;
        this.camera = new THREE.OrthographicCamera(
            -frustum * aspect,
            frustum * aspect,
            frustum,
            -frustum,
            0.1,
            50
        );
        this.camera.position.set(0, 0, 10);

        // 3. WebGL Renderer
        this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.setSize(this.size, this.size);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.container.appendChild(this.renderer.domElement);

        // 4. Create Labeled Cube Mesh
        const geometry = new THREE.BoxGeometry(2, 2, 2);
        this.faceAxes = calculateFaceAxes(geometry);

        this.faceTextures = VIEWCUBE_FACE_CONFIGS.map((cfg) => ({
            normal: createFaceTexture(cfg.label, false),
            hover: createFaceTexture(cfg.label, true)
        }));

        this.materials = this.faceTextures.map((tex) =>
            new THREE.MeshBasicMaterial({
                map: tex.normal,
                transparent: true,
            })
        );
        this.cube = new THREE.Mesh(geometry, this.materials);
        this.scene.add(this.cube);

        // Wireframe edges — disable raycasting so line geometry does not intercept clicks
        const edges = new THREE.EdgesGeometry(geometry);
        const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: VIEWCUBE_EDGE_COLOR, linewidth: 1 })
        );
        line.raycast = () => {};
        this.cube.add(line);

        // 5. Create Corner Hotspots — visual highlights only; raycasting handled via cube body
        const cornerSize = 0.28;
        const cornerGeo = new THREE.BoxGeometry(cornerSize, cornerSize, cornerSize);
        const cornerOffset = 1 - cornerSize / 2 + 0.005;

        this.cornerMeshes = VIEWCUBE_CORNER_COORDS.map(([cx, cy, cz]) => {
            const mat = new THREE.MeshBasicMaterial({
                color: PREVUE_HIGHLIGHT_COLOR,
                transparent: true,
                opacity: 0,
                depthWrite: false
            });
            const mesh = new THREE.Mesh(cornerGeo, mat);
            mesh.position.set(cx * cornerOffset, cy * cornerOffset, cz * cornerOffset);
            mesh.userData.direction = new THREE.Vector3(cx, cy, cz).normalize();
            mesh.visible = false;
            mesh.raycast = () => {};
            this.cube.add(mesh);
            return mesh;
        });

        // 6. Connect to World Render Loop
        this.world.renderer?.onAfterUpdate.add(this.onUpdate);

        // Connect to camera controls for continuous viewport synchronization
        if (this.world.camera?.controls?.addEventListener) {
            const controls = this.world.camera.controls;
            controls.addEventListener('controlstart', () => {
                this.isInteracting = true;
            });
            controls.addEventListener('wake', () => {
                this.isInteracting = true;
            });
            controls.addEventListener('control', () => {
                this.syncOrientation(false);
            });
            controls.addEventListener('update', () => {
                this.syncOrientation(!this.isInteracting);
            });
            controls.addEventListener('controlend', () => {
                this.isInteracting = false;
                this.syncOrientation(true);
            });
            controls.addEventListener('sleep', () => {
                this.isInteracting = false;
                this.syncOrientation(true);
            });
            controls.addEventListener('rest', () => {
                this.isInteracting = false;
                this.syncOrientation(true);
            });
        }

        // 7. Interaction Events
        this.initEvents();

        // 8. Track loaded model for zoom extents
        this.unsubProjectLoaded = eventBus.on('PROJECT_LOADED', (params: any) => {
            this.loadedModel = params?.model || null;
            this.setVisible(true);
            requestAnimationFrame(() => {
                this.syncOrientation(true);
            });
            setTimeout(() => {
                this.syncOrientation(true);
            }, 60);
        });
        this.unsubProjectUnloaded = eventBus.on('PROJECT_UNLOADED', () => {
            this.loadedModel = null;
        });

        // 9. Viewport synchronization for active view isolation
        this.unsubViewportActive = eventBus.on('VIEWPORT_ACTIVE_CHANGED', (data: { activeView: string; camera?: THREE.Camera; rect?: any; layout?: number }) => {
            this.handleViewportActiveChanged(data);
        });

        this.unsubViewportLayout = eventBus.on('VIEWPORT_LAYOUT_CHANGED', () => {
            this.syncOrientation(true);
        });

        this.unsubViewportSync = eventBus.on('VIEWPORT_SYNC_ORIENTATION', () => {
            this.syncOrientation(true);
            requestAnimationFrame(() => this.syncOrientation(true));
            setTimeout(() => this.syncOrientation(true), 100);
        });
    }

    private getIntersectionInfo(e: MouseEvent): {
        type: 'corner';
        direction: THREE.Vector3;
        cornerIndex: number;
    } | {
        type: 'face';
        faceIndex: number;
    } | null {
        getNormalizedPointerCoords(e, this.renderer.domElement, this.mouse);

        this.cube.updateMatrixWorld(true);
        this.raycaster.setFromCamera(this.mouse, this.camera);
        // Direct non-recursive intersection on the cube body ensures children (lines/corners) do not interfere
        const intersects = this.raycaster.intersectObject(this.cube, false);
        if (intersects.length === 0) return null;

        const hit = intersects[0];

        // 1. Hit on the cube body — calculate corner proximity geometrically
        if (hit.point) {
            const localPoint = this.cube.worldToLocal(hit.point.clone());
            const threshold = 0.72;
            const absX = Math.abs(localPoint.x);
            const absY = Math.abs(localPoint.y);
            const absZ = Math.abs(localPoint.z);

            if (absX > threshold && absY > threshold && absZ > threshold) {
                const cx = localPoint.x > 0 ? 1 : -1;
                const cy = localPoint.y > 0 ? 1 : -1;
                const cz = localPoint.z > 0 ? 1 : -1;
                const cornerIndex = VIEWCUBE_CORNER_COORDS.findIndex(
                    ([x, y, z]) => x === cx && y === cy && z === cz
                );
                if (cornerIndex !== -1) {
                    return {
                        type: 'corner',
                        direction: new THREE.Vector3(cx, cy, cz).normalize(),
                        cornerIndex
                    };
                }
            }
        }

        // 2. Normal face hit
        if (typeof hit.faceIndex === 'number') {
            return {
                type: 'face',
                faceIndex: Math.floor(hit.faceIndex / 2)
            };
        }

        return null;
    }

    private initEvents() {
        const dom = this.renderer.domElement;

        dom.addEventListener('mousemove', (e: MouseEvent) => {
            if (this.container.classList.contains('is-locked')) return;
            const info = this.getIntersectionInfo(e);
            if (!info) {
                this.setHoveredCorner(null);
                this.setHoveredFace(null);
                return;
            }

            if (info.type === 'corner') {
                this.setHoveredFace(null);
                this.setHoveredCorner(info.cornerIndex);
            } else {
                this.setHoveredCorner(null);
                this.setHoveredFace(info.faceIndex);
            }
        });

        dom.addEventListener('mouseleave', () => {
            this.setHoveredCorner(null);
            this.setHoveredFace(null);
        });

        dom.addEventListener('click', (e: MouseEvent) => {
            if (this.container.classList.contains('is-locked')) return;
            const info = this.getIntersectionInfo(e);
            if (!info) return;

            if (info.type === 'corner') {
                this.orientCameraToDirection(info.direction);
            } else {
                this.orientCameraToFace(info.faceIndex);
            }
        });

        dom.addEventListener('dblclick', (e: MouseEvent) => {
            if (this.container.classList.contains('is-locked')) return;
            const info = this.getIntersectionInfo(e);
            if (!info) return;

            if (info.type === 'corner') {
                this.orientCameraToDirection(info.direction);
            } else {
                this.orientCameraToFace(info.faceIndex);
                // Switch to orthographic projection for clean architectural drawings
                const camera = this.world.camera as any;
                if (camera && camera.mode && camera.mode.id !== 'Orthographic') {
                    camera.setProjection('Orthographic');
                    eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Orthographic' });
                    showToast('Switched to Orthographic View', 'info');
                }
            }
        });
    }

    private setHoveredCorner(cornerIndex: number | null) {
        if (this.hoveredCornerIndex === cornerIndex) return;

        if (this.hoveredCornerIndex !== null && this.cornerMeshes[this.hoveredCornerIndex]) {
            const m = this.cornerMeshes[this.hoveredCornerIndex];
            (m.material as THREE.MeshBasicMaterial).opacity = 0;
            m.visible = false;
        }

        this.hoveredCornerIndex = cornerIndex;

        if (this.hoveredCornerIndex !== null && this.cornerMeshes[this.hoveredCornerIndex]) {
            const m = this.cornerMeshes[this.hoveredCornerIndex];
            (m.material as THREE.MeshBasicMaterial).opacity = 0.85;
            m.visible = true;
        }

        this.renderer.render(this.scene, this.camera);
    }

    private setHoveredFace(faceIndex: number | null) {
        if (this.hoveredFaceIndex === faceIndex) return;

        if (this.hoveredFaceIndex !== null && this.materials[this.hoveredFaceIndex]) {
            this.materials[this.hoveredFaceIndex].map = this.faceTextures[this.hoveredFaceIndex].normal;
            this.materials[this.hoveredFaceIndex].needsUpdate = true;
        }

        this.hoveredFaceIndex = faceIndex;

        if (this.hoveredFaceIndex !== null && this.materials[this.hoveredFaceIndex]) {
            this.materials[this.hoveredFaceIndex].map = this.faceTextures[this.hoveredFaceIndex].hover;
            this.materials[this.hoveredFaceIndex].needsUpdate = true;
        }

        this.renderer.render(this.scene, this.camera);
    }

    private loadedModel: THREE.Object3D | null = null;
    private unsubProjectLoaded: (() => void) | null = null;
    private unsubProjectUnloaded: (() => void) | null = null;

    private currentOrientSeq = 0;

    private getSceneBoundingBox(): THREE.Box3 {
        const combinedBox = new THREE.Box3();

        // 1. Primary: Check tracked model
        if (this.loadedModel) {
            const sb = this.loadedModel.userData?.sceneBounds;
            if (sb && sb.min && sb.max) {
                this.loadedModel.updateWorldMatrix(true, false);
                const bMin = sb.min;
                const bMax = sb.max;
                const corners = [
                    new THREE.Vector3(bMin[0], bMin[1], bMin[2]),
                    new THREE.Vector3(bMin[0], bMin[1], bMax[2]),
                    new THREE.Vector3(bMin[0], bMax[1], bMin[2]),
                    new THREE.Vector3(bMin[0], bMax[1], bMax[2]),
                    new THREE.Vector3(bMax[0], bMin[1], bMin[2]),
                    new THREE.Vector3(bMax[0], bMin[1], bMax[2]),
                    new THREE.Vector3(bMax[0], bMax[1], bMin[2]),
                    new THREE.Vector3(bMax[0], bMax[1], bMax[2])
                ];
                for (const c of corners) {
                    c.applyMatrix4(this.loadedModel.matrixWorld);
                    combinedBox.expandByPoint(c);
                }
            } else {
                this.loadedModel.updateWorldMatrix(true, true);
                const box = new THREE.Box3().setFromObject(this.loadedModel);
                if (!box.isEmpty() && Number.isFinite(box.min.x)) {
                    combinedBox.union(box);
                }
            }
        }

        // 2. Secondary: Registered world meshes
        if (this.world.meshes && this.world.meshes.size > 0) {
            this.world.meshes.forEach((mesh: THREE.Mesh) => {
                if (!mesh.visible) return;
                mesh.updateWorldMatrix(true, false);
                const box = new THREE.Box3().setFromObject(mesh);
                if (!box.isEmpty() && Number.isFinite(box.min.x)) {
                    combinedBox.union(box);
                }
            });
        }

        // 3. Fallback: Search world scene children directly for loaded model roots or meshes
        if (combinedBox.isEmpty() && this.world.scene?.three) {
            this.world.scene.three.children.forEach((child: THREE.Object3D) => {
                const name = child.name || '';
                if (name.includes('Grid') || name.includes('Helper') || name.includes('GroundShadowReceiver') || name.includes('ViewCube')) {
                    return;
                }
                const sb = child.userData?.sceneBounds;
                if (sb && sb.min && sb.max) {
                    child.updateWorldMatrix(true, false);
                    const bMin = sb.min;
                    const bMax = sb.max;
                    const corners = [
                        new THREE.Vector3(bMin[0], bMin[1], bMin[2]),
                        new THREE.Vector3(bMin[0], bMin[1], bMax[2]),
                        new THREE.Vector3(bMin[0], bMax[1], bMin[2]),
                        new THREE.Vector3(bMin[0], bMax[1], bMax[2]),
                        new THREE.Vector3(bMax[0], bMin[1], bMin[2]),
                        new THREE.Vector3(bMax[0], bMin[1], bMax[2]),
                        new THREE.Vector3(bMax[0], bMax[1], bMin[2]),
                        new THREE.Vector3(bMax[0], bMax[1], bMax[2])
                    ];
                    for (const c of corners) {
                        c.applyMatrix4(child.matrixWorld);
                        combinedBox.expandByPoint(c);
                    }
                } else if (child instanceof THREE.Mesh || child instanceof THREE.Group) {
                    child.updateWorldMatrix(true, true);
                    const box = new THREE.Box3().setFromObject(child);
                    if (!box.isEmpty() && Number.isFinite(box.min.x)) {
                        combinedBox.union(box);
                    }
                }
            });
        }

        return combinedBox;
    }

    private async orientCameraToDirection(dir: THREE.Vector3, up?: THREE.Vector3) {
        if (this.activeViewName && this.activeViewName !== 'perspective') {
            eventBus.emit('VIEWPORT_ORIENT_CAMERA', {
                view: this.activeViewName,
                direction: dir
            });
            this.syncOrientation(true);
            return;
        }
        const controls = (this.world.camera.controls as any);
        if (!controls) return;

        const threeCam = this.world.camera?.three;
        if (threeCam) {
            if (up) {
                threeCam.up.copy(up);
            } else if (Math.abs(dir.x) < 1e-3 && Math.abs(dir.y) < 1e-3) {
                threeCam.up.set(0, dir.z > 0 ? 1 : -1, 0);
            } else {
                threeCam.up.set(0, 0, 1);
            }
            if (typeof controls.updateCameraUp === 'function') {
                controls.updateCameraUp();
            }
        }

        const combinedBox = this.getSceneBoundingBox();
        const hasBox = !combinedBox.isEmpty() && Number.isFinite(combinedBox.min.x);

        const target = new THREE.Vector3();
        let distance: number;

        if (hasBox) {
            combinedBox.getCenter(target);

            const sphere = new THREE.Sphere();
            combinedBox.getBoundingSphere(sphere);
            const radius = Math.max(sphere.radius, 0.5);
            const maxDim = radius * 2;

            const threeCamera = this.world.camera.three as THREE.PerspectiveCamera;
            if (threeCamera && threeCamera.isPerspectiveCamera) {
                threeCamera.near = Math.max(0.01, maxDim / 5000);
                threeCamera.far = Math.max(2000, maxDim * 50);
                threeCamera.updateProjectionMatrix();
            }

            if (typeof controls.getDistanceToFitSphere === 'function') {
                distance = controls.getDistanceToFitSphere(radius * 1.15);
            } else {
                const fov = ((threeCamera?.fov || 50) * Math.PI) / 180;
                distance = (radius * 1.15) / Math.sin(fov / 2);
            }
            distance = Math.max(distance, 1);
        } else {
            controls.getTarget(target);
            const currentPos = new THREE.Vector3();
            controls.getPosition(currentPos);
            distance = Math.max(currentPos.distanceTo(target), 10);
        }

        const safeDir = dir.clone().normalize();
        // Prevent gimbal singularity when looking directly along Z-up axis (TOP / BOTTOM)
        if (Math.abs(safeDir.x) < 1e-4 && Math.abs(safeDir.y) < 1e-4) {
            safeDir.y += safeDir.z > 0 ? -0.0001 : 0.0001;
            safeDir.normalize();
        }

        const seq = ++this.currentOrientSeq;

        // Reset focal offset (e.g. pan offset) so camera centers on model
        controls.setFocalOffset(0, 0, 0, true);

        // Smoothly animate camera to the selected face/corner angle without snapping
        const newPos = target.clone().add(safeDir.multiplyScalar(distance));
        await controls.setLookAt(
            newPos.x, newPos.y, newPos.z,
            target.x, target.y, target.z,
            true // Smooth transition animation
        );
        if (seq !== this.currentOrientSeq) return;

        if (typeof controls.setOrbitPoint === 'function') {
            controls.setOrbitPoint(target.x, target.y, target.z);
        }
    }

    private orientCameraToFace(faceIndex: number) {
        const cfg = VIEWCUBE_FACE_CONFIGS[faceIndex];
        if (!cfg) return;
        this.orientCameraToDirection(cfg.dir, cfg.up);
    }

    private lastRenderTime = 0;
    private isInteracting = false;

    public syncOrientation = (updateFaces: boolean = true) => {
        if (!this.world.camera?.three && !this.activeCamera) return;
        if (this.container.classList.contains('hidden')) return;

        const cam = this.activeCamera || this.world.camera?.three;
        if (!cam) return;
        if (typeof cam.updateMatrixWorld === 'function') {
            cam.updateMatrixWorld(true);
        }
        if (this.container.classList.contains('is-locked')) {
            this.cube.quaternion.set(0, 0, 0, 1);
        } else {
            this.cube.quaternion.copy(cam.quaternion).invert();
        }


        if (updateFaces && !this.isInteracting) {
            updateFaceOrientations(
                this.cube.quaternion,
                this.faceAxes,
                this.faceRotations,
                this.faceTextures
            );
        }

        this.renderer.render(this.scene, this.camera);
    };

    private onUpdate = () => {
        if (!this.world.camera) return;
        if (this.container.classList.contains('hidden')) return;

        // Throttle to ~30 FPS (every 33ms) to keep GPU free for main scene
        const now = performance.now();
        if (now - this.lastRenderTime < 33) return;
        this.lastRenderTime = now;

        this.syncOrientation(!this.isInteracting);
    };

    public setVisible(visible: boolean) {
        if (visible) {
            this.container.classList.remove('hidden');
            this.syncOrientation(true);
        } else {
            this.container.classList.add('hidden');
        }
    }

    private handleViewportActiveChanged(data: { activeView: string; camera?: THREE.Camera; rect?: any; layout?: number }): void {
        this.activeViewName = (data.activeView as any) || 'perspective';
        this.activeCamera = data.camera || (this.activeViewName === 'perspective' ? this.world.camera?.three : null);
        this.syncOrientation(true);
    }

    public resetPosition(): void {
        this.container.style.removeProperty('left');
        this.container.style.removeProperty('bottom');
    }

    public dispose() {
        this.unsubViewportActive?.();
        this.unsubViewportLayout?.();
        this.unsubViewportSync?.();
        this.unsubProjectLoaded?.();
        this.unsubProjectUnloaded?.();
        this.world.renderer?.onAfterUpdate.remove(this.onUpdate);
        this.materials.forEach((mat) => {
            mat.dispose();
        });
        this.faceTextures.forEach((tex) => {
            tex.normal.dispose();
            tex.hover.dispose();
        });
        this.cornerMeshes.forEach((mesh) => {
            mesh.geometry.dispose();
            (mesh.material as THREE.Material).dispose();
        });
        this.renderer.dispose();
        this.container.remove();
    }
}
