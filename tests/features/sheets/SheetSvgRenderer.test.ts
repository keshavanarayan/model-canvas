import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { resolvePaperBoxMm, renderSheetIntoLayer } from '../../../src/features/sheets/SheetSvgRenderer';
import { RvtModelLoader } from '../../../src/core/loaders/RvtModelLoader';
import type { RvtAnnotation, RvtSheet, RvtSheetLinework } from '../../../src/shared/Types';

const SVG_NS = 'http://www.w3.org/2000/svg';

describe('SheetSvgRenderer', () => {
    it('matches paper box to title block linework bounds when present', () => {
        const sheet: RvtSheet = {
            id: 1,
            number: 'A101',
            name: 'Floor Plan',
            title_block: { id: 99, origin: [0, 0], size: [2, 1] },
            viewports: []
        };
        const linework: RvtSheetLinework = {
            sheet_id: 1,
            viewports: [
                {
                    viewport_id: 99,
                    view_id: 1,
                    bounds_mm: [-1189, 0, 0, 841],
                    layers: []
                }
            ]
        };

        const box = resolvePaperBoxMm(sheet, linework);
        expect(box).toEqual({ x: -1189, y: 0, w: 1189, h: 841, exact: true });
    });

    it('renders title block linework, sheet text, and placed schedules into target SVG layer', () => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        const layer = document.createElementNS(SVG_NS, 'g') as SVGGElement;
        svg.appendChild(layer);

        const sheet: RvtSheet = {
            id: 10,
            number: 'A102',
            name: 'Schedules Sheet',
            title_block: { id: 50, origin: [0, 0] },
            viewports: []
        };
        const linework: RvtSheetLinework = {
            sheet_id: 10,
            viewports: [
                {
                    viewport_id: 50,
                    view_id: 10,
                    bounds_mm: [0, 0, 841, 594],
                    layers: [
                        {
                            kind: 'proj',
                            category: 'Title blocks',
                            segments_mm: [0, 0, 841, 0, 841, 0, 841, 594]
                        }
                    ]
                }
            ],
            texts: [
                {
                    x_mm: 700,
                    y_mm: 50,
                    height_mm: 4,
                    angle_rad: 0,
                    h_align: 'start',
                    v_align: 'top',
                    text: 'PROJECT NORTH',
                    category: 'Text notes'
                }
            ],
            schedules: [
                {
                    id: 300,
                    schedule_id: 200,
                    title: 'Door Schedule',
                    origin_mm: [50, 500],
                    headers: ['Mark', 'Width'],
                    rows: [['D1', '900 mm']]
                }
            ]
        };

        renderSheetIntoLayer(layer, sheet, linework, null, null);

        expect(layer.querySelectorAll('.sheet-proj-path').length).toBe(1);
        const textNode = layer.querySelector('.sheet-text-item.is-note');
        expect(textNode?.textContent).toContain('PROJECT NORTH');

        const schedGroup = layer.querySelector('.sheet-schedule-group[data-schedule-id="200"]');
        expect(schedGroup).not.toBeNull();
        expect(schedGroup?.querySelector('.sheet-schedule-title-text')?.textContent).toBe('Door Schedule');
        expect(schedGroup?.querySelectorAll('.sheet-schedule-header-text').length).toBe(2);
        expect(schedGroup?.querySelector('.sheet-schedule-cell-text')?.textContent).toBe('D1');
    });
});

describe('RvtModelLoader 3D Model Lines', () => {
    it('builds RVT_Model_Lines THREE.LineSegments from ModelLine annotations', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();
        root.rotation.x = Math.PI / 2;

        const annotations: RvtAnnotation[] = [
            {
                id: 1001,
                kind: 'ModelLine',
                category: 'Model lines',
                category_id: -2000051,
                polylines_ft: [[[0, 0, 0], [10, 0, 0]]],
                color_rgb: [245, 158, 11]
            },
            {
                id: 1002,
                kind: 'DetailLine',
                category: 'Detail lines',
                category_id: -2000051,
                polylines_ft: [[[0, 0, 0], [0, 10, 0]]]
            }
        ];

        loader.applyRvtMetadata(root, { annotations }, false);

        const linesGroup = root.getObjectByName('RVT_Model_Lines') as THREE.Group | undefined;
        expect(linesGroup).toBeDefined();
        expect(linesGroup?.children.length).toBe(1);

        const segs = linesGroup?.children[0] as THREE.LineSegments;
        expect(segs).toBeInstanceOf(THREE.LineSegments);
        const pos = segs.geometry.getAttribute('position') as THREE.BufferAttribute;
        expect(pos.count).toBe(2);
        expect(pos.getX(1)).toBeCloseTo(10 * 0.3048, 5);
    });
});
