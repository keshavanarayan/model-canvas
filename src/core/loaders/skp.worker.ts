import { buildInstancedScene, toInstancedGLB, type InstancedNode } from 'openskp';

export interface SkpWorkerMessage {
    type: 'PARSE';
    buffer: ArrayBuffer;
}

export interface SkpWorkerProgress {
    type: 'PROGRESS';
    msg: string;
    pct: number;
}

export interface SkpWorkerSuccess {
    type: 'SUCCESS';
    glbBuffer: ArrayBuffer;
    meshIndex: Record<string, { layer?: string }> | null;
    layerNames: string[];
    primitiveLayers: string[];
    primitivesCount: number;
    bounds?: { min: [number, number, number], max: [number, number, number] } | null;
}

export interface SkpWorkerError {
    type: 'ERROR';
    error: string;
}

self.onmessage = async (e: MessageEvent<SkpWorkerMessage>) => {
    const data = e.data;
    if (data.type !== 'PARSE') return;

    try {
        const buffer = data.buffer;
        const inputByteLength = buffer.byteLength;
        console.log(`[SkpWorker] Starting instanced parse of ${(inputByteLength / (1024 * 1024)).toFixed(2)} MB buffer via openskp`);

        self.postMessage({
            type: 'PROGRESS',
            msg: 'Opening model...',
            pct: 45
        } as SkpWorkerProgress);

        let lastProgressTime = 0;
        let lastPct = -1;

        const instancedScene = buildInstancedScene(buffer, {
            respectEdgeVisibility: true,
            onProgress: (info) => {
                const now = performance.now();
                const current = info.current || 0;
                const total = info.total || 1;
                let pct: number;
                let msg: string;

                if (info.stage === 'tlv_walk') {
                    // Stage 1: Reading definitions (smooth 45% -> 63%)
                    pct = Math.min(63, Math.round(45 + (current / Math.max(total, 1)) * 18));
                    msg = `Reading definitions (${current.toLocaleString()}/${total.toLocaleString()})...`;
                } else if (info.stage === 'build_scene') {
                    // Stage 2: Placing instances (smooth 63% -> 82% based on instance count)
                    const count = current || 0;
                    const progressRatio = count < 100000
                        ? (count / 100000) * 0.7
                        : 0.7 + (1 - Math.exp(-(count - 100000) / 200000)) * 0.3;
                    pct = Math.min(82, Math.round(63 + progressRatio * 19));
                    msg = `Placing instances (${count.toLocaleString()})...`;
                } else if (info.stage === 'legacy_defs') {
                    const count = current || 0;
                    const progressRatio = 1 - Math.exp(-count / 5000);
                    pct = Math.min(75, Math.round(45 + progressRatio * 30));
                    msg = `Reading definitions (${count.toLocaleString()})...`;
                } else {
                    pct = Math.min(80, Math.round(45 + (current / Math.max(total, 1)) * 35));
                    msg = `Processing model (${(current || 0).toLocaleString()})...`;
                }

                const timeElapsed = now - lastProgressTime >= 250;
                const pctChanged = pct !== lastPct;

                if (pctChanged || timeElapsed) {
                    lastPct = pct;
                    lastProgressTime = now;
                    self.postMessage({
                        type: 'PROGRESS',
                        msg,
                        pct
                    } as SkpWorkerProgress);
                }
            }
        });

        console.log('[SkpWorker] buildInstancedScene completed. Converting scene to instanced GLB...');
        self.postMessage({
            type: 'PROGRESS',
            msg: 'Optimizing geometry tree...',
            pct: 83
        } as SkpWorkerProgress);

        // Pre-filter micro-meshes for dense models (> 5,000 instances) to prevent
        // generating 100,000+ glTF nodes that freeze GLTFLoader on the main thread
        const b = instancedScene.bounds;
        const modelDiag = b ? Math.hypot((b.max[0] || 0) - (b.min[0] || 0), (b.max[1] || 0) - (b.min[1] || 0), (b.max[2] || 0) - (b.min[2] || 0)) : 0;
        const pruneThreshold = modelDiag * 0.0015; // 0.15% of model diagonal

        let initialPlacements = 0;
        const countInstances = (node: InstancedNode) => {
            if (node.meshResourceId) initialPlacements++;
            if (node.children) {
                for (const c of node.children) countInstances(c);
            }
        };
        if (instancedScene.sceneHierarchy) {
            countInstances(instancedScene.sceneHierarchy);
        }

        if (initialPlacements > 5000 && pruneThreshold > 0) {
            const resourceSizes = new Map<string, number>();
            for (const res of instancedScene.meshResources || []) {
                let minX = Infinity, minY = Infinity, minZ = Infinity;
                let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
                for (const prim of res.primitives || []) {
                    const pos = prim.positions;
                    if (!pos) continue;
                    for (let i = 0; i < pos.length; i += 3) {
                        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
                    }
                }
                const diag = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) : 0;
                resourceSizes.set(res.id, diag);
            }

            let microPruned = 0;
            const pruneHierarchy = (node: InstancedNode) => {
                if (node.children) {
                    node.children = node.children.filter((child) => {
                        if (child.meshResourceId) {
                            const rDiag = resourceSizes.get(child.meshResourceId) || 0;
                            let scale = 1;
                            if (child.matrix && child.matrix.length === 16) {
                                const sx = Math.hypot(child.matrix[0], child.matrix[1], child.matrix[2]);
                                const sy = Math.hypot(child.matrix[4], child.matrix[5], child.matrix[6]);
                                const sz = Math.hypot(child.matrix[8], child.matrix[9], child.matrix[10]);
                                scale = Math.max(sx, sy, sz);
                            }
                            const worldDiag = rDiag * scale;
                            if (worldDiag < pruneThreshold) {
                                microPruned++;
                                return false;
                            }
                        }
                        return true;
                    });
                    for (const c of node.children) {
                        pruneHierarchy(c);
                    }
                }
            };
            if (instancedScene.sceneHierarchy) {
                pruneHierarchy(instancedScene.sceneHierarchy);
            }
            if (microPruned > 0) {
                console.log(`[SkpWorker] Pruned ${microPruned} micro-nodes from scene hierarchy prior to GLB conversion. Remaining: ${initialPlacements - microPruned}`);
                self.postMessage({
                    type: 'PROGRESS',
                    msg: `Optimized: ${microPruned.toLocaleString()} micro-items pruned...`,
                    pct: 85
                } as SkpWorkerProgress);
            }
        }

        self.postMessage({
            type: 'PROGRESS',
            msg: 'Generating GPU mesh buffer...',
            pct: 86
        } as SkpWorkerProgress);

        console.log('[SkpWorker] Calling toInstancedGLB({ textures: true })...');
        const tGlb = performance.now();
        const glbUint8 = toInstancedGLB(instancedScene, { textures: true });
        console.log(`[SkpWorker] toInstancedGLB completed in ${(performance.now() - tGlb).toFixed(1)} ms. GLB size: ${(glbUint8.byteLength / 1024 / 1024).toFixed(2)} MB`);

        const glbBuffer = ((glbUint8.byteOffset === 0 && glbUint8.byteLength === glbUint8.buffer.byteLength)
            ? glbUint8.buffer
            : glbUint8.buffer.slice(
                glbUint8.byteOffset,
                glbUint8.byteOffset + glbUint8.byteLength
            )) as ArrayBuffer;

        const layerNames = new Set<string>();
        if (instancedScene.layerHidden) {
            for (const l of Object.keys(instancedScene.layerHidden)) {
                if (l) layerNames.add(l);
            }
        }

        const nodeIndex: Record<string, { definitionName?: string, layer?: string }> = {};

        const walkHierarchy = (node: InstancedNode, inheritedLayer?: string) => {
            const currentLayer = node.layer || inheritedLayer;
            if (currentLayer) layerNames.add(currentLayer);

            const entry = {
                definitionName: node.definitionName || undefined,
                layer: currentLayer || undefined
            };

            if (node.name) {
                nodeIndex[node.name] = entry;
            }
            if (node.definitionName && !nodeIndex[node.definitionName]) {
                nodeIndex[node.definitionName] = entry;
            }

            if (node.children) {
                for (const child of node.children) {
                    walkHierarchy(child, currentLayer);
                }
            }
        };

        if (instancedScene.sceneHierarchy) {
            walkHierarchy(instancedScene.sceneHierarchy, 'Layer0');
        }
        console.log(`[SkpWorker] Scene hierarchy indexed: ${Object.keys(nodeIndex).length} nodes, ${layerNames.size} layers.`);

        self.postMessage({
            type: 'PROGRESS',
            msg: 'Preparing 3D view...',
            pct: 89
        } as SkpWorkerProgress);

        const successPayload: SkpWorkerSuccess = {
            type: 'SUCCESS',
            glbBuffer,
            meshIndex: nodeIndex,
            layerNames: Array.from(layerNames),
            primitiveLayers: [],
            primitivesCount: instancedScene.meshResources?.length || 0,
            bounds: instancedScene.bounds ? {
                min: instancedScene.bounds.min,
                max: instancedScene.bounds.max
            } : null
        };

        console.log('[SkpWorker] Sending parsed GLB payload to main thread...');
        try {
            (self as any).postMessage(successPayload, [glbBuffer]);
        } catch (transferErr) {
            console.warn('[SkpWorker] Transferable postMessage failed. Falling back to copy:', transferErr);
            self.postMessage(successPayload);
        }
        console.log('[SkpWorker] SUCCESS message sent.');
    } catch (err: any) {
        console.error('[SkpWorker Fatal Error]', err);
        self.postMessage({
            type: 'ERROR',
            error: err?.message || String(err) || 'Failed to parse SketchUp file in worker'
        } as SkpWorkerError);
    }
};
