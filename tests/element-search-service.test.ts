import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
    ElementSearchService,
    extractMeshProperties
} from '../src/features/layers/ElementSearchService';

describe('ElementSearchService', () => {
    it('extracts properties from Rhino, SketchUp, IFC, and Revit mock objects', () => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6));
        mesh.userData = {
            ifcType: 'IfcWallStandardCase',
            storeyName: 'Level 2',
            storeyElevation: 3.5,
            attributes: {
                name: 'Ext_Wall_North',
                userStrings: [
                    ['Material', 'Reinforced Concrete'],
                    ['FireRating', '120']
                ],
                userDictionary: {
                    Phase: 'New Construction',
                    CostCode: 4200
                }
            },
            attributeDictionaries: {
                dynamic_attributes: {
                    price: 250,
                    manufacturer: 'Acme Precast'
                }
            }
        };

        const props = extractMeshProperties(mesh);

        expect(props['name']).toBe('Ext_Wall_North');
        expect(props['type']).toBe('IfcWallStandardCase');
        expect(props['level']).toBe('Level 2');
        expect(props['elevation']).toBe(3.5);
        expect(props['material']).toBe('Reinforced Concrete');
        expect(props['firerating']).toBe(120);
        expect(props['phase']).toBe('New Construction');
        expect(props['costcode']).toBe(4200);
        expect(props['price']).toBe(250);
        expect(props['manufacturer']).toBe('Acme Precast');
        expect(props['width']).toBe(2);
        expect(props['depth']).toBe(4);
        expect(props['height']).toBe(6);
    });

    it('indexes models and searches by key-value pairs', () => {
        const service = new ElementSearchService();

        const model = new THREE.Group();
        model.name = 'Architecture';

        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 3));
        wallMesh.name = 'Concrete Wall';
        wallMesh.userData = {
            category: 'Wall',
            storeyName: 'Level 1',
            attributes: {
                userStrings: [['Material', 'Concrete']]
            }
        };

        const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 2.1));
        doorMesh.name = 'Timber Door';
        doorMesh.userData = {
            category: 'Door',
            storeyName: 'Level 1',
            attributes: {
                userStrings: [['Material', 'Timber']]
            }
        };

        model.add(wallMesh);
        model.add(doorMesh);

        const models = new Map<string, THREE.Object3D>([['arch', model]]);
        service.buildIndex(models);

        expect(service.totalElements).toBe(2);

        // Key-value query: material:concrete
        const results1 = service.search('material:concrete');
        expect(results1.length).toBe(1);
        expect(results1[0].element.name).toBe('Concrete Wall');
        expect(results1[0].matchedBadges).toBeDefined();

        // Key-value query: type:door
        const results2 = service.search('type:door');
        expect(results2.length).toBe(1);
        expect(results2[0].element.name).toBe('Timber Door');
    });

    it('queries by numeric comparisons (> and < operators)', () => {
        const service = new ElementSearchService();
        const model = new THREE.Group();

        const highColumn = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 8));
        highColumn.name = 'High Column';
        highColumn.userData = {
            category: 'Column',
            attributes: {
                userDictionary: { ClearHeight: 8.0 }
            }
        };

        const lowColumn = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 2.5));
        lowColumn.name = 'Low Column';
        lowColumn.userData = {
            category: 'Column',
            attributes: {
                userDictionary: { ClearHeight: 2.5 }
            }
        };

        model.add(highColumn);
        model.add(lowColumn);

        const models = new Map<string, THREE.Object3D>([['struct', model]]);
        service.buildIndex(models);

        // Comparison query: height>5
        const results = service.search('height>5');
        expect(results.length).toBe(1);
        expect(results[0].element.name).toBe('High Column');

        // Comparison query: clearheight<4
        const lowResults = service.search('clearheight<4');
        expect(lowResults.length).toBe(1);
        expect(lowResults[0].element.name).toBe('Low Column');
    });
});
