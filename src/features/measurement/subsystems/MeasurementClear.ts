import type * as THREE from 'three';
import { historyManager } from '../../../core/history/HistoryManager';
import type { DistanceMeasurement } from './DistanceMeasurement';
import type { AreaMeasurement } from './AreaMeasurement';
import type { AngleMeasurement } from './AngleMeasurement';
import type { ElevationMeasurement } from './ElevationMeasurement';
import type { VolumeMeasurement } from './VolumeMeasurement';
import type { ClearanceMeasurement } from './ClearanceMeasurement';

export interface MeasurementClearHost {
    world: any;
    distance: DistanceMeasurement;
    area: AreaMeasurement;
    angle: AngleMeasurement;
    elevation: ElevationMeasurement;
    volume: VolumeMeasurement;
    clearance: ClearanceMeasurement;
    cancelCurrent(): void;
}

/**
 * Encapsulates full clear/delete actions for all active measurements,
 * supporting full undo/redo through historyManager.
 */
export function clearAllMeasurements(host: MeasurementClearHost): void {
    if (!host.world) return;
    host.cancelCurrent();

    const removedMeas = [...host.distance.measurements];
    const removedAreas = [...host.area.areas];
    const removedAngles = [...host.angle.angles];
    const removedElevs = [...host.elevation.elevations];
    const removedVolumes = [...host.volume.volumes];
    const removedClearances = [...(host.clearance?.clearances || [])];
    const scene: THREE.Scene = host.world.scene.three;

    if (
        removedMeas.length === 0 &&
        removedAreas.length === 0 &&
        removedAngles.length === 0 &&
        removedElevs.length === 0 &&
        removedVolumes.length === 0 &&
        removedClearances.length === 0
    ) {
        return;
    }

    historyManager.execute({
        name: 'Clear All Measurements',
        execute: () => {
            removedMeas.forEach((m) => {
                scene.remove(m.line);
                scene.remove(m.label);
                if (m.startMarker) scene.remove(m.startMarker);
                if (m.endMarker) scene.remove(m.endMarker);
            });
            removedAreas.forEach((a) => {
                scene.remove(a.mesh);
                scene.remove(a.outline);
                scene.remove(a.label);
            });
            removedAngles.forEach((ang) => {
                ang.lines.forEach(l => scene.remove(l));
                scene.remove(ang.arcLine);
                scene.remove(ang.label);
            });
            removedElevs.forEach((e) => {
                scene.remove(e.marker);
                scene.remove(e.label);
            });
            removedVolumes.forEach((v) => {
                scene.remove(v.mesh);
                scene.remove(v.wireframe);
                scene.remove(v.label);
            });
            removedClearances.forEach((c) => {
                scene.remove(c.line);
                scene.remove(c.label);
                if (c.startMarker) scene.remove(c.startMarker);
                if (c.endMarker) scene.remove(c.endMarker);
            });
            host.distance.measurements = [];
            host.area.areas = [];
            host.angle.angles = [];
            host.elevation.elevations = [];
            host.volume.volumes = [];
            if (host.clearance) host.clearance.clearances = [];
        },
        undo: () => {
            removedMeas.forEach((m) => {
                if (!scene.children.includes(m.line)) scene.add(m.line);
                if (!scene.children.includes(m.label)) scene.add(m.label);
                if (m.startMarker && !scene.children.includes(m.startMarker)) scene.add(m.startMarker);
                if (m.endMarker && !scene.children.includes(m.endMarker)) scene.add(m.endMarker);
                if (!host.distance.measurements.includes(m)) host.distance.measurements.push(m);
            });
            removedAreas.forEach((a) => {
                if (!scene.children.includes(a.mesh)) scene.add(a.mesh);
                if (!scene.children.includes(a.outline)) scene.add(a.outline);
                if (!scene.children.includes(a.label)) scene.add(a.label);
                if (!host.area.areas.includes(a)) host.area.areas.push(a);
            });
            removedAngles.forEach((ang) => {
                ang.lines.forEach(l => { if (!scene.children.includes(l)) scene.add(l); });
                if (!scene.children.includes(ang.arcLine)) scene.add(ang.arcLine);
                if (!scene.children.includes(ang.label)) scene.add(ang.label);
                if (!host.angle.angles.includes(ang)) host.angle.angles.push(ang);
            });
            removedElevs.forEach((e) => {
                if (!scene.children.includes(e.marker)) scene.add(e.marker);
                if (!scene.children.includes(e.label)) scene.add(e.label);
                if (!host.elevation.elevations.includes(e)) host.elevation.elevations.push(e);
            });
            removedVolumes.forEach((v) => {
                if (!scene.children.includes(v.mesh)) scene.add(v.mesh);
                if (!scene.children.includes(v.wireframe)) scene.add(v.wireframe);
                if (!scene.children.includes(v.label)) scene.add(v.label);
                if (!host.volume.volumes.includes(v)) host.volume.volumes.push(v);
            });
            removedClearances.forEach((c) => {
                if (!scene.children.includes(c.line)) scene.add(c.line);
                if (!scene.children.includes(c.label)) scene.add(c.label);
                if (c.startMarker && !scene.children.includes(c.startMarker)) scene.add(c.startMarker);
                if (c.endMarker && !scene.children.includes(c.endMarker)) scene.add(c.endMarker);
                if (host.clearance && !host.clearance.clearances.includes(c)) host.clearance.clearances.push(c);
            });
        }
    }, true);
}
