import topHeaderHtml from './top-header.html?raw';
import leftSidebarHtml from './left-sidebar.html?raw';
import bottomToolbarHtml from './bottom-toolbar.html?raw';
import changelogModalHtml from './modals/changelog-modal.html?raw';
import legalModalHtml from './modals/legal-modal.html?raw';
import shortcutsModalHtml from './modals/shortcuts-modal.html?raw';
import pluginsModalHtml from './modals/plugins-modal.html?raw';
import bugReportModalHtml from '../bug-report/bug-report-modal.html?raw';
import bugReportPromptHtml from '../bug-report/bug-report-prompt.html?raw';
import loadingOverlayHtml from './overlays/loading-overlay.html?raw';
import operationLoadingHtml from './overlays/operation-loading-overlay.html?raw';
import exportProgressPillHtml from './overlays/export-progress-pill.html?raw';
import './overlays/export-progress-pill.css';
import { PwaManager } from '../../core/PwaManager';

/**
 * Ensures the main project loading overlay element is mounted in the DOM.
 */
export function mountLoadingOverlay(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('loading-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'loading-overlay';
    overlay.className = 'hidden';
    overlay.innerHTML = loadingOverlayHtml;

    const video = overlay.querySelector('video') as HTMLVideoElement | null;
    if (video) {
        video.defaultMuted = true;
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute('muted', '');
        video.setAttribute('playsinline', '');

        const resumeIfVisible = () => {
            if (!overlay.classList.contains('hidden') && (video.paused || video.ended)) {
                if (video.ended) video.currentTime = 0;
                Promise.resolve(video.play?.()).catch(() => {});
            }
        };
        video.addEventListener('loadeddata', resumeIfVisible);
        video.addEventListener('canplay', resumeIfVisible);
        video.addEventListener('ended', resumeIfVisible);
    }

    parent.appendChild(overlay);
}

/**
 * Ensures the compact 3D operation loading modal is mounted in the DOM.
 */
export function mountOperationLoadingOverlay(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('operation-loading-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'operation-loading-overlay';
    overlay.className = 'overlay operation-loading-overlay hidden';
    overlay.innerHTML = operationLoadingHtml;

    parent.appendChild(overlay);
}

/**
 * Ensures the non-blocking export progress pill element is mounted in the DOM.
 */
export function mountExportProgressPill(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('export-progress-pill')) return;

    const temp = document.createElement('div');
    temp.innerHTML = exportProgressPillHtml;
    if (temp.firstElementChild) {
        parent.appendChild(temp.firstElementChild);
    }
}

/**
 * Ensures all primary viewer UI layout components and modal dialogs are mounted in the DOM.
 */
export function mountViewerUI(parent: HTMLElement = document.getElementById('app') || document.body): void {
    mountExportProgressPill(parent);
    if (!document.querySelector('.top-header')) {
        const header = document.createElement('header');
        header.className = 'top-header';
        header.innerHTML = topHeaderHtml;
        parent.appendChild(header);
        PwaManager.bindInstallButton(header.querySelector<HTMLElement>('#btn-install-app'));
    }

    if (!document.querySelector('.left-sidebar-stack')) {
        const leftSidebar = document.createElement('div');
        leftSidebar.className = 'left-sidebar-stack';
        leftSidebar.innerHTML = leftSidebarHtml;
        parent.appendChild(leftSidebar);
    }

    if (!document.getElementById('toolbar')) {
        const toolbar = document.createElement('div');
        toolbar.id = 'toolbar';
        toolbar.className = 'bottom-toolbar';
        toolbar.innerHTML = bottomToolbarHtml;
        parent.appendChild(toolbar);
    }

    if (!document.getElementById('modal-changelog')) {
        const changelogWrap = document.createElement('div');
        changelogWrap.innerHTML = changelogModalHtml;
        if (changelogWrap.firstElementChild) {
            parent.appendChild(changelogWrap.firstElementChild);
        }
    }

    if (!document.getElementById('modal-legal')) {
        const legalWrap = document.createElement('div');
        legalWrap.innerHTML = legalModalHtml;
        if (legalWrap.firstElementChild) {
            parent.appendChild(legalWrap.firstElementChild);
        }
    }

    if (!document.getElementById('modal-shortcuts')) {
        const shortcutsWrap = document.createElement('div');
        shortcutsWrap.innerHTML = shortcutsModalHtml;
        if (shortcutsWrap.firstElementChild) {
            parent.appendChild(shortcutsWrap.firstElementChild);
        }
    }

    if (!document.getElementById('modal-plugins')) {
        const pluginsWrap = document.createElement('div');
        pluginsWrap.innerHTML = pluginsModalHtml;
        if (pluginsWrap.firstElementChild) {
            parent.appendChild(pluginsWrap.firstElementChild);
        }
    }

    if (!document.getElementById('modal-bug-report')) {
        const bugReportWrap = document.createElement('div');
        bugReportWrap.innerHTML = bugReportModalHtml;
        if (bugReportWrap.firstElementChild) {
            parent.appendChild(bugReportWrap.firstElementChild);
        }
    }

    if (!document.getElementById('bug-report-prompt')) {
        const bugReportPromptWrap = document.createElement('div');
        bugReportPromptWrap.innerHTML = bugReportPromptHtml;
        if (bugReportPromptWrap.firstElementChild) {
            parent.appendChild(bugReportPromptWrap.firstElementChild);
        }
    }
}
