import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { RoomTagMetadata } from '../../shared/Types';
import { getNormalizedPointerCoords } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import { ViewportManager } from '../viewports/ViewportManager';

interface RoomTagClipState {
    enabled: boolean;
    center: { x: number; y: number; z: number };
    halfExtents: { x: number; y: number; z: number };
    quaternion: { x: number; y: number; z: number; w: number };
    invertedAxes?: { x: boolean; y: boolean; z: boolean };
}

/**
 * RoomTagManager
 * Manages 3D raycast placement, CSS2D pill badges, frustum culling,
 * and camera focus for standalone Room Tags (no markup).
 */
export class RoomTagManager {
    private _enabled = false;
    private _world: OBC.World | null = null;
    private _container: HTMLElement | null = null;
    private _tags = new Map<string, { marker: CSS2DObject; data: RoomTagMetadata; element: HTMLElement }>();
    private _hiddenTagIds = new Set<string>();
    private _snapMarker: CSS2DObject | null = null;
    private _tagsVisible = false;
    private _raycaster = new THREE.Raycaster();
    private _frustum = new THREE.Frustum();
    private _projScreenMatrix = new THREE.Matrix4();
    private _rafPending = false;
    private _unsubscribeSectionBoxUpdated: (() => void) | null = null;

    private static readonly _scratchVec2 = new THREE.Vector2();
    private static readonly _scratchBox = new THREE.Box3();
    private static readonly _scratchPos = new THREE.Vector3();
    private static readonly _scratchClipPos = new THREE.Vector3();
    private static readonly _scratchClipCenter = new THREE.Vector3();
    private static readonly _scratchInverseQuaternion = new THREE.Quaternion();

    public onTagClick?: (tag: RoomTagMetadata) => void;

    constructor() {
        this._unsubscribeSectionBoxUpdated = eventBus.on('SECTION_BOX_UPDATED', () => {
            this.updateFrustumCulling();
        });
    }

    get enabled(): boolean {
        return this._enabled;
    }

    set enabled(value: boolean) {
        this._enabled = value;
        if (this._snapMarker) {
            this._snapMarker.visible = value;
        }
    }

    get tagsVisible(): boolean {
        return this._tagsVisible;
    }

    get container(): HTMLElement | null {
        return this._container;
    }

    set container(value: HTMLElement | null) {
        this._container = value;
    }

    set world(world: OBC.World) {
        this._world = world;
        this.initSnapMarker();
    }

    public get tags(): RoomTagMetadata[] {
        return Array.from(this._tags.values()).map(entry => entry.data);
    }

    private initSnapMarker(): void {
        if (!this._world || this._snapMarker) return;
        const div = document.createElement('div');
        div.className = 'room-snap-marker';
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
            RoomTagManager._scratchVec2.copy(target.ndc);
            camera = target.camera;
        } else {
            getNormalizedPointerCoords(event, container, RoomTagManager._scratchVec2);
        }

        this._raycaster.setFromCamera(RoomTagManager._scratchVec2, camera);
        (this._raycaster as any).firstHitOnly = true;

        const meshes = Array.from(this._world.meshes).filter(m => m.visible && (m as any).geometry);
        const box = RoomTagManager._scratchBox;
        const candidates = meshes.filter(m => {
            const geo = (m as any).geometry;
            if (geo?.boundingBox) {
                box.copy(geo.boundingBox).applyMatrix4(m.matrixWorld);
                return this._raycaster.ray.intersectsBox(box);
            }
            return true;
        });

        const intersects = this._raycaster.intersectObjects(candidates.length > 0 ? candidates : meshes, true);
        return intersects.length > 0 ? intersects[0].point.clone() : null;
    }

    public updatePreview(event: MouseEvent, container: HTMLElement): void {
        if (!this._enabled || !this._world || !this._snapMarker) return;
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

    public setTags(tags: RoomTagMetadata[]): void {
        this.clearMarkers();
        this._hiddenTagIds.clear();
        tags.forEach((tag) => {
            if (tag.visible === false) {
                this._hiddenTagIds.add(tag.id);
            }
            this.addOrUpdateMarker(tag);
        });
        this.updateFrustumCulling();
    }

    public addOrUpdateMarker(tag: RoomTagMetadata): void {
        if (!this._world) return;
        const isMarkerVisible = this._tagsVisible && !this._hiddenTagIds.has(tag.id);
        const existing = this._tags.get(tag.id);
        if (existing) {
            existing.data = tag;
            existing.marker.position.set(tag.x, tag.y, tag.z);
            existing.marker.visible = isMarkerVisible;
            existing.element.classList.toggle('hidden', !isMarkerVisible);
            this.populatePillElement(existing.element, tag);
            return;
        }

        const pill = document.createElement('div');
        pill.className = 'room-tag-pill';
        if (!isMarkerVisible) {
            pill.classList.add('hidden');
        }
        this.populatePillElement(pill, tag);

        pill.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setActiveTag(tag.id);
            this.onTagClick?.(tag);
            eventBus.emit('ROOM_TAG_SELECTED', tag);
        });

        const marker = new CSS2DObject(pill);
        marker.position.set(tag.x, tag.y, tag.z);
        marker.visible = isMarkerVisible;
        this._world.scene.three.add(marker);

        this._tags.set(tag.id, { marker, data: tag, element: pill });
    }

    public removeMarker(tagId: string): void {
        const entry = this._tags.get(tagId);
        if (!entry) return;
        if (entry.marker.parent) entry.marker.parent.remove(entry.marker);
        if (entry.element.parentNode) entry.element.parentNode.removeChild(entry.element);
        this._tags.delete(tagId);
    }

    public setActiveTag(tagId: string | null): void {
        this._tags.forEach((entry, id) => {
            entry.element.classList.toggle('is-active', id === tagId);
        });
    }

    public setVisible(visible: boolean): void {
        this._tagsVisible = visible;
        if (visible && this._tags.size > 0 && this._hiddenTagIds.size >= this._tags.size) {
            this._hiddenTagIds.clear();
        }
        this._tags.forEach(({ marker, element, data }, id) => {
            const itemVisible = visible && !this._hiddenTagIds.has(id);
            data.visible = itemVisible;
            marker.visible = itemVisible;
            element.classList.toggle('hidden', !itemVisible);
        });
        if (visible) {
            this.updateFrustumCulling();
        }
    }

    public setTagVisible(tagId: string, visible: boolean): void {
        if (visible && !this._tagsVisible) {
            this._tags.forEach((_entry, id) => {
                if (id !== tagId) this._hiddenTagIds.add(id);
            });
            this._tagsVisible = true;
        }
        if (visible) {
            this._hiddenTagIds.delete(tagId);
        } else {
            this._hiddenTagIds.add(tagId);
        }
        this._tags.forEach((entry, id) => {
            const effectiveVisible = this._tagsVisible && !this._hiddenTagIds.has(id);
            entry.data.visible = effectiveVisible;
            entry.marker.visible = effectiveVisible;
            entry.element.classList.toggle('hidden', !effectiveVisible);
        });
        if (this._tagsVisible) {
            this.updateFrustumCulling();
        }
    }

    public isTagVisible(tagId: string): boolean {
        return this._tagsVisible && !this._hiddenTagIds.has(tagId);
    }

    public async focusTag(tag: RoomTagMetadata): Promise<void> {
        if (!this._world?.camera?.controls) return;
        const controls = this._world.camera.controls as any;
        this.setActiveTag(tag.id);

        if (
            typeof tag.cam_x === 'number' &&
            typeof tag.cam_y === 'number' &&
            typeof tag.cam_z === 'number' &&
            typeof tag.target_x === 'number' &&
            typeof tag.target_y === 'number' &&
            typeof tag.target_z === 'number'
        ) {
            await controls.setLookAt(
                tag.cam_x, tag.cam_y, tag.cam_z,
                tag.target_x, tag.target_y, tag.target_z,
                true
            );
            return;
        }

        const currentPos = new THREE.Vector3();
        const currentTarget = new THREE.Vector3();
        controls.getPosition(currentPos);
        controls.getTarget(currentTarget);
        const offset = currentPos.sub(currentTarget);
        if (offset.lengthSq() < 1) offset.set(6, -6, 6);
        const nextPos = new THREE.Vector3(tag.x, tag.y, tag.z).add(offset);
        await controls.setLookAt(nextPos.x, nextPos.y, nextPos.z, tag.x, tag.y, tag.z, true);
    }

    public updateFrustumCulling(): void {
        if (!this._world || !this._tagsVisible) return;
        const cam = this._world.camera.three;
        cam.updateMatrixWorld();
        this._projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._projScreenMatrix);

        let clipState: RoomTagClipState | null = null;
        eventBus.emit('GET_SECTION_BOX_STATE', (state: RoomTagClipState | null) => {
            clipState = state?.enabled ? state : null;
        });

        this._tags.forEach(({ marker, element }, id) => {
            if (this._hiddenTagIds.has(id)) {
                marker.visible = false;
                element.classList.add('hidden');
                return;
            }
            if (marker.parent) marker.parent.updateMatrixWorld(true);
            marker.getWorldPosition(RoomTagManager._scratchPos);
            const inView = this._frustum.containsPoint(RoomTagManager._scratchPos)
                && this.isInsideActiveClip(RoomTagManager._scratchPos, clipState);
            marker.visible = inView;
            element.classList.toggle('hidden', !inView);
        });
    }

    private isInsideActiveClip(position: THREE.Vector3, clipState: RoomTagClipState | null): boolean {
        if (!clipState) return true;
        if (clipState.invertedAxes?.x || clipState.invertedAxes?.y || clipState.invertedAxes?.z) return false;

        const inverseQuaternion = RoomTagManager._scratchInverseQuaternion
            .set(
                clipState.quaternion.x,
                clipState.quaternion.y,
                clipState.quaternion.z,
                clipState.quaternion.w
            )
            .invert();
        const localPosition = RoomTagManager._scratchClipPos
            .copy(position)
            .sub(RoomTagManager._scratchClipCenter.set(
                clipState.center.x,
                clipState.center.y,
                clipState.center.z
            ))
            .applyQuaternion(inverseQuaternion);
        const tolerance = 1e-6;

        return (
            Math.abs(localPosition.x) <= clipState.halfExtents.x + tolerance &&
            Math.abs(localPosition.y) <= clipState.halfExtents.y + tolerance &&
            Math.abs(localPosition.z) <= clipState.halfExtents.z + tolerance
        );
    }

    public clearMarkers(): void {
        this._tags.forEach(({ marker, element }) => {
            if (marker.parent) marker.parent.remove(marker);
            if (element.parentNode) element.parentNode.removeChild(element);
        });
        this._tags.clear();
    }

    public dispose(): void {
        this._unsubscribeSectionBoxUpdated?.();
        this._unsubscribeSectionBoxUpdated = null;
        this.clearMarkers();
        if (this._snapMarker) {
            if (this._snapMarker.parent) this._snapMarker.parent.remove(this._snapMarker);
            if (this._snapMarker.element?.parentNode) {
                this._snapMarker.element.parentNode.removeChild(this._snapMarker.element);
            }
            this._snapMarker = null;
        }
    }

    private populatePillElement(pill: HTMLElement, tag: RoomTagMetadata): void {
        pill.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'room-tag-header';

        const dot = document.createElement('span');
        dot.className = 'room-tag-dot';
        dot.dataset.color = tag.color || 'emerald';
        header.appendChild(dot);

        const roomNumber = (tag.number || '').trim();
        if (roomNumber) {
            const numSpan = document.createElement('span');
            numSpan.className = 'room-tag-number';
            numSpan.textContent = roomNumber;
            header.appendChild(numSpan);
        }

        const nameSpan = document.createElement('span');
        nameSpan.className = 'room-tag-name';
        nameSpan.textContent = tag.name || 'Room';
        header.appendChild(nameSpan);

        pill.appendChild(header);
    }
}
