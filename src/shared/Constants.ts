/**
 * ── Application Constants ──────────────────────────────────────
 * Central source for all runtime magic numbers and brand values.
 * Import from here instead of hardcoding values in feature modules.
 */

// Re-export the THREE.js brand colour (already defined in materials.ts)
export { PREVUE_HIGHLIGHT_COLOR } from './Materials';

// 3D Scene Colours
export const MEASUREMENT_LINE_COLOR = 0xee4444;
export const CLASH_MARKER_COLOR = 0xff0044;
export const IFC_FALLBACK_COLOR = 0xd4d4d8;
export const SCENE_BG_WHITE = 0xffffff;
export const SCENE_BG_LIGHT = 0xfcfcfc;
export const VIEWCUBE_EDGE_COLOR = 0x44403c;
export const CLIPPING_LINE_COLOR = 0x000000;
export const CLIPPING_HATCH_COLOR = 0x111113;

// Animation Durations (ms) — mirrors CSS --trans-* tokens
export const TRANS_FAST = 150;
export const TRANS_NORMAL = 200;
export const TRANS_SMOOTH = 300;

// Mesh Performance Thresholds (shared by AssetManager + ViewModeManager)
export const HEAVY_MESH_FACE_THRESHOLD = 10000;   // Faces above which a mesh is hidden during orbit
export const MICRO_MESH_PRUNE_RATIO = 0.0005;    // Below this fraction (0.05%) of model diagonal → permanently removed
export const MICRO_MESH_CULL_RATIO = 0.01;    // Below this (but above prune) → hidden during orbit, restored after
