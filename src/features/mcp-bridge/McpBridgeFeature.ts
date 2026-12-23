import * as THREE from 'three';
import type { Feature, FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import { supabase } from '../../core/Supabase';
import { isAppOwner, getCurrentUser } from '../../core/AuthService';
import {
  loadProjects,
  shareProject,
  getProjectShares,
  revokeAccess,
  enablePublicShare,
  disablePublicShare,
  getStoredLinkedModels,
  updateProjectLinks,
} from '../../core/ProjectService';
import { fetchComments, updateComment, deleteComment } from '../comments/CommentService';
import { STORAGE_KEYS } from '../../shared/Config';
import { getUnitIdFromRhino, getDefaultUnitMode, RHINO_UNIT_SYSTEMS, formatMeasurement, formatAreaAndVolume } from '../../shared/UnitUtils';
import { SceneInspectorService } from './SceneInspectorService';
import { SceneNavigationService } from './SceneNavigationService';
import { SceneClashVisualizer } from '../clash/SceneClashVisualizer';
import { ClashDetectionService } from '../clash';
import { VisibilityCriteriaFilter } from './VisibilityCriteriaFilter';
import { McpModalController } from './McpModalController';
import { WasmMcpRuntime } from './WasmMcpRuntime';
import './mcp-modal.css';

const LEGACY_TOOL_MAP: Record<string, { tool: string; resType: string }> = {
  'GET_ACTIVE_MODEL_REQUEST': { tool: 'get_active_model', resType: 'GET_ACTIVE_MODEL_RESPONSE' },
  'CAPTURE_VIEWPORT_REQUEST': { tool: 'capture_viewport', resType: 'CAPTURE_VIEWPORT_RESPONSE' },
  'EXPORT_MARKUP_PDF_REQUEST': { tool: 'export_markup_pdf', resType: 'EXPORT_MARKUP_PDF_RESPONSE' },
  'EXPORT_MARKUP_BCF_REQUEST': { tool: 'export_markup_bcf', resType: 'EXPORT_MARKUP_BCF_RESPONSE' },
  'EXPORT_IFC_REQUEST': { tool: 'export_ifc', resType: 'EXPORT_IFC_RESPONSE' },
  'EXPORT_DXF_REQUEST': { tool: 'export_section_dxf', resType: 'EXPORT_DXF_RESPONSE' },
  'SET_VIEW_STYLE_REQUEST': { tool: 'set_view_style', resType: 'SET_VIEW_STYLE_RESPONSE' },
  'TOGGLE_DATUMS_REQUEST': { tool: 'toggle_datums', resType: 'TOGGLE_DATUMS_RESPONSE' },
  'ZOOM_EXTENTS_REQUEST': { tool: 'zoom_extents', resType: 'ZOOM_EXTENTS_RESPONSE' },
  'FOCUS_ELEMENT_REQUEST': { tool: 'focus_element', resType: 'FOCUS_ELEMENT_RESPONSE' },
  'CREATE_MARKUP_REQUEST': { tool: 'create_markup', resType: 'CREATE_MARKUP_RESPONSE' },
  'CREATE_ISSUE_REQUEST': { tool: 'create_issue', resType: 'CREATE_ISSUE_RESPONSE' },
  'AUDIT_GEOMETRY_REQUEST': { tool: 'audit_geometry', resType: 'AUDIT_GEOMETRY_RESPONSE' },
  'CALCULATE_ZONE_TAKEOFFS_REQUEST': { tool: 'calculate_quantity_takeoffs', resType: 'CALCULATE_ZONE_TAKEOFFS_RESPONSE' },
  'CHECK_CLEARANCE_REQUEST': { tool: 'check_minimum_clearance', resType: 'CHECK_CLEARANCE_RESPONSE' },
  'DETECT_CLASHES_REQUEST': { tool: 'detect_geometric_clashes', resType: 'DETECT_CLASHES_RESPONSE' },
  'SET_CLIPPING_PLANE_REQUEST': { tool: 'set_clipping_plane', resType: 'SET_CLIPPING_PLANE_RESPONSE' },
  'FILTER_BY_STOREY_REQUEST': { tool: 'filter_by_storey', resType: 'FILTER_BY_STOREY_RESPONSE' },
};

const MCP_EVENT_TYPES = [
  'MCP_EXECUTE_TOOL_REQUEST',
  'SET_VISIBILITY',
  'HIGHLIGHT_CLASHES',
  ...Object.keys(LEGACY_TOOL_MAP),
];

/**
 * MCPBridgeFeature
 * Runs the client-side WASM MCP engine + WebMCP (navigator.modelContext)
 * and optional local desktop WebSocket bridge (ws://localhost:8765).
 */
export const MCPBridgeFeature: Feature = {
  id: 'mcp-bridge',

  init: (context: FeatureContext) => {
    const { world, projectManager } = context;
    McpModalController.init();
    let ws: WebSocket | null = null;
    let reconnectTimeout: any = null;
    let userChannel: any = null;
    let activeUserChannelId: string | null = null;

    let isLocalConnected = false;
    let isCloudConnected = false;
    let isWasmReady = false;
    let isMcpActive = false;
    let isSleeping = false;
    let sleepTimeout: any = null;
    let reconnectAttempts = 0;
    const MAX_RECONNECT_ATTEMPTS = 3;

    let activeModelData: {
      project?: any;
      model?: THREE.Object3D;
      units?: any;
      docStrings?: any[];
    } | null = null;

    const loadedFederatedModels = new Map<string, { project?: any; model: THREE.Object3D; units?: any; docStrings?: any[] }>();
    const clashVisualizer = new SceneClashVisualizer(world);

    const getActiveMode = (): 'cloud' | 'local' => {
      if (!isAppOwner()) return 'cloud';
      const stored = localStorage.getItem(STORAGE_KEYS.MCP_BRIDGE_MODE);
      return stored === 'local' ? 'local' : 'cloud';
    };

    const getTargetWsUrl = (): { url: string; isRemote: boolean } => {
      const token = localStorage.getItem(STORAGE_KEYS.MCP_AUTH_TOKEN) || (import.meta as any).env?.VITE_MCP_AUTH_TOKEN;
      const withAuth = (baseUrl: string): string => {
        if (!token || !token.trim()) return baseUrl;
        const sep = baseUrl.includes('?') ? '&' : '?';
        return `${baseUrl}${sep}token=${encodeURIComponent(token.trim())}`;
      };

      const mode = getActiveMode();
      if (mode === 'local' && isAppOwner()) {
        const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        const host = isLocalHost ? window.location.hostname : '127.0.0.1';
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return { url: withAuth(`${protocol}//${host}:8765`), isRemote: false };
      }

      const stored = localStorage.getItem(STORAGE_KEYS.MCP_REMOTE_URL);
      if (stored && stored.trim()) {
        let clean = stored.trim();
        if (clean.startsWith('http://')) clean = 'ws://' + clean.slice(7);
        else if (clean.startsWith('https://')) clean = 'wss://' + clean.slice(8);
        else if (!clean.startsWith('ws://') && !clean.startsWith('wss://')) {
          clean = (window.location.protocol === 'https:' ? 'wss:' : 'ws:') + clean;
        }
        return { url: withAuth(clean), isRemote: true };
      }

      return { url: '', isRemote: true };
    };

    const handleMCPAction = (type: string, data: any) => {
      if (type === 'SET_VISIBILITY') {
        VisibilityCriteriaFilter.apply(world, activeModelData, data);
        SceneInspectorService.clearCache();
      } else if (type === 'HIGHLIGHT_CLASHES') {
        clashVisualizer.highlightClashes(activeModelData, data);
      }
    };

    const getHostProjectId = (): string | undefined =>
      projectManager?.currentProject?.id || activeModelData?.project?.id || undefined;

    const getUnloadedLinkedModels = () => {
      const hostId = getHostProjectId();
      if (!hostId) return [];
      const stored = getStoredLinkedModels(hostId);
      return stored.filter((link) => !loadedFederatedModels.has(link.id));
    };

    const getAllLoadedStoreys = (): any[] => {
      const storeys: any[] = [];
      if (loadedFederatedModels.size > 0) {
        loadedFederatedModels.forEach((entry, id) => {
          const modelStoreys = entry.model?.userData?.storeys;
          if (Array.isArray(modelStoreys)) {
            const modelName = entry.project?.name || entry.model?.name || 'Model';
            modelStoreys.forEach((s: any) => storeys.push({ ...s, modelId: id, modelName }));
          }
        });
      } else if (Array.isArray(activeModelData?.model?.userData?.storeys)) {
        storeys.push(...activeModelData.model.userData.storeys);
      }
      return storeys;
    };

    const handleCheckClearance = (data: any) => {
      const rawLayers = (activeModelData?.model?.userData?.layers as any[]) || [];
      return ClashDetectionService.computeMinimumClearance(world, {
        sourceLayerPattern: data?.sourceLayerPattern,
        targetLayerPattern: data?.targetLayerPattern,
        maxThreshold: data?.maxThreshold,
        rawLayers,
      });
    };

    const handleDetectClashes = (data: any) => {
      const clashes = clashVisualizer.computeLiveMeshClashes(
        activeModelData,
        data?.sourceLayerPattern,
        data?.targetLayerPattern,
        Infinity,
        false,
        data?.tolerance
      );
      const summary = clashes.length > 0
        ? `Detected ${clashes.length} collision(s) between '${data?.sourceLayerPattern}' and '${data?.targetLayerPattern}'.`
        : `No collisions found between '${data?.sourceLayerPattern}' and '${data?.targetLayerPattern}'.`;
      handleMCPAction('HIGHLIGHT_CLASHES', { totalClashes: clashes.length, clashes, summary });
      return { totalClashes: clashes.length, clashes, summary };
    };

    const handleSetClippingPlane = (data: any) => {
      const { action = 'create', elevation, storeyName, flip } = data || {};
      if (action === 'clear') {
        eventBus.emit('CLEAR_CLIPPING_PLANES');
        return { success: true, action: 'clear' };
      }
      if (action === 'flip') {
        eventBus.emit('FLIP_CLIPPING_PLANES');
        return { success: true, action: 'flip' };
      }
      let targetElevation = elevation;
      if (typeof targetElevation !== 'number' && storeyName) {
        const storeys = getAllLoadedStoreys();
        const matched = storeys.find((s: any) => s.name?.toLowerCase() === storeyName.toLowerCase());
        if (matched && typeof matched.elevation === 'number') targetElevation = matched.elevation;
      }
      if (typeof targetElevation === 'number') {
        eventBus.emit('SLICE_STOREY_ELEVATION', { elevation: targetElevation, name: storeyName || 'Storey', flip: !!flip });
        return { success: true, action: 'create', elevation: targetElevation, storeyName };
      }
      return { success: false, error: 'Could not determine slice elevation from parameters.' };
    };

    const handleFilterByStorey = (data: any) => {
      const { storeyName, action = 'isolate' } = data || {};
      const meshes = Array.from(world.meshes || []) as THREE.Mesh[];
      const regex = new RegExp(storeyName, 'i');
      let affectedCount = 0;
      meshes.forEach((m) => {
        const sName = m.userData?.storeyName || '';
        const matches = regex.test(sName);
        if (action === 'isolate') {
          m.visible = matches;
          if (matches) affectedCount++;
        } else if (action === 'hide' && matches) {
          m.visible = false;
          affectedCount++;
        } else if (action === 'show' && matches) {
          m.visible = true;
          affectedCount++;
        }
      });
      return { success: true, storeyName, action, affectedCount };
    };

    // --- Universal EventBus MCP Action Dispatcher ---
    const executeMcpTool = (toolName: string, args: any): Promise<any> => {
      return new Promise((resolve) => {
        const actionEvent = `MCP_ACTION:${toolName}`;
        if (!eventBus.has(actionEvent)) {
          resolve({
            isError: true,
            error: `Tool '${toolName}' is disabled or not available in the active viewer session.`
          });
          return;
        }

        let resolved = false;
        const timer = setTimeout(() => {
          if (!resolved) {
            resolved = true;
            resolve({
              isError: true,
              error: `Timed out waiting for tool '${toolName}' to respond.`
            });
          }
        }, 15000);

        eventBus.emit(actionEvent, {
          args,
          respond: (data: any) => {
            if (!resolved) {
              resolved = true;
              clearTimeout(timer);
              resolve(data);
            }
          }
        });
      });
    };

    // Register built-in tool actions onto EventBus
    eventBus.on('MCP_ACTION:get_active_model', async ({ respond }) => {
      respond(
        await SceneInspectorService.inspectActiveSceneAsync(
          world,
          activeModelData,
          loadedFederatedModels,
          getUnloadedLinkedModels()
        )
      );
    });

    eventBus.on('MCP_ACTION:capture_viewport', async ({ args, respond }) => {
      const toVec3 = (val: unknown): [number, number, number] | null =>
        Array.isArray(val) &&
        val.length >= 3 &&
        val.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))
          ? [val[0], val[1], val[2]]
          : null;

      const fmtVec = (v: [number, number, number]) => `[${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}]`;
      const controls = world.camera?.controls as any;
      const prevCam = world.camera?.three?.position.clone() || new THREE.Vector3(0, 0, 5);
      const prevTarget = controls?.getTarget ? controls.getTarget(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);

      let camVec = toVec3(args?.cameraPosition);
      let targetVec = toVec3(args?.target);
      let pinVec: [number, number, number] | null = null;

      const issueId = typeof args?.issueId === 'string' ? args.issueId.trim() : '';
      if (issueId) {
        const projectId = getHostProjectId();
        if (projectId) {
          const comments = await fetchComments(projectId);
          const match = comments.find((c) => c.id === issueId);
          if (match) {
            pinVec = [match.x, match.y, match.z];
            if (!camVec && typeof match.cam_x === 'number' && typeof match.cam_y === 'number' && typeof match.cam_z === 'number') {
              camVec = [match.cam_x, match.cam_y, match.cam_z];
            }
            if (!targetVec) {
              if (typeof match.target_x === 'number' && typeof match.target_y === 'number' && typeof match.target_z === 'number') {
                targetVec = [match.target_x, match.target_y, match.target_z];
              } else {
                targetVec = [match.x, match.y, match.z];
              }
            }
          }
        }
      }

      const movedCamera = Boolean((camVec || targetVec) && controls?.setLookAt);
      let finalCam: [number, number, number] = [prevCam.x, prevCam.y, prevCam.z];
      let finalTarget: [number, number, number] = [prevTarget.x, prevTarget.y, prevTarget.z];

      if (movedCamera) {
        if (camVec && targetVec) {
          finalCam = camVec;
          finalTarget = targetVec;
        } else if (targetVec) {
          const offset = prevCam.clone().sub(prevTarget);
          finalTarget = targetVec;
          finalCam = [targetVec[0] + offset.x, targetVec[1] + offset.y, targetVec[2] + offset.z];
        } else if (camVec) {
          finalCam = camVec;
          finalTarget = [prevTarget.x, prevTarget.y, prevTarget.z];
        }
        controls.setLookAt(finalCam[0], finalCam[1], finalCam[2], finalTarget[0], finalTarget[1], finalTarget[2], false);
        if (typeof controls.update === 'function') controls.update(0);
      }

      const captured = SceneNavigationService.captureViewportWithMeta(world);

      if (movedCamera && args?.restoreCamera === true) {
        controls.setLookAt(prevCam.x, prevCam.y, prevCam.z, prevTarget.x, prevTarget.y, prevTarget.z, false);
        if (typeof controls.update === 'function') controls.update(0);
      }

      if (!captured) {
        respond({ isError: true, error: 'Could not capture 3D viewport snapshot.' });
        return;
      }

      const coordParts = [`Camera: ${fmtVec(finalCam)}`, `Target: ${fmtVec(finalTarget)}`];
      if (pinVec) coordParts.unshift(`Pin: ${fmtVec(pinVec)}`);
      respond({
        ...captured,
        text: `Captured 3D viewport snapshot (${captured.width}x${captured.height}) — ${coordParts.join(', ')}.`,
      });
    });

    eventBus.on('MCP_ACTION:export_markup_pdf', ({ respond }) => {
      eventBus.emit('TRIGGER_PDF_EXPORT', { callback: (res: any) => respond(res) });
    });

    eventBus.on('MCP_ACTION:export_markup_bcf', ({ respond }) => {
      eventBus.emit('TRIGGER_BCF_EXPORT', { callback: (res: any) => respond(res) });
    });

    eventBus.on('MCP_ACTION:export_ifc', ({ args, respond }) => {
      eventBus.emit('TRIGGER_IFC_EXPORT', { forceSelectedOnly: Boolean(args?.selectedOnly) });
      respond({ success: true, message: 'IFC export triggered in browser.' });
    });

    eventBus.on('MCP_ACTION:export_section_dxf', ({ args, respond }) => {
      const titleEl = document.getElementById('header-project-title');
      const projName = args?.projectName || activeModelData?.project?.name || titleEl?.textContent?.trim() || 'Prevue_Section';
      eventBus.emit('SECTION_EXPORT_DXF', { projectName: projName });
      respond({ success: true, projectName: projName });
    });

    eventBus.on('MCP_ACTION:focus_element', ({ args, respond }) => {
      const success = SceneNavigationService.focusCamera(world, activeModelData, args?.coordinates, args?.layerName, args?.distance);
      respond({ success });
    });

    eventBus.on('MCP_ACTION:create_markup', ({ args, respond }) => {
      eventBus.emit('MARKUP_ADD_ANNOTATION', args);
      respond({ success: true });
    });

    eventBus.on('MCP_ACTION:create_issue', async ({ args, respond }) => {
      const result = await SceneInspectorService.createPunchIssue(world, activeModelData, args, getHostProjectId());
      respond(result);
    });

    eventBus.on('MCP_ACTION:audit_geometry', ({ respond }) => {
      respond(SceneInspectorService.auditSceneGeometry(world, activeModelData));
    });

    eventBus.on('MCP_ACTION:calculate_quantity_takeoffs', async ({ args, respond }) => {
      const scene = (await SceneInspectorService.inspectActiveSceneAsync(
        world,
        activeModelData,
        loadedFederatedModels,
        getUnloadedLinkedModels()
      )) as any;
      if (scene?.status === 'no_model_loaded') {
        respond(scene);
        return;
      }
      const groupBy = args?.groupBy || 'all';
      const filterRegex = args?.filterPattern ? new RegExp(args.filterPattern, 'i') : null;
      const filterEntries = (entries: Record<string, any> = {}) =>
        Object.fromEntries(Object.entries(entries).filter(([k]) => !filterRegex || filterRegex.test(k)));

      const qto: Record<string, any> = {};
      if (groupBy === 'layer' || groupBy === 'all') {
        qto.byLayer = filterEntries(scene.quantityTakeoffs?.byLayer);
      }
      if (groupBy === 'material' || groupBy === 'all') {
        qto.byMaterial = filterEntries(scene.quantityTakeoffs?.byMaterial);
      }

      const unitId = getUnitIdFromRhino(scene.unitId ?? scene.units);
      const unitMode = (args?.unitMode || 'auto') as any;
      const formattedTotals = formatAreaAndVolume(scene.totalArea || 0, scene.totalVolume || 0, unitId, unitMode);

      respond({
        status: scene.status,
        modelName: scene.modelName,
        units: scene.units,
        unitId: scene.unitId ?? unitId,
        unitName: scene.unitName || (RHINO_UNIT_SYSTEMS[unitId]?.name ?? 'Meters'),
        displayUnit: unitMode === 'auto' ? getDefaultUnitMode(unitId) : unitMode,
        formattedArea: formattedTotals.areaStr,
        formattedVolume: formattedTotals.volStr,
        meshCount: scene.meshCount,
        totalArea: scene.totalArea,
        totalVolume: scene.totalVolume,
        quantityTakeoffs: qto,
      });
    });

    eventBus.on('MCP_ACTION:check_minimum_clearance', ({ args, respond }) => {
      respond(handleCheckClearance(args));
    });

    eventBus.on('MCP_ACTION:detect_geometric_clashes', ({ args, respond }) => {
      respond(handleDetectClashes(args));
    });

    eventBus.on('MCP_ACTION:set_clipping_plane', ({ args, respond }) => {
      respond(handleSetClippingPlane(args));
    });

    eventBus.on('MCP_ACTION:filter_by_storey', ({ args, respond }) => {
      respond(handleFilterByStorey(args));
    });

    eventBus.on('MCP_ACTION:set_visibility_by_criteria', ({ args, respond }) => {
      const counts = VisibilityCriteriaFilter.apply(world, activeModelData, args);
      SceneInspectorService.clearCache();
      respond({ success: true, action: args?.action, ...counts });
    });

    eventBus.on('MCP_ACTION:set_view_style', ({ args, respond }) => {
      if (args?.mode) eventBus.emit('VIEW_MODE_SET', args.mode);
      if (typeof args?.shadows === 'boolean') eventBus.emit('SHADOWS_SET', args.shadows);
      if (typeof args?.lines === 'boolean') eventBus.emit('LINES_SET', args.lines);
      respond({ success: true, ...args });
    });

    eventBus.on('MCP_ACTION:toggle_datums', ({ args, respond }) => {
      if (typeof args?.levelsVisible === 'boolean') eventBus.emit('SET_3D_LEVELS_VISIBLE', { visible: args.levelsVisible });
      if (typeof args?.gridsVisible === 'boolean') eventBus.emit('SET_3D_GRIDS_VISIBLE', { visible: args.gridsVisible });
      respond({ success: true, ...args });
    });

    eventBus.on('MCP_ACTION:zoom_extents', ({ respond }) => {
      eventBus.emit('UI_ZOOM_EXTENTS');
      respond({ success: true });
    });

    eventBus.on('MCP_ACTION:list_projects', async ({ args, respond }) => {
      try {
        const { projects } = await loadProjects(Boolean(args?.forceRefresh));
        const hostId = getHostProjectId();
        const loaded = Array.from(loadedFederatedModels.entries()).map(([id, entry]) => ({
          id,
          name: entry.project?.name || entry.model?.name || 'Loaded Model',
          format: entry.project?.format || entry.model?.userData?.format || 'unknown',
          isHost: id === hostId,
          position: entry.model?.position
            ? [
                Number(entry.model.position.x.toFixed(3)),
                Number(entry.model.position.y.toFixed(3)),
                Number(entry.model.position.z.toFixed(3)),
              ]
            : [0, 0, 0],
          rotationZ: entry.model?.rotation
            ? Number(((entry.model.rotation.z * 180) / Math.PI).toFixed(2))
            : 0,
        }));
        const unloadedLinks = getUnloadedLinkedModels().map((link) => ({
          id: link.id,
          name: link.name || 'Linked Model',
          format: link.format || 'unknown',
          loaded: false,
        }));
        respond({
          loadedModels: loaded,
          ...(unloadedLinks.length > 0 ? { unloadedLinkedModels: unloadedLinks } : {}),
          cloudProjects: projects.map((p: any) => ({
            id: p.id,
            name: p.name,
            format: p.format || p.type || 'unknown',
            url: `${window.location.origin}/?project=${encodeURIComponent(p.id)}`,
            fileUrl: p.file_url || p.url,
          })),
        });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to list projects' });
      }
    });

    const resolveTargetProject = async (args: any) => {
      if (args?.projectId) {
        const { projects } = await loadProjects(false);
        const found = projects.find((p: any) => p.id === args.projectId);
        if (found) return found;
        throw new Error(`Project '${args.projectId}' not found in your account.`);
      }
      if (args?.url) {
        const url = String(args.url).trim();
        const inferredName = args.name || url.split('/').pop()?.split('?')[0] || 'Linked Model';
        return {
          id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: inferredName,
          file_url: url,
          url,
          format: args.format || inferredName.split('.').pop()?.toLowerCase(),
        };
      }
      throw new Error('Provide either projectId or url.');
    };

    eventBus.on('MCP_ACTION:open_model', async ({ args, respond }) => {
      try {
        if (!projectManager) throw new Error('ProjectManager unavailable.');
        const project = await resolveTargetProject(args);
        await projectManager.loadProject(project as any, { incremental: false });
        const scene = await SceneInspectorService.inspectActiveSceneAsync(
          world,
          activeModelData,
          loadedFederatedModels,
          getUnloadedLinkedModels()
        );
        respond({ success: true, mode: 'open', projectId: project.id, name: project.name, scene });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to open model' });
      }
    });

    eventBus.on('MCP_ACTION:link_model', async ({ args, respond }) => {
      try {
        if (!projectManager) throw new Error('ProjectManager unavailable.');
        const project = await resolveTargetProject(args);
        await projectManager.loadProject(project as any, { incremental: true });
        if (Array.isArray(args?.position) || typeof args?.rotationZ === 'number') {
          const loaded = projectManager.loadedModels?.get(project.id);
          if (loaded) {
            if (Array.isArray(args?.position) && args.position.length === 3) {
              loaded.position.set(args.position[0], args.position[1], args.position[2]);
            }
            if (typeof args?.rotationZ === 'number') {
              loaded.rotation.z = (args.rotationZ * Math.PI) / 180;
            }
            SceneInspectorService.clearCache();
          }
        }
        const scene = await SceneInspectorService.inspectActiveSceneAsync(
          world,
          activeModelData,
          loadedFederatedModels,
          getUnloadedLinkedModels()
        );
        respond({ success: true, mode: 'link', modelId: project.id, name: project.name, scene });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to link model' });
      }
    });

    eventBus.on('MCP_ACTION:unlink_model', ({ args, respond }) => {
      if (!args?.modelId) {
        respond({ isError: true, error: 'modelId is required' });
        return;
      }
      eventBus.emit('PROJECT_REMOVE_LINK', { modelId: args.modelId });
      respond({ success: true, modelId: args.modelId });
    });

    eventBus.on('MCP_ACTION:set_camera_view', ({ args, respond }) => {
      let applied = false;
      if (args?.projection) {
        const p = String(args.projection).toLowerCase();
        const mode = p.startsWith('ortho') ? 'Ortho' : p.startsWith('fps') ? 'FPS' : 'Persp';
        if (eventBus.has('CAMERA_SET_MODE')) {
          eventBus.emit('CAMERA_SET_MODE', mode);
          applied = true;
        }
      }
      if (args?.view) {
        const ok = SceneNavigationService.setStandardView(world, activeModelData, String(args.view));
        applied = applied || ok;
      }
      if (!applied && (args?.projection || args?.view)) {
        respond({ isError: true, error: `Could not apply camera view/projection: ${JSON.stringify(args)}` });
        return;
      }
      respond({ success: true, ...args });
    });

    eventBus.on('MCP_ACTION:set_sun_position', ({ args, respond }) => {
      let applied = false;
      if (typeof args?.enabled === 'boolean' && eventBus.has('SHADOWS_SET')) {
        eventBus.emit('SHADOWS_SET', args.enabled);
        applied = true;
      }
      if (eventBus.has('SUN_SET_PARAMS')) {
        eventBus.emit('SUN_SET_PARAMS', args || {});
        applied = true;
      }
      respond({
        success: applied,
        ...args,
        ...(!applied ? { warning: 'Sun angle controls are not yet wired to SUN_SET_PARAMS.' } : {}),
      });
    });

    eventBus.on('MCP_ACTION:toggle_ambient_occlusion', ({ args, respond }) => {
      if (typeof args?.enabled === 'boolean') eventBus.emit('AO_SET', args.enabled);
      if (typeof args?.intensity === 'number') eventBus.emit('AO_INTENSITY_CHANGED', { intensity: args.intensity });
      respond({ success: true, ...args });
    });

    eventBus.on('MCP_ACTION:set_section_box', ({ args, respond }) => {
      const action = args?.action;
      if (action === 'fit_selection') eventBus.emit('SECTION_BOX_FIT_SELECTION');
      else if (action === 'reset') eventBus.emit('RESET_SECTION_BOX');
      else if (action === 'clear') eventBus.emit('CLEAR_CLIPPING_PLANES');
      else {
        respond({ isError: true, error: `Unsupported set_section_box action '${action}'.` });
        return;
      }
      respond({ success: true, action });
    });

    eventBus.on('MCP_ACTION:toggle_sheets_mode', ({ args, respond }) => {
      const sheets: Array<{ index: number; id?: number; name: string; modelId?: string; modelName?: string }> = [];
      let idx = 0;
      const pushSheets = (entry: any, modelId?: string) => {
        const modelSheets = entry?.model?.userData?.sheets as any[];
        if (!Array.isArray(modelSheets)) return;
        const modelName = entry?.project?.name || entry?.model?.name || 'Model';
        modelSheets.forEach((s: any) => {
          sheets.push({
            index: idx++,
            ...(typeof s?.id === 'number' ? { id: s.id } : {}),
            name: s?.name || s?.title || `Sheet ${idx}`,
            ...(modelId ? { modelId, modelName } : {}),
          });
        });
      };
      if (loadedFederatedModels.size > 0) {
        loadedFederatedModels.forEach((entry, id) => pushSheets(entry, id));
      } else {
        pushSheets(activeModelData);
      }
      if (args?.enabled === true) {
        const isOpen = document.body.classList.contains('is-sheets-mode');
        if (!isOpen) eventBus.emit('TOGGLE_RVT_SHEETS');
      } else if (args?.enabled === false) {
        eventBus.emit('CLOSE_RVT_SHEETS');
      }
      if (typeof args?.sheetIndex === 'number') {
        eventBus.emit('SHEET_SELECT', args.sheetIndex);
      }
      respond({
        success: true,
        sheetsCount: sheets.length,
        sheets,
      });
    });

    eventBus.on('MCP_ACTION:navigate_home', ({ respond }) => {
      eventBus.emit('UI_NAVIGATE_HOME');
      respond({ success: true });
    });

    eventBus.on('MCP_ACTION:batch_execute', async ({ args, respond }) => {
      const calls = Array.isArray(args?.calls) ? args.calls : [];
      const stopOnError = Boolean(args?.stopOnError);
      const results: any[] = [];

      const blockedInBatch = new Set(['batch_execute', 'unlink_model', 'navigate_home', 'manage_sharing']);
      for (const step of calls) {
        const toolName = step?.tool;
        if (
          !toolName ||
          blockedInBatch.has(toolName) ||
          (toolName === 'manage_issue' && step?.args?.action === 'delete')
        ) {
          const errRes = {
            tool: toolName || 'unknown',
            isError: true,
            error: `'${toolName || 'unknown'}' cannot be run inside batch_execute. Call it directly with explicit user confirmation.`,
          };
          results.push(errRes);
          if (stopOnError) break;
          continue;
        }
        const stepRes = await wasmRuntime.executeValidatedTool(toolName, step?.args || {});
        results.push({ tool: toolName, result: stepRes });
        if (stopOnError && stepRes?.isError) break;
      }

      respond({
        success: !results.some((r) => r.isError || r.result?.isError),
        executedCount: results.length,
        results,
      });
    });

    eventBus.on('MCP_ACTION:manage_issue', async ({ args, respond }) => {
      try {
        const action = String(args?.action || '');
        const issueId = String(args?.issueId || '').trim();
        if (!issueId) throw new Error('issueId is required.');

        if (action === 'delete') {
          const ok = await deleteComment(issueId);
          if (!ok) throw new Error('Failed to delete issue.');
          eventBus.emit('COMMENT_DELETED', issueId);
          respond({ success: true, action, issueId });
          return;
        }

        const updates: Record<string, any> = {};
        if (action === 'resolve') updates.is_completed = true;
        else if (action === 'reopen') updates.is_completed = false;
        else if (action === 'update') {
          if (typeof args?.title === 'string') updates.title = args.title;
          if (typeof args?.description === 'string') updates.description = args.description;
          if (typeof args?.priority === 'string') updates.priority = args.priority;
          if (typeof args?.assigneeEmail === 'string') updates.assignee_email = args.assigneeEmail;
          if (Object.keys(updates).length === 0) {
            throw new Error('Provide at least one field to update (title, description, priority, assigneeEmail).');
          }
        } else {
          throw new Error(`Unsupported manage_issue action '${action}'.`);
        }

        const ok = await updateComment(issueId, updates);
        if (!ok) throw new Error('Failed to update issue.');
        eventBus.emit('COMMENT_UPDATED', { id: issueId, ...updates });
        respond({ success: true, action, issueId, updates });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to manage issue.' });
      }
    });

    eventBus.on('MCP_ACTION:history_action', ({ args, respond }) => {
      const action = args?.action === 'redo' ? 'redo' : 'undo';
      const eventName = action === 'undo' ? 'HISTORY_UNDO' : 'HISTORY_REDO';
      const btnId = action === 'undo' ? 'btn-undo' : 'btn-redo';
      if (eventBus.has(eventName)) {
        eventBus.emit(eventName);
      } else {
        document.getElementById(btnId)?.click();
      }
      respond({ success: true, action });
    });

    eventBus.on('MCP_ACTION:set_theme', ({ args, respond }) => {
      const requested = String(args?.theme || 'toggle');
      const currentDark = document.body.classList.contains('dark-mode') || document.documentElement.getAttribute('data-theme') === 'dark';
      const targetTheme = requested === 'toggle' ? (currentDark ? 'light' : 'dark') : (requested === 'light' ? 'light' : 'dark');
      const themeToggle = document.getElementById('theme-toggle') as HTMLElement | null;
      if (themeToggle && ((targetTheme === 'dark') !== currentDark)) {
        themeToggle.click();
      } else {
        document.documentElement.setAttribute('data-theme', targetTheme);
        document.body.classList.toggle('dark-mode', targetTheme === 'dark');
        document.body.classList.toggle('light-mode', targetTheme === 'light');
        try { localStorage.setItem('prevue_theme', targetTheme); } catch {}
      }
      eventBus.emit('THEME_CHANGED', targetTheme);
      respond({ success: true, theme: targetTheme });
    });

    eventBus.on('MCP_ACTION:toggle_panel', ({ args, respond }) => {
      const panel = String(args?.panel || '');
      const open = typeof args?.open === 'boolean' ? args.open : undefined;
      if (panel === 'sheets') {
        const isOpen = document.body.classList.contains('is-sheets-mode');
        const next = open === undefined ? !isOpen : open;
        if (next && !isOpen) eventBus.emit('TOGGLE_RVT_SHEETS');
        else if (!next && isOpen) eventBus.emit('CLOSE_RVT_SHEETS');
        respond({ success: true, panel, open: next });
        return;
      }
      if (panel === 'share') {
        const proj = projectManager?.currentProject || activeModelData?.project;
        if (!proj) {
          respond({ isError: true, error: 'No active project open to share.' });
          return;
        }
        const modal = document.getElementById('modal-project-access');
        if (open === false) modal?.classList.add('hidden');
        else {
          const shareBtn = document.getElementById('btn-share');
          if (!shareBtn) {
            respond({ isError: true, error: 'Share button is not available in the current view.' });
            return;
          }
          shareBtn.click();
        }
        respond({ success: true, panel, open: open !== false });
        return;
      }
      if (panel === 'mcp') {
        const modal = document.getElementById('modal-mcp-config');
        if (!modal) {
          respond({ isError: true, error: 'MCP modal not found.' });
          return;
        }
        const isHidden = modal.classList.contains('hidden');
        const next = open === undefined ? isHidden : open;
        modal.classList.toggle('hidden', !next);
        respond({ success: true, panel, open: next });
        return;
      }
      const panelButtonMap: Record<string, string> = {
        hierarchy: 'btn-toggle-hierarchy',
        comments: 'btn-toggle-comments',
        properties: 'btn-toggle-properties',
      };
      const elId = panelButtonMap[panel];
      if (!elId) {
        respond({ isError: true, error: `Unknown panel '${panel}'.` });
        return;
      }
      const btn = document.getElementById(elId);
      if (!btn) {
        respond({ isError: true, error: `Panel toggle '${elId}' not available in the current view.` });
        return;
      }
      btn.click();
      respond({ success: true, panel, open: open ?? true });
    });

    eventBus.on('MCP_ACTION:manage_sharing', async ({ args, respond }) => {
      try {
        const action = String(args?.action || 'get');
        const projectId = String(args?.projectId || projectManager?.currentProject?.id || activeModelData?.project?.id || '').trim();
        if (!projectId) throw new Error('No active project found. Pass projectId or open a model first.');

        if (action === 'get') {
          const shares = await getProjectShares(projectId);
          const current = projectManager?.currentProject || activeModelData?.project;
          respond({
            success: true,
            projectId,
            publicEnabled: Boolean(current?.public_token),
            publicUrl: current?.public_token
              ? `${window.location.origin}/?project=${encodeURIComponent(projectId)}&token=${encodeURIComponent(current.public_token)}`
              : null,
            sharedWith: shares,
          });
          return;
        }

        if (action === 'enable_public') {
          const token = await enablePublicShare(projectId);
          if (!token) throw new Error('Failed to enable public sharing.');
          respond({
            success: true,
            projectId,
            publicEnabled: true,
            publicUrl: `${window.location.origin}/?project=${encodeURIComponent(projectId)}&token=${encodeURIComponent(token)}`,
          });
          return;
        }

        if (action === 'disable_public') {
          const ok = await disablePublicShare(projectId);
          if (!ok) throw new Error('Failed to disable public sharing.');
          respond({ success: true, projectId, publicEnabled: false });
          return;
        }

        if (action === 'share_with_email') {
          const email = String(args?.email || '').trim().toLowerCase();
          if (!email) throw new Error('email is required.');
          const ok = await shareProject(projectId, email);
          if (!ok) throw new Error(`Failed to share project with ${email}.`);
          respond({ success: true, projectId, email, action });
          return;
        }

        if (action === 'revoke_email') {
          const email = String(args?.email || '').trim().toLowerCase();
          if (!email) throw new Error('email is required.');
          const shares = await getProjectShares(projectId);
          const match = shares.find((s) => s.email.toLowerCase() === email);
          if (!match) throw new Error(`No share entry found for ${email}.`);
          const ok = await revokeAccess(match.id);
          if (!ok) throw new Error(`Failed to revoke access for ${email}.`);
          respond({ success: true, projectId, email, action });
          return;
        }

        throw new Error(`Unsupported manage_sharing action '${action}'.`);
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to manage sharing.' });
      }
    });

    eventBus.on('MCP_ACTION:align_model', async ({ args, respond }) => {
      try {
        const modelId = String(args?.modelId || '').trim();
        if (!modelId) throw new Error('modelId is required.');
        const loaded = projectManager?.loadedModels?.get(modelId);
        if (!loaded) throw new Error(`Linked model '${modelId}' is not currently loaded.`);

        let nextPos = { x: loaded.position.x, y: loaded.position.y, z: loaded.position.z };
        let nextRot = {
          x: (loaded.rotation.x * 180) / Math.PI,
          y: (loaded.rotation.y * 180) / Math.PI,
          z: (loaded.rotation.z * 180) / Math.PI,
        };
        let rmse: number | undefined;

        const srcPts = Array.isArray(args?.sourcePoints) ? args.sourcePoints : null;
        const tgtPts = Array.isArray(args?.targetPoints) ? args.targetPoints : null;
        if (srcPts && tgtPts && srcPts.length >= 2 && tgtPts.length >= 2) {
          const count = Math.min(srcPts.length, tgtPts.length, 3);
          const s0 = srcPts[0];
          const t0 = tgtPts[0];
          const s1 = srcPts[1];
          const t1 = tgtPts[1];
          const srcAngle = Math.atan2(s1[1] - s0[1], s1[0] - s0[0]);
          const tgtAngle = Math.atan2(t1[1] - t0[1], t1[0] - t0[0]);
          const deltaZ = tgtAngle - srcAngle;
          const cosZ = Math.cos(deltaZ);
          const sinZ = Math.sin(deltaZ);

          // Average translation across matched points after Z rotation
          let tx = 0;
          let ty = 0;
          let tz = 0;
          for (let i = 0; i < count; i++) {
            const s = srcPts[i];
            const t = tgtPts[i];
            tx += t[0] - (s[0] * cosZ - s[1] * sinZ);
            ty += t[1] - (s[0] * sinZ + s[1] * cosZ);
            tz += (t[2] || 0) - (s[2] || 0);
          }
          tx /= count;
          ty /= count;
          tz /= count;

          let sqErr = 0;
          for (let i = 0; i < count; i++) {
            const s = srcPts[i];
            const t = tgtPts[i];
            const px = s[0] * cosZ - s[1] * sinZ + tx;
            const py = s[0] * sinZ + s[1] * cosZ + ty;
            const pz = (s[2] || 0) + tz;
            sqErr += (px - t[0]) ** 2 + (py - t[1]) ** 2 + (pz - (t[2] || 0)) ** 2;
          }
          rmse = Math.sqrt(sqErr / count);
          nextPos = { x: tx, y: ty, z: tz };
          nextRot.z = (deltaZ * 180) / Math.PI;
        } else {
          if (Array.isArray(args?.position) && args.position.length === 3) {
            nextPos = { x: Number(args.position[0]), y: Number(args.position[1]), z: Number(args.position[2]) };
          }
          if (Array.isArray(args?.rotation) && args.rotation.length === 3) {
            nextRot = { x: Number(args.rotation[0]), y: Number(args.rotation[1]), z: Number(args.rotation[2]) };
          } else if (typeof args?.rotationZ === 'number') {
            nextRot.z = args.rotationZ;
          }
        }

        loaded.position.set(nextPos.x, nextPos.y, nextPos.z);
        loaded.rotation.set(
          (nextRot.x * Math.PI) / 180,
          (nextRot.y * Math.PI) / 180,
          (nextRot.z * Math.PI) / 180
        );
        loaded.updateMatrixWorld(true);

        const hostId = projectManager?.currentProject?.id || activeModelData?.project?.id;
        let persisted = false;
        if (hostId) {
          const links = getStoredLinkedModels(hostId);
          const idx = links.findIndex((l) => l.id === modelId);
          if (idx >= 0) {
            links[idx] = {
              ...links[idx],
              position: nextPos,
              rotation: nextRot,
              rotationZ: nextRot.z,
            };
            persisted = await updateProjectLinks(hostId, links);
          }
        }

        SceneInspectorService.clearCache();
        respond({
          success: true,
          modelId,
          position: nextPos,
          rotation: nextRot,
          rotationZ: nextRot.z,
          ...(rmse !== undefined ? { rmse } : {}),
          persisted,
        });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to align model.' });
      }
    });

    eventBus.on('MCP_ACTION:list_issues', async ({ args, respond }) => {
      try {
        const projectId = String(projectManager?.currentProject?.id || activeModelData?.project?.id || '').trim();
        if (!projectId) throw new Error('No active project loaded.');
        const includeCompleted = args?.includeCompleted !== false;
        const comments = await fetchComments(projectId);
        const filtered = includeCompleted ? comments : comments.filter((c) => !c.is_completed);
        respond({
          success: true,
          projectId,
          count: filtered.length,
          issues: filtered.map((c) => ({
            id: c.id,
            title: c.title,
            description: c.description,
            priority: c.priority || 'medium',
            isCompleted: Boolean(c.is_completed),
            authorEmail: c.author_email,
            assigneeEmail: c.assignee_email || null,
            position: { x: c.x, y: c.y, z: c.z },
            camera: c.cam_x !== null && c.cam_x !== undefined ? { x: c.cam_x, y: c.cam_y, z: c.cam_z } : null,
            target: c.target_x !== null && c.target_x !== undefined ? { x: c.target_x, y: c.target_y, z: c.target_z } : null,
            createdAt: c.created_at,
          })),
        });
      } catch (err: any) {
        respond({ isError: true, error: err?.message || 'Failed to list issues.' });
      }
    });

    eventBus.on('MCP_ACTION:measure_between_points', ({ args, respond }) => {
      const a = args?.pointA;
      const b = args?.pointB;
      if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) {
        respond({ isError: true, error: 'pointA and pointB [x, y, z] arrays are required.' });
        return;
      }
      const dx = Number(b[0]) - Number(a[0]);
      const dy = Number(b[1]) - Number(a[1]);
      const dz = Number(b[2] || 0) - Number(a[2] || 0);
      const horizontal = Math.hypot(dx, dy);
      const distance = Math.hypot(dx, dy, dz);
      const unitId = getUnitIdFromRhino(activeModelData?.units ?? projectManager?.modelUnitId);
      const unitInfo = RHINO_UNIT_SYSTEMS[unitId] || RHINO_UNIT_SYSTEMS[4];
      const unitMode = (args?.unitMode || 'auto') as any;
      respond({
        success: true,
        distance: Number(distance.toFixed(4)),
        deltaXY: Number(horizontal.toFixed(4)),
        deltaZ: Number(dz.toFixed(4)),
        unitId,
        unitName: unitInfo.name,
        displayUnit: unitMode === 'auto' ? getDefaultUnitMode(unitId) : unitMode,
        formattedDistance: formatMeasurement(distance, unitId, unitMode),
        formattedDeltaXY: formatMeasurement(horizontal, unitId, unitMode),
        formattedDeltaZ: formatMeasurement(dz, unitId, unitMode),
        pointA: { x: Number(a[0]), y: Number(a[1]), z: Number(a[2] || 0) },
        pointB: { x: Number(b[0]), y: Number(b[1]), z: Number(b[2] || 0) },
      });
    });

    eventBus.on('MCP_ACTION:list_rooms', ({ respond }) => {
      const rooms: any[] = [];
      const pushRooms = (entry: any, modelId?: string) => {
        const modelRooms =
          (entry?.project?.room_tags as any[]) ||
          (entry?.model?.userData?.roomTags as any[]) ||
          [];
        const modelName = entry?.project?.name || entry?.model?.name || 'Model';
        modelRooms.forEach((r: any) => {
          rooms.push({
            id: r.id,
            name: r.name,
            number: r.number || null,
            area: r.area || null,
            volume: r.volume || null,
            level: r.level || null,
            department: r.department || null,
            ...(modelId ? { modelId, modelName } : {}),
          });
        });
      };
      if (loadedFederatedModels.size > 0) {
        loadedFederatedModels.forEach((entry, id) => pushRooms(entry, id));
      } else {
        pushRooms(activeModelData);
      }
      respond({
        success: true,
        count: rooms.length,
        rooms,
      });
    });

    eventBus.on('MCP_ACTION:set_viewport_layout', ({ args, respond }) => {
      const layout = Number(args?.layout);
      if (layout !== 1 && layout !== 2 && layout !== 4) {
        respond({ isError: true, error: 'layout must be 1, 2, or 4.' });
        return;
      }
      const layoutBtn = document.querySelector<HTMLElement>(
        `[data-layout="${layout}"], #btn-layout-${layout}, #layout-btn-${layout}`
      );
      if (layoutBtn) {
        layoutBtn.click();
        respond({ success: true, layout });
        return;
      }
      if (eventBus.has('VIEWPORT_SET_LAYOUT')) {
        eventBus.emit('VIEWPORT_SET_LAYOUT', layout);
        respond({ success: true, layout });
        return;
      }
      respond({ isError: true, error: `Viewport layout control for '${layout}' is not available in the current view.` });
    });

    eventBus.on('MCP_ACTION:set_color_mode', ({ args, respond }) => {
      const mode = args?.mode === 'category' ? 'category' : 'material';
      eventBus.emit('COLOR_MODE_SET', mode);
      respond({ success: true, mode });
    });

    const dispatchMcpRequest = async (
      type: string,
      data: any,
      sendReply: (responseType: string, responseData: any) => void
    ) => {
      // 1. Universal Tool Dispatch (validated via Rust WASM engine)
      if (type === 'MCP_EXECUTE_TOOL_REQUEST') {
        const { tool, args } = data || {};
        const result = await wasmRuntime.executeValidatedTool(tool, args || {});
        sendReply('MCP_EXECUTE_TOOL_RESPONSE', result);
        return;
      }

      // 2. Legacy Request Event Mappings (Backward Compatibility)
      if (LEGACY_TOOL_MAP[type]) {
        const { tool, resType } = LEGACY_TOOL_MAP[type];
        const result = await executeMcpTool(tool, data);
        sendReply(resType, result);
        return;
      }

      handleMCPAction(type, data);
    };

    const wasmRuntime = new WasmMcpRuntime(executeMcpTool);

    const emitMCPStatus = () => {
      const { url: targetUrl, isRemote } = getTargetWsUrl();
      const currentMode = getActiveMode();
      const wasmStatus = wasmRuntime.getStatus();
      const connected = currentMode === 'local'
        ? isLocalConnected
        : (isCloudConnected || isWasmReady || (isRemote && isLocalConnected));
      const statusMode = currentMode === 'local' ? 'local' : (isRemote && isLocalConnected ? 'tunnel' : 'cloud');
      eventBus.emit('MCP_STATUS_CHANGED', {
        connected,
        mode: statusMode,
        activeMode: currentMode,
        url: targetUrl,
        isOwner: isAppOwner(),
        ...wasmStatus,
      });
    };

    const activateWasmRuntime = async () => {
      isWasmReady = await wasmRuntime.init();
      emitMCPStatus();
    };

    const bindChannelHandlers = (channel: any) => {
      MCP_EVENT_TYPES.forEach((eventType) => {
        channel.on('broadcast', { event: eventType }, async ({ payload }: any) => {
          await dispatchMcpRequest(eventType, payload, (resType, resData) => {
            channel.send({
              type: 'broadcast',
              event: resType,
              payload: { requestId: payload?.requestId, data: resData },
            });
          });
        });
      });
    };

    const setupUserChannel = (userId: string | null | undefined, forceReconnect: boolean = false) => {
      if (!supabase) return;
      if (!userId) {
        if (userChannel) {
          supabase.removeChannel(userChannel);
          userChannel = null;
          activeUserChannelId = null;
        }
        isCloudConnected = false;
        return;
      }
      if (!forceReconnect && userChannel && activeUserChannelId === userId) return;
      if (userChannel) {
        supabase.removeChannel(userChannel);
        userChannel = null;
        activeUserChannelId = null;
      }
      activeUserChannelId = userId;
      userChannel = supabase.channel(`mcp:user:${userId}`);
      bindChannelHandlers(userChannel);
      userChannel.subscribe((status: string) => {
        if (status === 'SUBSCRIBED') {
          isCloudConnected = true;
          emitMCPStatus();
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          if (isCloudConnected) {
            isCloudConnected = false;
            emitMCPStatus();
          }
        }
      });
    };

    // --- WebSocket Client (Local Desktop mcp-server) ---
    const connectWS = () => {
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
        reconnectTimeout = null;
      }
      if (ws) {
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
        ws = null;
      }

      if (!isMcpActive) {
        isLocalConnected = false;
        emitMCPStatus();
        return;
      }

      const { url: wsUrl } = getTargetWsUrl();
      if (!wsUrl) {
        isLocalConnected = false;
        emitMCPStatus();
        return;
      }

      try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          isLocalConnected = true;
          reconnectAttempts = 0;
          emitMCPStatus();
        };

        ws.onmessage = async (event) => {
          try {
            const message = JSON.parse(event.data);
            if (message.jsonrpc === '2.0') {
              const reply = await wasmRuntime.handleJsonRpc(event.data);
              if (reply) ws?.send(reply);
              return;
            }
            await dispatchMcpRequest(message.type, message.data, (resType, resData) => {
              ws?.send(JSON.stringify({ type: resType, requestId: message.requestId, data: resData }));
            });
          } catch (err) {
            console.error('[MCP Bridge] Failed to parse message:', err);
          }
        };

        ws.onclose = () => {
          if (isLocalConnected) {
            isLocalConnected = false;
            emitMCPStatus();
          }
          if (isMcpActive && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
            reconnectAttempts++;
            const backoffMs = Math.min(30000, 5000 * Math.pow(2, reconnectAttempts - 1));
            reconnectTimeout = setTimeout(connectWS, backoffMs);
          }
        };

        ws.onerror = () => {
          if (isLocalConnected) {
            isLocalConnected = false;
            emitMCPStatus();
          }
          ws?.close();
        };
      } catch {
        if (isLocalConnected) {
          isLocalConnected = false;
          emitMCPStatus();
        }
      }
    };

    // Tab visibility auto-sleep handler
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (isMcpActive && !isSleeping) {
          sleepTimeout = setTimeout(() => {
            if (document.hidden && isMcpActive) {
              isSleeping = true;
              if (userChannel && supabase) {
                supabase.removeChannel(userChannel);
                userChannel = null;
                activeUserChannelId = null;
              }
              if (ws) {
                ws.onclose = null;
                ws.close();
                ws = null;
              }
              isCloudConnected = false;
              isLocalConnected = false;
              emitMCPStatus();
            }
          }, 120_000);
        }
      } else {
        if (sleepTimeout) {
          clearTimeout(sleepTimeout);
          sleepTimeout = null;
        }
        if (isSleeping && isMcpActive) {
          isSleeping = false;
          connectWS();
          void getCurrentUser().then((user) => {
            if (user?.id) setupUserChannel(user.id);
          });
          void activateWasmRuntime();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Initial state: pre-warm WASM runtime (userChannel attaches once signed-in user resolves below)
    isMcpActive = true;
    void activateWasmRuntime();

    // Event Bus Subscriptions
    const unsubActivate = eventBus.on('MCP_ACTIVATE', () => {
      isMcpActive = true;
      isSleeping = false;
      if (sleepTimeout) {
        clearTimeout(sleepTimeout);
        sleepTimeout = null;
      }
      reconnectAttempts = 0;
      connectWS();
      void getCurrentUser().then((user) => {
        if (user?.id) setupUserChannel(user.id, true);
      });
      void activateWasmRuntime();
    });

    const unsubDisconnect = eventBus.on('MCP_DISCONNECT', () => {
      isMcpActive = false;
      isSleeping = false;
      if (sleepTimeout) {
        clearTimeout(sleepTimeout);
        sleepTimeout = null;
      }
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (ws) {
        ws.onclose = null;
        ws.close();
        ws = null;
      }
      if (userChannel && supabase) {
        supabase.removeChannel(userChannel);
        userChannel = null;
        activeUserChannelId = null;
      }
      wasmRuntime.dispose();
      isWasmReady = false;
      isCloudConnected = false;
      isLocalConnected = false;
      emitMCPStatus();
    });

    const unsubSetRemote = eventBus.on('MCP_SET_REMOTE_URL', (newUrl: any) => {
      isMcpActive = true;
      reconnectAttempts = 0;
      if (typeof newUrl === 'string' && newUrl.trim()) {
        localStorage.setItem(STORAGE_KEYS.MCP_REMOTE_URL, newUrl.trim());
      } else {
        localStorage.removeItem(STORAGE_KEYS.MCP_REMOTE_URL);
      }
      connectWS();
    });

    const unsubSetMode = eventBus.on('MCP_SET_MODE', (newMode: any) => {
      if (isAppOwner()) {
        localStorage.setItem(STORAGE_KEYS.MCP_BRIDGE_MODE, newMode === 'local' ? 'local' : 'cloud');
      } else {
        localStorage.setItem(STORAGE_KEYS.MCP_BRIDGE_MODE, 'cloud');
      }
      if (isMcpActive) connectWS();
      emitMCPStatus();
    });

    const unsubAuth = eventBus.on('AUTH_STATE_CHANGED', (user: any) => {
      setupUserChannel(user?.id);
      emitMCPStatus();
    });

    // Attach per-user MCP channel immediately if the user is already signed in
    void getCurrentUser().then((user) => {
      if (user?.id) setupUserChannel(user.id);
    });

    const unsubProject = eventBus.on('PROJECT_LOADED', (data: any) => {
      SceneInspectorService.clearCache();
      if (!data?.incremental || !activeModelData) {
        activeModelData = data;
        if (!data?.incremental) loadedFederatedModels.clear();
      }
      if (data?.model) {
        const key = data.project?.id || data.model.uuid;
        loadedFederatedModels.set(key, data);
      }
      isMcpActive = true;
      reconnectAttempts = 0;
      connectWS();
      void getCurrentUser().then((user) => {
        if (user?.id) setupUserChannel(user.id);
      });
      void activateWasmRuntime();
    });

    const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
      SceneInspectorService.clearCache();
      activeModelData = null;
      loadedFederatedModels.clear();
    });

    const unsubAlignConfirmed = eventBus.on('MODEL_ALIGNMENT_CONFIRMED', () => {
      SceneInspectorService.clearCache();
    });

    const unsubProjectRemoved = eventBus.on('PROJECT_REMOVED', (projectId: string) => {
      SceneInspectorService.clearCache();
      if (loadedFederatedModels.has(projectId)) loadedFederatedModels.delete(projectId);
      if (activeModelData?.project?.id === projectId) {
        activeModelData = loadedFederatedModels.size > 0
          ? Array.from(loadedFederatedModels.values())[0]
          : null;
      }
    });

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sleepTimeout) clearTimeout(sleepTimeout);
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      if (userChannel && supabase) supabase.removeChannel(userChannel);
      wasmRuntime.dispose();
      unsubActivate();
      unsubDisconnect();
      unsubSetRemote();
      unsubSetMode();
      unsubAuth();
      unsubProject();
      unsubAlignConfirmed();
      unsubProjectRemoved();
      unsubUnload();
      clashVisualizer.dispose();
    };
  },
};
