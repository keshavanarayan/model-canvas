import { sanitizeDxfLayerName } from '../clipping/ClippedEdgesExporter';
import type { RvtSheet, RvtSheetLinework } from '../../shared/Types';
import printStyles from './sheet-print.css?raw';

export interface PrintableSheetPage {
    title: string;
    wMm: number;
    hMm: number;
    svgStr: string;
}

export function openPrintableSheetsPdf(pages: PrintableSheetPage[], docTitle: string): boolean {
    if (pages.length === 0) return false;
    const printWindow = window.open('', '_blank', 'width=1100,height=800');
    if (!printWindow) return false;

    const first = pages[0];
    const pageRules = pages.length === 1
        ? `@page { size: ${first.wMm.toFixed(2)}mm ${first.hMm.toFixed(2)}mm; margin: 0; }`
        : pages
            .map((p, idx) => `@page sheet_${idx} { size: ${p.wMm.toFixed(2)}mm ${p.hMm.toFixed(2)}mm; margin: 0; }`)
            .join('\n');

    const bodyHtml = pages
        .map((p, idx) => {
            const pageAttr = pages.length === 1 ? '' : ` style="page: sheet_${idx}; width: ${p.wMm.toFixed(2)}mm; height: ${p.hMm.toFixed(2)}mm;"`;
            return `<div class="sheet-print-page"${pageAttr}>${p.svgStr}</div>`;
        })
        .join('\n');

    const safeTitle = docTitle.replace(/[<>&"]/g, '');
    printWindow.document.open();
    printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    ${pageRules}
    ${printStyles}
  </style>
</head>
<body>${bodyHtml}</body>
</html>`);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
        try { printWindow.print(); } catch { }
    }, 300);
    return true;
}

export type DxfExportUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';

const DXF_UNIT_CONFIG: Record<DxfExportUnit, { insunits: number; measurement: number; scaleFromMm: number }> = {
    mm: { insunits: 4, measurement: 1, scaleFromMm: 1 },
    cm: { insunits: 5, measurement: 1, scaleFromMm: 0.1 },
    m: { insunits: 6, measurement: 1, scaleFromMm: 0.001 },
    in: { insunits: 1, measurement: 0, scaleFromMm: 1 / 25.4 },
    ft: { insunits: 2, measurement: 0, scaleFromMm: 1 / 304.8 }
};

/**
 * Exports a Revit sheet's 2D vector linework and text notes as an AutoCAD-compatible ASCII DXF in the chosen units.
 */
export function buildSheetDxfContent(
    sheet: RvtSheet,
    linework: RvtSheetLinework | null,
    unit: DxfExportUnit = 'mm'
): string {
    const cfg = DXF_UNIT_CONFIG[unit] || DXF_UNIT_CONFIG.mm;
    const s = cfg.scaleFromMm;
    const lines: string[] = [
        '0', 'SECTION',
        '2', 'HEADER',
        '9', '$INSUNITS', '70', String(cfg.insunits),
        '9', '$MEASUREMENT', '70', String(cfg.measurement),
        '0', 'ENDSEC',
        '0', 'SECTION',
        '2', 'ENTITIES'
    ];

    for (const vpLw of linework?.viewports ?? []) {
        for (const layer of vpLw.layers ?? []) {
            const layerName = sanitizeDxfLayerName(layer.category || (layer.kind === 'cut' ? 'Cut' : 'Projection'));
            const aciColor = layer.kind === 'cut' ? 7 : 8;
            const segs = layer.segments_mm || [];
            const len = segs.length - (segs.length % 4);
            for (let i = 0; i < len; i += 4) {
                const x0 = segs[i];
                const y0 = segs[i + 1];
                const x1 = segs[i + 2];
                const y1 = segs[i + 3];
                if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
                    continue;
                }
                lines.push(
                    '0', 'LINE',
                    '8', layerName,
                    '62', String(aciColor),
                    '10', (x0 * s).toFixed(4),
                    '20', (y0 * s).toFixed(4),
                    '30', '0.0',
                    '11', (x1 * s).toFixed(4),
                    '21', (y1 * s).toFixed(4),
                    '31', '0.0'
                );
            }
        }
    }

    for (const txt of linework?.texts ?? []) {
        const content = (txt.text || '').replace(/\r?\n/g, ' ').trim();
        if (!content) continue;
        const layerName = sanitizeDxfLayerName(txt.category || 'Text');
        const angleDeg = ((txt.angle_rad || 0) * 180) / Math.PI;
        lines.push(
            '0', 'TEXT',
            '8', layerName,
            '10', (txt.x_mm * s).toFixed(4),
            '20', (txt.y_mm * s).toFixed(4),
            '30', '0.0',
            '40', (Math.max(1.2, txt.height_mm || 2.5) * s).toFixed(4),
            '50', angleDeg.toFixed(4),
            '1', content
        );
    }

    if ((linework?.viewports?.length ?? 0) === 0 && sheet.viewports?.length) {
        const FT_TO_MM = 304.8;
        for (const vp of sheet.viewports) {
            if (!Array.isArray(vp.rect) || vp.rect.length !== 2) continue;
            const x0 = vp.rect[0][0] * FT_TO_MM * s;
            const y0 = vp.rect[0][1] * FT_TO_MM * s;
            const x1 = vp.rect[1][0] * FT_TO_MM * s;
            const y1 = vp.rect[1][1] * FT_TO_MM * s;
            const edges: Array<[number, number, number, number]> = [
                [x0, y0, x1, y0],
                [x1, y0, x1, y1],
                [x1, y1, x0, y1],
                [x0, y1, x0, y0]
            ];
            for (const [ax, ay, bx, by] of edges) {
                lines.push(
                    '0', 'LINE',
                    '8', 'Viewports',
                    '10', ax.toFixed(4),
                    '20', ay.toFixed(4),
                    '30', '0.0',
                    '11', bx.toFixed(4),
                    '21', by.toFixed(4),
                    '31', '0.0'
                );
            }
        }
    }

    lines.push('0', 'ENDSEC', '0', 'EOF');
    return lines.join('\r\n');
}
