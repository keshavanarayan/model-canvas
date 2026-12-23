/**
 * Reusable SVG Path constants and helpers for Prevue UI.
 * Prevents redundant SVG string templates across feature modules.
 */
export const ICONS = {
    CLOSE_PATH: 'M18 6L6 18M6 6l12 12',
    TRASH_PATH: 'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2',
    CHEVRON_DOWN_POINTS: '6 9 12 15 18 9',
    CHEVRON_UP_POINTS: '18 15 12 9 6 15',
    CHECK_PATH: 'M20 6L9 17l-5-5',
    SEARCH_PATH: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
    EYE_PATH: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z',
    EYE_OFF_PATH: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24',
    MESSAGE_SQUARE_PATH: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
    LINK_PATH: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'
} as const;

export const createCloseSvg = (size: number = 14): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS.CLOSE_PATH}"></path></svg>`;

export const createTrashSvg = (size: number = 14): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>`;

export const createEyeSvg = (size?: number): string => {
    const dims = size ? ` width="${size}" height="${size}"` : '';
    return `<svg viewBox="0 0 24 24"${dims} fill="none" stroke="currentColor" stroke-width="2"><path d="${ICONS.EYE_PATH}"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
};

export const createEyeOffSvg = (size?: number): string => {
    const dims = size ? ` width="${size}" height="${size}"` : '';
    return `<svg viewBox="0 0 24 24"${dims} fill="none" stroke="currentColor" stroke-width="2"><path d="${ICONS.EYE_OFF_PATH}"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
};

export const createMessageSquareSvg = (size: number = 13): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2"><path d="${ICONS.MESSAGE_SQUARE_PATH}"></path></svg>`;

export const createSearchSvg = (size: number = 12): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;

export const createChevronDownSvg = (size: number = 16): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2"><polyline points="${ICONS.CHEVRON_DOWN_POINTS}"></polyline></svg>`;

export const createExpandFullscreenSvg = (size: number = 15): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>`;

export const createCollapseFullscreenSvg = (size: number = 15): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" /></svg>`;

export const createLinkSvg = (size: number = 14): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75"><path d="${ICONS.LINK_PATH}"></path></svg>`;

export const createSliceSvg = (size: number = 12): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18"></path><polyline points="8 8 3 12 8 16"></polyline><polyline points="16 8 21 12 16 16"></polyline></svg>`;

export const createFlipSvg = (size: number = 11): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16V4m0 0L3 8m4-4l4 4m6 4v12m0 0l4-4m-4 4l-4-4"></path></svg>`;

export const createPlanSvg = (size: number = 12): string =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 21V9"></path></svg>`;

export const getEyeInnerHtml = (): string =>
    `<path d="${ICONS.EYE_PATH}"></path><circle cx="12" cy="12" r="3"></circle>`;

export const getEyeOffInnerHtml = (): string =>
    `<path d="${ICONS.EYE_OFF_PATH}"></path><line x1="1" y1="1" x2="23" y2="23"></line>`;

