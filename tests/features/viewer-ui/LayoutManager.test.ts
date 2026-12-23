import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as OBC from '@thatopen/components';
import { eventBus } from '../../../src/shared/EventBus';

vi.mock('../../../src/features/viewer-ui/navigation/ViewCube', () => {
    return {
        ViewCube: class {
            constructor() {}
            update() {}
            dispose() {}
            setVisible() {}
        }
    };
});

import { LayoutManager } from '../../../src/features/viewer-ui/LayoutManager';

describe('LayoutManager', () => {
    let manager: LayoutManager;
    let mockWorld: any;
    let container: HTMLElement;

    beforeEach(() => {
        localStorage.clear();
        document.body.className = '';
        document.body.innerHTML = `
            <div id="toolbar" class="hidden">
                 <button id="btn-highlight"></button>
                 <button id="btn-clipper"></button>
                 <div class="measure-dropup-wrap" id="measure-dropup-wrap">
                     <button id="btn-measurement" class="tool-btn has-dropup"><span id="label-measurement">Measure</span></button>
                     <div class="measure-dropup-menu hidden" id="measure-dropup-menu">
                         <button class="measure-dropup-item active" data-measure-mode="distance"><span>Distance</span></button>
                         <button class="measure-dropup-item" data-measure-mode="angle"><span>Angle</span></button>
                     </div>
                 </div>
                 <button id="btn-mode-comment"></button>
                 <button id="btn-view-style"><span></span></button>
                 <button id="btn-unit-toggle"></button>
                 <span id="unit-label"></span>
            </div>
            <div id="nav-hint" class="hidden"></div>
            <div id="doc-card" class="hidden"></div>
            <div id="comments-card" class="hidden"></div>
            <div id="layers-card" class="hidden"></div>
            <div id="doc-user-text-list"></div>
            <div id="nav-toggle-header"></div>
            <a id="header-home-link"></a>
            <div id="header-project-crumbs" class="hidden">
                 <span id="header-project-title"></span>
            </div>
            <button id="btn-header-share" class="hidden"></button>
            <button id="btn-toggle-textless" class="is-off" role="switch" aria-checked="false"></button>
            <button id="btn-toggle-theme" title="Switch to Dark Mode">
                 <span id="theme-toggle-label">Dark</span>
            </button>
        `;

        const components = new OBC.Components();
        const worlds = components.get(OBC.Worlds);
        mockWorld = worlds.create();
        container = document.createElement('div');
        manager = new LayoutManager(mockWorld, container);
    });

    it('should activate tool and deactivate others', () => {
        const btnHighlight = document.getElementById('btn-highlight')!;
        const btnClipper = document.getElementById('btn-clipper')!;

        // Initial state: highlight is active by default in the manager
        manager.activateTool('clipper');
        expect(btnClipper.classList.contains('active')).toBe(true);
        expect(manager.activeToolName).toBe('clipper');

        manager.activateTool('highlight');
        expect(btnClipper.classList.contains('active')).toBe(false);
        expect(btnHighlight.classList.contains('active')).toBe(true);
        expect(manager.activeToolName).toBe('highlight');
    });

    it('should deactivate tool if same tool is activated again', () => {
        // Starting from highlight active
        manager.activateTool('highlight'); // Toggle off
        expect(manager.activeToolName).toBe(null);

        manager.activateTool('clipper');
        expect(manager.activeToolName).toBe('clipper');
        manager.activateTool('clipper'); // Toggle off
        expect(manager.activeToolName).toBe(null);
    });

    it('should show toolbar and project cards when PROJECT_LOADED occurs', () => {
        const toolbar = document.getElementById('toolbar')!;
        const layersCard = document.getElementById('layers-card')!;

        eventBus.emit('PROJECT_LOADED', { model: {}, docStrings: [] });

        expect(toolbar.classList.contains('visible')).toBe(true);
        expect(layersCard.classList.contains('hidden')).toBe(false);
    });

    it('should update and show header crumbs and share button on PROJECT_LOADED', () => {
        const crumbs = document.getElementById('header-project-crumbs')!;
        const shareBtn = document.getElementById('btn-header-share')!;
        const titleEl = document.getElementById('header-project-title')!;

        eventBus.emit('PROJECT_LOADED', {
            model: {},
            docStrings: [],
            project: { id: 'p1', name: 'Speckle Tower Revit' }
        });

        expect(crumbs.classList.contains('hidden')).toBe(false);
        expect(shareBtn.classList.contains('hidden')).toBe(false);
        expect(titleEl.textContent).toBe('Speckle Tower Revit');
    });

    it('should cycle unit modes when unit toggle button is clicked', () => {
        const btnUnit = document.getElementById('btn-unit-toggle')!;
        const unitLabel = document.getElementById('unit-label')!;

        // Initial mode is 'auto'
        btnUnit.click();
        expect(unitLabel.textContent).toBe('MM');
        
        btnUnit.click();
        expect(unitLabel.textContent).toBe('M');
    });

    it('should toggle textless mode and horizontal switch state', () => {
        const toggleBtn = document.getElementById('btn-toggle-textless')!;

        // Initially labels are OFF (textless mode active by default)
        expect(document.body.classList.contains('is-textless')).toBe(true);
        expect(toggleBtn.getAttribute('aria-checked')).toBe('false');
        expect(toggleBtn.classList.contains('is-off')).toBe(true);

        // Click to turn labels ON
        toggleBtn.click();
        expect(document.body.classList.contains('is-textless')).toBe(false);
        expect(toggleBtn.getAttribute('aria-checked')).toBe('true');
        expect(toggleBtn.classList.contains('is-on')).toBe(true);
        expect(localStorage.getItem('prevue_textless_mode')).toBe('false');

        // Click again to turn labels back OFF
        toggleBtn.click();
        expect(document.body.classList.contains('is-textless')).toBe(true);
        expect(toggleBtn.getAttribute('aria-checked')).toBe('false');
        expect(toggleBtn.classList.contains('is-off')).toBe(true);
        expect(localStorage.getItem('prevue_textless_mode')).toBe('true');
    });

    it('should toggle theme and update theme state on button click', () => {
        const toggleThemeBtn = document.getElementById('btn-toggle-theme')!;
        const themeLabel = document.getElementById('theme-toggle-label')!;

        const themeEvents: any[] = [];
        eventBus.on('THEME_CHANGED', (data) => themeEvents.push(data));

        // Initial state is light
        expect(document.body.classList.contains('is-dark-mode')).toBe(false);

        // Click to toggle to dark mode
        toggleThemeBtn.click();
        expect(document.body.classList.contains('is-dark-mode')).toBe(true);
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
        expect(localStorage.getItem('prevue_theme')).toBe('dark');
        expect(themeLabel.textContent).toBe('Light');
        expect(toggleThemeBtn.title).toBe('Switch to Light Mode');
        expect(themeEvents[themeEvents.length - 1]).toEqual({ theme: 'dark', isDark: true });

        // Click to toggle back to light mode
        toggleThemeBtn.click();
        expect(document.body.classList.contains('is-dark-mode')).toBe(false);
        expect(document.documentElement.getAttribute('data-theme')).toBe('light');
        expect(localStorage.getItem('prevue_theme')).toBe('light');
        expect(themeLabel.textContent).toBe('Dark');
        expect(toggleThemeBtn.title).toBe('Switch to Dark Mode');
        expect(themeEvents[themeEvents.length - 1]).toEqual({ theme: 'light', isDark: false });
    });

    it('should hide toolbar and deactivate tools when UI_NAVIGATE_HOME occurs', () => {
        const toolbar = document.getElementById('toolbar')!;
        const layersCard = document.getElementById('layers-card')!;
        const crumbs = document.getElementById('header-project-crumbs')!;
        const shareBtn = document.getElementById('btn-header-share')!;

        eventBus.emit('PROJECT_LOADED', { model: {}, docStrings: [] });
        expect(toolbar.classList.contains('visible')).toBe(true);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect(toolbar.classList.contains('visible')).toBe(false);
        expect(layersCard.classList.contains('hidden')).toBe(true);
        expect(crumbs.classList.contains('hidden')).toBe(true);
        expect(shareBtn.classList.contains('hidden')).toBe(true);
        expect(manager.activeToolName).toBe(null);
    });

    it('should hide toolbar and deactivate tools when PROJECT_UNLOADED occurs', () => {
        const toolbar = document.getElementById('toolbar')!;
        const layersCard = document.getElementById('layers-card')!;
        const crumbs = document.getElementById('header-project-crumbs')!;
        const shareBtn = document.getElementById('btn-header-share')!;

        eventBus.emit('PROJECT_LOADED', { model: {}, docStrings: [] });
        expect(toolbar.classList.contains('visible')).toBe(true);

        eventBus.emit('PROJECT_UNLOADED');
        expect(toolbar.classList.contains('visible')).toBe(false);
        expect(layersCard.classList.contains('hidden')).toBe(true);
        expect(crumbs.classList.contains('hidden')).toBe(true);
        expect(shareBtn.classList.contains('hidden')).toBe(true);
        expect(manager.activeToolName).toBe(null);
    });

    it('should open measure dropup menu every time btn-measurement is clicked', () => {
        const btnMeasure = document.getElementById('btn-measurement')!;
        const measureMenu = document.getElementById('measure-dropup-menu')!;
        const measureWrap = document.getElementById('measure-dropup-wrap')!;

        // Initially hidden
        expect(measureMenu.classList.contains('hidden')).toBe(true);
        expect(measureWrap.classList.contains('open')).toBe(false);

        // Click measure button
        btnMeasure.click();
        expect(measureMenu.classList.contains('hidden')).toBe(false);
        expect(measureWrap.classList.contains('open')).toBe(true);
        expect(manager.activeToolName).toBe('measure');

        // Click outside on document closes menu
        document.body.click();
        expect(measureMenu.classList.contains('hidden')).toBe(true);
        expect(measureWrap.classList.contains('open')).toBe(false);

        // Click measure button again shows dropup every time
        btnMeasure.click();
        expect(measureMenu.classList.contains('hidden')).toBe(false);
        expect(measureWrap.classList.contains('open')).toBe(true);
    });
});
