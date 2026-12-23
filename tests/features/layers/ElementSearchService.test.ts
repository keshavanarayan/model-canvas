import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ElementSearchService } from '../../../src/features/layers/ElementSearchService';

describe('ElementSearchService - BIM Element Search & Indexing', () => {
    let service: ElementSearchService;
    let mockModels: Map<string, THREE.Object3D>;

    beforeEach(() => {
        service = new ElementSearchService();
        mockModels = new Map();

        const model = new THREE.Group();
        model.name = 'Main Tower';

        // 1. IFC Wall Mesh
        const wallGeo = new THREE.BoxGeometry(1, 1, 1);
        const wallMesh = new THREE.Mesh(wallGeo);
        wallMesh.name = 'Exterior Wall East';
        wallMesh.userData = {
            ifcType: 'IfcWallStandardCase',
            globalId: '2O2_b$eaH1IeW',
            storey: 'Level 1',
            layer: 'A-WALL'
        };
        model.add(wallMesh);

        // 2. IFC Column Mesh
        const colGeo = new THREE.CylinderGeometry(0.5, 0.5, 3);
        const colMesh = new THREE.Mesh(colGeo);
        colMesh.name = 'Structural Column C-12';
        colMesh.userData = {
            ifcType: 'IfcColumn',
            globalId: '3K3_a$bbK2JeX',
            storey: 'Level 2',
            layer: 'S-COLS'
        };
        model.add(colMesh);

        // 3. Rhino Component Mesh with user dictionary
        const doorGeo = new THREE.BoxGeometry(0.8, 2.1, 0.1);
        const doorMesh = new THREE.Mesh(doorGeo);
        doorMesh.name = 'Timber Pivot Door';
        doorMesh.userData = {
            attributes: {
                name: 'Timber Pivot Door D-01',
                objectType: 'Door',
                id: 'rhino-uuid-999',
                userDictionary: {
                    Manufacturer: 'Dorma',
                    AcousticRating: 'Rw38'
                }
            },
            layer: 'A-DOOR'
        };
        model.add(doorMesh);

        mockModels.set('model-1', model);
    });

    it('indexes all meshes from loaded models', () => {
        service.buildIndex(mockModels);
        expect(service.totalElements).toBe(3);
    });

    it('finds elements by category name', () => {
        service.buildIndex(mockModels);
        const results = service.search('wall');
        expect(results.length).toBe(1);
        expect(results[0].element.name).toBe('Exterior Wall East');
        expect(results[0].element.category).toBe('IfcWallStandardCase');
    });

    it('finds elements by layer and storey tokens', () => {
        service.buildIndex(mockModels);
        const results = service.search('S-COLS Level 2');
        expect(results.length).toBe(1);
        expect(results[0].element.name).toBe('Structural Column C-12');
    });

    it('finds elements by custom dictionary attribute or ID', () => {
        service.buildIndex(mockModels);
        const results = service.search('Dorma');
        expect(results.length).toBe(1);
        expect(results[0].element.name).toBe('Timber Pivot Door D-01');
    });

    it('isolates matching meshes and restores visibility', () => {
        service.buildIndex(mockModels);
        const results = service.search('Column');
        expect(results.length).toBe(1);

        const targetMesh = results[0].element.mesh;
        service.isolateMeshes(mockModels, [targetMesh]);

        // Target mesh should be visible, others hidden
        mockModels.get('model-1')!.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                if (child === targetMesh) {
                    expect(child.visible).toBe(true);
                } else {
                    expect(child.visible).toBe(false);
                }
            }
        });

        // Restore visibility
        service.restoreVisibility(mockModels);
        mockModels.get('model-1')!.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                expect(child.visible).toBe(true);
            }
        });
    });
});
