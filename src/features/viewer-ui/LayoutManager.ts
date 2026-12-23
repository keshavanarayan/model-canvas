import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { eventBus } from '../../shared/EventBus';
import { type RvtView, type UnitMode } from '../../shared/Types';
import { applyRvtViewToCamera, getNavigableRvtViews, getRvtViewKindLabel } from '../../shared/RvtViewNavigation';
import { getDefaultUnitMode } from '../../shared/RhinoUtils';
import { isMobileViewport, showConfirmModal, showToast } from '../../shared/DOMUtils';
import { extractFileExtension } from '../../shared/Utilities';

import { ViewCube } from './navigation/ViewCube';
import { TurntableController } from './navigation/TurntableController';
import { SupportMenuController } from './modals/SupportMenuController';
import { ViewStyleMenuController } from './modals/ViewStyleMenuController';
import { GlobalShortcutsManager, type ShortcutLayoutDelegate } from './GlobalShortcutsManager';
import { WalkNavigationController } from './navigation/WalkNavigationController';
import { RightSidebarAccordion } from './RightSidebarAccordion';
import { mountViewerUI } from './ViewerUIMount';
import { historyManager } from '../../core/history/HistoryManager';
import { PwaManager } from '../../core/PwaManager';
import { IfcExportManager } from '../../core/export';

export type ColorMode = 'layer' | 'object' | 'material';


/**
 * LayoutManager
 * Orchestrates the overall viewer UI layout, toolbars, and primary sidebars.
 * Migrated from ViewerUIManager.
 */
export class LayoutManager implements ShortcutLayoutDelegate {
    public activeToolName: string | null = null;
    public isReadOnly: boolean = false;

    // Sidebar Cards
    private get navCard(): HTMLElement | null {
        return document.getElementById('nav-hint');
    }
    private get commentsCard(): HTMLElement | null {
        return document.getElementById('comments-card');
    }
    private get layersCard(): HTMLElement | null {
        return document.getElementById('layers-card');
    }

    // State
    private isHighlightEnabled = true;
    private currentUnitMode: UnitMode = 'auto';
    private loadedModel: THREE.Object3D | null = null;
    private linkedModels: Array<{ id: string; name: string; format: string }> = [];
    private _currentProject: any = null;
    public get currentProject(): any {
        return this._currentProject;
    }
    public set currentProject(val: any) {
        this._currentProject = val;
    }

    // DOM Elements
    private btnRefresh: HTMLButtonElement | null;
    private headerLogo: HTMLElement | null;
    private viewCube: ViewCube;
    private container: HTMLElement;
    private isEmbedMode: boolean = false;
    private turntable: TurntableController;
    private walkController: WalkNavigationController;
    private world: OBC.World;

    constructor(world: OBC.World, container: HTMLElement, components?: OBC.Components) {
        mountViewerUI();
        this.container = container;
        this.world = world;
        SupportMenuController.init(world);

        // DOM Elements
        this.btnRefresh = document.getElementById('btn-refresh-model') as HTMLButtonElement | null;
        this.headerLogo = document.getElementById('header-home-link');

        // 3D ViewCube Navigation
        this.viewCube = new ViewCube(world, container);
        this.viewCube.setVisible(false);

        this.turntable = new TurntableController(world, container);
        this.walkController = new WalkNavigationController(world, components);

        this.initEventListeners();
        this.initLinkedModelsDropdown();
        this.updateToolUI();
        this.restoreTextlessMode();
        this.restoreTheme();
        PwaManager.bindInstallButton();

        // Start Sidebar collapsed
        this.navCard?.classList.add('collapsed');
        
        console.log('[LayoutManager] Initialized.');
    }

    private initEventListeners() {
        // External Tool Activations
        eventBus.on('tool:activated', (toolId: string | null) => {
            document.body.classList.toggle('is-markup-mode', toolId === 'markup');
            if (toolId !== this.activeToolName) {
                this.activeToolName = toolId;
                this.updateToolUI();
            }
        });

        eventBus.on('UI_REQUEST_TOOL', (toolId: any) => {
            this.activateTool(toolId);
        });

        // View Style Menu and Transparency Sliders
        ViewStyleMenuController.init({
            onOpenSunSettings: () => eventBus.emit('SUN_PANEL_TOGGLE')
        });

        eventBus.on('CAMERA_PROJECTION_CHANGED', (data: { projection: string }) => {
            if (this.walkController?.isFpsActive()) return;
            const label = document.getElementById('label-projection');
            if (label) {
                label.textContent = data.projection === 'Orthographic' ? 'Parallel' : 'Persp';
            }
            const btn = document.getElementById('btn-camera-projection');
            if (btn) {
                const projName = data.projection === 'Orthographic' ? 'Parallel' : 'Perspective';
                btn.title = `Camera Projection: ${projName} (P)`;
            }
        });

        eventBus.on('CAMERA_MODE_CHANGED', (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            const label = document.getElementById('label-projection');
            if (label) {
                label.textContent = data.mode === 'Ortho' ? 'Parallel' : data.mode === 'FPS' ? 'Walk' : 'Persp';
            }
            const btn = document.getElementById('btn-camera-projection');
            if (btn) {
                const titleMap: Record<string, string> = {
                    'Persp': 'Camera Mode: Perspective Orbit (P)',
                    'Ortho': 'Camera Mode: Parallel Projection (P)',
                    'FPS': 'Camera Mode: First-Person Walk (P)'
                };
                btn.title = titleMap[data.mode] || `Camera Mode: ${data.mode} (P)`;
            }
            const menu = document.getElementById('camera-dropup-menu');
            if (menu) {
                menu.querySelectorAll('.camera-dropup-item').forEach((item) => {
                    const el = item as HTMLElement;
                    el.classList.toggle('active', el.dataset.mode === data.mode);
                });
            }
        });

        eventBus.on('MCP_STATUS_CHANGED', (data: { connected: boolean; mode: 'local' | 'cloud' | 'tunnel' | null; roomId?: string }) => {
            const pill = document.getElementById('mcp-status-pill');
            const dot = document.getElementById('mcp-status-dot');
            const label = document.getElementById('mcp-status-label');
            const modalDot = document.getElementById('mcp-modal-status-dot');
            const modalText = document.getElementById('mcp-modal-status-text');
            const roomInput = document.getElementById('input-mcp-room-code') as HTMLInputElement | null;
            const btnModalSave = document.getElementById('btn-mcp-modal-save');
            const btnModalDisconnect = document.getElementById('btn-mcp-modal-disconnect');
            const promptSnippet = document.getElementById('mcp-ai-prompt-snippet');

            if (data.roomId) {
                if (roomInput && (!roomInput.value || roomInput.value.startsWith('PREVUE-') || roomInput.value.startsWith('ROOM-'))) {
                    roomInput.value = data.roomId;
                }
                if (promptSnippet) {
                    promptSnippet.textContent = `"In prevuemcp, connect to session ${data.roomId} and inspect model"`;
                }
            }

            if (pill && dot && label) {
                if (pill.hasAttribute('disabled') || pill.classList.contains('disabled')) {
                    label.textContent = 'Coming Soon';
                    pill.title = 'AI Assistant — Coming Soon';
                } else if (data.connected) {
                    pill.classList.add('connected');
                    dot.classList.add('connected');
                    const text = data.mode === 'tunnel' ? 'AI Connected (Tunnel)' : data.mode === 'cloud' ? 'AI Connected' : 'AI Connected (Local)';
                    label.textContent = text;
                    pill.title = 'Connected to AI assistant (Click to configure)';
                } else {
                    pill.classList.remove('connected');
                    dot.classList.remove('connected');
                    label.textContent = 'Talk to your AI';
                    pill.title = 'Talk to your AI — Cloudflare SSE + Browser WASM (Click to open)';
                }
            }

            if (modalDot && modalText) {
                modalDot.classList.toggle('connected', Boolean(data.connected));
                if (data.connected) {
                    modalText.textContent = data.mode === 'tunnel' ? 'Connected (Cloudflare Tunnel)' : data.mode === 'cloud' ? `Connected (Cloud + WASM · ${data.roomId || 'Active'})` : 'Connected (Localhost)';
                    if (btnModalSave) btnModalSave.textContent = 'Re-Connect';
                    if (btnModalDisconnect) btnModalDisconnect.classList.remove('hidden');
                } else {
                    modalText.textContent = 'Disconnected / Idle';
                    if (btnModalSave) btnModalSave.textContent = 'Connect';
                    if (btnModalDisconnect) btnModalDisconnect.classList.add('hidden');
                }
            }
        });

        // Tutorial Triggers
        this.bindButton('btn-start-tutorial', () => {
            eventBus.emit('START_TUTORIAL');
        });

        this.bindButton('btn-nav-tutorial', () => {
            eventBus.emit('START_TUTORIAL');
        });

        // Project State Sync
        eventBus.on('PROJECT_LOADED', (data: any) => {
            if (data?.incremental) {
                const linkedId = String(data?.project?.id || data?.model?.uuid || data?.project?.name || '');
                const parentId = this.currentProject?.id ? String(this.currentProject.id) : '';
                if (linkedId && linkedId !== parentId) {
                    const linkedName = data?.project?.name || data?.model?.name || 'Linked Model';
                    const linkedFormat = (
                        data?.project?.format ||
                        data?.model?.userData?.format ||
                        extractFileExtension(linkedName)?.replace('.', '') ||
                        extractFileExtension(data?.project?.file_url || '')?.replace('.', '') ||
                        '3D'
                    ).toUpperCase();
                    const existingIdx = this.linkedModels.findIndex(m => m.id === linkedId);
                    const entry = { id: linkedId, name: linkedName, format: linkedFormat };
                    if (existingIdx >= 0) {
                        this.linkedModels[existingIdx] = entry;
                    } else {
                        this.linkedModels.push(entry);
                    }
                    this.renderLinkedModelsDropdown();
                }
                return;
            }

            this.linkedModels = [];
            this.closeLinkedModelsDropdown();
            this.renderLinkedModelsDropdown();

            historyManager.clear();
            this.currentProject = data?.project || null;
            this.isReadOnly = Boolean(data?.project?.is_read_only);

            // Update 3D View Header Breadcrumbs and Share Button
            const projectName = data?.project?.name || 'Untitled Model';
            const titleEl = document.getElementById('header-project-title');
            if (titleEl) {
                titleEl.textContent = projectName;
                titleEl.title = projectName;
            }
            const formatBadge = document.getElementById('header-format-badge-text');
            if (formatBadge) {
                const rawFormat = data?.project?.format ||
                    data?.model?.userData?.format ||
                    extractFileExtension(data?.project?.name || '')?.replace('.', '') ||
                    extractFileExtension(data?.project?.file_url || '')?.replace('.', '') ||
                    '3D';
                formatBadge.textContent = rawFormat.toUpperCase();
            }
            document.getElementById('header-project-crumbs')?.classList.remove('hidden');
            document.getElementById('btn-header-share')?.classList.remove('hidden');

            // Check if ?embed=true or &turntable=true is in URL
            const urlParams = new URLSearchParams(window.location.search);
            this.isEmbedMode = urlParams.get('embed') === 'true' || urlParams.get('turntable') === 'true';

            if (this.isEmbedMode) {
                this.turntable.setupEmbedMode(() => this.toggleFullscreen());
            } else {
                document.getElementById('toolbar')?.classList.add('visible');
                this.viewCube.setVisible(true);
            }

            this.applyAccessRestrictions();

            this.setLoadedModel(data.model);
            if (data.units !== undefined) {
                const defaultMode = getDefaultUnitMode(data.units);
                this.setUnitMode(defaultMode);
            }

            if (this.isEmbedMode) {
                this.turntable.start();
            } else {
                // Always set highlight as default active tool when 3D model is loaded
                this.activateTool('highlight', true);
            }
        });

        eventBus.on('PROJECT_REMOVED', (projectId: string) => {
            if (!projectId) return;
            const prevLen = this.linkedModels.length;
            this.linkedModels = this.linkedModels.filter(m => m.id !== String(projectId));
            if (this.linkedModels.length !== prevLen) {
                this.renderLinkedModelsDropdown();
            }
        });

        eventBus.on('PROJECT_UNITS_UPDATED', (data: { units: number }) => {
            const defaultMode = getDefaultUnitMode(data.units);
            this.setUnitMode(defaultMode);
            eventBus.emit('TOGGLE_UNIT_MODE', defaultMode);
        });

        const handleHomeOrUnload = () => {
            this.stopTurntable();
            this.walkController?.stop();
            this.walkController?.exitFps();
            this.activateTool(null);
            this.setLoadedModel(null);
            this.currentProject = null;
            this.linkedModels = [];
            this.closeLinkedModelsDropdown();
            this.renderLinkedModelsDropdown();
            document.getElementById('header-project-crumbs')?.classList.add('hidden');
            document.getElementById('btn-header-share')?.classList.add('hidden');
            const headerTitleEl = document.getElementById('header-project-title');
            if (headerTitleEl) {
                headerTitleEl.textContent = '';
            }
            this.isReadOnly = false;
            this.isEmbedMode = false;
            document.getElementById('btn-turntable')?.classList.remove('active');
            ViewStyleMenuController.close();
            document.getElementById('camera-dropup-menu')?.classList.add('hidden');
            document.getElementById('camera-dropup-wrap')?.classList.remove('open');
            document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
            document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
            document.getElementById('measure-dropup-menu')?.classList.add('hidden');
            document.getElementById('measure-dropup-wrap')?.classList.remove('open');
            document.getElementById('export-dropup-menu')?.classList.add('hidden');
            document.getElementById('export-dropup-wrap')?.classList.remove('open');
            document.getElementById('modal-ifc-export-overlay')?.classList.add('hidden');
            document.getElementById('support-dropdown-menu')?.classList.add('hidden');
            document.getElementById('user-dropdown-menu')?.classList.add('hidden');
            document.getElementById('toolbar')?.classList.remove('visible');
            this.viewCube.setVisible(false);
            document.getElementById('header-project-crumbs')?.classList.add('hidden');
            document.getElementById('btn-header-share')?.classList.add('hidden');
            document.body.classList.remove('is-sheets-mode');
            const btnSheets = document.getElementById('btn-rvt-sheets') as HTMLButtonElement | null;
            if (btnSheets) {
                btnSheets.classList.add('hidden', 'disabled');
                btnSheets.classList.remove('active');
                btnSheets.disabled = true;
                btnSheets.setAttribute('aria-disabled', 'true');
            }
            eventBus.emit('DELETE_ALL_MEASUREMENTS');
            eventBus.emit('UPDATE_USAGE_GUIDE', null);
        };

        eventBus.on('UI_NAVIGATE_HOME', handleHomeOrUnload);
        eventBus.on('UI_NAVIGATE_HOME_CONFIRMED', handleHomeOrUnload);
        eventBus.on('PROJECT_UNLOADED', handleHomeOrUnload);

        // IFC4 Export Trigger
        eventBus.on('TRIGGER_IFC_EXPORT', (options?: { forceSelectedOnly?: boolean; project?: any }) => {
            const titleEl = document.getElementById('header-project-title');
            const project = options?.project || this.currentProject || (titleEl?.textContent?.trim() ? { name: titleEl.textContent.trim() } : undefined);
            IfcExportManager.startExport({
                world: this.world,
                project,
                forceSelectedOnly: options?.forceSelectedOnly,
                unitMode: this.currentUnitMode,
                modelUnitId: this.loadedModel?.userData?.units
            });
        });

        eventBus.on('UI_REQUEST_TOOL', (tool: any) => {
            this.activateTool(tool, true);
        });

        // Toolbar Button Bindings
        this.bindButton('btn-turntable', () => this.toggleTurntable());
        this.bindButton('btn-highlight', () => this.activateTool('highlight'));
        this.bindButton('btn-clipper', () => this.activateTool('clipper'));
        this.bindButton('btn-mode-comment', () => {
            showToast('Comments are disabled. Use Markup (K) instead.', 'info');
        });
        this.bindButton('btn-mode-markup', () => {
            if (this.isReadOnly) {
                showToast('Markups are disabled in public view mode.', 'info');
                return;
            }
            this.activateTool('markup');
        });
        this.bindButton('btn-clash-detect', (e) => {
            if (this.isReadOnly) {
                showToast('Clash detection is disabled in public view mode.', 'info');
                return;
            }
            const btn = e.currentTarget as HTMLButtonElement | null;
            if (btn?.disabled) return;
            eventBus.emit('UI_OPEN_CLASH_MODAL');
        });
        
        this.bindButton('btn-link-model', (e) => {
            console.debug('[LayoutManager] Link Model button clicked. Emitting UI_PROMPT_PROJECT_LINK.');
            e.stopPropagation();
            this.expandHierarchySidebar();
            eventBus.emit('UI_PROMPT_PROJECT_LINK');
        });

        this.bindButton('btn-link-project', (e) => {
            if (this.isReadOnly) {
                showToast('Model linking is disabled in public view mode.', 'info');
                return;
            }
            console.debug('[LayoutManager] Bottom toolbar Link Model button clicked. Emitting UI_PROMPT_PROJECT_LINK.');
            e.stopPropagation();
            eventBus.emit('UI_PROMPT_PROJECT_LINK');
        });

        this.bindButton('btn-measurement-clear', () => {
            eventBus.emit('DELETE_ALL_MEASUREMENTS');
        });

        this.bindButton('btn-rvt-sheets', () => {
            eventBus.emit('TOGGLE_RVT_SHEETS');
        });

        this.bindButton('btn-home', () => {
            eventBus.emit('UI_NAVIGATE_HOME');
        });

        this.bindButton('btn-header-share', () => {
            if (this.currentProject) {
                eventBus.emit('PROJECT_SHARE_REQUESTED', this.currentProject);
            } else {
                showToast('Save or load a cloud project to share.', 'info');
            }
        });

        this.bindButton('btn-toggle-textless', () => {
            this.toggleTextlessMode();
        });

        this.bindButton('btn-toggle-theme', () => {
            this.toggleTheme();
        });

        if (this.headerLogo) {
            this.headerLogo.onclick = () => eventBus.emit('UI_NAVIGATE_HOME');
        }

        this.bindButton('btn-zoom-extents', () => {
            eventBus.emit('UI_ZOOM_EXTENTS');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Zoom');
        });

        const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement | null;
        const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement | null;
        if (btnUndo) {
            btnUndo.onclick = () => historyManager.undo();
        }
        if (btnRedo) {
            btnRedo.onclick = () => historyManager.redo();
        }

        eventBus.on('HISTORY_STATE_CHANGED', (state: { canUndo: boolean; canRedo: boolean; undoName: string | null; redoName: string | null }) => {
            if (btnUndo) {
                btnUndo.disabled = !state.canUndo;
                btnUndo.classList.toggle('disabled', !state.canUndo);
                btnUndo.title = state.undoName ? `Undo: ${state.undoName} (Ctrl+Z)` : 'Undo (Ctrl+Z)';
            }
            if (btnRedo) {
                btnRedo.disabled = !state.canRedo;
                btnRedo.classList.toggle('disabled', !state.canRedo);
                btnRedo.title = state.redoName ? `Redo: ${state.redoName} (Ctrl+Y)` : 'Redo (Ctrl+Y)';
            }
        });

        eventBus.on('HISTORY_UNDO', () => historyManager.undo());
        eventBus.on('HISTORY_REDO', () => historyManager.redo());


        // Camera Mode Dropup Tab
        const btnCameraProjection = document.getElementById('btn-camera-projection');
        const cameraMenu = document.getElementById('camera-dropup-menu');
        const cameraWrap = document.getElementById('camera-dropup-wrap');
        if (btnCameraProjection && cameraMenu) {
            btnCameraProjection.onclick = (e) => {
                e.stopPropagation();
                const willOpen = cameraMenu.classList.contains('hidden');
                cameraMenu.classList.toggle('hidden');
                cameraWrap?.classList.toggle('open', willOpen);
                document.getElementById('style-dropup-menu')?.classList.add('hidden');
                document.getElementById('style-dropup-wrap')?.classList.remove('open');
                document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
                document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
                document.getElementById('export-dropup-menu')?.classList.add('hidden');
                document.getElementById('export-dropup-wrap')?.classList.remove('open');
                document.getElementById('measure-dropup-menu')?.classList.add('hidden');
                document.getElementById('measure-dropup-wrap')?.classList.remove('open');
                document.getElementById('export-dropup-menu')?.classList.add('hidden');
                document.getElementById('export-dropup-wrap')?.classList.remove('open');
            };

            document.addEventListener('click', (e) => {
                if (!cameraMenu.classList.contains('hidden') &&
                    !btnCameraProjection.contains(e.target as Node) &&
                    !cameraMenu.contains(e.target as Node)) {
                    cameraMenu.classList.add('hidden');
                    cameraWrap?.classList.remove('open');
                }
            });

            cameraMenu.querySelectorAll('.camera-dropup-item').forEach((item) => {
                item.addEventListener('click', () => {
                    const el = item as HTMLElement;
                    const mode = el.dataset.mode;
                    if (mode) {
                        eventBus.emit('CAMERA_SET_MODE', mode);
                        cameraMenu.classList.add('hidden');
                        cameraWrap?.classList.remove('open');
                    }
                });
            });
        }

        // Viewports Dropup Tab
        const btnViewportLayout = document.getElementById('btn-viewport-layout');
        const viewportsMenu = document.getElementById('viewports-dropup-menu');
        const viewportsWrap = document.getElementById('viewports-dropup-wrap');
        if (btnViewportLayout && viewportsMenu) {
            btnViewportLayout.onclick = (e) => {
                e.stopPropagation();
                const willOpen = viewportsMenu.classList.contains('hidden');
                viewportsMenu.classList.toggle('hidden');
                viewportsWrap?.classList.toggle('open', willOpen);
                document.getElementById('style-dropup-menu')?.classList.add('hidden');
                document.getElementById('style-dropup-wrap')?.classList.remove('open');
                document.getElementById('camera-dropup-menu')?.classList.add('hidden');
                document.getElementById('camera-dropup-wrap')?.classList.remove('open');
                document.getElementById('measure-dropup-menu')?.classList.add('hidden');
                document.getElementById('measure-dropup-wrap')?.classList.remove('open');
                document.getElementById('export-dropup-menu')?.classList.add('hidden');
                document.getElementById('export-dropup-wrap')?.classList.remove('open');
            };

            document.addEventListener('click', (e) => {
                if (!viewportsMenu.classList.contains('hidden') &&
                    !btnViewportLayout.contains(e.target as Node) &&
                    !viewportsMenu.contains(e.target as Node)) {
                    viewportsMenu.classList.add('hidden');
                    viewportsWrap?.classList.remove('open');
                }
            });

            viewportsMenu.querySelectorAll('.viewports-dropup-item').forEach((item) => {
                item.addEventListener('click', () => {
                    const el = item as HTMLElement;
                    const layout = parseInt(el.dataset.layout || '1', 10) as 1 | 2 | 4;
                    eventBus.emit('VIEWPORT_LAYOUT_SET', layout);
                    viewportsMenu.classList.add('hidden');
                    viewportsWrap?.classList.remove('open');
                });
            });
        }

        eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: { layout: 1 | 2 | 4 }) => {
            const labelEl = document.getElementById('label-viewport-layout');
            if (labelEl) {
                labelEl.textContent = data.layout === 1 ? '1 View' : data.layout === 2 ? '2 Views' : '4 Views';
            }
            const menu = document.getElementById('viewports-dropup-menu');
            if (menu) {
                menu.querySelectorAll('.viewports-dropup-item').forEach((item) => {
                    const el = item as HTMLElement;
                    el.classList.toggle('active', el.dataset.layout === String(data.layout));
                });
            }
        });

        // Measure Mode Dropup Tab
        const btnMeasurement = document.getElementById('btn-measurement');
        const measureMenu = document.getElementById('measure-dropup-menu');
        const measureWrap = document.getElementById('measure-dropup-wrap');
        if (btnMeasurement && measureMenu) {
            btnMeasurement.onclick = (e) => {
                e.stopPropagation();

                // Close other dropup menus
                document.getElementById('style-dropup-menu')?.classList.add('hidden');
                document.getElementById('style-dropup-wrap')?.classList.remove('open');
                document.getElementById('camera-dropup-menu')?.classList.add('hidden');
                document.getElementById('camera-dropup-wrap')?.classList.remove('open');
                document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
                document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
                document.getElementById('export-dropup-menu')?.classList.add('hidden');
                document.getElementById('export-dropup-wrap')?.classList.remove('open');

                // Every time the user clicks the measure button, show the dropup menu
                const target = e.target as HTMLElement | null;
                const isChevron = target?.closest('.dropup-chevron');
                if (isChevron && !measureMenu.classList.contains('hidden')) {
                    measureMenu.classList.add('hidden');
                    measureWrap?.classList.remove('open');
                } else {
                    measureMenu.classList.remove('hidden');
                    measureWrap?.classList.add('open');
                }

                if (this.activeToolName !== 'measure') {
                    this.activateTool('measure', true);
                }
            };

            document.addEventListener('click', (e) => {
                if (!measureMenu.classList.contains('hidden') &&
                    !btnMeasurement.contains(e.target as Node) &&
                    !measureMenu.contains(e.target as Node)) {
                    measureMenu.classList.add('hidden');
                    measureWrap?.classList.remove('open');
                }
            });

            measureMenu.querySelectorAll('.measure-dropup-item').forEach((item) => {
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const el = item as HTMLElement;
                    const mode = el.dataset.measureMode as any;
                    if (mode) {
                        eventBus.emit('MEASURE_SET_MODE', { mode });
                        measureMenu.classList.add('hidden');
                        measureWrap?.classList.remove('open');
                        if (this.activeToolName !== 'measure') {
                            this.activateTool('measure');
                        }
                    }
                });
            });

            const btnToggleDeltas = document.getElementById('btn-measure-toggle-deltas');
            const deltasIndicator = document.getElementById('deltas-switch-indicator');
            let deltasActive = false;
            if (btnToggleDeltas) {
                btnToggleDeltas.onclick = (e) => {
                    e.stopPropagation();
                    deltasActive = !deltasActive;
                    if (deltasIndicator) {
                        deltasIndicator.textContent = deltasActive ? 'On' : 'Off';
                        deltasIndicator.classList.toggle('active', deltasActive);
                    }
                    eventBus.emit('MEASURE_TOGGLE_DELTAS', { showDeltas: deltasActive });
                };
            }

            const btnDropupClear = document.getElementById('btn-measure-dropup-clear');
            if (btnDropupClear) {
                btnDropupClear.onclick = (e) => {
                    e.stopPropagation();
                    measureMenu.classList.add('hidden');
                    measureWrap?.classList.remove('open');
                    eventBus.emit('DELETE_ALL_MEASUREMENTS');
                };
            }
        }

        // Combined IFC & 2D CAD (DXF) Export Dropup Tab
        const btnExportCombined = document.getElementById('btn-export-combined');
        const exportMenu = document.getElementById('export-dropup-menu');
        const exportWrap = document.getElementById('export-dropup-wrap');
        if (btnExportCombined && exportMenu) {
            btnExportCombined.onclick = (e) => {
                e.stopPropagation();
                const willOpen = exportMenu.classList.contains('hidden');
                exportMenu.classList.toggle('hidden');
                exportWrap?.classList.toggle('open', willOpen);

                // Close other dropup menus
                document.getElementById('style-dropup-menu')?.classList.add('hidden');
                document.getElementById('style-dropup-wrap')?.classList.remove('open');
                document.getElementById('camera-dropup-menu')?.classList.add('hidden');
                document.getElementById('camera-dropup-wrap')?.classList.remove('open');
                document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
                document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
                document.getElementById('measure-dropup-menu')?.classList.add('hidden');
                document.getElementById('measure-dropup-wrap')?.classList.remove('open');
            };

            document.addEventListener('click', (e) => {
                if (!exportMenu.classList.contains('hidden') &&
                    !btnExportCombined.contains(e.target as Node) &&
                    !exportMenu.contains(e.target as Node)) {
                    exportMenu.classList.add('hidden');
                    exportWrap?.classList.remove('open');
                }
            });

            const btnDropupIfc = document.getElementById('btn-dropup-export-ifc');
            if (btnDropupIfc) {
                btnDropupIfc.onclick = (e) => {
                    e.stopPropagation();
                    exportMenu.classList.add('hidden');
                    exportWrap?.classList.remove('open');
                    eventBus.emit('TRIGGER_IFC_EXPORT', { project: this.currentProject });
                };
            }

            const btnDropupDxf = document.getElementById('btn-dropup-export-dxf');
            if (btnDropupDxf) {
                btnDropupDxf.onclick = (e) => {
                    e.stopPropagation();
                    exportMenu.classList.add('hidden');
                    exportWrap?.classList.remove('open');
                    const titleEl = document.getElementById('header-project-title');
                    const projName = this.currentProject?.name || titleEl?.textContent?.trim();
                    eventBus.emit('SECTION_EXPORT_DXF', { projectName: projName });
                };
            }
        }

        eventBus.on('MEASURE_MODE_CHANGED', (data: { mode: string }) => {
            const labelEl = document.getElementById('label-measurement');
            if (labelEl) {
                const modeLabels: Record<string, string> = {
                    distance: 'Dist',
                    angle: 'Angle',
                    elevation: 'Elev',
                    area: 'Area',
                    volume: 'Volume',
                    clearance: 'Clearance'
                };
                labelEl.textContent = modeLabels[data.mode] || 'Measure';
            }
            const menu = document.getElementById('measure-dropup-menu');
            if (menu) {
                menu.querySelectorAll('.measure-dropup-item').forEach((item) => {
                    const el = item as HTMLElement;
                    el.classList.toggle('active', el.dataset.measureMode === data.mode);
                });
            }
        });

        this.bindButton('btn-fullscreen', () => {
            this.toggleFullscreen();
        });

        if (this.btnRefresh) this.btnRefresh.onclick = () => window.location.reload();

        this.bindButton('btn-unit-toggle', () => {
            const modes: UnitMode[] = ['mm', 'm', 'ft-in'];
            const idx = modes.indexOf(this.currentUnitMode);
            const newMode = modes[(idx + 1) % modes.length];
            this.setUnitMode(newMode);
            eventBus.emit('TOGGLE_UNIT_MODE', newMode);
        });

        // Right Sidebar Accordion Authority
        RightSidebarAccordion.init();

        // Left Sidebar Toggles
        const leftSidebarIds = ['nav-hint', 'clash-card', 'properties-panel'];
        const isMobileScreen = () => isMobileViewport();

        // Ensure all cards are collapsed initially on tablet and mobile
        if (isMobileScreen()) {
            ['nav-hint', 'comments-card', 'layers-card', 'clash-card', 'properties-panel'].forEach(id => {
                document.getElementById(id)?.classList.add('collapsed');
            });
        }

        leftSidebarIds.forEach(id => {
            const toggle = document.getElementById(`${id.split('-')[0]}-toggle-header`);
            if (toggle) {
                toggle.onclick = (e: MouseEvent) => {
                    const target = e.target as HTMLElement | null;
                    if (target && (target.closest('.panel-header-actions') || target.closest('button'))) {
                        return;
                    }
                    const targetCard = document.getElementById(id);
                    if (!targetCard) return;
                    targetCard.classList.toggle('collapsed');
                };
            }
        });

        // Tap outside to collapse open sidebar cards on tablet and mobile
        this.container.addEventListener('pointerdown', (e: PointerEvent) => {
            if (isMobileScreen()) {
                const target = e.target as HTMLElement;
                if (!target.closest('.nav-card') && !target.closest('.bottom-toolbar') && !target.closest('.markup-floating-toolbar') && !target.closest('.overlay') && !target.closest('.center-modal')) {
                    ['nav-hint', 'comments-card', 'layers-card', 'clash-card', 'properties-panel'].forEach(id => {
                        const card = document.getElementById(id);
                        if (card && !card.classList.contains('collapsed')) {
                            card.classList.add('collapsed');
                        }
                    });
                }
            }
        });

        // Keyboard Shortcuts Authority
        GlobalShortcutsManager.bind(this);
    }



    private bindButton(id: string, handler: (e: MouseEvent) => void) {
        const btn = document.getElementById(id);
        if (btn) btn.onclick = handler;
    }

    public toggleTurntable(): boolean {
        if (!this.loadedModel) {
            showToast('Load a model to use turntable.', 'info');
            return false;
        }
        const isRunning = this.turntable.toggle();
        const btn = document.getElementById('btn-turntable');
        if (btn) {
            btn.classList.toggle('active', isRunning);
        }
        if (isRunning) {
            showToast('Turntable auto-rotate active (T or Esc to stop)', 'info');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Turntable Auto-Rotate');
        } else {
            showToast('Turntable stopped', 'info');
            eventBus.emit('UPDATE_USAGE_GUIDE', null);
        }
        return isRunning;
    }

    public stopTurntable() {
        if (this.turntable.isRunning()) {
            this.turntable.stop();
            document.getElementById('btn-turntable')?.classList.remove('active');
            eventBus.emit('UPDATE_USAGE_GUIDE', null);
        }
    }

    public isFpsMode(): boolean {
        return this.walkController?.isFpsActive() ?? false;
    }

    public stopFps(): void {
        this.walkController?.exitFps();
    }

    public expandCommentsSidebar(): void {
        RightSidebarAccordion.expandComments();
    }

    public expandHierarchySidebar(): void {
        RightSidebarAccordion.expandHierarchy();
    }

    public collapseCommentsSidebar(): void {
        RightSidebarAccordion.collapseComments();
    }

    public collapseHierarchySidebar(): void {
        RightSidebarAccordion.collapseHierarchy();
    }

    public activateTool(tool: 'highlight' | 'clipper' | 'measure' | 'comment' | 'markup' | 'map' | null, force: boolean = false) {
        if (tool === 'comment') {
            return;
        }
        if (tool !== null && tool !== 'highlight') {
            this.stopTurntable();
        }
        const isTogglingOff = !force && ((tool === 'highlight' && this.isHighlightEnabled) || (tool === this.activeToolName));
        const wasMarkup = this.activeToolName === 'markup';
        this.isHighlightEnabled = false;

        if (isTogglingOff || tool === null) {
            this.activeToolName = null;
            eventBus.emit('tool:activated', null);
            this.updateToolUI();
            eventBus.emit('UPDATE_USAGE_GUIDE', null);

            // Automatically move into highlight mode when exiting markup mode
            if (wasMarkup && tool !== 'highlight') {
                this.activateTool('highlight');
            }
            return;
        }

        if (tool === 'highlight') this.isHighlightEnabled = true;

        // Auto-collapse open sidebar cards into pills on tablet and mobile when activating a tool
        if (isMobileViewport()) {
            const sidebarIds = ['nav-hint', 'doc-card', 'comments-card', 'layers-card', 'clash-card', 'properties-panel'];
            sidebarIds.forEach(id => {
                document.getElementById(id)?.classList.add('collapsed');
            });
        }

        eventBus.emit('tool:activated', tool);
        this.activeToolName = tool;
        this.updateToolUI();
        
        const guideLabel = tool === 'clipper' ? 'Sectioning' : 
                           tool === 'measure' ? 'Measurement' :
                           tool === 'markup' ? 'Free-form Markup' : 'Highlight';
        eventBus.emit('UPDATE_USAGE_GUIDE', guideLabel);
    }

    private setLoadedModel(model: THREE.Object3D | null) {
        this.loadedModel = model;
        if (model) {
            if (isMobileViewport(767)) {
                this.layersCard?.classList.add('hidden', 'collapsed');
                this.commentsCard?.classList.add('hidden', 'collapsed');
                this.navCard?.classList.add('hidden', 'collapsed');
            } else if (isMobileViewport(1024)) {
                this.layersCard?.classList.remove('hidden');
                this.layersCard?.classList.add('collapsed');
                this.commentsCard?.classList.add('hidden', 'collapsed');
                this.navCard?.classList.add('collapsed');
            } else {
                this.layersCard?.classList.remove('hidden', 'collapsed');
                this.commentsCard?.classList.add('hidden', 'collapsed');
            }
            this.viewCube.setVisible(true);
            this.renderModelViewsMenu(model);
        } else {
            this.layersCard?.classList.add('hidden');
            this.commentsCard?.classList.add('hidden');
            this.viewCube.setVisible(false);
            this.renderModelViewsMenu(null);
            document.getElementById('header-project-crumbs')?.classList.add('hidden');
            document.getElementById('btn-header-share')?.classList.add('hidden');
        }
    }

    private renderModelViewsMenu(model: THREE.Object3D | null): void {
        const section = document.getElementById('camera-views-section');
        const list = document.getElementById('camera-views-list');
        if (!section || !list) return;

        list.innerHTML = '';
        const views = getNavigableRvtViews(model?.userData?.views as RvtView[] | undefined);
        if (!model || views.length === 0) {
            section.classList.add('hidden');
            return;
        }

        const cameraMenu = document.getElementById('camera-dropup-menu');
        const cameraWrap = document.getElementById('camera-dropup-wrap');

        views.forEach((view) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'camera-dropup-item camera-view-item';
            btn.title = `${view.name} (${getRvtViewKindLabel(view.kind)})`;

            const nameSpan = document.createElement('span');
            nameSpan.className = 'camera-view-name';
            nameSpan.textContent = view.name || 'View';

            const kindSpan = document.createElement('span');
            kindSpan.className = 'camera-view-kind';
            kindSpan.textContent = getRvtViewKindLabel(view.kind);

            btn.appendChild(nameSpan);
            btn.appendChild(kindSpan);

            btn.addEventListener('click', () => {
                applyRvtViewToCamera(view, this.world, this.loadedModel);
                cameraMenu?.classList.add('hidden');
                cameraWrap?.classList.remove('open');
                showToast(`View: ${view.name}`, 'info');
            });

            list.appendChild(btn);
        });

        section.classList.remove('hidden');
    }

    private setUnitMode(mode: UnitMode) {
        this.currentUnitMode = mode;
        const spanValue = document.getElementById('unit-label');
        if (spanValue) spanValue.textContent = mode.toUpperCase();
        const btnUnit = document.getElementById('btn-unit-toggle');
        if (btnUnit) btnUnit.title = `Units: ${mode.toUpperCase()}`;
    }

    private updateToolUI() {
        const active = this.activeToolName;
        const tools = [
            { id: 'btn-highlight', name: 'highlight' },
            { id: 'btn-clipper', name: 'clipper' },
            { id: 'btn-measurement', name: 'measure' },
            { id: 'btn-mode-markup', name: 'markup' }
        ];

        // Show sectioning sub-action buttons only when clipper tool is active
        const isClipperActive = active === 'clipper';
        document.getElementById('btn-clipper-toggle')?.classList.toggle('hidden', !isClipperActive);
        document.getElementById('btn-clipper-clear')?.classList.toggle('hidden', !isClipperActive);

        // Show measurement sub-action buttons only when measurement tool is active
        const isMeasureActive = active === 'measure';
        document.getElementById('btn-unit-toggle')?.classList.toggle('hidden', !isMeasureActive);
        document.getElementById('btn-measurement-clear')?.classList.toggle('hidden', !isMeasureActive);

        tools.forEach(tool => {
            const el = document.getElementById(tool.id);
            if (el) {
                if (active === tool.name) {
                    el.classList.add('active');
                } else {
                    el.classList.remove('active');
                }
            }
        });
    }

    public toggleFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch((err) => {
                console.warn('[LayoutManager] Fullscreen request failed:', err);
            });
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen().catch((err) => {
                    console.warn('[LayoutManager] Exit fullscreen failed:', err);
                });
            }
        }
    }




    private applyAccessRestrictions() {
        const btnComment = document.getElementById('btn-mode-comment');
        const btnMarkup = document.getElementById('btn-mode-markup');
        const btnClash = document.getElementById('btn-clash-detect');
        const btnLinkProject = document.getElementById('btn-link-project');
        const clashCard = document.getElementById('clash-card');

        if (this.isReadOnly) {
            if (btnComment) {
                btnComment.classList.add('disabled');
                btnComment.setAttribute('title', 'Comments disabled in public view mode');
            }
            if (btnMarkup) {
                btnMarkup.classList.add('disabled');
                btnMarkup.setAttribute('title', 'Markup disabled in public view mode');
            }
            if (btnClash) {
                btnClash.classList.add('disabled');
                btnClash.setAttribute('title', 'Clash detection disabled in public view mode');
            }
            if (btnLinkProject) {
                btnLinkProject.classList.add('disabled');
                btnLinkProject.setAttribute('title', 'Model linking disabled in public view mode');
            }
            clashCard?.classList.add('hidden');
        } else {
            if (btnComment) {
                btnComment.classList.remove('disabled');
                btnComment.setAttribute('title', 'Comment (K)');
            }
            if (btnMarkup) {
                btnMarkup.classList.remove('disabled');
                btnMarkup.setAttribute('title', 'Free-form 3D Markup Pen');
            }
            if (btnClash) {
                btnClash.classList.remove('disabled');
                btnClash.setAttribute('title', 'Clash Detection');
            }
            if (btnLinkProject) {
                btnLinkProject.classList.remove('disabled');
                btnLinkProject.setAttribute('title', 'Link Project Model');
            }
        }
    }

    private restoreTextlessMode(): void {
        try {
            const saved = localStorage.getItem('prevue_textless_mode');
            const isTextless = saved === null ? true : saved === 'true';
            this.setTextlessMode(isTextless, false, false);
        } catch {
            this.setTextlessMode(true, false, false);
        }
    }

    public toggleTextlessMode(): void {
        const isCurrentlyTextless = document.body.classList.contains('is-textless');
        this.setTextlessMode(!isCurrentlyTextless, true, true);
    }

    public setTextlessMode(textless: boolean, notify: boolean = false, persist: boolean = true): void {
        document.body.classList.toggle('is-textless', textless);

        const btn = document.getElementById('btn-toggle-textless');
        if (btn) {
            btn.classList.toggle('is-off', textless);
            btn.classList.toggle('is-on', !textless);
            btn.setAttribute('aria-checked', textless ? 'false' : 'true');
            btn.title = textless ? 'Toggle Button Labels (Labels: OFF)' : 'Toggle Button Labels (Labels: ON)';
        }

        if (persist) {
            try {
                localStorage.setItem('prevue_textless_mode', textless ? 'true' : 'false');
            } catch { }
        }

        if (notify) {
            showToast(textless ? 'Textless mode: ON (icons only)' : 'Textless mode: OFF (labels shown)', 'info');
        }
    }

    private restoreTheme(): void {
        try {
            const savedTheme = localStorage.getItem('prevue_theme');
            if (savedTheme === 'dark') {
                this.setTheme('dark', false);
            } else if (savedTheme === 'light') {
                this.setTheme('light', false);
            } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
                this.setTheme('dark', false);
            } else {
                this.setTheme('light', false);
            }
        } catch {
            this.setTheme('light', false);
        }
    }

    public toggleTheme(): void {
        const isDark = document.body.classList.contains('is-dark-mode');
        this.setTheme(isDark ? 'light' : 'dark', true);
    }

    public setTheme(theme: 'dark' | 'light', notify: boolean = false): void {
        const isDark = theme === 'dark';
        document.body.classList.toggle('is-dark-mode', isDark);
        document.documentElement.setAttribute('data-theme', theme);

        const btn = document.getElementById('btn-toggle-theme');
        const label = document.getElementById('theme-toggle-label');
        if (btn) {
            btn.title = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
        }
        if (label) {
            label.textContent = isDark ? 'Light' : 'Dark';
        }

        try {
            localStorage.setItem('prevue_theme', theme);
        } catch { }

        eventBus.emit('THEME_CHANGED', { theme, isDark });

        if (notify) {
            showToast(isDark ? 'Dark mode enabled' : 'Light mode enabled', 'info');
        }
    }

    private initLinkedModelsDropdown(): void {
        const toggleBtn = document.getElementById('btn-linked-models-toggle');
        const menu = document.getElementById('header-linked-models-menu');
        const manageBtn = document.getElementById('btn-header-manage-links');
        if (!toggleBtn || !menu) return;

        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isHidden = menu.classList.contains('hidden');
            if (isHidden) {
                document.getElementById('support-dropdown-menu')?.classList.add('hidden');
                document.getElementById('btn-support-toggle')?.setAttribute('aria-expanded', 'false');
                document.getElementById('user-dropdown-menu')?.classList.add('hidden');
                document.getElementById('user-profile')?.setAttribute('aria-expanded', 'false');
                this.renderLinkedModelsDropdown();
                menu.classList.remove('hidden');
                toggleBtn.setAttribute('aria-expanded', 'true');
            } else {
                this.closeLinkedModelsDropdown();
            }
        });

        manageBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeLinkedModelsDropdown();
            eventBus.emit('UI_PROMPT_PROJECT_LINK');
        });

        document.addEventListener('click', (e) => {
            if (!menu.classList.contains('hidden') && !toggleBtn.contains(e.target as Node) && !menu.contains(e.target as Node)) {
                this.closeLinkedModelsDropdown();
            }
        }, true);

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !menu.classList.contains('hidden')) {
                this.closeLinkedModelsDropdown();
            }
        });
    }

    private closeLinkedModelsDropdown(): void {
        const menu = document.getElementById('header-linked-models-menu');
        const toggleBtn = document.getElementById('btn-linked-models-toggle');
        menu?.classList.add('hidden');
        toggleBtn?.setAttribute('aria-expanded', 'false');
    }

    private renderLinkedModelsDropdown(): void {
        const wrap = document.getElementById('header-linked-models-wrap');
        const countEl = document.getElementById('header-linked-models-count');
        const labelEl = document.getElementById('header-linked-menu-label');
        const listEl = document.getElementById('header-linked-models-list');
        if (!wrap || !countEl || !labelEl || !listEl) return;

        const linkedCount = this.linkedModels.length;
        if (linkedCount === 0) {
            wrap.classList.add('hidden');
            this.closeLinkedModelsDropdown();
            listEl.replaceChildren();
            return;
        }

        wrap.classList.remove('hidden');
        countEl.textContent = `+${linkedCount} linked`;
        labelEl.textContent = `MODELS (${1 + linkedCount})`;

        const fragment = document.createDocumentFragment();

        // Parent row
        const parentName = this.currentProject?.name || 'Untitled Model';
        const parentFormat = (
            document.getElementById('header-format-badge-text')?.textContent ||
            this.currentProject?.format ||
            '3D'
        ).toUpperCase();
        fragment.appendChild(this.createLinkedModelRow({
            name: parentName,
            format: parentFormat,
            roleLabel: 'PARENT',
            isLinked: false
        }));

        const divider = document.createElement('div');
        divider.className = 'support-dropdown-divider';
        fragment.appendChild(divider);

        // Linked rows
        for (const item of this.linkedModels) {
            fragment.appendChild(this.createLinkedModelRow({
                id: item.id,
                name: item.name,
                format: item.format,
                roleLabel: 'LINKED',
                isLinked: true
            }));
        }

        listEl.replaceChildren(fragment);
    }

    private createLinkedModelRow(opts: {
        id?: string;
        name: string;
        format: string;
        roleLabel: string;
        isLinked: boolean;
    }): HTMLElement {
        const row = document.createElement('div');
        row.className = opts.isLinked ? 'header-linked-row is-linked' : 'header-linked-row is-parent';
        row.setAttribute('role', 'menuitem');

        const iconSpan = document.createElement('span');
        iconSpan.className = 'header-linked-row-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.innerHTML = opts.isLinked
            ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>'
            : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>';
        row.appendChild(iconSpan);

        const nameEl = document.createElement('span');
        nameEl.className = 'header-linked-row-name';
        nameEl.textContent = opts.name;
        nameEl.title = opts.name;
        row.appendChild(nameEl);

        const tagsWrap = document.createElement('span');
        tagsWrap.className = 'header-linked-row-tags';

        const roleTag = document.createElement('span');
        roleTag.className = 'header-linked-tag';
        roleTag.textContent = opts.roleLabel;
        tagsWrap.appendChild(roleTag);

        const fmtTag = document.createElement('span');
        fmtTag.className = 'header-linked-tag';
        fmtTag.textContent = opts.format;
        tagsWrap.appendChild(fmtTag);

        row.appendChild(tagsWrap);

        if (opts.isLinked && opts.id) {
            const unlinkBtn = document.createElement('button');
            unlinkBtn.type = 'button';
            unlinkBtn.className = 'header-linked-unlink-btn';
            unlinkBtn.title = `Unlink ${opts.name}`;
            unlinkBtn.setAttribute('aria-label', `Unlink ${opts.name}`);
            unlinkBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';
            unlinkBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                this.closeLinkedModelsDropdown();
                const confirmed = await showConfirmModal({
                    title: 'Unlink Model',
                    message: `Are you sure you want to unlink and remove "${opts.name}" from this project?`,
                    confirmText: 'Unlink',
                    cancelText: 'Cancel',
                    isDestructive: true
                });
                if (confirmed && opts.id) {
                    eventBus.emit('PROJECT_REMOVE_LINK', { modelId: opts.id });
                }
            });
            row.appendChild(unlinkBtn);
        }

        return row;
    }
}
