import { formatFileSize } from './Utilities';
import { mountLoadingOverlay, mountOperationLoadingOverlay } from '../features/viewer-ui/ViewerUIMount';

let _parseTimer: ReturnType<typeof setTimeout> | null = null;

function applySubtext(subtextEl: HTMLElement | null, text: string | null | undefined, isWarning: boolean = false): void {
    if (!subtextEl) return;
    if (text) {
        subtextEl.textContent = text;
        subtextEl.classList.remove('hidden');
        subtextEl.classList.toggle('is-warning', isWarning);
    } else {
        subtextEl.textContent = '';
        subtextEl.classList.add('hidden');
        subtextEl.classList.remove('is-warning');
    }
}

export const setLoadingStage = (stage: 'download' | 'parse' | 'render') => {
    const stageDownload = document.getElementById('stage-download');
    const stageParse = document.getElementById('stage-parse');
    const stageRender = document.getElementById('stage-render');

    if (stage === 'download') {
        stageDownload?.classList.add('active');
        stageDownload?.classList.remove('completed');
        stageParse?.classList.remove('active', 'completed');
        stageRender?.classList.remove('active', 'completed');
    } else if (stage === 'parse') {
        stageDownload?.classList.remove('active');
        stageDownload?.classList.add('completed');
        stageParse?.classList.add('active');
        stageParse?.classList.remove('completed');
        stageRender?.classList.remove('active', 'completed');
    } else if (stage === 'render') {
        stageDownload?.classList.remove('active');
        stageDownload?.classList.add('completed');
        stageParse?.classList.remove('active');
        stageParse?.classList.add('completed');
        stageRender?.classList.add('active');
    }
};

export const setLoadingSubtext = (text: string | null, isWarning: boolean = false) => {
    mountLoadingOverlay();
    applySubtext(document.getElementById('loading-subtext'), text, isWarning);
};

const ensureLoadingVideoPlaying = (overlay: HTMLElement | null) => {
    if (!overlay || overlay.classList.contains('hidden')) return;
    const video = overlay.querySelector('video') as HTMLVideoElement | null;
    if (!video) return;
    video.defaultMuted = true;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    if (video.paused || video.ended) {
        if (video.ended) {
            video.currentTime = 0;
        }
        Promise.resolve(video.play?.()).catch(() => {});
    }
};

export const showLoading = (message: string = 'Connecting…', subtext?: string | null) => {
    mountLoadingOverlay();
    const overlay = document.getElementById('loading-overlay');
    const fill = document.getElementById('loading-progress') as HTMLElement | null;
    const text = document.getElementById('loading-text');
    overlay?.classList.remove('hidden');
    ensureLoadingVideoPlaying(overlay);
    setLoadingStage('download');
    if (fill) { fill.classList.remove('indeterminate'); fill.style.width = '0%'; }
    if (text) text.textContent = message;
    if (subtext !== undefined) {
        setLoadingSubtext(subtext);
    }
};

export const updateLoadingManual = (message: string, pct: number, subtext?: string | null) => {
    mountLoadingOverlay();
    ensureLoadingVideoPlaying(document.getElementById('loading-overlay'));
    const isIndeterminate = pct < 0;
    const clamped = Math.min(100, Math.max(0, pct));
    if (isIndeterminate) {
        setLoadingStage('parse');
    } else if (clamped >= 85) {
        setLoadingStage('render');
    } else if (clamped >= 35) {
        setLoadingStage('parse');
    } else {
        setLoadingStage('download');
    }

    const fill = document.getElementById('loading-progress') as HTMLElement | null;
    const text = document.getElementById('loading-text');
    if (fill) {
        if (isIndeterminate) {
            fill.classList.add('indeterminate');
            fill.style.width = '';
        } else {
            fill.classList.remove('indeterminate');
            fill.style.width = `${clamped}%`;
        }
    }
    if (text) text.textContent = message;
    if (subtext !== undefined) {
        setLoadingSubtext(subtext);
    }
};

export const hideLoading = () => {
    if (_parseTimer) { clearTimeout(_parseTimer); _parseTimer = null; }
    const overlay = document.getElementById('loading-overlay');
    overlay?.classList.add('hidden');
    const video = overlay?.querySelector('video') as HTMLVideoElement | null;
    if (video) {
        video.pause();
        video.currentTime = 0;
    }
    setLoadingSubtext(null);
    hideOperationLoading();
};

export const showOperationLoading = (message: string = 'Processing operation…', subtext?: string | null, isWarning: boolean = false) => {
    mountOperationLoadingOverlay();
    const overlay = document.getElementById('operation-loading-overlay');
    const text = document.getElementById('operation-loading-text');
    const subtextEl = document.getElementById('operation-loading-subtext');
    const fill = document.getElementById('operation-loading-progress-fill');

    if (text) text.textContent = message;
    applySubtext(subtextEl, subtext, isWarning);
    if (fill) {
        fill.classList.add('indeterminate');
        fill.style.width = '100%';
    }
    overlay?.classList.remove('hidden');
};

export const updateOperationLoading = (message: string, subtext?: string | null, isWarning: boolean = false) => {
    const text = document.getElementById('operation-loading-text');
    const subtextEl = document.getElementById('operation-loading-subtext');
    if (text) text.textContent = message;
    applySubtext(subtextEl, subtext, isWarning);
};

export const hideOperationLoading = () => {
    const overlay = document.getElementById('operation-loading-overlay');
    overlay?.classList.add('hidden');
};

export const showSectionLoading = (message: string = 'Preparing section cut…', subtext?: string | null) => {
    showOperationLoading(message, subtext);
};

export const hideSectionLoading = () => {
    hideOperationLoading();
};

export const showParsingState = () => {
    const fill = document.getElementById('loading-progress') as HTMLElement | null;
    const text = document.getElementById('loading-text');
    setLoadingStage('parse');
    if (fill) { fill.classList.remove('indeterminate'); fill.style.width = '100%'; }
    if (text) text.textContent = 'Preparing model…';
};

export const updateLoadingProgress = (xhr: ProgressEvent) => {
    ensureLoadingVideoPlaying(document.getElementById('loading-overlay'));
    const text = document.getElementById('loading-text');
    const fill = document.getElementById('loading-progress') as HTMLElement | null;

    // Reset the debounce timer — after 700ms with no events we assume download is done
    if (_parseTimer) clearTimeout(_parseTimer);
    _parseTimer = setTimeout(showParsingState, 700);

    if (xhr.lengthComputable && xhr.total > 0) {
        const pct = Math.round((xhr.loaded / xhr.total) * 100);
        if (fill) { fill.classList.remove('indeterminate'); fill.style.width = `${pct}%`; }
        if (text) text.textContent = `${pct}% (${formatFileSize(xhr.loaded)} / ${formatFileSize(xhr.total)})`;
    } else {
        // Unknown size — show animated scan bar + running byte count
        if (fill) fill.classList.add('indeterminate');
        if (text) text.textContent = formatFileSize(xhr.loaded);
    }
};
