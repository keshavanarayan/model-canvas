import * as pdfjsLib from 'pdfjs-dist';
import templateHtml from './pdf-page-selector-modal.html?raw';
import './pdf-page-selector-modal.css';
import { bindModalBackdrop } from '../../shared/DOMUtils';

export interface PdfPageSelectorOptions {
    fileName: string;
    buffer: ArrayBuffer;
    pageCount: number;
}

let isMounted = false;

function ensureMounted(): void {
    if (isMounted || document.getElementById('modal-pdf-page-selector-overlay')) {
        isMounted = true;
        return;
    }
    const host = document.getElementById('modal-container') || document.body;
    const div = document.createElement('div');
    div.innerHTML = templateHtml;
    if (div.firstElementChild) {
        host.appendChild(div.firstElementChild);
    }
    isMounted = true;
}

/**
 * Displays a modal with thumbnail previews for each page of a multi-page PDF
 * and returns the sorted list of 1-based page numbers selected by the user,
 * or null if the user cancelled.
 */
export function showPdfPageSelectorModal(options: PdfPageSelectorOptions): Promise<number[] | null> {
    return new Promise((resolve) => {
        ensureMounted();

        const overlay = document.getElementById('modal-pdf-page-selector-overlay')!;
        const subtitleEl = document.getElementById('pdf-selector-modal-subtitle')!;
        const gridEl = document.getElementById('pdf-selector-grid')!;
        const selectedCountEl = document.getElementById('pdf-selector-selected-count')!;
        const btnAll = document.getElementById('btn-pdf-select-all')!;
        const btnClear = document.getElementById('btn-pdf-select-clear')!;
        const rangeInput = document.getElementById('pdf-page-range-input') as HTMLInputElement;
        const btnApplyRange = document.getElementById('btn-pdf-apply-range')!;
        const btnLoadAll = document.getElementById('btn-pdf-selector-load-all') as HTMLButtonElement;
        const btnConfirm = document.getElementById('btn-pdf-selector-confirm') as HTMLButtonElement;
        const btnClose = document.getElementById('btn-close-pdf-selector')!;

        const { fileName, buffer, pageCount } = options;
        subtitleEl.textContent = `${fileName} • ${pageCount} pages`;

        const maxLoadAll = Math.min(pageCount, 10);
        btnLoadAll.textContent = pageCount > 10 ? `Load All (First 10)` : 'Load All';

        // Default selection: Page 1
        const selectedPages = new Set<number>([1]);
        let isClosed = false;
        let pdfDocRef: any = null;

        const updateSummaryAndButtons = () => {
            const count = selectedPages.size;
            selectedCountEl.textContent = String(count);
            btnConfirm.textContent = `Load Selected (${count})`;
            btnConfirm.disabled = count === 0;
        };

        const syncCards = () => {
            const cards = gridEl.querySelectorAll<HTMLElement>('.pdf-page-card');
            cards.forEach((card) => {
                const pageNum = Number(card.dataset.page);
                const isSelected = selectedPages.has(pageNum);
                card.classList.toggle('selected', isSelected);
                const chk = card.querySelector<HTMLInputElement>('.pdf-page-checkbox');
                if (chk) chk.checked = isSelected;
            });
            updateSummaryAndButtons();
        };

        // Build page cards
        gridEl.innerHTML = '';
        const canvasMap = new Map<number, { canvas: HTMLCanvasElement; placeholder: HTMLElement }>();

        for (let i = 1; i <= pageCount; i++) {
            const card = document.createElement('div');
            card.className = 'pdf-page-card';
            card.dataset.page = String(i);
            card.setAttribute('role', 'checkbox');
            card.setAttribute('aria-checked', selectedPages.has(i) ? 'true' : 'false');

            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'pdf-page-thumb-wrap';

            const placeholder = document.createElement('span');
            placeholder.className = 'pdf-page-thumb-placeholder';
            placeholder.textContent = `Rendering ${i}...`;

            const canvas = document.createElement('canvas');
            canvas.className = 'pdf-page-thumb-canvas';

            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.className = 'pdf-page-checkbox';
            chk.checked = selectedPages.has(i);
            chk.setAttribute('aria-label', `Select Page ${i}`);

            thumbWrap.appendChild(placeholder);
            thumbWrap.appendChild(canvas);
            thumbWrap.appendChild(chk);

            const label = document.createElement('div');
            label.className = 'pdf-page-label';
            label.textContent = `Page ${i}`;

            card.appendChild(thumbWrap);
            card.appendChild(label);
            gridEl.appendChild(card);

            canvasMap.set(i, { canvas, placeholder });

            const togglePage = () => {
                if (selectedPages.has(i)) {
                    selectedPages.delete(i);
                } else {
                    selectedPages.add(i);
                }
                card.setAttribute('aria-checked', selectedPages.has(i) ? 'true' : 'false');
                syncCards();
            };

            card.addEventListener('click', (e) => {
                if (e.target === chk) return;
                togglePage();
            });

            chk.addEventListener('change', () => {
                if (chk.checked) {
                    selectedPages.add(i);
                } else {
                    selectedPages.delete(i);
                }
                card.setAttribute('aria-checked', chk.checked ? 'true' : 'false');
                syncCards();
            });
        }

        rangeInput.value = '';
        syncCards();
        overlay.classList.remove('hidden');

        // Lazy render page thumbnails as cards become visible
        let observer: IntersectionObserver | null = null;
        const renderedPages = new Set<number>();
        const queuedPages = new Set<number>();
        const renderQueue: number[] = [];
        let isProcessingQueue = false;

        const processRenderQueue = async () => {
            if (isProcessingQueue || isClosed || !pdfDocRef) return;
            isProcessingQueue = true;
            try {
                while (renderQueue.length > 0 && !isClosed) {
                    const pageNum = renderQueue.shift()!;
                    if (renderedPages.has(pageNum)) continue;
                    const entry = canvasMap.get(pageNum);
                    if (!entry) continue;

                    const page = await pdfDocRef.getPage(pageNum);
                    const baseViewport = page.getViewport({ scale: 1 });
                    const targetWidth = 220;
                    const scale = targetWidth / Math.max(baseViewport.width, 1);
                    const viewport = page.getViewport({ scale });

                    const { canvas, placeholder } = entry;
                    canvas.width = Math.round(viewport.width);
                    canvas.height = Math.round(viewport.height);

                    const ctx = canvas.getContext('2d');
                    if (ctx) {
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                        await (page.render as any)({
                            canvasContext: ctx,
                            viewport,
                            canvas
                        }).promise;
                        placeholder.remove();
                    }
                    renderedPages.add(pageNum);
                }
            } catch (err) {
                console.warn('[PdfPageSelectorModal] Thumbnail rendering warning:', err);
            } finally {
                isProcessingQueue = false;
            }
        };

        const enqueuePageRender = (pageNum: number) => {
            if (renderedPages.has(pageNum) || queuedPages.has(pageNum)) return;
            queuedPages.add(pageNum);
            renderQueue.push(pageNum);
            processRenderQueue();
        };

        const initLazyThumbnails = async () => {
            try {
                const uint8Data = new Uint8Array(buffer.slice(0));
                const loadingTask = pdfjsLib.getDocument({
                    data: uint8Data,
                    useSystemFonts: true
                });
                pdfDocRef = await loadingTask.promise;
                if (isClosed) return;

                if (typeof IntersectionObserver !== 'undefined') {
                    observer = new IntersectionObserver(
                        (entries) => {
                            for (const entry of entries) {
                                if (entry.isIntersecting) {
                                    const pageNum = Number((entry.target as HTMLElement).dataset.page);
                                    if (pageNum >= 1 && pageNum <= pageCount) {
                                        enqueuePageRender(pageNum);
                                    }
                                    observer?.unobserve(entry.target);
                                }
                            }
                        },
                        { root: gridEl, rootMargin: '120px' }
                    );
                    gridEl.querySelectorAll<HTMLElement>('.pdf-page-card').forEach((card) => {
                        observer?.observe(card);
                    });
                } else {
                    for (let i = 1; i <= pageCount; i++) {
                        enqueuePageRender(i);
                    }
                }
            } catch (err) {
                console.warn('[PdfPageSelectorModal] PDF document open warning:', err);
            }
        };

        initLazyThumbnails();

        const parsePageRange = (raw: string): number[] => {
            const picked = new Set<number>();
            const parts = raw.split(',');
            for (const part of parts) {
                const trimmed = part.trim();
                if (!trimmed) continue;
                const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
                if (rangeMatch) {
                    const start = Math.max(1, Math.min(pageCount, Number(rangeMatch[1])));
                    const end = Math.max(1, Math.min(pageCount, Number(rangeMatch[2])));
                    const lo = Math.min(start, end);
                    const hi = Math.max(start, end);
                    for (let p = lo; p <= hi; p++) picked.add(p);
                } else if (/^\d+$/.test(trimmed)) {
                    const p = Number(trimmed);
                    if (p >= 1 && p <= pageCount) picked.add(p);
                }
            }
            return Array.from(picked).sort((a, b) => a - b);
        };

        const onApplyRange = () => {
            const parsed = parsePageRange(rangeInput.value);
            if (parsed.length === 0) return;
            selectedPages.clear();
            parsed.forEach((p) => selectedPages.add(p));
            syncCards();
        };

        const onRangeKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                onApplyRange();
            }
        };

        const cleanup = (result: number[] | null) => {
            if (isClosed) return;
            isClosed = true;
            overlay.classList.add('hidden');
            observer?.disconnect();
            window.removeEventListener('keydown', onKeyDown);
            unbindBackdrop();
            btnAll.removeEventListener('click', onSelectAll);
            btnClear.removeEventListener('click', onClear);
            btnApplyRange.removeEventListener('click', onApplyRange);
            rangeInput.removeEventListener('keydown', onRangeKeyDown);
            btnLoadAll.removeEventListener('click', onLoadAll);
            btnConfirm.removeEventListener('click', onConfirm);
            btnClose.removeEventListener('click', onCancel);
            if (pdfDocRef && typeof pdfDocRef.destroy === 'function') {
                pdfDocRef.destroy().catch(() => {});
            }
            resolve(result);
        };

        const onSelectAll = () => {
            for (let i = 1; i <= pageCount; i++) {
                selectedPages.add(i);
            }
            syncCards();
        };

        const onClear = () => {
            selectedPages.clear();
            syncCards();
        };

        const onLoadAll = () => {
            const pages = Array.from({ length: maxLoadAll }, (_, idx) => idx + 1);
            cleanup(pages);
        };

        const onConfirm = () => {
            if (selectedPages.size === 0) return;
            const sorted = Array.from(selectedPages).sort((a, b) => a - b);
            cleanup(sorted);
        };

        const onCancel = () => cleanup(null);

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onCancel();
            }
        };

        const unbindBackdrop = bindModalBackdrop(overlay, onCancel);
        window.addEventListener('keydown', onKeyDown);
        btnAll.addEventListener('click', onSelectAll);
        btnClear.addEventListener('click', onClear);
        btnApplyRange.addEventListener('click', onApplyRange);
        rangeInput.addEventListener('keydown', onRangeKeyDown);
        btnLoadAll.addEventListener('click', onLoadAll);
        btnConfirm.addEventListener('click', onConfirm);
        btnClose.addEventListener('click', onCancel);
    });
}
