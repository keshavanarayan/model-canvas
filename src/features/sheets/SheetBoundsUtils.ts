import type {
    RvtSheet,
    RvtSheetLinework,
    RvtSheetViewport,
    RvtSheetViewportLinework
} from '../../shared/Types';

export const FT_TO_MM = 304.8;

export interface SheetSnapPoint {
    xMm: number;
    yMm: number;
    kind: 'endpoint' | 'midpoint';
}

export interface PaperBoxMm {
    x: number;
    y: number;
    w: number;
    h: number;
    exact: boolean;
}

export interface ViewportRectMm {
    minXMm: number;
    minYMm: number;
    maxXMm: number;
    maxYMm: number;
    svgX: number;
    svgY: number;
    w: number;
    h: number;
    hasCropRect: boolean;
}

/**
 * Formats a sheet-to-model scale ratio (e.g. 0.01 -> "1:100", 0.05 -> "1:20").
 */
export function formatSheetScaleLabel(scale: number | undefined): string {
    if (!scale || !Number.isFinite(scale) || scale <= 0) return '1:1';
    if (Math.abs(scale - 1) < 1e-4) return '1:1';
    if (scale < 1) {
        const ratio = 1 / scale;
        if (Math.abs(ratio - Math.round(ratio)) < 0.05) {
            return `1:${Math.round(ratio)}`;
        }
        return `1:${ratio.toFixed(1)}`;
    }
    const mult = Math.round(scale * 100) / 100;
    return `${mult}:1`;
}

/**
 * Resolves the effective sheet scale for a viewport.
 */
export function resolveViewportScale(vp: RvtSheetViewport): number {
    if (typeof vp.scale === 'number' && Number.isFinite(vp.scale) && vp.scale > 0) {
        return vp.scale;
    }
    return 1;
}

/**
 * Resolves paper bounds in Revit sheet millimeters (Y-up), matching rvt-wasm SheetInfo.
 */
export function resolvePaperBoxMm(
    sheet: RvtSheet,
    linework?: RvtSheetLinework | null,
    projectPaperBox?: PaperBoxMm | null
): PaperBoxMm {
    const tb = sheet.title_block;
    const tbBounds = tb?.id != null
        ? linework?.viewports.find((v) => v.viewport_id === tb.id)?.bounds_mm
        : undefined;
    if (tbBounds && tbBounds[2] > tbBounds[0] && tbBounds[3] > tbBounds[1]) {
        return {
            x: tbBounds[0],
            y: tbBounds[1],
            w: tbBounds[2] - tbBounds[0],
            h: tbBounds[3] - tbBounds[1],
            exact: true
        };
    }
    if (tb?.size && tb.size[0] > 0 && tb.size[1] > 0 && Array.isArray(tb.origin)) {
        const ox = tb.origin[0] * FT_TO_MM;
        const oy = tb.origin[1] * FT_TO_MM;
        const w = tb.size[0] * FT_TO_MM;
        const h = tb.size[1] * FT_TO_MM;

        const samplePoints: Array<[number, number]> = [];
        for (const vp of sheet.viewports ?? []) {
            if (Array.isArray(vp.rect) && vp.rect.length === 2) {
                samplePoints.push([
                    ((vp.rect[0][0] + vp.rect[1][0]) / 2) * FT_TO_MM,
                    ((vp.rect[0][1] + vp.rect[1][1]) / 2) * FT_TO_MM
                ]);
            } else if (Array.isArray(vp.position)) {
                samplePoints.push([vp.position[0] * FT_TO_MM, vp.position[1] * FT_TO_MM]);
            }
        }
        for (const img of tb.images ?? []) {
            if (Array.isArray(img.center)) {
                samplePoints.push([img.center[0] * FT_TO_MM, img.center[1] * FT_TO_MM]);
            }
        }

        const candidates = [
            { x: ox, y: oy, w, h },
            { x: ox - w, y: oy, w, h },
            { x: ox, y: oy - h, w, h },
            { x: ox - w, y: oy - h, w, h }
        ];

        if (samplePoints.length === 0) {
            return { ...candidates[0], exact: true };
        }

        let best = candidates[0];
        let bestScore = -1;
        for (const c of candidates) {
            let score = 0;
            for (const [px, py] of samplePoints) {
                if (px >= c.x - 10 && px <= c.x + c.w + 10 && py >= c.y - 10 && py <= c.y + c.h + 10) {
                    score++;
                }
            }
            if (score > bestScore) {
                bestScore = score;
                best = c;
            }
        }
        return { ...best, exact: true };
    }

    if (projectPaperBox && projectPaperBox.w > 0 && projectPaperBox.h > 0) {
        return projectPaperBox;
    }

    return computeSingleSheetBoundsMm(sheet, linework);
}

function computeSingleSheetBoundsMm(
    sheet: RvtSheet,
    linework?: RvtSheetLinework | null
): PaperBoxMm {
    const tb = sheet.title_block;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const vpLwMap = new Map<number, RvtSheetViewportLinework>();
    for (const vlw of linework?.viewports ?? []) {
        vpLwMap.set(vlw.viewport_id, vlw);
    }

    for (const vp of sheet.viewports ?? []) {
        const lwBounds = vpLwMap.get(vp.id)?.bounds_mm;
        if (Array.isArray(vp.rect) && vp.rect.length === 2) {
            minX = Math.min(minX, vp.rect[0][0] * FT_TO_MM);
            minY = Math.min(minY, vp.rect[0][1] * FT_TO_MM);
            maxX = Math.max(maxX, vp.rect[1][0] * FT_TO_MM);
            maxY = Math.max(maxY, vp.rect[1][1] * FT_TO_MM);
        } else if (Array.isArray(lwBounds) && lwBounds.length === 4) {
            minX = Math.min(minX, lwBounds[0]);
            minY = Math.min(minY, lwBounds[1]);
            maxX = Math.max(maxX, lwBounds[2]);
            maxY = Math.max(maxY, lwBounds[3]);
        } else if (Array.isArray(vp.position)) {
            minX = Math.min(minX, vp.position[0] * FT_TO_MM - 60);
            minY = Math.min(minY, vp.position[1] * FT_TO_MM - 40);
            maxX = Math.max(maxX, vp.position[0] * FT_TO_MM + 60);
            maxY = Math.max(maxY, vp.position[1] * FT_TO_MM + 40);
        }
        if (Array.isArray(vp.label_origin)) {
            minX = Math.min(minX, vp.label_origin[0] * FT_TO_MM - 10);
            minY = Math.min(minY, vp.label_origin[1] * FT_TO_MM - 15);
            maxX = Math.max(maxX, vp.label_origin[0] * FT_TO_MM + 40);
            maxY = Math.max(maxY, vp.label_origin[1] * FT_TO_MM + 10);
        }
    }

    for (const img of tb?.images ?? []) {
        if (Array.isArray(img.center) && Array.isArray(img.size)) {
            minX = Math.min(minX, (img.center[0] - img.size[0] / 2) * FT_TO_MM);
            minY = Math.min(minY, (img.center[1] - img.size[1] / 2) * FT_TO_MM);
            maxX = Math.max(maxX, (img.center[0] + img.size[0] / 2) * FT_TO_MM);
            maxY = Math.max(maxY, (img.center[1] + img.size[1] / 2) * FT_TO_MM);
        }
    }

    if (Array.isArray(tb?.origin)) {
        const ox = tb.origin[0] * FT_TO_MM;
        const oy = tb.origin[1] * FT_TO_MM;
        if (Number.isFinite(ox) && Number.isFinite(oy)) {
            minX = Math.min(minX, ox);
            minY = Math.min(minY, oy);
            maxX = Math.max(maxX, ox);
            maxY = Math.max(maxY, oy);
        }
    }

    if (!Number.isFinite(minX)) {
        return { x: 0, y: 0, w: 841, h: 594, exact: false };
    }

    const pad = 14;
    return {
        x: minX - pad,
        y: minY - pad,
        w: Math.max(200, maxX - minX + pad * 2),
        h: Math.max(150, maxY - minY + pad * 2),
        exact: false
    };
}

/**
 * Computes one canonical project-wide sheet paper box across all sheets so paper sizes stay consistent.
 */
export function computeProjectPaperBoxMm(sheets: RvtSheet[]): PaperBoxMm | null {
    if (!Array.isArray(sheets) || sheets.length === 0) return null;

    for (const s of sheets) {
        if (s.title_block?.size && s.title_block.size[0] > 0 && s.title_block.size[1] > 0) {
            return resolvePaperBoxMm(s, null, null);
        }
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const s of sheets) {
        const box = computeSingleSheetBoundsMm(s, null);
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
    }

    if (!Number.isFinite(minX)) return null;
    return {
        x: minX,
        y: minY,
        w: Math.max(200, maxX - minX),
        h: Math.max(150, maxY - minY),
        exact: false
    };
}

/**
 * Resolves a viewport's bounding box in sheet millimeters (Y-up) and SVG coordinates (Y-down).
 */
export function resolveViewportRectMm(
    vp: RvtSheetViewport,
    paper: PaperBoxMm,
    vpLinework?: RvtSheetViewportLinework | null
): ViewportRectMm {
    if (Array.isArray(vp.rect) && vp.rect.length === 2) {
        const minXMm = vp.rect[0][0] * FT_TO_MM;
        const minYMm = vp.rect[0][1] * FT_TO_MM;
        const maxXMm = vp.rect[1][0] * FT_TO_MM;
        const maxYMm = vp.rect[1][1] * FT_TO_MM;
        const w = Math.max(10, maxXMm - minXMm);
        const h = Math.max(10, maxYMm - minYMm);
        return {
            minXMm,
            minYMm,
            maxXMm,
            maxYMm,
            svgX: minXMm,
            svgY: -maxYMm,
            w,
            h,
            hasCropRect: true
        };
    }

    if (Array.isArray(vpLinework?.bounds_mm) && vpLinework.bounds_mm.length === 4) {
        const [bMinX, bMinY, bMaxX, bMaxY] = vpLinework.bounds_mm;
        const margin = Math.max(6, Math.max(bMaxX - bMinX, bMaxY - bMinY) * 0.04);
        const minXMm = bMinX - margin;
        const minYMm = bMinY - margin;
        const maxXMm = bMaxX + margin;
        const maxYMm = bMaxY + margin;
        return {
            minXMm,
            minYMm,
            maxXMm,
            maxYMm,
            svgX: minXMm,
            svgY: -maxYMm,
            w: Math.max(10, maxXMm - minXMm),
            h: Math.max(10, maxYMm - minYMm),
            hasCropRect: true
        };
    }

    const pos = Array.isArray(vp.position) ? vp.position : [paper.x / FT_TO_MM, paper.y / FT_TO_MM];
    const px = pos[0] * FT_TO_MM;
    const py = pos[1] * FT_TO_MM;
    const w = Math.max(80, paper.w * 0.18);
    const h = Math.max(50, paper.h * 0.14);
    return {
        minXMm: px - w / 2,
        minYMm: py - h / 2,
        maxXMm: px + w / 2,
        maxYMm: py + h / 2,
        svgX: px - w / 2,
        svgY: -(py + h / 2),
        w,
        h,
        hasCropRect: false
    };
}

/**
 * Finds the viewport whose placed sheet rectangle contains a point (in sheet mm, Y-up).
 */
export function findViewportAtPoint(
    sheet: RvtSheet | null,
    xMm: number,
    yMm: number,
    linework?: RvtSheetLinework | null,
    projectPaperBox?: PaperBoxMm | null
): RvtSheetViewport | null {
    if (!sheet || !Array.isArray(sheet.viewports)) return null;
    const paper = resolvePaperBoxMm(sheet, linework, projectPaperBox);
    const vpLwMap = new Map<number, RvtSheetViewportLinework>();
    for (const vlw of linework?.viewports ?? []) {
        vpLwMap.set(vlw.viewport_id, vlw);
    }

    for (let i = sheet.viewports.length - 1; i >= 0; i--) {
        const vp = sheet.viewports[i];
        const box = resolveViewportRectMm(vp, paper, vpLwMap.get(vp.id));
        if (xMm >= box.minXMm && xMm <= box.maxXMm && yMm >= box.minYMm && yMm <= box.maxYMm) {
            return vp;
        }
    }
    return null;
}

/**
 * Converts a packed coordinate array [x0, y0, x1, y1, ...] (Y-up in mm) to an SVG path string (Y-down).
 */
export function segmentsToSvgPath(segments: number[] | undefined): string {
    if (!Array.isArray(segments) || segments.length < 4) return '';
    const parts: string[] = [];
    const len = segments.length - (segments.length % 4);
    for (let i = 0; i < len; i += 4) {
        const x0 = segments[i];
        const y0 = -segments[i + 1];
        const x1 = segments[i + 2];
        const y1 = -segments[i + 3];
        if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
            continue;
        }
        parts.push(`M${x0.toFixed(2)} ${y0.toFixed(2)}L${x1.toFixed(2)} ${y1.toFixed(2)}`);
    }
    return parts.join('');
}

/**
 * Extracts snap candidates (segment endpoints and midpoints in sheet mm) for 2D measuring.
 */
export function extractSnapPointsFromLinework(
    sheet: RvtSheet | null,
    linework: RvtSheetLinework | null,
    maxPoints = 30000
): SheetSnapPoint[] {
    const pts: SheetSnapPoint[] = [];
    const seen = new Set<string>();

    const addPoint = (xMm: number, yMm: number, kind: 'endpoint' | 'midpoint') => {
        if (pts.length >= maxPoints) return;
        if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) return;
        const key = `${Math.round(xMm * 20)},${Math.round(yMm * 20)}`;
        if (seen.has(key)) return;
        seen.add(key);
        pts.push({ xMm, yMm, kind });
    };

    const pushSegments = (seg: number[] | undefined) => {
        if (!Array.isArray(seg) || seg.length < 4) return;
        const len = seg.length - (seg.length % 4);
        for (let i = 0; i < len; i += 4) {
            if (pts.length >= maxPoints) return;
            const x0 = seg[i];
            const y0 = seg[i + 1];
            const x1 = seg[i + 2];
            const y1 = seg[i + 3];
            addPoint(x0, y0, 'endpoint');
            addPoint(x1, y1, 'endpoint');
            if (Math.hypot(x1 - x0, y1 - y0) >= 0.5) {
                addPoint((x0 + x1) * 0.5, (y0 + y1) * 0.5, 'midpoint');
            }
        }
    };

    for (const vpLw of linework?.viewports ?? []) {
        for (const layer of vpLw.layers ?? []) {
            pushSegments(layer.segments_mm);
        }
    }

    if (sheet) {
        const paper = resolvePaperBoxMm(sheet, linework);
        for (const vp of sheet.viewports ?? []) {
            const r = resolveViewportRectMm(vp, paper);
            addPoint(r.minXMm, r.minYMm, 'endpoint');
            addPoint(r.maxXMm, r.minYMm, 'endpoint');
            addPoint(r.maxXMm, r.maxYMm, 'endpoint');
            addPoint(r.minXMm, r.maxYMm, 'endpoint');
        }
    }

    return pts;
}

/**
 * Computes the paper bounding box of a sheet in SVG user units (Y-down).
 */
export function getSheetPaperBounds(
    sheet: RvtSheet,
    linework?: RvtSheetLinework | null,
    projectPaperBox?: PaperBoxMm | null
): {
    minX: number;
    minY: number;
    width: number;
    height: number;
    exact: boolean;
} {
    const paper = resolvePaperBoxMm(sheet, linework, projectPaperBox);
    return {
        minX: paper.x,
        minY: -(paper.y + paper.h),
        width: paper.w,
        height: paper.h,
        exact: paper.exact
    };
}
