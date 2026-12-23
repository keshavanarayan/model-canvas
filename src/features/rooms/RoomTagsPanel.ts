import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import type { RoomTagMetadata } from '../../shared/Types';
import { getStoredRoomTags, updateProjectRoomTags } from '../../core/ProjectService';
import { showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import { RoomTagManager } from './RoomTagManager';

/**
 * Mounts the Room Tags sidebar card and placement popup into the DOM.
 */
export function mountRoomsUI(parent: HTMLElement = document.getElementById('app') || document.body): void {
    document.getElementById('rooms-card')?.remove();
    document.getElementById('room-tag-popup')?.remove();
    void parent;
}

/**
 * RoomTagsPanel
 * Manages the Room Tags sidebar card, list rendering, and add/edit popup.
 */
export class RoomTagsPanel {
    private world: OBC.World;
    private manager: RoomTagManager;
    private card: HTMLElement | null;
    private listEl: HTMLElement | null;
    private countBadge: HTMLElement | null;
    private btnVisibility: HTMLElement | null;
    private popup: HTMLElement | null;
    private popupTitle: HTMLElement | null;
    private nameInput: HTMLInputElement | null;
    private areaInput: HTMLInputElement | null;
    private swatchesWrap: HTMLElement | null;

    private projectId: string | null = null;
    private isReadOnly = false;
    private tags: RoomTagMetadata[] = [];
    private pendingPoint: THREE.Vector3 | null = null;
    private editingTagId: string | null = null;
    private movingTagId: string | null = null;
    private selectedColor = 'emerald';

    constructor(world: OBC.World, manager: RoomTagManager) {
        this.world = world;
        this.manager = manager;
        mountRoomsUI();

        this.card = document.getElementById('rooms-card');
        this.listEl = document.getElementById('rooms-list');
        this.countBadge = document.getElementById('rooms-count-badge');
        this.btnVisibility = document.getElementById('btn-rooms-visibility');
        this.popup = document.getElementById('room-tag-popup');
        this.popupTitle = document.getElementById('room-tag-popup-title');
        this.nameInput = document.getElementById('input-room-name') as HTMLInputElement | null;
        this.areaInput = document.getElementById('input-room-area') as HTMLInputElement | null;
        this.swatchesWrap = document.getElementById('room-color-swatches');

        this.bindEvents();
    }

    private bindEvents(): void {
        const header = document.getElementById('rooms-toggle-header');
        header?.addEventListener('click', (e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            this.card?.classList.toggle('collapsed');
        });

        this.btnVisibility?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setTagsVisible(!this.manager.tagsVisible);
        });

        this.swatchesWrap?.querySelectorAll('.room-color-swatch').forEach((btn) => {
            btn.addEventListener('click', () => {
                const color = (btn as HTMLElement).dataset.color || 'emerald';
                this.setSelectedColor(color);
            });
        });

        document.getElementById('btn-room-popup-close')?.addEventListener('click', () => this.closePopup());
        document.getElementById('btn-room-popup-cancel')?.addEventListener('click', () => this.closePopup());
        document.getElementById('btn-room-popup-save')?.addEventListener('click', () => this.saveFromPopup());

        this.nameInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.saveFromPopup();
            } else if (e.key === 'Escape') {
                this.closePopup();
            }
        });

        this.areaInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.saveFromPopup();
            } else if (e.key === 'Escape') {
                this.closePopup();
            }
        });

        this.manager.onTagClick = (tag) => {
            this.manager.focusTag(tag);
        };
    }

    public setToolActive(_active: boolean): void {
        // In-app room creation is disabled; rooms are synced from extensions only.
    }

    public showCard(expand = true): void {
        if (!this.card) return;
        this.card.classList.remove('hidden');
        if (expand) {
            this.card.classList.remove('collapsed');
        }
    }

    public getTags(): RoomTagMetadata[] {
        return this.tags;
    }

    public setTagsVisible(visible: boolean, emitEvent = true): void {
        this.manager.setVisible(visible);
        if (this.btnVisibility) this.btnVisibility.textContent = visible ? 'Hide 3D' : 'Show 3D';
        this.renderList();
        if (emitEvent) {
            const payload = {
                visible,
                hasRooms: this.tags.length > 0,
                count: this.tags.length
            };
            eventBus.emit('ROOM_TAGS_VISIBILITY_CHANGED', payload);
            eventBus.emit('ROOMS_VISIBILITY_CHANGED', payload);
        }
    }

    public mergeEmbeddedTags(embeddedTags: RoomTagMetadata[]): void {
        if (!Array.isArray(embeddedTags) || embeddedTags.length === 0) return;
        const seen = new Set(this.tags.map((t) => t.id || `${t.name}:${t.x}:${t.y}:${t.z}`));
        let added = 0;
        for (const emb of embeddedTags) {
            const key = emb.id || `${emb.name}:${emb.x}:${emb.y}:${emb.z}`;
            if (!seen.has(key)) {
                seen.add(key);
                this.tags.push(emb);
                this.manager.addOrUpdateMarker(emb);
                added++;
            }
        }
        if (added > 0) {
            this.renderList();
            const payload = {
                visible: this.manager.tagsVisible,
                hasRooms: this.tags.length > 0,
                count: this.tags.length
            };
            eventBus.emit('ROOM_TAGS_VISIBILITY_CHANGED', payload);
            eventBus.emit('ROOMS_VISIBILITY_CHANGED', payload);
        }
    }

    public refreshList(): void {
        this.renderList();
    }

    public toggleCard(): void {
        if (!this.card) return;
        this.card.classList.remove('hidden');
        this.card.classList.toggle('collapsed');
    }

    public loadProject(project: any, embeddedTags: RoomTagMetadata[] = []): void {
        this.projectId = project?.id || null;
        this.isReadOnly = true;

        const remoteTags = Array.isArray(project?.room_tags) ? project.room_tags : [];
        const localTags = this.projectId ? getStoredRoomTags(this.projectId) : [];
        const baseTags = remoteTags.length > 0 ? remoteTags : localTags;

        const merged = [...baseTags];
        const seen = new Set(merged.map((t) => t.id || `${t.name}:${t.x}:${t.y}:${t.z}`));
        for (const emb of embeddedTags) {
            const key = emb.id || `${emb.name}:${emb.x}:${emb.y}:${emb.z}`;
            if (!seen.has(key)) {
                seen.add(key);
                merged.push(emb);
            }
        }

        this.tags = merged;
        this.manager.setTags(this.tags);
        this.manager.setVisible(false);
        if (this.btnVisibility) this.btnVisibility.textContent = 'Show 3D';
        this.renderList();
        this.showCard(false);
        const payload = {
            visible: this.manager.tagsVisible,
            hasRooms: this.tags.length > 0,
            count: this.tags.length
        };
        eventBus.emit('ROOM_TAGS_VISIBILITY_CHANGED', payload);
        eventBus.emit('ROOMS_VISIBILITY_CHANGED', payload);
    }

    public clearProject(): void {
        this.projectId = null;
        this.isReadOnly = false;
        this.tags = [];
        this.closePopup();
        this.manager.clearMarkers();
        this.manager.setVisible(false);
        if (this.btnVisibility) this.btnVisibility.textContent = 'Show 3D';
        this.renderList();
        this.card?.classList.add('hidden', 'collapsed');
        const payload = {
            visible: this.manager.tagsVisible,
            hasRooms: false,
            count: 0
        };
        eventBus.emit('ROOM_TAGS_VISIBILITY_CHANGED', payload);
        eventBus.emit('ROOMS_VISIBILITY_CHANGED', payload);
    }

    public async moveTagToPoint(point: THREE.Vector3): Promise<void> {
        if (!this.movingTagId || this.isReadOnly) return;
        const target = this.tags.find(t => t.id === this.movingTagId);
        if (!target) {
            this.movingTagId = null;
            return;
        }
        const camPos = this.world.camera.three.position;
        const controls = this.world.camera.controls as any;
        const camTarget = new THREE.Vector3();
        if (controls?.getTarget) controls.getTarget(camTarget);

        target.x = Number(point.x.toFixed(4));
        target.y = Number(point.y.toFixed(4));
        target.z = Number(point.z.toFixed(4));
        target.cam_x = Number(camPos.x.toFixed(4));
        target.cam_y = Number(camPos.y.toFixed(4));
        target.cam_z = Number(camPos.z.toFixed(4));
        target.target_x = Number(camTarget.x.toFixed(4));
        target.target_y = Number(camTarget.y.toFixed(4));
        target.target_z = Number(camTarget.z.toFixed(4));

        this.manager.addOrUpdateMarker(target);
        this.movingTagId = null;
        eventBus.emit('tool:activated', null);
        showToast(`Moved room tag "${target.name}"`, 'success');
        this.renderList();
        await this.persistTags();
    }

    public isMovingTag(): boolean {
        return Boolean(this.movingTagId);
    }

    public cancelMove(): void {
        this.movingTagId = null;
    }

    public openCreatePopup(point: THREE.Vector3): void {
        if (this.isReadOnly) return;
        this.editingTagId = null;
        this.pendingPoint = point.clone();
        if (this.popupTitle) this.popupTitle.textContent = 'New Room Tag';
        if (this.nameInput) this.nameInput.value = '';
        if (this.areaInput) this.areaInput.value = '';
        this.setSelectedColor('emerald');
        this.popup?.classList.remove('hidden');
        this.nameInput?.focus();
    }

    public openEditPopup(tag: RoomTagMetadata): void {
        if (this.isReadOnly) return;
        this.editingTagId = tag.id;
        this.pendingPoint = null;
        if (this.popupTitle) this.popupTitle.textContent = 'Edit Room Tag';
        if (this.nameInput) this.nameInput.value = tag.name;
        if (this.areaInput) this.areaInput.value = tag.area || '';
        this.setSelectedColor(tag.color || 'emerald');
        this.popup?.classList.remove('hidden');
        this.nameInput?.focus();
        this.nameInput?.select();
    }

    public closePopup(): void {
        this.popup?.classList.add('hidden');
        this.pendingPoint = null;
        this.editingTagId = null;
    }

    private setSelectedColor(color: string): void {
        this.selectedColor = color;
        this.swatchesWrap?.querySelectorAll('.room-color-swatch').forEach((el) => {
            el.classList.toggle('is-selected', (el as HTMLElement).dataset.color === color);
        });
    }

    private async saveFromPopup(): Promise<void> {
        const name = this.nameInput?.value.trim() || '';
        if (!name) {
            showToast('Please enter a room name.', 'warning');
            this.nameInput?.focus();
            return;
        }
        const area = this.areaInput?.value.trim() || undefined;

        if (this.editingTagId) {
            const target = this.tags.find(t => t.id === this.editingTagId);
            if (target) {
                target.name = name;
                target.area = area;
                target.color = this.selectedColor;
                this.manager.addOrUpdateMarker(target);
            }
        } else if (this.pendingPoint) {
            const camPos = this.world.camera.three.position;
            const controls = this.world.camera.controls as any;
            const camTarget = new THREE.Vector3();
            if (controls?.getTarget) {
                controls.getTarget(camTarget);
            }

            const newTag: RoomTagMetadata = {
                id: typeof crypto !== 'undefined' && crypto.randomUUID
                    ? crypto.randomUUID()
                    : `room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                name,
                area,
                color: this.selectedColor,
                x: Number(this.pendingPoint.x.toFixed(4)),
                y: Number(this.pendingPoint.y.toFixed(4)),
                z: Number(this.pendingPoint.z.toFixed(4)),
                cam_x: Number(camPos.x.toFixed(4)),
                cam_y: Number(camPos.y.toFixed(4)),
                cam_z: Number(camPos.z.toFixed(4)),
                target_x: Number(camTarget.x.toFixed(4)),
                target_y: Number(camTarget.y.toFixed(4)),
                target_z: Number(camTarget.z.toFixed(4)),
                created_at: new Date().toISOString()
            };
            this.tags.push(newTag);
            this.manager.addOrUpdateMarker(newTag);
            this.showCard(true);
        }

        this.closePopup();
        this.renderList();
        await this.persistTags();
    }

    private async persistTags(): Promise<void> {
        if (!this.projectId) return;
        await updateProjectRoomTags(this.projectId, this.tags);
    }

    private renderList(): void {
        if (this.countBadge) this.countBadge.textContent = String(this.tags.length);
        const listEl = this.listEl;
        if (!listEl) return;
        listEl.innerHTML = '';

        if (this.tags.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'rooms-empty-state';
            empty.textContent = 'No room tags yet. Sync rooms from your CAD/BIM extension to view them here.';
            listEl.appendChild(empty);
            return;
        }

        this.tags.forEach((tag) => {
            const row = document.createElement('div');
            row.className = 'room-list-row';

            const main = document.createElement('div');
            main.className = 'room-list-row-main';

            const dot = document.createElement('span');
            dot.className = 'room-tag-dot';
            dot.dataset.color = tag.color || 'emerald';
            main.appendChild(dot);

            const nameEl = document.createElement('span');
            nameEl.className = 'room-list-name';
            nameEl.textContent = tag.number ? `${tag.number} · ${tag.name}` : tag.name;
            main.appendChild(nameEl);

            const metaSummary = [tag.area, tag.level, tag.department].filter(Boolean).join(' · ');
            if (metaSummary) {
                const areaEl = document.createElement('span');
                areaEl.className = 'room-list-area';
                areaEl.textContent = metaSummary;
                main.appendChild(areaEl);
            }

            if (!this.manager.isTagVisible(tag.id)) {
                row.classList.add('is-room-hidden');
            }

            row.appendChild(main);

            row.addEventListener('click', () => {
                this.manager.focusTag(tag);
            });

            listEl.appendChild(row);
        });
    }
}
