import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { type Comment } from '../../../shared/Types';
import { getColorForUser } from '../../../shared/DOMUtils';
import { MarkupCanvasManager } from '../MarkupCanvasManager';
import { eventBus } from '../../../shared/EventBus';
import reportProgressModalHtml from './report-progress-modal.html?raw';

function parseSheetContext(markupData?: string): { sheetId: number; viewBox?: any } | null {
    if (!markupData) return null;
    try {
        const parsed = JSON.parse(markupData);
        if (parsed?.sheetContext && typeof parsed.sheetContext.sheetId === 'number') {
            return parsed.sheetContext;
        }
    } catch {}
    return null;
}

async function captureSheetSvgToCanvas(
    offCtx: CanvasRenderingContext2D,
    rtWidth: number,
    rtHeight: number
): Promise<boolean> {
    const sheetsSvg = document.getElementById('sheets-svg-canvas') as SVGSVGElement | null;
    if (!sheetsSvg) return false;
    try {
        const cloned = sheetsSvg.cloneNode(true) as SVGSVGElement;
        const svgRect = sheetsSvg.getBoundingClientRect();
        if (!cloned.getAttribute('xmlns')) {
            cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        }
        if (svgRect.width > 0 && svgRect.height > 0) {
            cloned.setAttribute('width', String(svgRect.width));
            cloned.setAttribute('height', String(svgRect.height));
        }
        const svgString = new XMLSerializer().serializeToString(cloned);
        const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
        const svgUrl = URL.createObjectURL(svgBlob);

        await new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
                const srcW = svgRect.width || rtWidth;
                const srcH = svgRect.height || rtHeight;
                const scale = Math.min(rtWidth / srcW, rtHeight / srcH);
                const drawW = srcW * scale;
                const drawH = srcH * scale;
                const drawX = (rtWidth - drawW) / 2;
                const drawY = (rtHeight - drawH) / 2;
                offCtx.drawImage(img, drawX, drawY, drawW, drawH);
                URL.revokeObjectURL(svgUrl);
                resolve();
            };
            img.onerror = () => {
                URL.revokeObjectURL(svgUrl);
                resolve();
            };
            img.src = svgUrl;
        });
        return true;
    } catch {
        return false;
    }
}

let reportOverlay: HTMLElement | null = null;

function waitFrames(n: number): Promise<void> {
    return new Promise(resolve => {
        let count = 0;
        const tick = () => {
            count++;
            if (count >= n) resolve();
            else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

function showReportModal(total: number) {
    if (reportOverlay) reportOverlay.remove();

    const container = document.createElement('div');
    container.innerHTML = reportProgressModalHtml;
    const overlay = container.firstElementChild as HTMLElement;

    const text = overlay.querySelector('#report-progress-text');
    if (text) text.textContent = `Preparing viewpoint 0 of ${total}...`;

    (document.getElementById('app') || document.body).appendChild(overlay);
    reportOverlay = overlay;
}

function updateReportModal(current: number, total: number, commentTitle: string) {
    const bar = document.getElementById('report-progress-bar');
    const text = document.getElementById('report-progress-text');
    const title = document.getElementById('report-progress-title');
    const pct = Math.round((current / total) * 100);

    if (bar) bar.style.width = `${pct}%`;
    if (text) text.textContent = `Capturing viewpoint ${current} of ${total}...`;
    if (title) title.textContent = commentTitle || '';
}

function hideReportModal() {
    if (reportOverlay) {
        reportOverlay.remove();
        reportOverlay = null;
    }
}

/**
 * Captures an offscreen high-res screenshot for each comment by moving the camera
 * to its saved viewpoint and rendering one frame.
 * Shows a frosted-glass modal with progress during the process.
 */
export async function captureAllCommentViewports(
    world: OBC.World,
    comments: Comment[],
    loadedModel?: THREE.Object3D | null
): Promise<Map<string, string>> {
    const screenshots = new Map<string, string>();
    const controls = world.camera?.controls as any;
    const renderer = (world as any).renderer?.three as THREE.WebGLRenderer | undefined;
    const scene = world.scene?.three;
    const camera = world.camera?.three;

    if (!controls?.setLookAt || !renderer || !scene || !camera) {
        return screenshots;
    }

    // Filter comments with valid saved camera data or 2D sheet context
    const capturable = comments.filter(c =>
        Boolean(parseSheetContext(c.markup_data)) || (
            c.cam_x !== undefined && c.cam_y !== undefined && c.cam_z !== undefined &&
            !(c.cam_x === 0 && c.cam_y === 0 && c.cam_z === 0 &&
              c.target_x === 0 && c.target_y === 0 && c.target_z === 0)
        )
    );

    if (capturable.length === 0) return screenshots;

    const wasInSheetsMode = document.body.classList.contains('is-sheets-mode');
    let openedSheetsForCapture = false;

    showReportModal(capturable.length);

    // Save current camera state to restore after all captures
    const origCam = camera.position.clone();
    const origTarget = controls.getTarget
        ? controls.getTarget(new THREE.Vector3())
        : new THREE.Vector3();

    // Export sized for A4 landscape print quality (~150 DPI)
    const rtWidth = 2480;   // A4 landscape width at 150 DPI
    const rtHeight = 1754;  // A4 landscape height at 150 DPI
    const obcRenderer = (world as any).renderer;

    for (let i = 0; i < capturable.length; i++) {
        const c = capturable[i];
        updateReportModal(i + 1, capturable.length, c.title);

        const sheetCtx = parseSheetContext(c.markup_data);
        if (sheetCtx) {
            try {
                openedSheetsForCapture = true;
                await new Promise<void>((resolve) => {
                    let settled = false;
                    const timer = setTimeout(() => {
                        if (!settled) { settled = true; resolve(); }
                    }, 3000);
                    eventBus.emit('NAVIGATE_TO_SHEET_MARKUP', {
                        sheetId: sheetCtx.sheetId,
                        viewBox: sheetCtx.viewBox,
                        onReady: () => {
                            if (!settled) {
                                settled = true;
                                clearTimeout(timer);
                                resolve();
                            }
                        }
                    });
                });
                await waitFrames(2);

                const offCanvas = document.createElement('canvas');
                offCanvas.width = rtWidth;
                offCanvas.height = rtHeight;
                const offCtx = offCanvas.getContext('2d')!;
                const bgColor = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#ffffff';
                offCtx.fillStyle = bgColor;
                offCtx.fillRect(0, 0, rtWidth, rtHeight);

                await captureSheetSvgToCanvas(offCtx, rtWidth, rtHeight);
                if (c.markup_data) {
                    MarkupCanvasManager.drawMarkupToContext(offCtx, c.markup_data, rtWidth, rtHeight);
                }
                screenshots.set(c.id, offCanvas.toDataURL('image/jpeg', 0.85));
            } catch (err) {
                console.warn('[CommentViewportCapture] Failed to capture 2D sheet for comment:', c.id, err);
            }
            continue;
        }

        // Move camera to the comment's saved viewpoint (instant, no animation)
        controls.setLookAt(
            c.cam_x, c.cam_y, c.cam_z,
            c.target_x, c.target_y, c.target_z,
            false // instant
        );

        // Wait for controls to settle and render with full on-screen lighting & postproduction
        await waitFrames(3);

        try {
            const threeScene = scene as THREE.Scene;
            if (typeof obcRenderer?.update === 'function') {
                obcRenderer.update();
            }

            // Render synchronously through postproduction composer (N8AO + tone mapping + sRGB)
            // or default framebuffer so output matches on-screen lighting identically.
            const composer = obcRenderer?.postproduction?.composer;
            if (obcRenderer?.postproduction?.enabled && composer && typeof composer.render === 'function') {
                composer.render();
            } else {
                renderer.setRenderTarget(null);
                renderer.render(threeScene, camera);
            }

            // Composite on-screen WebGL canvas onto white A4 offscreen canvas preserving aspect ratio
            const offCanvas = document.createElement('canvas');
            offCanvas.width = rtWidth;
            offCanvas.height = rtHeight;
            const offCtx = offCanvas.getContext('2d')!;
            const bgColor = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#ffffff';
            offCtx.fillStyle = bgColor;
            offCtx.fillRect(0, 0, rtWidth, rtHeight);

            const srcW = renderer.domElement.width || rtWidth;
            const srcH = renderer.domElement.height || rtHeight;
            const scale = Math.max(rtWidth / srcW, rtHeight / srcH);
            const drawW = srcW * scale;
            const drawH = srcH * scale;
            const drawX = (rtWidth - drawW) / 2;
            const drawY = (rtHeight - drawH) / 2;
            offCtx.drawImage(renderer.domElement, drawX, drawY, drawW, drawH);

            // Superimpose CSS2D Comment Pin (and other visible comment pins)
            if (c.x !== undefined && c.y !== undefined && c.z !== undefined) {
                const pinPos = new THREE.Vector3(c.x, c.y, c.z);
                if (loadedModel) {
                    pinPos.applyMatrix4(loadedModel.matrixWorld);
                }
                pinPos.project(camera);

                // Check if pin is in front of camera (NDC z between -1 and 1)
                if (pinPos.z >= -1 && pinPos.z <= 1) {
                    const screenX = drawX + (pinPos.x * 0.5 + 0.5) * drawW;
                    const screenY = drawY + (-pinPos.y * 0.5 + 0.5) * drawH;
                    const pinColor = getColorForUser(c.author_email) || '#18181b';

                    offCtx.save();
                    // 1. Pin outer glow / shadow
                    offCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
                    offCtx.shadowBlur = 18;
                    offCtx.shadowOffsetY = 6;

                    // 2. Pin center circle
                    const dotRadius = 18;
                    offCtx.beginPath();
                    offCtx.arc(screenX, screenY, dotRadius, 0, Math.PI * 2);
                    offCtx.fillStyle = pinColor;
                    offCtx.fill();

                    // Pin border
                    offCtx.lineWidth = 4;
                    offCtx.strokeStyle = '#ffffff';
                    offCtx.stroke();

                    // Inner dot
                    offCtx.beginPath();
                    offCtx.arc(screenX, screenY, 5, 0, Math.PI * 2);
                    offCtx.fillStyle = '#ffffff';
                    offCtx.fill();

                    // 3. Pin Label Badge (simulating .pin-label)
                    const labelText = c.title || 'Comment';
                    offCtx.font = '600 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
                    const textMetrics = offCtx.measureText(labelText);
                    const badgeWidth = textMetrics.width + 36;
                    const badgeHeight = 44;
                    const badgeX = screenX - badgeWidth / 2;
                    const badgeY = screenY + dotRadius + 14;

                    // Rounded rectangle for badge
                    const r = 10;
                    offCtx.fillStyle = 'rgba(15, 23, 42, 0.94)';
                    offCtx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
                    offCtx.lineWidth = 2;
                    offCtx.beginPath();
                    offCtx.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, r);
                    offCtx.fill();
                    offCtx.stroke();

                    // Badge text
                    offCtx.shadowBlur = 0;
                    offCtx.shadowOffsetY = 0;
                    offCtx.fillStyle = '#ffffff';
                    offCtx.textAlign = 'center';
                    offCtx.textBaseline = 'middle';
                    offCtx.fillText(labelText, screenX, badgeY + badgeHeight / 2);

                    offCtx.restore();
                }
            }

            // Superimpose visual markup directly onto the 3D screenshot
            if (c.markup_data) {
                MarkupCanvasManager.drawMarkupToContext(offCtx, c.markup_data, rtWidth, rtHeight);
            }

            const dataUrl = offCanvas.toDataURL('image/jpeg', 0.85);
            screenshots.set(c.id, dataUrl);
        } catch (err) {
            console.warn('[CommentViewportCapture] Failed to capture viewport for comment:', c.id, err);
        }
    }

    if (openedSheetsForCapture && !wasInSheetsMode) {
        eventBus.emit('CLOSE_RVT_SHEETS');
    }

    // Restore original camera position
    controls.setLookAt(
        origCam.x, origCam.y, origCam.z,
        origTarget.x, origTarget.y, origTarget.z,
        true // animate back smoothly
    );

    hideReportModal();
    return screenshots;
}
