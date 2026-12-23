import * as THREE from 'three';
import { exportSectionCut } from './ClippedEdgesExporter';
import { ElevationEdgesManager, type ElevationExportSnapshot } from './ElevationEdgesManager';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';

export interface SectionBoxExportContext {
    world: any;
    projectName?: string;
    boxCenter: THREE.Vector3;
    boxHalfExtents: THREE.Vector3;
    planes: THREE.Plane[];
    getLastPlaneSegments: () => Array<{ plane: THREE.Plane; segments: number[] }>;
    setExporting: (exporting: boolean) => void;
}

/**
 * SectionBoxExporter
 * Encapsulates 2D AutoCAD DXF vector export of active section cuts and background elevations.
 * Aligns the camera to plan or elevation views, captures occlusion snapshots via BVH,
 * and restores user camera projection and viewpoint upon completion.
 */
export class SectionBoxExporter {
    public static async exportCutVectors(
        context: SectionBoxExportContext,
        format: 'dxf' = 'dxf'
    ): Promise<boolean> {
        const cuts = context.getLastPlaneSegments();
        const activeCuts = cuts.filter((c) => c.segments && c.segments.length >= 6);

        if (activeCuts.length === 0) {
            showToast('No section cuts available. Slice model first to export DXF.', 'warning');
            return false;
        }

        context.setExporting(true);

        // 0. Capture initial camera state to restore after export completes
        const cam = context.world.camera as any;
        const controls = context.world.camera?.controls as any;
        const threeCam = context.world.camera?.three;

        const isInitialOrtho = Boolean(
            (threeCam as any)?.isOrthographicCamera ||
            cam?.projection?.current === 'Orthographic'
        );
        const initialPos = new THREE.Vector3();
        const initialTarget = new THREE.Vector3();
        const initialUp = new THREE.Vector3(0, 0, 1);

        if (controls && typeof controls.getPosition === 'function') {
            controls.getPosition(initialPos);
        }
        if (initialPos.lengthSq() === 0 && threeCam) {
            initialPos.copy(threeCam.position);
        }

        if (controls && typeof controls.getTarget === 'function') {
            controls.getTarget(initialTarget);
        }

        if (threeCam) {
            initialUp.copy(threeCam.up);
        }

        try {
            // 1. Identify primary cut plane with the most intersecting geometry
            const primaryCut = activeCuts.slice().sort((a, b) => (b.segments?.length || 0) - (a.segments?.length || 0))[0];
            const normal = primaryCut.plane.normal.clone().normalize();

            // 2. Camera Auto-Switch: Switch to Orthographic if currently in Perspective
            if (!isInitialOrtho) {
                if (cam?.projection?.set) {
                    await cam.projection.set('Orthographic');
                }
                eventBus.emit('CAMERA_SET_MODE', 'Ortho');
                eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Ortho' });
                eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Orthographic' });
                showToast('Switched to Orthographic View', 'info');
            }

            const activeThreeCam = context.world.camera?.three || threeCam;
            const activeControls = context.world.camera?.controls || controls;

            // 3. Orient Camera to Plan or Elevation matching cut normal
            const isPlanCut = Math.abs(normal.z) >= 0.8;
            const upVector = isPlanCut ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);

            const safeDir = normal.clone().normalize();
            // Prevent gimbal singularity when looking directly along Z-axis (TOP / BOTTOM plan cut)
            if (Math.abs(safeDir.x) < 1e-4 && Math.abs(safeDir.y) < 1e-4) {
                safeDir.y += safeDir.z > 0 ? -0.001 : 0.001;
                safeDir.normalize();
            }

            if (activeControls) {
                activeControls.enabled = true;
                const target = context.boxCenter.clone();
                const distance = Math.max(context.boxHalfExtents.length() * 1.5, 10);
                const camPos = target.clone().sub(safeDir.multiplyScalar(distance));

                if (activeThreeCam) {
                    activeThreeCam.up.copy(upVector);
                    if (typeof activeControls.updateCameraUp === 'function') {
                        activeControls.updateCameraUp();
                    }
                }
                if (typeof activeControls.setFocalOffset === 'function') {
                    activeControls.setFocalOffset(0, 0, 0, true);
                }
                if (typeof activeControls.setLookAt === 'function') {
                    await activeControls.setLookAt(camPos.x, camPos.y, camPos.z, target.x, target.y, target.z, false);
                }
                if (typeof activeControls.setOrbitPoint === 'function') {
                    activeControls.setOrbitPoint(target.x, target.y, target.z);
                }
                activeControls.enabled = true;
            }

            // 4. Create an immutable snapshot for export (so live viewport orbiting does not affect export)
            let uAxis = new THREE.Vector3();
            if (Math.abs(normal.z) < 0.95) {
                uAxis.crossVectors(new THREE.Vector3(0, 0, 1), normal).normalize();
            } else {
                uAxis.crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
            }
            const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();
            const planeOrigin = normal.clone().multiplyScalar(-primaryCut.plane.constant);

            const snapshot: ElevationExportSnapshot = {
                cutPlane: primaryCut.plane.clone(),
                uAxis: uAxis.clone(),
                vAxis: vAxis.clone(),
                origin: planeOrigin.clone(),
                viewDir: normal.clone(),
                activePlanes: context.planes.map((p) => p.clone())
            };

            // 5. Gather background elevation segments using BVH occlusion testing
            const elevationSegments = await ElevationEdgesManager.collectVisibleElevationSegments(context.world, snapshot);

            // 6. Export combined DXF using active model file name
            const titleEl = document.getElementById('header-project-title');
            const rawName = context.projectName || titleEl?.textContent?.trim() || 'Prevue';
            const cleanBaseName = rawName.replace(/\.[a-zA-Z0-9]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Prevue';
            return exportSectionCut(format, activeCuts, cleanBaseName, 4, elevationSegments);
        } finally {
            context.setExporting(false);

            // 7. Restore camera to initial position and mode once export completes
            if (!isInitialOrtho) {
                if (cam?.projection?.set) {
                    await cam.projection.set('Perspective');
                }
                eventBus.emit('CAMERA_SET_MODE', 'Persp');
                eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Persp' });
                eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Perspective' });
            }

            const restoreControls = context.world.camera?.controls as any;
            const restoreThreeCam = context.world.camera?.three as any;

            if (restoreControls && typeof restoreControls.setLookAt === 'function' && (initialPos.lengthSq() > 0 || initialTarget.lengthSq() > 0)) {
                if (restoreThreeCam) {
                    restoreThreeCam.up.copy(initialUp);
                    if (typeof restoreControls.updateCameraUp === 'function') {
                        restoreControls.updateCameraUp();
                    }
                }
                if (typeof restoreControls.setFocalOffset === 'function') {
                    restoreControls.setFocalOffset(0, 0, 0, false);
                }
                await restoreControls.setLookAt(
                    initialPos.x, initialPos.y, initialPos.z,
                    initialTarget.x, initialTarget.y, initialTarget.z,
                    false // Immediate restore to guarantee exact viewpoint
                );
            }
        }
    }
}
