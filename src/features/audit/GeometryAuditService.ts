import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { resolveMeshLayerName } from '../../shared/ModelLayerUtils';

export interface LayerAuditSummary {
  meshes: number;
  triangles: number;
  hasMissingMaterial: boolean;
}

export interface GeometryAuditResult {
  meshCount: number;
  totalVertices: number;
  totalTriangles: number;
  unassignedMaterials: number;
  healthRating: 'Optimal' | 'Needs Review';
  layers: Record<string, LayerAuditSummary>;
}

/**
 * GeometryAuditService
 * Audits 3D geometry health: triangle counts, vertex metrics, and unassigned materials.
 */
export class GeometryAuditService {
  public static audit(
    world: OBC.World,
    activeModelData: { model?: THREE.Object3D } | null
  ): GeometryAuditResult {
    const meshes = Array.from(world.meshes || []) as THREE.Mesh[];
    let unassignedMaterials = 0;
    let totalVertices = 0;
    let totalTriangles = 0;
    const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
    const layerSummaries: Record<string, LayerAuditSummary> = {};

    meshes.forEach((m) => {
      const geom = m.geometry;
      if (!geom) return;

      const pos = geom.attributes?.position;
      if (!pos) return;
      totalVertices += pos.count;

      const triCount = geom.index ? geom.index.count / 3 : pos.count / 3;
      totalTriangles += triCount;

      const mat = m.material;
      const hasMatName = Array.isArray(mat) ? mat.some((x) => Boolean(x?.name)) : Boolean((mat as any)?.name);
      if (!hasMatName) unassignedMaterials++;

      const layerName = resolveMeshLayerName(m, rawLayers, 'Default');
      if (!layerSummaries[layerName]) {
        layerSummaries[layerName] = { meshes: 0, triangles: 0, hasMissingMaterial: false };
      }
      layerSummaries[layerName].meshes++;
      layerSummaries[layerName].triangles += triCount;
      if (!hasMatName) layerSummaries[layerName].hasMissingMaterial = true;
    });

    return {
      meshCount: meshes.length,
      totalVertices,
      totalTriangles,
      unassignedMaterials,
      healthRating: unassignedMaterials === 0 ? 'Optimal' : 'Needs Review',
      layers: layerSummaries,
    };
  }
}
