import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { SceneInspectorService } from '../src/features/mcp-bridge/SceneInspectorService';

describe('SceneInspectorService federated/linked model inspection', () => {
  beforeEach(() => {
    SceneInspectorService.clearCache();
  });

  it('aggregates host and linked models with separate per-model breakdowns and correct layer attribution', () => {
    const hostGroup = new THREE.Group();
    hostGroup.name = 'Host Building';
    hostGroup.userData = {
      layers: [{ id: 'h0', name: 'Arch_Walls', color: '#888888', visible: true }],
      storeys: [{ name: 'Level 1', elevation: 0 }],
    };
    const hostMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshBasicMaterial({ name: 'Concrete' })
    );
    hostMesh.userData = { layerIndex: 0 };
    hostGroup.add(hostMesh);

    const linkedGroup = new THREE.Group();
    linkedGroup.name = 'Linked Structure';
    linkedGroup.position.set(10, 0, 0);
    linkedGroup.userData = {
      layers: [{ id: 'l0', name: 'Struct_Columns', color: '#444444', visible: true }],
      storeys: [{ name: 'Foundation', elevation: -3 }],
      phases: ['New Construction'],
      views: [{ name: 'Structural Plan' }],
    };
    const linkedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 4),
      new THREE.MeshBasicMaterial({ name: 'Steel' })
    );
    linkedMesh.userData = { layerIndex: 0 };
    linkedGroup.add(linkedMesh);

    const hostEntry = {
      project: { id: 'host-1', name: 'Host Building', format: 'rvt' },
      model: hostGroup,
      units: 'meters',
    };
    const linkedEntry = {
      project: { id: 'link-1', name: 'Linked Structure', format: 'ifc' },
      model: linkedGroup,
      units: 'meters',
    };

    const federated = new Map<string, any>([
      ['host-1', hostEntry],
      ['link-1', linkedEntry],
    ]);

    const world = {
      meshes: new Set<THREE.Mesh>([hostMesh, linkedMesh]),
    } as any;

    const unloaded = [{ id: 'link-2', name: 'MEP Pending', format: 'rvt' }];

    const result = SceneInspectorService.inspectActiveScene(world, hostEntry, federated, unloaded) as any;

    // Host stays primary
    expect(result.projectId).toBe('host-1');
    expect(result.modelName).toBe('Host Building');

    // Combined totals include both models
    expect(result.meshCount).toBe(2);
    expect(result.boundingBox.min[0]).toBe(-1);
    expect(result.boundingBox.max[0]).toBe(10.5);

    // Combined storeys include both tagged with owning model
    expect(result.storeys).toHaveLength(2);
    expect(result.storeys.map((s: any) => s.name)).toEqual(expect.arrayContaining(['Level 1', 'Foundation']));

    // Combined Revit metadata includes linked model's metadata
    expect(result.revitMetadata?.viewsCount).toBe(1);
    expect(result.revitMetadata?.phases).toContain('New Construction');

    // Separate per-model breakdown resolves overlapping layerIndex=0 to each model's own layer name
    expect(result.federatedModels).toHaveLength(2);
    const hostSummary = result.federatedModels.find((m: any) => m.id === 'host-1');
    const linkedSummary = result.federatedModels.find((m: any) => m.id === 'link-1');
    expect(hostSummary.isHost).toBe(true);
    expect(hostSummary.quantityTakeoffs.byLayer).toHaveProperty('Arch_Walls');
    expect(hostSummary.quantityTakeoffs.byLayer).not.toHaveProperty('Struct_Columns');
    expect(linkedSummary.isHost).toBe(false);
    expect(linkedSummary.quantityTakeoffs.byLayer).toHaveProperty('Struct_Columns');
    expect(linkedSummary.quantityTakeoffs.byLayer).not.toHaveProperty('Arch_Walls');
    expect(linkedSummary.transform.position).toEqual([10, 0, 0]);

    // Unloaded linked models surfaced
    expect(result.unloadedLinkedModels).toEqual([
      { id: 'link-2', name: 'MEP Pending', format: 'rvt', loaded: false },
    ]);
  });
});
