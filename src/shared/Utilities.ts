/**
 * ── General Utilities & Data Helpers ─────────────────────────────────────────
 * String sanitization, extension checks, dates, and non-blocking iteration.
 * Re-exports NetworkUtils for complete cloud proxy and caching support.
 */

export * from './NetworkUtils';

/**
 * Escapes HTML characters to prevent XSS.
 */
export const escapeHTML = (str?: string | null): string => {
    if (!str) return '';
    return str.replace(/[&<>"']/g, (m) => {
        switch (m) {
            case '&': return '&amp;';
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '"': return '&quot;';
            case "'": return '&#039;';
            default: return m;
        }
    });
};

/**
 * Supported 3D model file extensions in Prevue.
 */
export const SUPPORTED_MODEL_EXTENSIONS = ['.3dm', '.skp', '.ifc', '.rvt', '.dxf', '.dwg', '.pdf', '.igz', '.ingetrazo', '.blend'] as const;

/**
 * Extracts the file extension from a path, filename, or URL.
 * Returns lowercase extension with leading dot (e.g. '.3dm') or null if not found.
 */
export function extractFileExtension(pathOrUrl: string): string | null {
    if (!pathOrUrl) return null;
    try {
        const clean = pathOrUrl.split('?')[0].split('#')[0].trim();
        let lastSegment = clean;
        if (clean.includes('://')) {
            const parsed = new URL(clean);
            const segments = parsed.pathname.split('/').filter(Boolean);
            lastSegment = segments[segments.length - 1] || '';
        } else {
            const segments = clean.split(/[/\\]/).filter(Boolean);
            lastSegment = segments[segments.length - 1] || '';
        }
        const lastDot = lastSegment.lastIndexOf('.');
        if (lastDot > 0 && lastDot < lastSegment.length - 1) {
            const extCandidate = lastSegment.slice(lastDot).toLowerCase();
            // A valid file extension is 1-16 alphanumeric chars and must contain at least one letter
            if (/^\.[a-z0-9]{1,16}$/i.test(extCandidate) && /[a-z]/i.test(extCandidate)) {
                return extCandidate;
            }
        }
    } catch {
        // Return null on parsing failure
    }
    return null;
}

/**
 * Checks if an extension is supported (.3dm, .skp, .ifc).
 */
export function isSupportedModelExtension(ext: string | null): boolean {
    if (!ext) return false;
    return (SUPPORTED_MODEL_EXTENSIONS as readonly string[]).includes(ext.toLowerCase());
}

/**
 * Validates whether a file name or URL has a supported 3D model extension.
 */
export function isSupportedModelFile(filenameOrUrl?: string | null): boolean {
    if (!filenameOrUrl) return false;
    const ext = extractFileExtension(filenameOrUrl);
    return isSupportedModelExtension(ext);
}

/**
 * Checks if a file name or URL explicitly contains an unsupported file extension.
 * Returns true if an extension exists and is NOT .3dm, .skp, or .ifc.
 */
export function isExplicitlyUnsupportedFile(filenameOrUrl?: string | null): boolean {
    if (!filenameOrUrl) return false;
    const ext = extractFileExtension(filenameOrUrl);
    if (!ext) return false;
    return !(SUPPORTED_MODEL_EXTENSIONS as readonly string[]).includes(ext.toLowerCase());
}

/**
 * Strips supported 3D model extensions (.3dm, .skp, .ifc) from a display name or title.
 */
export function stripModelExtension(name?: string | null): string {
    if (!name) return '';
    return name.replace(/\.(3dm|skp|ifc|rvt|dxf|dwg|pdf|igz|ingetrazo|blend)$/i, '').trim();
}

/**
 * Validates if a string is a valid UUID (v4).
 * Prevents Supabase query errors for local/external project IDs.
 */
export function isValidUuid(id?: string | null): boolean {
    if (!id) return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/**
 * Formats a date string, timestamp, or Date instance into a user-friendly localized date string.
 */
export function formatDate(
    dateInput?: string | number | Date | null,
    options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
    locale: string = 'en-US'
): string {
    if (!dateInput) return '';
    try {
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleDateString(locale, options);
    } catch {
        return '';
    }
}

/**
 * Derives a standardized human-readable 3D model format label ('Rhino 3DM', 'SketchUp', 'IFC', 'Revit', or '3D Model').
 */
export function getModelFormatLabel(filenameOrUrlOrFormat?: string | null): string {
    if (!filenameOrUrlOrFormat) return '3D Model';
    const clean = filenameOrUrlOrFormat.trim().toLowerCase();
    if (clean === 'rhino' || clean === '3dm' || clean.endsWith('.3dm') || clean.includes('.3dm')) return 'Rhino 3DM';
    if (clean === 'skp' || clean === 'sketchup' || clean.endsWith('.skp') || clean.includes('.skp')) return 'SketchUp';
    if (clean === 'ifc' || clean.endsWith('.ifc') || clean.includes('.ifc')) return 'IFC';
    if (clean.includes('rvt') || clean.includes('revit')) return 'Revit';
    if (clean === 'dxf' || clean.endsWith('.dxf') || clean.includes('.dxf')) return 'DXF';
    if (clean === 'dwg' || clean.endsWith('.dwg') || clean.includes('.dwg')) return 'DWG';
    if (clean === 'pdf' || clean.endsWith('.pdf') || clean.includes('.pdf')) return 'PDF Drawing';
    if (clean === 'igz' || clean.endsWith('.igz') || clean === 'ingetrazo' || clean.includes('ingetrazo')) return 'IngeTrazo';
    if (clean === 'blend' || clean.endsWith('.blend') || clean.includes('.blend') || clean === 'blender') return 'Blender';
    return '3D Model';
}

/**
 * Processes an array in non-blocking time slices using requestIdleCallback or setTimeout fallback.
 * Prevents UI main-thread jank when iterating over large mesh collections.
 */
export function processArrayInChunks<T>(
    items: T[],
    processItem: (item: T, index: number) => void,
    maxSliceTimeMs: number = 8,
    onComplete?: () => void
): void {
    if (!items || items.length === 0) {
        onComplete?.();
        return;
    }

    let index = 0;
    const processChunk = () => {
        const start = performance.now();
        while (index < items.length && performance.now() - start < maxSliceTimeMs) {
            processItem(items[index], index);
            index++;
        }

        if (index < items.length) {
            scheduleNext();
        } else {
            onComplete?.();
        }
    };

    const scheduleNext = () => {
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            (window as any).requestIdleCallback(processChunk, { timeout: 2000 });
        } else {
            setTimeout(processChunk, 16);
        }
    };

    scheduleNext();
}

/**
 * Checks whether a project ID represents a local or temporary in-memory project.
 */
export function isLocalProjectId(id?: string | null): boolean {
    return !id || id.startsWith('local-') || id.startsWith('link-local-');
}

/**
 * Checks whether a project ID represents a saved cloud project in Supabase.
 */
export function isCloudProjectId(id?: string | null): id is string {
    return Boolean(id && !id.startsWith('local-') && !id.startsWith('link-local-'));
}

/**
 * Formats a byte count into a readable string (e.g. '1.5 MB', '420.0 KB', '120 B').
 */
export function formatFileSize(bytes: number, decimals: number = 1): string {
    if (!bytes || bytes <= 0 || isNaN(bytes)) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(decimals)} KB`;
    const mb = kb / 1024;
    return `${mb.toFixed(decimals)} MB`;
}

import { isDisposableDomain } from './EmailValidator';

/**
 * Validates whether an email address uses a temporary or disposable domain.
 * Delegates to centralized EmailValidator.
 */
export function isDisposableEmail(email: string): boolean {
    if (!email || !email.includes('@')) return false;
    const parts = email.trim().toLowerCase().split('@');
    if (parts.length !== 2) return false;
    return isDisposableDomain(parts[1]);
}

/**
 * Detects the 3D model format key ('3dm', 'skp', 'ifc') from a filename or URL.
 * Returns null if the format cannot be determined.
 */
export function detectModelFormat(filenameOrUrl?: string | null): '3dm' | 'skp' | 'ifc' | 'rvt' | 'dwg' | 'dxf' | 'pdf' | 'igz' | 'blend' | null {
    if (!filenameOrUrl) return null;
    const ext = extractFileExtension(filenameOrUrl);
    if (!ext) return null;
    const lower = ext.toLowerCase();
    if (lower === '.3dm') return '3dm';
    if (lower === '.skp') return 'skp';
    if (lower === '.ifc') return 'ifc';
    if (lower === '.rvt') return 'rvt';
    if (lower === '.dwg') return 'dwg';
    if (lower === '.dxf') return 'dxf';
    if (lower === '.pdf') return 'pdf';
    if (lower === '.igz' || lower === '.ingetrazo') return 'igz';
    if (lower === '.blend') return 'blend';
    return null;
}

/**
 * Detects whether the current environment is a development or preview deployment.
 * Returns true for localhost and dev subdomains.
 */
export function isDevEnvironment(): boolean {
    if (typeof window === 'undefined') return false;
    const host = window.location.hostname.toLowerCase();
    return (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.includes('dev') ||
        Boolean((import.meta as any).env?.DEV)
    );
}

export { validateEmail, type EmailValidationResult } from './EmailValidator';

