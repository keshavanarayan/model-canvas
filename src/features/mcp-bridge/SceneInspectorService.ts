import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { eventBus } from '../../shared/EventBus';
import { getModelFormatLabel, isLocalProjectId } from '../../shared/Utilities';
import { getUnitIdFromRhino, getDefaultUnitMode, RHINO_UNIT_SYSTEMS, formatAreaAndVolume } from '../../shared/UnitUtils';
import { GeometryAuditService } from '../audit/GeometryAuditService';
import { fetchComments, saveComment, updateComment } from '../comments/CommentService';
import { getWasmMetricsEngineSync, computeMetricsJs } from './meshMetrics';

const meshMetricsCache = new WeakMap<THREE.BufferGeometry, { area: number; volume: number }>();
const _scratchWorldScale = new THREE.Vector3();

let qtoWorker: Worker | null = null;
let qtoWorkerReqId = 0;
const qtoPending = new Map<number, (res: { area: number; volume: number } | null) => void>();

function getQtoWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!qtoWorker) {
    try {
      qtoWorker = new Worker(new URL('./geometryWorker.ts', import.meta.url), { type: 'module' });
      qtoWorker.onmessage = (e: MessageEvent) => {
        const { id, area, volume } = e.data || {};
        const resolve = qtoPending.get(id);
        if (resolve) {
          qtoPending.delete(id);
          resolve({ area: Number(area) || 0, volume: Number(volume) || 0 });
        }
      };
      qtoWorker.onerror = () => {
        for (const [, resolve] of qtoPending.entries()) {
          resolve(null);
        }
        qtoPending.clear();
        qtoWorker = null;
      };
    } catch {
      qtoWorker = null;
    }
  }
  return qtoWorker;
}

const qtoInFlight = new WeakMap<THREE.BufferGeometry, Promise<{ area: number; volume: number } | null>>();
const qtoUint32IndexCache = new WeakMap<THREE.BufferGeometry, Uint32Array>();

function computeGeometryInWorker(geom: THREE.BufferGeometry): Promise<{ area: number; volume: number } | null> {
  const inFlight = qtoInFlight.get(geom);
  if (inFlight) return inFlight;

  const worker = getQtoWorker();
  const pos = geom.attributes?.position;
  if (!worker || !pos || !(pos.array instanceof Float32Array)) return Promise.resolve(null);

  const id = ++qtoWorkerReqId;
  const promise = new Promise<{ area: number; volume: number } | null>((resolve) => {
    const timer = setTimeout(() => {
      qtoPending.delete(id);
      qtoInFlight.delete(geom);
      resolve(null);
    }, 5000);

    qtoPending.set(id, (metrics) => {
      clearTimeout(timer);
      qtoInFlight.delete(geom);
      resolve(metrics);
    });

    let idx: Uint32Array | undefined;
    if (geom.index?.array) {
      if (geom.index.array instanceof Uint32Array) {
        idx = geom.index.array;
      } else {
        idx = qtoUint32IndexCache.get(geom);
        if (!idx) {
          idx = new Uint32Array(geom.index.array);
          qtoUint32IndexCache.set(geom, idx);
        }
      }
    }

    try {
      worker.postMessage({
        id,
        positions: pos.array,
        indices: idx,
        scale: { x: 1, y: 1, z: 1 },
      });
    } catch {
      clearTimeout(timer);
      qtoPending.delete(id);
      qtoInFlight.delete(geom);
      resolve(null);
    }
  });

  qtoInFlight.set(geom, promise);
  return promise;
}

/**
 * Computes exact triangle surface area and signed polyhedral volume with weak caching.
 * Uses Rust mcp-wasm when initialized, with JS fallback prior to WASM load.
 */
function computeMeshMetrics(m: THREE.Mesh): { area: number; volume: number } {
  if (!m.geometry) return { area: 0, volume: 0 };
  const geom = m.geometry;
  m.getWorldScale(_scratchWorldScale);
  // Approximate surface-area scale factor accurately for both flat and vertically scaled meshes
  const sx = Math.abs(_scratchWorldScale.x);
  const sy = Math.abs(_scratchWorldScale.y);
  const sz = Math.abs(_scratchWorldScale.z);
  const scaleArea = (sx * sy + sy * sz + sz * sx) / 3;
  const scaleVol = sx * sy * sz;

  if (meshMetricsCache.has(geom)) {
    const cached = meshMetricsCache.get(geom)!;
    return { area: cached.area * scaleArea, volume: cached.volume * scaleVol };
  }

  const pos = geom.attributes?.position;
  if (!pos) return { area: 0, volume: 0 };

  const wasmEngine = getWasmMetricsEngineSync();
  if (wasmEngine && pos.array instanceof Float32Array) {
    try {
      const idx = geom.index?.array
        ? (geom.index.array instanceof Uint32Array ? geom.index.array : new Uint32Array(geom.index.array))
        : undefined;
      const metrics = wasmEngine.compute_mesh_metrics(pos.array, idx, 1, 1, 1);
      meshMetricsCache.set(geom, { area: metrics.area, volume: metrics.volume });
      return { area: metrics.area * scaleArea, volume: metrics.volume * scaleVol };
    } catch {
      // Fall back to JS loop
    }
  }

  const base = computeMetricsJs(pos.array, geom.index?.array, 1, 1, 1);
  meshMetricsCache.set(geom, base);

  return {
    area: base.area * scaleArea,
    volume: base.volume * scaleVol,
  };
}

/**
 * SceneInspectorService
 * Inspects scene geometry, computes layer/material QTOs, audits health, and creates punch list issues.
 */
export class SceneInspectorService {
  private static cachedSceneInspection: {
    modelId: string;
    meshCount: number;
    timestamp: number;
    result: any;
  } | null = null;

  public static clearCache(): void {
    SceneInspectorService.cachedSceneInspection = null;
  }

  /**
   * Pre-computes heavy uncached meshes in geometryWorker.ts (Rust WASM) off the main thread,
   * then returns the full scene inspection across host and all linked/federated models.
   */
  public static async inspectActiveSceneAsync(
    world: OBC.World,
    activeModelData: { project?: any; model?: THREE.Object3D; units?: any; docStrings?: any[] } | null,
    loadedFederatedModels: Map<string, { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] }>,
    unloadedLinkedModels: Array<{ id: string; name?: string; format?: string; url?: string; file_url?: string; position?: any; rotation?: any; rotationZ?: number }> = []
  ) {
    if (activeModelData?.model || loadedFederatedModels.size > 0) {
      const meshes = Array.from(world.meshes || []) as THREE.Mesh[];
      const heavyGeoms = new Set<THREE.BufferGeometry>();
      for (const m of meshes) {
        const geom = m.geometry;
        if (!geom || meshMetricsCache.has(geom)) continue;
        const count = geom.index ? geom.index.count : (geom.attributes?.position?.count || 0);
        if (count >= 15000) {
          heavyGeoms.add(geom);
        }
      }
      if (heavyGeoms.size > 0) {
        await Promise.all(
          Array.from(heavyGeoms).map(async (geom) => {
            const metrics = await computeGeometryInWorker(geom);
            if (metrics) meshMetricsCache.set(geom, metrics);
          })
        );
      }
    }
    return this.inspectActiveScene(world, activeModelData, loadedFederatedModels, unloadedLinkedModels);
  }

  /**
   * Inspects the active 3D model scene (host + all loaded federated/linked models)
   * and returns structured metadata with per-model breakdowns.
   */
  public static inspectActiveScene(
    world: OBC.World,
    activeModelData: { project?: any; model?: THREE.Object3D; units?: any; docStrings?: any[] } | null,
    loadedFederatedModels: Map<string, { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] }>,
    unloadedLinkedModels: Array<{ id: string; name?: string; format?: string; url?: string; file_url?: string; position?: any; rotation?: any; rotationZ?: number }> = []
  ) {
    if ((!activeModelData || !activeModelData.model) && loadedFederatedModels.size === 0) {
      return {
        status: 'no_model_loaded',
        message: 'No active 3D model is currently loaded in the Prevue browser viewer.',
        meshCount: world.meshes?.size || 0,
      };
    }

    const hostEntry = activeModelData?.model ? activeModelData : Array.from(loadedFederatedModels.values())[0];
    const { project, model, units, docStrings } = hostEntry as { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] };
    const meshes = Array.from(world.meshes || []) as THREE.Mesh[];

    const hostModelId = project?.id || model.uuid;
    const fedEntries: Array<[string, { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] }]> =
      loadedFederatedModels.size > 0
        ? Array.from(loadedFederatedModels.entries())
        : [[hostModelId, hostEntry as { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] }]];

    const fedKey = fedEntries.map(([k]) => k).sort().join('|');
    const unloadedKey = unloadedLinkedModels.map((u) => u.id).sort().join('|');
    const cacheKey = `${hostModelId}::${fedKey}::${unloadedKey}`;
    const currentMeshCount = meshes.length;
    const now = Date.now();

    // High-efficiency memoization: Return cached inspection if loaded models and mesh count are unchanged
    if (
      this.cachedSceneInspection &&
      this.cachedSceneInspection.modelId === cacheKey &&
      this.cachedSceneInspection.meshCount === currentMeshCount &&
      now - this.cachedSceneInspection.timestamp < 30000
    ) {
      const cached = { ...this.cachedSceneInspection.result };
      cached.visibleMeshCount = meshes.filter((m) => m.visible).length;
      return cached;
    }

    // Build mesh -> owning federated model lookup so layerIndex resolves against the right model
    type PerModelAccumulator = {
      id: string;
      entry: { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] };
      rawLayers: any[];
      meshCount: number;
      visibleMeshCount: number;
      totalVertices: number;
      totalTriangles: number;
      totalArea: number;
      totalVolume: number;
      layerStats: Map<string, { id: string; name: string; color?: any; visible: boolean; objectCount: number }>;
      qtoByLayer: Map<string, { count: number; area: number; volume: number; visible: boolean }>;
      qtoByMaterial: Map<string, { count: number; area: number; volume: number }>;
    };

    const meshOwnerMap = new WeakMap<THREE.Object3D, PerModelAccumulator>();
    const perModelMap = new Map<string, PerModelAccumulator>();

    for (const [id, entry] of fedEntries) {
      const rawLayers = (entry.model?.userData?.layers as any[]) || [];
      const acc: PerModelAccumulator = {
        id,
        entry,
        rawLayers,
        meshCount: 0,
        visibleMeshCount: 0,
        totalVertices: 0,
        totalTriangles: 0,
        totalArea: 0,
        totalVolume: 0,
        layerStats: new Map(),
        qtoByLayer: new Map(),
        qtoByMaterial: new Map(),
      };
      rawLayers.forEach((l: any, idx: number) => {
        const layerName = l.name || `Layer ${idx}`;
        acc.layerStats.set(layerName, {
          id: l.id || `layer_${idx}`,
          name: layerName,
          color: l.color,
          visible: l.visible !== false,
          objectCount: 0,
        });
      });
      perModelMap.set(id, acc);
      if (entry.model) {
        entry.model.traverse((child) => {
          meshOwnerMap.set(child, acc);
        });
      }
    }

    const fallbackAcc = perModelMap.get(hostModelId) || Array.from(perModelMap.values())[0];

    // Compute each model's Box3 once and union into the combined scene bounding box
    const perModelBoxes = new Map<string, THREE.Box3>();
    const sceneBox = new THREE.Box3();
    for (const [id, entry] of fedEntries) {
      if (!entry.model) continue;
      entry.model.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(entry.model);
      perModelBoxes.set(id, b);
      if (!b.isEmpty() && Number.isFinite(b.min.x)) {
        sceneBox.union(b);
      }
    }
    const size = new THREE.Vector3();
    if (!sceneBox.isEmpty()) {
      sceneBox.getSize(size);
    }

    const layerStats = new Map<string, { id: string; name: string; color?: any; visible: boolean; objectCount: number }>();
    for (const acc of perModelMap.values()) {
      for (const [k, v] of acc.layerStats.entries()) {
        if (!layerStats.has(k)) {
          layerStats.set(k, { ...v });
        }
      }
    }

    let totalVertices = 0;
    let totalTriangles = 0;
    let totalModelArea = 0;
    let totalModelVolume = 0;
    const materialNames = new Set<string>();

    const qtoByLayer = new Map<string, { count: number; area: number; volume: number; visible: boolean }>();
    const qtoByMaterial = new Map<string, { count: number; area: number; volume: number }>();

    meshes.forEach((m) => {
      const owner = meshOwnerMap.get(m) || fallbackAcc;
      const { area: meshArea, volume: meshVol } = computeMeshMetrics(m);
      totalModelArea += meshArea;
      totalModelVolume += meshVol;

      if (owner) {
        owner.meshCount += 1;
        if (m.visible) owner.visibleMeshCount += 1;
        owner.totalArea += meshArea;
        owner.totalVolume += meshVol;
      }

      if (m.geometry) {
        const pos = m.geometry.attributes?.position;
        if (pos) {
          const verts = pos.count;
          const tris = m.geometry.index ? Math.floor(m.geometry.index.count / 3) : Math.floor(pos.count / 3);
          totalVertices += verts;
          totalTriangles += tris;
          if (owner) {
            owner.totalVertices += verts;
            owner.totalTriangles += tris;
          }
        }
      }

      const matNameList: string[] = [];
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mat) => {
          if (mat?.name) {
            materialNames.add(mat.name);
            matNameList.push(mat.name);
          }
        });
      }
      const assignedMats = matNameList.length > 0 ? Array.from(new Set(matNameList)) : ['Default'];
      const shareArea = meshArea / assignedMats.length;
      const shareVol = meshVol / assignedMats.length;

      for (const matName of assignedMats) {
        if (!qtoByMaterial.has(matName)) {
          qtoByMaterial.set(matName, { count: 0, area: 0, volume: 0 });
        }
        const mQto = qtoByMaterial.get(matName)!;
        mQto.count += 1;
        mQto.area += shareArea;
        mQto.volume += shareVol;

        if (owner) {
          if (!owner.qtoByMaterial.has(matName)) {
            owner.qtoByMaterial.set(matName, { count: 0, area: 0, volume: 0 });
          }
          const omQto = owner.qtoByMaterial.get(matName)!;
          omQto.count += 1;
          omQto.area += shareArea;
          omQto.volume += shareVol;
        }
      }

      const ownerLayers = owner?.rawLayers || [];
      const attrs = m.userData?.attributes;
      const lIdx = attrs?.layerIndex ?? m.userData?.layerIndex;
      let lName = '';
      if (lIdx !== undefined && ownerLayers[lIdx]) {
        lName = ownerLayers[lIdx].name;
      } else {
        lName = m.userData?.layer || m.userData?.ifcType || (attrs?.name ? 'Default' : 'Unassigned');
      }

      const layerColor = lIdx !== undefined && ownerLayers[lIdx] ? ownerLayers[lIdx].color : undefined;

      if (layerStats.has(lName)) {
        layerStats.get(lName)!.objectCount += 1;
      } else {
        layerStats.set(lName, {
          id: `layer_${lName}`,
          name: lName,
          color: layerColor,
          visible: m.visible,
          objectCount: 1,
        });
      }

      if (!qtoByLayer.has(lName)) {
        qtoByLayer.set(lName, { count: 0, area: 0, volume: 0, visible: m.visible });
      }
      const lQto = qtoByLayer.get(lName)!;
      lQto.count += 1;
      lQto.area += meshArea;
      lQto.volume += meshVol;

      if (owner) {
        if (owner.layerStats.has(lName)) {
          owner.layerStats.get(lName)!.objectCount += 1;
        } else {
          owner.layerStats.set(lName, {
            id: `layer_${lName}`,
            name: lName,
            color: layerColor,
            visible: m.visible,
            objectCount: 1,
          });
        }
        if (!owner.qtoByLayer.has(lName)) {
          owner.qtoByLayer.set(lName, { count: 0, area: 0, volume: 0, visible: m.visible });
        }
        const olQto = owner.qtoByLayer.get(lName)!;
        olQto.count += 1;
        olQto.area += meshArea;
        olQto.volume += meshVol;
      }
    });

    const extractRevitMeta = (m: THREE.Object3D) => {
      const ud = m?.userData;
      if (!ud || !(ud.phases || ud.views || ud.rooms || ud.spaces || ud.areas || ud.annotations || ud.symbols)) {
        return undefined;
      }
      return {
        phases: Array.isArray(ud.phases) ? ud.phases : [],
        viewsCount: Array.isArray(ud.views) ? ud.views.length : 0,
        roomsCount: Array.isArray(ud.rooms) ? ud.rooms.length : 0,
        spacesCount: Array.isArray(ud.spaces) ? ud.spaces.length : 0,
        areasCount: Array.isArray(ud.areas) ? ud.areas.length : 0,
        annotationsCount: Array.isArray(ud.annotations) ? ud.annotations.length : 0,
        symbolsCount: Array.isArray(ud.symbols) ? ud.symbols.length : 0,
      };
    };

    const formatQtoMap = (map: Map<string, { count: number; area: number; volume: number; visible?: boolean }>) =>
      Object.fromEntries(
        Array.from(map.entries()).map(([k, v]) => [
          k,
          {
            count: v.count,
            area: Number(v.area.toFixed(3)),
            volume: Number(v.volume.toFixed(3)),
            ...(v.visible !== undefined ? { visible: v.visible } : {}),
          },
        ])
      );

    const combinedStoreys: any[] = [];
    const combinedPhases = new Set<string>();
    let hasAnyRevitMeta = false;
    const revitTotals = {
      viewsCount: 0,
      roomsCount: 0,
      spacesCount: 0,
      areasCount: 0,
      annotationsCount: 0,
      symbolsCount: 0,
    };

    const federatedModels = Array.from(perModelMap.values()).map((acc) => {
      const fed = acc.entry;
      const fedName = fed.project?.name || fed.model?.name || 'Federated Model';
      const fedBox = perModelBoxes.get(acc.id) || new THREE.Box3();
      const fedSize = new THREE.Vector3();
      if (!fedBox.isEmpty()) fedBox.getSize(fedSize);
      const fedStoreys = (fed.model?.userData?.storeys as any[]) || [];
      fedStoreys.forEach((s: any) => {
        combinedStoreys.push({ ...s, modelId: acc.id, modelName: fedName });
      });

      const fedRevit = extractRevitMeta(fed.model);
      if (fedRevit) {
        hasAnyRevitMeta = true;
        fedRevit.phases.forEach((p: any) => combinedPhases.add(String(p)));
        revitTotals.viewsCount += fedRevit.viewsCount;
        revitTotals.roomsCount += fedRevit.roomsCount;
        revitTotals.spacesCount += fedRevit.spacesCount;
        revitTotals.areasCount += fedRevit.areasCount;
        revitTotals.annotationsCount += fedRevit.annotationsCount;
        revitTotals.symbolsCount += fedRevit.symbolsCount;
      }

      const pos = fed.model?.position;
      const rot = fed.model?.rotation;
      const toDeg = (rad: number) => Number(((rad * 180) / Math.PI).toFixed(2));

      const fedUnitId = getUnitIdFromRhino(fed.units);
      const fedUnitInfo = RHINO_UNIT_SYSTEMS[fedUnitId] || RHINO_UNIT_SYSTEMS[4];
      const fedFormatted = formatAreaAndVolume(acc.totalArea, acc.totalVolume, fedUnitId, 'auto');

      return {
        id: acc.id,
        name: fedName,
        fileType: getModelFormatLabel(fed.project?.format || fed.project?.type || fed.project?.name),
        isHost: acc.id === hostModelId,
        units: fedUnitInfo.name.toLowerCase(),
        unitId: fedUnitId,
        unitName: fedUnitInfo.name,
        displayUnit: getDefaultUnitMode(fedUnitId),
        formattedArea: fedFormatted.areaStr,
        formattedVolume: fedFormatted.volStr,
        meshCount: acc.meshCount,
        visibleMeshCount: acc.visibleMeshCount,
        totalVertices: acc.totalVertices,
        totalTriangles: acc.totalTriangles,
        totalArea: Number(acc.totalArea.toFixed(3)),
        totalVolume: Number(acc.totalVolume.toFixed(3)),
        transform: {
          position: pos ? [Number(pos.x.toFixed(3)), Number(pos.y.toFixed(3)), Number(pos.z.toFixed(3))] : [0, 0, 0],
          rotationDeg: rot ? [toDeg(rot.x), toDeg(rot.y), toDeg(rot.z)] : [0, 0, 0],
        },
        boundingBox: fedBox.isEmpty()
          ? null
          : {
              min: [Number(fedBox.min.x.toFixed(3)), Number(fedBox.min.y.toFixed(3)), Number(fedBox.min.z.toFixed(3))],
              max: [Number(fedBox.max.x.toFixed(3)), Number(fedBox.max.y.toFixed(3)), Number(fedBox.max.z.toFixed(3))],
              size: [Number(fedSize.x.toFixed(3)), Number(fedSize.y.toFixed(3)), Number(fedSize.z.toFixed(3))],
            },
        layersCount: acc.layerStats.size,
        storeysCount: fedStoreys.length,
        layers: Array.from(acc.layerStats.values()),
        storeys: fedStoreys,
        quantityTakeoffs: {
          byLayer: formatQtoMap(acc.qtoByLayer),
          byMaterial: formatQtoMap(acc.qtoByMaterial),
        },
        ...(fedRevit ? { revitMetadata: fedRevit } : {}),
      };
    });

    const hostUnitId = getUnitIdFromRhino(units);
    const hostUnitInfo = RHINO_UNIT_SYSTEMS[hostUnitId] || RHINO_UNIT_SYSTEMS[4];
    const hostFormatted = formatAreaAndVolume(totalModelArea, totalModelVolume, hostUnitId, 'auto');

    const result = {
      status: 'active',
      modelName: project?.name || model.name || 'Prevue Active Model',
      projectId: project?.id || null,
      fileType: getModelFormatLabel(project?.format || project?.type || project?.name),
      units: hostUnitInfo.name.toLowerCase(),
      unitId: hostUnitId,
      unitName: hostUnitInfo.name,
      displayUnit: getDefaultUnitMode(hostUnitId),
      formattedArea: hostFormatted.areaStr,
      formattedVolume: hostFormatted.volStr,
      meshCount: meshes.length,
      visibleMeshCount: meshes.filter((m) => m.visible).length,
      totalVertices,
      totalTriangles,
      totalArea: Number(totalModelArea.toFixed(3)),
      totalVolume: Number(totalModelVolume.toFixed(3)),
      materials: Array.from(materialNames),
      boundingBox: sceneBox.isEmpty()
        ? { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] }
        : {
            min: [Number(sceneBox.min.x.toFixed(3)), Number(sceneBox.min.y.toFixed(3)), Number(sceneBox.min.z.toFixed(3))],
            max: [Number(sceneBox.max.x.toFixed(3)), Number(sceneBox.max.y.toFixed(3)), Number(sceneBox.max.z.toFixed(3))],
            size: [Number(size.x.toFixed(3)), Number(size.y.toFixed(3)), Number(size.z.toFixed(3))],
          },
      layers: Array.from(layerStats.values()),
      storeys: combinedStoreys,
      revitMetadata: hasAnyRevitMeta
        ? {
            phases: Array.from(combinedPhases),
            ...revitTotals,
          }
        : undefined,
      federatedModels,
      ...(unloadedLinkedModels.length > 0
        ? {
            unloadedLinkedModels: unloadedLinkedModels.map((u) => ({
              id: u.id,
              name: u.name || 'Linked Model',
              format: u.format || 'unknown',
              loaded: false,
            })),
          }
        : {}),
      quantityTakeoffs: {
        byLayer: formatQtoMap(qtoByLayer),
        byMaterial: formatQtoMap(qtoByMaterial),
      },
      docStrings: docStrings || [],
    };

    SceneInspectorService.cachedSceneInspection = {
      modelId: cacheKey,
      meshCount: currentMeshCount,
      timestamp: now,
      result,
    };

    return result;
  }

  /**
   * Audits scene meshes and layers for missing materials or unassigned classifications.
   */
  public static auditSceneGeometry(
    world: OBC.World,
    activeModelData: { model?: THREE.Object3D } | null
  ) {
    return GeometryAuditService.audit(world, activeModelData);
  }

  /**
   * Creates a collaborative 3D punch list issue or comment in Supabase.
   */
  public static async createPunchIssue(
    world: OBC.World,
    activeModelData: { project?: any; model?: THREE.Object3D } | null,
    payload: any,
    hostProjectId?: string
  ) {
    const toVec3 = (val: unknown): [number, number, number] | null =>
      Array.isArray(val) &&
      val.length >= 3 &&
      val.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [val[0], val[1], val[2]]
        : null;

    const { title, description, x, y, z, status, cameraPosition, target, focusCamera = true } = payload || {};
    const currentCamPos = world.camera?.three?.position.clone() || new THREE.Vector3(0, 0, 5);
    const controls = world.camera?.controls as any;
    const currentTarget = controls?.getTarget ? controls.getTarget(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);

    const explicitCam = toVec3(cameraPosition);
    const explicitTarget = toVec3(target);
    const hasPin = typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) && typeof z === 'number' && Number.isFinite(z);

    const issueX = hasPin ? x : (explicitTarget ? explicitTarget[0] : currentTarget.x);
    const issueY = hasPin ? y : (explicitTarget ? explicitTarget[1] : currentTarget.y);
    const issueZ = hasPin ? z : (explicitTarget ? explicitTarget[2] : currentTarget.z);
    const issuePos = new THREE.Vector3(issueX, issueY, issueZ);
    const camPos = explicitCam ? new THREE.Vector3(explicitCam[0], explicitCam[1], explicitCam[2]) : currentCamPos;
    const targetPos = explicitTarget ? new THREE.Vector3(explicitTarget[0], explicitTarget[1], explicitTarget[2]) : (hasPin ? issuePos.clone() : currentTarget);

    const projectId = hostProjectId || activeModelData?.project?.id;
    if (isLocalProjectId(projectId)) {
      return {
        isError: true,
        success: false,
        error: 'Comments and issues are disabled for local models. Save model to Cloud to enable collaboration comments.'
      };
    }

    try {
      const existingComments = await fetchComments(projectId);
      const existingMatch = existingComments.find((ec) => {
        const distSq = (ec.x - issueX) ** 2 + (ec.y - issueY) ** 2 + (ec.z - issueZ) ** 2;
        if (distSq < 0.0025) return true; // within 0.05m
        return Boolean(title && ec.title === title && distSq < 0.25); // same title within 0.5m
      });

      const formatCoords = (c: any) => ({
        position: { x: c.x, y: c.y, z: c.z },
        camera: c.cam_x !== null && c.cam_x !== undefined ? { x: c.cam_x, y: c.cam_y, z: c.cam_z } : null,
        target: c.target_x !== null && c.target_x !== undefined ? { x: c.target_x, y: c.target_y, z: c.target_z } : null,
      });

      if (existingMatch) {
        return {
          success: true,
          duplicate: true,
          message: `An issue already exists at this location (${existingMatch.title || existingMatch.id}).`,
          comment: {
            id: existingMatch.id,
            title: existingMatch.title,
            description: existingMatch.description,
            isCompleted: Boolean(existingMatch.is_completed),
            ...formatCoords(existingMatch),
          },
        };
      }

      const savedComment = await saveComment(
        projectId,
        title || 'Punch-list Item',
        description || 'Created by AI Inspection',
        issuePos,
        camPos,
        targetPos
      );

      if (savedComment) {
        if (status === 'resolved' || status === 'completed') {
          await updateComment(savedComment.id, { is_completed: true });
          savedComment.is_completed = true;
        }
        if (focusCamera !== false && controls?.setLookAt) {
          controls.setLookAt(camPos.x, camPos.y, camPos.z, targetPos.x, targetPos.y, targetPos.z, true);
        }
        eventBus.emit('COMMENT_SAVED', savedComment);
        return {
          success: true,
          message: `Issue '${savedComment.title}' placed successfully.`,
          comment: {
            id: savedComment.id,
            projectId: savedComment.project_id,
            title: savedComment.title,
            description: savedComment.description,
            isCompleted: Boolean(savedComment.is_completed),
            ...formatCoords(savedComment),
            createdAt: savedComment.created_at,
          },
        };
      }
    } catch (err: any) {
      console.warn('[SceneInspectorService] Failed to save cloud comment:', err);
      return {
        isError: true,
        success: false,
        error: `Failed to save issue: ${err?.message || 'Unexpected error.'}`
      };
    }

    return {
      isError: true,
      success: false,
      error: 'Failed to save issue: User must be signed in with an active cloud project.'
    };
  }
}
