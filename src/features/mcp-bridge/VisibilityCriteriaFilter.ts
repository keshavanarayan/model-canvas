import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { SpatialZoneService } from '../qto/SpatialZoneService';
import { showToast } from '../../shared/EventBus';
import { resolveMeshLayerName } from '../../shared/ModelLayerUtils';

function compileSafeMatcher(pattern: string): (value: string) => boolean {
  try {
    const re = new RegExp(pattern, 'i');
    return (value: string) => re.test(value);
  } catch {
    const lower = pattern.toLowerCase();
    return (value: string) => value.toLowerCase().includes(lower);
  }
}

function disposeGhostMaterial(mat: THREE.Material | THREE.Material[]) {
  if (Array.isArray(mat)) {
    mat.forEach((m) => m?.dispose?.());
  } else {
    mat?.dispose?.();
  }
}

/**
 * VisibilityCriteriaFilter
 * Applies BIM attribute, material, elevation, layer pattern, and 3D spatial zone filtering to scene meshes.
 */
export class VisibilityCriteriaFilter {
  public static apply(
    world: OBC.World,
    activeModelData: { model?: THREE.Object3D } | null,
    data: {
      action: 'isolate' | 'hide' | 'show' | 'ghost';
      matchingObjectIds?: string[];
      criteria?: any;
      layerPatterns?: string[];
      materials?: string[];
      minElevation?: number;
      maxElevation?: number;
      userAttributes?: Record<string, string>;
      spatialZone?: any;
      storey?: string;
      storeyPattern?: string;
      summary?: string;
    }
  ): { matchedCount: number; totalCount: number } {
    const { action, matchingObjectIds, summary } = data;
    // MCP tools send filter fields at the top level (layerPatterns, materials, etc.);
    // legacy callers may nest them inside `data.criteria`.
    const criteria = data.criteria ?? (
      data.layerPatterns ||
      data.materials ||
      data.minElevation !== undefined ||
      data.maxElevation !== undefined ||
      data.userAttributes ||
      data.spatialZone ||
      data.storey ||
      data.storeyPattern
        ? data
        : null
    );
    const matchingSet = matchingObjectIds ? new Set<string>(matchingObjectIds) : null;
    const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
    const layerMatchers = Array.isArray(criteria?.layerPatterns)
      ? criteria.layerPatterns.map((p: string) => compileSafeMatcher(p))
      : [];
    const storeyMatcher = (criteria?.storey || criteria?.storeyPattern)
      ? compileSafeMatcher(criteria.storeyPattern || criteria.storey)
      : null;
    const tempBox = new THREE.Box3();
    let matchedCount = 0;
    let totalCount = 0;

    world.meshes.forEach((mesh: THREE.Mesh) => {
      totalCount++;
      let isMatch = true;

      if (matchingSet) {
        const attrs = mesh.userData?.attributes;
        const meshId = (mesh.userData as any)?.id || mesh.name || mesh.uuid;
        const nativeId = attrs?.id || (mesh.userData as any)?.expressId || (mesh.userData as any)?.globalId || attrs?.globalId;
        isMatch = matchingSet.has(meshId) || (nativeId !== undefined && matchingSet.has(String(nativeId)));
      } else if (criteria) {
        const attrs = mesh.userData?.attributes;
        const layerName = resolveMeshLayerName(mesh, rawLayers);

        // 1. Layer patterns
        if (layerMatchers.length > 0) {
          const match = layerMatchers.some((fn: (v: string) => boolean) =>
            fn(layerName) || fn(mesh.name || '')
          );
          if (!match) isMatch = false;
        }

        // 2. Materials
        if (isMatch && criteria.materials && criteria.materials.length > 0) {
          let matNames: string[] = [];
          if (mesh.material) {
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            matNames = mats.map((m) => m.name || '').filter(Boolean);
          }
          const match = criteria.materials.some((m: string) =>
            matNames.some((name) => name.toLowerCase().includes(m.toLowerCase()))
          );
          if (!match) isMatch = false;
        }

        // 3. Elevation (world-space bounding box via matrixWorld)
        if (isMatch && (criteria.minElevation !== undefined || criteria.maxElevation !== undefined)) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const bbox = mesh.geometry.boundingBox;
          if (bbox) {
            tempBox.copy(bbox).applyMatrix4(mesh.matrixWorld);
            if (criteria.minElevation !== undefined && tempBox.max.z < criteria.minElevation) isMatch = false;
            if (criteria.maxElevation !== undefined && tempBox.min.z > criteria.maxElevation) isMatch = false;
          }
        }

        // 3b. 3D Polyhedral Spatial Room Zone (MeshBVH.shapecast)
        if (isMatch && criteria.spatialZone) {
          const planes = 'min' in criteria.spatialZone && 'max' in criteria.spatialZone
            ? SpatialZoneService.createPlanesFromBox(criteria.spatialZone.min, criteria.spatialZone.max)
            : criteria.spatialZone.planes
              ? criteria.spatialZone.planes.map((p: any) => new THREE.Plane(new THREE.Vector3(...p.normal), p.constant))
              : [];
          if (planes.length > 0) {
            const evalResult = SpatialZoneService.evaluateMeshInZone(mesh, planes);
            if (!evalResult.intersects) isMatch = false;
          }
        }

        // 4. Storey / Level matching
        if (isMatch && storeyMatcher) {
          const meshStorey = mesh.userData?.storeyName || mesh.userData?.attributes?.storeyName || '';
          if (!storeyMatcher(meshStorey)) isMatch = false;
        }

        // 5. Custom BIM user attributes
        if (isMatch && criteria.userAttributes) {
          const uStrings: [string, string][] = attrs?.userStrings || [];
          for (const [key, expectedVal] of Object.entries(criteria.userAttributes)) {
            const pair = uStrings.find(([k]) => k === key);
            if (!pair || pair[1] !== expectedVal) {
              isMatch = false;
              break;
            }
          }
        }
      }

      if (isMatch) matchedCount++;

      if (action === 'isolate') {
        mesh.visible = isMatch;
      } else if (action === 'hide') {
        if (isMatch) mesh.visible = false;
      } else if (action === 'show') {
        if (isMatch) {
          mesh.visible = true;
          if (mesh.userData.__mcpOriginalMaterial) {
            if (mesh.material && mesh.material !== mesh.userData.__mcpOriginalMaterial) {
              disposeGhostMaterial(mesh.material);
            }
            mesh.material = mesh.userData.__mcpOriginalMaterial;
            delete mesh.userData.__mcpOriginalMaterial;
          }
        }
      } else if (action === 'ghost') {
        if (!isMatch && mesh.material) {
          if (!mesh.userData.__mcpOriginalMaterial) {
            mesh.userData.__mcpOriginalMaterial = mesh.material;
          } else if (mesh.material !== mesh.userData.__mcpOriginalMaterial) {
            disposeGhostMaterial(mesh.material);
          }
          const orig = mesh.userData.__mcpOriginalMaterial;
          if (Array.isArray(orig)) {
            mesh.material = orig.map((m: THREE.Material) => {
              const cloned = m.clone();
              cloned.transparent = true;
              cloned.opacity = 0.15;
              return cloned;
            });
          } else {
            const cloned = (orig as THREE.Material).clone();
            cloned.transparent = true;
            cloned.opacity = 0.15;
            mesh.material = cloned;
          }
        }
      }
    });

    showToast(`AI MCP: ${summary || action}`, 'info');
    return { matchedCount, totalCount };
  }
}
