import * as THREE from 'three';
import { type Feature, type FeatureContext } from '../index';
import { CommentManager } from './CommentManager';
import { CommentsPanel } from './CommentsPanel';
import { MarkupCanvasManager } from './MarkupCanvasManager';
import { saveComment, updateComment } from './CommentService';
import { getCurrentUser } from '../../core/AuthService';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { isLocalProjectId } from '../../shared/Utilities';
import './comments.css';

import { CommentThreadController } from './CommentThreadController';

export { CommentManager, CommentsPanel, MarkupCanvasManager, CommentThreadController };

/**
 * CommentFeature
 * Manages 2D free-form viewport Markup saving, 3D comment pins, and the right-side markups/comments panel.
 * Standalone Chat (#btn-chat) remains disabled.
 */
export const CommentFeature: Feature = {
    id: 'comments',

    init: (context: FeatureContext) => {
        const { world, container } = context;

        // Keep standalone Chat button hidden
        document.getElementById('btn-chat')?.classList.add('hidden');

        // Initialize Comment Manager, Comments Panel, and Markup Canvas Manager
        const commentManager = new CommentManager();
        commentManager.world = world;
        commentManager.container = container;
        const commentsPanel = new CommentsPanel(world, commentManager, container);
        const markupManager = new MarkupCanvasManager(container);
        markupManager.scene = world.scene?.three || null;

        let isProjectReadOnly = false;
        let isLocalProject = false;
        let activeProject: any = null;
        let loadedModel: THREE.Object3D | null = null;
        let isSavingMarkup = false;
        let isMarkupActive = false;

        markupManager.onRequestPin = (clientX: number, clientY: number) => {
            const worldPoint = commentManager.getSnappedPoint({ clientX, clientY } as MouseEvent, container);
            if (!worldPoint) {
                showToast('Click directly on the 3D model to place the reference pin.', 'info');
                return null;
            }
            const camPos = world.camera.three.position.clone();
            const controls = world.camera.controls as any;
            const camTarget = controls && typeof controls.getTarget === 'function'
                ? controls.getTarget(new THREE.Vector3())
                : worldPoint.clone();
            const localPoint = loadedModel
                ? loadedModel.worldToLocal(worldPoint.clone())
                : worldPoint.clone();
            return { worldPoint, localPoint, camPos, camTarget };
        };

        markupManager.onPinPlacedStateChange = (drawingActive: boolean) => {
            if (world.camera?.controls) {
                (world.camera.controls as any).enabled = !drawingActive;
            }
            if (world.renderer) {
                const r = world.renderer as any;
                r.enabled = !drawingActive;
                if (!drawingActive && typeof r.update === 'function') {
                    r.update();
                }
            }
        };

        const unsubTool = eventBus.on('tool:activated', (toolId) => {
            const isMarkup = toolId === 'markup';

            if (isMarkup && (isProjectReadOnly || isLocalProject)) {
                showToast(
                    isLocalProject
                        ? 'Save the project to cloud to use Markups.'
                        : 'Markups are disabled in public view mode.',
                    'info'
                );
                isMarkupActive = false;
                markupManager.setEnabled(false);
                eventBus.emit('UI_REQUEST_TOOL', 'highlight');
                return;
            }

            isMarkupActive = isMarkup;
            markupManager.setEnabled(isMarkup);

            if (isMarkup) {
                commentsPanel.setVisible(true);
            } else {
                if (world.camera?.controls) {
                    (world.camera.controls as any).enabled = true;
                }
                if (world.renderer) {
                    const r = world.renderer as any;
                    r.enabled = true;
                    if (typeof r.update === 'function') r.update();
                }
            }
        });

        const unsubProject = eventBus.on('PROJECT_LOADED', (data: any) => {
            activeProject = data?.project || null;
            loadedModel = data?.model || null;
            isProjectReadOnly = Boolean(activeProject?.is_read_only);
            isLocalProject = !activeProject?.id || isLocalProjectId(activeProject.id);
            markupManager.scene = world.scene?.three || null;

            if (isLocalProject) {
                commentManager.clear();
                commentsPanel.setLoadedModel(null);
                commentsPanel.setProject(null);
                document.getElementById('comments-card')?.classList.add('hidden', 'collapsed');
                return;
            }

            commentsPanel.setLoadedModel(loadedModel);
            commentsPanel.setProject(activeProject, Boolean(data?.incremental));
        });

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
            activeProject = null;
            loadedModel = null;
            isProjectReadOnly = false;
            isLocalProject = false;
            isMarkupActive = false;
            commentManager.clear();
            commentsPanel.setLoadedModel(null);
            commentsPanel.setProject(null);
            markupManager.clear();
            markupManager.setEnabled(false);
        });

        const unsubSaveMarkup = eventBus.on('MARKUP_SAVE_TRIGGERED', async (payload: {
            markupData: string;
            title?: string;
            description?: string;
            priority?: 'critical' | 'high' | 'medium' | 'low';
        }) => {
            if (isSavingMarkup) return;
            if (!activeProject?.id) {
                showToast('Open a project before saving markups.', 'info');
                return;
            }
            if (isProjectReadOnly) {
                showToast('Markups are disabled in public view mode.', 'info');
                return;
            }
            if (isLocalProjectId(activeProject.id)) {
                showToast('Save the project to cloud before saving markups.', 'info');
                return;
            }
            if (!payload?.markupData) {
                showToast('Draw some markups before saving.', 'info');
                return;
            }

            isSavingMarkup = true;
            try {
                const anchor = markupManager.getMarkupAnchor();
                const camPos = anchor.capturedCamPos || world.camera.three.position.clone();
                const controls = world.camera.controls as any;
                const camTarget = anchor.capturedCamTarget || (controls && typeof controls.getTarget === 'function'
                    ? controls.getTarget(new THREE.Vector3())
                    : new THREE.Vector3());
                const localPoint = anchor.pinLocalPoint || (loadedModel
                    ? loadedModel.worldToLocal(camTarget.clone())
                    : camTarget.clone());

                const currentUser = await getCurrentUser();
                const title = (payload.title || '').trim() || 'Markup';
                const description = (payload.description || '').trim() || title;
                const priority = payload.priority || 'medium';

                // Render a fresh frame before compositing so WebGL canvas is populated
                const obcRenderer = world.renderer as any;
                if (obcRenderer?.postproduction?.enabled && obcRenderer?.postproduction?.composer?.render) {
                    obcRenderer.postproduction.composer.render();
                } else if (obcRenderer?.three && world.scene?.three && world.camera?.three) {
                    obcRenderer.three.render(world.scene.three, world.camera.three);
                }
                const viewportSnapshot = await markupManager.captureCompositeThumbnail(480, 270);
                let finalMarkupData = payload.markupData;
                if (viewportSnapshot) {
                    try {
                        const parsed = JSON.parse(payload.markupData);
                        if (parsed && !Array.isArray(parsed)) {
                            parsed.snapshot = viewportSnapshot;
                            finalMarkupData = JSON.stringify(parsed);
                        }
                    } catch {}
                }

                const saved = await saveComment(
                    activeProject.id,
                    title,
                    description,
                    localPoint,
                    camPos,
                    camTarget,
                    currentUser,
                    finalMarkupData,
                    priority,
                    viewportSnapshot
                );

                if (saved) {
                    if (viewportSnapshot && !saved.viewport_snapshot) {
                        saved.viewport_snapshot = viewportSnapshot;
                    }
                    eventBus.emit('COMMENT_SAVED', saved);
                    isMarkupActive = false;
                    markupManager.setEnabled(false);
                    eventBus.emit('UI_REQUEST_TOOL', 'highlight');
                    showToast('Markup saved.', 'success');
                }
            } catch (err: any) {
                console.error('[CommentFeature] Failed to save markup:', err);
                showToast('Failed to save markup.', 'error');
            } finally {
                isSavingMarkup = false;
            }
        });

        const unsubCommentSelected = eventBus.on('COMMENT_SELECTED', (comment: any) => {
            if (!comment) return;
            if (isMarkupActive) {
                isMarkupActive = false;
                eventBus.emit('UI_REQUEST_TOOL', 'highlight');
            }
            if (comment.markup_data) {
                let sheetContext: any = null;
                try {
                    const parsed = JSON.parse(comment.markup_data);
                    if (parsed?.sheetContext && typeof parsed.sheetContext.sheetId === 'number') {
                        sheetContext = parsed.sheetContext;
                    }
                } catch {
                    // Ignore JSON parse errors
                }

                if (sheetContext) {
                    eventBus.emit('NAVIGATE_TO_SHEET_MARKUP', {
                        sheetId: sheetContext.sheetId,
                        viewBox: sheetContext.viewBox,
                        onReady: () => {
                            markupManager.loadStrokes(comment.markup_data, undefined, undefined, comment.id);
                        }
                    });
                    return;
                }

                if (document.body.classList.contains('is-sheets-mode')) {
                    eventBus.emit('CLOSE_RVT_SHEETS');
                }

                markupManager.loadStrokes(
                    comment.markup_data,
                    { x: comment.cam_x, y: comment.cam_y, z: comment.cam_z },
                    { x: comment.target_x, y: comment.target_y, z: comment.target_z },
                    comment.id
                );
            } else {
                if (document.body.classList.contains('is-sheets-mode')) {
                    eventBus.emit('CLOSE_RVT_SHEETS');
                }
                markupManager.clear();
            }
        });

        const unsubEditMarkup = eventBus.on('EDIT_SAVED_MARKUP', (comment: any) => {
            if (!comment || isProjectReadOnly || isLocalProject) return;
            commentManager.setMarkersVisible(false);
            if (!isMarkupActive) {
                isMarkupActive = true;
                eventBus.emit('UI_REQUEST_TOOL', 'markup');
            }
            const beginEdit = () => markupManager.startEditingSavedMarkup(comment);

            let sheetCtx: any = null;
            if (comment.markup_data) {
                try {
                    const parsed = JSON.parse(comment.markup_data);
                    if (parsed?.sheetContext && typeof parsed.sheetContext.sheetId === 'number') {
                        sheetCtx = parsed.sheetContext;
                    }
                } catch {}
            }

            if (sheetCtx) {
                eventBus.emit('NAVIGATE_TO_SHEET_MARKUP', {
                    sheetId: sheetCtx.sheetId,
                    viewBox: sheetCtx.viewBox,
                    onReady: beginEdit
                });
            } else {
                commentManager.flyToComment(comment);
                setTimeout(beginEdit, 400);
            }
        });

        const unsubUpdateMarkup = eventBus.on('MARKUP_UPDATE_TRIGGERED', async (payload: {
            commentId: string;
            markupData: string;
        }) => {
            if (!payload?.commentId || !payload?.markupData) return;
            const obcRenderer = world.renderer as any;
            if (obcRenderer?.postproduction?.enabled && obcRenderer?.postproduction?.composer?.render) {
                obcRenderer.postproduction.composer.render();
            } else if (obcRenderer?.three && world.scene?.three && world.camera?.three) {
                obcRenderer.three.render(world.scene.three, world.camera.three);
            }
            const viewportSnapshot = await markupManager.captureCompositeThumbnail(480, 270);
            let finalMarkupData = payload.markupData;
            if (viewportSnapshot) {
                try {
                    const parsed = JSON.parse(payload.markupData);
                    if (parsed && !Array.isArray(parsed)) {
                        parsed.snapshot = viewportSnapshot;
                        finalMarkupData = JSON.stringify(parsed);
                    }
                } catch {}
            }
            const ok = await updateComment(payload.commentId, {
                markup_data: finalMarkupData
            });
            if (ok) {
                const target = commentManager.comments.find(c => c.id === payload.commentId);
                if (target) {
                    target.markup_data = finalMarkupData;
                    if (viewportSnapshot) target.viewport_snapshot = viewportSnapshot;
                    eventBus.emit('COMMENT_UPDATED', target);
                }
                isMarkupActive = false;
                markupManager.setEnabled(false);
                eventBus.emit('UI_REQUEST_TOOL', 'highlight');
                showToast('Markup updated.', 'success');
            } else {
                showToast('Failed to update markup.', 'error');
            }
        });

        const unsubViewport = eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: any) => {
            const rect = data?.perspectiveRect || data?.rect || null;
            markupManager.setViewportRect(rect);
        });

        const unsubAddAnnotation = eventBus.on('MARKUP_ADD_ANNOTATION', (data: any) => {
            if (data) markupManager.addAnnotation(data);
        });

        const unsubMarkupClear = eventBus.on('MARKUP_CLEAR', () => {
            markupManager.clear();
        });

        const controls = world.camera?.controls as any;
        const targetScratch = new THREE.Vector3();
        const onControlsUpdate = () => {
            const cam = world.camera?.three as any;
            if (!cam) return;
            const target = controls && typeof controls.getTarget === 'function'
                ? controls.getTarget(targetScratch)
                : undefined;
            markupManager.onCameraMove(
                cam.position,
                target,
                cam.isOrthographicCamera ? cam.zoom : undefined
            );
        };
        if (controls && typeof controls.addEventListener === 'function') {
            controls.addEventListener('update', onControlsUpdate);
        }

        const unsubCameraArrived = eventBus.on('CAMERA_ARRIVED_AT_COMMENT', () => {
            const cam = world.camera?.three as any;
            markupManager.setActiveCommentZoom(cam?.isOrthographicCamera ? cam.zoom : null);
        });

        return () => {
            if (controls && typeof controls.removeEventListener === 'function') {
                controls.removeEventListener('update', onControlsUpdate);
            }
            unsubCameraArrived();
            unsubTool();
            unsubProject();
            unsubUnload();
            unsubSaveMarkup();
            unsubEditMarkup();
            unsubUpdateMarkup();
            unsubCommentSelected();
            unsubViewport();
            unsubAddAnnotation();
            unsubMarkupClear();

            if (world.camera?.controls) {
                (world.camera.controls as any).enabled = true;
            }
            if (world.renderer) {
                const r = world.renderer as any;
                r.enabled = true;
                if (typeof r.update === 'function') r.update();
            }

            commentManager.clear();
            markupManager.clear();
            markupManager.setEnabled(false);
        };
    }
};
