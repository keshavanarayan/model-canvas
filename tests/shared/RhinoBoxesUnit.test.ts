import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import rhino3dm from 'rhino3dm';
import { 
    detectUnitsFromHeader, 
    RHINO_UNIT_SYSTEMS, 
    formatMeasurement,
    getDefaultUnitMode 
} from '../../src/shared/RhinoUtils';

describe('Rhino Model Unit Detection with Generated Boxes', () => {
    let rhino: any;

    beforeAll(async () => {
        rhino = await (rhino3dm as any)();
    });

    /**
     * Helper to create a valid Rhino .3dm file buffer containing a 3D box mesh
     * with the specified unit system.
     */
    function createBox3dmBuffer(
        unitSystem: any, 
        width: number, 
        length: number, 
        height: number
    ): ArrayBuffer {
        const doc = new rhino.File3dm();
        doc.settings().modelUnitSystem = unitSystem;

        // Create 8 box vertices
        const mesh = new rhino.Mesh();
        mesh.vertices().add(0, 0, 0);
        mesh.vertices().add(width, 0, 0);
        mesh.vertices().add(width, length, 0);
        mesh.vertices().add(0, length, 0);
        mesh.vertices().add(0, 0, height);
        mesh.vertices().add(width, 0, height);
        mesh.vertices().add(width, length, height);
        mesh.vertices().add(0, length, height);

        // 6 quad faces
        mesh.faces().addQuadFace(0, 1, 2, 3); // bottom
        mesh.faces().addQuadFace(4, 5, 6, 7); // top
        mesh.faces().addQuadFace(0, 1, 5, 4); // front
        mesh.faces().addQuadFace(1, 2, 6, 5); // right
        mesh.faces().addQuadFace(2, 3, 7, 6); // back
        mesh.faces().addQuadFace(3, 0, 4, 7); // left

        mesh.normals().computeNormals();
        mesh.compact();

        doc.objects().add(mesh, null);

        const writeOptions = new rhino.File3dmWriteOptions();
        writeOptions.version = 7;
        const bytes: Uint8Array = typeof doc.toByteArrayOptions === 'function'
            ? doc.toByteArrayOptions(writeOptions)
            : doc.toByteArray();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        if (typeof writeOptions.delete === 'function') {
            writeOptions.delete();
        }
        doc.delete();
        mesh.delete();

        return copy.buffer as ArrayBuffer;
    }

    it('should accurately detect Millimeters (mm) for a model created in mm', async () => {
        // Create 1000mm x 500mm x 200mm box
        const buffer = createBox3dmBuffer(rhino.UnitSystem.Millimeters, 1000, 500, 200);
        expect(buffer.byteLength).toBeGreaterThan(0);

        const result = await detectUnitsFromHeader(buffer);
        expect(result.unitId).toBe(2);
        expect(RHINO_UNIT_SYSTEMS[result.unitId].name).toBe('Millimeters');
        expect(RHINO_UNIT_SYSTEMS[result.unitId].factor).toBe(0.001);
        expect(getDefaultUnitMode(result.unitId)).toBe('mm');

        // Verify normalized measurement formatting (1 meter world space = 1000 mm)
        expect(formatMeasurement(1, result.unitId, 'auto')).toBe('1000.00 mm');
    });

    it('should accurately detect Inches (in) for a model created in inches', async () => {
        // Create 24in x 12in x 6in box
        const buffer = createBox3dmBuffer(rhino.UnitSystem.Inches, 24, 12, 6);
        expect(buffer.byteLength).toBeGreaterThan(0);

        const result = await detectUnitsFromHeader(buffer);
        expect(result.unitId).toBe(8);
        expect(RHINO_UNIT_SYSTEMS[result.unitId].name).toBe('Inches');
        expect(RHINO_UNIT_SYSTEMS[result.unitId].factor).toBe(0.0254);
        expect(getDefaultUnitMode(result.unitId)).toBe('ft-in');

        // Verify measurement formatting (0.0254m = 1 inch)
        expect(formatMeasurement(0.0254, result.unitId, 'auto')).toBe('1"');
    });

    it('should accurately detect Feet (ft) for a model created in feet', async () => {
        // Create 10ft x 5ft x 2ft box
        const buffer = createBox3dmBuffer(rhino.UnitSystem.Feet, 10, 5, 2);
        expect(buffer.byteLength).toBeGreaterThan(0);

        const result = await detectUnitsFromHeader(buffer);
        expect(result.unitId).toBe(9);
        expect(RHINO_UNIT_SYSTEMS[result.unitId].name).toBe('Feet');
        expect(RHINO_UNIT_SYSTEMS[result.unitId].factor).toBe(0.3048);
        expect(getDefaultUnitMode(result.unitId)).toBe('ft-in');

        // Verify measurement formatting (0.3048m = 1 foot)
        expect(formatMeasurement(0.3048, result.unitId, 'auto')).toBe("1'");
    });

    it('should accurately detect Meters (m) for a model created in meters', async () => {
        // Create 2m x 1m x 0.5m box
        const buffer = createBox3dmBuffer(rhino.UnitSystem.Meters, 2, 1, 0.5);
        expect(buffer.byteLength).toBeGreaterThan(0);

        const result = await detectUnitsFromHeader(buffer);
        expect(result.unitId).toBe(4);
        expect(RHINO_UNIT_SYSTEMS[result.unitId].name).toBe('Meters');
        expect(RHINO_UNIT_SYSTEMS[result.unitId].factor).toBe(1);
        expect(getDefaultUnitMode(result.unitId)).toBe('m');

        // Verify measurement formatting (2.5m = 2.500 m)
        expect(formatMeasurement(2.5, result.unitId, 'auto')).toBe('2.500 m');
    });

    it('should format vertex distance as 500.00 mm on a model created with 500mm dimensions', () => {
        const model = new THREE.Object3D();
        const geom = new THREE.BoxGeometry(1000, 500, 200);
        const mesh = new THREE.Mesh(geom);
        model.add(mesh);

        model.traverse((child: any) => {
            if (child !== model) {
                child.matrixAutoUpdate = false;
            }
        });

        // Apply scale normalization as ProjectManager does
        const factor = RHINO_UNIT_SYSTEMS[2].factor; // 0.001 for Millimeters
        model.matrixAutoUpdate = true;
        model.scale.setScalar(factor);
        model.updateMatrix();
        model.updateMatrixWorld(true);

        // Verify child mesh matrixWorld has scale factor 0.001
        const scale = new THREE.Vector3();
        mesh.getWorldScale(scale);
        expect(scale.x).toBeCloseTo(0.001, 6);
        expect(scale.y).toBeCloseTo(0.001, 6);
        expect(scale.z).toBeCloseTo(0.001, 6);

        // World distance of the 500 unit dimension
        const p1 = new THREE.Vector3(0, 0, 0).applyMatrix4(mesh.matrixWorld);
        const p2 = new THREE.Vector3(0, 500, 0).applyMatrix4(mesh.matrixWorld);
        const worldDist = p1.distanceTo(p2);
        expect(worldDist).toBeCloseTo(0.5, 6); // 0.5 meters in Three.js world space

        // Formatted measurement in mm
        const formattedMm = formatMeasurement(worldDist, 2, 'mm');
        expect(formattedMm).toBe('500.00 mm');

        // Formatted measurement in auto mode (defaults to mm)
        const formattedAuto = formatMeasurement(worldDist, 2, 'auto');
        expect(formattedAuto).toBe('500.00 mm');

        // Formatted measurement in meters mode
        const formattedM = formatMeasurement(worldDist, 2, 'm');
        expect(formattedM).toBe('0.500 m');
    });
});
