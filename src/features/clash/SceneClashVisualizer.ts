import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { ClashDetectionService } from './ClashDetectionService';
import { CLASH_MARKER_COLOR } from '../../shared/Constants';
import { eventBus, showToast } from '../../shared/EventBus';

/**
 * SceneClashVisualizer
 * Manages 3D clash marker spheres, mesh ghosting materials, and element isolation.
 * Shared canonical visualizer used by both browser UI and MCP AI agent requests without code duplication.
 */
export class SceneClashVisualizer {
  private world: OBC.World;
  private clashMarkers: THREE.Mesh[] = [];
  private preIsolationVisibility = new Map<THREE.Mesh, boolean>();
  private preIsolationMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private clashGhostEnabled = false;
  private lastIsolatedUuids: Set<string> | null = null;
  private lastMarkerRadius: number = 0.1;
  private hasClashSectionBox = false;

  private clashGhostMaterial = new THREE.MeshStandardMaterial({
    color: 0x9ca3af,
    transparent: true,
    opacity: 0.22,
    roughness: 0.4,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  private isFinitePoint(pt: unknown): pt is [number, number, number] {
    return Array.isArray(pt) && pt.length >= 3 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(pt[2]);
  }

  private focusCameraOnPoint(pt: unknown, multiplier: number, fallbackUuids?: Set<string>) {
    const controls = this.world.camera?.controls as any;
    if (!controls) return;
    controls.enabled = true;

    const pairBox = new THREE.Box3();
    if (fallbackUuids && fallbackUuids.size > 0) {
      this.world.meshes.forEach((m: THREE.Mesh) => {
        if (fallbackUuids.has(m.uuid)) {
          pairBox.expandByObject(m);
        }
      });
    }

    const fitBox = new THREE.Box3();
    if (this.isFinitePoint(pt)) {
      const center = new THREE.Vector3(pt[0], pt[1], pt[2]);
      let pairDim = 0;
      if (!pairBox.isEmpty()) {
        const pairSize = new THREE.Vector3();
        pairBox.getSize(pairSize);
        pairDim = Math.max(pairSize.x, pairSize.y, pairSize.z);
      }
      const halfExtent = pairDim > 0
        ? Math.max(1.5, Math.min(pairDim * 0.35, 8))
        : Math.max(1.5, this.lastMarkerRadius * multiplier);
      fitBox.setFromCenterAndSize(center, new THREE.Vector3(halfExtent * 2, halfExtent * 2, halfExtent * 2));
    } else if (!pairBox.isEmpty()) {
      fitBox.copy(pairBox);
    }

    if (fitBox.isEmpty()) return;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    fitBox.getCenter(center);
    fitBox.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.1);

    const threeCamera = this.world.camera.three as any;
    if (threeCamera?.isPerspectiveCamera) {
      threeCamera.near = Math.max(0.01, maxDim / 5000);
      threeCamera.far = Math.max(2000, maxDim * 50);
      threeCamera.updateProjectionMatrix();
    }

    if (typeof controls.fitToBox === 'function') {
      if (typeof controls.setOrbitPoint === 'function') {
        controls.setOrbitPoint(center.x, center.y, center.z);
      }
      controls.fitToBox(fitBox, true, {
        paddingLeft: 0.15,
        paddingRight: 0.15,
        paddingTop: 0.15,
        paddingBottom: 0.15,
      });
      if (typeof controls.update === 'function') {
        controls.update(0);
      }
    } else if (typeof controls.setLookAt === 'function') {
      const dist = Math.max(0.8, maxDim * 1.5);
      const camPos = center.clone().add(new THREE.Vector3(dist, dist, dist));
      controls.setLookAt(camPos.x, camPos.y, camPos.z, center.x, center.y, center.z, true);
    }

    this.requestRendererUpdate();
  }

  private requestRendererUpdate() {
    const r = this.world.renderer as any;
    if (r && typeof r.update === 'function') {
      r.update();
    }
  }

  constructor(world: OBC.World) {
    this.world = world;
  }

  /**
   * Computes live mesh collisions using ClashDetectionService.
   */
  public computeLiveMeshClashes(
    activeModelData: { model?: THREE.Object3D } | null,
    sourceLayerPattern?: string,
    targetLayerPattern?: string,
    maxClashes: number = Infinity,
    betweenModelsOnly: boolean = false,
    tolerance: number = 0
  ) {
    const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
    return ClashDetectionService.detectClashes(this.world, {
      sourceLayerPattern,
      targetLayerPattern,
      maxClashes,
      betweenModelsOnly,
      tolerance,
      rawLayers,
    });
  }

  /**
   * Asynchronously computes live mesh collisions using background Web Worker.
   */
  public async computeLiveMeshClashesAsync(
    activeModelData: { model?: THREE.Object3D } | null,
    sourceLayerPattern?: string,
    targetLayerPattern?: string,
    maxClashes: number = Infinity,
    betweenModelsOnly: boolean = false,
    tolerance: number = 0,
    onProgress?: (pct: number, count: number) => void
  ) {
    const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
    return ClashDetectionService.detectClashesAsync(this.world, {
      sourceLayerPattern,
      targetLayerPattern,
      maxClashes,
      betweenModelsOnly,
      tolerance,
      rawLayers,
    }, onProgress);
  }

  /**
   * Highlights collisions with 3D sphere markers and navigates the camera to the first clash point.
   */
  public highlightClashes(
    activeModelData: { model?: THREE.Object3D } | null,
    data: {
      clashes?: any[];
      summary?: string;
      sourceLayerPattern?: string;
      targetLayerPattern?: string;
      tolerance?: number;
      totalClashes?: number;
    }
  ) {
    const { clashes, summary, sourceLayerPattern, targetLayerPattern, tolerance } = data;

    // Clear previous markers
    this.clearMarkers();

    let finalClashes = clashes || [];
    if (sourceLayerPattern && targetLayerPattern) {
      finalClashes = this.computeLiveMeshClashes(
        activeModelData,
        sourceLayerPattern,
        targetLayerPattern,
        Infinity,
        false,
        typeof tolerance === 'number' ? tolerance : 0
      );
    }

    if (finalClashes && finalClashes.length > 0) {
      const modelBox = new THREE.Box3();
      if (activeModelData?.model) {
        modelBox.setFromObject(activeModelData.model);
      } else {
        this.world.meshes.forEach((m: THREE.Mesh) => {
          modelBox.expandByObject(m);
        });
      }
      const boxSize = new THREE.Vector3();
      if (!modelBox.isEmpty()) {
        modelBox.getSize(boxSize);
      }
      const maxDim = Math.max(boxSize.x, boxSize.y, boxSize.z);
      const markerRadius = maxDim > 0 && Number.isFinite(maxDim)
        ? Math.max(0.005, maxDim * 0.001)
        : 0.05;
      this.lastMarkerRadius = markerRadius;

      const sphereGeo = new THREE.SphereGeometry(markerRadius, 16, 16);
      const sphereMat = new THREE.MeshBasicMaterial({ color: CLASH_MARKER_COLOR, wireframe: true });

      finalClashes.forEach((clash: any) => {
        if (!this.isFinitePoint(clash.clashPoint)) return;
        const marker = new THREE.Mesh(sphereGeo, sphereMat);
        marker.name = 'Prevue-ClashMarkerHelper';
        marker.userData = { isHelper: true, isGizmo: true, isClashMarker: true };
        marker.position.set(clash.clashPoint[0], clash.clashPoint[1], clash.clashPoint[2]);
        this.world.scene.three.add(marker);
        this.clashMarkers.push(marker);
      });

      // Navigate to first clash
      const first = finalClashes[0];
      const firstUuids = new Set<string>();
      if (first.elementA?.uuid) firstUuids.add(first.elementA.uuid);
      if (first.elementB?.uuid) firstUuids.add(first.elementB.uuid);
      this.focusCameraOnPoint(first.clashPoint, 30, firstUuids);
    }

    eventBus.emit('CLASHES_RENDER_LIST', { clashes: finalClashes });
    showToast(summary || `${finalClashes.length} Clashes Highlighted`, finalClashes.length > 0 ? 'warning' : 'success');
  }

  /**
   * Applies isolation and ghosting to target mesh UUIDs.
   */
  public applyClashIsolation(targetUuids: Set<string>) {
    this.lastIsolatedUuids = targetUuids;
    if (this.preIsolationVisibility.size === 0) {
      this.world.meshes.forEach((m: THREE.Mesh) => {
        this.preIsolationVisibility.set(m, m.visible);
        this.preIsolationMaterials.set(m, m.material);
      });
    }

    this.world.meshes.forEach((m: THREE.Mesh) => {
      const isClashing = targetUuids.has(m.uuid);
      if (isClashing) {
        m.visible = true;
        const orig = this.preIsolationMaterials.get(m);
        if (orig) m.material = orig;
      } else {
        const isLineOrAnnotation =
          Boolean((m as any).isLine) ||
          Boolean(m.userData?.isModelLine) ||
          Boolean(m.userData?.isGridLine) ||
          Boolean(m.userData?.isFilledRegion);
        const wasVisible = this.preIsolationVisibility.get(m) ?? true;

        if (this.clashGhostEnabled && wasVisible && !isLineOrAnnotation) {
          m.visible = true;
          m.material = this.clashGhostMaterial;
        } else {
          m.visible = false;
          const orig = this.preIsolationMaterials.get(m);
          if (orig) m.material = orig;
        }
      }
    });
    this.requestRendererUpdate();
  }

  /**
   * Restores cached original mesh materials and visibility.
   */
  public restoreClashMaterialsAndVisibility() {
    if (this.preIsolationMaterials.size > 0) {
      this.preIsolationMaterials.forEach((origMat, mesh) => {
        mesh.material = origMat;
      });
      this.preIsolationMaterials.clear();
    }
    if (this.preIsolationVisibility.size > 0) {
      this.preIsolationVisibility.forEach((vis, mesh) => {
        mesh.visible = vis;
      });
      this.preIsolationVisibility.clear();
    }
    this.lastIsolatedUuids = null;
    if (this.hasClashSectionBox) {
      this.hasClashSectionBox = false;
      eventBus.emit('CLEAR_CLIPPING_PLANES');
    }
    this.requestRendererUpdate();
  }

  private applyClashSectionBox(center: THREE.Vector3, halfExtents: THREE.Vector3) {
    this.hasClashSectionBox = true;
    eventBus.emit('RESTORE_SECTION_BOX_STATE', {
      enabled: true,
      center: { x: center.x, y: center.y, z: center.z },
      halfExtents: { x: halfExtents.x, y: halfExtents.y, z: halfExtents.z },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      bounds: {
        min: { x: center.x - halfExtents.x, y: center.y - halfExtents.y, z: center.z - halfExtents.z },
        max: { x: center.x + halfExtents.x, y: center.y + halfExtents.y, z: center.z + halfExtents.z },
      },
      invertedAxes: { x: false, y: false, z: false },
    });
  }

  public isolateClash(clash: any) {
    if (!clash) return;
    const targetUuids = new Set<string>();
    if (clash.elementA?.uuid) targetUuids.add(clash.elementA.uuid);
    if (clash.elementB?.uuid) targetUuids.add(clash.elementB.uuid);

    this.applyClashIsolation(targetUuids);

    if (this.isFinitePoint(clash.clashPoint)) {
      const [cx, cy, cz] = clash.clashPoint;
      const pairBox = new THREE.Box3();
      this.world.meshes.forEach((m: THREE.Mesh) => {
        if (targetUuids.has(m.uuid)) {
          pairBox.expandByObject(m);
        }
      });
      let pairDim = 0;
      if (!pairBox.isEmpty()) {
        const pairSize = new THREE.Vector3();
        pairBox.getSize(pairSize);
        pairDim = Math.max(pairSize.x, pairSize.y, pairSize.z);
      }
      const halfExtent = pairDim > 0
        ? Math.max(1.5, Math.min(pairDim * 0.25, 4.0))
        : 2.0;

      this.applyClashSectionBox(
        new THREE.Vector3(cx, cy, cz),
        new THREE.Vector3(halfExtent, halfExtent, halfExtent)
      );
    }

    this.focusCameraOnPoint(clash.clashPoint, 16, targetUuids);
    showToast(this.clashGhostEnabled ? 'Isolated clash with section box' : 'Isolated colliding elements with section box', 'info');
  }

  public isolateAllClashes(clashes: any[]) {
    if (!clashes || clashes.length === 0) return;
    const targetUuids = new Set<string>();
    const pointsBox = new THREE.Box3();
    clashes.forEach((c) => {
      if (c.elementA?.uuid) targetUuids.add(c.elementA.uuid);
      if (c.elementB?.uuid) targetUuids.add(c.elementB.uuid);
      if (this.isFinitePoint(c.clashPoint)) {
        pointsBox.expandByPoint(new THREE.Vector3(c.clashPoint[0], c.clashPoint[1], c.clashPoint[2]));
      }
    });

    this.applyClashIsolation(targetUuids);

    if (!pointsBox.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      pointsBox.getCenter(center);
      pointsBox.getSize(size);
      const halfExtents = new THREE.Vector3(
        Math.max(1.5, size.x * 0.5 + 1.5),
        Math.max(1.5, size.y * 0.5 + 1.5),
        Math.max(1.5, size.z * 0.5 + 1.5)
      );
      this.applyClashSectionBox(center, halfExtents);
    }

    showToast(this.clashGhostEnabled ? `Isolated ${targetUuids.size} elements with ghosted context` : `Isolated all ${targetUuids.size} clashing elements with section box`, 'info');
  }

  public toggleGhost(enabled: boolean) {
    this.clashGhostEnabled = enabled;
    if (this.lastIsolatedUuids) {
      this.applyClashIsolation(this.lastIsolatedUuids);
    }
  }

  public clearMarkers() {
    this.clashMarkers.forEach((m) => {
      this.world.scene.three.remove(m);
      m.geometry?.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
      else m.material?.dispose();
    });
    this.clashMarkers.length = 0;
  }

  public clearAll() {
    this.clearMarkers();
    this.restoreClashMaterialsAndVisibility();
    this.clashGhostEnabled = false;
  }

  public dispose() {
    this.clearAll();
    this.clashGhostMaterial.dispose();
  }
}
