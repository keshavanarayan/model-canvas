import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import type { AssetManager } from '../../core/AssetManager';
import type { RvtSheet, RvtSheetLinework, RvtSheetViewport, RvtView } from '../../shared/Types';
import { applyRvtViewToCamera } from '../../shared/RvtViewNavigation';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { FT_TO_MM, computeProjectPaperBoxMm, formatSheetScaleLabel, getSheetPaperBounds, renderSheetIntoLayer, type PaperBoxMm } from './SheetSvgRenderer';
import { buildSheetDxfContent, openPrintableSheetsPdf, type DxfExportUnit, type PrintableSheetPage } from './SheetExportUtils';
import { SheetsMeasurementController } from './SheetsMeasurementController';
import sheetsWorkspaceHtml from './sheets-workspace.html?raw';

const FT_TO_M = 0.3048;

/**
 * SheetsPanel
 * Manages the interactive 2D Revit Sheets viewer inside #viewer-container (`is-sheets-mode`).
 */
export class SheetsPanel {
    private world: OBC.World;
    private container: HTMLElement;
    private assetManager?: AssetManager;
    private measurement: SheetsMeasurementController;

    private workspaceEl: HTMLElement | null = null;
    private listPaneEl: HTMLElement | null = null;
    private listItemsEl: HTMLElement | null = null;
    private searchInputEl: HTMLInputElement | null = null;
    private countBadgeEl: HTMLElement | null = null;
    private activeTitleEl: HTMLElement | null = null;
    private vpControlsEl: HTMLElement | null = null;
    private vpLabelEl: HTMLElement | null = null;
    private vpScaleBadgeEl: HTMLElement | null = null;
    private btnOpen3dEl: HTMLButtonElement | null = null;
    private btnFitEl: HTMLButtonElement | null = null;
    private btnDownloadPdfEl: HTMLButtonElement | null = null;
    private btnExportAllPdfEl: HTMLButtonElement | null = null;
    private btnDownloadDxfEl: HTMLButtonElement | null = null;
    private dxfUnitSelectEl: HTMLSelectElement | null = null;
    private btnCloseEl: HTMLButtonElement | null = null;
    private btnRailToggleEl: HTMLButtonElement | null = null;

    private stageEl: HTMLElement | null = null;
    private svgEl: SVGSVGElement | null = null;
    private stageRootEl: SVGGElement | null = null;
    private drawingLayerEl: SVGGElement | null = null;
    private measureLayerEl: SVGGElement | null = null;
    private scalePillEl: HTMLElement | null = null;
    private loadingPillEl: HTMLElement | null = null;

    private sheets: RvtSheet[] = [];
    private projectPaperBox: PaperBoxMm | null = null;
    private activeSheetId: number | null = null;
    private activeLinework: RvtSheetLinework | null = null;
    private lineworkCache = new Map<number, RvtSheetLinework>();
    private filterQuery = '';
    private selectedViewportId: number | null = null;
    private isOpen = false;
    private activeModel: THREE.Object3D | null = null;

    // SVG Pan/Zoom state in SVG user units
    private viewBox = { x: -20, y: -620, w: 900, h: 640 };
    private isPanning = false;
    private panStartClientX = 0;
    private panStartClientY = 0;
    private panStartVbX = 0;
    private panStartVbY = 0;

    constructor(world: OBC.World, container: HTMLElement, assetManager?: AssetManager) {
        this.world = world;
        this.container = container;
        this.assetManager = assetManager;
        this.measurement = new SheetsMeasurementController();
        this.mountDOM();
    }

    private mountDOM(): void {
        if (!document.getElementById('sheets-workspace')) {
            const temp = document.createElement('div');
            temp.innerHTML = sheetsWorkspaceHtml;
            const el = temp.firstElementChild as HTMLElement | null;
            if (el) {
                this.container.appendChild(el);
            }
        }

        this.workspaceEl = document.getElementById('sheets-workspace');
        this.listPaneEl = document.getElementById('sheets-list-pane');
        this.listItemsEl = document.getElementById('sheets-list-items');
        this.searchInputEl = document.getElementById('sheets-search-input') as HTMLInputElement | null;
        this.countBadgeEl = document.getElementById('sheets-count-label');
        this.activeTitleEl = document.getElementById('sheets-active-title');
        this.vpControlsEl = document.getElementById('sheets-vp-controls');
        this.vpLabelEl = document.getElementById('sheets-vp-label');
        this.vpScaleBadgeEl = document.getElementById('sheets-vp-scale-badge');
        this.btnOpen3dEl = document.getElementById('btn-sheet-open-3d') as HTMLButtonElement | null;
        this.btnFitEl = document.getElementById('btn-sheet-fit') as HTMLButtonElement | null;
        this.btnDownloadPdfEl = document.getElementById('btn-sheet-download-pdf') as HTMLButtonElement | null;
        this.btnExportAllPdfEl = document.getElementById('btn-sheet-export-all-pdf') as HTMLButtonElement | null;
        this.btnDownloadDxfEl = document.getElementById('btn-sheet-download-dxf') as HTMLButtonElement | null;
        this.dxfUnitSelectEl = document.getElementById('sheets-dxf-units') as HTMLSelectElement | null;
        this.btnCloseEl = document.getElementById('btn-sheet-close') as HTMLButtonElement | null;
        this.btnRailToggleEl = document.getElementById('btn-sheets-rail-toggle') as HTMLButtonElement | null;

        this.stageEl = document.getElementById('sheets-stage');
        this.svgEl = document.getElementById('sheets-svg-canvas') as SVGSVGElement | null;
        this.stageRootEl = document.getElementById('sheets-stage-root') as SVGGElement | null;
        this.drawingLayerEl = document.getElementById('sheets-drawing-layer') as SVGGElement | null;
        this.measureLayerEl = document.getElementById('sheets-measure-layer') as SVGGElement | null;
        this.scalePillEl = document.getElementById('sheets-scale-pill');
        this.loadingPillEl = document.getElementById('sheets-loading-pill');

        if (this.svgEl && this.stageRootEl && this.measureLayerEl) {
            this.measurement.attachElements(this.svgEl, this.stageRootEl, this.measureLayerEl);
        }

        this.bindUI();
    }

    private bindUI(): void {
        this.btnCloseEl?.addEventListener('click', () => this.close());
        this.btnFitEl?.addEventListener('click', () => this.fitToActiveSheet());
        this.btnDownloadPdfEl?.addEventListener('click', () => this.downloadActivePdf());
        this.btnExportAllPdfEl?.addEventListener('click', () => { void this.exportAllSheetsPdf(); });
        this.btnDownloadDxfEl?.addEventListener('click', () => this.downloadActiveDxf());
        this.btnOpen3dEl?.addEventListener('click', () => this.openSelectedViewportIn3D());
        this.btnRailToggleEl?.addEventListener('click', () => {
            this.listPaneEl?.classList.toggle('is-collapsed');
        });
        this.searchInputEl?.addEventListener('input', () => {
            this.filterQuery = (this.searchInputEl?.value || '').trim().toLowerCase();
            this.renderSheetList();
        });

        this.svgEl?.addEventListener('wheel', this.onWheel, { passive: false });
        this.svgEl?.addEventListener('pointerdown', this.onSvgPointerDown);
        window.addEventListener('pointermove', this.onWindowPointerMove);
        window.addEventListener('pointerup', this.onWindowPointerUp);
        this.svgEl?.addEventListener('click', this.onSvgClick);
    }

    private isRevitModel = false;

    public setModelAndSheets(model: THREE.Object3D | null, sheets: RvtSheet[] | undefined, isRevit = false): void {
        this.activeModel = model;
        this.isRevitModel = isRevit;
        this.sheets = isRevit && Array.isArray(sheets) ? sheets : [];
        this.projectPaperBox = computeProjectPaperBoxMm(this.sheets);
        this.activeSheetId = null;
        this.activeLinework = null;
        this.lineworkCache.clear();
        this.filterQuery = '';
        if (this.searchInputEl) {
            this.searchInputEl.value = '';
        }
        if (this.dxfUnitSelectEl) {
            this.dxfUnitSelectEl.value = this.detectDefaultDxfUnit(model);
        }
        this.selectedViewportId = null;

        if (this.countBadgeEl) {
            this.countBadgeEl.textContent = String(this.sheets.length);
        }

        const btn = document.getElementById('btn-rvt-sheets') as HTMLButtonElement | null;
        const badge = document.getElementById('rvt-sheets-count');
        const enabled = this.isRevitModel && this.sheets.length > 0;
        if (btn) {
            btn.classList.remove('hidden');
            btn.classList.toggle('disabled', !enabled);
            btn.disabled = !enabled;
            if (enabled) {
                btn.removeAttribute('aria-disabled');
                btn.title = 'Revit 2D Sheets (Work in Progress)';
            } else {
                btn.setAttribute('aria-disabled', 'true');
                btn.title = this.isRevitModel
                    ? 'No Revit 2D sheets found in this file'
                    : 'Revit 2D Sheets (Available for Revit .rvt files only)';
            }
        }
        if (badge) {
            badge.textContent = String(this.sheets.length);
            badge.classList.toggle('hidden', !enabled);
        }

        this.renderSheetList();
    }

    public hasSheets(): boolean {
        return this.sheets.length > 0;
    }

    public isSheetsOpen(): boolean {
        return this.isOpen;
    }

    public toggle(): void {
        if (this.isOpen) {
            this.close();
        } else {
            this.open();
        }
    }

    public open(): void {
        if (!this.isRevitModel || this.sheets.length === 0) {
            showToast(
                this.isRevitModel
                    ? 'No Revit sheets available in this file.'
                    : 'Sheets are available for Revit (.rvt) files only.',
                'info'
            );
            return;
        }
        this.isOpen = true;
        this.workspaceEl?.classList.remove('hidden');
        document.body.classList.add('is-sheets-mode');
        document.getElementById('btn-rvt-sheets')?.classList.add('active');

        if (this.activeSheetId === null && this.sheets.length > 0) {
            void this.selectSheet(this.sheets[0].id);
        } else {
            this.fitToActiveSheet();
        }

        eventBus.emit('SHEETS_MODE_CHANGED', { open: true });
    }

    public close(): void {
        if (!this.isOpen) return;
        this.isOpen = false;
        this.workspaceEl?.classList.add('hidden');
        document.body.classList.remove('is-sheets-mode');
        document.getElementById('btn-rvt-sheets')?.classList.remove('active');
        this.measurement.setEnabled(false);
        this.svgEl?.classList.remove('is-measuring');
        eventBus.emit('SHEETS_MODE_CHANGED', { open: false });
    }

    public getActiveSheetContext(): {
        sheetId: number;
        sheetNumber?: string;
        sheetName?: string;
        viewBox: { x: number; y: number; w: number; h: number };
    } | null {
        if (!this.isOpen || this.activeSheetId === null) return null;
        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        return {
            sheetId: this.activeSheetId,
            sheetNumber: sheet?.number,
            sheetName: sheet?.name,
            viewBox: { ...this.viewBox }
        };
    }

    public async navigateToSheetView(
        sheetId: number,
        viewBox?: { x: number; y: number; w: number; h: number } | null
    ): Promise<void> {
        if (!this.isRevitModel || this.sheets.length === 0) return;
        const targetSheet = this.sheets.find((s) => s.id === sheetId);
        if (!targetSheet) {
            showToast('Referenced Revit sheet not found.', 'warning');
            return;
        }
        if (!this.isOpen) {
            this.isOpen = true;
            this.workspaceEl?.classList.remove('hidden');
            document.body.classList.add('is-sheets-mode');
            document.getElementById('btn-rvt-sheets')?.classList.add('active');
            eventBus.emit('SHEETS_MODE_CHANGED', { open: true });
        }
        await this.selectSheet(sheetId);
        if (viewBox && typeof viewBox.x === 'number' && typeof viewBox.y === 'number' && viewBox.w > 0 && viewBox.h > 0) {
            this.viewBox = { ...viewBox };
            this.applyViewBox();
        }
    }

    public clear(): void {
        this.close();
        this.isRevitModel = false;
        this.sheets = [];
        this.projectPaperBox = null;
        this.activeSheetId = null;
        this.activeLinework = null;
        this.lineworkCache.clear();
        this.filterQuery = '';
        if (this.searchInputEl) {
            this.searchInputEl.value = '';
        }
        if (this.dxfUnitSelectEl) {
            this.dxfUnitSelectEl.value = 'mm';
        }
        this.selectedViewportId = null;
        this.activeModel = null;
        this.measurement.setSheetContext(null, null);
        if (this.drawingLayerEl) {
            while (this.drawingLayerEl.firstChild) {
                this.drawingLayerEl.removeChild(this.drawingLayerEl.firstChild);
            }
        }
        if (this.listItemsEl) {
            this.listItemsEl.innerHTML = '';
        }
        const btn = document.getElementById('btn-rvt-sheets') as HTMLButtonElement | null;
        if (btn) {
            btn.classList.add('hidden', 'disabled');
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
        }
        document.getElementById('rvt-sheets-count')?.classList.add('hidden');
    }

    public setMeasurementEnabled(active: boolean): void {
        if (!this.isOpen) {
            this.measurement.setEnabled(false);
            this.svgEl?.classList.remove('is-measuring');
            return;
        }
        this.measurement.setEnabled(active);
        this.svgEl?.classList.toggle('is-measuring', active);
        if (active) {
            showToast('Sheet Dimension Tool: Snap & measure scaled distances.', 'info');
        }
    }

    private renderSheetList(): void {
        if (!this.listItemsEl) return;
        this.listItemsEl.innerHTML = '';

        const filtered = this.sheets.filter((sheet) => {
            if (!this.filterQuery) return true;
            const num = (sheet.number || '').toLowerCase();
            const name = (sheet.name || '').toLowerCase();
            return num.includes(this.filterQuery) || name.includes(this.filterQuery);
        });

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'sheets-empty-state';
            empty.textContent = this.sheets.length === 0 ? 'No sheets found in this .rvt file.' : 'No matching sheets.';
            this.listItemsEl.appendChild(empty);
            return;
        }

        for (const sheet of filtered) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = sheet.id === this.activeSheetId ? 'sheets-list-item is-active' : 'sheets-list-item';
            btn.dataset.sheetId = String(sheet.id);

            const num = document.createElement('span');
            num.className = 'sheets-item-num';
            num.textContent = sheet.number || `Sheet ${sheet.id}`;

            const name = document.createElement('span');
            name.className = 'sheets-item-name';
            name.textContent = sheet.name || 'Untitled Sheet';

            const meta = document.createElement('span');
            meta.className = 'sheets-item-meta';
            const vpCount = Array.isArray(sheet.viewports) ? sheet.viewports.length : 0;
            const sizeText = sheet.title_block?.size
                ? `${Math.round(sheet.title_block.size[0] * FT_TO_MM)} × ${Math.round(sheet.title_block.size[1] * FT_TO_MM)} mm`
                : (this.projectPaperBox ? `${Math.round(this.projectPaperBox.w)} × ${Math.round(this.projectPaperBox.h)} mm` : 'Auto bounds');
            meta.textContent = `${sizeText} · ${vpCount} view${vpCount === 1 ? '' : 's'}`;

            btn.appendChild(num);
            btn.appendChild(name);
            btn.appendChild(meta);
            btn.addEventListener('click', () => {
                void this.selectSheet(sheet.id);
            });
            this.listItemsEl.appendChild(btn);
        }
    }

    public async selectSheet(sheetId: number): Promise<void> {
        const sheet = this.sheets.find((s) => s.id === sheetId);
        if (!sheet) return;

        this.activeSheetId = sheetId;
        this.selectedViewportId = sheet.viewports?.[0]?.id ?? null;

        this.listItemsEl?.querySelectorAll('.sheets-list-item').forEach((el) => {
            el.classList.toggle('is-active', (el as HTMLElement).dataset.sheetId === String(sheetId));
        });

        if (this.activeTitleEl) {
            this.activeTitleEl.textContent = `${sheet.number || `Sheet ${sheet.id}`} — ${sheet.name || 'Unnamed Sheet'}`;
        }

        this.updateViewportControlsUI(sheet);

        const cachedLinework = this.lineworkCache.get(sheetId) || null;
        this.activeLinework = cachedLinework;
        this.renderActiveSheet(sheet, cachedLinework);
        this.fitToActiveSheet();
        if (cachedLinework) {
            this.measurement.setSheetContext(sheet, cachedLinework);
            return;
        }

        if (this.assetManager) {
            this.loadingPillEl?.classList.remove('hidden');
            try {
                const linework = await this.assetManager.getRvtSheetLinework(sheetId);
                if (linework) {
                    this.lineworkCache.set(sheetId, linework);
                }
                if (this.activeSheetId === sheetId) {
                    this.activeLinework = linework;
                    this.renderActiveSheet(sheet, linework);
                    this.fitToActiveSheet();
                    this.measurement.setSheetContext(sheet, linework);
                }
            } catch (err) {
                console.warn('[SheetsPanel] Linework fetch warning:', err);
            } finally {
                this.loadingPillEl?.classList.add('hidden');
            }
        }
    }

    private renderActiveSheet(sheet: RvtSheet, linework: RvtSheetLinework | null): void {
        if (!this.drawingLayerEl) return;
        renderSheetIntoLayer(this.drawingLayerEl, sheet, linework, this.selectedViewportId, this.projectPaperBox);
    }

    private updateViewportControlsUI(sheet: RvtSheet): void {
        const vp = sheet.viewports?.find((v) => v.id === this.selectedViewportId) || null;
        const paperBounds = getSheetPaperBounds(sheet, this.activeLinework, this.projectPaperBox);
        if (!vp) {
            this.vpControlsEl?.classList.add('hidden');
            if (this.scalePillEl) {
                this.scalePillEl.textContent = `${sheet.number || `Sheet ${sheet.id}`} · ${Math.round(paperBounds.width)} × ${Math.round(paperBounds.height)} mm`;
                this.scalePillEl.classList.remove('hidden');
            }
            return;
        }
        this.vpControlsEl?.classList.remove('hidden');
        if (this.vpLabelEl) {
            this.vpLabelEl.textContent = vp.view_name || vp.view_kind || 'Viewport';
        }
        const scaleStr = formatSheetScaleLabel(vp.scale);
        if (this.vpScaleBadgeEl) {
            this.vpScaleBadgeEl.textContent = scaleStr;
        }
        if (this.btnOpen3dEl) {
            const kind = (vp.view_kind || '').toLowerCase();
            const is2dOnly = kind === 'legend' || kind === 'drafting' || kind === 'schedule' || kind === 'sheet';
            this.btnOpen3dEl.disabled = is2dOnly;
            this.btnOpen3dEl.classList.toggle('hidden', is2dOnly);
        }
        if (this.scalePillEl) {
            this.scalePillEl.textContent = `Active View: ${vp.view_name || vp.view_kind || 'Viewport'} (${scaleStr})`;
            this.scalePillEl.classList.remove('hidden');
        }
    }

    public fitToActiveSheet(): void {
        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        if (!sheet) return;
        const b = getSheetPaperBounds(sheet, this.activeLinework, this.projectPaperBox);
        const pad = Math.max(b.width, b.height) * 0.08;
        this.viewBox = {
            x: b.minX - pad,
            y: b.minY - pad,
            w: b.width + pad * 2,
            h: b.height + pad * 2
        };
        this.applyViewBox();
    }

    private applyViewBox(): void {
        if (!this.svgEl) return;
        this.svgEl.setAttribute(
            'viewBox',
            `${this.viewBox.x.toFixed(2)} ${this.viewBox.y.toFixed(2)} ${this.viewBox.w.toFixed(2)} ${this.viewBox.h.toFixed(2)}`
        );
    }

    private onWheel = (e: WheelEvent): void => {
        if (!this.isOpen || !this.svgEl) return;
        e.preventDefault();

        const rect = this.svgEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const normX = (e.clientX - rect.left) / rect.width;
        const normY = (e.clientY - rect.top) / rect.height;
        const zoomFactor = e.deltaY > 0 ? 1.14 : 1 / 1.14;

        const nextW = Math.min(20000, Math.max(15, this.viewBox.w * zoomFactor));
        const nextH = Math.min(20000, Math.max(15, this.viewBox.h * zoomFactor));
        const cursorX = this.viewBox.x + normX * this.viewBox.w;
        const cursorY = this.viewBox.y + normY * this.viewBox.h;

        this.viewBox = {
            x: cursorX - normX * nextW,
            y: cursorY - normY * nextH,
            w: nextW,
            h: nextH
        };
        this.applyViewBox();
        eventBus.emit('SHEETS_VIEWBOX_CHANGED', { sheetId: this.activeSheetId, viewBox: { ...this.viewBox } });
    };

    private onSvgPointerDown = (e: PointerEvent): void => {
        if (!this.isOpen || !this.stageEl) return;
        const isMidOrRight = e.button === 1 || e.button === 2;
        const isLeftPan = e.button === 0 && !this.measurement.enabled;
        if (!isMidOrRight && !isLeftPan) return;

        this.isPanning = true;
        this.panStartClientX = e.clientX;
        this.panStartClientY = e.clientY;
        this.panStartVbX = this.viewBox.x;
        this.panStartVbY = this.viewBox.y;
        this.svgEl?.classList.add('is-panning');
    };

    private onWindowPointerMove = (e: PointerEvent): void => {
        if (!this.isPanning || !this.svgEl) return;
        const rect = this.svgEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const scalePerPxX = this.viewBox.w / rect.width;
        const scalePerPxY = this.viewBox.h / rect.height;
        const uniformScale = Math.max(scalePerPxX, scalePerPxY);

        this.viewBox.x = this.panStartVbX - (e.clientX - this.panStartClientX) * uniformScale;
        this.viewBox.y = this.panStartVbY - (e.clientY - this.panStartClientY) * uniformScale;
        this.applyViewBox();
        eventBus.emit('SHEETS_VIEWBOX_CHANGED', { sheetId: this.activeSheetId, viewBox: { ...this.viewBox } });
    };

    private onWindowPointerUp = (): void => {
        if (this.isPanning) {
            this.isPanning = false;
            this.svgEl?.classList.remove('is-panning');
        }
    };

    private onSvgClick = (e: MouseEvent): void => {
        if (!this.isOpen || this.measurement.enabled) return;
        const dx = Math.abs(e.clientX - this.panStartClientX);
        const dy = Math.abs(e.clientY - this.panStartClientY);
        if (dx > 5 || dy > 5) return;

        const target = e.target as Element | null;
        const vpEl = target?.closest('[data-viewport-id]') as Element | null;
        if (!vpEl) return;

        const vpId = Number(vpEl.getAttribute('data-viewport-id'));
        if (!Number.isFinite(vpId)) return;

        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        if (!sheet) return;
        this.selectedViewportId = vpId;
        this.updateViewportControlsUI(sheet);
        this.renderActiveSheet(sheet, this.activeLinework);
    };

    private buildPrintablePage(sheet: RvtSheet, linework: RvtSheetLinework | null, sourceSvg: SVGSVGElement): PrintableSheetPage {
        const bounds = getSheetPaperBounds(sheet, linework, this.projectPaperBox);
        const wMm = Math.max(50, bounds.width);
        const hMm = Math.max(50, bounds.height);

        const cloned = sourceSvg.cloneNode(true) as SVGSVGElement;
        cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        cloned.setAttribute('viewBox', `${bounds.minX.toFixed(2)} ${bounds.minY.toFixed(2)} ${wMm.toFixed(2)} ${hMm.toFixed(2)}`);
        cloned.setAttribute('width', `${wMm.toFixed(2)}mm`);
        cloned.setAttribute('height', `${hMm.toFixed(2)}mm`);
        return {
            title: `${sheet.number || 'Sheet'} - ${sheet.name || 'Unnamed Sheet'}`,
            wMm,
            hMm,
            svgStr: new XMLSerializer().serializeToString(cloned)
        };
    }

    private downloadActivePdf(): void {
        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        if (!sheet || !this.svgEl) return;
        const page = this.buildPrintablePage(sheet, this.activeLinework, this.svgEl);
        if (!openPrintableSheetsPdf([page], page.title)) {
            showToast('Please allow popups to export the sheet PDF.', 'error');
        }
    }

    private async exportAllSheetsPdf(): Promise<void> {
        if (this.sheets.length === 0) return;
        this.loadingPillEl?.classList.remove('hidden');
        try {
            const pages: PrintableSheetPage[] = [];
            const tempSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const tempLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
            tempSvg.appendChild(tempLayer);

            for (const sheet of this.sheets) {
                let lw = this.lineworkCache.get(sheet.id) || null;
                if (!lw && this.assetManager) {
                    try {
                        lw = await this.assetManager.getRvtSheetLinework(sheet.id);
                        if (lw) this.lineworkCache.set(sheet.id, lw);
                    } catch { }
                }
                renderSheetIntoLayer(tempLayer, sheet, lw, null, this.projectPaperBox);
                pages.push(this.buildPrintablePage(sheet, lw, tempSvg));
            }

            if (!openPrintableSheetsPdf(pages, `All Sheets (${pages.length})`)) {
                showToast('Please allow popups to export all sheets as PDF.', 'error');
            }
        } finally {
            this.loadingPillEl?.classList.add('hidden');
        }
    }

    private detectDefaultDxfUnit(model: THREE.Object3D | null): DxfExportUnit {
        const rawUnit = String(
            model?.userData?.rvtUnits ||
            model?.userData?.lengthUnit ||
            model?.userData?.metadata?.units ||
            ''
        ).trim().toLowerCase();
        if (rawUnit.includes('inch') || rawUnit === 'in') return 'in';
        if (rawUnit.includes('feet') || rawUnit.includes('foot') || rawUnit === 'ft') return 'ft';
        if (rawUnit.includes('centi') || rawUnit === 'cm') return 'cm';
        if (rawUnit === 'm' || rawUnit === 'meter' || rawUnit === 'meters') return 'm';
        return 'mm';
    }

    private downloadActiveDxf(): void {
        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        if (!sheet) return;
        const unit = (this.dxfUnitSelectEl?.value as DxfExportUnit) || 'mm';
        const dxf = buildSheetDxfContent(sheet, this.activeLinework, unit);
        const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${(sheet.number || 'sheet').replace(/[^a-zA-Z0-9_-]/g, '_')}_${unit}.dxf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showToast(`Sheet DXF (${unit}) downloaded.`, 'success');
    }

    private openSelectedViewportIn3D(): void {
        const sheet = this.sheets.find((s) => s.id === this.activeSheetId);
        const vp: RvtSheetViewport | undefined = sheet?.viewports?.find((v) => v.id === this.selectedViewportId);
        if (!vp) {
            showToast('Select a viewport on the sheet first.', 'info');
            return;
        }

        this.close();

        const views = this.activeModel?.userData?.views as RvtView[] | undefined;
        const matchedView = Array.isArray(views) ? views.find((v) => v.id === vp.view) : undefined;
        if (matchedView && applyRvtViewToCamera(matchedView, this.world, this.activeModel)) {
            showToast(`Opened "${vp.view_name || matchedView.name}" in 3D`, 'success');
            return;
        }

        const viewTypeLower = (vp.view_kind || '').toLowerCase();
        const viewNameLower = (vp.view_name || '').toLowerCase();
        const bounds = this.computeViewportWorldBounds(vp);
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 10);
        const controls = this.world.camera?.controls as any;

        const isPlan = viewTypeLower.includes('plan') || typeof vp.level_elevation_m === 'number';
        if (isPlan) {
            const elev = typeof vp.level_elevation_m === 'number' ? vp.level_elevation_m : bounds.min.z;
            eventBus.emit('SLICE_STOREY_ELEVATION', {
                name: vp.level_name || vp.view_name || 'Plan View',
                elevation: elev,
                offset: 1.4
            });
            if (controls?.setLookAt) {
                controls.setLookAt(center.x, center.y - 0.01, center.z + maxDim * 1.4, center.x, center.y, center.z, true);
            }
            showToast(`Opened 3D section at "${vp.level_name || vp.view_name}"`, 'success');
            return;
        }

        const dist = maxDim * 1.6;
        if (controls?.setLookAt) {
            if (viewNameLower.includes('east') || viewNameLower.includes('right')) {
                controls.setLookAt(center.x + dist, center.y, center.z, center.x, center.y, center.z, true);
            } else if (viewNameLower.includes('west') || viewNameLower.includes('left')) {
                controls.setLookAt(center.x - dist, center.y, center.z, center.x, center.y, center.z, true);
            } else if (viewNameLower.includes('north') || viewNameLower.includes('back')) {
                controls.setLookAt(center.x, center.y + dist, center.z, center.x, center.y, center.z, true);
            } else if (viewNameLower.includes('south') || viewNameLower.includes('front')) {
                controls.setLookAt(center.x, center.y - dist, center.z, center.x, center.y, center.z, true);
            } else {
                eventBus.emit('UI_ZOOM_EXTENTS');
            }
        } else {
            eventBus.emit('UI_ZOOM_EXTENTS');
        }
        showToast(`Opened "${vp.view_name}" in 3D`, 'info');
    }

    private computeViewportWorldBounds(vp: RvtSheetViewport): THREE.Box3 {
        if (Array.isArray(vp.model_min_ft) && Array.isArray(vp.model_max_ft)) {
            const min = new THREE.Vector3(
                vp.model_min_ft[0] * FT_TO_M,
                vp.model_min_ft[1] * FT_TO_M,
                vp.model_min_ft[2] * FT_TO_M
            );
            const max = new THREE.Vector3(
                vp.model_max_ft[0] * FT_TO_M,
                vp.model_max_ft[1] * FT_TO_M,
                vp.model_max_ft[2] * FT_TO_M
            );
            if (Number.isFinite(min.x) && Number.isFinite(max.x) && min.distanceToSquared(max) > 1e-4) {
                return new THREE.Box3(min, max);
            }
        }
        if (this.activeModel) {
            return new THREE.Box3().setFromObject(this.activeModel);
        }
        return new THREE.Box3(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 10));
    }

    public dispose(): void {
        this.svgEl?.removeEventListener('wheel', this.onWheel);
        this.svgEl?.removeEventListener('pointerdown', this.onSvgPointerDown);
        window.removeEventListener('pointermove', this.onWindowPointerMove);
        window.removeEventListener('pointerup', this.onWindowPointerUp);
        this.svgEl?.removeEventListener('click', this.onSvgClick);
        this.measurement.dispose();
        this.workspaceEl?.remove();
    }
}
