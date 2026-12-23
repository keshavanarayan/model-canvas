import * as THREE from 'three';
import * as OBF from "@thatopen/components-front";
import { N8AOPass } from 'n8ao';
import { PREVUE_HIGHLIGHT_COLOR, HEAVY_MESH_FACE_THRESHOLD, MICRO_MESH_CULL_RATIO } from '../../shared/Constants';


export interface ViewMode {
    name: string;
    isArctic: boolean;
    isXRay: boolean;
    isShaded: boolean;
    disableTextures?: boolean;
    forceLines?: boolean;
}

export const viewModes: ViewMode[] = [
    { name: 'Colors Only', isArctic: false, isXRay: false, isShaded: true, disableTextures: true },
    { name: 'Textured', isArctic: false, isXRay: false, isShaded: true },
    { name: 'Arctic', isArctic: true, isXRay: false, isShaded: false },
    { name: 'X-Ray', isArctic: false, isXRay: true, isShaded: false, forceLines: true },
];

export type CameraMode = 'Persp' | 'Ortho' | 'FPS';

export class ViewModeManager {
    private world: any;
    private currentIndex = 0;
    private shadowsEnabled = false;
    private linesEnabled = false;
    private aoEnabled = true;
    private aoIntensity = 3.5;
    private n8aoPass: any = null;
    private isInteracting = false;
    private interactionTimeout: any = null;
    private heavyMeshes: THREE.Mesh[] = [];
    private cullMeshes:  THREE.Mesh[] = [];   // orbit-temporary: hidden during camera move, restored after
    private proxyBoxGroup: THREE.Group | null = null;
    private _cameraMode: CameraMode = 'Persp';
    private _lastIsOrtho: boolean | null = null;
    private isSky = false;
    private isGround = false;
    private linesOpacity = 1.0;
    private sharedArcticMaterial = new THREE.MeshLambertMaterial({
        color: 0xf4f4f5,
        side: THREE.DoubleSide
    });
    private silhouetteMaterialPool = new Map<number, THREE.MeshBasicMaterial>();

    constructor(world: any) {
        this.world = world;
    }

    /**
     * Set up the initial renderer state, including post-production effects,
     * outlines, and ambient occlusion settings.
     */
    public initialize() {
        if (!this.world.renderer) return;

        const pp = this.world.renderer.postproduction;
        pp.enabled = true;
        pp.style = OBF.PostproductionAspect.COLOR;
        pp.outlinesEnabled = false;

        const customPP = pp as any;
        if (customPP._aoPass) {
            customPP._aoPass.enabled = false;
        }
        if (customPP.customEffects?.nrao) {
            customPP.customEffects.nrao.active = false;
        }

        pp.outlinePass.outlineColor = new THREE.Color(PREVUE_HIGHLIGHT_COLOR);
        pp.outlinePass.thickness = 3;

        // Intercept EdgeDetectionPass to generate clean element silhouettes without interior facet lines
        if (customPP._edgeDetectionPass) {
            const edgesPass = customPP._edgeDetectionPass;
            if (typeof edgesPass.setMaterialToMesh === 'function') {
                const origSet = edgesPass.setMaterialToMesh.bind(edgesPass);
                edgesPass.setMaterialToMesh = (enable: boolean) => {
                    origSet(enable);
                    this.setMeshSilhouetteMaterials(enable);
                };
            }
            edgesPass.width = 1.0;
            edgesPass.color = new THREE.Color(0x18181b);
        }

        // Initialize N8AO pass into ThatOpen EffectComposer
        if (customPP && customPP.composer) {
            try {
                const scene = this.world.scene.three;
                const camera = this.world.camera.three;
                const renderer = this.world.renderer.three;
                const size = new THREE.Vector2();
                if (typeof renderer.getSize === 'function') {
                    renderer.getSize(size);
                }
                const w = size.x || (typeof window !== 'undefined' ? window.innerWidth : 800);
                const h = size.y || (typeof window !== 'undefined' ? window.innerHeight : 600);

                this.n8aoPass = new N8AOPass(scene, camera, w, h);
                this.n8aoPass.configuration.aoRadius = 3.0;
                this.n8aoPass.configuration.distanceFalloff = 1.0;
                this.n8aoPass.configuration.intensity = this.aoIntensity;
                this.n8aoPass.configuration.aoSamples = 16;
                this.n8aoPass.configuration.denoiseSamples = 4;
                this.n8aoPass.configuration.denoiseRadius = 12;
                this.n8aoPass.configuration.gammaCorrection = false;
                this.n8aoPass.configuration.transparencyAware = false;
                this.n8aoPass.enabled = this.aoEnabled;

                this.ensureN8AOPass();
            } catch (err) {
                console.warn('[ViewModeManager] N8AO initialization note:', err);
            }
        }

        this.world.scene.three.background = null;

        // Progressive Navigation Performance:
        // When camera controls move (orbit/pan/zoom), temporarily suspend heavy AO passes for 60 FPS navigation.
        // Re-engage crisp AO and shadows once camera motion completely stops.
        if (this.world.camera?.controls) {
            const controls = this.world.camera.controls;
            const startInteracting = () => {
                if (this.isInteracting) return;
                this.isInteracting = true;
                if (this.interactionTimeout) clearTimeout(this.interactionTimeout);
                this.fastInteractiveUpdate(true);
            };
            const stopInteracting = () => {
                if (this.interactionTimeout) clearTimeout(this.interactionTimeout);
                this.interactionTimeout = setTimeout(() => {
                    this.isInteracting = false;
                    this.fastInteractiveUpdate(false);
                }, 60);
            };

            controls.addEventListener('controlstart', startInteracting);
            controls.addEventListener('control', startInteracting);
            controls.addEventListener('controlend', stopInteracting);
            controls.addEventListener('sleep', stopInteracting);
            controls.addEventListener('rest', stopInteracting);
        }

        this.apply();
    }

    public get currentMode() {
        return viewModes[this.currentIndex];
    }

    public get isShadowsEnabled(): boolean {
        return this.shadowsEnabled;
    }

    public toggleShadows(): boolean {
        this.shadowsEnabled = !this.shadowsEnabled;
        this.apply();
        return this.shadowsEnabled;
    }

    public setShadows(enabled: boolean): boolean {
        this.shadowsEnabled = enabled;
        this.apply();
        return this.shadowsEnabled;
    }

    public ensureN8AOPass(): void {
        if (!this.n8aoPass || !this.world.renderer) return;
        const post = this.world.renderer.postproduction as any;
        const composer = post?.composer;
        if (!composer || !Array.isArray(composer.passes)) return;

        if (!composer.passes.includes(this.n8aoPass)) {
            const baseIdx = post._basePass ? composer.passes.indexOf(post._basePass) : -1;
            if (baseIdx !== -1) {
                composer.passes.splice(baseIdx + 1, 0, this.n8aoPass);
            } else {
                composer.passes.unshift(this.n8aoPass);
            }
        }
    }

    public get isAOEnabled(): boolean {
        return this.aoEnabled;
    }

    public toggleAO(): boolean {
        this.aoEnabled = !this.aoEnabled;
        if (this.n8aoPass) {
            this.n8aoPass.enabled = this.aoEnabled;
        }
        if (this.aoEnabled) {
            this.ensureN8AOPass();
        }
        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
        }
        return this.aoEnabled;
    }

    public setAO(enabled: boolean): boolean {
        this.aoEnabled = enabled;
        if (this.n8aoPass) {
            this.n8aoPass.enabled = this.aoEnabled;
        }
        if (this.aoEnabled) {
            this.ensureN8AOPass();
        }
        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
        }
        return this.aoEnabled;
    }

    public setAOIntensity(percent: number) {
        this.aoIntensity = Math.max(0.5, (percent / 100) * 8.0);
        if (this.n8aoPass) {
            this.n8aoPass.configuration.intensity = this.aoIntensity;
        }
        this.ensureN8AOPass();
        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
        }
    }

    public get isLinesEnabled(): boolean {
        return this.linesEnabled;
    }

    public toggleLines(): boolean {
        this.linesEnabled = !this.linesEnabled;
        this.apply();
        return this.linesEnabled;
    }

    public setLines(enabled: boolean): boolean {
        this.linesEnabled = enabled;
        this.apply();
        return this.linesEnabled;
    }

    public setLinesOpacity(opacityPercent: number) {
        this.linesOpacity = Math.max(0, Math.min(100, opacityPercent)) / 100.0;
        const pp = this.world.renderer?.postproduction as any;
        if (pp && pp._edgeDetectionPass) {
            const edgesPass = pp._edgeDetectionPass;
            // Lerp line color from dark black (#18181b) to pure white (#ffffff) as transparency increases
            const darkColor = new THREE.Color(0x18181b);
            const whiteColor = new THREE.Color(0xffffff);
            const targetColor = darkColor.clone().lerp(whiteColor, 1.0 - this.linesOpacity);
            edgesPass.color = targetColor;
            edgesPass.width = this.linesOpacity > 0.5 ? 1.0 : Math.max(0.2, this.linesOpacity * 2.0);
        }
    }

    public get isSkyEnabled(): boolean {
        return this.isSky;
    }

    public get isGroundEnabled(): boolean {
        return this.isGround;
    }

    public toggleSky(): boolean {
        this.isSky = !this.isSky;
        this.updateContainerBackdrop();
        return this.isSky;
    }

    public toggleGround(): boolean {
        this.isGround = !this.isGround;
        this.updateContainerBackdrop();
        return this.isGround;
    }

    public setSky(enabled: boolean): boolean {
        this.isSky = enabled;
        this.updateContainerBackdrop();
        return this.isSky;
    }

    public setGround(enabled: boolean): boolean {
        this.isGround = enabled;
        this.updateContainerBackdrop();
        return this.isGround;
    }

    private updateContainerBackdrop(): void {
        const container = document.getElementById('viewer-container');
        if (container) {
            container.classList.toggle('has-sky', this.isSky);
            container.classList.toggle('has-ground', this.isGround);
        }
    }

    private getSilhouetteMaterial(id: number): THREE.MeshBasicMaterial {
        let mat = this.silhouetteMaterialPool.get(id);
        if (!mat) {
            const hue = (id * 0.618033988749895) % 1.0;
            const color = new THREE.Color().setHSL(hue, 0.85, 0.55);
            mat = new THREE.MeshBasicMaterial({
                color,
                side: THREE.DoubleSide,
                toneMapped: false
            });
            this.silhouetteMaterialPool.set(id, mat);
        }
        return mat;
    }

    private getElementHash(child: any): number {
        const rawId = child.userData?.attributes?.id ??
                      child.userData?.expressID ??
                      child.userData?.attributes?.name ??
                      child.parent?.id ??
                      child.userData?.layerIndex ??
                      1;
        if (typeof rawId === 'number') return Math.abs(rawId) || 1;
        const str = String(rawId);
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash) || 1;
    }

    private setMeshSilhouetteMaterials(enable: boolean): void {
        if (!this.world.scene?.three) return;
        const withLines = this.currentMode.forceLines || this.linesEnabled;
        if (!withLines && enable) return;
        this.world.scene.three.traverse((child: any) => {
            // Helper, gizmo, and datum (levels & grids) filter
            const isHelperOrGizmo = Boolean(
                child.userData._isProxyBox ||
                child.userData.isHelper ||
                child.userData.isGizmo ||
                child.userData.isCadText ||
                child.name?.startsWith('CAD_Text_') ||
                child.userData.isLevelPlane ||
                child.userData.isLevelBorder ||
                child.userData.isCornerPost ||
                child.userData.isGridLine ||
                child.name === 'Prevue-GroundShadowReceiver' ||
                child.material?.isShadowMaterial ||
                child.parent?.userData?.isHelper ||
                child.parent?.userData?.isGizmo ||
                child.name?.startsWith('SectionBox') ||
                child.name?.startsWith('GizmoHitPick') ||
                child.name?.startsWith('RotationRing') ||
                child.name?.startsWith('Prevue_3D') ||
                child.parent?.name?.startsWith('Prevue_3D') ||
                child.parent?.name === 'Prevue-SectionBoxGroup' ||
                child.name === 'BVH_ClippedEdges' ||
                child.name === 'BVH_ClippedFills'
            );
            if (isHelperOrGizmo) {
                if (enable) {
                    if (child.userData._edgePassPrevVisible === undefined) {
                        child.userData._edgePassPrevVisible = child.visible;
                    }
                    child.visible = false;
                } else if (child.userData._edgePassPrevVisible !== undefined) {
                    child.visible = child.userData._edgePassPrevVisible;
                    delete child.userData._edgePassPrevVisible;
                }
                return;
            }

            if (!child.isMesh || !child.material) return;

            if (enable) {
                const origMat = child.material;
                child.userData._edgePassPrevMat = origMat;
                const elementId = this.getElementHash(child);
                const silMat = this.getSilhouetteMaterial(elementId);
                const activePlanes = (origMat && (origMat as any).clippingPlanes) || this.world.renderer?.three?.clippingPlanes;
                if (activePlanes && activePlanes.length > 0) {
                    silMat.clippingPlanes = activePlanes;
                    silMat.clipIntersection = Boolean((origMat as any)?.clipIntersection);
                    silMat.clipShadows = Boolean((origMat as any)?.clipShadows);
                } else {
                    silMat.clippingPlanes = null;
                }
                child.material = silMat;
            } else if (child.userData._edgePassPrevMat) {
                child.material = child.userData._edgePassPrevMat;
                delete child.userData._edgePassPrevMat;
            }
        });
    }

    public setModeByName(name: string) {
        const idx = viewModes.findIndex(m => m.name.toLowerCase() === name.toLowerCase());
        if (idx !== -1) {
            this.currentIndex = idx;
            this.apply();
            return this.currentMode.name;
        }
        return this.currentMode.name;
    }

    public setModeByIndex(index: number) {
        if (index >= 0 && index < viewModes.length) {
            this.currentIndex = index;
            this.apply();
        }
        return this.currentMode.name;
    }

    public cycleMode() {
        this.currentIndex = (this.currentIndex + 1) % viewModes.length;
        this.apply();
        return this.currentMode.name;
    }

    public setColorMode(_mode: 'material' | 'layer' | 'object') {
        // Implementation for coloring can be added here or in a separate manager
        this.apply();
    }

    public apply() {
        const mode = this.currentMode;
        if (!this.world.renderer || !this.world.renderer.postproduction) return;

        const pp = this.world.renderer.postproduction as any;
        const withLines = mode.forceLines || this.linesEnabled;

        // On-demand post-production: bypass multi-pass composer when lines, shadows, and special modes are inactive
        let hasSelection = false;
        try {
            const outlinePass = (pp as any)._simpleOutlinePass || pp.outlinePass;
            hasSelection = (outlinePass?.selectedObjects?.length ?? 0) > 0;
        } catch {
            hasSelection = false;
        }
        // Keep postproduction active across display modes
        pp.enabled = true;

        if (true) {
            // Resolve PostproductionAspect dynamically:
            // Use COLOR or COLOR_PEN. Directional sunlight shadows from SunController
            // are rendered natively in _basePass.
            // Avoid ThatOpen's COLOR_SHADOWS / COLOR_PEN_SHADOWS which activate the GTAOPass
            // that turns complex IFC geometry black.
            if (mode.isShaded || mode.isXRay || mode.isArctic) {
                if (withLines) {
                    pp.style = OBF.PostproductionAspect.COLOR_PEN;
                } else {
                    pp.style = OBF.PostproductionAspect.COLOR;
                }
            } else {
                // Hidden Line (always pen)
                pp.style = OBF.PostproductionAspect.PEN;
            }

            pp.outlinesEnabled = hasSelection;
            if (pp._edgeDetectionPass) {
                pp._edgeDetectionPass.enabled = withLines;
            }

            if (this.n8aoPass) {
                this.ensureN8AOPass();
                this.n8aoPass.enabled = this.aoEnabled && !this.isInteracting;
            }

            if (typeof pp.update === 'function') {
                pp.update();
            }

            this.syncCameraWithPostproduction();
            this.world.renderer.postproduction.update();
        } else {
            pp.outlinesEnabled = false;
            if (pp._aoPass) {
                pp._aoPass.enabled = false;
            }
            if (pp.customEffects?.nrao) {
                pp.customEffects.nrao.active = false;
            }
        }

        // Background handling: transparent (null) by default across all modes;
        // Studio Sky and Ground gradient backdrops are rendered cleanly in CSS on #viewer-container.
        this.world.scene.three.background = null;

        // Apply Arctic uniform matte-white architectural material state
        this.applyArcticState(mode.isArctic);

        // Apply X-Ray transparent ghost + wireframe state
        this.applyXRayState(mode.isXRay);

        // Apply texture toggle (Colors Only hides textures while keeping diffuse colors; X-Ray keeps diffuse colors without textures for clean colored wireframe)
        this.applyTextureState(!mode.disableTextures && !mode.isArctic && !mode.isXRay);
    }

    /**
     * Scans active scene meshes to register heavy and micro-meshes for adaptive camera culling.
     * Generates subtle wireframe proxy boxes for heavy meshes to preserve spatial volume during orbit.
     */
    public updateCullableMeshes(): void {
        this.clearProxyBoxes();
        this.heavyMeshes = [];
        this.cullMeshes = [];
        if (!this.world.scene?.three) return;

        // Perform classification immediately so orbit culling is active from frame 1
        this.computeCullableMeshes();
    }

    private computeCullableMeshes(): void {
        if (!this.world.scene?.three) return;

        // ── Fast path: aggregate heavy and micro-mesh lists pre-classified by AssetManager ─────
        let heavyList: THREE.Mesh[] | null = null;
        let cullList:  THREE.Mesh[] | null = null;
        let totalMeshCount = 0;

        const combinedHeavy: THREE.Mesh[] = [];
        const combinedCull: THREE.Mesh[] = [];
        let combinedTotal = 0;

        for (const child of this.world.scene.three.children as THREE.Object3D[]) {
            if (child.userData._prevueHeavyMeshes) {
                const hl = child.userData._prevueHeavyMeshes as THREE.Mesh[];
                const cl = (child.userData._prevueCullMeshes as THREE.Mesh[]) ?? [];
                combinedHeavy.push(...hl);
                combinedCull.push(...cl);
                combinedTotal += child.userData._prevueTotalMeshCount ?? hl.length;
            }
        }

        if (combinedHeavy.length > 0 || combinedCull.length > 0) {
            heavyList = combinedHeavy;
            cullList = combinedCull;
            totalMeshCount = combinedTotal;
        }

        // ── Fallback: classify heavy and micro-meshes if precomputed data is absent ──
        if (!heavyList) {
            const allMeshes: THREE.Mesh[] = [];
            const candidates: THREE.Mesh[] = [];
            const microCandidates: THREE.Mesh[] = [];
            const sceneBox = new THREE.Box3();
            const _scratchBox = new THREE.Box3();

            this.world.scene.three.traverse((child: any) => {
                if (child instanceof THREE.Mesh && child.geometry) {
                    allMeshes.push(child);
                    const geom = child.geometry;
                    const faceCount = geom.index
                        ? geom.index.count / 3
                        : (geom.attributes?.position ? geom.attributes.position.count / 3 : 0);
                    if (faceCount >= HEAVY_MESH_FACE_THRESHOLD) candidates.push(child);

                    if (!geom.boundingBox && typeof geom.computeBoundingBox === 'function') {
                        geom.computeBoundingBox();
                    }
                    if (geom.boundingBox) {
                        child.updateWorldMatrix(true, false);
                        _scratchBox.copy(geom.boundingBox).applyMatrix4(child.matrixWorld);
                        sceneBox.union(_scratchBox);
                    }
                }
            });

            const sceneSize = sceneBox.getSize(new THREE.Vector3());
            const modelDiagonal = sceneSize.length();
            const cullRadiusThreshold = Math.max(0.02, modelDiagonal * MICRO_MESH_CULL_RATIO);

            if (modelDiagonal > 0) {
                for (const mesh of allMeshes) {
                    const geom = mesh.geometry;
                    if (!geom) continue;
                    let radius = 0;
                    if (geom.boundingSphere) {
                        radius = geom.boundingSphere.radius;
                    } else if (geom.boundingBox) {
                        radius = geom.boundingBox.min.distanceTo(geom.boundingBox.max) * 0.5;
                    }
                    if (radius > 0 && radius <= cullRadiusThreshold) {
                        microCandidates.push(mesh);
                    }
                }
            }

            heavyList = candidates;
            totalMeshCount = allMeshes.length;
            cullList = microCandidates;
        }

        // ── Safety guard: cap at 30% of total if over 50% ───────────────────────
        let selectedHeavy = heavyList;
        if (heavyList.length > totalMeshCount * 0.5) {
            heavyList.sort((a, b) => {
                const countA = a.geometry.index ? a.geometry.index.count : (a.geometry.attributes.position?.count ?? 0);
                const countB = b.geometry.index ? b.geometry.index.count : (b.geometry.attributes.position?.count ?? 0);
                return countB - countA;
            });
            selectedHeavy = heavyList.slice(0, Math.floor(totalMeshCount * 0.3));
        }

        this.heavyMeshes = selectedHeavy;
        this.cullMeshes  = cullList ?? [];

        // Adapt N8AO contact radius to model scale
        if (this.n8aoPass && this.world.scene?.three) {
            const box = new THREE.Box3();
            for (const child of this.world.scene.three.children as THREE.Object3D[]) {
                if (child.name !== 'Prevue-GroundShadowReceiver' && !child.userData.isHelper && !child.userData._isProxyBox) {
                    box.expandByObject(child);
                }
            }
            if (!box.isEmpty()) {
                const sphere = new THREE.Sphere();
                box.getBoundingSphere(sphere);
                const radius = Math.max(sphere.radius, 5);
                const adaptiveRadius = Math.max(1.2, Math.min(30.0, radius * 0.04));
                this.n8aoPass.configuration.aoRadius = adaptiveRadius;
            }
        }

        // ── Defer Box3Helper creation off the critical load path ──────────────────
        if (this.heavyMeshes.length > 0) {
            const schedule = (window as any).requestIdleCallback ||
                ((cb: () => void) => setTimeout(cb, 50));

            schedule(() => {
                // Guard: model may have been unloaded before idle fires
                if (this.heavyMeshes.length === 0 || !this.world.scene?.three) return;

                this.proxyBoxGroup = new THREE.Group();
                this.proxyBoxGroup.name = 'Prevue-Orbit-Proxy-Boxes';
                this.proxyBoxGroup.visible = false;

                // Cap proxy boxes to top 10 heaviest meshes to eliminate vertex loop overhead
                const proxyTargets = this.heavyMeshes.slice(0, 10);

                for (const mesh of proxyTargets) {
                    mesh.updateWorldMatrix(true, false);
                    const geom = mesh.geometry;
                    if (!geom) continue;

                    if (!geom.boundingBox) {
                        geom.computeBoundingBox();
                    }
                    if (!geom.boundingBox) continue;

                    // Use precalculated bounding box transformed by world matrix
                    // Box3Helper avoids scanning all vertices across millions of faces
                    const worldBox = geom.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
                    const boxHelper = new THREE.Box3Helper(worldBox, new THREE.Color(0x71717a));
                    if (boxHelper.material instanceof THREE.LineBasicMaterial) {
                        boxHelper.material.transparent = true;
                        boxHelper.material.opacity = 0.35;
                        boxHelper.material.depthWrite = false;
                    }
                    boxHelper.matrixAutoUpdate = false;
                    boxHelper.visible = false;
                    mesh.userData._proxyBox = boxHelper;
                    this.proxyBoxGroup.add(boxHelper);
                }

                this.world.scene.three.add(this.proxyBoxGroup);
                console.log(`[ViewModeManager] Registered ${this.heavyMeshes.length} heavy meshes and ${this.cullMeshes.length} small meshes for orbit acceleration.`);
            });
        }
    }

    public clearCullableMeshes(): void {
        this.toggleCullableMeshes(true);
        this.clearProxyBoxes();
        this.heavyMeshes = [];
        this.cullMeshes  = [];
    }

    private clearProxyBoxes(): void {
        if (!this.proxyBoxGroup) return;
        if (this.proxyBoxGroup.parent) {
            this.proxyBoxGroup.parent.remove(this.proxyBoxGroup);
        }
        this.proxyBoxGroup.traverse((child: any) => {
            if (child instanceof THREE.LineSegments) {
                child.geometry?.dispose();
                if (Array.isArray(child.material)) {
                    child.material.forEach((m: any) => m.dispose());
                } else if (child.material) {
                    child.material.dispose();
                }
            }
        });
        this.proxyBoxGroup = null;
    }

    private toggleCullableMeshes(visible: boolean): void {
        const hasCullable = this.heavyMeshes.length > 0 || this.cullMeshes.length > 0;
        if (!hasCullable) return;

        if (!visible) {
            // Orbiting started: hide heavy meshes + show proxy boxes (keep selected meshes visible)
            for (const mesh of this.heavyMeshes) {
                if (mesh.userData.isSelected) continue;
                if (mesh.visible) {
                    mesh.userData._wasVisibleBeforeOrbit = true;
                    mesh.visible = false;
                    if (mesh.userData._proxyBox) {
                        mesh.userData._proxyBox.visible = true;
                    }
                }
            }
            // Hide mid-tier cull meshes (no proxy box; keep selected meshes visible)
            for (const mesh of this.cullMeshes) {
                if (mesh.userData.isSelected) continue;
                if (mesh.visible) {
                    mesh.userData._wasVisibleBeforeOrbit = true;
                    mesh.visible = false;
                }
            }
            if (this.proxyBoxGroup) {
                this.proxyBoxGroup.visible = true;
            }
        } else {
            // Orbiting stopped: restore all hidden meshes
            if (this.proxyBoxGroup) {
                this.proxyBoxGroup.visible = false;
            }
            for (const mesh of [...this.heavyMeshes, ...this.cullMeshes]) {
                if (mesh.userData._wasVisibleBeforeOrbit) {
                    mesh.visible = true;
                    delete mesh.userData._wasVisibleBeforeOrbit;
                }
                if (mesh.userData._proxyBox) {
                    mesh.userData._proxyBox.visible = false;
                }
            }
        }
    }

    private fastInteractiveUpdate(interacting: boolean) {
        this.toggleCullableMeshes(!interacting);

        if (this.n8aoPass) {
            this.n8aoPass.configuration.halfRes = interacting;
        }

        if (this.world.renderer?.postproduction) {
            const pp = this.world.renderer.postproduction as any;

            // When interacting, disable heavy postproduction to deliver buttery smooth 60fps orbit/pan
            if (interacting) {
                pp.enabled = false;
            } else {
                pp.enabled = true;
                if (this.n8aoPass) {
                    this.n8aoPass.enabled = this.aoEnabled;
                }
                if (typeof pp.update === 'function') {
                    pp.update();
                }
            }
        }

        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
        }
    }

    private applyTextureState(enableTextures: boolean) {
        if (!this.world.scene?.three) return;

        this.world.scene.three.traverse((child: any) => {
            if (!child.isMesh || !child.material) return;
            if (child.name === 'Prevue-GroundShadowReceiver' || child.material.isShadowMaterial) return;
            if (child.userData.isCadText || child.name?.startsWith('CAD_Text_')) return;

            const materials = Array.isArray(child.material) ? child.material : [child.material];
            materials.forEach((mat: any) => {
                if (!mat.userData) mat.userData = {};
                if (mat.userData.isCadText) return;

                if (!enableTextures) {
                    if (mat.map && mat.userData.savedMap === undefined) {
                        mat.userData.savedMap = mat.map;
                        mat.map = null;
                        mat.needsUpdate = true;
                    }
                } else if (mat.userData.savedMap) {
                    mat.map = mat.userData.savedMap;
                    delete mat.userData.savedMap;
                    mat.needsUpdate = true;
                }
            });
        });
    }

    private applyXRayState(enable: boolean) {
        if (!this.world.scene?.three) return;

        this.world.scene.three.traverse((child: any) => {
            if (!child.isMesh || !child.material) return;
            if (child.name === 'Prevue-GroundShadowReceiver' || child.material.isShadowMaterial) return;
            if (child.userData.isCadText || child.name?.startsWith('CAD_Text_')) return;

            const materials = Array.isArray(child.material) ? child.material : [child.material];
            materials.forEach((mat: any) => {
                if (!mat.userData) mat.userData = {};

                if (enable) {
                    if (mat.userData.xrayOrigState === undefined) {
                        mat.userData.xrayOrigState = {
                            transparent: mat.transparent,
                            opacity: mat.opacity,
                            wireframe: mat.wireframe,
                            depthWrite: mat.depthWrite
                        };
                    }
                    mat.transparent = true;
                    mat.opacity = 0.85;
                    mat.wireframe = true;
                    mat.depthWrite = false;
                    mat.needsUpdate = true;
                } else if (mat.userData.xrayOrigState) {
                    const orig = mat.userData.xrayOrigState;
                    mat.transparent = orig.transparent;
                    mat.opacity = orig.opacity;
                    mat.wireframe = orig.wireframe;
                    mat.depthWrite = orig.depthWrite;
                    mat.needsUpdate = true;
                    delete mat.userData.xrayOrigState;
                }
            });
        });
    }

    private applyArcticState(enable: boolean) {
        if (!this.world.scene?.three) return;

        this.world.scene.three.traverse((child: any) => {
            if (!child.isMesh || !child.material) return;
            if (child.name === 'Prevue-GroundShadowReceiver' || child.material.isShadowMaterial) return;
            if (child.userData.isCadText || child.name?.startsWith('CAD_Text_')) return;

            if (enable) {
                if (!child.userData.arcticOrigMaterial) {
                    child.userData.arcticOrigMaterial = child.material;
                    child.material = this.sharedArcticMaterial;
                }
            } else if (child.userData.arcticOrigMaterial) {
                child.material = child.userData.arcticOrigMaterial;
                delete child.userData.arcticOrigMaterial;
            }
        });
    }


    public get currentCameraMode(): CameraMode {
        if (this._cameraMode === 'FPS') return 'FPS';
        const proj = this.world.camera?.projection?.current;
        return proj === 'Orthographic' ? 'Ortho' : 'Persp';
    }

    public async cycleCameraMode(): Promise<CameraMode> {
        const current = this.currentCameraMode;
        if (current === 'Persp') {
            return this.setCameraMode('Ortho');
        } else if (current === 'Ortho') {
            return this.setCameraMode('FPS');
        } else {
            return this.setCameraMode('Persp');
        }
    }

    public async setCameraMode(mode: CameraMode): Promise<CameraMode> {
        if (!this.world.camera) return mode;

        if (mode === 'Ortho') {
            if (this.world.camera.set) {
                this.world.camera.set('Orbit');
            }
            if (this.world.camera.projection) {
                await this.world.camera.projection.set('Orthographic');
            }
            this._cameraMode = 'Ortho';
        } else if (mode === 'FPS') {
            if (this.world.camera.projection) {
                await this.world.camera.projection.set('Perspective');
            }
            if (this.world.camera.set) {
                this.world.camera.set('FirstPerson');
            }
            this._cameraMode = 'FPS';
        } else {
            // Persp
            if (this.world.camera.set) {
                this.world.camera.set('Orbit');
            }
            if (this.world.camera.projection) {
                await this.world.camera.projection.set('Perspective');
            }
            this._cameraMode = 'Persp';
        }

        this.syncCameraWithPostproduction();
        return this._cameraMode;
    }

    // ponytail: leverage ThatOpenComponents OrthoPerspectiveCamera built-in projection toggle
    public async toggleProjection(): Promise<string> {
        const nextMode = await this.cycleCameraMode();
        return nextMode === 'Ortho' ? 'Orthographic' : 'Perspective';
    }

    public syncCameraWithPostproduction() {
        if (!this.world.renderer || !this.world.renderer.postproduction) return;
        const pp = this.world.renderer.postproduction as any;
        if (typeof pp.updateCamera === 'function') {
            pp.updateCamera();
        }
        const activeCamera = this.world.camera?.three;
        if (activeCamera) {
            if (pp._basePass) pp._basePass.camera = activeCamera;
            if (this.n8aoPass) {
                this.ensureN8AOPass();
                this.n8aoPass.camera = activeCamera;

                const isOrtho = Boolean((activeCamera as any).isOrthographicCamera);
                if (this._lastIsOrtho !== isOrtho) {
                    this._lastIsOrtho = isOrtho;
                    try {
                        const depthType = (this.n8aoPass as any).depthType ?? 0;
                        if (typeof (this.n8aoPass as any).configureAOPass === 'function') {
                            (this.n8aoPass as any).configureAOPass(depthType, isOrtho);
                        }
                        if (typeof (this.n8aoPass as any).configureDenoisePass === 'function') {
                            (this.n8aoPass as any).configureDenoisePass(depthType, isOrtho);
                        }
                        if (typeof (this.n8aoPass as any).configureEffectCompositer === 'function') {
                            (this.n8aoPass as any).configureEffectCompositer(depthType, isOrtho);
                        }
                    } catch (e) {
                        console.warn('[ViewModeManager] N8AO ortho shader recompile note:', e);
                    }
                }

                if (isOrtho) {
                    this.n8aoPass.configuration.aoRadius = 0.75;
                    this.n8aoPass.configuration.distanceFalloff = 0.5;
                    this.n8aoPass.configuration.intensity = Math.min(this.aoIntensity, 2.0);
                } else {
                    this.n8aoPass.configuration.aoRadius = 3.0;
                    this.n8aoPass.configuration.distanceFalloff = 1.0;
                    this.n8aoPass.configuration.intensity = this.aoIntensity;
                }
            }
            if (pp._aoPass) pp._aoPass.camera = activeCamera;
            if (pp._simpleOutlinePass) pp._simpleOutlinePass.camera = activeCamera;
            if (pp._edgeDetectionPass) pp._edgeDetectionPass.camera = activeCamera;
            if (pp._glossPass) pp._glossPass.renderCamera = activeCamera;
        }
        pp.update();
    }

    public get currentProjection(): string {
        return this.currentCameraMode === 'Ortho' ? 'Orthographic' : 'Perspective';
    }
}
