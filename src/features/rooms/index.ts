import * as THREE from 'three';
import type { Feature, FeatureContext } from '../index';
import type { RoomTagMetadata } from '../../shared/Types';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { RoomTagManager } from './RoomTagManager';
import { RoomTagsPanel } from './RoomTagsPanel';
import './rooms.css';

export { RoomTagManager, RoomTagsPanel };

export const ROOM_VOLUME_OPACITY = 0.22;

export function isRoomOrSpaceObject(obj: any): boolean {
    if (!obj) return false;
    const ifcType = String(obj.userData?.ifcType || '').toLowerCase();
    const cat = String(obj.userData?.category || obj.userData?.attributes?.category || '').toLowerCase();
    const layer = String(obj.userData?.layer || obj.userData?.layerName || obj.userData?.attributes?.layerName || '').toLowerCase();
    const spatialKind = String(obj.userData?.spatialKind || '').toLowerCase();
    return (
        ifcType === 'ifcspace' ||
        cat === 'rooms' ||
        cat === 'room' ||
        cat === 'spaces' ||
        cat === 'space' ||
        cat === 'areas' ||
        cat === 'area' ||
        layer === 'rooms' ||
        layer === 'room' ||
        layer === 'spaces' ||
        layer === 'space' ||
        layer === 'areas' ||
        layer === 'area' ||
        layer === 'ifcspace' ||
        spatialKind === 'room' ||
        spatialKind === 'space' ||
        spatialKind === 'area'
    );
}

function resolveRoomVolumeColor(mesh: THREE.Mesh): THREE.Color {
    const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const rawColor = (firstMat as any)?.color;
    if (rawColor instanceof THREE.Color) {
        const hsl = { h: 0, s: 0, l: 0 };
        rawColor.getHSL(hsl);
        // Preserve non-neutral author colors (e.g. Revit color scheme fills); tint neutral grey/white/black defaults
        if (hsl.s > 0.08 && hsl.l > 0.08 && hsl.l < 0.92) {
            return rawColor.clone();
        }
    }

    const ud = mesh.userData || {};
    const kind = String(ud.spatialKind || ud.category || ud.layer || '').toLowerCase();
    if (kind.includes('space') && !kind.includes('ifcspace')) {
        return new THREE.Color(0xf59e0b);
    }
    if (kind.includes('area')) {
        return new THREE.Color(0x64748b);
    }
    return new THREE.Color(0x22c55e);
}

/**
 * Converts 3D room/space/area meshes into translucent, non-shadow-casting spatial volume meshes
 * so interior building geometry remains visible when the Rooms geometry layer is enabled.
 */
export function applyRoomVolumeMaterials(
    root: THREE.Object3D | null,
    createdMaterials?: Set<THREE.Material>
): number {
    if (!root) return 0;
    let styledCount = 0;

    root.traverse((child: any) => {
        if (!child?.isMesh || !isRoomOrSpaceObject(child)) return;

        const mesh = child as THREE.Mesh;
        mesh.userData = mesh.userData || {};
        mesh.userData.isSpatial = true;
        mesh.userData.isRoomVolume = true;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 2;

        const existingVolumeMat = mesh.userData._prevueRoomVolumeMaterial as THREE.MeshStandardMaterial | undefined;
        if (existingVolumeMat) {
            existingVolumeMat.transparent = true;
            existingVolumeMat.opacity = ROOM_VOLUME_OPACITY;
            existingVolumeMat.depthWrite = false;
            existingVolumeMat.side = THREE.DoubleSide;
            existingVolumeMat.wireframe = false;
            existingVolumeMat.polygonOffset = true;
            existingVolumeMat.polygonOffsetFactor = 1;
            existingVolumeMat.polygonOffsetUnits = 1;
            existingVolumeMat.needsUpdate = true;

            if (mesh.material !== existingVolumeMat) {
                const currentFirst = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
                if (currentFirst && (currentFirst as any).clippingPlanes) {
                    existingVolumeMat.clippingPlanes = (currentFirst as any).clippingPlanes;
                    existingVolumeMat.clipIntersection = Boolean((currentFirst as any).clipIntersection);
                    existingVolumeMat.clipShadows = Boolean((currentFirst as any).clipShadows);
                }
                mesh.material = existingVolumeMat;
            }
            if (mesh.userData.arcticOrigMaterial) {
                delete mesh.userData.arcticOrigMaterial;
            }
            styledCount++;
            return;
        }

        const origFirst = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const volumeMat = new THREE.MeshStandardMaterial({
            color: resolveRoomVolumeColor(mesh),
            roughness: 0.85,
            metalness: 0.0,
            transparent: true,
            opacity: ROOM_VOLUME_OPACITY,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1
        });

        if (origFirst && (origFirst as any).clippingPlanes) {
            volumeMat.clippingPlanes = (origFirst as any).clippingPlanes;
            volumeMat.clipIntersection = Boolean((origFirst as any).clipIntersection);
            volumeMat.clipShadows = Boolean((origFirst as any).clipShadows);
        }

        mesh.userData._prevueRoomVolumeMaterial = volumeMat;
        mesh.userData._prevueRoomVolumeStyled = true;
        mesh.material = volumeMat;
        createdMaterials?.add(volumeMat);
        styledCount++;
    });

    return styledCount;
}

function extractEmbeddedRoomsFromModel(model: THREE.Object3D | null): RoomTagMetadata[] {
    if (!model) return [];
    const results: RoomTagMetadata[] = [];
    const box = new THREE.Box3();
    const center = new THREE.Vector3();

    model.traverse((child: any) => {
        if (!isRoomOrSpaceObject(child)) return;
        const ud = child.userData || {};
        const params = ud.parameters || {};
        const attrs = ud.attributes || {};
        const rawName = ud.roomName || ud.name || params.Name || params.RoomName || attrs.RoomName || child.name || 'Room';
        const name = String(rawName).trim();
        if (!name || name.toLowerCase() === 'rooms') return;

        box.setFromObject(child);
        if (box.isEmpty()) return;
        box.getCenter(center);

        const rawAreaSqM = ud.areaSqM ?? params.Area ?? params['Net Planned Area'] ?? ud.area;
        const areaStr = typeof rawAreaSqM === 'number'
            ? `${rawAreaSqM.toFixed(2)} m²`
            : (rawAreaSqM ? String(rawAreaSqM) : undefined);

        const rawVolCuM = ud.volumeCuM ?? params.Volume ?? ud.volume;
        const volStr = typeof rawVolCuM === 'number'
            ? `${rawVolCuM.toFixed(1)} m³`
            : (rawVolCuM ? String(rawVolCuM) : undefined);

        const rawPerimFt = ud.perimeterFt;
        const perimeterStr = typeof rawPerimFt === 'number'
            ? `${(rawPerimFt * 0.3048).toFixed(1)} m`
            : (params.Perimeter ? String(params.Perimeter) : undefined);

        const roomNumber = ud.number ?? params.Number;
        const roomLevel = ud.level ?? ud.storeyName ?? ud.storey ?? params.Level;
        const roomDept = ud.department ?? params.Department;
        const catLower = String(ud.category || attrs.category || '').toLowerCase();
        const spatialKind = ud.spatialKind || (catLower === 'spaces' ? 'Space' : catLower === 'areas' ? 'Area' : 'Room');
        const phase = ud.phaseCreated || params.Phase || undefined;
        const color = spatialKind === 'Space' ? 'amber' : spatialKind === 'Area' ? 'slate' : 'emerald';

        results.push({
            id: `model_room_${ud.elementId || ud.id || ud.expressID || child.uuid}`,
            name,
            number: roomNumber !== undefined && roomNumber !== null && String(roomNumber).trim() !== '' ? String(roomNumber) : undefined,
            area: areaStr,
            volume: volStr,
            perimeter: perimeterStr,
            level: roomLevel ? String(roomLevel) : undefined,
            department: roomDept ? String(roomDept) : undefined,
            color,
            spatialKind,
            phase: phase ? String(phase) : undefined,
            data: {
                Kind: spatialKind,
                ...(phase ? { Phase: String(phase) } : {})
            },
            x: Number(center.x.toFixed(4)),
            y: Number(center.y.toFixed(4)),
            z: Number(center.z.toFixed(4))
        });
    });

    return results;
}

/**
 * RoomTagsFeature
 * Styles 3D room/space geometry as transparent volumes and displays CSS2D room tag badges
 * controlled via a dedicated "Room Tags" layer in Hierarchy -> Layers.
 */
export const RoomTagsFeature: Feature = {
    id: 'room-tags',

    init: (context: FeatureContext) => {
        const { world, container } = context;
        const manager = new RoomTagManager();
        manager.world = world;
        manager.container = container;

        const panel = new RoomTagsPanel(world, manager);
        const activeModels = new Set<THREE.Object3D>();
        const createdVolumeMaterials = new Set<THREE.Material>();

        const disposeVolumeMaterials = () => {
            createdVolumeMaterials.forEach((mat) => mat.dispose());
            createdVolumeMaterials.clear();
        };

        const styleAllActiveRoomVolumes = () => {
            activeModels.forEach((model) => {
                applyRoomVolumeMaterials(model, createdVolumeMaterials);
            });
        };

        const hideDefaultRoomVolumes = (model: THREE.Object3D | null) => {
            if (!model) return;
            model.traverse((child: any) => {
                if (child?.isMesh && isRoomOrSpaceObject(child) && child.userData?._userVisibilitySet === undefined) {
                    child.visible = false;
                }
            });
        };

        const emitRoomTagsChanged = () => {
            const tags = panel.getTags();
            const payload = {
                visible: manager.tagsVisible,
                hasRooms: tags.length > 0,
                count: tags.length
            };
            eventBus.emit('ROOM_TAGS_VISIBILITY_CHANGED', payload);
            eventBus.emit('ROOMS_VISIBILITY_CHANGED', payload);
        };

        const buildTagsStatePayload = () => {
            const tags = panel.getTags();
            return {
                hasRooms: tags.length > 0,
                visible: manager.tagsVisible,
                rooms: tags.map((t) => ({
                    id: t.id,
                    name: t.name,
                    number: t.number,
                    area: t.area,
                    level: t.level,
                    color: t.color,
                    spatialKind: t.spatialKind || t.data?.Kind,
                    visible: manager.isTagVisible(t.id)
                }))
            };
        };

        const collectEmbeddedRooms = (model: THREE.Object3D | null, docStrings?: any[]): RoomTagMetadata[] => {
            const embedded: RoomTagMetadata[] = [];
            if (Array.isArray(docStrings)) {
                const entry = docStrings.find((d: any) => d?.key === 'PrevueSync_Rooms');
                if (entry?.value) {
                    try {
                        const parsed = JSON.parse(entry.value);
                        if (Array.isArray(parsed)) embedded.push(...parsed);
                    } catch { }
                }
            }
            if (Array.isArray(model?.userData?.embeddedRooms)) {
                embedded.push(...model.userData.embeddedRooms);
            }
            const meshRooms = extractEmbeddedRoomsFromModel(model);
            const seenIds = new Set(meshRooms.map((r) => r.id));
            return [...meshRooms, ...embedded.filter((r) => !seenIds.has(r.id))];
        };

        const controls = world.camera?.controls as any;
        const onControlsUpdate = () => manager.updateFrustumCulling();
        if (controls?.addEventListener) {
            controls.addEventListener('update', onControlsUpdate);
        }

        const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
            if (!data?.project) return;
            const model: THREE.Object3D | null = data?.model || null;

            if (!data.incremental) {
                activeModels.clear();
                disposeVolumeMaterials();
                if (model) {
                    activeModels.add(model);
                    applyRoomVolumeMaterials(model, createdVolumeMaterials);
                    hideDefaultRoomVolumes(model);
                }
                const mergedEmbedded = collectEmbeddedRooms(model, data.docStrings);
                panel.loadProject(data.project, mergedEmbedded);
            } else if (model) {
                activeModels.add(model);
                applyRoomVolumeMaterials(model, createdVolumeMaterials);
                hideDefaultRoomVolumes(model);
                const extraEmbedded = collectEmbeddedRooms(model, data.docStrings);
                if (extraEmbedded.length > 0) {
                    panel.mergeEmbeddedTags(extraEmbedded);
                }
            }
        });

        const unsubHierarchy = eventBus.on('HIERARCHY_READY', (data?: any) => {
            if (data?.model) {
                activeModels.add(data.model);
                applyRoomVolumeMaterials(data.model, createdVolumeMaterials);
                const extra = collectEmbeddedRooms(data.model);
                if (extra.length > 0) {
                    panel.mergeEmbeddedTags(extra);
                }
            } else {
                styleAllActiveRoomVolumes();
            }
        });

        const unsubMetadata = eventBus.on('PROJECT_METADATA_UPDATED', () => {
            styleAllActiveRoomVolumes();
            activeModels.forEach((model) => {
                const extra = collectEmbeddedRooms(model);
                if (extra.length > 0) {
                    panel.mergeEmbeddedTags(extra);
                }
            });
        });

        const unsubLayerVis = eventBus.on('LAYER_VISIBILITY_CHANGED', (data: any) => {
            if (data?.visible && data?.model) {
                const name = String(data?.layer?.name || '').trim().toLowerCase();
                if (
                    name === 'rooms' ||
                    name === 'room' ||
                    name === 'spaces' ||
                    name === 'space' ||
                    name === 'areas' ||
                    name === 'area' ||
                    name === 'ifcspace'
                ) {
                    applyRoomVolumeMaterials(data.model, createdVolumeMaterials);
                }
            }
        });

        const unsubViewMode = eventBus.on('VIEW_MODE_CHANGED', () => {
            styleAllActiveRoomVolumes();
        });

        const handleRequestVisibility = (cb: (state: any) => void) => {
            if (typeof cb !== 'function') return;
            cb(buildTagsStatePayload());
        };
        const unsubReqRoomTagsVis = eventBus.on('REQUEST_ROOM_TAGS_VISIBILITY', handleRequestVisibility);
        const unsubReqRoomsVis = eventBus.on('REQUEST_ROOMS_VISIBILITY', handleRequestVisibility);

        const handleSetRoomTagsVisible = (data: { visible: boolean }) => {
            const nextVisible = Boolean(data?.visible);
            panel.setTagsVisible(nextVisible, true);
            showToast(`Room Tags: ${nextVisible ? 'ON' : 'OFF'}`, 'info');
        };
        const unsubSetRoomTagsVis = eventBus.on('SET_ROOM_TAGS_VISIBLE', handleSetRoomTagsVisible);
        const unsubSetRoomsVis = eventBus.on('SET_ROOMS_VISIBLE', handleSetRoomTagsVisible);

        const unsubSetRoomItemVis = eventBus.on('SET_ROOM_ITEM_VISIBLE', (data: { id: string; visible: boolean }) => {
            if (!data?.id) return;
            const nextVisible = Boolean(data.visible);
            manager.setTagVisible(data.id, nextVisible);
            panel.refreshList();
            emitRoomTagsChanged();
        });

        const unsubFocusRoom = eventBus.on('FOCUS_ROOM_TAG', (data: { id: string }) => {
            const target = panel.getTags().find((t) => t.id === data?.id);
            if (target) {
                if (!manager.isTagVisible(target.id)) {
                    manager.setTagVisible(target.id, true);
                    panel.refreshList();
                    emitRoomTagsChanged();
                }
                void manager.focusTag(target);
                eventBus.emit('ROOM_TAG_SELECTED', target);
            }
        });

        const clearState = () => {
            activeModels.clear();
            disposeVolumeMaterials();
            manager.enabled = false;
            panel.setToolActive(false);
            panel.clearProject();
        };

        const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', clearState);
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', clearState);

        const unsubTogglePanel = eventBus.on('TOGGLE_ROOM_TAGS_PANEL', () => {
            panel.toggleCard();
        });

        return () => {
            if (controls?.removeEventListener) {
                controls.removeEventListener('update', onControlsUpdate);
            }
            unsubLoaded();
            unsubHierarchy();
            unsubMetadata();
            unsubLayerVis();
            unsubViewMode();
            unsubReqRoomTagsVis();
            unsubReqRoomsVis();
            unsubSetRoomTagsVis();
            unsubSetRoomsVis();
            unsubSetRoomItemVis();
            unsubFocusRoom();
            unsubUnloaded();
            unsubHome();
            unsubTogglePanel();
            activeModels.clear();
            disposeVolumeMaterials();
            manager.dispose();
        };
    }
};
