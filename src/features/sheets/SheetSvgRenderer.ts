import type {
    RvtSheet,
    RvtSheetLinework,
    RvtSheetSchedule,
    RvtSheetTextItem,
    RvtSheetViewportLayer,
    RvtSheetViewportLinework
} from '../../shared/Types';
import {
    FT_TO_MM,
    computeProjectPaperBoxMm,
    extractSnapPointsFromLinework,
    findViewportAtPoint,
    formatSheetScaleLabel,
    getSheetPaperBounds,
    resolvePaperBoxMm,
    resolveViewportRectMm,
    resolveViewportScale,
    segmentsToSvgPath,
    type PaperBoxMm,
    type SheetSnapPoint,
    type ViewportRectMm
} from './SheetBoundsUtils';

export {
    FT_TO_MM,
    computeProjectPaperBoxMm,
    extractSnapPointsFromLinework,
    findViewportAtPoint,
    formatSheetScaleLabel,
    getSheetPaperBounds,
    resolvePaperBoxMm,
    resolveViewportRectMm,
    resolveViewportScale,
    segmentsToSvgPath,
    type PaperBoxMm,
    type SheetSnapPoint,
    type ViewportRectMm
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
    }
    return el;
}

function buildLayerPathElement(layer: RvtSheetViewportLayer, paperWidthMm: number): SVGPathElement | null {
    const d = segmentsToSvgPath(layer.segments_mm);
    if (!d) return null;

    if (layer.kind === 'cut') {
        return createSvgEl('path', {
            class: 'sheet-cut-path',
            d,
            'stroke-width': Math.max(0.45, paperWidthMm * 0.0011).toFixed(2)
        });
    }

    const isAccent = layer.category === 'Doors' || layer.category === 'Windows' || layer.category === 'Stairs';
    return createSvgEl('path', {
        class: isAccent ? 'sheet-proj-path sheet-proj-accent' : 'sheet-proj-path',
        d,
        'stroke-width': Math.max(0.22, paperWidthMm * 0.0005).toFixed(2)
    });
}

function buildSheetTextElement(item: RvtSheetTextItem): SVGTextElement | null {
    const lines = item.text.split(/\r?\n/);
    if (lines.length === 0) return null;

    const x = item.x_mm;
    const y = -item.y_mm;
    const fontSize = Math.max(1.2, item.height_mm);
    const baseline =
        item.v_align === 'bottom'
            ? 'text-after-edge'
            : item.v_align === 'middle'
                ? 'central'
                : 'text-before-edge';

    const attrs: Record<string, string | number> = {
        class: item.category === 'Text notes' ? 'sheet-text-item is-note' : 'sheet-text-item',
        x: x.toFixed(2),
        y: y.toFixed(2),
        'font-size': fontSize.toFixed(2),
        'text-anchor': item.h_align || 'start',
        'dominant-baseline': baseline
    };

    if (Math.abs(item.angle_rad) > 1e-4) {
        const deg = (-item.angle_rad * 180) / Math.PI;
        attrs.transform = `rotate(${deg.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})`;
    }

    const el = createSvgEl('text', attrs);
    const lineStep = fontSize * 1.15;
    for (let i = 0; i < lines.length; i++) {
        const tspanAttrs: Record<string, string | number> = { x: x.toFixed(2) };
        if (i > 0) tspanAttrs.dy = lineStep.toFixed(2);
        const tspan = createSvgEl('tspan', tspanAttrs);
        tspan.textContent = lines[i] || ' ';
        el.appendChild(tspan);
    }
    return el;
}

function buildSheetScheduleElement(sched: RvtSheetSchedule): SVGGElement | null {
    const headers = Array.isArray(sched.headers) ? sched.headers : [];
    const rows = Array.isArray(sched.rows) ? sched.rows : [];
    const colCount = Math.max(headers.length, rows.reduce((m, r) => Math.max(m, r.length), 0));
    if (colCount === 0 && !sched.title) return null;

    const effectiveCols = Math.max(1, colCount);
    const colWidths: number[] = new Array(effectiveCols).fill(28);
    for (let c = 0; c < effectiveCols; c++) {
        let maxLen = (headers[c] || '').length;
        for (const r of rows) {
            maxLen = Math.max(maxLen, (r[c] || '').length);
        }
        colWidths[c] = Math.max(22, Math.min(72, maxLen * 2.1 + 6));
    }

    const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
    const rowH = 6.5;
    const titleH = 8;
    const ox = sched.origin_mm[0];
    const oy = -sched.origin_mm[1];

    const grp = createSvgEl('g', {
        class: 'sheet-schedule-group',
        'data-schedule-id': sched.schedule_id
    });

    let curY = oy;
    if (sched.title) {
        grp.appendChild(createSvgEl('rect', {
            class: 'sheet-schedule-title-bg',
            x: ox.toFixed(2),
            y: curY.toFixed(2),
            width: totalWidth.toFixed(2),
            height: titleH.toFixed(2),
            'stroke-width': '0.35'
        }));
        const titleTxt = createSvgEl('text', {
            class: 'sheet-schedule-title-text',
            x: (ox + 2.5).toFixed(2),
            y: (curY + titleH * 0.5).toFixed(2),
            'font-size': '3.4',
            'dominant-baseline': 'central'
        });
        titleTxt.textContent = sched.title;
        grp.appendChild(titleTxt);
        curY += titleH;
    }

    if (headers.length > 0) {
        let curX = ox;
        for (let c = 0; c < effectiveCols; c++) {
            const cw = colWidths[c];
            grp.appendChild(createSvgEl('rect', {
                class: 'sheet-schedule-header-bg',
                x: curX.toFixed(2),
                y: curY.toFixed(2),
                width: cw.toFixed(2),
                height: rowH.toFixed(2),
                'stroke-width': '0.28'
            }));
            const txt = createSvgEl('text', {
                class: 'sheet-schedule-header-text',
                x: (curX + 2).toFixed(2),
                y: (curY + rowH * 0.5).toFixed(2),
                'font-size': '2.6',
                'dominant-baseline': 'central'
            });
            txt.textContent = headers[c] || '';
            grp.appendChild(txt);
            curX += cw;
        }
        curY += rowH;
    }

    for (const row of rows) {
        let curX = ox;
        for (let c = 0; c < effectiveCols; c++) {
            const cw = colWidths[c];
            grp.appendChild(createSvgEl('rect', {
                class: 'sheet-schedule-cell-bg',
                x: curX.toFixed(2),
                y: curY.toFixed(2),
                width: cw.toFixed(2),
                height: rowH.toFixed(2),
                'stroke-width': '0.22'
            }));
            const val = row[c] || '';
            if (val) {
                const txt = createSvgEl('text', {
                    class: 'sheet-schedule-cell-text',
                    x: (curX + 2).toFixed(2),
                    y: (curY + rowH * 0.5).toFixed(2),
                    'font-size': '2.4',
                    'dominant-baseline': 'central'
                });
                txt.textContent = val;
                grp.appendChild(txt);
            }
            curX += cw;
        }
        curY += rowH;
    }

    return grp;
}

/**
 * Renders the Revit sheet (paper box, drafting margin, title block images, clipped viewports, cut & proj linework)
 * into a target SVG layer group using Prevue light/dark CSS variables (no inline styles, no blue).
 */
export function renderSheetIntoLayer(
    targetLayer: SVGGElement,
    sheet: RvtSheet,
    linework: RvtSheetLinework | null,
    selectedViewportId: number | null,
    projectPaperBox?: PaperBoxMm | null
): void {
    while (targetLayer.firstChild) {
        targetLayer.removeChild(targetLayer.firstChild);
    }

    const paper = resolvePaperBoxMm(sheet, linework, projectPaperBox);
    const svgTopY = -(paper.y + paper.h);
    const fontUnit = Math.max(8, Math.min(20, paper.w * 0.015));

    const defs = createSvgEl('defs', {});
    targetLayer.appendChild(defs);

    // 1. Sheet Paper Background
    const paperRect = createSvgEl('rect', {
        class: paper.exact ? 'sheet-paper-rect is-exact' : 'sheet-paper-rect is-estimated',
        x: paper.x.toFixed(2),
        y: svgTopY.toFixed(2),
        width: paper.w.toFixed(2),
        height: paper.h.toFixed(2),
        'stroke-width': Math.max(1, paper.w * 0.0022).toFixed(2),
        ...(paper.exact ? {} : { 'stroke-dasharray': `${(paper.w * 0.01).toFixed(1)} ${(paper.w * 0.006).toFixed(1)}` })
    });
    targetLayer.appendChild(paperRect);

    // Inner drafting margin frame when exact paper size is known
    if (paper.exact && paper.w > 24 && paper.h > 24) {
        const margin = 12;
        targetLayer.appendChild(createSvgEl('rect', {
            class: 'sheet-paper-margin',
            x: (paper.x + margin).toFixed(2),
            y: (svgTopY + margin).toFixed(2),
            width: (paper.w - margin * 2).toFixed(2),
            height: (paper.h - margin * 2).toFixed(2),
            'stroke-width': Math.max(0.8, paper.w * 0.0012).toFixed(2)
        }));
    }

    // 2. Title Block Embedded Images
    for (const img of sheet.title_block?.images ?? []) {
        if (!img.data_url || !Array.isArray(img.center) || !Array.isArray(img.size)) continue;
        const cx = img.center[0] * FT_TO_MM;
        const cy = -img.center[1] * FT_TO_MM;
        const w = img.size[0] * FT_TO_MM;
        const h = img.size[1] * FT_TO_MM;
        if (w <= 0 || h <= 0) continue;

        const attrs: Record<string, string | number> = {
            href: img.data_url,
            x: (cx - w / 2).toFixed(2),
            y: (cy - h / 2).toFixed(2),
            width: w.toFixed(2),
            height: h.toFixed(2),
            preserveAspectRatio: 'xMidYMid meet'
        };
        if (typeof img.angle === 'number' && Math.abs(img.angle) > 1e-4) {
            const deg = (-img.angle * 180) / Math.PI;
            attrs.transform = `rotate(${deg.toFixed(2)} ${cx.toFixed(2)} ${cy.toFixed(2)})`;
        }
        targetLayer.appendChild(createSvgEl('image', attrs));
    }

    // 3. Title Block Vector Linework & Sheet Text
    const lwMap = new Map<number, RvtSheetViewportLinework>();
    for (const vpLw of linework?.viewports ?? []) {
        lwMap.set(vpLw.viewport_id, vpLw);
    }

    const tbId = sheet.title_block?.id;
    const tbLinework = typeof tbId === 'number' ? lwMap.get(tbId) : undefined;
    if (tbLinework && Array.isArray(tbLinework.layers)) {
        for (const layer of tbLinework.layers) {
            const pathEl = buildLayerPathElement(layer, paper.w);
            if (pathEl) targetLayer.appendChild(pathEl);
        }
    }
    for (const item of linework?.texts ?? []) {
        const textEl = buildSheetTextElement(item);
        if (textEl) targetLayer.appendChild(textEl);
    }
    for (const sched of linework?.schedules ?? []) {
        const schedEl = buildSheetScheduleElement(sched);
        if (schedEl) targetLayer.appendChild(schedEl);
    }

    // 4. Viewports + Linework
    for (const vp of sheet.viewports ?? []) {
        const vpLw = lwMap.get(vp.id);
        const vpRect = resolveViewportRectMm(vp, paper, vpLw);
        const isSelected = vp.id === selectedViewportId;

        const vpGroup = createSvgEl('g', {
            class: isSelected ? 'sheet-vp-group is-selected' : 'sheet-vp-group',
            'data-viewport-id': vp.id
        });

        const frameAttrs: Record<string, string | number> = {
            class: 'sheet-vp-frame',
            x: vpRect.svgX.toFixed(2),
            y: vpRect.svgY.toFixed(2),
            width: vpRect.w.toFixed(2),
            height: vpRect.h.toFixed(2),
            'stroke-width': Math.max(0.9, paper.w * 0.0016).toFixed(2),
            'data-viewport-id': vp.id
        };
        if (!vpRect.hasCropRect) {
            frameAttrs['stroke-dasharray'] = `${(fontUnit * 0.5).toFixed(1)} ${(fontUnit * 0.3).toFixed(1)}`;
        }
        vpGroup.appendChild(createSvgEl('rect', frameAttrs));

        if (vpLw && Array.isArray(vpLw.layers) && vpLw.layers.length > 0) {
            const clipId = `sheet-vp-clip-${sheet.id}-${vp.id}`;
            const clipEl = createSvgEl('clipPath', { id: clipId });
            clipEl.appendChild(createSvgEl('rect', {
                x: vpRect.svgX.toFixed(2),
                y: vpRect.svgY.toFixed(2),
                width: vpRect.w.toFixed(2),
                height: vpRect.h.toFixed(2)
            }));
            defs.appendChild(clipEl);

            const drawGrp = createSvgEl('g', { 'clip-path': `url(#${clipId})` });
            const ordered = [...vpLw.layers].sort((a, b) => Number(a.kind === 'cut') - Number(b.kind === 'cut'));
            for (const layer of ordered) {
                const pathEl = buildLayerPathElement(layer, paper.w);
                if (pathEl) drawGrp.appendChild(pathEl);
            }
            vpGroup.appendChild(drawGrp);
        }

        // Viewport Caption & Scale Tag
        const labelX = vp.label_origin ? vp.label_origin[0] * FT_TO_MM : vpRect.svgX + fontUnit * 0.6;
        const labelY = vp.label_origin ? -vp.label_origin[1] * FT_TO_MM : vpRect.svgY + vpRect.h + fontUnit * 1.25;
        const numPrefix = vp.detail_number ? `${vp.detail_number}  ` : '';

        const caption = createSvgEl('text', {
            class: 'sheet-vp-caption',
            x: labelX.toFixed(2),
            y: labelY.toFixed(2),
            'font-size': fontUnit.toFixed(1)
        });
        caption.textContent = `${numPrefix}${vp.view_name || vp.view_kind || 'Viewport'}`;
        vpGroup.appendChild(caption);

        const sub = createSvgEl('text', {
            class: 'sheet-vp-subcaption',
            x: labelX.toFixed(2),
            y: (labelY + fontUnit * 1.15).toFixed(2),
            'font-size': (fontUnit * 0.78).toFixed(1)
        });
        sub.textContent = `${vp.view_kind || 'View'} | ${formatSheetScaleLabel(vp.scale)}`;
        vpGroup.appendChild(sub);

        targetLayer.appendChild(vpGroup);
    }

    // 4. Sheet footer label
    const footer = createSvgEl('text', {
        class: 'sheet-footer-label',
        x: paper.x.toFixed(2),
        y: (svgTopY + paper.h + fontUnit * 1.4).toFixed(2),
        'font-size': (fontUnit * 0.9).toFixed(1)
    });
    footer.textContent = `${sheet.number || `Sheet ${sheet.id}`} — ${sheet.name || 'Unnamed Sheet'} (${Math.round(paper.w)} × ${Math.round(paper.h)} mm)`;
    targetLayer.appendChild(footer);
}
