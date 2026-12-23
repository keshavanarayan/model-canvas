import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { PeerUser, PeerBroadcastPayload } from './CollaborateTypes';

interface PeerVisual {
  user: PeerUser;
  group: THREE.Group;
  frustumLines: THREE.LineSegments;
  targetPos: THREE.Vector3;
  targetLookAt: THREE.Vector3;
  currentPos: THREE.Vector3;
  currentLookAt: THREE.Vector3;
  cursorGroup: THREE.Group;
  cursorMarker: THREE.Mesh;
  cursorBadgeEl: HTMLDivElement;
  cursorTarget: THREE.Vector3;
  cursorCurrent: THREE.Vector3;
  hasCursor: boolean;
}

export class PeerAvatarRenderer {
  private world: any;
  private containerGroup: THREE.Group;
  private peerMap = new Map<string, PeerVisual>();
  private rafId: number | null = null;

  constructor(world: any) {
    this.world = world;
    this.containerGroup = new THREE.Group();
    this.containerGroup.name = 'Prevue_Peer_Collaborate_Group';
    this.init();
  }

  public init(): void {
    if (!this.containerGroup.parent) {
      this.world.scene.three.add(this.containerGroup);
    }
    if (this.rafId === null) {
      this.startInterpolationLoop();
    }
  }

  public syncPeers(peers: PeerUser[]): void {
    const activeIds = new Set(peers.map(p => p.id));

    for (const [id, visual] of this.peerMap.entries()) {
      if (!activeIds.has(id)) {
        this.containerGroup.remove(visual.group);
        this.containerGroup.remove(visual.cursorGroup);
        visual.group.traverse((c: any) => {
          c.geometry?.dispose();
          c.material?.dispose();
        });
        visual.cursorGroup.traverse((c: any) => {
          c.geometry?.dispose();
          c.material?.dispose();
        });
        this.peerMap.delete(id);
      }
    }

    for (const peer of peers) {
      if (!this.peerMap.has(peer.id)) {
        this.createPeerVisual(peer);
      }
    }
  }

  private createPeerVisual(peer: PeerUser): void {
    const group = new THREE.Group();

    const geom = new THREE.BufferGeometry();
    const vertices = new Float32Array([
      0, 0, 0,  -0.5, -0.3, -1.0,
      0, 0, 0,   0.5, -0.3, -1.0,
      0, 0, 0,   0.5,  0.3, -1.0,
      0, 0, 0,  -0.5,  0.3, -1.0,
      -0.5, -0.3, -1.0,  0.5, -0.3, -1.0,
       0.5, -0.3, -1.0,  0.5,  0.3, -1.0,
       0.5,  0.3, -1.0, -0.5,  0.3, -1.0,
      -0.5,  0.3, -1.0, -0.5, -0.3, -1.0,
    ]);
    geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3));

    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(peer.color),
      transparent: true,
      opacity: 0.85
    });
    const frustum = new THREE.LineSegments(geom, mat);
    group.add(frustum);

    const tagEl = document.createElement('div');
    tagEl.className = 'peer-name-badge';
    tagEl.style.borderColor = peer.color;

    const dotSpan = document.createElement('span');
    dotSpan.className = 'peer-dot';
    dotSpan.style.backgroundColor = peer.color;

    const nameSpan = document.createElement('span');
    nameSpan.textContent = peer.name;

    tagEl.appendChild(dotSpan);
    tagEl.appendChild(nameSpan);

    const css2d = new CSS2DObject(tagEl);
    css2d.position.set(0, 0.4, 0);
    group.add(css2d);

    this.containerGroup.add(group);

    const cursorGroup = new THREE.Group();
    cursorGroup.visible = false;

    const cursorGeom = new THREE.SphereGeometry(0.12, 16, 12);
    const cursorMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(peer.color),
      depthTest: false,
      transparent: true,
      opacity: 0.9
    });
    const cursorMarker = new THREE.Mesh(cursorGeom, cursorMat);
    cursorMarker.renderOrder = 999;
    cursorGroup.add(cursorMarker);

    const cursorBadgeEl = document.createElement('div');
    cursorBadgeEl.className = 'peer-cursor-badge';
    cursorBadgeEl.style.borderColor = peer.color;

    const cursorDot = document.createElement('span');
    cursorDot.className = 'peer-dot';
    cursorDot.style.backgroundColor = peer.color;

    const cursorName = document.createElement('span');
    cursorName.textContent = peer.name;

    cursorBadgeEl.appendChild(cursorDot);
    cursorBadgeEl.appendChild(cursorName);

    const cursorCss2d = new CSS2DObject(cursorBadgeEl);
    cursorCss2d.position.set(0, 0.2, 0);
    cursorGroup.add(cursorCss2d);

    this.containerGroup.add(cursorGroup);

    this.peerMap.set(peer.id, {
      user: peer,
      group,
      frustumLines: frustum,
      targetPos: new THREE.Vector3(),
      targetLookAt: new THREE.Vector3(),
      currentPos: new THREE.Vector3(),
      currentLookAt: new THREE.Vector3(),
      cursorGroup,
      cursorMarker,
      cursorBadgeEl,
      cursorTarget: new THREE.Vector3(),
      cursorCurrent: new THREE.Vector3(),
      hasCursor: false
    });
  }

  public updatePeerTransform(payload: PeerBroadcastPayload): void {
    const visual = this.peerMap.get(payload.userId);
    if (!visual) return;

    visual.targetPos.fromArray(payload.camera.position);
    visual.targetLookAt.fromArray(payload.camera.target);

    if (payload.pointer) {
      if (payload.pointer.hitPoint) {
        visual.cursorTarget.fromArray(payload.pointer.hitPoint);
        if (!visual.hasCursor) {
          visual.cursorCurrent.copy(visual.cursorTarget);
          visual.cursorGroup.position.copy(visual.cursorCurrent);
        }
        visual.hasCursor = true;
        visual.cursorGroup.visible = true;
      } else {
        visual.hasCursor = false;
        visual.cursorGroup.visible = false;
      }

      visual.cursorBadgeEl.classList.toggle('is-clicking', payload.pointer.isClicking);
      const scale = payload.pointer.isClicking ? 1.45 : 1.0;
      visual.cursorMarker.scale.setScalar(scale);
    }
  }

  private startInterpolationLoop(): void {
    const loop = () => {
      for (const visual of this.peerMap.values()) {
        visual.currentPos.lerp(visual.targetPos, 0.2);
        visual.currentLookAt.lerp(visual.targetLookAt, 0.2);

        visual.group.position.copy(visual.currentPos);
        visual.group.lookAt(visual.currentLookAt);

        if (visual.hasCursor) {
          visual.cursorCurrent.lerp(visual.cursorTarget, 0.35);
          visual.cursorGroup.position.copy(visual.cursorCurrent);
        }
      }
      this.rafId = requestAnimationFrame(loop);
    };
    loop();
  }

  public dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.world.scene.three.remove(this.containerGroup);
    this.peerMap.clear();
  }
}
