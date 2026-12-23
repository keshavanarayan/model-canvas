import * as THREE from 'three';
import { type Feature, type FeatureContext } from '../index';
import { Level3DManager } from './Level3DManager';
import { eventBus } from '../../shared/EventBus';
import { getStoredCustomLevels } from '../../core/ProjectService';
import type { CustomLevelMetadata } from '../../shared/Types';

export { Level3DManager, type LevelItem } from './Level3DManager';

/**
 * Level3DFeature
 * Renders 3D level planes, datum lines, CSS2D markers, and extension-synced levels (read-only in app).
 */
export const Level3DFeature: Feature = {
    id: 'levels-3d',

    init: (context: FeatureContext) => {
        const { world, container } = context;
        const manager = new Level3DManager(world, container);

        let currentProjectId: string | null = null;
        let primaryModel: THREE.Object3D | null = null;
        let customLevels: CustomLevelMetadata[] = [];

        const syncStoreysAndNotify = () => {
            if (!primaryModel) return;
            const existing = Array.isArray(primaryModel.userData?.storeys) ? primaryModel.userData.storeys : [];
            const baseStoreys = existing.filter((s: any) => !s?.isCustom);
            const customEntries = customLevels.map((lvl) => ({
                id: lvl.id,
                name: lvl.name,
                elevation: lvl.elevation,
                isCustom: true
            }));
            primaryModel.userData.storeys = [...baseStoreys, ...customEntries].sort(
                (a: any, b: any) => (a.elevation ?? 0) - (b.elevation ?? 0)
            );
            eventBus.emit('CUSTOM_LEVELS_UPDATED');
        };

        const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
            if (data?.project && data?.model && !data.incremental) {
                currentProjectId = data.project.id;
                primaryModel = data.model;
                const remote = Array.isArray(data.project.custom_levels) ? data.project.custom_levels : [];
                const local = currentProjectId ? getStoredCustomLevels(currentProjectId) : [];
                const embedded: CustomLevelMetadata[] = [];
                if (Array.isArray(data.docStrings)) {
                    const entry = data.docStrings.find((d: any) => d?.key === 'PrevueSync_Levels');
                    if (entry?.value) {
                        try {
                            const parsed = JSON.parse(entry.value);
                            if (Array.isArray(parsed)) embedded.push(...parsed);
                        } catch { }
                    }
                }
                if (Array.isArray(data.model?.userData?.embeddedLevels)) {
                    embedded.push(...data.model.userData.embeddedLevels);
                }
                const base = remote.length > 0 ? [...remote] : [...local];
                const seen = new Set(base.map((l) => l.id || `${l.name}:${l.elevation}`));
                for (const emb of embedded) {
                    const key = emb.id || `${emb.name}:${emb.elevation}`;
                    if (!seen.has(key)) {
                        seen.add(key);
                        base.push(emb);
                    }
                }
                customLevels = base;
                if (customLevels.length > 0) {
                    syncStoreysAndNotify();
                    eventBus.emit('HIERARCHY_READY', { model: primaryModel });
                }
            }
        });

        const clearState = () => {
            currentProjectId = null;
            primaryModel = null;
            customLevels = [];
        };

        const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', clearState);
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', clearState);

        return () => {
            unsubLoaded();
            unsubUnloaded();
            unsubHome();
            manager.dispose();
        };
    }
};
