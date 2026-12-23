import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { DxfModelLoader } from '../../src/core/loaders/DxfModelLoader';

describe('DxfModelLoader Unit Tests', () => {
    let loader: DxfModelLoader;

    beforeEach(() => {
        loader = new DxfModelLoader();
    });

    it('identifies DXF files correctly', () => {
        expect(loader.isDxfFile('drawing.dxf')).toBe(true);
        expect(loader.isDxfFile('plan.DWG')).toBe(false);
    });

    it('parses DXF lines and builds THREE.LineSegments with layer metadata', async () => {
        const sampleDxf = `0
SECTION
2
ENTITIES
0
LINE
8
WALLS
10
0.0
20
0.0
30
0.0
11
10.0
21
0.0
31
0.0
62
7
0
ENDSEC
0
EOF`;

        const encoder = new TextEncoder();
        const buffer = encoder.encode(sampleDxf).buffer;

        const result = await loader.load(buffer);
        expect(result).toBeDefined();
        expect(result.model).toBeDefined();
        expect(result.model.userData.layers).toBeDefined();

        const wallLayer = result.model.userData.layers.find((l: any) => l.name === 'WALLS');
        expect(wallLayer).toBeDefined();

        let lineMesh: THREE.LineSegments | null = null;
        result.model.traverse((child) => {
            if (child instanceof THREE.LineSegments) {
                lineMesh = child;
            }
        });

        expect(lineMesh).not.toBeNull();
        expect((lineMesh as any).userData.isAdaptiveCadColor).toBe(true);
    });

    it('parses INSERT block entities with scale factors', async () => {
        const blockDxf = `0
SECTION
2
BLOCKS
0
BLOCK
2
WINDOW_BLOCK
10
0.0
20
0.0
30
0.0
0
LINE
8
WINDOW_LAYER
10
0.0
20
0.0
30
0.0
11
1.0
21
0.0
31
0.0
0
ENDBLK
0
ENDSEC
0
SECTION
2
ENTITIES
0
INSERT
2
WINDOW_BLOCK
8
WINDOW_LAYER
10
50.0
20
50.0
30
0.0
41
2.5
42
2.5
43
1.0
0
ENDSEC
0
EOF`;

        const encoder = new TextEncoder();
        const buffer = encoder.encode(blockDxf).buffer;

        const result = await loader.load(buffer);
        expect(result).toBeDefined();

        let totalVertices = 0;
        result.model.traverse((child) => {
            if (child instanceof THREE.LineSegments) {
                totalVertices += child.geometry.attributes.position.count;
            }
        });

        expect(totalVertices).toBe(2);
    });

    it('parses entities in *Model_Space block table', async () => {
        const modelSpaceDxf = `0
SECTION
2
BLOCKS
0
BLOCK
2
*Model_Space
10
0.0
20
0.0
30
0.0
0
LINE
8
CORE_WALL
10
0.0
20
0.0
30
0.0
11
20.0
21
20.0
31
0.0
0
ENDBLK
0
ENDSEC
0
SECTION
2
ENTITIES
0
ENDSEC
0
EOF`;

        const encoder = new TextEncoder();
        const buffer = encoder.encode(modelSpaceDxf).buffer;

        const result = await loader.load(buffer);
        expect(result).toBeDefined();

        let lineFound = false;
        result.model.traverse((child) => {
            if (child instanceof THREE.LineSegments && child.name.includes('CORE_WALL')) {
                lineFound = true;
            }
        });

        expect(lineFound).toBe(true);
    });
});
