import * as THREE from 'three';
import { eventBus } from '../../shared/EventBus';
import { escapeHTML, isLocalProjectId } from '../../shared/Utilities';
import { showToast } from '../../shared/DOMUtils';
import { type Project } from '../../shared/Types';

import clashCardHtml from './clash-card.html?raw';

/**
 * Ensures the clash card element is mounted in the left sidebar stack.
 */
export function mountClashCard(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('clash-card')) return;

    let stack = parent.querySelector('.left-sidebar-stack');
    if (!stack) {
        stack = document.createElement('div');
        stack.className = 'left-sidebar-stack';
        parent.appendChild(stack);
    }

    const temp = document.createElement('div');
    temp.innerHTML = clashCardHtml;
    const card = temp.firstElementChild as HTMLElement | null;
    if (card) {
        const propPanel = stack.querySelector('.properties-panel');
        if (propPanel) {
            stack.insertBefore(card, propPanel);
        } else {
            stack.appendChild(card);
        }
    }
}

/**
 * ClashInspectorView
 * Manages the UI card, list rendering, duplicate checking, and conversion logic
 * for geometric clashes detected in the 3D viewer.
 */
export class ClashInspectorView {
    private clashCard: HTMLElement | null;
    private clashList: HTMLElement | null;
    private clashBadge: HTMLElement | null;
    private btnClashClear: HTMLElement | null;
    private btnClashIsolateAll: HTMLElement | null;
    private btnClashRestore: HTMLElement | null;
    private btnClashGhostToggle: HTMLElement | null;
    private btnClashConvertAll: HTMLButtonElement | null;
    private selectClashFilter: HTMLSelectElement | null;
    private selectLayerA: HTMLSelectElement | null;
    private selectLayerB: HTMLSelectElement | null;
    private inputSidebarTolerance: HTMLInputElement | null;
    private spanSidebarToleranceVal: HTMLElement | null;

    private allDetectedClashes: any[] = [];
    private currentRenderedClashes: any[] = [];
    private convertedClashKeys = new Set<string>();
    private existingCommentsList: any[] = [];
    private isClashGhostActive = false;
    private currentClashTolerance = 0;
    private currentProject: Project | null = null;

    constructor() {
        mountClashCard();
        this.clashCard = document.getElementById('clash-card');
        this.clashList = document.getElementById('clash-items-list');
        this.clashBadge = document.getElementById('clash-count-badge');
        this.btnClashClear = document.getElementById('btn-clash-clear');
        this.btnClashIsolateAll = document.getElementById('btn-clash-isolate-all');
        this.btnClashRestore = document.getElementById('btn-clash-restore');
        this.btnClashGhostToggle = document.getElementById('btn-clash-ghost-toggle');
        this.btnClashConvertAll = document.getElementById('btn-clash-convert-all') as HTMLButtonElement | null;
        this.selectClashFilter = document.getElementById('clash-filter-mode') as HTMLSelectElement | null;
        this.selectLayerA = document.getElementById('clash-filter-layer-a') as HTMLSelectElement | null;
        this.selectLayerB = document.getElementById('clash-filter-layer-b') as HTMLSelectElement | null;
        this.inputSidebarTolerance = document.getElementById('clash-sidebar-tolerance') as HTMLInputElement | null;
        this.spanSidebarToleranceVal = document.getElementById('clash-sidebar-tolerance-val');

        this.initEventListeners();
    }

    public setProject(project: Project | null) {
        this.currentProject = project;
    }

    public reset() {
        this.allDetectedClashes = [];
        this.currentRenderedClashes = [];
        this.convertedClashKeys.clear();
        this.isClashGhostActive = false;
        this.btnClashGhostToggle?.classList.remove('active');
        if (this.clashBadge) this.clashBadge.textContent = '0';
        if (this.clashList) {
            this.clashList.innerHTML = '<div class="clash-empty-notice">No clashes detected yet.</div>';
        }
        if (this.clashCard) {
            this.clashCard.classList.add('hidden');
        }
    }

    private isLocalProject(): boolean {
        return isLocalProjectId(this.currentProject?.id);
    }

    private getClashKey(c: any): string {
        const p = c.clashPoint || [0, 0, 0];
        const pStr = `${Number(p[0]).toFixed(2)},${Number(p[1]).toFixed(2)},${Number(p[2]).toFixed(2)}`;
        const idA = c.elementA?.nativeId || c.elementA?.uuid || '';
        const idB = c.elementB?.nativeId || c.elementB?.uuid || '';
        return `${c.sourceLayer || ''}::${c.targetLayer || ''}::${idA}::${idB}::${pStr}`;
    }

    private isClashAlreadyCommented(c: any): boolean {
        const key = this.getClashKey(c);
        if (this.convertedClashKeys.has(key)) return true;

        const p = c.clashPoint || [0, 0, 0];
        const clashX = Number(p[0]);
        const clashY = Number(p[1]);
        const clashZ = Number(p[2]);
        const idA = c.elementA?.nativeId ? String(c.elementA.nativeId) : null;
        const idB = c.elementB?.nativeId ? String(c.elementB.nativeId) : null;

        return this.existingCommentsList.some((existing) => {
            const exX = Number(existing.x ?? existing.target_x);
            const exY = Number(existing.y ?? existing.target_y);
            const exZ = Number(existing.z ?? existing.target_z);
            const distSq = (exX - clashX) ** 2 + (exY - clashY) ** 2 + (exZ - clashZ) ** 2;
            if (distSq < 0.0025) return true;

            const text = `${existing.title || ''} ${existing.description || ''}`;
            if (idA && idB && text.includes(idA) && text.includes(idB)) return true;
            return false;
        });
    }

    private markRowConverted(rowElement?: HTMLElement) {
        if (!rowElement) return;
        const btnComment = rowElement.querySelector('.btn-comment-row');
        if (btnComment) {
            const tag = document.createElement('span');
            tag.className = 'clash-converted-tag';
            tag.title = 'Already recorded as issue';
            tag.textContent = '✓ Recorded';
            btnComment.replaceWith(tag);
        }
    }

    private convertClashIndex(c: any, index: number, rowElement?: HTMLElement): boolean {
        if (this.isLocalProject()) {
            showToast('Comments disabled for local models. Save to Cloud to enable issue tracking.', 'warning');
            return false;
        }

        const key = this.getClashKey(c);
        if (this.isClashAlreadyCommented(c)) {
            this.convertedClashKeys.add(key);
            this.markRowConverted(rowElement);
            showToast(`Clash #${index + 1} has already been recorded as a comment. Duplicate prevented.`, 'warning');
            return false;
        }

        this.convertedClashKeys.add(key);

        const p = c.clashPoint || [0, 0, 0];
        const pos = new THREE.Vector3(p[0], p[1], p[2]);
        const cam = pos.clone().add(new THREE.Vector3(3, 3, 3));

        // Capture viewport snapshot for issue thumbnail
        let viewportSnapshot: string | undefined = undefined;
        try {
            const canvas = document.querySelector('#viewer-container canvas') as HTMLCanvasElement | null;
            if (canvas && canvas.width > 0 && canvas.height > 0) {
                viewportSnapshot = canvas.toDataURL('image/jpeg', 0.8);
            }
        } catch (e) {
            console.warn('[ClashInspectorView] Could not capture viewport snapshot:', e);
        }

        const fakeComment: any = {
            id: `clash-${Date.now()}-${index}`,
            title: `Clash: ${c.sourceLayer || 'Layer A'} × ${c.targetLayer || 'Layer B'}`,
            description: `Collision detected between ${c.sourceLayer || 'Layer A'} and ${c.targetLayer || 'Layer B'} at (${p.map((n: number) => n.toFixed(2)).join(', ')}). Distance: ${c.distance?.toFixed(3) || '0.001'}m.`,
            x: pos.x, y: pos.y, z: pos.z,
            cam_x: cam.x, cam_y: cam.y, cam_z: cam.z,
            target_x: pos.x, target_y: pos.y, target_z: pos.z,
            author_name: 'AI Clash Engine',
            author_email: 'ai@prevueapp.com',
            created_at: new Date().toISOString(),
            is_completed: false,
            viewport_snapshot: viewportSnapshot,
            clash_data: {
                clashIndex: index + 1,
                sourceLayer: c.sourceLayer,
                targetLayer: c.targetLayer,
                elementA: c.elementA,
                elementB: c.elementB
            }
        };

        eventBus.emit('COMMENT_SAVED', fakeComment);
        this.markRowConverted(rowElement);
        return true;
    }

    private initEventListeners() {
        if (this.btnClashGhostToggle) {
            this.btnClashGhostToggle.onclick = (e) => {
                e.stopPropagation();
                this.isClashGhostActive = !this.isClashGhostActive;
                this.btnClashGhostToggle?.classList.toggle('active', this.isClashGhostActive);
                eventBus.emit('UI_TOGGLE_CLASH_GHOST', { enabled: this.isClashGhostActive });
                showToast(
                    this.isClashGhostActive ? 'Clash Ghost Mode enabled (15% context opacity)' : 'Clash Ghost Mode disabled (elements fully hidden)',
                    'info'
                );
            };
        }

        if (this.btnClashIsolateAll) {
            this.btnClashIsolateAll.onclick = (e) => {
                e.stopPropagation();
                eventBus.emit('UI_ISOLATE_ALL_CLASHES', { clashes: this.currentRenderedClashes });
            };
        }

        if (this.btnClashRestore) {
            this.btnClashRestore.onclick = (e) => {
                e.stopPropagation();
                eventBus.emit('UI_RESTORE_CLASH_VISIBILITY');
            };
        }

        const btnFiltersToggle = document.getElementById('btn-clash-filters-toggle');
        const controlsBar = document.getElementById('clash-controls-bar');
        if (btnFiltersToggle && controlsBar) {
            btnFiltersToggle.onclick = (e) => {
                e.stopPropagation();
                const isHidden = controlsBar.classList.toggle('hidden');
                btnFiltersToggle.classList.toggle('active', !isHidden);
            };
        }

        const btnClashClose = document.getElementById('btn-clash-close');
        if (btnClashClose) {
            btnClashClose.onclick = (e) => {
                e.stopPropagation();
                if (this.clashCard) this.clashCard.classList.add('hidden');
                eventBus.emit('UI_CLEAR_CLASHES');
            };
        }

        if (this.btnClashClear) {
            this.btnClashClear.onclick = (e) => {
                e.stopPropagation();
                if (this.clashCard) this.clashCard.classList.add('hidden');
                eventBus.emit('UI_CLEAR_CLASHES');
            };
        }

        eventBus.on('COMMENTS_LOADED', (comments: any[]) => {
            this.existingCommentsList.length = 0;
            if (Array.isArray(comments)) {
                this.existingCommentsList.push(...comments);
            }
        });

        eventBus.on('COMMENT_SAVED', (comment: any) => {
            if (comment && !this.existingCommentsList.some(c => c.id === comment.id)) {
                this.existingCommentsList.push(comment);
            }
        });

        if (this.btnClashConvertAll) {
            this.btnClashConvertAll.onclick = (e) => {
                e.stopPropagation();
                if (this.isLocalProject()) {
                    showToast('Comments disabled for local models. Save to Cloud to enable issue tracking.', 'warning');
                    return;
                }

                if (this.currentRenderedClashes.length === 0) {
                    showToast('No clashes to convert.', 'info');
                    return;
                }
                let convertedCount = 0;
                let alreadyRecordedCount = 0;
                const rows = this.clashList ? Array.from(this.clashList.querySelectorAll('.clash-item-card')) : [];
                this.currentRenderedClashes.forEach((c, idx) => {
                    const rowEl = rows[idx] as HTMLElement | undefined;
                    if (this.isClashAlreadyCommented(c)) {
                        alreadyRecordedCount++;
                        this.markRowConverted(rowEl);
                    } else if (this.convertClashIndex(c, idx, rowEl)) {
                        convertedCount++;
                    }
                });

                if (convertedCount > 0) {
                    const duplicateNotice = alreadyRecordedCount > 0 ? ` (${alreadyRecordedCount} duplicate(s) skipped)` : '';
                    showToast(`Converted ${convertedCount} clash(es) to comments board${duplicateNotice}`, 'success');
                } else if (alreadyRecordedCount > 0) {
                    showToast(`All ${alreadyRecordedCount} clash(es) are already recorded as comments. No duplicates saved.`, 'warning');
                } else {
                    showToast('All visible clashes are already converted.', 'info');
                }
            };
        }

        if (this.inputSidebarTolerance && this.spanSidebarToleranceVal) {
            this.inputSidebarTolerance.oninput = () => {
                this.currentClashTolerance = parseFloat(this.inputSidebarTolerance!.value) || 0;
                this.spanSidebarToleranceVal!.textContent = `${this.currentClashTolerance.toFixed(3)} m`;
            };
            this.inputSidebarTolerance.onchange = () => {
                const betweenModelsOnly = this.selectClashFilter?.value === 'models';
                eventBus.emit('UI_RUN_CLASH_DETECTION', { betweenModelsOnly, tolerance: this.currentClashTolerance });
            };
        }

        if (this.selectClashFilter) {
            this.selectClashFilter.onchange = () => {
                const betweenModelsOnly = this.selectClashFilter!.value === 'models';
                eventBus.emit('UI_RUN_CLASH_DETECTION', { betweenModelsOnly, tolerance: this.currentClashTolerance });
            };
        }

        if (this.selectLayerA) {
            this.selectLayerA.onchange = () => this.applyLayerMatrixFilter();
        }

        if (this.selectLayerB) {
            this.selectLayerB.onchange = () => this.applyLayerMatrixFilter();
        }

        eventBus.on('CLASHES_RENDER_LIST', (data: { clashes: any[] }) => {
            if (!this.clashCard || !this.clashList) return;

            this.convertedClashKeys.clear();
            this.allDetectedClashes = data.clashes || [];
            this.updateLayerMatrixDropdowns();
            this.applyLayerMatrixFilter();

            this.clashCard.classList.remove('hidden');
            this.clashCard.classList.remove('collapsed');
        });
    }

    private updateLayerMatrixDropdowns(): void {
        if (!this.selectLayerA || !this.selectLayerB) return;

        const currentA = this.selectLayerA.value;
        const currentB = this.selectLayerB.value;

        const layersA = new Set<string>();
        const layersB = new Set<string>();

        this.allDetectedClashes.forEach(c => {
            if (c.sourceLayer) layersA.add(c.sourceLayer);
            if (c.targetLayer) layersB.add(c.targetLayer);
        });

        this.selectLayerA.innerHTML = '<option value="all">All A</option>';
        Array.from(layersA).sort().forEach(l => {
            const opt = document.createElement('option');
            opt.value = l;
            opt.textContent = l;
            if (l === currentA) opt.selected = true;
            this.selectLayerA!.appendChild(opt);
        });

        this.selectLayerB.innerHTML = '<option value="all">All B</option>';
        Array.from(layersB).sort().forEach(l => {
            const opt = document.createElement('option');
            opt.value = l;
            opt.textContent = l;
            if (l === currentB) opt.selected = true;
            this.selectLayerB!.appendChild(opt);
        });
    }

    private applyLayerMatrixFilter(): void {
        const valA = this.selectLayerA?.value || 'all';
        const valB = this.selectLayerB?.value || 'all';

        const filtered = this.allDetectedClashes.filter(c => {
            const matchA = valA === 'all' || c.sourceLayer === valA || c.targetLayer === valA;
            const matchB = valB === 'all' || c.sourceLayer === valB || c.targetLayer === valB;
            return matchA && matchB;
        });

        this.renderClashCards(filtered);
    }

    private renderClashCards(items: any[]): void {
        if (!this.clashCard || !this.clashList) return;

        this.currentRenderedClashes = items;
        if (this.clashBadge) this.clashBadge.textContent = String(items.length);

        const isLocal = this.isLocalProject();
        if (this.btnClashConvertAll) {
            if (isLocal) {
                this.btnClashConvertAll.setAttribute('disabled', 'true');
                this.btnClashConvertAll.title = 'Comments disabled for local models (Save to Cloud to enable)';
                this.btnClashConvertAll.style.opacity = '0.45';
                this.btnClashConvertAll.style.cursor = 'not-allowed';
            } else {
                this.btnClashConvertAll.removeAttribute('disabled');
                this.btnClashConvertAll.title = 'Convert all visible clashes into review comments';
                this.btnClashConvertAll.style.opacity = '1';
                this.btnClashConvertAll.style.cursor = 'pointer';
            }
        }

        if (items.length === 0) {
            this.clashList.innerHTML = '<div class="clash-empty-notice">No clashes match the selected filter.</div>';
            return;
        }

        this.clashList.innerHTML = '';
        items.forEach((c: any, index: number) => {
            const row = document.createElement('div');
            row.className = 'clash-item-card';

            const rawIdA = c.elementA?.nativeId ? String(c.elementA.nativeId) : null;
            const rawIdB = c.elementB?.nativeId ? String(c.elementB.nativeId) : null;
            const idA = rawIdA && rawIdA !== c.sourceLayer ? escapeHTML(rawIdA) : null;
            const idB = rawIdB && rawIdB !== c.targetLayer ? escapeHTML(rawIdB) : null;
            const idSummary = idA || idB ? `ID ${[idA, idB].filter(Boolean).join(' · ')}` : '';
            const alreadyRecorded = this.isClashAlreadyCommented(c);

            row.innerHTML = `
                <div class="clash-item-header">
                    <div class="clash-item-title-group">
                        <span class="clash-item-title">Clash #${index + 1}</span>
                        <span class="clash-distance-tag">${c.distance?.toFixed(3) || '0.000'}m</span>
                    </div>
                    <div class="clash-row-actions">
                        ${alreadyRecorded
                            ? `<span class="clash-converted-tag" title="Already recorded as issue">✓ Recorded</span>`
                            : `<button class="pill-btn secondary xs btn-comment-row" ${isLocal ? 'disabled' : ''} title="${isLocal ? 'Comments disabled for local models' : 'Create review issue with 3D pin and viewport screenshot'}">
                                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                                </svg>
                                <span>Issue</span>
                            </button>`
                        }
                    </div>
                </div>
                <div class="clash-item-sub">
                    <span class="clash-layer-tag">${escapeHTML(c.sourceLayer || 'Layer A')}</span>
                    <span class="clash-layer-sep">×</span>
                    <span class="clash-layer-tag">${escapeHTML(c.targetLayer || 'Layer B')}</span>
                </div>
                ${idSummary ? `<div class="clash-native-ids-line">${idSummary}</div>` : ''}
            `;

            // Isolate colliding elements and zoom into the clash point
            row.onclick = () => {
                this.clashList?.querySelectorAll('.clash-item-card.is-active').forEach(el => el.classList.remove('is-active'));
                row.classList.add('is-active');
                eventBus.emit('UI_ISOLATE_CLASH', { clash: c });
            };

            // Record as comment pin
            const btnComment = row.querySelector('.btn-comment-row') as HTMLElement | null;
            if (btnComment) {
                btnComment.onclick = (e) => {
                    e.stopPropagation();
                    if (isLocal) {
                        showToast('Comments disabled for local models. Save to Cloud to enable issue tracking.', 'warning');
                        return;
                    }
                    if (this.convertClashIndex(c, index, row)) {
                        showToast(`Created review issue for Clash #${index + 1}`, 'success');
                    }
                };
            }

            this.clashList!.appendChild(row);
        });
    }
}
