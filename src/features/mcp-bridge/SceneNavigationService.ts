import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { resolveMeshLayerName } from '../../shared/ModelLayerUtils';

/**
 * SceneNavigationService
 * Handles viewport camera framing and high-resolution viewport snapshots for AI inspection.
 */
export class SceneNavigationService {
  /**
   * Captures the active Three.js WebGL viewport combined with markup overlays,
   * adaptively compressing JPEG quality so the base64 payload stays under the 250 KB Supabase limit.
   */
  public static captureViewportWithMeta(
    world: OBC.World,
    maxWidth: number = 1280
  ): { image: string; width: number; height: number } | null {
    try {
      const worldRenderer = (world as any).renderer;
      const renderer = worldRenderer?.three as THREE.WebGLRenderer | undefined;
      if (worldRenderer && typeof worldRenderer.update === 'function') {
        try {
          worldRenderer.update();
        } catch {
          if (renderer && world.scene?.three && world.camera?.three) {
            renderer.render(world.scene.three, world.camera.three);
          }
        }
      } else if (renderer && world.scene?.three && world.camera?.three) {
        renderer.render(world.scene.three, world.camera.three);
      }
      const webglCanvas = renderer?.domElement;
      if (!webglCanvas) return null;

      const srcWidth = webglCanvas.width || webglCanvas.clientWidth;
      const srcHeight = webglCanvas.height || webglCanvas.clientHeight;
      if (!srcWidth || !srcHeight) return null;

      const markupCanvas = document.getElementById('freeform-markup-canvas') as HTMLCanvasElement | null;
      const MAX_DATA_URL_LEN = 210_000;
      const qualitySteps = [0.82, 0.68, 0.52, 0.38];

      const renderAtWidth = (targetW: number) => {
        const w = Math.min(srcWidth, targetW);
        const h = Math.max(1, Math.round((w / srcWidth) * srcHeight));
        const offCanvas = document.createElement('canvas');
        offCanvas.width = w;
        offCanvas.height = h;
        const offCtx = offCanvas.getContext('2d');
        if (!offCtx) return null;
        offCtx.drawImage(webglCanvas, 0, 0, w, h);
        if (markupCanvas && markupCanvas.width > 0 && markupCanvas.height > 0) {
          offCtx.drawImage(markupCanvas, 0, 0, w, h);
        }
        return { offCanvas, width: w, height: h };
      };

      let rendered = renderAtWidth(maxWidth);
      if (!rendered) return null;

      for (const q of qualitySteps) {
        const image = rendered.offCanvas.toDataURL('image/jpeg', q);
        if (image.length <= MAX_DATA_URL_LEN) {
          return { image, width: rendered.width, height: rendered.height };
        }
      }

      // Final fallback: downscale 25% and encode at moderate quality
      rendered = renderAtWidth(Math.round(rendered.width * 0.75));
      if (!rendered) return null;
      return {
        image: rendered.offCanvas.toDataURL('image/jpeg', 0.55),
        width: rendered.width,
        height: rendered.height,
      };
    } catch (e) {
      console.warn('[SceneNavigationService] Viewport capture error:', e);
      return null;
    }
  }

  /**
   * Captures the active Three.js WebGL viewport combined with markup overlays.
   */
  public static captureViewportSnapshot(world: OBC.World): string | null {
    return this.captureViewportWithMeta(world)?.image ?? null;
  }

  /**
   * Navigates the camera to specific coordinates, named layer bounds, or the entire active model.
   */
  public static focusCamera(
    world: OBC.World,
    activeModelData: { model?: THREE.Object3D } | null,
    coordinates?: number[],
    layerName?: string,
    distance?: number
  ): boolean {
    const controls = world.camera?.controls as any;
    if (!controls?.setLookAt) return false;

    const target = new THREE.Vector3();
    let found = false;

    if (coordinates && coordinates.length >= 3) {
      target.set(coordinates[0], coordinates[1], coordinates[2]);
      found = true;
    } else if (layerName) {
      let layerMatch: (value: string) => boolean;
      try {
        const re = new RegExp(layerName, 'i');
        layerMatch = (v: string) => re.test(v);
      } catch {
        const lower = layerName.toLowerCase();
        layerMatch = (v: string) => v.toLowerCase().includes(lower);
      }
      const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
      const box = new THREE.Box3();
      let meshCount = 0;
      world.meshes?.forEach((m: THREE.Mesh) => {
        const resolvedLayer = resolveMeshLayerName(m, rawLayers);
        if ((resolvedLayer && layerMatch(resolvedLayer)) || layerMatch(m.name || '')) {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          if (m.geometry.boundingBox) {
            const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
            box.union(b);
            meshCount++;
          }
        }
      });
      if (meshCount > 0) {
        box.getCenter(target);
        found = true;
      }
    }

    if (!found && activeModelData?.model) {
      new THREE.Box3().setFromObject(activeModelData.model).getCenter(target);
      found = true;
    }

    if (found) {
      const d = distance || 15;
      const camPos = target.clone().add(new THREE.Vector3(d, d, d));
      controls.setLookAt(camPos.x, camPos.y, camPos.z, target.x, target.y, target.z, true);
      return true;
    }
    return false;
  }

  /**
   * Moves the camera to a standard AEC Z-Up viewpoint (+Z Up, +Y North, +X East).
   */
  public static setStandardView(
    world: OBC.World,
    activeModelData: { model?: THREE.Object3D } | null,
    viewName: string
  ): boolean {
    const controls = world.camera?.controls as any;
    if (!controls?.setLookAt) return false;

    const box = new THREE.Box3();
    if (activeModelData?.model) {
      activeModelData.model.updateWorldMatrix(true, true);
      box.setFromObject(activeModelData.model);
    }
    if (box.isEmpty()) {
      world.meshes?.forEach((m: THREE.Mesh) => {
        if (!m.geometry?.boundingBox) m.geometry?.computeBoundingBox();
        if (m.geometry?.boundingBox) {
          box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld));
        }
      });
    }

    const center = new THREE.Vector3(0, 0, 0);
    const size = new THREE.Vector3(20, 20, 20);
    if (!box.isEmpty()) {
      box.getCenter(center);
      box.getSize(size);
    }
    const dist = Math.max(size.length() * 1.15, 10);

    const view = String(viewName || '').toLowerCase().trim();
    const dirMap: Record<string, [number, number, number]> = {
      top: [0, -0.001, 1],
      plan: [0, -0.001, 1],
      bottom: [0, 0.001, -1],
      front: [0, -1, 0],
      south: [0, -1, 0],
      back: [0, 1, 0],
      north: [0, 1, 0],
      left: [-1, 0, 0],
      west: [-1, 0, 0],
      right: [1, 0, 0],
      east: [1, 0, 0],
      iso: [1, -1, 1],
      isometric: [1, -1, 1],
      perspective: [1, -1, 0.85],
    };
    const rawDir = dirMap[view];
    if (!rawDir) return false;

    const dir = new THREE.Vector3(rawDir[0], rawDir[1], rawDir[2]).normalize();
    const eye = center.clone().add(dir.multiplyScalar(dist));
    controls.setLookAt(eye.x, eye.y, eye.z, center.x, center.y, center.z, true);
    return true;
  }
}
