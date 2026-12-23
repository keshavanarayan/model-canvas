import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { PropertiesPanel } from '../../../src/features/interaction/PropertiesPanel';
import { eventBus } from '../../../src/shared/EventBus';

describe('PropertiesPanel - Section Box Button', () => {
    let panel: PropertiesPanel;
    let mockSelectionManager: any;
    let onZoomRequest: any;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="properties-panel" class="hidden">
                <div id="prop-core"></div>
                <div id="prop-user-attrs"></div>
                <div id="prop-user-divider" style="display: none;"></div>
                <div id="prop-user-label" style="display: none;"></div>
            </div>
        `;

        mockSelectionManager = {
            isFocusMode: false,
            focusOpacity: 0.2,
            toggleFocusMode: vi.fn(),
            setGhostOpacity: vi.fn(),
            selectedMeshes: new Set()
        };

        onZoomRequest = vi.fn();

        panel = new PropertiesPanel(mockSelectionManager, null, {
            getLoadedModel: () => null,
            onZoomRequest
        });
    });

    it('should render "Section Box Selected" button when a single mesh is selected', () => {
        const emitSpy = vi.spyOn(eventBus, 'emit');
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        mesh.userData = { attributes: { name: 'Test Box' } };

        panel.show(mesh);

        const btn = document.getElementById('btn-prop-section-box');
        expect(btn).toBeTruthy();
        expect(btn?.textContent).toContain('Section Box Selected');

        btn?.click();
        expect(emitSpy).toHaveBeenCalledWith('SECTION_BOX_FIT_SELECTION', { meshes: [mesh] });
    });

    it('should render "Section Box Selected" button when multiple meshes are selected', () => {
        const emitSpy = vi.spyOn(eventBus, 'emit');
        const mesh1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        const mesh2 = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));

        panel.showSelection([mesh1, mesh2]);

        const btn = document.getElementById('btn-prop-section-box');
        expect(btn).toBeTruthy();
        expect(btn?.textContent).toContain('Section Box Selected');

        btn?.click();
        expect(emitSpy).toHaveBeenCalledWith('SECTION_BOX_FIT_SELECTION', { meshes: [mesh1, mesh2] });
    });

    it('should bring all action buttons together in prop-action-buttons container for single selection', () => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        mesh.userData = { attributes: { name: 'Test Box' } };

        panel.show(mesh);

        const actionGroup = document.querySelector('.prop-action-buttons');
        expect(actionGroup).toBeTruthy();

        const buttons = actionGroup?.querySelectorAll('button');
        expect(buttons?.length).toBe(3);
        expect(buttons?.[0].textContent).toContain('Zoom to Object');
        expect(buttons?.[1].textContent).toContain('Section Box Selected');
        expect(buttons?.[2].textContent).toContain('Focus Mode');
    });

    it('should bring all action buttons together in prop-action-buttons container for multi-selection', () => {
        const mesh1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        const mesh2 = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));

        panel.showSelection([mesh1, mesh2]);

        const actionGroup = document.querySelector('.prop-action-buttons');
        expect(actionGroup).toBeTruthy();

        const buttons = actionGroup?.querySelectorAll('button');
        expect(buttons?.length).toBe(3);
        expect(buttons?.[0].textContent).toContain('Zoom to Selected');
        expect(buttons?.[1].textContent).toContain('Section Box Selected');
        expect(buttons?.[2].textContent).toContain('Focus Selected');
    });
});
