import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { SelectionManager } from './SelectionManager';
import { eventBus, showToast } from '../../shared/EventBus';
import { ViewportManager } from '../viewports/ViewportManager';

/**
 * MarqueeSelectionController
 * Manages 2D marquee box dragging (Shift + Left Drag / Ctrl + Left Drag).
 * Fast Proxy Bounding Box Mode: tests model meshes against the selection frustum
 * using precalculated bounding boxes (Box3.intersectsBox) instead of scanning vertices.
 */
export class MarqueeSelectionController {
  private world: OBC.World;
  private container: HTMLElement;
  private selectionManager: SelectionManager;
  private marqueeEl: HTMLElement;

  private isDragging = false;
  private startClientX = 0;
  private startClientY = 0;

  constructor(world: OBC.World, container: HTMLElement, selectionManager: SelectionManager) {
    this.world = world;
    this.container = container;
    this.selectionManager = selectionManager;

    this.marqueeEl = this.createMarqueeElement();
    this.bindEvents();
  }

  private createMarqueeElement(): HTMLElement {
    let el = document.getElementById('selection-marquee');
    if (!el) {
      el = document.createElement('div');
      el.id = 'selection-marquee';
      el.className = 'selection-marquee hidden';
      this.container.appendChild(el);
    }
    return el;
  }

  private bindEvents() {
    this.container.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  public dispose() {
    this.container.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.marqueeEl.remove();
  }

  private onPointerDown = (e: PointerEvent) => {
    // Only trigger on Left Click with Shift (or Ctrl / Meta)
    if (e.button !== 0 || (!e.shiftKey && !e.ctrlKey && !e.metaKey)) return;

    this.isDragging = true;
    this.startClientX = e.clientX;
    this.startClientY = e.clientY;

    // Temporarily pause camera controls during box drag
    const controls = (this.world.camera?.controls as any);
    if (controls) {
      controls.enabled = false;
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.isDragging) return;

    const minX = Math.min(this.startClientX, e.clientX);
    const maxX = Math.max(this.startClientX, e.clientX);
    const minY = Math.min(this.startClientY, e.clientY);
    const maxY = Math.max(this.startClientY, e.clientY);

    const width = maxX - minX;
    const height = maxY - minY;

    if (width > 4 || height > 4) {
      const rect = this.container.getBoundingClientRect();
      this.marqueeEl.style.left = `${minX - rect.left}px`;
      this.marqueeEl.style.top = `${minY - rect.top}px`;
      this.marqueeEl.style.width = `${width}px`;
      this.marqueeEl.style.height = `${height}px`;
      this.marqueeEl.classList.remove('hidden');
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.isDragging) return;
    this.isDragging = false;

    // Re-enable camera controls
    const controls = (this.world.camera?.controls as any);
    if (controls) {
      controls.enabled = true;
    }

    this.marqueeEl.classList.add('hidden');

    const minX = Math.min(this.startClientX, e.clientX);
    const maxX = Math.max(this.startClientX, e.clientX);
    const minY = Math.min(this.startClientY, e.clientY);
    const maxY = Math.max(this.startClientY, e.clientY);

    const width = maxX - minX;
    const height = maxY - minY;

    // Minimum drag threshold to distinguish from a simple click
    if (width < 6 && height < 6) return;

    this.performSelection(minX, maxX, minY, maxY, e.shiftKey || e.ctrlKey || e.metaKey);
  };

  /**
   * Constructs a 6-plane selection frustum from 2D screen NDC coordinates.
   */
  private updateFrustumFromNDC(startPoint: THREE.Vector3, endPoint: THREE.Vector3, frustum: THREE.Frustum, camera: THREE.Camera): void {
    const minX = Math.min(startPoint.x, endPoint.x);
    let maxX = Math.max(startPoint.x, endPoint.x);
    let minY = Math.min(startPoint.y, endPoint.y);
    const maxY = Math.max(startPoint.y, endPoint.y);

    if (minX === maxX) maxX += 1e-4;
    if (minY === maxY) minY += 1e-4;

    camera.updateMatrixWorld();

    if ((camera as any).isPerspectiveCamera) {
      const pCam = camera as THREE.PerspectiveCamera;
      const nearPos = new THREE.Vector3().setFromMatrixPosition(pCam.matrixWorld);

      // Unproject the 4 corner points on near plane
      const tl = new THREE.Vector3(minX, maxY, 0).unproject(pCam);
      const tr = new THREE.Vector3(maxX, maxY, 0).unproject(pCam);
      const br = new THREE.Vector3(maxX, minY, 0).unproject(pCam);
      const bl = new THREE.Vector3(minX, minY, 0).unproject(pCam);

      const deep = 10000;
      const farTL = tl.clone().sub(nearPos).normalize().multiplyScalar(deep).add(nearPos);
      const farTR = tr.clone().sub(nearPos).normalize().multiplyScalar(deep).add(nearPos);
      const farBR = br.clone().sub(nearPos).normalize().multiplyScalar(deep).add(nearPos);

      const planes = frustum.planes;
      planes[0].setFromCoplanarPoints(nearPos, tl, tr);
      planes[1].setFromCoplanarPoints(nearPos, tr, br);
      planes[2].setFromCoplanarPoints(br, bl, nearPos);
      planes[3].setFromCoplanarPoints(bl, tl, nearPos);
      planes[4].setFromCoplanarPoints(tr, br, bl);
      planes[5].setFromCoplanarPoints(farBR, farTR, farTL);
      planes[5].normal.multiplyScalar(-1);
    } else if ((camera as any).isOrthographicCamera) {
      const oCam = camera as THREE.OrthographicCamera;

      const tlNear = new THREE.Vector3(minX, maxY, -1).unproject(oCam);
      const trNear = new THREE.Vector3(maxX, maxY, -1).unproject(oCam);
      const brNear = new THREE.Vector3(maxX, minY, -1).unproject(oCam);
      const blNear = new THREE.Vector3(minX, minY, -1).unproject(oCam);

      const tlFar = new THREE.Vector3(minX, maxY, 1).unproject(oCam);
      const trFar = new THREE.Vector3(maxX, maxY, 1).unproject(oCam);
      const brFar = new THREE.Vector3(maxX, minY, 1).unproject(oCam);
      const blFar = new THREE.Vector3(minX, minY, 1).unproject(oCam);

      const planes = frustum.planes;
      planes[0].setFromCoplanarPoints(tlNear, tlFar, trFar);
      planes[1].setFromCoplanarPoints(trNear, trFar, brFar);
      planes[2].setFromCoplanarPoints(brFar, blFar, blNear);
      planes[3].setFromCoplanarPoints(blFar, tlFar, tlNear);
      planes[4].setFromCoplanarPoints(trNear, brNear, blNear);
      planes[5].setFromCoplanarPoints(brFar, trFar, tlFar);
      planes[5].normal.multiplyScalar(-1);
    }
  }

  private performSelection(minX: number, maxX: number, minY: number, maxY: number, multiSelect: boolean) {
    const vm = ViewportManager.getInstance();
    let camera: THREE.Camera = this.world.camera.three;
    const startNDC = new THREE.Vector3();
    const endNDC = new THREE.Vector3();

    if (vm) {
      const targetStart = vm.resolvePointerTarget({ clientX: minX, clientY: minY });
      const targetEnd = vm.resolvePointerTarget({ clientX: maxX, clientY: maxY });
      camera = targetStart.camera;
      startNDC.set(targetStart.ndc.x, targetStart.ndc.y, 0.5);
      endNDC.set(targetEnd.ndc.x, targetEnd.ndc.y, 0.5);
    } else {
      const rect = this.container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      startNDC.set(
        ((minX - rect.left) / rect.width) * 2 - 1,
        -((minY - rect.top) / rect.height) * 2 + 1,
        0.5
      );
      endNDC.set(
        ((maxX - rect.left) / rect.width) * 2 - 1,
        -((maxY - rect.top) / rect.height) * 2 + 1,
        0.5
      );
    }

    if (!camera) return;

    const frustum = new THREE.Frustum();
    this.updateFrustumFromNDC(startNDC, endNDC, frustum, camera);

    const validMeshes: THREE.Mesh[] = [];
    const scratchBox = new THREE.Box3();

    // Fast Proxy Bounding Box Intersection:
    // Tests visible candidate meshes using their precomputed bounding box.
    // Zero vertex scanning, zero main-thread freeze.
    const allMeshes = this.world.meshes;
    if (allMeshes) {
      for (const obj of allMeshes) {
        if (!(obj instanceof THREE.Mesh) || (!obj.visible && !obj.userData._wasVisibleBeforeOrbit)) continue;
        const geo = obj.geometry;
        if (!geo) continue;

        if (!geo.boundingBox) {
          geo.computeBoundingBox();
        }
        if (!geo.boundingBox) continue;

        scratchBox.copy(geo.boundingBox).applyMatrix4(obj.matrixWorld);
        if (frustum.intersectsBox(scratchBox)) {
          validMeshes.push(obj);
        }
      }
    }

    if (validMeshes.length > 0) {
      this.selectionManager.selectBatch(validMeshes, multiSelect);

      const allSelected = Array.from(this.selectionManager.selectedMeshes);
      eventBus.emit('SELECT_MESHES', { meshes: allSelected, multiSelect: false, isAlreadySelected: true });
      showToast(`Selected ${validMeshes.length} elements (fast proxy mode)`, 'info');
    } else {
      showToast('No elements inside selection box', 'info');
    }
  }
}
