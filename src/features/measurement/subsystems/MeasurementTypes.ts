import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';

export type MeasureMode = 'distance' | 'angle' | 'elevation' | 'area' | 'volume' | 'clearance';

export interface RhinoMeasurement {
    id: string;
    chainId?: string;
    start: THREE.Vector3;
    end: THREE.Vector3;
    line: THREE.Line;
    label: CSS2DObject;
    startMarker?: CSS2DObject;
    endMarker?: CSS2DObject;
    length: number;
}

export interface RhinoAreaMeasurement {
    id: string;
    chainId?: string;
    mesh: THREE.Mesh;
    outline: THREE.LineLoop;
    label: CSS2DObject;
    areaPlan: number;
    area3D: number;
    perimeter: number;
    centroid: THREE.Vector3;
    vertices: THREE.Vector3[];
}

export interface RhinoAngleMeasurement {
    id: string;
    apex: THREE.Vector3;
    point1: THREE.Vector3;
    point2: THREE.Vector3;
    angleDegrees: number;
    lines: THREE.Line[];
    arcLine: THREE.Line;
    label: CSS2DObject;
}

export interface RhinoElevationMeasurement {
    id: string;
    point: THREE.Vector3;
    elevation: number;
    marker: CSS2DObject;
    label: CSS2DObject;
}

export interface RhinoVolumeMeasurement {
    id: string;
    baseVertices: THREE.Vector3[];
    height: number;
    volume: number;
    baseArea: number;
    mesh: THREE.Mesh;
    wireframe: THREE.LineSegments;
    label: CSS2DObject;
    centroid: THREE.Vector3;
}

export interface RhinoClearanceMeasurement {
    id: string;
    point1: THREE.Vector3;
    point2: THREE.Vector3;
    mesh1: THREE.Mesh;
    mesh2: THREE.Mesh;
    distance: number;
    line: THREE.Line;
    label: CSS2DObject;
    startMarker?: CSS2DObject;
    endMarker?: CSS2DObject;
}
