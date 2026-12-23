import * as THREE from 'three';
import DxfParser from 'dxf-parser';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DocUserText } from '../../shared/Types';

/**
 * Standard AutoCAD Color Index (ACI 1–255) to 24-bit RGB hex values.
 * Colors 1 to 9 are standard primary CAD colors.
 */
const ACI_COLORS: number[] = [
    0x000000, // 0 (ByBlock / undefined)
    0xff0000, // 1 Red
    0xffff00, // 2 Yellow
    0x00ff00, // 3 Green
    0x00ffff, // 4 Cyan
    0x0000ff, // 5 Blue
    0xff00ff, // 6 Magenta
    0xffffff, // 7 White / Black
    0x808080, // 8 Dark Gray
    0xc0c0c0, // 9 Light Gray
    // Standard ACI hues (10–249 sampled at base luminance)
    0xff0000, 0xff5454, 0xbd0000, 0xbd3e3e, 0x810000, 0x812b2b, 0x510000, 0x511b1b, 0x330000, 0x331111,
    0xff3f00, 0xff7f54, 0xbd2e00, 0xbd5e3e, 0x812000, 0x81402b, 0x511400, 0x51281b, 0x330d00, 0x331a11,
    0xff7f00, 0xffaa54, 0xbd5e00, 0xbd7e3e, 0x814000, 0x81562b, 0x512800, 0x51371b, 0x331a00, 0x332311,
    0xffbf00, 0xffd454, 0xbd8e00, 0xbd9e3e, 0x816100, 0x816c2b, 0x513d00, 0x51441b, 0x332600, 0x332b11,
    0xffff00, 0xffff54, 0xbdbd00, 0xbdbd3e, 0x818100, 0x81812b, 0x515100, 0x51511b, 0x333300, 0x333311,
    0xbfff00, 0xd4ff54, 0x8ebd00, 0x9ebd3e, 0x618100, 0x6c812b, 0x3d5100, 0x44511b, 0x263300, 0x2b3311,
    0x7fff00, 0xaaff54, 0x5ebd00, 0x7ebd3e, 0x408100, 0x56812b, 0x285100, 0x37511b, 0x1a3300, 0x233311,
    0x3fff00, 0x7fff54, 0x2ebd00, 0x5ebd3e, 0x208100, 0x40812b, 0x145100, 0x28511b, 0x0d3300, 0x1a3311,
    0x00ff00, 0x54ff54, 0x00bd00, 0x3ebd3e, 0x008100, 0x2b812b, 0x005100, 0x1b511b, 0x003300, 0x113311,
    0x00ff3f, 0x54ff7f, 0x00bd2e, 0x3ebd5e, 0x008120, 0x2b8140, 0x005114, 0x1b5128, 0x00330d, 0x11331a,
    0x00ff7f, 0x54ffaa, 0x00bd5e, 0x3ebd7e, 0x008140, 0x2b8156, 0x005128, 0x1b5137, 0x00331a, 0x113323,
    0x00ffbf, 0x54ffd4, 0x00bd8e, 0x3ebd9e, 0x008161, 0x2b816c, 0x00513d, 0x1b5144, 0x003326, 0x11332b,
    0x00ffff, 0x54ffff, 0x00bdbd, 0x3ebdbd, 0x008181, 0x2b8181, 0x005151, 0x1b5151, 0x003333, 0x113333,
    0x00bfff, 0x54d4ff, 0x008ebd, 0x3e9ebd, 0x006181, 0x2b6c81, 0x003d51, 0x1b4451, 0x002633, 0x112b33,
    0x007fff, 0x54aaff, 0x005ebd, 0x3e7ebd, 0x004081, 0x2b5681, 0x002851, 0x1b3751, 0x001a33, 0x112333,
    0x003fff, 0x547fff, 0x002ebd, 0x3e5ebd, 0x002081, 0x2b4081, 0x001451, 0x1b2851, 0x000d33, 0x111a33,
    0x0000ff, 0x5454ff, 0x0000bd, 0x3e3ebd, 0x000081, 0x2b2b81, 0x000051, 0x1b1b51, 0x000033, 0x111133,
    0x3f00ff, 0x7f54ff, 0x2e00bd, 0x5e3ebd, 0x200081, 0x402b81, 0x140051, 0x281b51, 0x0d0033, 0x1a1133,
    0x7f00ff, 0xaa54ff, 0x5e00bd, 0x7e3ebd, 0x400081, 0x562b81, 0x280051, 0x371b51, 0x1a0033, 0x231133,
    0xbf00ff, 0xd454ff, 0x8e00bd, 0x9e3ebd, 0x610081, 0x6c2b81, 0x3d0051, 0x441b51, 0x260033, 0x2b1133,
    0xff00ff, 0xff54ff, 0xbd00bd, 0xbd3ebd, 0x810081, 0x812b81, 0x510051, 0x511b51, 0x330033, 0x331133,
    0xff00bf, 0xff54d4, 0xbd008e, 0xbd3e9e, 0x810061, 0x812b6c, 0x51003d, 0x511b44, 0x330026, 0x33112b,
    0xff007f, 0xff54aa, 0xbd005e, 0xbd3e7e, 0x810040, 0x812b56, 0x510028, 0x511b37, 0x33001a, 0x331123,
    0xff003f, 0xff547f, 0xbd002e, 0xbd3e5e, 0x810020, 0x812b40, 0x510014, 0x511b28, 0x33000d, 0x33111a,
    // 250–255 Gray scales
    0x333333, 0x505050, 0x6f6f6f, 0x919191, 0xb6b6b6, 0xffffff
];

interface LayerGeometryBucket {
    name: string;
    index: number;
    color: number;
    isAdaptive: boolean;
    aciColor: number;
    visible: boolean;
    linePositions: number[];
    facePositions: number[];
    textPlanes: THREE.Mesh[];
}

/**
 * Loads and renders AutoCAD DXF (2D & 3D) drawings in Prevue.
 * Converts DXF lines, arcs, circles, polylines, 3D faces, and blocks
 * into high-performance batched Three.js geometry following Z-Up AEC conventions.
 */
export class DxfModelLoader {
    private gltfExporter = new GLTFExporter();
    private gltfLoader = new GLTFLoader();

    /**
     * Pre-warms loader components.
     */
    public prewarm(): void {
        // Main thread components are ready immediately
    }

    /**
     * Checks if a given file name, URL, or buffer matches the DXF CAD format.
     */
    public isDxfFile(fileIdentifier: string, buffer?: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.dxf') || clean.includes('.dxf')) return true;

        if (buffer && buffer.byteLength >= 16) {
            const sampleLen = Math.min(buffer.byteLength, 512);
            const bytes = new Uint8Array(buffer, 0, sampleLen);
            let asciiStr = '';
            for (let i = 0; i < sampleLen; i++) {
                const b = bytes[i];
                if (b >= 32 && b <= 126) asciiStr += String.fromCharCode(b);
            }
            if (asciiStr.includes('SECTION') || asciiStr.includes('HEADER') || asciiStr.includes('ENTITIES')) {
                return true;
            }
        }
        return false;
    }

    /**
     * Resolves an ACI color index or true color integer to 24-bit RGB.
     */
    public static resolveColor(colorIndex?: number, trueColor?: number): { colorHex: number; isAdaptive: boolean; aci: number } {
        const isDark = typeof document !== 'undefined'
            ? document.body.classList.contains('is-dark-mode') ||
              document.documentElement.getAttribute('data-theme') === 'dark' ||
              localStorage.getItem('prevue_theme') === 'dark'
            : false;
        const defaultCadColor = isDark ? 0xe4e4e7 : 0x18181b;

        if (typeof trueColor === 'number' && trueColor > 0) {
            const hex = trueColor & 0xffffff;
            return { colorHex: hex, isAdaptive: hex === 0x000000 || hex === 0xffffff, aci: -1 };
        }
        if (typeof colorIndex === 'number' && colorIndex >= 0 && colorIndex < ACI_COLORS.length) {
            const c = ACI_COLORS[colorIndex];
            if (c === 0x000000 || colorIndex === 7 || colorIndex === 0) {
                return { colorHex: defaultCadColor, isAdaptive: true, aci: colorIndex };
            }
            if (colorIndex === 2) {
                return { colorHex: isDark ? 0xffff00 : 0xd97706, isAdaptive: false, aci: 2 };
            }
            if (colorIndex === 4) {
                return { colorHex: isDark ? 0x00ffff : 0x0284c7, isAdaptive: false, aci: 4 };
            }
            return { colorHex: c, isAdaptive: false, aci: colorIndex };
        }
        return { colorHex: defaultCadColor, isAdaptive: true, aci: 7 };
    }

    /**
     * Cleans AutoCAD MTEXT formatting tags, stacking fractions, and special symbols.
     */
    public static cleanCadText(raw: string): string {
        if (!raw) return '';
        let text = raw;
        // 1. Resolve stacking fractions (\S1#16; -> 1/16, \S1/2; -> 1/2, \S1^2; -> 1 2)
        text = text.replace(/\\S([^;/#^]+)[/#]([^;]+);/gi, '$1/$2');
        text = text.replace(/\\S([^;^]+)\^([^;]*);/gi, '$1 $2');
        text = text.replace(/\\S([^;]+);/gi, '$1');
        // 2. Remove all backslash formatting tags (\fCentury Gothic|...;, \H0.7x;, \C1;, \p...;)
        text = text.replace(/\\[A-Za-z][^;]*;/g, '');
        // 3. Remove paragraph tab and indent codes (i12.80249;, i37.20872;, t100;)
        text = text.replace(/(?:^|\s)[iIlLrRaAbBpt]\d+(?:\.\d+)?;(?:\s*)/g, ' ');
        // 4. Replace paragraph breaks and whitespace
        text = text.replace(/\\[PNpn]/g, ' ');
        text = text.replace(/[\r\n\t]+/g, ' ');
        // 5. Resolve AutoCAD special characters (%%c -> Ø, %%d -> °, %%p -> ±, %%%% -> %)
        text = text.replace(/%%c/gi, 'Ø');
        text = text.replace(/%%d/gi, '°');
        text = text.replace(/%%p/gi, '±');
        text = text.replace(/%%%%/g, '%');
        // 6. Remove non-breaking spaces and formatting braces
        text = text.replace(/\\~/g, ' ');
        text = text.replace(/\\([\\{}])/g, '$1');
        text = text.replace(/[{}]/g, '');
        // 7. Resolve Unicode escapes (\U+XXXX)
        text = text.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => {
            try {
                return String.fromCharCode(parseInt(hex, 16));
            } catch {
                return '';
            }
        });
        return text.replace(/\s{2,}/g, ' ').trim();
    }

    /**
     * Generates a flat 2D canvas text plane on the XY plane for CAD text labels.
     */
    public static createCADTextPlane(text: string, heightMeters: number, colorHex: number): THREE.Mesh | null {
        const cleanText = DxfModelLoader.cleanCadText(text);
        if (!cleanText) return null;
        try {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;

            const fontSize = 48;
            ctx.font = `600 ${fontSize}px sans-serif`;
            const textMetrics = ctx.measureText(cleanText);
            const textWidthPx = Math.ceil(textMetrics.width) + 16;
            const textHeightPx = fontSize + 16;

            canvas.width = textWidthPx;
            canvas.height = textHeightPx;

            ctx.font = `600 ${fontSize}px sans-serif`;
            ctx.textBaseline = 'middle';
            // Draw pure white text onto transparent canvas so material.color tints it dynamically across themes
            ctx.fillStyle = '#ffffff';
            ctx.fillText(cleanText, 8, textHeightPx / 2);

            const texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.minFilter = THREE.LinearFilter;

            const aspect = textWidthPx / textHeightPx;
            const planeHeight = heightMeters;
            const planeWidth = planeHeight * aspect;

            const geom = new THREE.PlaneGeometry(planeWidth, planeHeight);
            geom.translate(planeWidth / 2, planeHeight / 2, 0);

            const mat = new THREE.MeshBasicMaterial({
                map: texture,
                color: new THREE.Color(colorHex),
                transparent: true,
                alphaTest: 0.5,
                side: THREE.DoubleSide,
                depthWrite: false,
                toneMapped: false
            });
            mat.userData = { isCadText: true };

            const mesh = new THREE.Mesh(geom, mat);
            mesh.userData = { isCadText: true };
            return mesh;
        } catch {
            return null;
        }
    }

    /**
     * Parses an ArrayBuffer of a DXF file or cached GLB buffer and creates a Three.js scene.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        // Check if buffer is already a converted GLB cache (magic 'glTF' = 0x46546C67)
        if (buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546c67) {
            return this.loadCachedGlb(buffer, onProgress);
        }

        if (onProgress) onProgress('Reading DXF CAD entities...', 30);

        // Decode text from buffer
        const decoder = new TextDecoder('utf-8');
        let dxfText = decoder.decode(buffer);
        // Fallback to windows-1252 if UTF-8 produces replacement markers on older drawings
        if (dxfText.includes('\uFFFD') && dxfText.indexOf('\uFFFD') < 500) {
            try {
                dxfText = new TextDecoder('windows-1252').decode(buffer);
            } catch { }
        }

        if (onProgress) onProgress('Parsing CAD tables & blocks...', 50);
        const parser = new DxfParser();
        let dxfData: any;
        try {
            dxfData = parser.parseSync(dxfText);
        } catch (parseErr: any) {
            throw new Error(`Failed to parse DXF file: ${parseErr?.message || 'Invalid DXF syntax'}`);
        }

        if (!dxfData) {
            throw new Error('DXF file did not contain valid CAD data.');
        }

        if (onProgress) onProgress('Building 3D CAD geometry...', 75);

        // Unit scale detection from AutoCAD $INSUNITS
        // 0=Unitless, 1=Inches, 2=Feet, 4=Millimeters, 5=Centimeters, 6=Meters
        // Prevue uses normalized Three.js world meters (factor = 1.0)
        // Keep raw drawing coordinates (unitFactor = 1.0).
        // ProjectManager scales geometry to world meters using RHINO_UNIT_SYSTEMS[units].factor.
        const unitFactor = 1.0;
        let detectedUnitId = 4; // Default to Meters

        const insUnits = dxfData.header?.['$INSUNITS'];
        if (insUnits === 1) {
            detectedUnitId = 8; // Inches
        } else if (insUnits === 2) {
            detectedUnitId = 9; // Feet
        } else if (insUnits === 4) {
            detectedUnitId = 2; // Millimeters
        } else if (insUnits === 5) {
            detectedUnitId = 3; // Centimeters
        } else if (insUnits === 6) {
            detectedUnitId = 4; // Meters
        }

        // Initialize Layer Buckets
        const layerBuckets = new Map<string, LayerGeometryBucket>();
        const getOrCreateBucket = (layerName: string): LayerGeometryBucket => {
            const key = layerName || '0';
            let bucket = layerBuckets.get(key);
            if (!bucket) {
                const layerTableObj = dxfData.tables?.layer?.layers?.[key];
                const resolved = DxfModelLoader.resolveColor(layerTableObj?.colorNumber, layerTableObj?.color);
                bucket = {
                    name: key,
                    index: layerBuckets.size,
                    color: resolved.colorHex,
                    isAdaptive: resolved.isAdaptive,
                    aciColor: resolved.aci,
                    visible: layerTableObj?.visible !== false,
                    linePositions: [],
                    facePositions: [],
                    textPlanes: []
                };
                layerBuckets.set(key, bucket);
            }
            return bucket;
        };

        // Pre-populate layers defined in DXF TABLES
        if (dxfData.tables?.layer?.layers) {
            for (const name of Object.keys(dxfData.tables.layer.layers)) {
                getOrCreateBucket(name);
            }
        }

        // Entity Processing with recursive block instance evaluation
        const processEntity = (
            entity: any,
            transformMatrix: THREE.Matrix4 = new THREE.Matrix4(),
            inheritedLayer?: string,
            depth = 0
        ) => {
            if (!entity || depth > 10) return;

            const targetLayer = entity.layer || inheritedLayer || '0';
            const bucket = getOrCreateBucket(targetLayer);

            const v = (x = 0, y = 0, z = 0): THREE.Vector3 => {
                const pt = new THREE.Vector3(x * unitFactor, y * unitFactor, z * unitFactor);
                pt.applyMatrix4(transformMatrix);
                return pt;
            };

            const addLineSegment = (p1: THREE.Vector3, p2: THREE.Vector3) => {
                bucket.linePositions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
            };

            const addTriangle = (p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3) => {
                bucket.facePositions.push(
                    p1.x, p1.y, p1.z,
                    p2.x, p2.y, p2.z,
                    p3.x, p3.y, p3.z
                );
            };

            switch (entity.type) {
                case 'LINE': {
                    if (entity.vertices && entity.vertices.length >= 2) {
                        const p1 = v(entity.vertices[0].x, entity.vertices[0].y, entity.vertices[0].z);
                        const p2 = v(entity.vertices[1].x, entity.vertices[1].y, entity.vertices[1].z);
                        addLineSegment(p1, p2);
                    }
                    break;
                }

                case 'LWPOLYLINE':
                case 'POLYLINE': {
                    const verts = entity.vertices;
                    if (verts && verts.length >= 2) {
                        for (let i = 0; i < verts.length - 1; i++) {
                            const p1 = v(verts[i].x, verts[i].y, verts[i].z);
                            const p2 = v(verts[i + 1].x, verts[i + 1].y, verts[i + 1].z);
                            addLineSegment(p1, p2);
                        }
                        if (entity.shape || entity.closed) {
                            const pFirst = v(verts[0].x, verts[0].y, verts[0].z);
                            const pLast = v(verts[verts.length - 1].x, verts[verts.length - 1].y, verts[verts.length - 1].z);
                            addLineSegment(pLast, pFirst);
                        }
                    }
                    break;
                }

                case 'CIRCLE': {
                    const center = entity.center || { x: 0, y: 0, z: 0 };
                    const radius = (entity.radius || 0) * unitFactor;
                    if (radius > 0) {
                        const segments = 32;
                        const circlePts: THREE.Vector3[] = [];
                        for (let i = 0; i <= segments; i++) {
                            const theta = (i / segments) * Math.PI * 2;
                            const px = center.x * unitFactor + Math.cos(theta) * radius;
                            const py = center.y * unitFactor + Math.sin(theta) * radius;
                            const pt = new THREE.Vector3(px, py, (center.z || 0) * unitFactor);
                            pt.applyMatrix4(transformMatrix);
                            circlePts.push(pt);
                        }
                        for (let i = 0; i < segments; i++) {
                            addLineSegment(circlePts[i], circlePts[i + 1]);
                        }
                    }
                    break;
                }

                case 'ARC': {
                    const center = entity.center || { x: 0, y: 0, z: 0 };
                    const radius = (entity.radius || 0) * unitFactor;
                    let startAngle = entity.startAngle || 0;
                    let endAngle = entity.endAngle || 0;
                    if (endAngle < startAngle) endAngle += Math.PI * 2;
                    if (radius > 0) {
                        const segments = 24;
                        const arcPts: THREE.Vector3[] = [];
                        const angleSpan = endAngle - startAngle;
                        for (let i = 0; i <= segments; i++) {
                            const theta = startAngle + (i / segments) * angleSpan;
                            const px = center.x * unitFactor + Math.cos(theta) * radius;
                            const py = center.y * unitFactor + Math.sin(theta) * radius;
                            const pt = new THREE.Vector3(px, py, (center.z || 0) * unitFactor);
                            pt.applyMatrix4(transformMatrix);
                            arcPts.push(pt);
                        }
                        for (let i = 0; i < segments; i++) {
                            addLineSegment(arcPts[i], arcPts[i + 1]);
                        }
                    }
                    break;
                }

                case 'ELLIPSE': {
                    const center = entity.center || { x: 0, y: 0, z: 0 };
                    const majorEnd = entity.majorAxisEndPoint || { x: 1, y: 0, z: 0 };
                    const axisRatio = typeof entity.axisRatio === 'number' ? entity.axisRatio : 1.0;
                    let startAngle = entity.startAngle || 0;
                    let endAngle = entity.endAngle || (Math.PI * 2);
                    if (endAngle < startAngle) endAngle += Math.PI * 2;

                    const u = new THREE.Vector3(majorEnd.x * unitFactor, majorEnd.y * unitFactor, (majorEnd.z || 0) * unitFactor);
                    const a = u.length();
                    if (a > 1e-6) {
                        const uNorm = u.clone().normalize();
                        const n = new THREE.Vector3(0, 0, 1);
                        const vNorm = new THREE.Vector3().crossVectors(n, uNorm).normalize();
                        const b = a * axisRatio;

                        const segments = 32;
                        const angleSpan = endAngle - startAngle;
                        const pts: THREE.Vector3[] = [];
                        for (let i = 0; i <= segments; i++) {
                            const theta = startAngle + (i / segments) * angleSpan;
                            const cosT = Math.cos(theta);
                            const sinT = Math.sin(theta);
                            const px = (center.x * unitFactor) + (u.x * cosT) + (vNorm.x * b * sinT);
                            const py = (center.y * unitFactor) + (u.y * cosT) + (vNorm.y * b * sinT);
                            const pz = ((center.z || 0) * unitFactor) + (u.z * cosT) + (vNorm.z * b * sinT);
                            const pt = new THREE.Vector3(px, py, pz);
                            pt.applyMatrix4(transformMatrix);
                            pts.push(pt);
                        }
                        for (let i = 0; i < segments; i++) {
                            addLineSegment(pts[i], pts[i + 1]);
                        }
                    }
                    break;
                }

                case 'SPLINE': {
                    const rawPts = Array.isArray(entity.fitPoints) && entity.fitPoints.length >= 2
                        ? entity.fitPoints
                        : (Array.isArray(entity.controlPoints) && entity.controlPoints.length >= 2 ? entity.controlPoints : null);

                    if (rawPts && rawPts.length >= 2) {
                        const curvePts: THREE.Vector3[] = rawPts.map((p: any) => {
                            const pt = new THREE.Vector3(p.x * unitFactor, p.y * unitFactor, (p.z || 0) * unitFactor);
                            return pt.applyMatrix4(transformMatrix);
                        });

                        const curve = new THREE.CatmullRomCurve3(curvePts, Boolean(entity.closed));
                        const samples = Math.max(16, rawPts.length * 8);
                        const points = curve.getPoints(samples);
                        for (let i = 0; i < points.length - 1; i++) {
                            addLineSegment(points[i], points[i + 1]);
                        }
                    }
                    break;
                }

                case 'TEXT':
                case 'MTEXT': {
                    const cleanText = DxfModelLoader.cleanCadText(String(entity.text || ''));
                    if (cleanText) {
                        const pos = entity.position || entity.startPoint || { x: 0, y: 0, z: 0 };
                        const textHeight = Math.max((entity.height || entity.textHeight || 0.25) * unitFactor, 0.05);
                        const rotDeg = entity.rotation || 0;
                        const rotRad = (rotDeg * Math.PI) / 180;

                        const textPlane = DxfModelLoader.createCADTextPlane(cleanText, textHeight, bucket.color);
                        if (textPlane) {
                            textPlane.position.set(pos.x * unitFactor, pos.y * unitFactor, ((pos.z || 0) * unitFactor) + 0.005);
                            textPlane.rotation.z = rotRad;
                            textPlane.applyMatrix4(transformMatrix);
                            textPlane.userData.isCadText = true;
                            textPlane.name = `CAD_Text_${cleanText.slice(0, 16)}`;
                            bucket.textPlanes.push(textPlane);
                        }
                    }
                    break;
                }

                case '3DFACE':
                case 'SOLID': {
                    const verts = entity.vertices;
                    if (verts && verts.length >= 3) {
                        const p0 = v(verts[0].x, verts[0].y, verts[0].z);
                        const p1 = v(verts[1].x, verts[1].y, verts[1].z);
                        const p2 = v(verts[2].x, verts[2].y, verts[2].z);
                        addTriangle(p0, p1, p2);
                        if (verts.length >= 4) {
                            const p3 = v(verts[3].x, verts[3].y, verts[3].z);
                            // Avoid degenerate quad triangle
                            if (p2.distanceToSquared(p3) > 1e-6) {
                                addTriangle(p0, p2, p3);
                            }
                        }
                    }
                    break;
                }

                case 'INSERT': {
                    // Expand block instance definition
                    const blockName = entity.name;
                    const block = dxfData.blocks?.[blockName];
                    if (block && Array.isArray(block.entities)) {
                        const pos = entity.position || { x: 0, y: 0, z: 0 };
                        const scaleX = entity.xScale ?? entity.scale?.x ?? 1;
                        const scaleY = entity.yScale ?? entity.scale?.y ?? 1;
                        const scaleZ = entity.zScale ?? entity.scale?.z ?? 1;
                        const rotDeg = entity.rotation || 0;
                        const rotRad = (rotDeg * Math.PI) / 180;

                        const localMat = new THREE.Matrix4();
                        localMat.makeTranslation(pos.x * unitFactor, pos.y * unitFactor, (pos.z || 0) * unitFactor);
                        localMat.multiply(new THREE.Matrix4().makeRotationZ(rotRad));
                        localMat.multiply(new THREE.Matrix4().makeScale(scaleX, scaleY, scaleZ));

                        const nextMatrix = transformMatrix.clone().multiply(localMat);
                        for (const childEntity of block.entities) {
                            processEntity(childEntity, nextMatrix, targetLayer, depth + 1);
                        }
                    }
                    break;
                }
            }
        };

        // Parse all top-level entities
        if (Array.isArray(dxfData.entities)) {
            for (const entity of dxfData.entities) {
                processEntity(entity);
            }
        }

        // Parse ModelSpace block entities if present
        const modelSpaceBlock = dxfData.blocks?.['*Model_Space'] || dxfData.blocks?.['*MODEL_SPACE'];
        if (modelSpaceBlock && Array.isArray(modelSpaceBlock.entities)) {
            for (const entity of modelSpaceBlock.entities) {
                processEntity(entity);
            }
        }

        // Construct Three.js Scene Graph
        const root = new THREE.Group();
        root.name = 'DXF_Model_Root';

        const layersList: Array<{
            id: string | number;
            index: number;
            name: string;
            color: string | { r: number; g: number; b: number };
            visible: boolean;
        }> = [];

        let totalPrimitives = 0;

        layerBuckets.forEach((bucket) => {
            const hexColor = `#${bucket.color.toString(16).padStart(6, '0')}`;
            layersList.push({
                id: bucket.index,
                index: bucket.index,
                name: bucket.name,
                color: hexColor,
                visible: bucket.visible
            });

            // 1. Create LineSegments for layer lines
            if (bucket.linePositions.length >= 6) {
                const lineGeom = new THREE.BufferGeometry();
                lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.linePositions, 3));
                const lineMat = new THREE.LineBasicMaterial({
                    color: bucket.color,
                    depthWrite: true,
                    polygonOffset: true,
                    polygonOffsetFactor: -1,
                    polygonOffsetUnits: -4
                });
                const lineMesh = new THREE.LineSegments(lineGeom, lineMat);
                lineMesh.name = `DXF_Lines_${bucket.name}`;
                lineMesh.userData.layerIndex = bucket.index;
                lineMesh.userData.attributes = { layerIndex: bucket.index, name: bucket.name };
                lineMesh.userData.isAdaptiveCadColor = bucket.isAdaptive;
                lineMesh.userData.aciColor = bucket.aciColor;
                lineMesh.userData.origCadColor = bucket.color;
                lineMesh.visible = bucket.visible;
                root.add(lineMesh);
                totalPrimitives += bucket.linePositions.length / 6;
            }

            // 2. Create Mesh for layer 3D faces
            if (bucket.facePositions.length >= 9) {
                const faceGeom = new THREE.BufferGeometry();
                faceGeom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.facePositions, 3));
                faceGeom.computeVertexNormals();
                const faceMat = new THREE.MeshStandardMaterial({
                    color: bucket.color,
                    side: THREE.DoubleSide,
                    roughness: 0.6,
                    metalness: 0.1
                });
                const faceMesh = new THREE.Mesh(faceGeom, faceMat);
                faceMesh.name = `DXF_Mesh_${bucket.name}`;
                faceMesh.userData.layerIndex = bucket.index;
                faceMesh.userData.attributes = { layerIndex: bucket.index, name: bucket.name };
                faceMesh.visible = bucket.visible;
                root.add(faceMesh);
                totalPrimitives += bucket.facePositions.length / 9;
            }

            // 3. Attach Text Planes for layer
            if (bucket.textPlanes && bucket.textPlanes.length > 0) {
                for (const textMesh of bucket.textPlanes) {
                    textMesh.userData.layerIndex = bucket.index;
                    textMesh.userData.attributes = { layerIndex: bucket.index, name: bucket.name };
                    textMesh.userData.isAdaptiveCadColor = bucket.isAdaptive;
                    textMesh.userData.aciColor = bucket.aciColor;
                    textMesh.userData.origCadColor = bucket.color;
                    textMesh.visible = bucket.visible;
                    root.add(textMesh);
                    totalPrimitives++;
                }
            }
        });

        // Populate Prevue Standard Layer and Bounds Metadata
        root.userData.layers = layersList;
        root.userData.format = 'dxf';
        root.userData.units = detectedUnitId;
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
            root.userData.sceneBounds = {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z]
            };
        }

        // Export to GLB buffer for fast IndexedDB caching
        let processedBuffer: ArrayBuffer | undefined;
        try {
            processedBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
                this.gltfExporter.parse(
                    root,
                    (glb) => resolve(glb as ArrayBuffer),
                    (err) => reject(err),
                    { binary: true }
                );
            });
        } catch { }

        if (onProgress) onProgress('Finalizing CAD display...', 100);

        return {
            model: root,
            units: detectedUnitId,
            docStrings: [
                { key: 'Format', value: 'AutoCAD DXF (.dxf)' },
                { key: 'Layers', value: String(layersList.length) },
                { key: 'Primitives', value: String(totalPrimitives) }
            ],
            processedBuffer
        };
    }

    /**
     * Loads a cached GLB representation of a previously parsed DXF model.
     */
    private async loadCachedGlb(
        glbBuffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        if (onProgress) onProgress('Loading cached CAD geometry...', 70);
        return new Promise((resolve, reject) => {
            this.gltfLoader.parse(
                glbBuffer,
                '',
                (gltf) => {
                    const root = gltf.scene;
                    root.traverse((child: any) => {
                        if (child.isMesh && (child.name?.startsWith('CAD_Text_') || child.userData?.isCadText)) {
                            child.userData.isCadText = true;
                            if (child.material) {
                                child.material.transparent = true;
                                child.material.alphaTest = 0.5;
                                child.material.depthWrite = false;
                                child.material.side = THREE.DoubleSide;
                                child.material.userData = { isCadText: true };
                                child.material.needsUpdate = true;
                            }
                        }
                    });
                    resolve({
                        model: root,
                        units: 4,
                        docStrings: [
                            { key: 'Format', value: 'AutoCAD DXF (.dxf)' },
                            { key: 'Cached', value: 'IndexedDB GLB' }
                        ],
                        processedBuffer: glbBuffer
                    });
                },
                (err) => reject(err)
            );
        });
    }
}
