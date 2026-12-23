/**
 * ── Shared Domain Types ───────────────────────────────────────────────────
 * Central location for all domain-specific interfaces to improve 
 * modularity and prevent circular dependencies.
 */

export interface DocUserText {
    key: string;
    value: string;
}

export type UnitMode = 'auto' | 'mm' | 'm' | 'ft-in';

export interface GeolocationMetadata {
    lon: number;
    lat: number;
    alt: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    rotX: number;
    rotY: number;
    rotZ: number;
}

export interface LinkedModelReference {
    id: string;
    name: string;
    url: string;
    format?: '3dm' | 'skp' | 'ifc' | string;
    position?: { x: number; y: number; z: number };
    rotationZ?: number;
    rotation?: { x: number; y: number; z: number };
    scale?: { x: number; y: number; z: number };
    created_at?: string;
}

export interface CustomLevelMetadata {
    id: string;
    name: string;
    elevation: number;
    created_at?: string;
}

export interface RoomTagMetadata {
    id: string;
    name: string;
    number?: string;
    area?: string;
    volume?: string;
    perimeter?: string;
    height?: string;
    level?: string;
    department?: string;
    occupancy?: string;
    color: string;
    visible?: boolean;
    x: number;
    y: number;
    z: number;
    cam_x?: number;
    cam_y?: number;
    cam_z?: number;
    target_x?: number;
    target_y?: number;
    target_z?: number;
    data?: Record<string, string | number>;
    spatialKind?: 'Room' | 'Space' | 'Area' | string;
    phase?: string;
    created_at?: string;
}

export interface Project {
    id: string;
    name: string;
    file_url: string;
    format?: '3dm' | 'skp' | 'ifc' | string;
    user_id?: string;
    created_at: string;
    is_shared?: boolean;
    is_public?: boolean;
    public_token?: string | null;
    is_read_only?: boolean;
    share_count?: number;
    file_modified_at?: string;
    geolocation?: GeolocationMetadata;
    linked_models?: LinkedModelReference[];
    custom_levels?: CustomLevelMetadata[];
    room_tags?: RoomTagMetadata[];
}

export interface Comment {
    id: string;
    project_id: string;
    user_id: string;
    author_name: string;
    author_email: string;
    title: string;
    description: string;
    x: number;
    y: number;
    z: number;
    cam_x: number;
    cam_y: number;
    cam_z: number;
    target_x: number;
    target_y: number;
    target_z: number;
    created_at: string;
    assignee_email?: string;
    is_completed?: boolean;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    markup_data?: string; // Serialized SVG / JSON vector strokes or data URL for free-form markups
    viewport_snapshot?: string; // CLIENT-SIDE ONLY: JPEG screenshot held in memory; never stored in Supabase
    clash_data?: {
        clashIndex?: number;
        sourceLayer?: string;
        targetLayer?: string;
        elementA?: { nativeId?: string | number; uuid?: string; name?: string };
        elementB?: { nativeId?: string | number; uuid?: string; name?: string };
    };
    reply_count?: number;
}

export interface CommentReply {
    id: string;
    comment_id: string;
    user_id: string;
    author_name: string;
    author_email: string;
    role?: 'owner' | 'partner' | 'reviewer' | string;
    message: string;
    attachment_url?: string;
    created_at: string;
}

export interface RhinoTextDot {
    id?: string;
    text: string;
    point: [number, number, number];
    layerIndex?: number;
    layerName?: string;
    fontFace?: string;
    fontHeight?: number;
}

export interface RhinoLayer {
    id: string;
    index: number;
    name: string;
    color: { r: number; g: number; b: number; a?: number };
    visible: boolean;
    parentLayerId?: string;
    originalIndex?: number;
}

export interface RvtSheetTitleBlockImage {
    center: [number, number];
    size: [number, number];
    angle: number;
    data_url: string;
}

export interface RvtSheetTitleBlock {
    id?: number;
    symbol?: number | null;
    origin: [number, number];
    size?: [number, number] | null;
    images?: RvtSheetTitleBlockImage[];
}

export interface RvtSheetViewport {
    id: number;
    view: number;
    view_name: string;
    view_kind: string;
    position: [number, number];
    scale: number;
    rect?: [[number, number], [number, number]] | null;
    detail_number?: string | null;
    label_origin?: [number, number] | null;
    model_min_ft?: [number, number, number];
    model_max_ft?: [number, number, number];
    level_name?: string;
    level_elevation_m?: number;
}

export interface RvtSheet {
    id: number;
    number: string;
    name: string;
    title_block?: RvtSheetTitleBlock | null;
    viewports: RvtSheetViewport[];
}

export interface RvtSheetViewportLayer {
    kind: 'cut' | 'proj';
    category: string;
    color?: [number, number, number];
    segments_mm: number[];
}

export interface RvtSheetViewportLinework {
    viewport_id: number;
    view_id: number;
    bounds_mm?: [number, number, number, number] | null;
    layers: RvtSheetViewportLayer[];
}

export interface RvtSheetTextItem {
    x_mm: number;
    y_mm: number;
    height_mm: number;
    angle_rad: number;
    h_align: 'start' | 'middle' | 'end' | string;
    v_align?: 'top' | 'middle' | 'bottom' | string;
    text: string;
    category: string;
}

export interface RvtSheetSchedule {
    id: number;
    schedule_id: number;
    title: string;
    origin_mm: [number, number];
    headers: string[];
    rows: string[][];
}

export interface RvtSheetLinework {
    sheet_id: number;
    viewports: RvtSheetViewportLinework[];
    texts?: RvtSheetTextItem[];
    schedules?: RvtSheetSchedule[];
}

export interface RvtPhase {
    id: number;
    name: string;
    sequence: number;
}

export interface RvtViewCropBox {
    min: [number, number, number];
    max: [number, number, number];
    origin: [number, number, number];
    basis: [[number, number, number], [number, number, number], [number, number, number]];
    active: boolean;
}

export interface RvtViewRange {
    top?: number;
    cut?: number;
    bottom?: number;
    depth?: number;
}

export interface RvtViewCamera {
    eye: [number, number, number];
    forward: [number, number, number];
    up: [number, number, number];
    perspective?: boolean;
    fov?: [number, number] | number;
}

export interface RvtView {
    id: number;
    name: string;
    kind: string | { Other: string };
    class?: string;
    camera?: RvtViewCamera;
    section_box?: RvtViewCropBox;
    crop_box?: RvtViewCropBox;
    level?: [number, number];
    level_name?: string;
    cut_offset?: number;
    view_range?: RvtViewRange;
    scale: number;
    is_template: boolean;
    owned?: boolean;
}

export interface RvtSpatialElement {
    id: number;
    kind: 'Room' | 'Space' | 'Area' | string;
    category: string;
    category_id?: number;
    ifc_type?: string;
    number?: string;
    name: string;
    level_id?: number;
    level_name?: string;
    upper_level_id?: number;
    lower_offset_ft?: number;
    upper_offset_ft?: number;
    height_ft?: number;
    base_elevation_ft?: number;
    area_sqft?: number;
    area_sqm?: number;
    volume_cuft?: number;
    volume_cum?: number;
    perimeter_ft?: number;
    phase_id?: number;
    design_option_id?: number;
    circuit_id?: number;
    point_ft?: [number, number] | [number, number, number];
    bbox_ft?: [number, number, number, number, number, number];
    loops_ft?: Array<Array<[number, number]>>;
    is_placed?: boolean;
}

export interface RvtAnnotation {
    id: number;
    kind: string;
    class?: string;
    category: string;
    category_id?: number;
    owner_view_id?: number;
    symbol_id?: number;
    tagged_element_id?: number;
    text?: string;
    position_ft?: [number, number, number];
    bbox_ft?: [number, number, number, number, number, number];
    polylines_ft?: Array<Array<[number, number, number]>>;
    loops_ft?: Array<Array<[number, number, number]>>;
    curve_kind?: string;
    fill_pattern?: string;
    color_rgb?: [number, number, number];
}

export interface RvtSymbol {
    id: number;
    kind: string;
    class?: string;
    name: string;
    family_id?: number;
    family_name?: string;
    category: string;
    category_id?: number;
    is_annotation?: boolean;
}

export type RvtMetadataSection =
    | 'phases'
    | 'demolishedIds'
    | 'designOptions'
    | 'views'
    | 'symbols'
    | 'rooms'
    | 'areas'
    | 'spaces'
    | 'annotations'
    | 'schedules'
    | 'levels'
    | 'categories'
    | 'sheets';

export interface RvtCachedMetadata {
    phases?: RvtPhase[];
    views?: RvtView[];
    rooms?: RvtSpatialElement[];
    spaces?: RvtSpatialElement[];
    areas?: RvtSpatialElement[];
    annotations?: RvtAnnotation[];
    symbols?: RvtSymbol[];
}
