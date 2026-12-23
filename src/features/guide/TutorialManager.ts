import tutorialPopoverHtml from './tutorial-popover.html?raw';
import tutorialCompletionHtml from './tutorial-completion.html?raw';
import { STORAGE_KEYS } from '../../shared/Config';
import { escapeHTML } from '../../shared/Utilities';

export interface TutorialStep {
    id: string;
    targetSelector: string;
    title: string;
    description: string;
    shortcut?: string;
    tag?: string;
    placement?: 'top' | 'bottom' | 'left' | 'right';
}

/**
 * TutorialManager
 * Orchestrates a step-by-step interactive walkthrough of all core viewer tools
 * and new features (ViewCube, Camera Projection, Focus Mode, Link Model, MCP Bridge, Comments, Dark Mode, Turntable).
 */
export class TutorialManager {
    private overlay: HTMLElement | null = null;
    private spotlight: HTMLElement | null = null;
    private popover: HTMLElement | null = null;
    private currentStepIndex = 0;
    private isRunning = false;
    private isAutoPlaying = false;
    private autoPlayTimer: any = null;
    private activeSteps: TutorialStep[] = [];

    private static readonly LANDING_STEPS: TutorialStep[] = [
        {
            id: 'landing-local',
            targetSelector: '#local-load-section',
            title: 'Load Local Model',
            description: 'Open Rhino (.3dm), SketchUp (.skp), or IFC (.ifc) files directly from your computer for private review.',
            placement: 'bottom'
        },
        {
            id: 'landing-cloud',
            targetSelector: '#cloud-load-section',
            title: 'Cloud Connectors',
            description: 'Open 3D models directly from Google Drive, or paste shared URLs from your cloud storage.',
            placement: 'bottom'
        },
        {
            id: 'landing-gdrive',
            targetSelector: '#btn-pick-gdrive',
            title: 'Google Drive Picker',
            tag: 'NEW',
            description: 'Browse and open CAD models straight from your Google Drive without manual downloading.',
            placement: 'top'
        },
        {
            id: 'landing-url',
            targetSelector: '#btn-load-url',
            title: 'Load Drive Share URL',
            description: 'Paste share links from Google Drive, Zoho, Egnyte, or Dropbox, and consult the nested guides.',
            placement: 'top'
        },
        {
            id: 'landing-saved',
            targetSelector: '#saved-projects-section',
            title: 'Saved Projects',
            description: 'Browse, search, filter, and instantly reopen your cloud-synced projects and models anytime.',
            placement: 'bottom'
        },
        {
            id: 'landing-support',
            targetSelector: '#support-dropdown-wrap',
            title: 'Help & Changelog',
            description: 'Reach our team on LinkedIn, WhatsApp, or Email, and inspect the latest feature updates anytime.',
            placement: 'bottom'
        }
    ];

    private static readonly VIEWER_STEPS: TutorialStep[] = [
        {
            id: 'home',
            targetSelector: '#btn-home',
            title: 'Home & Project Hub',
            shortcut: 'Alt+H',
            description: 'Return to the project manager or load another local or cloud model.',
            placement: 'top'
        },
        {
            id: 'header-share',
            targetSelector: '#btn-header-share',
            title: 'Share Model',
            tag: 'NEW',
            description: 'Share interactive 3D view links and collaborate with team members in real time.',
            placement: 'bottom'
        },
        {
            id: 'theme-toggle',
            targetSelector: '#btn-toggle-theme',
            title: 'Dark / Light Mode',
            tag: 'NEW',
            description: 'Switch between dark and light themes for architectural presentations.',
            placement: 'bottom'
        },
        {
            id: 'textless-toggle',
            targetSelector: '#btn-toggle-textless',
            title: 'Labels Mode',
            tag: 'NEW',
            description: 'Toggle between clean icon-only compact tools and descriptive button labels.',
            placement: 'bottom'
        },
        {
            id: 'mcp-bridge',
            targetSelector: '#mcp-status-pill',
            title: 'AI Bridge',
            tag: 'SOON',
            description: 'Use your AI subscription (Claude, Cursor, or Antigravity) to talk directly to your 3D model.',
            placement: 'bottom'
        },
        {
            id: 'viewcube',
            targetSelector: '#viewcube-container',
            title: '3D ViewCube & Corners',
            tag: 'NEW',
            description: 'Click standard faces or 8 corner hotspots to align your camera view.',
            placement: 'right'
        },
        {
            id: 'projection',
            targetSelector: '#btn-camera-projection',
            title: 'Camera Projection',
            shortcut: 'P',
            tag: 'NEW',
            description: 'Toggle between Perspective 3D and Orthographic 2D views without losing camera position.',
            placement: 'top'
        },
        {
            id: 'style',
            targetSelector: '#btn-view-style',
            title: 'Display Mode',
            shortcut: 'D',
            description: 'Select rendering styles: Textured, Colors Only, Arctic, X-Ray, Shadows, and Edge Lines.',
            placement: 'top'
        },
        {
            id: 'zoom',
            targetSelector: '#btn-zoom-extents',
            title: 'Zoom Extents',
            shortcut: 'Z',
            description: 'Recenter and fit all visible 3D geometry into your active viewport.',
            placement: 'top'
        },
        {
            id: 'highlight',
            targetSelector: '#btn-highlight',
            title: 'Select & Inspect',
            shortcut: 'H',
            description: 'Click any 3D object to inspect bounding box dimensions, section cuts, and focus mode.',
            placement: 'top'
        },
        {
            id: 'clipper',
            targetSelector: '#btn-clipper',
            title: 'Section Planes',
            shortcut: 'C',
            description: 'Double-click any surface to create clipping planes. Use Shift+C to flip cut direction.',
            placement: 'top'
        },
        {
            id: 'measurement',
            targetSelector: '#btn-measurement',
            title: 'Measure with Magnet Snap',
            shortcut: 'M',
            description: 'Click two vertices to measure real-world distances with automatic magnetic vertex snapping.',
            placement: 'top'
        },
        {
            id: 'unit-toggle',
            targetSelector: '#btn-unit-toggle',
            title: 'Unit Conversion',
            description: 'Cycle active measurement units between meters (m), millimeters (mm), and feet-inches (ft-in).',
            placement: 'top'
        },
        {
            id: 'markup',
            targetSelector: '#btn-mode-markup',
            title: '3D Markup Pen',
            tag: 'NEW',
            description: 'Draw freeform review sketches directly on 3D geometry and save annotated viewpoints.',
            placement: 'top'
        },
        {
            id: 'comment',
            targetSelector: '#btn-mode-comment',
            title: 'Comments & BCF Issues',
            shortcut: 'K',
            tag: 'NEW',
            description: 'Place 3D review pins, filter issues by priority, and collaborate with BCF file import and export.',
            placement: 'top'
        },
        {
            id: 'turntable',
            targetSelector: '#btn-turntable',
            title: '360° Turntable',
            shortcut: 'T',
            tag: 'NEW',
            description: 'Start smooth automated 360-degree rotation to showcase your architecture model.',
            placement: 'top'
        },
        {
            id: 'clash',
            targetSelector: '#btn-clash-detect',
            title: 'Clash Detection',
            tag: 'NEW',
            description: 'Inspect geometric collisions between disciplines and place 3D conflict markers.',
            placement: 'top'
        },
        {
            id: 'link-model',
            targetSelector: '#btn-link-model',
            title: 'Federate & Link Models',
            tag: 'NEW',
            description: 'Attach additional models and align geometry with stock 3D gizmos or 3-point snapping.',
            placement: 'top'
        },
        {
            id: 'layers-card',
            targetSelector: '#layers-card',
            title: 'Layer Management',
            description: 'Toggle layer visibility on and off to isolate building components.',
            placement: 'right'
        },
        {
            id: 'nav-hint',
            targetSelector: '#nav-hint',
            title: 'Navigation Shortcuts',
            description: 'Access full mouse and keyboard cheat sheets anytime. Collapse or expand as needed.',
            placement: 'right'
        }
    ];

    constructor() {
        this.mountDOM();
        this.bindEvents();
    }

    private mountDOM() {
        if (document.getElementById('tutorial-overlay')) return;

        this.overlay = document.createElement('div');
        this.overlay.id = 'tutorial-overlay';
        this.overlay.className = 'tutorial-overlay hidden';

        this.spotlight = document.createElement('div');
        this.spotlight.className = 'tutorial-spotlight';
        this.overlay.appendChild(this.spotlight);

        this.popover = document.createElement('div');
        this.popover.className = 'tutorial-popover';
        this.overlay.appendChild(this.popover);

        document.body.appendChild(this.overlay);
    }

    private bindEvents() {
        window.addEventListener('keydown', (e) => {
            if (!this.isRunning) return;

            if (e.key === 'Escape') {
                this.stop();
            } else if (e.key === 'ArrowRight') {
                this.next();
            } else if (e.key === 'ArrowLeft') {
                this.prev();
            } else if (e.key === ' ') {
                e.preventDefault();
                this.toggleAutoPlay();
            }
        });

        window.addEventListener('resize', () => {
            if (this.isRunning) {
                this.renderCurrentStep();
            }
        });
    }

    public start(mode?: 'landing' | 'viewer') {
        if (!this.overlay) this.mountDOM();
        this.isRunning = true;
        this.currentStepIndex = 0;
        this.popover?.classList.remove('completion');
        if (this.spotlight) {
            this.spotlight.style.display = '';
        }

        const isLanding = mode === 'landing' || (mode !== 'viewer' && document.body.classList.contains('is-landing'));
        this.activeSteps = isLanding ? TutorialManager.LANDING_STEPS : TutorialManager.VIEWER_STEPS;

        this.overlay?.classList.remove('hidden');

        // Ensure toolbar is visible during viewer tutorial
        if (!isLanding) {
            document.getElementById('toolbar')?.classList.add('visible');
        }

        this.renderCurrentStep();
    }

    public stop() {
        this.isRunning = false;
        this.stopAutoPlay();
        this.popover?.classList.remove('completion');
        if (this.spotlight) {
            this.spotlight.style.display = '';
        }
        this.overlay?.classList.add('hidden');
        try {
            localStorage.setItem(STORAGE_KEYS.TUTORIAL_SEEN, 'true');
        } catch (_) {}
    }

    public next() {
        if (this.currentStepIndex < this.activeSteps.length - 1) {
            this.currentStepIndex++;
            this.renderCurrentStep();
        } else {
            this.showCompletion();
        }
    }

    private showCompletion() {
        this.stopAutoPlay();
        if (!this.popover) return;

        if (this.spotlight) {
            this.spotlight.style.display = 'none';
        }

        this.popover.classList.add('completion');
        this.popover.innerHTML = tutorialCompletionHtml;

        document.getElementById('btn-tutorial-close')?.addEventListener('click', () => this.stop());
        document.getElementById('btn-tutorial-explore')?.addEventListener('click', () => this.stop());
        document.getElementById('btn-tutorial-demo')?.addEventListener('click', () => {
            this.stop();
        });
    }

    public prev() {
        if (this.currentStepIndex > 0) {
            this.currentStepIndex--;
            this.renderCurrentStep();
        }
    }

    private toggleAutoPlay() {
        if (this.isAutoPlaying) {
            this.stopAutoPlay();
        } else {
            this.startAutoPlay();
        }
        this.renderCurrentStep();
    }

    private startAutoPlay() {
        this.isAutoPlaying = true;
        if (this.autoPlayTimer) clearInterval(this.autoPlayTimer);
        this.autoPlayTimer = setInterval(() => {
            if (this.currentStepIndex < this.activeSteps.length - 1) {
                this.next();
            } else {
                this.stop();
            }
        }, 4500);
    }

    private stopAutoPlay() {
        this.isAutoPlaying = false;
        if (this.autoPlayTimer) {
            clearInterval(this.autoPlayTimer);
            this.autoPlayTimer = null;
        }
    }

    private renderCurrentStep() {
        if (!this.spotlight || !this.popover) return;

        const step = this.activeSteps[this.currentStepIndex];
        if (!step) return;

        let target = document.querySelector(step.targetSelector) as HTMLElement | null;

        // Fallback if target element is hidden in collapsed card
        if (step.id === 'layers-card') {
            const card = document.getElementById('layers-card');
            if (card?.classList.contains('collapsed')) {
                card.classList.remove('collapsed');
            }
        }
        if (step.id === 'comments-card' || step.id === 'comment') {
            const card = document.getElementById('comments-card');
            if (card?.classList.contains('collapsed')) {
                card.classList.remove('collapsed');
            }
        }

        // If target is missing or hidden, skip gracefully to next step
        const isHidden = !target || 
            target.classList.contains('hidden') || 
            (target.offsetWidth === 0 && target.offsetHeight === 0);

        if (isHidden) {
            this.next();
            return;
        }

        const rect = target.getBoundingClientRect();
        const pad = 6;

        // 1. Position Spotlight around target element
        this.spotlight.style.top = `${Math.max(0, rect.top - pad)}px`;
        this.spotlight.style.left = `${Math.max(0, rect.left - pad)}px`;
        this.spotlight.style.width = `${rect.width + pad * 2}px`;
        this.spotlight.style.height = `${rect.height + pad * 2}px`;

        // 2. Render Popover Content
        const total = this.activeSteps.length;
        const current = this.currentStepIndex + 1;
        const isLast = this.currentStepIndex === total - 1;

        this.popover.innerHTML = tutorialPopoverHtml;

        const badge = this.popover.querySelector('#tutorial-step-badge');
        if (badge) badge.textContent = `Step ${current} of ${total}`;

        const tagBadge = this.popover.querySelector('#tutorial-tag-badge');
        if (tagBadge) {
            if (step.tag) {
                tagBadge.textContent = step.tag;
                tagBadge.classList.remove('hidden');
            } else {
                tagBadge.classList.add('hidden');
            }
        }

        const titleEl = this.popover.querySelector('#tutorial-title');
        if (titleEl) {
            titleEl.innerHTML = `${escapeHTML(step.title)} ${step.shortcut ? `<kbd class="tutorial-kbd">${escapeHTML(step.shortcut)}</kbd>` : ''}`;
        }

        const descEl = this.popover.querySelector('#tutorial-desc');
        if (descEl) descEl.textContent = step.description;

        const autoplayBtn = this.popover.querySelector('#btn-tutorial-autoplay') as HTMLButtonElement | null;
        if (autoplayBtn) autoplayBtn.textContent = this.isAutoPlaying ? '⏸ Pause' : '▶ Auto Play';

        const prevBtn = this.popover.querySelector('#btn-tutorial-prev') as HTMLButtonElement | null;
        if (prevBtn) (prevBtn as any).disabled = this.currentStepIndex === 0;

        const nextBtn = this.popover.querySelector('#btn-tutorial-next') as HTMLButtonElement | null;
        if (nextBtn) nextBtn.innerHTML = isLast ? 'Finish' : 'Next &rarr;';

        // 3. Bind Popover Action Buttons
        document.getElementById('btn-tutorial-close')?.addEventListener('click', () => this.stop());
        document.getElementById('btn-tutorial-autoplay')?.addEventListener('click', () => this.toggleAutoPlay());
        document.getElementById('btn-tutorial-prev')?.addEventListener('click', () => this.prev());
        document.getElementById('btn-tutorial-next')?.addEventListener('click', () => this.next());

        // 4. Position Popover near target
        this.positionPopover(rect, step.placement || 'top');
    }

    private positionPopover(targetRect: DOMRect, placement: 'top' | 'bottom' | 'left' | 'right') {
        if (!this.popover) return;

        const popWidth = 320;
        const popHeight = 180; // Estimated
        const margin = 14;

        let top = 0;
        let left = 0;

        if (placement === 'top') {
            top = targetRect.top - popHeight - margin;
            left = targetRect.left + (targetRect.width / 2) - (popWidth / 2);

            // Clamp viewport boundaries
            if (top < 70) {
                top = targetRect.bottom + margin;
            }
        } else if (placement === 'bottom') {
            top = targetRect.bottom + margin;
            left = targetRect.left + (targetRect.width / 2) - (popWidth / 2);
        } else if (placement === 'right') {
            top = targetRect.top;
            left = targetRect.right + margin;

            if (left + popWidth > window.innerWidth) {
                left = targetRect.left - popWidth - margin;
            }
        } else {
            top = targetRect.top;
            left = targetRect.left - popWidth - margin;
        }

        // Clamp horizontal boundaries
        left = Math.max(16, Math.min(window.innerWidth - popWidth - 16, left));
        top = Math.max(16, Math.min(window.innerHeight - popHeight - 16, top));

        this.popover.style.top = `${top}px`;
        this.popover.style.left = `${left}px`;
    }
}
