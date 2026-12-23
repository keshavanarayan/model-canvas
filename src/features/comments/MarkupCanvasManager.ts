import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import markupToolbarHtml from './markup-toolbar.html?raw';
import markupPopupHtml from './markup-popup.html?raw';

import {
    renderSafeZoneOverlay,
    renderShape,
    renderStroke,
    renderText,
    renderMarkupElements,
    type MarkupPoint,
    type MarkupStroke,
    type MarkupShape,
    type MarkupText,
    type SheetMarkupContext,
    type SerializedMarkup,
    type MarkupSnapshot,
    type MarkupSafeRegion
} from './markupCanvasRenderers';

export type {
    MarkupPoint,
    MarkupStroke,
    MarkupShape,
    MarkupText,
    SheetMarkupContext,
    SerializedMarkup,
    MarkupSnapshot,
    MarkupSafeRegion
};
export { renderSafeZoneOverlay as drawSafeZone, renderShape as drawShape, renderStroke as drawStroke, renderText as drawText };

export class MarkupCanvasManager {
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;
    private container: HTMLElement;
    private floatingToolbar: HTMLElement | null = null;

    private isDrawing = false;
    private currentStroke: MarkupPoint[] = [];
    private dragStartPoint: { x: number; y: number } | null = null;
    private currentPreviewShape: MarkupShape | null = null;

    private strokes: MarkupStroke[] = [];
    private shapes: MarkupShape[] = [];
    private texts: MarkupText[] = [];

    private undoStack: MarkupSnapshot[] = [];
    private redoStack: MarkupSnapshot[] = [];

    private mode: 'pen' | 'arrow' | 'rect' | 'text' | 'eraser' = 'pen';
    private activeColor = '#ef4444';
    private strokeWidth = 3;
    private isEnabled = false;

    public activeCommentCam: { x: number; y: number; z: number } | null = null;
    public activeCommentTarget: { x: number; y: number; z: number } | null = null;
    private activeCommentId: string | null = null;
    private editingCommentId: string | null = null;
    private activeCommentZoom: number | null = null;
    private activeSheetContext: SheetMarkupContext | null = null;

    private pinWorldPoint: THREE.Vector3 | null = null;
    private pinLocalPoint: THREE.Vector3 | null = null;
    private capturedCamPos: THREE.Vector3 | null = null;
    private capturedCamTarget: THREE.Vector3 | null = null;
    private capturedSectionBox: any = null;
    private _pinPlaced = false;
    private _pinBanner: HTMLElement | null = null;
    private _tempPinMarker: CSS2DObject | null = null;
    private _tempPinScene: THREE.Object3D | null = null;
    private viewportRect: { left: number; top: number; width: number; height: number } | null = null;

    private popup: HTMLElement | null = null;
    private titleInput: HTMLInputElement | null = null;
    private descInput: HTMLTextAreaElement | null = null;
    private prioritySelect: HTMLSelectElement | null = null;
    private btnPopupConfirm: HTMLElement | null = null;
    private btnPopupCancel: HTMLElement | null = null;
    public markupTitle = '';
    public markupDescription = '';
    public markupPriority = 'medium';
    private _pendingPinResult: {
        worldPoint: THREE.Vector3;
        localPoint: THREE.Vector3;
        camPos: THREE.Vector3;
        camTarget: THREE.Vector3;
    } | null = null;

    public scene: THREE.Object3D | null = null;
    public onPinPlaced?: (worldPoint: THREE.Vector3) => void;
    public onPinPlacedStateChange?: (pinPlaced: boolean) => void;
    private recordedWidth = 0;
    private recordedHeight = 0;
    private _isFlyingToComment = false;
    private _flyingTimeout: any = null;
    private _arrivalGraceUntil = 0;

    public onRequestPin: ((clientX: number, clientY: number) => {
        worldPoint: THREE.Vector3;
        localPoint: THREE.Vector3;
        camPos: THREE.Vector3;
        camTarget: THREE.Vector3;
    } | null) | null = null;

    constructor(container: HTMLElement) {
        this.container = container;
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'freeform-markup-canvas';
        this.canvas.style.display = 'none';
        this.canvas.style.opacity = '0';
        container.appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d')!;

        this.createToolbar();
        this.createPopup();
        this.resize();
        window.addEventListener('resize', () => this.resize());
        this.initEvents();
        this.initKeyboardShortcuts();

        eventBus.on('COMMENT_DELETED', (deletedId: string) => {
            if (this.activeCommentId === deletedId) {
                this.clear();
            }
        });

        eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: any) => {
            const rect = data?.perspectiveRect || data?.rect || null;
            this.setViewportRect(rect);
        });

        eventBus.on('PROJECT_UNLOADED', () => {
            this.setEnabled(false);
            this.clear();
        });

        eventBus.on('UI_NAVIGATE_HOME', () => {
            this.setEnabled(false);
            this.clear();
        });

        eventBus.on('SHEETS_MODE_CHANGED', ({ open }: { open: boolean }) => {
            if (!open && !this.isEnabled && this.activeSheetContext) {
                this.clear();
            }
        });

        eventBus.on('SHEETS_VIEWBOX_CHANGED', (payload: { sheetId?: number; viewBox?: { x: number; y: number; w: number; h: number } }) => {
            if (this.isEnabled || !this.activeSheetContext) return;
            if (this.strokes.length === 0 && this.shapes.length === 0 && this.texts.length === 0) return;
            const vb = payload?.viewBox;
            const origVb = this.activeSheetContext.viewBox;
            const isSame = vb && origVb &&
                Math.abs(vb.x - origVb.x) < 1e-3 &&
                Math.abs(vb.y - origVb.y) < 1e-3 &&
                Math.abs(vb.w - origVb.w) < 1e-3 &&
                Math.abs(vb.h - origVb.h) < 1e-3;
            if (!isSame && this.canvas.style.opacity !== '0') {
                this.canvas.style.transition = 'opacity 0.2s ease';
                this.canvas.style.opacity = '0';
                this.canvas.style.display = 'none';
                this.canvas.style.pointerEvents = 'none';
                eventBus.emit('MARKUP_CLEARED_ON_CAMERA_MOVE');
            }
        });

        eventBus.on('CAMERA_FLYING_TO_COMMENT', () => {
            this._isFlyingToComment = true;
            this._arrivalGraceUntil = 0;
            this.canvas.style.transition = 'opacity 0.15s ease';
            this.canvas.style.opacity = '0';
        });

        eventBus.on('CAMERA_ARRIVED_AT_COMMENT', () => {
            this._isFlyingToComment = false;
            this._arrivalGraceUntil = Date.now() + 450;
            if (this._flyingTimeout) {
                clearTimeout(this._flyingTimeout);
                this._flyingTimeout = null;
            }
            if (this.strokes.length > 0 || this.shapes.length > 0 || this.texts.length > 0) {
                this.canvas.style.display = 'block';
                this.canvas.style.transition = 'opacity 0.2s ease';
                this.canvas.style.opacity = '1';
                this.canvas.style.pointerEvents = 'none';
                this.redraw();
            }
        });
    }

    private pushSnapshot() {
        this.undoStack.push({
            strokes: JSON.parse(JSON.stringify(this.strokes)),
            shapes: JSON.parse(JSON.stringify(this.shapes)),
            texts: JSON.parse(JSON.stringify(this.texts))
        });
        if (this.undoStack.length > 30) this.undoStack.shift();
        this.redoStack = [];
    }

    public undo() {
        if (this.undoStack.length === 0) return;
        this.redoStack.push({
            strokes: JSON.parse(JSON.stringify(this.strokes)),
            shapes: JSON.parse(JSON.stringify(this.shapes)),
            texts: JSON.parse(JSON.stringify(this.texts))
        });
        const prev = this.undoStack.pop()!;
        this.strokes = prev.strokes;
        this.shapes = prev.shapes;
        this.texts = prev.texts;
        this.redraw();
    }

    public redo() {
        if (this.redoStack.length === 0) return;
        this.undoStack.push({
            strokes: JSON.parse(JSON.stringify(this.strokes)),
            shapes: JSON.parse(JSON.stringify(this.shapes)),
            texts: JSON.parse(JSON.stringify(this.texts))
        });
        const next = this.redoStack.pop()!;
        this.strokes = next.strokes;
        this.shapes = next.shapes;
        this.texts = next.texts;
        this.redraw();
    }

    private initKeyboardShortcuts() {
        window.addEventListener('keydown', (e) => {
            if (!this.isEnabled) return;
            const target = e.target as HTMLElement;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

            if (e.key === 'Escape') {
                e.preventDefault();
                this.setEnabled(false);
                eventBus.emit('UI_REQUEST_TOOL', 'highlight');
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                if (e.shiftKey) this.redo();
                else this.undo();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                this.redo();
            }
        });
    }

    private createToolbar() {
        this.floatingToolbar = document.createElement('div');
        this.floatingToolbar.id = 'markup-floating-toolbar';
        this.floatingToolbar.className = 'markup-floating-toolbar';
        this.floatingToolbar.innerHTML = markupToolbarHtml;
        this.container.appendChild(this.floatingToolbar);
        this.bindToolbarButtons();
    }

    private createPopup() {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = markupPopupHtml;
        this.popup = wrapper.firstElementChild as HTMLElement;
        if (this.popup) {
            this.container.appendChild(this.popup);
            this.titleInput = this.popup.querySelector('#markup-title-input') as HTMLInputElement | null;
            this.descInput = this.popup.querySelector('#markup-desc-input') as HTMLTextAreaElement | null;
            this.prioritySelect = this.popup.querySelector('#markup-priority-select') as HTMLSelectElement | null;
            this.btnPopupConfirm = this.popup.querySelector('#btn-markup-popup-confirm');
            this.btnPopupCancel = this.popup.querySelector('#btn-markup-popup-cancel');

            this.popup.addEventListener('pointerdown', (e) => e.stopPropagation());
            this.popup.addEventListener('mousedown', (e) => e.stopPropagation());
            this.popup.addEventListener('click', (e) => e.stopPropagation());

            if (this.btnPopupConfirm) {
                this.btnPopupConfirm.onclick = (e) => {
                    e.stopPropagation();
                    this._confirmMarkupPopup();
                };
            }

            if (this.btnPopupCancel) {
                this.btnPopupCancel.onclick = (e) => {
                    e.stopPropagation();
                    this._cancelMarkupPopup();
                };
            }

            this.popup.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    this._cancelMarkupPopup();
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.target === this.titleInput)) {
                    e.preventDefault();
                    e.stopPropagation();
                    this._confirmMarkupPopup();
                }
            });
        }
    }

    private bindToolbarButtons() {
        const setMode = (newMode: typeof this.mode) => {
            this.mode = newMode;
            const modes = ['pen', 'arrow', 'rect', 'text', 'eraser'];
            modes.forEach(m => {
                const el = document.getElementById(`btn-markup-mode-${m}`);
                if (el) {
                    el.className = m === newMode
                        ? 'pill-btn primary small markup-btn'
                        : 'pill-btn secondary small markup-btn';
                }
            });
            this._applyDrawCursor();
        };

        const setSize = (size: number, activeId: string) => {
            this.strokeWidth = size;
            ['btn-markup-size-sm', 'btn-markup-size-md', 'btn-markup-size-lg'].forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.className = id === activeId
                        ? 'pill-btn primary small markup-size-btn'
                        : 'pill-btn secondary small markup-size-btn';
                }
            });
        };

        const btnPen = document.getElementById('btn-markup-mode-pen');
        const btnArrow = document.getElementById('btn-markup-mode-arrow');
        const btnRect = document.getElementById('btn-markup-mode-rect');
        const btnText = document.getElementById('btn-markup-mode-text');
        const btnEraser = document.getElementById('btn-markup-mode-eraser');

        const btnSizeSm = document.getElementById('btn-markup-size-sm');
        const btnSizeMd = document.getElementById('btn-markup-size-md');
        const btnSizeLg = document.getElementById('btn-markup-size-lg');

        const btnUndo = document.getElementById('btn-markup-undo');
        const btnRedo = document.getElementById('btn-markup-redo');
        const btnRepin = document.getElementById('btn-markup-repin');
        const btnDelete = document.getElementById('btn-markup-delete');
        const btnSave = document.getElementById('btn-markup-save');
        const btnDownload = document.getElementById('btn-markup-download');
        const btnClose = document.getElementById('btn-markup-close');

        if (btnPen) btnPen.onclick = (e) => { e.stopPropagation(); setMode('pen'); };
        if (btnArrow) btnArrow.onclick = (e) => { e.stopPropagation(); setMode('arrow'); };
        if (btnRect) btnRect.onclick = (e) => { e.stopPropagation(); setMode('rect'); };
        if (btnText) btnText.onclick = (e) => { e.stopPropagation(); setMode('text'); };
        if (btnEraser) btnEraser.onclick = (e) => { e.stopPropagation(); setMode('eraser'); };

        if (btnSizeSm) btnSizeSm.onclick = (e) => { e.stopPropagation(); setSize(2, 'btn-markup-size-sm'); };
        if (btnSizeMd) btnSizeMd.onclick = (e) => { e.stopPropagation(); setSize(4, 'btn-markup-size-md'); };
        if (btnSizeLg) btnSizeLg.onclick = (e) => { e.stopPropagation(); setSize(8, 'btn-markup-size-lg'); };

        if (btnUndo) btnUndo.onclick = (e) => { e.stopPropagation(); this.undo(); };
        if (btnRedo) btnRedo.onclick = (e) => { e.stopPropagation(); this.redo(); };
        if (btnRepin) btnRepin.onclick = (e) => { e.stopPropagation(); this.resetPin(); };
        if (btnDelete) btnDelete.onclick = (e) => {
            e.stopPropagation();
            this.pushSnapshot();
            this.clear();
            showToast('Markups deleted.', 'info');
        };
        if (btnSave) btnSave.onclick = (e) => {
            e.stopPropagation();
            const data = this.serializeStrokes();
            if (!data) {
                showToast('Draw some markups before saving.', 'info');
                return;
            }
            if (this.editingCommentId) {
                eventBus.emit('MARKUP_UPDATE_TRIGGERED', {
                    commentId: this.editingCommentId,
                    markupData: data
                });
                return;
            }
            if (this.markupTitle || this.markupDescription) {
                eventBus.emit('MARKUP_SAVE_TRIGGERED', {
                    markupData: data,
                    title: this.markupTitle,
                    description: this.markupDescription,
                    priority: this.markupPriority
                });
                return;
            }
            const rect = this.canvas.getBoundingClientRect();
            const centerX = rect.left + Math.max(20, rect.width / 2 - 130);
            const centerY = rect.top + Math.max(20, rect.height / 2 - 110);
            this._showMarkupPopup(centerX, centerY);
        };
        if (btnDownload) btnDownload.onclick = (e) => {
            e.stopPropagation();
            this.downloadSnapshot();
        };
        if (btnClose) btnClose.onclick = (e) => {
            e.stopPropagation();
            this.setEnabled(false);
            eventBus.emit('UI_REQUEST_TOOL', 'highlight');
        };

        const colors = [
            { id: 'btn-markup-color-red', color: '#ef4444' },
            { id: 'btn-markup-color-amber', color: '#18181b' },
            { id: 'btn-markup-color-emerald', color: '#10b981' },
            { id: 'btn-markup-color-white', color: '#ffffff' }
        ];

        colors.forEach(c => {
            const btn = document.getElementById(c.id);
            if (btn) {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    this.activeColor = c.color;
                    colors.forEach(other => {
                        const el = document.getElementById(other.id);
                        if (el) el.style.border = other.id === c.id ? '2px solid #18181b' : '2px solid transparent';
                    });
                };
            }
        });

        this._enterPinPhaseUI();
    }

    public setViewportRect(rect: { left: number; top: number; width: number; height: number } | null): void {
        this.viewportRect = rect;
        this.resize();
    }

    public getViewportBounds(): { left: number; top: number; width: number; height: number } {
        if (this.viewportRect) {
            const containerRect = this.container.getBoundingClientRect();
            return {
                left: containerRect.left + this.viewportRect.left,
                top: containerRect.top + this.viewportRect.top,
                width: this.viewportRect.width,
                height: this.viewportRect.height
            };
        }
        const rect = this.canvas.getBoundingClientRect();
        return {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
        };
    }

    public resize() {
        const parentRect = this.canvas.parentElement?.getBoundingClientRect();
        if (!parentRect || parentRect.width <= 0 || parentRect.height <= 0) return;

        const w = this.viewportRect ? this.viewportRect.width : parentRect.width;
        const h = this.viewportRect ? this.viewportRect.height : parentRect.height;
        const left = this.viewportRect ? this.viewportRect.left : 0;
        const top = this.viewportRect ? this.viewportRect.top : 0;

        const dpr = window.devicePixelRatio || 1;
        this.canvas.style.position = 'absolute';
        this.canvas.style.left = `${left}px`;
        this.canvas.style.top = `${top}px`;
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        if (this.ctx) {
            this.ctx.setTransform(1, 0, 0, 1, 0, 0);
            this.ctx.scale(dpr, dpr);
            if (this.isEnabled || (this.activeCommentId && (this.strokes.length > 0 || this.shapes.length > 0 || this.texts.length > 0))) {
                this.redraw();
            } else {
                this.ctx.clearRect(0, 0, w, h);
            }
        }
    }

    public getProjectionTransform(): { scale: number; offsetX: number; offsetY: number } {
        const rect = this.canvas.getBoundingClientRect();
        const currentWidth = rect.width;
        const currentHeight = rect.height;

        if (this.recordedHeight > 0 && this.recordedWidth > 0 && currentHeight > 0) {
            const scale = currentHeight / this.recordedHeight;
            const offsetX = (currentWidth - (this.recordedWidth * scale)) / 2;
            const offsetY = 0;
            return { scale, offsetX, offsetY };
        }
        return { scale: 1, offsetX: 0, offsetY: 0 };
    }

    public getSafeRegion(): { x: number; y: number; width: number; height: number } {
        const baseW = this.recordedWidth > 0 ? this.recordedWidth : (this.canvas.width / (window.devicePixelRatio || 1));
        const baseH = this.recordedHeight > 0 ? this.recordedHeight : (this.canvas.height / (window.devicePixelRatio || 1));

        // 9:16 mobile portrait aspect ratio
        const targetAspect = 9 / 16;
        const padY = baseH * 0.08;
        const safeH = baseH - (padY * 2);
        const maxSafeW = safeH * targetAspect;
        const safeW = Math.min(baseW * 0.94, maxSafeW);

        const safeX = (baseW - safeW) / 2;
        const safeY = padY;

        return { x: safeX, y: safeY, width: safeW, height: safeH };
    }

    private drawSafeZone(ctx: CanvasRenderingContext2D) {
        if (!this.isEnabled) return;
        const rect = this.getSafeRegion();
        const baseW = this.recordedWidth > 0 ? this.recordedWidth : (this.canvas.width / (window.devicePixelRatio || 1));
        const baseH = this.recordedHeight > 0 ? this.recordedHeight : (this.canvas.height / (window.devicePixelRatio || 1));
        renderSafeZoneOverlay(ctx, rect, baseW, baseH);
    }

    public setEnabled(enabled: boolean) {
        this.isEnabled = enabled;
        this.canvas.style.pointerEvents = enabled ? 'auto' : 'none';
        this.canvas.style.opacity = enabled ? '1' : '0';
        this.canvas.style.display = enabled ? 'block' : 'none';
        if (this.floatingToolbar) {
            this.floatingToolbar.style.display = enabled ? 'flex' : 'none';
        }
        if (enabled) {
            // Fresh canvas for each new markup session - clear any previous notes!
            this.clear();
            this.resize();
            const rect = this.canvas.getBoundingClientRect();
            this.recordedWidth = Math.round(rect.width);
            this.recordedHeight = Math.round(rect.height);

            if (document.body.classList.contains('is-sheets-mode')) {
                this._pinPlaced = true;
                this._pendingPinResult = null;
                this.pinWorldPoint = null;
                this.pinLocalPoint = null;
                this.capturedCamPos = null;
                this.capturedCamTarget = null;
                this.markupTitle = '';
                this.markupDescription = '';
                this.markupPriority = 'medium';
                this._hideMarkupPopup();
                this._removeTempPin();
                this._hidePinBanner();
                this._enterDrawPhaseUI();
                this._applyDrawCursor();
                if (this.onPinPlacedStateChange) {
                    this.onPinPlacedStateChange(true);
                }
            } else {
                this.resetPin();
            }
            this.redraw();
        } else {
            this.isDrawing = false;
            this._hideMarkupPopup();
            this._hidePinBanner();
            this._removeTempPin();
            this._pendingPinResult = null;
            this.markupTitle = '';
            this.markupDescription = '';
            this.markupPriority = 'medium';
            this.canvas.style.cursor = 'default';
            this.clear();
            if (this.onPinPlacedStateChange) {
                this.onPinPlacedStateChange(false);
            }
        }
    }

    private _applyDrawCursor() {
        this.canvas.style.cursor =
            this.mode === 'text' ? 'text' :
            this.mode === 'eraser' ? 'cell' :
            'crosshair';
    }

    private _enterPinPhaseUI() {
        if (this.floatingToolbar) {
            this.floatingToolbar.classList.add('is-pin-pending');
            this.floatingToolbar.querySelectorAll('button').forEach((btn) => {
                if (btn.id !== 'btn-markup-close') {
                    btn.disabled = true;
                }
            });
        }
        const modes = ['pen', 'arrow', 'rect', 'text', 'eraser'];
        modes.forEach(m => {
            const el = document.getElementById(`btn-markup-mode-${m}`) as HTMLButtonElement | null;
            if (el) {
                el.disabled = true;
                el.className = 'pill-btn secondary small markup-btn';
            }
        });
        const pinBtn = document.getElementById('btn-markup-repin');
        if (pinBtn) pinBtn.className = 'pill-btn primary small markup-btn';
    }

    private _enterDrawPhaseUI() {
        if (this.floatingToolbar) {
            this.floatingToolbar.classList.remove('is-pin-pending');
            this.floatingToolbar.querySelectorAll('button').forEach((btn) => {
                btn.disabled = false;
            });
        }
        const modes = ['pen', 'arrow', 'rect', 'text', 'eraser'];
        if (!modes.includes(this.mode)) this.mode = 'pen';
        modes.forEach(m => {
            const el = document.getElementById(`btn-markup-mode-${m}`) as HTMLButtonElement | null;
            if (el) {
                el.disabled = false;
                el.style.opacity = '';
                el.className = m === this.mode
                    ? 'pill-btn primary small markup-btn'
                    : 'pill-btn secondary small markup-btn';
            }
        });
        const pinBtn = document.getElementById('btn-markup-repin');
        if (pinBtn) pinBtn.className = 'pill-btn secondary small markup-btn';
    }

    private _showPinBanner() {
        if (!this._pinBanner) {
            this._pinBanner = document.createElement('div');
            this._pinBanner.className = 'markup-pin-banner';
            this._pinBanner.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg><span>Click a point on the 3D model to place the reference pin</span>`;
            this.container.appendChild(this._pinBanner);
        }
        this._pinBanner.style.display = 'flex';
    }

    private _hidePinBanner() {
        if (this._pinBanner) this._pinBanner.style.display = 'none';
    }

    private _placeTempPin(worldPoint: THREE.Vector3, scene: THREE.Object3D | null) {
        this._removeTempPin();
        if (!scene) return;
        const div = document.createElement('div');
        div.className = 'markup-temp-pin';
        div.innerHTML = `<div class="markup-temp-pin-dot"></div><div class="markup-temp-pin-line"></div>`;
        const obj = new CSS2DObject(div);
        obj.position.copy(worldPoint);
        scene.add(obj);
        this._tempPinMarker = obj;
        this._tempPinScene = scene;
    }

    private _removeTempPin() {
        if (this._tempPinMarker && this._tempPinScene) {
            this._tempPinScene.remove(this._tempPinMarker);
        }
        this._tempPinMarker = null;
        this._tempPinScene = null;
    }

    public setPinFromRaycast(clientX: number, clientY: number, scene?: THREE.Object3D): boolean {
        if (this._pinPlaced) return true;
        if (!this.onRequestPin) return false;
        const result = this.onRequestPin(clientX, clientY);
        if (!result) return false;
        this._pendingPinResult = result;
        const sc = scene || this.scene;
        if (sc) this._placeTempPin(result.worldPoint, sc);
        if (this.onPinPlaced) this.onPinPlaced(result.worldPoint);
        this._showMarkupPopup(clientX, clientY);
        return true;
    }

    private _showMarkupPopup(clientX: number, clientY: number) {
        if (!this.popup) return;
        const popupW = 260;
        const popupH = 220;
        const x = Math.min(clientX + 15, window.innerWidth - popupW);
        const y = Math.min(Math.max(clientY - 20, 20), window.innerHeight - popupH);
        this.popup.style.left = `${Math.max(10, x)}px`;
        this.popup.style.top = `${Math.max(10, y)}px`;
        this.popup.classList.remove('hidden');

        if (this.titleInput) this.titleInput.value = '';
        if (this.descInput) this.descInput.value = '';
        if (this.prioritySelect) this.prioritySelect.value = 'medium';
        if (this.btnPopupConfirm) {
            this.btnPopupConfirm.textContent = this._pendingPinResult ? 'Start Markup' : 'Save Markup';
        }

        setTimeout(() => {
            this.descInput?.focus();
        }, 50);
    }

    private _hideMarkupPopup() {
        if (this.popup) {
            this.popup.classList.add('hidden');
        }
    }

    private _confirmMarkupPopup() {
        const title = this.titleInput?.value.trim() || '';
        const desc = this.descInput?.value.trim() || '';
        if (!title && !desc) {
            showToast('Please enter a title or description for the markup.', 'info');
            this.titleInput?.focus();
            return;
        }

        this.markupTitle = title || desc;
        this.markupDescription = desc || title;
        this.markupPriority = this.prioritySelect?.value || 'medium';

        if (!this._pendingPinResult) {
            const markupData = this.serializeStrokes();
            this._hideMarkupPopup();
            if (!markupData) {
                showToast('Draw some markups before saving.', 'info');
                return;
            }
            eventBus.emit('MARKUP_SAVE_TRIGGERED', {
                markupData,
                title: this.markupTitle,
                description: this.markupDescription,
                priority: this.markupPriority
            });
            return;
        }

        this.pinWorldPoint = this._pendingPinResult.worldPoint;
        this.pinLocalPoint = this._pendingPinResult.localPoint;
        this.capturedCamPos = this._pendingPinResult.camPos;
        this.capturedCamTarget = this._pendingPinResult.camTarget;

        let currentBoxState: any = null;
        eventBus.emit('GET_SECTION_BOX_STATE', (state: any) => {
            currentBoxState = state;
        });
        this.capturedSectionBox = currentBoxState;

        this._pinPlaced = true;
        this._hidePinBanner();
        this._hideMarkupPopup();
        this._enterDrawPhaseUI();
        this._applyDrawCursor();

        if (this.pinWorldPoint && this.onPinPlaced) {
            this.onPinPlaced(this.pinWorldPoint);
        }
        if (this.onPinPlacedStateChange) {
            this.onPinPlacedStateChange(true);
        }
        showToast('Draw your markup on the screen.', 'info');
    }

    private _cancelMarkupPopup() {
        this._hideMarkupPopup();
        if (this._pendingPinResult) {
            this.resetPin();
        }
    }

    public getMarkupAnchor() {
        return {
            pinWorldPoint: this.pinWorldPoint,
            pinLocalPoint: this.pinLocalPoint,
            capturedCamPos: this.capturedCamPos,
            capturedCamTarget: this.capturedCamTarget,
            pinPlaced: this._pinPlaced
        };
    }

    public resetPin() {
        this._pinPlaced = false;
        this._pendingPinResult = null;
        this.pinWorldPoint = null;
        this.pinLocalPoint = null;
        this.capturedCamPos = null;
        this.capturedCamTarget = null;
        this.capturedSectionBox = null;
        this.markupTitle = '';
        this.markupDescription = '';
        this.markupPriority = 'medium';
        this._removeTempPin();
        this._hideMarkupPopup();
        this.canvas.style.cursor = 'crosshair';
        this._showPinBanner();
        this._enterPinPhaseUI();
        if (this.onPinPlacedStateChange) this.onPinPlacedStateChange(false);
    }

    private initEvents() {
        const getCanvasPoint = (e: PointerEvent): MarkupPoint => {
            const rect = this.canvas.getBoundingClientRect();
            const { scale, offsetX, offsetY } = this.getProjectionTransform();
            const rawX = e.clientX - rect.left;
            const rawY = e.clientY - rect.top;
            let x = (rawX - offsetX) / scale;
            let y = (rawY - offsetY) / scale;

            if (this._pinPlaced) {
                const safe = this.getSafeRegion();
                x = Math.max(safe.x, Math.min(safe.x + safe.width, x));
                y = Math.max(safe.y, Math.min(safe.y + safe.height, y));
            }

            return {
                x,
                y,
                pressure: e.pressure > 0 ? e.pressure : 0.5
            };
        };

        const startDrawing = (e: PointerEvent) => {
            if (!this.isEnabled) return;
            e.preventDefault();

            if (!this._pinPlaced) {
                console.log('[Markup] First click: placing pin with raycast...');
                this.setPinFromRaycast(e.clientX, e.clientY);
                return;
            }

            const rect = this.canvas.getBoundingClientRect();
            const { scale, offsetX, offsetY } = this.getProjectionTransform();
            const rawPtX = ((e.clientX - rect.left) - offsetX) / scale;
            const rawPtY = ((e.clientY - rect.top) - offsetY) / scale;
            const safe = this.getSafeRegion();
            const isOutside = rawPtX < safe.x || rawPtX > safe.x + safe.width || rawPtY < safe.y || rawPtY > safe.y + safe.height;
            if (isOutside) {
                showToast('Drawing is constrained to Safe Area for cross-device visibility.', 'info');
            }

            console.log('[Markup] Pen stroke started. No 3D raycasting active.');
            this.canvas.setPointerCapture(e.pointerId);
            const pt = getCanvasPoint(e);

            if (this.mode === 'text') {
                this.addTextInput(pt.x, pt.y);
                return;
            }

            if (this.mode === 'eraser') {
                this.pushSnapshot();
                this.eraseAtPoint(pt.x, pt.y);
                this.isDrawing = true;
                return;
            }

            this.pushSnapshot();
            this.isDrawing = true;

            if (this.mode === 'arrow' || this.mode === 'rect') {
                this.dragStartPoint = { x: pt.x, y: pt.y };
                this.currentPreviewShape = {
                    type: this.mode,
                    startX: pt.x,
                    startY: pt.y,
                    endX: pt.x,
                    endY: pt.y,
                    color: this.activeColor,
                    width: this.strokeWidth
                };
            } else {
                this.currentStroke = [pt];
                const { scale, offsetX, offsetY } = this.getProjectionTransform();
                this.ctx.save();
                this.ctx.translate(offsetX, offsetY);
                this.ctx.scale(scale, scale);
                this.ctx.fillStyle = this.activeColor;
                this.ctx.beginPath();
                this.ctx.arc(pt.x, pt.y, Math.max(1.5, this.strokeWidth / 2), 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.restore();
            }
        };

        const draw = (e: PointerEvent) => {
            if (!this._pinPlaced || !this.isDrawing || !this.isEnabled) return;
            e.preventDefault();
            const pt = getCanvasPoint(e);

            if (this.mode === 'eraser') {
                this.eraseAtPoint(pt.x, pt.y);
                return;
            }

            if (this.mode === 'arrow' || this.mode === 'rect') {
                if (this.dragStartPoint) {
                    this.currentPreviewShape = {
                        type: this.mode,
                        startX: this.dragStartPoint.x,
                        startY: this.dragStartPoint.y,
                        endX: pt.x,
                        endY: pt.y,
                        color: this.activeColor,
                        width: this.strokeWidth
                    };
                    this.redraw();
                }
                return;
            }

            const t0 = performance.now();
            this.currentStroke.push(pt);

            if (this.currentStroke.length >= 2) {
                const len = this.currentStroke.length;
                const p1 = this.currentStroke[len - 2];
                const p2 = this.currentStroke[len - 1];
                const dynamicWidth = e.pointerType === 'pen' && p2.pressure !== undefined
                    ? Math.max(1.2, this.strokeWidth * p2.pressure * 2.0)
                    : this.strokeWidth;

                const { scale, offsetX, offsetY } = this.getProjectionTransform();
                this.ctx.save();
                this.ctx.translate(offsetX, offsetY);
                this.ctx.scale(scale, scale);

                this.ctx.strokeStyle = this.activeColor;
                this.ctx.lineWidth = dynamicWidth;
                this.ctx.lineCap = 'round';
                this.ctx.lineJoin = 'round';

                this.ctx.beginPath();
                if (len === 2) {
                    this.ctx.moveTo(p1.x, p1.y);
                    this.ctx.lineTo(p2.x, p2.y);
                } else {
                    const p0 = this.currentStroke[len - 3];
                    const mid1X = (p0.x + p1.x) / 2;
                    const mid1Y = (p0.y + p1.y) / 2;
                    const mid2X = (p1.x + p2.x) / 2;
                    const mid2Y = (p1.y + p2.y) / 2;
                    this.ctx.moveTo(mid1X, mid1Y);
                    this.ctx.quadraticCurveTo(p1.x, p1.y, mid2X, mid2Y);
                }
                this.ctx.stroke();
                this.ctx.restore();
            }
            const dt = performance.now() - t0;
            if (dt > 4) {
                console.warn(`[Markup] Slow stroke segment render: ${dt.toFixed(2)}ms`);
            }
        };

        const stopDrawing = (e: PointerEvent) => {
            if (!this.isDrawing) return;
            this.isDrawing = false;
            try {
                if (this.canvas.hasPointerCapture(e.pointerId)) {
                    this.canvas.releasePointerCapture(e.pointerId);
                }
            } catch (_) {}

            if ((this.mode === 'arrow' || this.mode === 'rect') && this.currentPreviewShape) {
                const dx = Math.abs(this.currentPreviewShape.endX - this.currentPreviewShape.startX);
                const dy = Math.abs(this.currentPreviewShape.endY - this.currentPreviewShape.startY);
                if (dx > 4 || dy > 4) {
                    this.shapes.push({ ...this.currentPreviewShape });
                }
                this.dragStartPoint = null;
                this.currentPreviewShape = null;
                this.redraw();
            } else if (this.mode === 'pen' && this.currentStroke.length > 0) {
                this.strokes.push({
                    points: [...this.currentStroke],
                    color: this.activeColor,
                    width: this.strokeWidth
                });
                this.currentStroke = [];
                this.redraw();
            }
        };

        this.canvas.addEventListener('pointerdown', startDrawing);
        this.canvas.addEventListener('pointermove', draw);
        this.canvas.addEventListener('pointerup', stopDrawing);
        this.canvas.addEventListener('pointercancel', stopDrawing);
    }


    private addTextInput(x: number, y: number) {
        const { scale, offsetX, offsetY } = this.getProjectionTransform();
        const screenX = x * scale + offsetX;
        const screenY = y * scale + offsetY;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'markup-text-input';
        input.style.left = `${screenX}px`;
        input.style.top = `${screenY}px`;
        input.style.color = this.activeColor;
        input.style.borderColor = this.activeColor;

        this.container.appendChild(input);
        setTimeout(() => input.focus(), 10);

        let finished = false;
        const finish = (commit: boolean) => {
            if (finished) return;
            finished = true;
            input.onblur = null;
            input.onkeydown = null;

            const val = input.value.trim();
            if (commit && val) {
                this.pushSnapshot();
                this.texts.push({
                    x,
                    y: y + 14,
                    text: val,
                    color: this.activeColor,
                    fontSize: Math.max(14, this.strokeWidth * 4)
                });
                this.redraw();
            }
            if (input.parentNode) {
                input.parentNode.removeChild(input);
            }
        };

        input.onkeydown = (e) => {
            if (e.key === 'Enter') finish(true);
            if (e.key === 'Escape') finish(false);
        };
        input.onblur = () => finish(true);
    }

    private eraseAtPoint(x: number, y: number) {
        const threshold = 18;
        const initialCount = this.strokes.length + this.shapes.length + this.texts.length;

        this.strokes = this.strokes.filter(stroke => !stroke.points.some(p => Math.hypot(p.x - x, p.y - y) < threshold));
        this.shapes = this.shapes.filter(s => {
            const midX = (s.startX + s.endX) / 2;
            const midY = (s.startY + s.endY) / 2;
            return Math.hypot(midX - x, midY - y) > threshold + 10 &&
                   Math.hypot(s.startX - x, s.startY - y) > threshold &&
                   Math.hypot(s.endX - x, s.endY - y) > threshold;
        });
        this.texts = this.texts.filter(t => Math.hypot(t.x - x, t.y - y) > threshold + 20);

        if (this.strokes.length + this.shapes.length + this.texts.length !== initialCount) {
            this.redraw();
        }
    }

    public redraw() {
        const rect = this.canvas.getBoundingClientRect();
        this.ctx.clearRect(0, 0, rect.width, rect.height);

        const { scale, offsetX, offsetY } = this.getProjectionTransform();
        this.ctx.save();
        this.ctx.translate(offsetX, offsetY);
        this.ctx.scale(scale, scale);

        if (this.isEnabled) {
            this.drawSafeZone(this.ctx);
        }

        this.strokes.forEach(stroke => {
            if (stroke.points.length === 0) return;
            renderStroke(this.ctx, stroke);
        });

        this.shapes.forEach(s => renderShape(this.ctx, s));

        if (this.currentPreviewShape) {
            renderShape(this.ctx, this.currentPreviewShape);
        }

        this.texts.forEach(item => renderText(this.ctx, item));

        this.ctx.restore();
    }

    public addAnnotation(annotation: {
        type: 'arrow' | 'rect' | 'text';
        startX?: number;
        startY?: number;
        endX?: number;
        endY?: number;
        text?: string;
        color?: string;
        fontSize?: number;
        width?: number;
    }) {
        if (annotation.type === 'arrow' || annotation.type === 'rect') {
            this.shapes.push({
                type: annotation.type,
                startX: annotation.startX ?? 100,
                startY: annotation.startY ?? 100,
                endX: annotation.endX ?? 300,
                endY: annotation.endY ?? 300,
                color: annotation.color || '#ef4444',
                width: annotation.width || 3,
            });
        } else if (annotation.type === 'text') {
            this.texts.push({
                x: annotation.startX ?? 100,
                y: annotation.startY ?? 100,
                text: annotation.text || '',
                color: annotation.color || '#ef4444',
                fontSize: annotation.fontSize || 16,
            });
        }
        this.redraw();
    }

    public clear() {
        this.strokes = [];
        this.shapes = [];
        this.texts = [];
        this.currentStroke = [];
        this.undoStack = [];
        this.redoStack = [];
        this.capturedSectionBox = null;
        const rect = this.canvas.getBoundingClientRect();
        this.recordedWidth = Math.round(rect.width);
        this.recordedHeight = Math.round(rect.height);
        if (this.ctx) {
            this.ctx.save();
            this.ctx.setTransform(1, 0, 0, 1, 0, 0);
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.restore();
        }
        this.activeCommentCam = null;
        this.activeCommentTarget = null;
        this.activeCommentId = null;
        this.editingCommentId = null;
        this.activeCommentZoom = null;
        this.activeSheetContext = null;
    }

    public startEditingSavedMarkup(comment: {
        id: string;
        markup_data?: string;
        title?: string;
        description?: string;
        priority?: string;
    }) {
        this.isEnabled = true;
        this.clear();
        this.resize();
        this.editingCommentId = comment.id;
        this.activeCommentId = comment.id;
        this.markupTitle = comment.title || 'Markup';
        this.markupDescription = comment.description || this.markupTitle;
        this.markupPriority = comment.priority || 'medium';
        this._pinPlaced = true;
        this._pendingPinResult = null;
        this._hideMarkupPopup();
        this._removeTempPin();
        this._hidePinBanner();

        if (comment.markup_data) {
            try {
                const parsed = JSON.parse(comment.markup_data);
                if (Array.isArray(parsed)) {
                    this.strokes = parsed;
                } else {
                    this.strokes = parsed.strokes || [];
                    this.shapes = parsed.shapes || [];
                    this.texts = parsed.texts || [];
                    this.recordedWidth = parsed.viewportWidth || 0;
                    this.recordedHeight = parsed.viewportHeight || 0;
                    this.capturedSectionBox = parsed.sectionBox || null;
                    this.activeSheetContext = parsed.sheetContext || null;
                }
            } catch (e) {
                console.warn('[MarkupCanvasManager] Failed to parse markup for editing:', e);
            }
        }

        this.canvas.style.display = 'block';
        this.canvas.style.opacity = '1';
        this.canvas.style.pointerEvents = 'auto';
        if (this.floatingToolbar) {
            this.floatingToolbar.style.display = 'flex';
        }
        this._enterDrawPhaseUI();
        this._applyDrawCursor();
        this.onPinPlacedStateChange?.(true);
        this.redraw();
        showToast('Editing saved markup. Click Save when done.', 'info');
    }

    public getActiveCommentId(): string | null {
        return this.activeCommentId;
    }

    public serializeStrokes(): string {
        let activeSheetContext: SheetMarkupContext | null = null;
        eventBus.emit('GET_ACTIVE_SHEET_CONTEXT', (ctx: SheetMarkupContext | null) => {
            activeSheetContext = ctx || null;
        });

        let activeSectionBox: any = activeSheetContext ? null : this.capturedSectionBox;
        if (!activeSheetContext && !activeSectionBox) {
            eventBus.emit('GET_SECTION_BOX_STATE', (state: any) => {
                activeSectionBox = state;
            });
        }

        if (this.strokes.length === 0 && this.shapes.length === 0 && this.texts.length === 0 && !activeSectionBox) return '';
        const rect = this.canvas.getBoundingClientRect();
        const payload: SerializedMarkup = {
            strokes: this.strokes,
            shapes: this.shapes,
            texts: this.texts,
            viewportWidth: this.recordedWidth > 0 ? this.recordedWidth : Math.round(rect.width),
            viewportHeight: this.recordedHeight > 0 ? this.recordedHeight : Math.round(rect.height),
            sectionBox: activeSectionBox || null,
            sheetContext: activeSheetContext
        };
        return JSON.stringify(payload);
    }

    public loadStrokes(
        data: string,
        camPos?: { x: number; y: number; z: number },
        camTargetOrCommentId?: { x: number; y: number; z: number } | string,
        commentId?: string
    ) {
        this.clear();
        this.undoStack = [];
        this.redoStack = [];

        let camTarget: { x: number; y: number; z: number } | undefined;
        let actualCommentId: string | undefined;

        if (typeof camTargetOrCommentId === 'string') {
            actualCommentId = camTargetOrCommentId;
        } else if (camTargetOrCommentId) {
            camTarget = camTargetOrCommentId;
            actualCommentId = commentId;
        } else {
            actualCommentId = commentId;
        }

        this.activeCommentId = actualCommentId || null;
        this.activeCommentCam = camPos ? { ...camPos } : null;
        this.activeCommentTarget = camTarget ? { ...camTarget } : null;
        this._isFlyingToComment = false;
        this.canvas.style.pointerEvents = 'none';

        if (!data) return;
        try {
            const parsed = JSON.parse(data);
            if (Array.isArray(parsed)) {
                this.strokes = parsed;
                this.recordedWidth = 0;
                this.recordedHeight = 0;
            } else {
                this.strokes = parsed.strokes || [];
                this.shapes = parsed.shapes || [];
                this.texts = parsed.texts || [];
                this.recordedWidth = parsed.viewportWidth || 0;
                this.recordedHeight = parsed.viewportHeight || 0;
                this.activeSheetContext = parsed.sheetContext || null;
            }
            this.canvas.style.display = 'block';
            this.canvas.style.opacity = '1';
            this.canvas.style.pointerEvents = 'none';
            this.redraw();
        } catch (e) {
            console.warn('[MarkupCanvasManager] Failed to parse markup data:', e);
        }
    }

    public setActiveCommentZoom(zoom: number | null) {
        this.activeCommentZoom = zoom;
    }

    public onCameraMove(
        currentCamPos: { x: number; y: number; z: number },
        currentCamTarget?: { x: number; y: number; z: number },
        currentZoom?: number
    ) {
        if (this.isEnabled) return;
        if (this.activeSheetContext) return;
        if (this._isFlyingToComment || Date.now() < this._arrivalGraceUntil) return;
        if (!this.activeCommentCam || (this.strokes.length === 0 && this.shapes.length === 0 && this.texts.length === 0)) return;

        const posDist = Math.hypot(
            currentCamPos.x - this.activeCommentCam.x,
            currentCamPos.y - this.activeCommentCam.y,
            currentCamPos.z - this.activeCommentCam.z
        );

        let targetDist = 0;
        if (this.activeCommentTarget && currentCamTarget) {
            targetDist = Math.hypot(
                currentCamTarget.x - this.activeCommentTarget.x,
                currentCamTarget.y - this.activeCommentTarget.y,
                currentCamTarget.z - this.activeCommentTarget.z
            );
        }

        const isZoomMatch =
            this.activeCommentZoom === null ||
            typeof currentZoom !== 'number' ||
            Math.abs(currentZoom - this.activeCommentZoom) <= 0.02;

        // Viewpoint match: check if camera is at the stored viewpoint coordinates
        const isPosMatch = posDist <= 0.35;
        const isTargetMatch = !this.activeCommentTarget || !currentCamTarget || targetDist <= 0.35;
        const isAtViewpoint = isPosMatch && isTargetMatch && isZoomMatch;

        if (!isAtViewpoint && this.canvas.style.opacity !== '0') {
            this.canvas.style.transition = 'opacity 0.2s ease';
            this.canvas.style.opacity = '0';
            this.canvas.style.display = 'none';
            this.canvas.style.pointerEvents = 'none';
            eventBus.emit('MARKUP_CLEARED_ON_CAMERA_MOVE');
        } else if (isAtViewpoint && this.canvas.style.opacity !== '1') {
            this.canvas.style.display = 'block';
            this.canvas.style.transition = 'opacity 0.2s ease';
            this.canvas.style.opacity = '1';
            this.canvas.style.pointerEvents = 'none';
            this.redraw();
        }
    }

    public getCanvasElement(): HTMLCanvasElement {
        return this.canvas;
    }

    public static drawMarkupToContext(
        ctx: CanvasRenderingContext2D,
        markupData: string,
        destWidth: number,
        destHeight: number
    ): boolean {
        if (!markupData || !markupData.trim()) return false;
        try {
            const parsed = JSON.parse(markupData);
            const strokes: MarkupStroke[] = Array.isArray(parsed) ? parsed : (parsed.strokes || []);
            const shapes: MarkupShape[] = parsed.shapes || [];
            const texts: MarkupText[] = parsed.texts || [];

            if (strokes.length === 0 && shapes.length === 0 && texts.length === 0) return false;

            const origW = parsed.viewportWidth || destWidth;
            const origH = parsed.viewportHeight || destHeight;
            const scale = destHeight / origH;
            const offsetX = (destWidth - (origW * scale)) / 2;

            ctx.save();
            ctx.translate(offsetX, 0);
            ctx.scale(scale, scale);

            renderMarkupElements(ctx, strokes, shapes, texts);

            ctx.restore();
            return true;
        } catch (e) {
            console.warn('[MarkupCanvasManager] drawMarkupToContext error:', e);
            return false;
        }
    }

    public static generateThumbnail(markupData: string, width = 360, height = 180): string | null {
        if (!markupData || !markupData.trim()) return null;
        try {
            const parsed = JSON.parse(markupData);
            const strokes: MarkupStroke[] = Array.isArray(parsed) ? parsed : (parsed.strokes || []);
            const shapes: MarkupShape[] = parsed.shapes || [];
            const texts: MarkupText[] = parsed.texts || [];

            if (strokes.length === 0 && shapes.length === 0 && texts.length === 0) return null;

            const offCanvas = document.createElement('canvas');
            offCanvas.width = width;
            offCanvas.height = height;
            const offCtx = offCanvas.getContext('2d');
            if (!offCtx) return null;

            offCtx.fillStyle = '#1e1e24';
            offCtx.fillRect(0, 0, width, height);

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            strokes.forEach(s => s.points.forEach(p => {
                minX = Math.min(minX, p.x);
                minY = Math.min(minY, p.y);
                maxX = Math.max(maxX, p.x);
                maxY = Math.max(maxY, p.y);
            }));
            shapes.forEach(s => {
                minX = Math.min(minX, s.startX, s.endX);
                minY = Math.min(minY, s.startY, s.endY);
                maxX = Math.max(maxX, s.startX, s.endX);
                maxY = Math.max(maxY, s.startY, s.endY);
            });
            texts.forEach(t => {
                minX = Math.min(minX, t.x);
                minY = Math.min(minY, t.y - 14);
                maxX = Math.max(maxX, t.x + 80);
                maxY = Math.max(maxY, t.y);
            });

            if (!isFinite(minX) || !isFinite(maxX)) {
                minX = 0; minY = 0; maxX = width; maxY = height;
            }

            const bbW = Math.max(10, maxX - minX);
            const bbH = Math.max(10, maxY - minY);
            const scale = Math.min((width - 40) / bbW, (height - 40) / bbH, 1.0);
            const offsetX = (width - bbW * scale) / 2 - minX * scale;
            const offsetY = (height - bbH * scale) / 2 - minY * scale;

            offCtx.save();
            offCtx.translate(offsetX, offsetY);
            offCtx.scale(scale, scale);

            renderMarkupElements(offCtx, strokes, shapes, texts);

            offCtx.restore();
            return offCanvas.toDataURL('image/png');
        } catch (e) {
            console.warn('[MarkupCanvasManager] generateThumbnail error:', e);
            return null;
        }
    }

    private async renderCompositeCanvas(destW: number, destH: number, useRawCanvasOverlay: boolean): Promise<HTMLCanvasElement | null> {
        if (destW <= 0 || destH <= 0) return null;

        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = destW;
        exportCanvas.height = destH;
        const ctx = exportCanvas.getContext('2d');
        if (!ctx) return null;

        const isSheetsMode = document.body.classList.contains('is-sheets-mode');
        const sheetsSvg = isSheetsMode ? (document.getElementById('sheets-svg-canvas') as SVGSVGElement | null) : null;

        const bgColor = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#ffffff';
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, destW, destH);

        if (isSheetsMode && sheetsSvg) {
            try {
                const cloned = sheetsSvg.cloneNode(true) as SVGSVGElement;
                const svgRect = sheetsSvg.getBoundingClientRect();
                const containerRect = this.container.getBoundingClientRect();
                if (!cloned.getAttribute('xmlns')) {
                    cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                }
                if (svgRect.width > 0 && svgRect.height > 0) {
                    cloned.setAttribute('width', String(svgRect.width));
                    cloned.setAttribute('height', String(svgRect.height));
                }
                const svgString = new XMLSerializer().serializeToString(cloned);
                const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
                const svgUrl = URL.createObjectURL(svgBlob);

                await new Promise<void>((resolve) => {
                    const img = new Image();
                    img.onload = () => {
                        const scaleX = containerRect.width > 0 ? destW / containerRect.width : 1;
                        const scaleY = containerRect.height > 0 ? destH / containerRect.height : 1;
                        const drawX = (svgRect.left - containerRect.left) * scaleX;
                        const drawY = (svgRect.top - containerRect.top) * scaleY;
                        const drawW = (svgRect.width || containerRect.width || destW) * scaleX;
                        const drawH = (svgRect.height || containerRect.height || destH) * scaleY;
                        ctx.drawImage(img, drawX, drawY, drawW, drawH);
                        URL.revokeObjectURL(svgUrl);
                        resolve();
                    };
                    img.onerror = () => {
                        URL.revokeObjectURL(svgUrl);
                        resolve();
                    };
                    img.src = svgUrl;
                });
            } catch (err) {
                console.warn('[MarkupCanvasManager] Sheet SVG composite warning:', err);
            }
        } else {
            const threeCanvas = this.container.querySelector('canvas:not(#freeform-markup-canvas)') as HTMLCanvasElement | null;
            if (threeCanvas && threeCanvas.width > 0 && threeCanvas.height > 0) {
                const scale = Math.max(destW / threeCanvas.width, destH / threeCanvas.height);
                const drawW = threeCanvas.width * scale;
                const drawH = threeCanvas.height * scale;
                const drawX = (destW - drawW) / 2;
                const drawY = (destH - drawH) / 2;
                ctx.drawImage(threeCanvas, drawX, drawY, drawW, drawH);
            }
        }

        if (useRawCanvasOverlay) {
            ctx.drawImage(this.canvas, 0, 0, destW, destH);
        } else {
            const serialized = this.serializeStrokes();
            if (serialized) {
                MarkupCanvasManager.drawMarkupToContext(ctx, serialized, destW, destH);
            }
        }

        return exportCanvas;
    }

    /**
     * Captures a compact composite JPEG thumbnail (3D/2D view + markup strokes) for the comments list.
     */
    public async captureCompositeThumbnail(width = 480, height = 270): Promise<string | undefined> {
        const canvas = await this.renderCompositeCanvas(width, height, false);
        return canvas ? canvas.toDataURL('image/jpeg', 0.82) : undefined;
    }

    /**
     * Exports a composite PNG image containing the 3D viewport canvas (or active 2D Revit Sheet SVG) and 2D markup annotations.
     */
    public async downloadSnapshot(filename: string = `prevue-markup-${Date.now()}.png`): Promise<void> {
        const w = this.canvas.width;
        const h = this.canvas.height;
        if (w === 0 || h === 0) {
            showToast('No active canvas to export.', 'error');
            return;
        }

        const exportCanvas = await this.renderCompositeCanvas(w, h, true);
        if (!exportCanvas) {
            showToast('Could not initialize export context.', 'error');
            return;
        }

        const dataUrl = exportCanvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        showToast('Markup snapshot downloaded.', 'info');
    }
}


