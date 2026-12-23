import * as THREE from 'three';
import { MeshBVH, CONTAINED, INTERSECTED, NOT_INTERSECTED, type ExtendedTriangle } from 'three-mesh-bvh';
import * as OBC from '@thatopen/components';

export interface SpatialBoxZone {
  min: [number, number, number];
  max: [number, number, number];
}

export interface SpatialPolyhedralZone {
  planes: { normal: [number, number, number]; constant: number }[];
}

export interface ZoneMeshTakeoff {
  uuid: string;
  name: string;
  layer: string;
  material: string;
  insideTriangleCount: number;
  totalTriangleCount: number;
  insideArea: number;
  containedFraction: number;
  insideVolume: number;
}

export interface ZoneTakeoffSummary {
  zoneBoundingBox?: { min: [number, number, number]; max: [number, number, number] };
  totalObjects: number;
  totalArea: number;
  totalVolume: number;
  byLayer: Record<string, { count: number; area: number; volume: number }>;
  byMaterial: Record<string, { count: number; area: number; volume: number }>;
  elements: ZoneMeshTakeoff[];
}

/**
 * SpatialZoneService
 * Slices 3D geometry and performs zone-based BIM quantity takeoffs using MeshBVH.shapecast.
 * Replaces simple horizontal elevation filters with true 3D polyhedral room zone bounds.
 */
export class SpatialZoneService {
  /**
   * Converts a 3D bounding box [min, max] into 6 inward-facing half-space planes.
   */
  public static createPlanesFromBox(min: [number, number, number], max: [number, number, number]): THREE.Plane[] {
    return [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -min[0]),  // x >= min.x
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), max[0]),  // x <= max.x
      new THREE.Plane(new THREE.Vector3(0, 1, 0), -min[1]),  // y >= min.y
      new THREE.Plane(new THREE.Vector3(0, -1, 0), max[1]),  // y <= max.y
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -min[2]),  // z >= min.z
      new THREE.Plane(new THREE.Vector3(0, 0, -1), max[2]),  // z <= max.z
    ];
  }

  /**
   * Tests a mesh against 3D zone planes using MeshBVH.shapecast.
   */
  public static evaluateMeshInZone(mesh: THREE.Mesh, worldPlanes: THREE.Plane[]): {
    intersects: boolean;
    insideTriangles: number;
    totalTriangles: number;
    insideArea: number;
    containedFraction: number;
  } {
    if (!mesh.geometry) {
      return { intersects: false, insideTriangles: 0, totalTriangles: 0, insideArea: 0, containedFraction: 0 };
    }

    const geo = mesh.geometry;
    let bvh: MeshBVH = (geo as any).boundsTree;
    if (!bvh) {
      bvh = new MeshBVH(geo);
      (geo as any).boundsTree = bvh;
    }

    mesh.updateMatrixWorld(true);
    const worldToLocal = new THREE.Matrix4().copy(mesh.matrixWorld).invert();

    // Transform world planes into local coordinate space
    const localPlanes: THREE.Plane[] = worldPlanes.map((p) => p.clone().applyMatrix4(worldToLocal));

    const pos = geo.attributes.position;
    const totalTris = geo.index ? geo.index.count / 3 : pos ? pos.count / 3 : 0;

    let insideTriangles = 0;
    let insideArea = 0;

    // Approximate area scale factor from transform matrix
    const scale = new THREE.Vector3();
    mesh.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    const areaScale = (scale.x * scale.y + scale.y * scale.z + scale.x * scale.z) / 3;

    bvh.shapecast({
      intersectsBounds: (box: THREE.Box3) => {
        let allInside = true;

        for (const plane of localPlanes) {
          const normal = plane.normal;
          const px = normal.x >= 0 ? box.max.x : box.min.x;
          const py = normal.y >= 0 ? box.max.y : box.min.y;
          const pz = normal.z >= 0 ? box.max.z : box.min.z;

          // If the maximum point is outside, entire box is outside
          if (normal.x * px + normal.y * py + normal.z * pz + plane.constant < 0) {
            return NOT_INTERSECTED;
          }

          const nx = normal.x >= 0 ? box.min.x : box.max.x;
          const ny = normal.y >= 0 ? box.min.y : box.max.y;
          const nz = normal.z >= 0 ? box.min.z : box.max.z;

          if (normal.x * nx + normal.y * ny + normal.z * nz + plane.constant < 0) {
            allInside = false;
          }
        }

        return allInside ? CONTAINED : INTERSECTED;
      },
      intersectsTriangle: (tri: ExtendedTriangle, _index: number, contained: boolean) => {
        if (contained) {
          insideTriangles++;
          insideArea += tri.getArea() * areaScale;
          return;
        }

        let isInside = true;
        for (const plane of localPlanes) {
          const d1 = plane.distanceToPoint(tri.a);
          const d2 = plane.distanceToPoint(tri.b);
          const d3 = plane.distanceToPoint(tri.c);
          if (d1 < 0 && d2 < 0 && d3 < 0) {
            isInside = false;
            break;
          }
        }

        if (isInside) {
          insideTriangles++;
          insideArea += tri.getArea() * areaScale;
        }
      }
    });

    const fraction = totalTris > 0 ? insideTriangles / totalTris : 0;
    return {
      intersects: insideTriangles > 0,
      insideTriangles,
      totalTriangles: totalTris,
      insideArea: Number(insideArea.toFixed(3)),
      containedFraction: Number(fraction.toFixed(3))
    };
  }

  /**
   * Filters scene meshes by 3D polyhedral room zone and calculates exact BIM takeoffs.
   */
  public static calculateZoneTakeoffs(
    world: OBC.World,
    zoneBoxOrPlanes: SpatialBoxZone | SpatialPolyhedralZone,
    rawLayers: any[] = []
  ): ZoneTakeoffSummary {
    let worldPlanes: THREE.Plane[] = [];
    let boxSummary: { min: [number, number, number]; max: [number, number, number] } | undefined;

    if ('min' in zoneBoxOrPlanes && 'max' in zoneBoxOrPlanes) {
      worldPlanes = this.createPlanesFromBox(zoneBoxOrPlanes.min, zoneBoxOrPlanes.max);
      boxSummary = { min: zoneBoxOrPlanes.min, max: zoneBoxOrPlanes.max };
    } else if ('planes' in zoneBoxOrPlanes) {
      worldPlanes = zoneBoxOrPlanes.planes.map(
        (p) => new THREE.Plane(new THREE.Vector3(...p.normal), p.constant)
      );
    }

    const byLayer: Record<string, { count: number; area: number; volume: number }> = {};
    const byMaterial: Record<string, { count: number; area: number; volume: number }> = {};
    const elements: ZoneMeshTakeoff[] = [];

    let totalArea = 0;
    let totalVolume = 0;
    let totalObjects = 0;

    world.meshes.forEach((mesh: THREE.Mesh) => {
      if (!mesh.visible || !(mesh instanceof THREE.Mesh)) return;

      const evalResult = this.evaluateMeshInZone(mesh, worldPlanes);
      if (!evalResult.intersects) return;

      // Extract metadata
      const attrs = mesh.userData?.attributes;
      const lIdx = attrs?.layerIndex ?? mesh.userData?.layerIndex;
      const layerName = (lIdx !== undefined && rawLayers[lIdx]?.name)
        ? rawLayers[lIdx].name
        : (mesh.userData?.layer || mesh.userData?.ifcType || 'Default');

      let matName = 'Default';
      if (mesh.material) {
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        matName = mat?.name || 'Default';
      }

      // Approximate volume contribution from mesh volume metadata or bounding volume
      const baseVolume = (mesh.userData?.volume as number) || (mesh.geometry.boundingBox ? (
        (mesh.geometry.boundingBox.max.x - mesh.geometry.boundingBox.min.x) *
        (mesh.geometry.boundingBox.max.y - mesh.geometry.boundingBox.min.y) *
        (mesh.geometry.boundingBox.max.z - mesh.geometry.boundingBox.min.z)
      ) : 0);

      const zoneVolume = Number((baseVolume * evalResult.containedFraction).toFixed(3));

      totalObjects++;
      totalArea += evalResult.insideArea;
      totalVolume += zoneVolume;

      // Grouping by layer
      if (!byLayer[layerName]) byLayer[layerName] = { count: 0, area: 0, volume: 0 };
      byLayer[layerName].count++;
      byLayer[layerName].area += evalResult.insideArea;
      byLayer[layerName].volume += zoneVolume;

      // Grouping by material
      if (!byMaterial[matName]) byMaterial[matName] = { count: 0, area: 0, volume: 0 };
      byMaterial[matName].count++;
      byMaterial[matName].area += evalResult.insideArea;
      byMaterial[matName].volume += zoneVolume;

      elements.push({
        uuid: mesh.uuid,
        name: String(attrs?.name || mesh.name || 'Object'),
        layer: layerName,
        material: matName,
        insideTriangleCount: evalResult.insideTriangles,
        totalTriangleCount: evalResult.totalTriangles,
        insideArea: evalResult.insideArea,
        containedFraction: evalResult.containedFraction,
        insideVolume: zoneVolume
      });
    });

    return {
      zoneBoundingBox: boxSummary,
      totalObjects,
      totalArea: Number(totalArea.toFixed(3)),
      totalVolume: Number(totalVolume.toFixed(3)),
      byLayer: Object.fromEntries(
        Object.entries(byLayer).map(([k, v]) => [
          k,
          { count: v.count, area: Number(v.area.toFixed(3)), volume: Number(v.volume.toFixed(3)) }
        ])
      ),
      byMaterial: Object.fromEntries(
        Object.entries(byMaterial).map(([k, v]) => [
          k,
          { count: v.count, area: Number(v.area.toFixed(3)), volume: Number(v.volume.toFixed(3)) }
        ])
      ),
      elements
    };
  }
}
