import * as THREE from 'three';
import type { Feature, FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import { GeometryAuditService, type GeometryAuditResult, type LayerAuditSummary } from './GeometryAuditService';

export { GeometryAuditService, type GeometryAuditResult, type LayerAuditSummary };

/**
 * Headless Geometry Health & Model Audit Feature
 * Audits 3D geometry health: triangle counts, vertex metrics, and unassigned materials.
 * Headless: Contains no UI controls or toolbar buttons, accessible programmatically and via MCP.
 */
export const AuditFeature: Feature = {
  id: 'audit',

  init: (context: FeatureContext) => {
    const { world } = context;
    let activeModelData: { model?: THREE.Object3D } | null = null;

    const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
      activeModelData = data?.model ? { model: data.model } : null;
    });

    const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
      activeModelData = null;
    });

    const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
      activeModelData = null;
    });

    const unsubMcpAudit = eventBus.on('MCP_ACTION:audit_geometry', ({ respond }) => {
      const result = GeometryAuditService.audit(world, activeModelData);
      respond({ success: true, ...result });
    });

    return () => {
      unsubLoaded();
      unsubUnload();
      unsubHome();
      unsubMcpAudit();
    };
  }
};
