export interface MarkupPoint {
    x: number;
    y: number;
    pressure?: number;
}

export interface MarkupStroke {
    points: MarkupPoint[];
    color: string;
    width: number;
}

export interface MarkupShape {
    type: 'arrow' | 'rect';
    startX: number;
    startY: number;
    endX: number;
    endY: number;
    color: string;
    width: number;
}

export interface MarkupText {
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
}

export interface SheetMarkupContext {
    sheetId: number;
    sheetNumber?: string;
    sheetName?: string;
    viewBox: { x: number; y: number; w: number; h: number };
}

export interface SerializedMarkup {
    strokes: MarkupStroke[];
    shapes?: MarkupShape[];
    texts: MarkupText[];
    viewportWidth?: number;
    viewportHeight?: number;
    sectionBox?: any;
    sheetContext?: SheetMarkupContext | null;
}

export interface MarkupSnapshot {
    strokes: MarkupStroke[];
    shapes: MarkupShape[];
    texts: MarkupText[];
}

export interface MarkupSafeRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Renders the 9:16 mobile safe zone overlay, CAD brackets, and status pill badge.
 */
export function renderSafeZoneOverlay(
    ctx: CanvasRenderingContext2D,
    rect: MarkupSafeRegion,
    baseW: number,
    baseH: number
): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, baseW, rect.y);
    ctx.fillRect(0, rect.y + rect.height, baseW, baseH - (rect.y + rect.height));
    ctx.fillRect(0, rect.y, rect.x, rect.height);
    ctx.fillRect(rect.x + rect.width, rect.y, baseW - (rect.x + rect.width), rect.height);

    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.setLineDash([]);

    const bracketLen = Math.min(28, rect.width * 0.1);
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'miter';

    // Top-Left
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + bracketLen);
    ctx.lineTo(rect.x, rect.y);
    ctx.lineTo(rect.x + bracketLen, rect.y);
    ctx.stroke();

    // Top-Right
    ctx.beginPath();
    ctx.moveTo(rect.x + rect.width - bracketLen, rect.y);
    ctx.lineTo(rect.x + rect.width, rect.y);
    ctx.lineTo(rect.x + rect.width, rect.y + bracketLen);
    ctx.stroke();

    // Bottom-Left
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + rect.height - bracketLen);
    ctx.lineTo(rect.x, rect.y + rect.height);
    ctx.lineTo(rect.x + bracketLen, rect.y + rect.height);
    ctx.stroke();

    // Bottom-Right
    ctx.beginPath();
    ctx.moveTo(rect.x + rect.width - bracketLen, rect.y + rect.height);
    ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
    ctx.lineTo(rect.x + rect.width, rect.y + rect.height - bracketLen);
    ctx.stroke();

    const badgeText = 'Mobile Safe Region (9:16)';
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const textMetrics = ctx.measureText(badgeText);
    const badgeW = textMetrics.width + 18;
    const badgeH = 22;
    const badgeX = rect.x + (rect.width - badgeW) / 2;
    const badgeY = rect.y - 28 > 4 ? rect.y - 28 : rect.y + 8;

    ctx.fillStyle = 'rgba(24, 24, 27, 0.92)';
    ctx.beginPath();
    if (typeof (ctx as any).roundRect === 'function') {
        (ctx as any).roundRect(badgeX, badgeY, badgeW, badgeH, 11);
    } else {
        ctx.rect(badgeX, badgeY, badgeW, badgeH);
    }
    ctx.fill();

    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#f4f4f5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2);

    ctx.restore();
}

/**
 * Draws a geometric shape (rectangle or directional arrow) on the 2D canvas.
 */
export function renderShape(ctx: CanvasRenderingContext2D, shape: MarkupShape): void {
    ctx.save();
    ctx.strokeStyle = shape.color;
    ctx.lineWidth = shape.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (shape.type === 'rect') {
        const minX = Math.min(shape.startX, shape.endX);
        const minY = Math.min(shape.startY, shape.endY);
        const w = Math.abs(shape.endX - shape.startX);
        const h = Math.abs(shape.endY - shape.startY);
        ctx.beginPath();
        ctx.strokeRect(minX, minY, w, h);
    } else if (shape.type === 'arrow') {
        const headlen = Math.max(12, shape.width * 3.5);
        const angle = Math.atan2(shape.endY - shape.startY, shape.endX - shape.startX);
        ctx.beginPath();
        ctx.moveTo(shape.startX, shape.startY);
        ctx.lineTo(shape.endX, shape.endY);
        ctx.stroke();

        ctx.fillStyle = shape.color;
        ctx.beginPath();
        ctx.moveTo(shape.endX, shape.endY);
        ctx.lineTo(shape.endX - headlen * Math.cos(angle - Math.PI / 6), shape.endY - headlen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(shape.endX - headlen * Math.cos(angle + Math.PI / 6), shape.endY - headlen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

/**
 * Draws a pen stroke with pressure-sensitive interpolation.
 */
export function renderStroke(ctx: CanvasRenderingContext2D, stroke: MarkupStroke): void {
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (stroke.points.length === 1) {
        const p = stroke.points[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.5, stroke.width / 2), 0, Math.PI * 2);
        ctx.fill();
        return;
    }

    if (stroke.points.length === 2) {
        ctx.lineWidth = stroke.width;
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        ctx.lineTo(stroke.points[1].x, stroke.points[1].y);
        ctx.stroke();
        return;
    }

    for (let i = 1; i < stroke.points.length - 1; i++) {
        const p0 = stroke.points[i - 1];
        const p1 = stroke.points[i];
        const p2 = stroke.points[i + 1];
        const pressure = p1.pressure !== undefined ? p1.pressure : 0.5;
        ctx.lineWidth = p1.pressure !== undefined ? Math.max(1.2, stroke.width * pressure * 2.0) : stroke.width;
        const mid1X = (p0.x + p1.x) / 2;
        const mid1Y = (p0.y + p1.y) / 2;
        const mid2X = (p1.x + p2.x) / 2;
        const mid2Y = (p1.y + p2.y) / 2;
        ctx.beginPath();
        ctx.moveTo(mid1X, mid1Y);
        ctx.quadraticCurveTo(p1.x, p1.y, mid2X, mid2Y);
        ctx.stroke();
    }
}

/**
 * Draws text annotations on the canvas.
 */
export function renderText(ctx: CanvasRenderingContext2D, item: MarkupText): void {
    ctx.save();
    ctx.font = `600 ${item.fontSize}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
    ctx.fillStyle = item.color;
    ctx.fillText(item.text, item.x, item.y);
    ctx.restore();
}

/**
 * Renders strokes, shapes, and text annotations using flat export styling
 * (shared by drawMarkupToContext and generateThumbnail).
 */
export function renderMarkupElements(
    ctx: CanvasRenderingContext2D,
    strokes: MarkupStroke[],
    shapes: MarkupShape[],
    texts: MarkupText[]
): void {
    strokes.forEach(stroke => {
        if (stroke.points.length < 2) return;
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = Math.max(2, stroke.width);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
        ctx.stroke();
    });

    shapes.forEach(shape => {
        ctx.strokeStyle = shape.color;
        ctx.lineWidth = Math.max(2, shape.width);
        if (shape.type === 'rect') {
            ctx.strokeRect(
                Math.min(shape.startX, shape.endX),
                Math.min(shape.startY, shape.endY),
                Math.abs(shape.endX - shape.startX),
                Math.abs(shape.endY - shape.startY)
            );
        } else if (shape.type === 'arrow') {
            const headlen = Math.max(10, shape.width * 3);
            const angle = Math.atan2(shape.endY - shape.startY, shape.endX - shape.startX);
            ctx.beginPath();
            ctx.moveTo(shape.startX, shape.startY);
            ctx.lineTo(shape.endX, shape.endY);
            ctx.stroke();
            ctx.fillStyle = shape.color;
            ctx.beginPath();
            ctx.moveTo(shape.endX, shape.endY);
            ctx.lineTo(shape.endX - headlen * Math.cos(angle - Math.PI / 6), shape.endY - headlen * Math.sin(angle - Math.PI / 6));
            ctx.lineTo(shape.endX - headlen * Math.cos(angle + Math.PI / 6), shape.endY - headlen * Math.sin(angle + Math.PI / 6));
            ctx.closePath();
            ctx.fill();
        }
    });

    texts.forEach(item => {
        ctx.save();
        ctx.font = `600 ${item.fontSize}px sans-serif`;
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, item.x, item.y);
        ctx.restore();
    });
}
