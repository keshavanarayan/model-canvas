import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { formatAreaAndVolume, formatMeasurement } from '../../shared/UnitUtils';
import type { RvtSheet, RvtSheetLinework, RvtSheetViewport, UnitMode } from '../../shared/Types';
import {
    extractSnapPointsFromLinework,
    findViewportAtPoint,
    formatSheetScaleLabel,
    resolveViewportScale,
    type SheetSnapPoint
} from './SheetSvgRenderer';

const SVG_NS = 'http://www.w3.org/2000/svg';

export type SheetMeasureMode = 'distance' | 'area' | 'angle';

interface SheetPointMm {
    xMm: number;
    yMm: number;
    snapped: boolean;
}

interface CompletedDistance {
    type: 'distance';
    p1: SheetPointMm;
    p2: SheetPointMm;
    viewport: RvtSheetViewport | null;
}

interface CompletedArea {
    type: 'area';
    points: SheetPointMm[];
    viewport: RvtSheetViewport | null;
}

interface CompletedAngle {
    type: 'angle';
    p1: SheetPointMm;
    vertex: SheetPointMm;
    p2: SheetPointMm;
}

type CompletedSheetMeasurement = CompletedDistance | CompletedArea | CompletedAngle;

export interface ScaledSheetDistanceResult {
    modelMeters: number;
    dxModelMeters: number;
    dyModelMeters: number;
    scale: number;
    scaleLabel: string;
    sheetMm: number;
}

/**
 * Pure scale conversion helper for 2D sheet measurements.
 * Converts measured sheet millimeters into real building meters using the containing viewport scale.
 */
export function computeScaledSheetDistance(
    p1: { xMm: number; yMm: number },
    p2: { xMm: number; yMm: number },
    sheet: RvtSheet | null
): ScaledSheetDistanceResult {
    const dxMm = p2.xMm - p1.xMm;
    const dyMm = p2.yMm - p1.yMm;
    const sheetMm = Math.hypot(dxMm, dyMm);
    const midX = (p1.xMm + p2.xMm) * 0.5;
    const midY = (p1.yMm + p2.yMm) * 0.5;
    const vp = findViewportAtPoint(sheet, midX, midY) || findViewportAtPoint(sheet, p1.xMm, p1.yMm);
    const scale = vp ? resolveViewportScale(vp) : 1;
    const dxModelMeters = (Math.abs(dxMm) / scale) / 1000;
    const dyModelMeters = (Math.abs(dyMm) / scale) / 1000;
    const modelMeters = (sheetMm / scale) / 1000;
    return {
        modelMeters,
        dxModelMeters,
        dyModelMeters,
        scale,
        scaleLabel: formatSheetScaleLabel(scale),
        sheetMm
    };
}

/**
 * Computes polygon area in real model square meters from sheet mm vertices.
 */
export function computeScaledSheetAreaSqM(
    points: Array<{ xMm: number; yMm: number }>,
    sheet: RvtSheet | null
): { areaSqM: number; scale: number; scaleLabel: string } {
    if (points.length < 3) {
        return { areaSqM: 0, scale: 1, scaleLabel: '1:1' };
    }
    let twiceAreaMm2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        twiceAreaMm2 += a.xMm * b.yMm - b.xMm * a.yMm;
        cx += a.xMm;
        cy += a.yMm;
    }
    cx /= points.length;
    cy /= points.length;
    const sheetMm2 = Math.abs(twiceAreaMm2) * 0.5;
    const vp = findViewportAtPoint(sheet, cx, cy) || findViewportAtPoint(sheet, points[0].xMm, points[0].yMm);
    const scale = vp ? resolveViewportScale(vp) : 1;
    const modelMm2 = sheetMm2 / (scale * scale);
    return {
        areaSqM: modelMm2 / 1_000_000,
        scale,
        scaleLabel: formatSheetScaleLabel(scale)
    };
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
    }
    return el;
}

/**
 * SheetsMeasurementController
 * Scale-aware 2D dimensioning for Revit Sheets with 2D linework endpoint & midpoint snapping.
 */
export class SheetsMeasurementController {
    private svgEl: SVGSVGElement | null = null;
    private measureLayer: SVGGElement | null = null;
    private stageRoot: SVGGElement | null = null;

    private activeSheet: RvtSheet | null = null;
    private activeLinework: RvtSheetLinework | null = null;
    private snapPoints: SheetSnapPoint[] = [];

    public enabled = false;
    public measureMode: SheetMeasureMode = 'distance';
    public showDeltas = false;
    public modelUnitId = 4;
    public currentUnitMode: UnitMode = 'auto';

    private draftPoints: SheetPointMm[] = [];
    private hoverPoint: SheetPointMm | null = null;
    private completed: CompletedSheetMeasurement[] = [];
    private unsubs: Array<() => void> = [];

    private pointerStartX = 0;
    private pointerStartY = 0;

    constructor() {
        this.unsubs.push(
            eventBus.on('MEASURE_SET_MODE', (data: { mode: string }) => {
                if (data?.mode === 'area' || data?.mode === 'angle' || data?.mode === 'distance') {
                    this.measureMode = data.mode;
                } else {
                    this.measureMode = 'distance';
                }
                this.draftPoints = [];
                this.renderOverlay();
            }),
            eventBus.on('MEASURE_TOGGLE_DELTAS', (data: { showDeltas: boolean }) => {
                this.showDeltas = Boolean(data?.showDeltas);
                this.renderOverlay();
            }),
            eventBus.on('PROJECT_UNITS_UPDATED', (data: { units: number }) => {
                if (typeof data?.units === 'number') {
                    this.modelUnitId = data.units;
                    this.renderOverlay();
                }
            }),
            eventBus.on('TOGGLE_UNIT_MODE', (mode: UnitMode) => {
                if (mode) {
                    this.currentUnitMode = mode;
                    this.renderOverlay();
                }
            }),
            eventBus.on('DELETE_ALL_MEASUREMENTS', () => {
                this.clearAll();
            })
        );
    }

    public attachElements(
        svgEl: SVGSVGElement,
        stageRoot: SVGGElement,
        measureLayer: SVGGElement
    ): void {
        this.detachListeners();
        this.svgEl = svgEl;
        this.stageRoot = stageRoot;
        this.measureLayer = measureLayer;
        svgEl.addEventListener('pointerdown', this.onPointerDown);
        svgEl.addEventListener('mousemove', this.onMouseMove);
        svgEl.addEventListener('click', this.onClick);
        svgEl.addEventListener('dblclick', this.onDblClick);
        window.addEventListener('keydown', this.onKeyDown);
    }

    public setSheetContext(sheet: RvtSheet | null, linework: RvtSheetLinework | null): void {
        this.activeSheet = sheet;
        this.activeLinework = linework;
        this.snapPoints = extractSnapPointsFromLinework(sheet, linework);
        this.draftPoints = [];
        this.hoverPoint = null;
        this.completed = [];
        this.renderOverlay();
    }

    public setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        if (!enabled) {
            this.draftPoints = [];
            this.hoverPoint = null;
        }
        this.renderOverlay();
    }

    public clearAll(): void {
        this.draftPoints = [];
        this.hoverPoint = null;
        this.completed = [];
        this.renderOverlay();
    }

    private screenToSheetPoint(clientX: number, clientY: number): SheetPointMm | null {
        if (!this.svgEl || !this.stageRoot) return null;
        const ctm = this.stageRoot.getScreenCTM();
        if (!ctm) return null;
        const svgPt = this.svgEl.createSVGPoint();
        svgPt.x = clientX;
        svgPt.y = clientY;
        const local = svgPt.matrixTransform(ctm.inverse());
        const rawXMm = local.x;
        const rawYMm = -local.y;

        // Screen-space pixel scale threshold (12 CSS px) converted to mm
        const pxPerMm = Math.max(0.01, Math.hypot(ctm.a, ctm.b));
        const maxDistMm = 12 / pxPerMm;

        let best: SheetSnapPoint | null = null;
        let bestDist = maxDistMm;
        for (let i = 0; i < this.snapPoints.length; i++) {
            const sp = this.snapPoints[i];
            const d = Math.hypot(sp.xMm - rawXMm, sp.yMm - rawYMm);
            if (d < bestDist) {
                bestDist = d;
                best = sp;
            }
        }

        if (best) {
            return { xMm: best.xMm, yMm: best.yMm, snapped: true };
        }
        return { xMm: rawXMm, yMm: rawYMm, snapped: false };
    }

    private onPointerDown = (e: PointerEvent): void => {
        this.pointerStartX = e.clientX;
        this.pointerStartY = e.clientY;
    };

    private onMouseMove = (e: MouseEvent): void => {
        if (!this.enabled || !document.body.classList.contains('is-sheets-mode')) return;
        const pt = this.screenToSheetPoint(e.clientX, e.clientY);
        this.hoverPoint = pt;
        this.renderOverlay();
    };

    private onClick = (e: MouseEvent): void => {
        if (!this.enabled || !document.body.classList.contains('is-sheets-mode')) return;
        const moveDist = Math.hypot(e.clientX - this.pointerStartX, e.clientY - this.pointerStartY);
        if (moveDist > 6) return;

        const pt = this.screenToSheetPoint(e.clientX, e.clientY);
        if (!pt) return;

        if (this.measureMode === 'distance') {
            this.draftPoints.push(pt);
            if (this.draftPoints.length === 2) {
                const [p1, p2] = this.draftPoints;
                const midX = (p1.xMm + p2.xMm) * 0.5;
                const midY = (p1.yMm + p2.yMm) * 0.5;
                const vp = findViewportAtPoint(this.activeSheet, midX, midY, this.activeLinework);
                this.completed.push({ type: 'distance', p1, p2, viewport: vp });
                this.draftPoints = [];
            }
        } else if (this.measureMode === 'angle') {
            this.draftPoints.push(pt);
            if (this.draftPoints.length === 3) {
                const [p1, vertex, p2] = this.draftPoints;
                this.completed.push({ type: 'angle', p1, vertex, p2 });
                this.draftPoints = [];
            }
        } else if (this.measureMode === 'area') {
            // Double-click or clicking near start closes loop
            if (this.draftPoints.length >= 3) {
                const first = this.draftPoints[0];
                const dx = pt.xMm - first.xMm;
                const dy = pt.yMm - first.yMm;
                if (Math.hypot(dx, dy) < 2) {
                    this.finishAreaLoop();
                    return;
                }
            }
            this.draftPoints.push(pt);
        }
        this.renderOverlay();
    };

    private onDblClick = (e: MouseEvent): void => {
        if (!this.enabled || !document.body.classList.contains('is-sheets-mode')) return;
        if (this.measureMode === 'area' && this.draftPoints.length >= 3) {
            e.preventDefault();
            e.stopPropagation();
            this.finishAreaLoop();
        }
    };

    private onKeyDown = (e: KeyboardEvent): void => {
        if (!this.enabled || !document.body.classList.contains('is-sheets-mode')) return;
        if (e.key === 'Escape') {
            if (this.draftPoints.length > 0) {
                e.preventDefault();
                this.draftPoints = [];
                this.renderOverlay();
            }
        } else if (e.key === 'Enter' && this.measureMode === 'area' && this.draftPoints.length >= 3) {
            e.preventDefault();
            this.finishAreaLoop();
        }
    };

    private finishAreaLoop(): void {
        if (this.draftPoints.length < 3) return;
        const first = this.draftPoints[0];
        const vp = findViewportAtPoint(this.activeSheet, first.xMm, first.yMm, this.activeLinework);
        this.completed.push({ type: 'area', points: [...this.draftPoints], viewport: vp });
        this.draftPoints = [];
        this.renderOverlay();
        showToast('Sheet area measurement completed.', 'info');
    }

    private formatScaledLabel(p1: SheetPointMm, p2: SheetPointMm): string {
        const res = computeScaledSheetDistance(p1, p2, this.activeSheet);
        const primary = formatMeasurement(res.modelMeters, this.modelUnitId, this.currentUnitMode);
        if (this.showDeltas) {
            const dxStr = formatMeasurement(res.dxModelMeters, this.modelUnitId, this.currentUnitMode);
            const dyStr = formatMeasurement(res.dyModelMeters, this.modelUnitId, this.currentUnitMode);
            return `${primary} (${res.scaleLabel}) · ΔX ${dxStr} · ΔY ${dyStr}`;
        }
        return `${primary} (${res.scaleLabel})`;
    }

    private drawDistanceSvg(p1: SheetPointMm, p2: SheetPointMm, isDraft: boolean): void {
        if (!this.measureLayer) return;
        const x1 = p1.xMm;
        const y1 = -p1.yMm;
        const x2 = p2.xMm;
        const y2 = -p2.yMm;
        const line = createSvgEl('line', {
            class: isDraft ? 'sheet-dim-line is-draft' : 'sheet-dim-line',
            x1,
            y1,
            x2,
            y2
        });
        this.measureLayer.appendChild(line);

        this.measureLayer.appendChild(createSvgEl('circle', { class: 'sheet-dim-endpoint', cx: x1, cy: y1, r: 1.5 }));
        this.measureLayer.appendChild(createSvgEl('circle', { class: 'sheet-dim-endpoint', cx: x2, cy: y2, r: 1.5 }));

        const labelText = this.formatScaledLabel(p1, p2);
        this.drawSvgBadge((x1 + x2) * 0.5, (y1 + y2) * 0.5 - 6, labelText);
    }

    private drawAngleSvg(p1: SheetPointMm, vertex: SheetPointMm, p2: SheetPointMm): void {
        if (!this.measureLayer) return;
        const vx = vertex.xMm;
        const vy = -vertex.yMm;
        const pts = `${p1.xMm},${-p1.yMm} ${vx},${vy} ${p2.xMm},${-p2.yMm}`;
        this.measureLayer.appendChild(createSvgEl('polyline', {
            class: 'sheet-dim-line',
            points: pts,
            fill: 'none'
        }));

        const a1 = Math.atan2(p1.yMm - vertex.yMm, p1.xMm - vertex.xMm);
        const a2 = Math.atan2(p2.yMm - vertex.yMm, p2.xMm - vertex.xMm);
        let deg = Math.abs((a2 - a1) * (180 / Math.PI));
        if (deg > 180) deg = 360 - deg;
        this.drawSvgBadge(vx, vy - 8, `${deg.toFixed(1)}°`);
    }

    private drawAreaSvg(points: SheetPointMm[], isDraft: boolean): void {
        if (!this.measureLayer || points.length === 0) return;
        const ptsStr = points.map((p) => `${p.xMm},${-p.yMm}`).join(' ');
        if (isDraft) {
            this.measureLayer.appendChild(createSvgEl('polyline', {
                class: 'sheet-dim-line is-draft',
                points: ptsStr,
                fill: 'none'
            }));
            return;
        }
        this.measureLayer.appendChild(createSvgEl('polygon', {
            class: 'sheet-dim-area-poly',
            points: ptsStr
        }));
        const res = computeScaledSheetAreaSqM(points, this.activeSheet);
        const { areaStr } = formatAreaAndVolume(res.areaSqM, 0, this.modelUnitId, this.currentUnitMode);
        let cx = 0;
        let cy = 0;
        for (const p of points) {
            cx += p.xMm;
            cy += -p.yMm;
        }
        this.drawSvgBadge(cx / points.length, cy / points.length, `${areaStr} (${res.scaleLabel})`);
    }

    private drawSvgBadge(x: number, y: number, text: string): void {
        if (!this.measureLayer) return;
        const estWidth = Math.max(36, text.length * 6.2 + 14);
        const bg = createSvgEl('rect', {
            class: 'sheet-dim-badge-bg',
            x: x - estWidth * 0.5,
            y: y - 9,
            width: estWidth,
            height: 15,
            rx: 4
        });
        const label = createSvgEl('text', {
            class: 'sheet-dim-badge-text',
            x,
            y: y + 2,
            'text-anchor': 'middle'
        });
        label.textContent = text;
        this.measureLayer.appendChild(bg);
        this.measureLayer.appendChild(label);
    }

    public renderOverlay(): void {
        if (!this.measureLayer) return;
        while (this.measureLayer.firstChild) {
            this.measureLayer.removeChild(this.measureLayer.firstChild);
        }

        for (const item of this.completed) {
            if (item.type === 'distance') {
                this.drawDistanceSvg(item.p1, item.p2, false);
            } else if (item.type === 'angle') {
                this.drawAngleSvg(item.p1, item.vertex, item.p2);
            } else if (item.type === 'area') {
                this.drawAreaSvg(item.points, false);
            }
        }

        if (this.enabled && this.draftPoints.length > 0) {
            if (this.measureMode === 'distance' && this.hoverPoint) {
                this.drawDistanceSvg(this.draftPoints[0], this.hoverPoint, true);
            } else if (this.measureMode === 'angle') {
                const pts = this.hoverPoint ? [...this.draftPoints, this.hoverPoint] : this.draftPoints;
                if (pts.length === 2) {
                    this.measureLayer.appendChild(createSvgEl('line', {
                        class: 'sheet-dim-line is-draft',
                        x1: pts[0].xMm,
                        y1: -pts[0].yMm,
                        x2: pts[1].xMm,
                        y2: -pts[1].yMm
                    }));
                } else if (pts.length >= 3) {
                    this.drawAngleSvg(pts[0], pts[1], pts[2]);
                }
            } else if (this.measureMode === 'area') {
                const pts = this.hoverPoint ? [...this.draftPoints, this.hoverPoint] : this.draftPoints;
                this.drawAreaSvg(pts, true);
            }
        }

        if (this.enabled && this.hoverPoint) {
            this.measureLayer.appendChild(createSvgEl('circle', {
                class: this.hoverPoint.snapped ? 'sheet-snap-dot is-snapped' : 'sheet-snap-dot',
                cx: this.hoverPoint.xMm,
                cy: -this.hoverPoint.yMm,
                r: this.hoverPoint.snapped ? 2.4 : 1.3
            }));
        }
    }

    private detachListeners(): void {
        if (this.svgEl) {
            this.svgEl.removeEventListener('pointerdown', this.onPointerDown);
            this.svgEl.removeEventListener('mousemove', this.onMouseMove);
            this.svgEl.removeEventListener('click', this.onClick);
            this.svgEl.removeEventListener('dblclick', this.onDblClick);
        }
        window.removeEventListener('keydown', this.onKeyDown);
    }

    public dispose(): void {
        this.detachListeners();
        this.unsubs.forEach((u) => u());
        this.unsubs = [];
    }
}
