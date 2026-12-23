import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import type { RvtView } from './Types';
import { eventBus } from './EventBus';

const FT_TO_M = 0.3048;

const NAVIGABLE_KINDS = new Set([
    'FloorPlan',
    'CeilingPlan',
    'StructuralPlan',
    'AreaPlan',
    'Elevation',
    'Section',
    'ThreeD',
    'Detail'
]);

const KIND_LABELS: Record<string, string> = {
    FloorPlan: 'Floor Plan',
    CeilingPlan: 'Ceiling Plan',
    StructuralPlan: 'Structural Plan',
    AreaPlan: 'Area Plan',
    Elevation: 'Elevation',
    Section: 'Section',
    ThreeD: '3D View',
    Detail: 'Detail'
};

/**
 * Returns navigable non-template Revit views in display order.
 */
export function getNavigableRvtViews(views: RvtView[] | undefined): RvtView[] {
    if (!Array.isArray(views) || views.length === 0) return [];
    return views.filter((v) => v && !v.is_template && typeof v.kind === 'string' && NAVIGABLE_KINDS.has(v.kind));
}

/**
 * Formats a Revit view kind string for UI labels.
 */
export function getRvtViewKindLabel(kind: RvtView['kind']): string {
    if (typeof kind === 'string') return KIND_LABELS[kind] || kind;
    if (kind && typeof kind === 'object' && 'Other' in kind) return String(kind.Other || 'Other');
    return 'View';
}

/**
 * Orients the 3D camera (and optional plan section slice) to match an extracted Revit view.
 */
export function applyRvtViewToCamera(
    view: RvtView,
    world: OBC.World,
    model?: THREE.Object3D | null
): boolean {
    const controls = world.camera?.controls as any;
    if (!controls?.setLookAt) return false;

    const kind = typeof view.kind === 'string' ? view.kind : '';
    const isPlan = kind === 'FloorPlan' || kind === 'CeilingPlan' || kind === 'StructuralPlan' || kind === 'AreaPlan';

    if (view.section_box?.active && Array.isArray(view.section_box.origin) && Array.isArray(view.section_box.basis)) {
        const sb = view.section_box;
        const right = new THREE.Vector3(sb.basis[0][0], sb.basis[0][1], sb.basis[0][2]).normalize();
        const up = new THREE.Vector3(sb.basis[1][0], sb.basis[1][1], sb.basis[1][2]).normalize();
        const dir = new THREE.Vector3(sb.basis[2][0], sb.basis[2][1], sb.basis[2][2]).normalize();

        const cx = ((sb.min[0] + sb.max[0]) * 0.5) * FT_TO_M;
        const cy = ((sb.min[1] + sb.max[1]) * 0.5) * FT_TO_M;
        const cz = ((sb.min[2] + sb.max[2]) * 0.5) * FT_TO_M;
        const center = new THREE.Vector3(sb.origin[0] * FT_TO_M, sb.origin[1] * FT_TO_M, sb.origin[2] * FT_TO_M)
            .addScaledVector(right, cx)
            .addScaledVector(up, cy)
            .addScaledVector(dir, cz);

        const halfExtents = {
            x: Math.max(Math.abs(sb.max[0] - sb.min[0]) * 0.5 * FT_TO_M, 0.25),
            y: Math.max(Math.abs(sb.max[1] - sb.min[1]) * 0.5 * FT_TO_M, 0.25),
            z: Math.max(Math.abs(sb.max[2] - sb.min[2]) * 0.5 * FT_TO_M, 0.25)
        };
        const basisMatrix = new THREE.Matrix4().makeBasis(right, up, dir);
        const q = new THREE.Quaternion().setFromRotationMatrix(basisMatrix);

        eventBus.emit('RESTORE_SECTION_BOX_STATE', {
            enabled: true,
            center: { x: center.x, y: center.y, z: center.z },
            halfExtents,
            quaternion: { x: q.x, y: q.y, z: q.z, w: q.w }
        });
    }

    if (view.camera && Array.isArray(view.camera.eye) && Array.isArray(view.camera.forward) && !isPlan) {
        const cam = view.camera;
        const eyeM = new THREE.Vector3(
            (Number(cam.eye[0]) || 0) * FT_TO_M,
            (Number(cam.eye[1]) || 0) * FT_TO_M,
            (Number(cam.eye[2]) || 0) * FT_TO_M
        );
        const forward = new THREE.Vector3(
            Number(cam.forward[0]) || 0,
            Number(cam.forward[1]) || 0,
            Number(cam.forward[2]) || 0
        );
        if (forward.lengthSq() < 1e-6) {
            forward.set(1, -1, -1);
        }
        forward.normalize();

        const up = Array.isArray(cam.up)
            ? new THREE.Vector3(Number(cam.up[0]) || 0, Number(cam.up[1]) || 0, Number(cam.up[2]) || 0)
            : new THREE.Vector3(0, 0, 1);
        if (up.lengthSq() < 1e-6) {
            up.set(0, 0, 1);
        }
        up.normalize();

        const worldCam = world.camera as any;
        if (typeof cam.perspective === 'boolean' && worldCam?.projection?.set) {
            Promise.resolve(worldCam.projection.set(cam.perspective ? 'Perspective' : 'Orthographic')).catch(() => {});
        }
        if (cam.perspective && worldCam?.three && 'fov' in worldCam.three && cam.fov !== undefined) {
            const fovRad = Array.isArray(cam.fov) ? Number(cam.fov[1] ?? cam.fov[0]) : Number(cam.fov);
            if (Number.isFinite(fovRad) && fovRad > 0) {
                const fovDeg = Math.min(110, Math.max(15, (fovRad * 180) / Math.PI));
                worldCam.three.fov = fovDeg;
                worldCam.three.updateProjectionMatrix?.();
            }
        }
        if (worldCam?.three?.up) {
            worldCam.three.up.copy(up);
            controls.updateCameraUp?.();
        }

        let focusDist = 10;
        if (view.crop_box && Array.isArray(view.crop_box.max) && Array.isArray(view.crop_box.min)) {
            const depthM = Math.abs((view.crop_box.max[2] ?? 20) - (view.crop_box.min[2] ?? 0)) * FT_TO_M;
            if (Number.isFinite(depthM) && depthM > 0.5) {
                focusDist = Math.min(Math.max(depthM * 0.4, 4), 60);
            }
        } else if (model) {
            const box = new THREE.Box3().setFromObject(model);
            if (!box.isEmpty()) {
                const size = box.getSize(new THREE.Vector3());
                focusDist = Math.max(Math.max(size.x, size.y, size.z) * 0.4, 4);
            }
        }

        const targetPt = eyeM.clone().addScaledVector(forward, focusDist);
        controls.setLookAt(eyeM.x, eyeM.y, eyeM.z, targetPt.x, targetPt.y, targetPt.z, true);
        return true;
    }

    let target = new THREE.Vector3(0, 0, 0);
    let viewDir = new THREE.Vector3(1, -1, -1).normalize();
    let span = 20;

    if (view.crop_box && Array.isArray(view.crop_box.origin) && Array.isArray(view.crop_box.basis)) {
        const cb = view.crop_box;
        const right = new THREE.Vector3(cb.basis[0][0], cb.basis[0][1], cb.basis[0][2]).normalize();
        const up = new THREE.Vector3(cb.basis[1][0], cb.basis[1][1], cb.basis[1][2]).normalize();
        const dir = new THREE.Vector3(cb.basis[2][0], cb.basis[2][1], cb.basis[2][2]).normalize();

        const cx = ((cb.min[0] + cb.max[0]) * 0.5) * FT_TO_M;
        const cy = ((cb.min[1] + cb.max[1]) * 0.5) * FT_TO_M;
        const cz = ((cb.min[2] + cb.max[2]) * 0.5) * FT_TO_M;

        const originM = new THREE.Vector3(cb.origin[0] * FT_TO_M, cb.origin[1] * FT_TO_M, cb.origin[2] * FT_TO_M);
        target = originM
            .addScaledVector(right, cx)
            .addScaledVector(up, cy)
            .addScaledVector(dir, cz);

        if (dir.lengthSq() > 0.1) {
            viewDir = dir;
        }
        const dx = Math.abs(cb.max[0] - cb.min[0]) * FT_TO_M;
        const dy = Math.abs(cb.max[1] - cb.min[1]) * FT_TO_M;
        span = Math.max(dx, dy, 10);
    } else if (model) {
        const box = new THREE.Box3().setFromObject(model);
        if (!box.isEmpty()) {
            box.getCenter(target);
            const size = box.getSize(new THREE.Vector3());
            span = Math.max(size.x, size.y, size.z, 10);
        }
    }

    if (isPlan) {
        const elevFt = Array.isArray(view.level) && typeof view.level[1] === 'number' ? view.level[1] : undefined;
        const elevM = elevFt !== undefined ? elevFt * FT_TO_M : target.z;
        const cutM = typeof view.cut_offset === 'number' && Number.isFinite(view.cut_offset)
            ? view.cut_offset * FT_TO_M
            : 1.4;
        eventBus.emit('SLICE_STOREY_ELEVATION', {
            name: view.level_name || view.name,
            elevation: elevM,
            offset: cutM,
            flip: kind === 'CeilingPlan'
        });
        const eyeZ = kind === 'CeilingPlan' ? target.z - span * 1.4 : target.z + span * 1.4;
        controls.setLookAt(target.x, target.y - 0.01, eyeZ, target.x, target.y, target.z, true);
        return true;
    }

    const eye = target.clone().addScaledVector(viewDir, -span * 1.35);
    controls.setLookAt(eye.x, eye.y, eye.z, target.x, target.y, target.z, true);
    return true;
}
