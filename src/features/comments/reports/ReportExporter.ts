import type { Comment } from '../../../shared/Types';
import { MarkupCanvasManager } from '../MarkupCanvasManager';
import { formatDate, escapeHTML } from '../../../shared/Utilities';
import { showToast } from '../../../shared/DOMUtils';
import reportTemplateHtml from './report-template.html?raw';
import reportTemplateCss from './report-template.css?raw';
import reportIssuePageHtml from './report-issue-page.html?raw';

export {
    escapeXml,
    ensureGuid,
    generateBcfVersionXml,
    generateMarkupBcfXml,
    computeCameraVectors,
    generateViewpointBcfvXml,
    dataUrlToUint8Array,
    generateBcfZip,
    exportIssuesToBcf
} from './BcfExporter';

/**
 * Exports project issues / comments to a formatted A4 PDF via the browser print dialog.
 * Each issue gets its own A4 page. Header follows the Prevue / Scalr design: dark rounded
 * brand badge with logo, name, and tagline printed on every page via @page + running headers.
 */
export function exportIssuesToPdf(
    projectName: string,
    comments: Comment[],
    viewportScreenshots?: Map<string, string>
) {
    const dateStr = formatDate(new Date(), {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });

    const total = comments.length;
    const resolved = comments.filter((c) => Boolean(c.is_completed)).length;
    const open = total - resolved;

    // ── Prevue inline SVG logo (exact favicon origami mark, inlined for popup/print) ──
    const prevueSvgLogo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="32" height="32">
  <defs>
    <linearGradient id="prevue-left-facet" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#181c22" />
      <stop offset="100%" stop-color="#495565" />
    </linearGradient>
    <linearGradient id="prevue-mid-facet" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#556272" />
      <stop offset="100%" stop-color="#1f242c" />
    </linearGradient>
    <linearGradient id="prevue-right-curve" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#94a3b8" />
      <stop offset="50%" stop-color="#546274" />
      <stop offset="100%" stop-color="#171c22" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#ffffff"/>
  <polygon points="50,434 50,306 190,142 190,270" fill="url(#prevue-left-facet)" />
  <polygon points="196,142 300,222 300,350 196,270" fill="url(#prevue-mid-facet)" />
  <path d="M300,46 L438,150 L438,276 C438,364 366,434 300,350 Z" fill="url(#prevue-right-curve)" />
</svg>`;

    // ── Summary table rows ──
    let rowsHtml = '';
    comments.forEach((c, idx) => {
        const isResolved = Boolean(c.is_completed);
        const statusHtml = isResolved
            ? '<span class="badge badge-resolved">Resolved</span>'
            : '<span class="badge badge-open">Open</span>';
        const coords = c.x !== undefined ? `${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}` : 'N/A';
        const author = escapeHTML(c.author_name || 'Anonymous');
        const created = escapeHTML(formatDate(c.created_at) || 'N/A');

        rowsHtml += `
            <tr>
                <td>${idx + 1}</td>
                <td>${statusHtml}</td>
                <td class="fw-medium">${escapeHTML(c.title || 'Untitled Issue')}</td>
                <td>${author}</td>
                <td>${created}</td>
                <td class="mono">${coords}</td>
            </tr>`;
    });

    // ── Detailed per-issue pages — each in its own A4 ──
    let detailedHtml = '';
    comments.forEach((c, idx) => {
        const isResolved = Boolean(c.is_completed);
        const statusHtml = isResolved
            ? '<span class="badge badge-resolved">Resolved</span>'
            : '<span class="badge badge-open">Open</span>';
        const coords = c.x !== undefined
            ? `X: ${c.x.toFixed(3)}  Y: ${c.y.toFixed(3)}  Z: ${c.z.toFixed(3)}`
            : 'N/A';
        const camCoords = c.cam_x !== undefined
            ? `Cam: [${c.cam_x.toFixed(2)}, ${c.cam_y.toFixed(2)}, ${c.cam_z.toFixed(2)}]`
            : '';
        const author = escapeHTML(c.author_name || 'Anonymous');
        const authorEmail = c.author_email ? ` (${escapeHTML(c.author_email)})` : '';
        const created = c.created_at ? escapeHTML(new Date(c.created_at).toLocaleString()) : 'N/A';
        const assignee = c.assignee_email ? escapeHTML(c.assignee_email) : 'Unassigned';

        // Viewport screenshot — prefer pre-captured map, then fall back to in-memory snapshot
        const snapshotSrc = viewportScreenshots?.get(c.id) || c.viewport_snapshot;
        const snapshotHtml = snapshotSrc
            ? `<div class="issue-snapshot-wrap">
                <img src="${snapshotSrc}" alt="3D Viewpoint" class="issue-snapshot" />
                <div class="issue-snapshot-fade"></div>
               </div>`
            : '';

        // Markup annotation thumbnail: only show separate thumbnail if viewport screenshot is not available
        let markupHtml = '';
        if (c.markup_data && !snapshotSrc) {
            const thumbUrl = MarkupCanvasManager.generateThumbnail(c.markup_data, 700, 280);
            if (thumbUrl) {
                markupHtml = `
                    <div class="markup-section">
                        <div class="section-label">
                            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M12 19l7-7 3 3-7 7-3-3z"></path>
                                <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path>
                                <circle cx="11" cy="11" r="2"></circle>
                            </svg>
                            Visual Markup Annotation
                            ${camCoords ? `<span class="cam-label">${camCoords}</span>` : ''}
                        </div>
                        <img src="${thumbUrl}" alt="Markup Drawing" class="markup-thumb" />
                    </div>`;
            }
        }

        const pageClass = idx === 0 ? 'first-issue' : '';
        detailedHtml += reportIssuePageHtml
            .replace(/{{PAGE_CLASS}}/g, pageClass)
            .replace(/{{PROJECT_NAME}}/g, escapeHTML(projectName || '3D Model'))
            .replace(/{{DATE}}/g, dateStr)
            .replace(/{{PREVUE_LOGO}}/g, prevueSvgLogo)
            .replace(/{{SNAPSHOT}}/g, snapshotHtml)
            .replace(/{{INDEX}}/g, String(idx + 1))
            .replace(/{{TITLE}}/g, escapeHTML(c.title || 'Untitled Issue'))
            .replace(/{{AUTHOR}}/g, author)
            .replace(/{{AUTHOR_EMAIL}}/g, authorEmail)
            .replace(/{{CREATED}}/g, created)
            .replace(/{{ASSIGNEE}}/g, assignee)
            .replace(/{{STATUS}}/g, statusHtml)
            .replace(/{{COORDS}}/g, coords)
            .replace(/{{DESCRIPTION}}/g, c.description ? `<div class="issue-desc">${escapeHTML(c.description)}</div>` : '')
            .replace(/{{MARKUP}}/g, markupHtml)
            .replace(/{{TOTAL}}/g, String(total));
    });

    // ── Full HTML document ──
    const docHtml = reportTemplateHtml
        .replace(/{{TITLE}}/g, `${projectName || 'Project'} — Issues Report`)
        .replace(/\/\*\s*STYLES_PLACEHOLDER\s*\*\/|{{STYLES}}/g, reportTemplateCss)
        .replace(/{{PROJECT_NAME}}/g, projectName || 'Project')
        .replace(/{{DATE}}/g, dateStr)
        .replace(/{{PREVUE_LOGO}}/g, prevueSvgLogo)
        .replace(/{{TOTAL}}/g, String(total))
        .replace(/{{OPEN}}/g, String(open))
        .replace(/{{RESOLVED}}/g, String(resolved))
        .replace(/{{SUMMARY_ROWS}}/g, rowsHtml)
        .replace(/{{DETAILED_PAGES}}/g, detailedHtml);

    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
        // Fallback when popup is blocked (e.g. async MCP trigger): print via isolated hidden iframe.
        const iframe = document.createElement('iframe');
        iframe.className = 'prevue-print-iframe';
        iframe.setAttribute('aria-hidden', 'true');
        document.body.appendChild(iframe);

        let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
        let printTimer: ReturnType<typeof setTimeout> | null = null;
        let printed = false;

        const cleanup = () => {
            if (cleanupTimer) {
                clearTimeout(cleanupTimer);
                cleanupTimer = null;
            }
            if (printTimer) {
                clearTimeout(printTimer);
                printTimer = null;
            }
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        };

        const doc = iframe.contentDocument || iframe.contentWindow?.document;
        if (!doc || !iframe.contentWindow) {
            cleanup();
            showToast('Could not initialize PDF print frame.', 'error');
            return;
        }

        doc.open();
        doc.write(docHtml);
        doc.close();

        const triggerPrint = () => {
            if (printed) return;
            printed = true;
            if (printTimer) {
                clearTimeout(printTimer);
                printTimer = null;
            }
            try {
                iframe.contentWindow?.focus();
                iframe.contentWindow?.print();
            } catch (err) {
                console.warn('[ReportExporter] Iframe print failed:', err);
                showToast('Please allow popups to export the PDF report.', 'error');
            }
        };

        iframe.contentWindow.addEventListener('afterprint', cleanup, { once: true });
        cleanupTimer = setTimeout(cleanup, 60_000);

        const imgs = Array.from(doc.querySelectorAll('img'));
        const pendingImgs = imgs.filter((img) => !img.complete);
        if (pendingImgs.length === 0) {
            printTimer = setTimeout(triggerPrint, 50);
        } else {
            let remaining = pendingImgs.length;
            const onImgSettled = () => {
                remaining--;
                if (remaining <= 0) triggerPrint();
            };
            pendingImgs.forEach((img) => {
                img.addEventListener('load', onImgSettled, { once: true });
                img.addEventListener('error', onImgSettled, { once: true });
            });
            printTimer = setTimeout(triggerPrint, 3000);
        }
        return;
    }

    printWindow.document.open();
    printWindow.document.write(docHtml);
    printWindow.document.close();

    // Attach direct listeners from opener window to guarantee functionality across all browser security models
    const attachPrintHandlers = () => {
        try {
            const printDoc = printWindow.document;
            if (!printDoc) return;

            const printBtn = printDoc.getElementById('btn-report-print');
            if (printBtn) {
                printBtn.onclick = (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    printWindow.focus();
                    printWindow.print();
                };
            }

            const closeBtn = printDoc.getElementById('btn-report-close');
            if (closeBtn) {
                closeBtn.onclick = (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    printWindow.close();
                };
            }
        } catch (err) {
            console.warn('[ReportExporter] Could not attach direct handlers:', err);
        }
    };

    attachPrintHandlers();
    printWindow.addEventListener('load', attachPrintHandlers);
    setTimeout(attachPrintHandlers, 150);
    setTimeout(attachPrintHandlers, 500);
}

/**
 * Exports project issues / comments as a Markdown report document.
 */
export function exportReviewReport(projectName: string, comments: Comment[]): void {
    const dateStr = formatDate(new Date(), {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });

    let content = `# Design Review Report: ${projectName}\n`;
    content += `**Date**: ${dateStr}\n`;
    content += `**Total Issues**: ${comments.length}\n\n`;
    content += `---\n\n`;

    comments.forEach((c, idx) => {
        const status = c.is_completed ? 'RESOLVED' : 'OPEN';
        const coords = c.x !== undefined ? `(${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)})` : 'N/A';
        content += `### ${idx + 1}. [${status}] ${c.title || 'Untitled Issue'}\n`;
        content += `- **Author**: ${c.author_name || 'Anonymous'}\n`;
        content += `- **Coordinates**: ${coords}\n`;
        if (c.description) {
            content += `- **Description**: ${c.description}\n`;
        }
        if (c.markup_data) {
            content += `- **Markup**: Free-form annotations attached\n`;
        }
        content += `\n`;
    });

    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${projectName.replace(/\s+/g, '_')}_Review_Report.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/**
 * Escapes a cell string value to follow RFC 4180 CSV standard.
 */
export function escapeCsvField(val: any): string {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * Formats review comments as an RFC 4180 compliant CSV string.
 */
export function generateIssuesCsvContent(comments: Comment[]): string {
    const headers = [
        'Index',
        'Status',
        'Priority',
        'Title',
        'Description',
        'Author',
        'Author Email',
        'Assignee',
        'Created At',
        'Target X',
        'Target Y',
        'Target Z',
        'Camera X',
        'Camera Y',
        'Camera Z',
        'Has 3D Markup'
    ];

    const rows = comments.map((c, idx) => {
        const isResolved = Boolean(c.is_completed);
        const status = isResolved ? 'Resolved' : 'Open';
        const priority = (c.priority || 'medium').toUpperCase();
        const created = c.created_at ? new Date(c.created_at).toISOString() : '';

        return [
            idx + 1,
            status,
            priority,
            c.title || 'Untitled Issue',
            c.description || '',
            c.author_name || 'Anonymous',
            c.author_email || '',
            c.assignee_email || 'Unassigned',
            created,
            c.x ?? '',
            c.y ?? '',
            c.z ?? '',
            c.cam_x ?? '',
            c.cam_y ?? '',
            c.cam_z ?? '',
            Boolean(c.markup_data) ? 'Yes' : 'No'
        ].map(escapeCsvField).join(',');
    });

    return [headers.join(','), ...rows].join('\r\n');
}

/**
 * Exports project issues / comments as a CSV spreadsheet with UTF-8 BOM.
 */
export function exportIssuesToCsv(projectName: string, comments: Comment[]): void {
    const csvContent = generateIssuesCsvContent(comments);
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${projectName.replace(/\s+/g, '_')}_Review_Issues.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/**
 * Exports project issues / comments to an Excel (.xlsx) spreadsheet with styled headers.
 */
export async function exportIssuesToXlsx(projectName: string, comments: Comment[]): Promise<void> {
    const { default: writeXlsxFile } = await import('write-excel-file/browser');

    const headerRow: any[] = [
        { value: '#', fontWeight: 'bold' },
        { value: 'Status', fontWeight: 'bold' },
        { value: 'Priority', fontWeight: 'bold' },
        { value: 'Title', fontWeight: 'bold' },
        { value: 'Description', fontWeight: 'bold' },
        { value: 'Author', fontWeight: 'bold' },
        { value: 'Author Email', fontWeight: 'bold' },
        { value: 'Assignee', fontWeight: 'bold' },
        { value: 'Created Date', fontWeight: 'bold' },
        { value: 'Target Coordinates (X, Y, Z)', fontWeight: 'bold' },
        { value: 'Camera Position', fontWeight: 'bold' },
        { value: 'Has 3D Markup', fontWeight: 'bold' }
    ];

    const dataRows = comments.map((c, idx) => {
        const status = c.is_completed ? 'Resolved' : 'Open';
        const priority = (c.priority || 'medium').toUpperCase();
        const coords = c.x !== undefined ? `${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}` : 'N/A';
        const cam = c.cam_x !== undefined ? `${c.cam_x.toFixed(2)}, ${c.cam_y.toFixed(2)}, ${c.cam_z.toFixed(2)}` : 'N/A';
        const createdDate = c.created_at ? new Date(c.created_at) : null;
        const validDate = createdDate && !isNaN(createdDate.getTime());

        return [
            { type: Number, value: idx + 1 },
            { type: String, value: status },
            { type: String, value: priority },
            { type: String, value: c.title || 'Untitled Issue' },
            { type: String, value: c.description || '' },
            { type: String, value: c.author_name || 'Anonymous' },
            { type: String, value: c.author_email || '' },
            { type: String, value: c.assignee_email || 'Unassigned' },
            validDate
                ? { type: Date, value: createdDate, format: 'yyyy-mm-dd hh:mm' }
                : { type: String, value: 'N/A' },
            { type: String, value: coords },
            { type: String, value: cam },
            { type: String, value: c.markup_data ? 'Yes' : 'No' }
        ];
    });

    const columns = [
        { width: 6 },
        { width: 14 },
        { width: 14 },
        { width: 30 },
        { width: 45 },
        { width: 20 },
        { width: 25 },
        { width: 25 },
        { width: 22 },
        { width: 26 },
        { width: 26 },
        { width: 15 }
    ];

    const cleanName = projectName.replace(/\s+/g, '_');
    const xlsx = writeXlsxFile([headerRow, ...dataRows], { columns });
    await xlsx.toFile(`${cleanName}_Review_Issues.xlsx`);
}


