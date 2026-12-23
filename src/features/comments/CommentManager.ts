import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type Comment } from '../../shared/Types';
import { getNormalizedPointerCoords } from '../../shared/DOMUtils';
import { ViewportManager } from '../viewports/ViewportManager';
import { eventBus } from '../../shared/EventBus';

export class CommentManager {
    private _enabled = false;
    private _world: OBC.World | null = null;
    private _container: HTMLElement | null = null;
    private _markers: Map<string, { marker: CSS2DObject; data: Comment }> = new Map();
    private _snapMarker: CSS2DObject | null = null;
    private _markersVisible = true;
    private _viewportRect: { left: number; top: number; width: number; height: number } | null = null;

    private _clusterPool: CSS2DObject[] = [];
    private _activeClusters: CSS2DObject[] = [];
    private readonly _minClusterDistancePx = 45;
    private _raycaster = new THREE.Raycaster();
    private static readonly _scratchVec2 = new THREE.Vector2();
    private static readonly _scratchBox = new THREE.Box3();
    private static readonly _scratchPos = new THREE.Vector3();
    private _rafPending = false;
    private _frustum = new THREE.Frustum();
    private _projScreenMatrix = new THREE.Matrix4();
    onCommentClick?: (comment: Comment) => void;

    public get comments(): Comment[] {
        return Array.from(this._markers.values()).map(item => item.data);
    }

    get enabled() { return this._enabled; }

    set enabled(value: boolean) {
        this._enabled = value;
        if (this._snapMarker) this._snapMarker.visible = value;
    }

    get container(): HTMLElement | null { return this._container; }
    set container(container: HTMLElement | null) { this._container = container; }
    get viewportRect(): { left: number; top: number; width: number; height: number } | null { return this._viewportRect; }
    set viewportRect(rect: { left: number; top: number; width: number; height: number } | null) { this._viewportRect = rect; }

    set world(world: OBC.World) {
        this._world = world;
        this.initSnapMarker();
    }

    private initSnapMarker() {
        if (!this._world || this._snapMarker) return;
        const div = document.createElement('div');
        div.className = 'tp-snap-marker';

        this._snapMarker = new CSS2DObject(div);
        this._snapMarker.visible = false;
        this._world.scene.three.add(this._snapMarker);
    }

    public getSnappedPoint(event: MouseEvent, container: HTMLElement): THREE.Vector3 | null {
        if (!this._world) return null;
        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this._world.camera.three;
        if (vm) {
            const target = vm.resolvePointerTarget(event);
            CommentManager._scratchVec2.copy(target.ndc);
            camera = target.camera;
        } else {
            const bounds = this._viewportRect || container;
            getNormalizedPointerCoords(event, bounds, CommentManager._scratchVec2);
        }

        // Reuse singleton raycaster — no GC per frame (#2)
        this._raycaster.setFromCamera(CommentManager._scratchVec2, camera);
        (this._raycaster as any).firstHitOnly = true;

        const meshes = Array.from(this._world.meshes).filter(m => m.visible && (m as any).geometry);
        // Bounding-box pre-filter: only test meshes whose BB intersects the ray (#2)
        const box = CommentManager._scratchBox;
        const candidates = meshes.filter(m => {
            if ((m as any).geometry?.boundingBox) {
                box.copy((m as any).geometry.boundingBox).applyMatrix4(m.matrixWorld);
                return this._raycaster.ray.intersectsBox(box);
            }
            return true;
        });

        const intersects = this._raycaster.intersectObjects(candidates.length > 0 ? candidates : meshes, true);
        return intersects.length > 0 ? intersects[0].point : null;
    }

    updatePreview(event: MouseEvent, container: HTMLElement) {
        if (!this._enabled || !this._world || !this._snapMarker) return;
        // RAF throttle — one raycast per animation frame (#1)
        if (this._rafPending) return;
        this._rafPending = true;
        requestAnimationFrame(() => { this._rafPending = false; });

        const point = this.getSnappedPoint(event, container);
        if (point) {
            this._snapMarker.position.copy(point);
            this._snapMarker.visible = true;
        } else {
            this._snapMarker.visible = false;
        }
    }

    /**
     * Frustum-cull comment markers and evaluate spatial distance clustering.
     * Groups nearby pins into single count badges when camera is zoomed out.
     */
    public updateFrustumCulling() {
        if (!this._world) return;
        if (!this._markersVisible) {
            this._markers.forEach(({ marker }) => {
                if (marker.element) marker.element.style.display = 'none';
            });
            this.hideClusters();
            return;
        }

        const cam = this._world.camera.three;
        this._projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._projScreenMatrix);

        this.updateClustering(cam);
    }

    private getOrCreateClusterMarker(index: number): CSS2DObject {
        if (index < this._clusterPool.length) {
            return this._clusterPool[index];
        }
        const div = document.createElement('div');
        div.className = 'tp-comment-cluster';
        const marker = new CSS2DObject(div);
        marker.visible = false;
        if (this._world) {
            this._world.scene.three.add(marker);
        }
        this._clusterPool.push(marker);
        return marker;
    }

    private hideClusters() {
        for (const cluster of this._clusterPool) {
            cluster.visible = false;
            if (cluster.element) {
                cluster.element.style.display = 'none';
            }
        }
        this._activeClusters = [];
    }

    private updateClustering(cam: THREE.Camera) {
        const containerW = this._viewportRect?.width || this._container?.clientWidth || window.innerWidth;
        const containerH = this._viewportRect?.height || this._container?.clientHeight || window.innerHeight;

        interface ProjectedMarker {
            id: string;
            marker: CSS2DObject;
            comment: Comment;
            worldPos: THREE.Vector3;
            screenX: number;
            screenY: number;
        }

        const visibleItems: ProjectedMarker[] = [];

        this._markers.forEach(({ marker, data }, id) => {
            if (!marker.visible) {
                if (marker.element) marker.element.style.display = 'none';
                return;
            }

            if (marker.parent) {
                marker.parent.updateMatrixWorld(true);
            }
            marker.getWorldPosition(CommentManager._scratchPos);
            if (!this._frustum.containsPoint(CommentManager._scratchPos)) {
                if (marker.element) marker.element.style.display = 'none';
                return;
            }

            const projected = CommentManager._scratchPos.clone().project(cam);
            // Behind or beyond camera clipping planes
            if (projected.z > 1 || projected.z < -1) {
                if (marker.element) marker.element.style.display = 'none';
                return;
            }

            const screenX = ((projected.x + 1) * 0.5) * containerW;
            const screenY = ((-projected.y + 1) * 0.5) * containerH;

            visibleItems.push({
                id,
                marker,
                comment: data,
                worldPos: CommentManager._scratchPos.clone(),
                screenX,
                screenY
            });
        });

        // Group points closer than cluster distance threshold in screen space
        interface ClusterGroup {
            items: ProjectedMarker[];
            screenX: number;
            screenY: number;
        }

        const groups: ClusterGroup[] = [];

        for (const item of visibleItems) {
            let matchedGroup: ClusterGroup | null = null;
            for (const group of groups) {
                const dist = Math.hypot(group.screenX - item.screenX, group.screenY - item.screenY);
                if (dist <= this._minClusterDistancePx) {
                    matchedGroup = group;
                    break;
                }
            }

            if (matchedGroup) {
                matchedGroup.items.push(item);
                let sumX = 0;
                let sumY = 0;
                for (const g of matchedGroup.items) {
                    sumX += g.screenX;
                    sumY += g.screenY;
                }
                matchedGroup.screenX = sumX / matchedGroup.items.length;
                matchedGroup.screenY = sumY / matchedGroup.items.length;
            } else {
                groups.push({
                    items: [item],
                    screenX: item.screenX,
                    screenY: item.screenY
                });
            }
        }

        // Apply display states
        this.hideClusters();

        let clusterIdx = 0;
        for (const group of groups) {
            if (group.items.length === 1) {
                const single = group.items[0];
                if (single.marker.element) {
                    single.marker.element.style.display = '';
                }
            } else {
                const clusterBox = new THREE.Box3();
                const centroid = new THREE.Vector3();

                for (const item of group.items) {
                    if (item.marker.element) {
                        item.marker.element.style.display = 'none';
                    }
                    clusterBox.expandByPoint(item.worldPos);
                    centroid.add(item.worldPos);
                }
                centroid.divideScalar(group.items.length);

                const clusterMarker = this.getOrCreateClusterMarker(clusterIdx++);
                clusterMarker.position.copy(centroid);
                clusterMarker.visible = true;

                if (clusterMarker.element) {
                    clusterMarker.element.style.display = 'flex';
                    clusterMarker.element.textContent = String(group.items.length);
                    clusterMarker.element.title = `${group.items.length} comments here. Click to zoom in.`;
                    clusterMarker.element.onclick = (e) => {
                        e.stopPropagation();
                        this.zoomToCluster(clusterBox);
                    };
                }
                this._activeClusters.push(clusterMarker);
            }
        }
    }

    public zoomToCluster(box: THREE.Box3) {
        if (!this._world) return;
        const controls = this._world.camera.controls as any;
        if (!controls || !controls.setLookAt) return;

        const center = new THREE.Vector3();
        box.getCenter(center);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 2.0);

        const cam = this._world.camera.three;
        const dir = new THREE.Vector3().subVectors(cam.position, center).normalize();
        if (dir.lengthSq() === 0) dir.set(1, 1, 1).normalize();

        const targetDistance = Math.max(maxDim * 2.2, 3.5);
        const newCamPos = center.clone().addScaledVector(dir, targetDistance);

        controls.setLookAt(
            newCamPos.x, newCamPos.y, newCamPos.z,
            center.x, center.y, center.z,
            true
        );
    }

    addMarker(comment: Comment, color?: string, parent?: THREE.Object3D) {
        if (!this._world) return;

        const div = document.createElement('div');
        div.className = 'tp-comment-pin';
        const dot = document.createElement('div');
        dot.className = 'pin-dot';
        if (color) dot.style.backgroundColor = color;
        div.appendChild(dot);

        const label = document.createElement('div');
        label.className = 'pin-label';
        label.textContent = comment.title;
        div.appendChild(label);

        // Interaction - stop propagation on pointerdown and mousedown to prevent camera orbit / selection
        let pointerDownX = 0;
        let pointerDownY = 0;
        let isClickHandled = false;

        const triggerClick = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
            if (this.onCommentClick) {
                this.onCommentClick(comment);
            }
        };

        div.onpointerdown = (e) => {
            e.stopPropagation();
            pointerDownX = e.clientX;
            pointerDownY = e.clientY;
            isClickHandled = false;
        };
        div.onpointerup = (e) => {
            e.stopPropagation();
            const dx = Math.abs(e.clientX - pointerDownX);
            const dy = Math.abs(e.clientY - pointerDownY);
            if (dx < 6 && dy < 6) {
                isClickHandled = true;
                triggerClick(e);
            }
        };
        div.onmousedown = (e) => {
            e.stopPropagation();
        };
        div.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isClickHandled) {
                triggerClick(e);
            }
            isClickHandled = false;
        };

        const marker = new CSS2DObject(div);
        marker.position.set(comment.x, comment.y, comment.z);
        marker.visible = this._markersVisible;
        if (!this._markersVisible) {
            div.style.display = 'none';
        }
        
        if (parent) {
            parent.add(marker);
        } else {
            this._world.scene.three.add(marker);
        }
        
        this._markers.set(comment.id, { marker, data: comment });
        this.updateFrustumCulling();
    }

    /**
     * Updates visibility of a specific marker.
     */
    updateMarkerVisibility(id: string, visible: boolean) {
        const item = this._markers.get(id);
        if (item) {
            const isVis = visible && this._markersVisible;
            item.marker.visible = isVis;
            if (item.marker.element) {
                item.marker.element.style.display = isVis ? '' : 'none';
            }
            this.updateFrustumCulling();
        }
    }

    /**
     * Updates the displayed title label of a specific marker.
     */
    updateMarkerTitle(id: string, newTitle: string) {
        const item = this._markers.get(id);
        if (item) {
            item.data.title = newTitle;
            const label = item.marker.element?.querySelector('.pin-label');
            if (label) {
                label.textContent = newTitle;
            }
        }
    }

    setMarkersVisible(visible: boolean, filterMap?: Map<string, boolean>) {
        this._markersVisible = visible;
        this._markers.forEach((item, id) => {
            const matchesFilter = filterMap ? (filterMap.get(id) ?? true) : true;
            const isVis = visible && matchesFilter;
            item.marker.visible = isVis;
            if (item.marker.element) {
                item.marker.element.style.display = isVis ? '' : 'none';
            }
        });
        if (!visible) {
            this.hideClusters();
        } else {
            this.updateFrustumCulling();
        }
    }

    get markersVisible(): boolean {
        return this._markersVisible;
    }

    removeMarker(id: string) {
        const item = this._markers.get(id);
        if (item) {
            item.marker.removeFromParent();
            this._markers.delete(id);
            this.updateFrustumCulling();
        }
    }

    cancel() {
        if (this._snapMarker) {
            this._snapMarker.visible = false;
        }
    }

    clear() {
        if (!this._world) return;
        this._markers.forEach(m => {
            if (m.marker.parent) {
                m.marker.removeFromParent();
            } else {
                this._world?.scene.three.remove(m.marker);
            }
        });
        this._markers.clear();

        for (const cluster of this._clusterPool) {
            cluster.removeFromParent();
        }
        this._clusterPool = [];
        this._activeClusters = [];
    }

    flyToComment(comment: Comment) {
        if (comment.markup_data) {
            try {
                const parsed = JSON.parse(comment.markup_data);
                if (parsed?.sheetContext?.sheetId !== undefined) {
                    return;
                }
            } catch {
                // Ignore JSON parse errors
            }
        }
        if (!this._world) return;
        const controls = this._world.camera.controls as any;
        if (!controls || !controls.setLookAt) return;

        controls.enabled = true;
        if (this._world.renderer) {
            const r = this._world.renderer as any;
            r.enabled = true;
            if (typeof r.update === 'function') r.update();
        }

        let markerWorldPos: THREE.Vector3 | null = null;
        const item = this._markers.get(comment.id);
        if (item?.marker) {
            item.marker.parent?.updateMatrixWorld(true);
            markerWorldPos = new THREE.Vector3();
            item.marker.getWorldPosition(markerWorldPos);
        }

        if (!markerWorldPos && !isNaN(Number(comment.x)) && !isNaN(Number(comment.y)) && !isNaN(Number(comment.z))) {
            markerWorldPos = new THREE.Vector3(Number(comment.x), Number(comment.y), Number(comment.z));
            const model = this._world.scene?.three?.children?.find((c: any) => c.name !== 'Prevue-GroundShadowReceiver' && !c.userData?.isHelper);
            if (model) {
                model.updateMatrixWorld(true);
                markerWorldPos.applyMatrix4(model.matrixWorld);
            }
        }

        const camX = Number(comment.cam_x);
        const camY = Number(comment.cam_y);
        const camZ = Number(comment.cam_z);
        const targetX = Number(comment.target_x ?? 0);
        const targetY = Number(comment.target_y ?? 0);
        const targetZ = Number(comment.target_z ?? 0);

        const hasValidCam = !isNaN(camX) && !isNaN(camY) && !isNaN(camZ) &&
            !(camX === 0 && camY === 0 && camZ === 0 && targetX === 0 && targetY === 0 && targetZ === 0);

        const hasExplicitTarget = comment.target_x != null && comment.target_y != null && comment.target_z != null;
        let flightPromise: any = null;

        if (hasValidCam) {
            const camPos = new THREE.Vector3(camX, camY, camZ);
            let targetPos = new THREE.Vector3(targetX, targetY, targetZ);
            if ((!hasExplicitTarget || targetPos.distanceTo(camPos) < 0.001) && markerWorldPos) {
                targetPos = markerWorldPos.clone();
            }
            flightPromise = controls.setLookAt(camPos.x, camPos.y, camPos.z, targetPos.x, targetPos.y, targetPos.z, true);
        } else if (markerWorldPos) {
            const currentCam = this._world.camera.three.position;
            const dir = new THREE.Vector3().subVectors(currentCam, markerWorldPos).normalize();
            if (dir.lengthSq() === 0) dir.set(1, 1, 1).normalize();
            const newCamPos = new THREE.Vector3().addVectors(markerWorldPos, dir.multiplyScalar(5));
            flightPromise = controls.setLookAt(newCamPos.x, newCamPos.y, newCamPos.z, markerWorldPos.x, markerWorldPos.y, markerWorldPos.z, true);
        }

        eventBus.emit('CAMERA_FLYING_TO_COMMENT', comment);
        if (flightPromise && typeof flightPromise.then === 'function') {
            flightPromise
                .then(() => eventBus.emit('CAMERA_ARRIVED_AT_COMMENT', comment))
                .catch(() => eventBus.emit('CAMERA_ARRIVED_AT_COMMENT', comment));
        } else {
            setTimeout(() => eventBus.emit('CAMERA_ARRIVED_AT_COMMENT', comment), 350);
        }
    }
}
