import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TutorialManager } from '../../../src/features/guide/TutorialManager';

describe('TutorialManager', () => {
    let tutorial: TutorialManager;

    beforeEach(() => {
        document.body.innerHTML = `
            <button id="btn-home"></button>
            <button id="btn-header-share"></button>
            <button id="btn-toggle-theme"></button>
            <button id="btn-toggle-textless"></button>
            <div id="mcp-status-pill"></div>
            <div id="viewcube-container"></div>
            <button id="btn-camera-projection"></button>
            <button id="btn-view-style"></button>
            <button id="btn-zoom-extents"></button>
            <button id="btn-highlight"></button>
            <button id="btn-clipper"></button>
            <button id="btn-measurement"></button>
            <button id="btn-unit-toggle"></button>
            <button id="btn-mode-markup"></button>
            <button id="btn-mode-comment"></button>
            <button id="btn-turntable"></button>
            <button id="btn-clash-detect"></button>
            <button id="btn-link-model"></button>
            <div id="layers-card"></div>
            <div id="nav-hint"></div>
        `;

        // Mock getBoundingClientRect for jsdom
        Element.prototype.getBoundingClientRect = vi.fn().mockReturnValue({
            top: 100,
            left: 100,
            width: 50,
            height: 36,
            bottom: 136,
            right: 150
        });

        // Mock offsetWidth & offsetHeight
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 50 });
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 36 });

        tutorial = new TutorialManager();
    });

    afterEach(() => {
        tutorial.stop();
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('should mount tutorial overlay, spotlight, and popover', () => {
        const overlay = document.getElementById('tutorial-overlay');
        expect(overlay).toBeTruthy();
        expect(overlay?.querySelector('.tutorial-spotlight')).toBeTruthy();
        expect(overlay?.querySelector('.tutorial-popover')).toBeTruthy();
    });

    it('should include all new feature steps in VIEWER_STEPS', () => {
        tutorial.start('viewer');
        const steps = (tutorial as any).activeSteps;
        const stepIds = steps.map((s: any) => s.id);

        expect(stepIds).toContain('home');
        expect(stepIds).toContain('header-share');
        expect(stepIds).toContain('theme-toggle');
        expect(stepIds).toContain('textless-toggle');
        expect(stepIds).toContain('viewcube');
        expect(stepIds).toContain('comment');
        expect(stepIds).toContain('turntable');
        expect(stepIds).toContain('clash');
        expect(stepIds).toContain('link-model');
    });

    it('should advance steps with next() and stop cleanly', () => {
        tutorial.start('viewer');
        expect((tutorial as any).currentStepIndex).toBe(0);

        tutorial.next();
        expect((tutorial as any).currentStepIndex).toBe(1);

        tutorial.prev();
        expect((tutorial as any).currentStepIndex).toBe(0);

        tutorial.stop();
        expect((tutorial as any).isRunning).toBe(false);
        const overlay = document.getElementById('tutorial-overlay');
        expect(overlay?.classList.contains('hidden')).toBe(true);
    });
});
