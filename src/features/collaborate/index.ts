import * as THREE from 'three';
import { type Feature, type FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import { CollaborateService } from './CollaborateService';
import { PeerAvatarRenderer } from './PeerAvatarRenderer';
import { CollaborateUI } from './CollaborateUI';
import './collaborate.css';

export const CollaborateFeature: Feature = {
  id: 'collaborate',

  init: (context: FeatureContext) => {
    const { world, container } = context;
    const service = new CollaborateService();
    const renderer = new PeerAvatarRenderer(world);
    const ui = new CollaborateUI(service);
    let isProjectActive = false;

    const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
      if (data?.project?.id) {
        isProjectActive = true;
        renderer.init();
        ui.init();
        service.init(data.project.id);
      }
    });

    const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', () => {
      isProjectActive = false;
      service.dispose();
      renderer.dispose();
      ui.clear();
    });

    const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
      isProjectActive = false;
      service.dispose();
      renderer.dispose();
      ui.clear();
    });

    const unsubPeers = eventBus.on('COLLABORATE_PEERS_UPDATED', (peers: any) => {
      renderer.syncPeers(peers);
      ui.syncPeers(peers);
    });

    const unsubTransform = eventBus.on('COLLABORATE_TRANSFORM_RECEIVED', (payload: any) => {
      renderer.updatePeerTransform(payload);
    });

    const controls = world.camera?.controls as any;
    const targetVec = new THREE.Vector3();
    const getCameraState = () => {
      const threeCam = world.camera.three as any;
      if (controls) {
        controls.getTarget(targetVec);
      } else {
        targetVec.set(0, 0, 0);
      }
      return {
        position: [threeCam.position.x, threeCam.position.y, threeCam.position.z] as [number, number, number],
        target: [targetVec.x, targetVec.y, targetVec.z] as [number, number, number],
        fov: threeCam.fov || 50,
        isOrtho: Boolean(threeCam.isOrthographicCamera)
      };
    };

    if (controls) {
      controls.addEventListener('update', () => {
        service.broadcastCamera(getCameraState());
      });

      // Stop following when the local user manually navigates camera
      controls.addEventListener('controlstart', () => {
        if (service.getFollowing()) {
          service.setFollowing(null);
        }
      });
    }

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let isClicking = false;
    let lastHitPoint: [number, number, number] | null = null;

    const updatePointer = (e: PointerEvent, clicking: boolean) => {
      if (!isProjectActive) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(ndc, world.camera.three);
      const targets = world.scene.three.children.filter(
        (obj: THREE.Object3D) =>
          obj.visible &&
          obj.name !== 'Prevue_Peer_Collaborate_Group' &&
          obj.name !== 'Prevue-GroundShadowReceiver'
      );
      const hits = raycaster.intersectObjects(targets, true).filter(
        (h) => (h.object as THREE.Mesh).isMesh && h.object.visible
      );

      lastHitPoint = hits.length > 0
        ? [hits[0].point.x, hits[0].point.y, hits[0].point.z]
        : null;

      service.broadcastPointer({ hitPoint: lastHitPoint, isClicking: clicking }, getCameraState());
    };

    const onPointerMove = (e: PointerEvent) => updatePointer(e, isClicking);
    const onPointerDown = (e: PointerEvent) => {
      isClicking = true;
      updatePointer(e, true);
    };
    const onPointerUp = (e: PointerEvent) => {
      isClicking = false;
      updatePointer(e, false);
    };
    const onPointerLeave = () => {
      isClicking = false;
      lastHitPoint = null;
      if (isProjectActive) {
        service.broadcastPointer({ hitPoint: null, isClicking: false }, getCameraState());
      }
    };

    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointerleave', onPointerLeave);

    let isFirstFollow = true;
    const unsubFollow = eventBus.on('COLLABORATE_FOLLOW_CAMERA', (cam: any) => {
      if (!controls || !cam) return;
      const smooth = isFirstFollow;
      isFirstFollow = false;
      controls.setLookAt(
        cam.position[0], cam.position[1], cam.position[2],
        cam.target[0], cam.target[1], cam.target[2],
        smooth
      );
    });

    const unsubFollowingChanged = eventBus.on('COLLABORATE_FOLLOWING_CHANGED', (userId: any) => {
      isFirstFollow = true;
      ui.updateFollowing(userId);
    });

    return () => {
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointerleave', onPointerLeave);
      unsubLoaded();
      unsubUnloaded();
      unsubHome();
      unsubPeers();
      unsubTransform();
      unsubFollow();
      unsubFollowingChanged();
      service.dispose();
      renderer.dispose();
      ui.clear();
    };
  }
};

export { CollaborateFeature as PresenceFeature };
