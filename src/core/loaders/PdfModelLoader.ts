import * as THREE from 'three';
import * as pdfjsLib from 'pdfjs-dist';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DocUserText } from '../../shared/Types';

// Configure Mozilla PDF.js web worker
if (typeof window !== 'undefined') {
    try {
        pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url).toString();
    } catch { }
}

/**
 * Loads architectural PDF vector drawing sheets and blueprints into Prevue's 3D viewport.
 * Projects high-resolution vector sheets onto real-world scaled 3D planes (Z-Up AEC standard)
 * with multi-page layer separation, snapping, and 3D measurement support.
 */
export class PdfModelLoader {
    private gltfExporter = new GLTFExporter();
    private gltfLoader = new GLTFLoader();

    /**
     * Pre-warms the PDF.js engine.
     */
    public prewarm(): void {
        // PDF worker is configured and ready
    }

    /**
     * Checks if a given file name, URL, or buffer matches the PDF document format.
     */
    public isPdfFile(fileIdentifier: string, buffer?: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.pdf') || clean.includes('.pdf')) return true;

        if (buffer && buffer.byteLength >= 5) {
            const b = new Uint8Array(buffer, 0, 5);
            // Magic bytes: %PDF- (0x25, 0x50, 0x44, 0x46, 0x2D)
            if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) {
                return true;
            }
        }
        return false;
    }

    /**
     * Returns the number of pages in a PDF document buffer.
     */
    public async getPageCount(buffer: ArrayBuffer): Promise<number> {
        const uint8Data = new Uint8Array(buffer.slice(0));
        const loadingTask = pdfjsLib.getDocument({
            data: uint8Data,
            useSystemFonts: true
        });
        const pdfDoc = await loadingTask.promise;
        const count = pdfDoc.numPages;
        await (pdfDoc as any).destroy?.();
        return count;
    }

    /**
     * Parses an ArrayBuffer of a PDF document (or cached GLB) and renders it in the 3D scene.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        selectedPages?: number[]
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        // Check if buffer is already a cached GLB
        if (buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546c67) {
            return this.loadCachedGlb(buffer, onProgress);
        }

        if (onProgress) onProgress('Opening PDF document...', 25);

        const uint8Data = new Uint8Array(buffer);
        const loadingTask = pdfjsLib.getDocument({
            data: uint8Data,
            useSystemFonts: true
        });

        const pdfDoc = await loadingTask.promise;
        const numPages = pdfDoc.numPages;

        if (onProgress) onProgress(`Rendering ${numPages} PDF drawing ${numPages === 1 ? 'sheet' : 'sheets'}...`, 45);

        const root = new THREE.Group();
        root.name = 'PDF_Document_Root';

        const layersList: Array<{
            id: string | number;
            index: number;
            name: string;
            color: string;
            visible: boolean;
        }> = [];



        // Render each selected page into a textured 3D plane
        let currentOffsetX = 0;
        const pagesToRender = (selectedPages && selectedPages.length > 0)
            ? selectedPages.filter((p) => p >= 1 && p <= numPages)
            : Array.from({ length: Math.min(numPages, 10) }, (_, idx) => idx + 1);

        for (let idx = 0; idx < pagesToRender.length; idx++) {
            const i = pagesToRender[idx];
            const pct = 45 + Math.round(((idx + 1) / pagesToRender.length) * 45);
            if (onProgress) onProgress(`Rendering sheet ${i} (${idx + 1} of ${pagesToRender.length})...`, pct);

            const page = await pdfDoc.getPage(i);

            // Render at high-DPI (2.5x scale) for architectural legibility
            const renderScale = 2.5;
            const viewport = page.getViewport({ scale: renderScale });

            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);

            const ctx = canvas.getContext('2d');
            if (!ctx) continue;

            // Fill background with clean crisp white paper base
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await (page.render as any)({
                canvasContext: ctx,
                viewport,
                canvas
            }).promise;

            // Create CanvasTexture
            const texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.generateMipmaps = true;

            // Real-world dimensions in meters (1 pt = 1/72 inch = 0.0254/72 m)
            const unscaledWidthPt = viewport.width / renderScale;
            const unscaledHeightPt = viewport.height / renderScale;
            const widthMeters = (unscaledWidthPt * 0.0254) / 72.0;
            const heightMeters = (unscaledHeightPt * 0.0254) / 72.0;

            // Plane Geometry in Z-Up (lying flat on XY plane, center aligned)
            const planeGeom = new THREE.PlaneGeometry(widthMeters, heightMeters);
            const planeMat = new THREE.MeshBasicMaterial({
                map: texture,
                side: THREE.DoubleSide,
                toneMapped: false
            });

            const pageMesh = new THREE.Mesh(planeGeom, planeMat);
            const pageIndex = i - 1;
            const pageName = `Sheet ${i}`;

            // Layout multiple pages side-by-side along the X axis
            pageMesh.position.set(currentOffsetX + widthMeters / 2, heightMeters / 2, 0);
            currentOffsetX += widthMeters * 1.1; // 10% spacing gap between sheets

            pageMesh.name = `PDF_Page_${i}`;
            pageMesh.userData.layerIndex = pageIndex;
            pageMesh.userData.attributes = { layerIndex: pageIndex, name: pageName };

            // Add thin page border outline for visual crispness
            const edgeGeom = new THREE.EdgesGeometry(planeGeom);
            const edgeMat = new THREE.LineBasicMaterial({ color: 0x52525b });
            const edgeMesh = new THREE.LineSegments(edgeGeom, edgeMat);
            pageMesh.add(edgeMesh);

            // Extract lightweight 2D vector line segments for magnet snapping
            try {
                const snapLines = await this.extractVectorSnapLines(page, renderScale, widthMeters, heightMeters);
                if (snapLines) {
                    snapLines.name = `PDF_Vector_Snap_Lines_${i}`;
                    pageMesh.add(snapLines);
                }
            } catch { }

            root.add(pageMesh);

            layersList.push({
                id: pageIndex,
                index: pageIndex,
                name: pageName,
                color: '#71717a',
                visible: true
            });
        }

        // Attach Prevue Layers and Bounds
        root.userData.layers = layersList;
        root.userData.format = 'pdf';
        root.userData.units = 4;
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
            root.userData.sceneBounds = {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z]
            };
        }

        // Export GLB for fast caching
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

        if (onProgress) onProgress('Finalizing sheet display...', 100);

        return {
            model: root,
            units: 4, // Millimeters
            docStrings: [
                { key: 'Format', value: 'PDF Vector Drawing (.pdf)' },
                { key: 'Sheets', value: String(numPages) },
                { key: 'Displayed', value: String(pagesToRender.length) }
            ],
            processedBuffer
        };
    }

    /**
     * Extracts 2D vector line segments from a PDF page operator list for magnet snapping.
     */
    private async extractVectorSnapLines(
        page: any,
        _renderScale: number,
        widthMeters: number,
        heightMeters: number
    ): Promise<THREE.LineSegments | null> {
        const opList = await page.getOperatorList();
        const unscaledViewport = page.getViewport({ scale: 1 });
        const ptToM = 0.0254 / 72.0;
        const halfW = widthMeters / 2;
        const halfH = heightMeters / 2;

        const OPS = (pdfjsLib as any).OPS || {};
        const fnArray: number[] = opList?.fnArray || [];
        const argsArray: any[] = opList?.argsArray || [];

        const positions: number[] = [];
        const maxSegments = 50000;
        const ctmStack: number[][] = [];
        let ctm: number[] = [1, 0, 0, 1, 0, 0];

        const mulMat = (a: number[], b: number[]): number[] => [
            a[0] * b[0] + a[2] * b[1],
            a[1] * b[0] + a[3] * b[1],
            a[0] * b[2] + a[2] * b[3],
            a[1] * b[2] + a[3] * b[3],
            a[0] * b[4] + a[2] * b[5] + a[4],
            a[1] * b[4] + a[3] * b[5] + a[5]
        ];

        const toLocal = (ux: number, uy: number): [number, number] => {
            const m = mulMat(unscaledViewport.transform, ctm);
            const vx = m[0] * ux + m[2] * uy + m[4];
            const vy = m[1] * ux + m[3] * uy + m[5];
            return [vx * ptToM - halfW, halfH - vy * ptToM];
        };

        const pushSeg = (x1: number, y1: number, x2: number, y2: number) => {
            if (positions.length / 6 >= maxSegments) return;
            if (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6) return;
            positions.push(x1, y1, 0, x2, y2, 0);
        };

        let curX = 0, curY = 0, startX = 0, startY = 0;
        const handlePathOps = (ops: number[], coords: number[]) => {
            let ci = 0;
            for (let k = 0; k < ops.length; k++) {
                const op = ops[k];
                if (op === OPS.moveTo) {
                    const [lx, ly] = toLocal(coords[ci++], coords[ci++]);
                    curX = lx; curY = ly; startX = lx; startY = ly;
                } else if (op === OPS.lineTo) {
                    const [lx, ly] = toLocal(coords[ci++], coords[ci++]);
                    pushSeg(curX, curY, lx, ly);
                    curX = lx; curY = ly;
                } else if (op === OPS.curveTo) {
                    ci += 4;
                    const [lx, ly] = toLocal(coords[ci++], coords[ci++]);
                    pushSeg(curX, curY, lx, ly);
                    curX = lx; curY = ly;
                } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
                    ci += 2;
                    const [lx, ly] = toLocal(coords[ci++], coords[ci++]);
                    pushSeg(curX, curY, lx, ly);
                    curX = lx; curY = ly;
                } else if (op === OPS.closePath) {
                    pushSeg(curX, curY, startX, startY);
                    curX = startX; curY = startY;
                } else if (op === OPS.rectangle) {
                    const rx = coords[ci++], ry = coords[ci++], rw = coords[ci++], rh = coords[ci++];
                    const [x1, y1] = toLocal(rx, ry);
                    const [x2, y2] = toLocal(rx + rw, ry);
                    const [x3, y3] = toLocal(rx + rw, ry + rh);
                    const [x4, y4] = toLocal(rx, ry + rh);
                    pushSeg(x1, y1, x2, y2);
                    pushSeg(x2, y2, x3, y3);
                    pushSeg(x3, y3, x4, y4);
                    pushSeg(x4, y4, x1, y1);
                }
            }
        };

        for (let idx = 0; idx < fnArray.length; idx++) {
            const fn = fnArray[idx];
            const args = argsArray[idx];
            if (fn === OPS.save) {
                ctmStack.push([...ctm]);
            } else if (fn === OPS.restore) {
                ctm = ctmStack.pop() || [1, 0, 0, 1, 0, 0];
            } else if (fn === OPS.transform && Array.isArray(args)) {
                ctm = mulMat(ctm, args);
            } else if (fn === OPS.constructPath && Array.isArray(args)) {
                if (Array.isArray(args[0]) && Array.isArray(args[1])) {
                    handlePathOps(args[0], args[1]);
                }
            } else if (fn === OPS.moveTo || fn === OPS.lineTo || fn === OPS.rectangle || fn === OPS.closePath) {
                handlePathOps([fn], Array.isArray(args) ? args : []);
            }
        }

        if (positions.length === 0) return null;
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const mat = new THREE.LineBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.001,
            depthWrite: false
        });
        return new THREE.LineSegments(geom, mat);
    }

    /**
     * Loads a cached GLB representation of a previously rendered PDF drawing.
     */
    private async loadCachedGlb(
        glbBuffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        if (onProgress) onProgress('Loading cached PDF sheets...', 70);
        return new Promise((resolve, reject) => {
            this.gltfLoader.parse(
                glbBuffer,
                '',
                (gltf) => {
                    const root = gltf.scene;
                    resolve({
                        model: root,
                        units: 4,
                        docStrings: [
                            { key: 'Format', value: 'PDF Vector Drawing (.pdf)' },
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
