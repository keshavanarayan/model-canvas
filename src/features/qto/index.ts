import * as THREE from 'three';
import type { Feature, FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import { SpatialZoneService } from './SpatialZoneService';

export { SpatialZoneService };

/**
 * Headless Quantity Takeoff (QTO) Feature
 * Calculates surface areas, solid volumes, and object counts directly from scene geometry.
 * Headless: Contains no UI controls or toolbar buttons, accessible programmatically and via MCP.
 */
export const QTOFeature: Feature = {
  id: 'qto',

  init: (context: FeatureContext) => {
    const { world } = context;
    let rawLayers: any[] = [];
    let modelUnits = 'm';

    const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
      rawLayers = data?.model?.userData?.layers || [];
      if (typeof data?.units === 'string') modelUnits = data.units;
    });

    const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
      rawLayers = [];
    });

    const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
      rawLayers = [];
    });

    // Handle MCP Quantity Takeoff Requests via EventBus
    const unsubMcpQto = eventBus.on('MCP_ACTION:calculate_quantity_takeoffs', ({ args, respond }) => {
      try {
        const { groupBy = 'layer', filterPattern, spatialZone } = args || {};

        // Sliced Room Zone Takeoff using MeshBVH shapecast
        if (spatialZone) {
          const zoneTakeoffs = SpatialZoneService.calculateZoneTakeoffs(world, spatialZone, rawLayers);
          respond({ success: true, ...zoneTakeoffs });
          return;
        }

        // Scene-wide Geometry Quantity Takeoff
        const meshes = Array.from(world.meshes || []) as THREE.Mesh[];
        let totalArea = 0;
        let totalVolume = 0;
        const byLayer: Record<string, { count: number; area: number; volume: number }> = {};
        const byMaterial: Record<string, { count: number; area: number; volume: number }> = {};

        const pA = new THREE.Vector3();
        const pB = new THREE.Vector3();
        const pC = new THREE.Vector3();
        const ab = new THREE.Vector3();
        const ac = new THREE.Vector3();
        const cross = new THREE.Vector3();

        meshes.forEach((m) => {
          if (!m.visible || !m.geometry) return;
          const geom = m.geometry;
          const pos = geom.attributes?.position;
          if (!pos) return;

          let meshArea = 0;
          let meshVol = 0;
          const index = geom.index;
          const count = index ? index.count : pos.count;

          for (let i = 0; i < count; i += 3) {
            const i0 = index ? index.getX(i) : i;
            const i1 = index ? index.getX(i + 1) : i + 1;
            const i2 = index ? index.getX(i + 2) : i + 2;

            pA.fromBufferAttribute(pos, i0);
            pB.fromBufferAttribute(pos, i1);
            pC.fromBufferAttribute(pos, i2);

            ab.subVectors(pB, pA);
            ac.subVectors(pC, pA);
            cross.crossVectors(ab, ac);
            meshArea += 0.5 * cross.length();

            cross.crossVectors(pB, pC);
            meshVol += pA.dot(cross) / 6.0;
          }

          const s = m.scale;
          meshArea *= Math.abs(s.x * s.y);
          meshVol = Math.abs(meshVol) * Math.abs(s.x * s.y * s.z);

          totalArea += meshArea;
          totalVolume += meshVol;

          const attrs = m.userData?.attributes;
          const lIdx = attrs?.layerIndex ?? m.userData?.layerIndex;
          const layerName = (lIdx !== undefined && rawLayers[lIdx]?.name)
            ? rawLayers[lIdx].name
            : (m.userData?.layer || m.userData?.ifcType || 'Default');

          let matName = 'Default';
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            matName = mats[0]?.name || 'Default';
          }

          if (!byLayer[layerName]) byLayer[layerName] = { count: 0, area: 0, volume: 0 };
          byLayer[layerName].count++;
          byLayer[layerName].area += meshArea;
          byLayer[layerName].volume += meshVol;

          if (!byMaterial[matName]) byMaterial[matName] = { count: 0, area: 0, volume: 0 };
          byMaterial[matName].count++;
          byMaterial[matName].area += meshArea;
          byMaterial[matName].volume += meshVol;
        });

        let resultData: any = {};
        if (groupBy === 'layer') {
          let layers = byLayer;
          if (filterPattern) {
            const regex = new RegExp(filterPattern, 'i');
            layers = Object.fromEntries(Object.entries(layers).filter(([k]) => regex.test(k)));
          }
          resultData = {
            units: modelUnits,
            areaUnit: `${modelUnits}²`,
            volumeUnit: `${modelUnits}³`,
            totalModelArea: Number(totalArea.toFixed(3)),
            totalModelVolume: Number(totalVolume.toFixed(3)),
            takeoffsByLayer: layers,
          };
        } else if (groupBy === 'material') {
          let materials = byMaterial;
          if (filterPattern) {
            const regex = new RegExp(filterPattern, 'i');
            materials = Object.fromEntries(Object.entries(materials).filter(([k]) => regex.test(k)));
          }
          resultData = {
            units: modelUnits,
            areaUnit: `${modelUnits}²`,
            volumeUnit: `${modelUnits}³`,
            totalModelArea: Number(totalArea.toFixed(3)),
            totalModelVolume: Number(totalVolume.toFixed(3)),
            takeoffsByMaterial: materials,
          };
        } else {
          resultData = {
            units: modelUnits,
            totalModelArea: Number(totalArea.toFixed(3)),
            totalModelVolume: Number(totalVolume.toFixed(3)),
            meshCount: meshes.length,
          };
        }

        respond({ success: true, ...resultData });
      } catch (err: any) {
        respond({ isError: true, error: err.message });
      }
    });

    return () => {
      unsubLoaded();
      unsubUnload();
      unsubHome();
      unsubMcpQto();
    };
  }
};
