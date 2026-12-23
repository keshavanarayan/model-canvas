import * as THREE from 'three';
import { eventBus } from '../../shared/EventBus';
import sunControlsModalHtml from './sun-controls-modal.html?raw';

export interface SunState {
    timeOfDay: number; // 6.0 to 18.0 (hours)
    azimuth: number;   // 0 to 360 (degrees, North=0, East=90, South=180, West=270)
    altitude: number;  // 5 to 85 (degrees)
    isSharp: boolean;  // true = PCFShadowMap (sharp), false = PCFSoftShadowMap (soft)
    enabled: boolean;
    intensity: number; // 0 to 3
}

/**
 * SunController
 * Manages directional sun light, sharp architectural shadow mapping, and solar angles.
 * Adheres strictly to the AEC Z-Up coordinate convention (+Z Up, +Y North, +X East).
 */
export class SunController {
    private world: any;
    private sunLight: THREE.DirectionalLight;
    private hemiLight: THREE.HemisphereLight;
    private ambientLight: THREE.AmbientLight;
    private groundPlane: THREE.Mesh | null = null;

    private shadowOpacity = 1.0;


    private state: SunState = {
        timeOfDay: 14.0,   // 2:00 PM
        azimuth: 215.0,    // Afternoon southwest sun
        altitude: 48.0,    // 48 degrees elevation
        isSharp: true,     // Crisp architectural shadows
        enabled: false,    // Synced with ViewMode shadows toggle
        intensity: 2.8
    };

    private targetCenter = new THREE.Vector3(0, 0, 0);
    private sceneRadius = 50;

    constructor(world: any) {
        this.world = world;

        // 1. Create Sun Directional Light
        this.sunLight = new THREE.DirectionalLight(0xfff8ee, this.state.enabled ? this.state.intensity : 1.6);
        this.sunLight.name = 'Prevue-SunLight';
        this.sunLight.castShadow = this.state.enabled;

        // Architectural shadow quality (4096 on desktop for sharp edges)
        this.sunLight.shadow.mapSize.width = 4096;
        this.sunLight.shadow.mapSize.height = 4096;
        this.sunLight.shadow.radius = 0.35;
        this.sunLight.shadow.bias = -0.0002;
        this.sunLight.shadow.normalBias = 0.004;

        // 2. Create architectural Z-Up hemisphere sky model (+Z Up)
        this.hemiLight = new THREE.HemisphereLight(0xf1f5f9, 0xd4d4d8, 0.50);
        this.hemiLight.name = 'Prevue-SunHemi';
        this.hemiLight.position.set(0, 0, 1); // +Z is Up in AEC standard

        // 3. Create subtle baseline ambient fill light
        this.ambientLight = new THREE.AmbientLight(0xe4e8f0, 0.35);
        this.ambientLight.name = 'Prevue-SunAmbient';

        // Add to scene
        if (typeof this.world?.scene?.three?.add === 'function') {
            this.world.scene.three.add(this.sunLight);
            this.world.scene.three.add(this.sunLight.target);
            this.world.scene.three.add(this.hemiLight);
            this.world.scene.three.add(this.ambientLight);
        }

        this.configureRenderer();
        this.updateSunPosition();
        this.initEventListeners();
    }

    private configureRenderer() {
        const renderer = this.world?.renderer?.three as THREE.WebGLRenderer | undefined;
        if (renderer) {
            if (renderer.shadowMap) {
                renderer.shadowMap.enabled = true;
                renderer.shadowMap.type = this.state.isSharp ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
            }
            if ('toneMapping' in renderer) {
                renderer.toneMapping = THREE.ACESFilmicToneMapping;
                renderer.toneMappingExposure = 1.05;
            }
        }
    }

    private initEventListeners() {
        // Synchronize with ViewModeManager shadows toggle
        eventBus.on('SHADOWS_CHANGED', (data: { enabled: boolean }) => {
            this.setShadowsEnabled(data.enabled);
        });

        // Dynamic shadow transparency slider
        eventBus.on('SHADOWS_OPACITY_CHANGED', (data: { opacity: number }) => {
            this.shadowOpacity = Math.max(0, Math.min(1, data.opacity / 100));
            this.updateShadowOpacity();
            this.requestRender();
        });

        eventBus.on('VIEW_MODE_CHANGED', () => {
            if (this.state.enabled) {
                this.tagMeshesWithShadows();
                this.requestRender();
            }
        });

        // On project load: calculate bounds and tag meshes for shadows
        eventBus.on('PROJECT_LOADED', () => {
            const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 200));
            schedule(() => {
                this.syncDefaultSceneLights(this.state.enabled);
                this.updateSceneBounds();
                this.tagMeshesWithShadows();
                if (this.groundPlane) {
                    this.groundPlane.visible = this.state.enabled;
                }
                if (this.state.enabled) {
                    this.requestRender();
                }
            });
        });

        eventBus.on('PROJECT_UNLOADED', () => {
            if (this.groundPlane && this.world?.scene?.three) {
                this.world.scene.three.remove(this.groundPlane);
                this.groundPlane = null;
            }
        });
    }

    public setShadowsEnabled(enabled: boolean) {
        this.state.enabled = enabled;
        this.sunLight.castShadow = enabled;
        this.syncDefaultSceneLights(enabled);
        if (this.groundPlane) {
            this.groundPlane.visible = enabled;
        }

        if (enabled) {
            this.sunLight.intensity = this.state.intensity;
            this.tagMeshesWithShadows();
            this.updateSceneBounds();
            this.updateShadowOpacity();
            this.updateSunPosition();
        } else {
            this.sunLight.intensity = 1.6;
            this.hemiLight.intensity = 0.50;
            this.ambientLight.intensity = 0.35;
        }

        this.requestRender();
        this.emitChange();
    }

    public setTimeOfDay(hours: number) {
        this.state.timeOfDay = Math.max(6.0, Math.min(18.0, hours));

        // Map 6:00 - 18:00 to realistic solar arc
        // 6:00 -> 90 deg (East), 12:00 -> 180 deg (South), 18:00 -> 270 deg (West)
        const progress = (this.state.timeOfDay - 6.0) / 12.0; // 0.0 to 1.0
        this.state.azimuth = 90.0 + progress * 180.0;

        // Altitude: sine curve peaking at 65 deg at noon, 10 deg at dawn/dusk
        this.state.altitude = 10.0 + Math.sin(progress * Math.PI) * 55.0;

        // Adjust color temperature based on time of day
        const activeSunIntensity = this.state.enabled ? this.state.intensity : 1.6;
        if (progress < 0.15 || progress > 0.85) {
            this.sunLight.color.setHex(0xffba77); // Golden dawn/sunset
            this.sunLight.intensity = activeSunIntensity * 0.8;
            this.hemiLight.color.setHex(0xfde68a); // Amber dawn/dusk sky
            this.hemiLight.groundColor.setHex(0x78716c); // Darker dusk ground
        } else {
            this.sunLight.color.setHex(0xfff8ee); // Crisp daylight
            this.sunLight.intensity = activeSunIntensity;
            this.hemiLight.color.setHex(0xf1f5f9); // Cool architectural sky
            this.hemiLight.groundColor.setHex(0xd4d4d8); // Neutral warm bounce
        }
        if (this.state.enabled) {
            this.updateShadowOpacity();
        }

        this.updateSunPosition();
        this.emitChange();
    }

    public setAzimuth(degrees: number) {
        this.state.azimuth = (degrees % 360 + 360) % 360;
        this.updateSunPosition();
        this.emitChange();
    }

    public setAltitude(degrees: number) {
        this.state.altitude = Math.max(5.0, Math.min(85.0, degrees));
        this.updateSunPosition();
        this.emitChange();
    }

    public setSharpShadows(sharp: boolean) {
        this.state.isSharp = sharp;
        const renderer = this.world?.renderer?.three as THREE.WebGLRenderer | undefined;
        if (renderer && renderer.shadowMap) {
            renderer.shadowMap.type = sharp ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
            renderer.shadowMap.needsUpdate = true;
        }

        const targetSize = sharp ? 4096 : 2048;
        if (this.sunLight.shadow.mapSize.width !== targetSize || this.sunLight.shadow.mapSize.height !== targetSize) {
            this.sunLight.shadow.mapSize.set(targetSize, targetSize);
            if (this.sunLight.shadow.map) {
                this.sunLight.shadow.map.dispose();
                this.sunLight.shadow.map = null;
            }
        }

        if (sharp) {
            this.sunLight.shadow.radius = 0.35;
            this.sunLight.shadow.bias = -0.0002;
            this.sunLight.shadow.normalBias = Math.max(0.004, this.sceneRadius * 0.00012);
        } else {
            this.sunLight.shadow.radius = 3.0;
            this.sunLight.shadow.bias = -0.00025;
            this.sunLight.shadow.normalBias = Math.max(0.012, this.sceneRadius * 0.0003);
        }

        this.requestRender();
        this.emitChange();
    }

    public setIntensity(intensity: number) {
        this.state.intensity = Math.max(0.2, Math.min(3.0, intensity));
        this.sunLight.intensity = this.state.intensity;
        this.hemiLight.intensity = Math.max(0.15, this.state.intensity * 0.35);
        this.ambientLight.intensity = Math.max(0.08, this.state.intensity * 0.12);
        this.emitChange();
    }

    public getState(): Readonly<SunState> {
        return { ...this.state };
    }

    /**
     * Calculates the 3D position vector in the AEC Z-Up system:
     * +Z Up, +Y North, +X East
     */
    private updateSunPosition() {
        const radAz = (this.state.azimuth * Math.PI) / 180.0;
        const radAlt = (this.state.altitude * Math.PI) / 180.0;

        const cosAlt = Math.cos(radAlt);
        const sinAlt = Math.sin(radAlt);
        const sinAz = Math.sin(radAz);
        const cosAz = Math.cos(radAz);

        // Unit vector pointing towards the sun:
        // +X East = cos(alt) * sin(az)
        // +Y North = cos(alt) * cos(az)
        // +Z Up = sin(alt)
        const dirX = cosAlt * sinAz;
        const dirY = cosAlt * cosAz;
        const dirZ = sinAlt;

        const dist = Math.max(this.sceneRadius * 3.5, 50);
        this.sunLight.position.set(
            this.targetCenter.x + dirX * dist,
            this.targetCenter.y + dirY * dist,
            this.targetCenter.z + dirZ * dist
        );

        this.sunLight.updateMatrixWorld();
        this.sunLight.target.position.copy(this.targetCenter);
        this.sunLight.target.updateMatrixWorld();

        this.requestRender();
    }

    private requestRender() {
        const renderer = this.world?.renderer?.three as THREE.WebGLRenderer | undefined;
        if (renderer && renderer.shadowMap) {
            renderer.shadowMap.enabled = true;
            renderer.shadowMap.needsUpdate = true;
        }
        if (this.world?.renderer) {
            this.world.renderer.needsUpdate = true;
            if (this.world.renderer.postproduction?.enabled && typeof this.world.renderer.postproduction.update === 'function') {
                this.world.renderer.postproduction.update();
            }
        }
    }

    private isHelperObject(obj: THREE.Object3D): boolean {
        let cur: THREE.Object3D | null = obj;
        while (cur) {
            if (
                cur === this.groundPlane ||
                cur.userData?._isProxyBox ||
                cur.userData?.isHelper ||
                cur.userData?.isGizmo ||
                cur.userData?.isGridBubble ||
                cur.userData?.isGridLine ||
                cur.name === 'Prevue-GroundShadowReceiver' ||
                cur.name === 'BVH_ClippedFills' ||
                cur.name === 'BVH_ClippedEdges'
            ) {
                return true;
            }
            cur = cur.parent;
        }
        return false;
    }

    /**
     * Automatically sizes the orthographic shadow camera and ground receiver to fit the model.
     */
    public updateSceneBounds() {
        const scene = this.world?.scene?.three as THREE.Scene | undefined;
        if (!scene || typeof scene.traverse !== 'function') return;

        const box = new THREE.Box3();
        scene.traverse((obj) => {
            if ((obj instanceof THREE.Mesh || (obj as any).isMesh) && obj.visible && !this.isHelperObject(obj)) {
                const meshBox = new THREE.Box3().setFromObject(obj);
                if (!meshBox.isEmpty() && Number.isFinite(meshBox.min.x)) {
                    box.union(meshBox);
                }
            }
        });

        if (box.isEmpty() || !Number.isFinite(box.min.x)) return;

        box.getCenter(this.targetCenter);
        const size = box.getSize(new THREE.Vector3());
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);
        const radius = Math.max(sphere.radius, size.x / 2, size.y / 2, size.z / 2, 5);
        this.sceneRadius = radius;

        // Configure tight shadow camera frustum around model
        const d = radius * 1.15;
        const cam = this.sunLight.shadow.camera;
        cam.left = -d;
        cam.right = d;
        cam.top = d;
        cam.bottom = -d;

        const sunDist = Math.max(radius * 3.5, 50);
        cam.near = Math.max(0.5, sunDist - radius * 2.0);
        cam.far = sunDist + radius * 2.0;
        cam.updateProjectionMatrix();

        // Adaptive shadow bias based on scene scale for sharp contact shadows without acne
        this.sunLight.shadow.normalBias = this.state.isSharp
            ? Math.max(0.004, radius * 0.00012)
            : Math.max(0.012, radius * 0.0003);
        this.sunLight.shadow.bias = this.state.isSharp ? -0.0002 : -0.00025;

        // Update / create ground shadow receiver plane at the model's base elevation
        this.ensureGroundShadowPlane(box.min.z, radius * 6.0);

        this.updateSunPosition();
    }

    /**
     * Mutes unshadowed default scene lights (from SimpleScene.setup) while sun shadows are active
     * so mesh-to-mesh shadows are not washed out, and restores them when shadows are disabled.
     */
    private syncDefaultSceneLights(shadowsActive: boolean) {
        const scene = this.world?.scene?.three as THREE.Scene | undefined;
        if (!scene || typeof scene.traverse !== 'function') return;

        scene.traverse((child) => {
            if (
                child instanceof THREE.Light &&
                child !== this.sunLight &&
                child !== this.hemiLight &&
                child !== this.ambientLight
            ) {
                if (child.userData._prevueOrigIntensity === undefined) {
                    child.userData._prevueOrigIntensity = child.intensity;
                    child.userData._prevueOrigVisible = child.visible;
                }
                child.intensity = shadowsActive ? 0 : child.userData._prevueOrigIntensity;
                child.visible = shadowsActive ? false : child.userData._prevueOrigVisible;
            }
        });
    }

    private updateShadowOpacity() {
        if (this.groundPlane) {
            (this.groundPlane.material as THREE.ShadowMaterial).opacity = 0.38 * this.shadowOpacity;
        }
        if (this.hemiLight) {
            this.hemiLight.intensity = 0.28 + (1 - this.shadowOpacity) * 0.45;
        }
        if (this.ambientLight) {
            this.ambientLight.intensity = 0.08 + (1 - this.shadowOpacity) * 0.45;
        }
    }

    private ensureGroundShadowPlane(baseZ: number, size: number) {
        const scene = this.world?.scene?.three as THREE.Scene | undefined;
        if (!scene) return;

        if (!this.groundPlane) {
            const geo = new THREE.PlaneGeometry(size, size);
            const mat = new THREE.ShadowMaterial({ opacity: 0.35 * this.shadowOpacity });
            this.groundPlane = new THREE.Mesh(geo, mat);
            this.groundPlane.name = 'Prevue-GroundShadowReceiver';
            this.groundPlane.userData.isHelper = true;
            this.groundPlane.receiveShadow = true;
            this.groundPlane.visible = this.state.enabled;
            scene.add(this.groundPlane);
        } else {
            this.groundPlane.geometry.dispose();
            this.groundPlane.geometry = new THREE.PlaneGeometry(size, size);
            (this.groundPlane.material as THREE.ShadowMaterial).opacity = 0.35 * this.shadowOpacity;
        }

        // Align plane parallel to XY plane (ground in Z-up system)
        this.groundPlane.position.set(this.targetCenter.x, this.targetCenter.y, baseZ - 0.05);
        this.groundPlane.updateMatrixWorld();
    }

    /**
     * Ensures mesh geometry has non-zero vertex normals for Three.js shadowmap_vertex.
     * Meshes without a normal attribute (e.g., flat-shaded Revit GLB) produce normalize(vec3(0)) = NaN
     * in shadow coordinate calculation, causing getShadow() to fail the frustum test and skip shadows.
     */
    private ensureValidShadowNormals(geom: THREE.BufferGeometry | undefined): boolean {
        if (!geom || geom.userData?._prevueShadowNormalsReady) return false;
        const pos = geom.getAttribute('position');
        if (!pos || pos.count === 0) return false;

        let modified = false;
        let normalAttr = geom.getAttribute('normal');
        if (!normalAttr || normalAttr.count !== pos.count) {
            geom.computeVertexNormals();
            normalAttr = geom.getAttribute('normal');
            modified = true;
        }

        if (normalAttr) {
            let fixedZero = false;
            if (!(normalAttr as any).isInterleavedBufferAttribute && normalAttr.array instanceof Float32Array) {
                const arr = normalAttr.array;
                for (let i = 0; i < arr.length; i += 3) {
                    const nx = arr[i], ny = arr[i + 1], nz = arr[i + 2];
                    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx * nx + ny * ny + nz * nz) < 1e-10) {
                        arr[i] = 0;
                        arr[i + 1] = 0;
                        arr[i + 2] = 1;
                        fixedZero = true;
                    }
                }
            } else {
                for (let i = 0; i < normalAttr.count; i++) {
                    const nx = normalAttr.getX(i), ny = normalAttr.getY(i), nz = normalAttr.getZ(i);
                    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx * nx + ny * ny + nz * nz) < 1e-10) {
                        normalAttr.setXYZ(i, 0, 0, 1);
                        fixedZero = true;
                    }
                }
            }
            if (fixedZero) {
                normalAttr.needsUpdate = true;
                modified = true;
            }
        }

        if (!geom.userData) geom.userData = {};
        geom.userData._prevueShadowNormalsReady = true;
        return modified;
    }

    /**
     * Tags scene meshes to cast and receive shadows.
     * Prevents transparent and spatial meshes from casting solid black shadows.
     */
    public tagMeshesWithShadows() {
        const scene = this.world?.scene?.three as THREE.Scene | undefined;
        if (!scene || typeof scene.traverse !== 'function') return;

        scene.traverse((obj) => {
            if ((obj instanceof THREE.Mesh || (obj as any).isMesh) && !this.isHelperObject(obj)) {
                const mesh = obj as THREE.Mesh;
                const normalsUpdated = this.ensureValidShadowNormals(mesh.geometry);
                mesh.receiveShadow = true;

                let isTransparent = false;
                if (mesh.material) {
                    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                    for (const m of mats) {
                        if (m && ((m.transparent && m.opacity < 0.9) || m.opacity < 0.85 || (m as any).transmission > 0)) {
                            isTransparent = true;
                            break;
                        }
                    }
                }

                const isSpatialOrVoid = Boolean(
                    mesh.name?.toLowerCase().includes('space') ||
                    mesh.name?.toLowerCase().includes('opening') ||
                    mesh.userData?.ifcType === 'IfcSpace' ||
                    mesh.userData?.ifcType === 'IfcOpeningElement' ||
                    mesh.userData?.isSpatial
                );

                mesh.castShadow = !isTransparent && !isSpatialOrVoid;

                if (mesh.material) {
                    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                    mats.forEach((m: any) => {
                        if (m) {
                            // DoubleSide shadow depth ensures single-sided / open AEC geometry casts shadows onto adjacent meshes.
                            if (m.shadowSide !== THREE.DoubleSide || normalsUpdated) {
                                m.shadowSide = THREE.DoubleSide;
                                m.needsUpdate = true;
                            }
                        }
                    });
                }
            }
        });
    }

    private emitChange() {
        eventBus.emit('SUN_SETTINGS_CHANGED', {
            timeOfDay: this.state.timeOfDay,
            azimuth: this.state.azimuth,
            altitude: this.state.altitude,
            isSharp: this.state.isSharp,
            enabled: this.state.enabled
        });
    }

    public dispose() {
        if (this.groundPlane && typeof this.world?.scene?.three?.remove === 'function') {
            this.world.scene.three.remove(this.groundPlane);
            this.groundPlane.geometry.dispose();
            (this.groundPlane.material as THREE.Material).dispose();
            this.groundPlane = null;
        }

        if (typeof this.world?.scene?.three?.remove === 'function') {
            this.world.scene.three.remove(this.sunLight);
            this.world.scene.three.remove(this.sunLight.target);
            this.world.scene.three.remove(this.ambientLight);
            this.world.scene.three.remove(this.hemiLight);
        }
    }
}

/**
 * SunModalController
 * Manages user interactions with the Sun & Shadows controls modal.
 */
export class SunModalController {
    private sunController: SunController;
    private modal: HTMLElement | null = null;

    private sliderTime: HTMLInputElement | null = null;
    private displayTime: HTMLElement | null = null;

    private sliderAzimuth: HTMLInputElement | null = null;
    private displayAzimuth: HTMLElement | null = null;

    private sliderAltitude: HTMLInputElement | null = null;
    private displayAltitude: HTMLElement | null = null;

    private btnSharp: HTMLElement | null = null;
    private btnSoft: HTMLElement | null = null;

    constructor(sunController: SunController) {
        this.sunController = sunController;
        this.initDOM();
        this.bindEvents();
    }

    private initDOM() {
        if (!document.getElementById('modal-sun-controls')) {
            const temp = document.createElement('div');
            temp.innerHTML = sunControlsModalHtml;
            if (temp.firstElementChild) {
                document.body.appendChild(temp.firstElementChild);
            }
        }
        this.modal = document.getElementById('modal-sun-controls');
        this.sliderTime = document.getElementById('sun-time-slider') as HTMLInputElement | null;
        this.displayTime = document.getElementById('sun-time-display');

        this.sliderAzimuth = document.getElementById('sun-azimuth-slider') as HTMLInputElement | null;
        this.displayAzimuth = document.getElementById('sun-azimuth-display');

        this.sliderAltitude = document.getElementById('sun-altitude-slider') as HTMLInputElement | null;
        this.displayAltitude = document.getElementById('sun-altitude-display');

        this.btnSharp = document.getElementById('btn-shadow-sharp');
        this.btnSoft = document.getElementById('btn-shadow-soft');
    }

    private bindEvents() {
        // Non-modal panel: allow viewport interaction while open; dismiss via Close/Done or Escape
        document.getElementById('btn-close-sun-modal')?.addEventListener('click', () => this.close());
        document.getElementById('btn-done-sun')?.addEventListener('click', () => this.close());
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', (e: KeyboardEvent) => {
                if (e.key === 'Escape' && this.isOpen()) {
                    this.close();
                }
            });
        }

        eventBus.on('UI_NAVIGATE_HOME', () => this.close());
        eventBus.on('PROJECT_UNLOADED', () => this.close());

        // Time slider
        if (this.sliderTime) {
            this.sliderTime.addEventListener('input', () => {
                const hours = parseFloat(this.sliderTime!.value);
                this.sunController.setTimeOfDay(hours);
                this.syncUIFromState();
            });
        }

        // Azimuth slider
        if (this.sliderAzimuth) {
            this.sliderAzimuth.addEventListener('input', () => {
                const az = parseFloat(this.sliderAzimuth!.value);
                this.sunController.setAzimuth(az);
                this.syncUIFromState();
            });
        }

        // Altitude slider
        if (this.sliderAltitude) {
            this.sliderAltitude.addEventListener('input', () => {
                const alt = parseFloat(this.sliderAltitude!.value);
                this.sunController.setAltitude(alt);
                this.syncUIFromState();
            });
        }

        // Preset buttons
        const presetBtns = document.querySelectorAll('.sun-preset-btn');
        presetBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const targetTime = parseFloat((btn as HTMLElement).dataset.time || '12.0');
                this.sunController.setTimeOfDay(targetTime);
                this.syncUIFromState();
            });
        });

        // Sharp / Soft shadow toggles
        if (this.btnSharp) {
            this.btnSharp.addEventListener('click', () => {
                this.sunController.setSharpShadows(true);
                this.updateStyleButtons(true);
            });
        }

        if (this.btnSoft) {
            this.btnSoft.addEventListener('click', () => {
                this.sunController.setSharpShadows(false);
                this.updateStyleButtons(false);
            });
        }

        // Reset to default
        document.getElementById('btn-reset-sun')?.addEventListener('click', () => {
            this.sunController.setSharpShadows(true);
            this.sunController.setTimeOfDay(14.0);
            this.syncUIFromState();
        });

        // EventBus listener
        eventBus.on('SUN_PANEL_TOGGLE', () => {
            if (this.isOpen()) {
                this.close();
            } else {
                this.open();
            }
        });
    }

    public open() {
        if (!this.modal) this.initDOM();
        if (this.modal) {
            this.syncUIFromState();
            this.modal.classList.remove('hidden');
        }
    }

    public close() {
        if (this.modal && !this.modal.classList.contains('hidden')) {
            this.modal.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        }
    }

    public isOpen(): boolean {
        return this.modal ? !this.modal.classList.contains('hidden') : false;
    }

    private syncUIFromState() {
        const state = this.sunController.getState();

        // Format time
        const hour = Math.floor(state.timeOfDay);
        const mins = Math.round((state.timeOfDay - hour) * 60);
        const formattedTime = `${hour.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
        const ampm = hour >= 12 ? 'PM' : 'AM';
        const display12 = `${(hour % 12 || 12)}:${mins.toString().padStart(2, '0')} ${ampm}`;

        if (this.sliderTime) this.sliderTime.value = state.timeOfDay.toString();
        if (this.displayTime) this.displayTime.textContent = `${formattedTime} (${display12})`;

        // Azimuth & Compass
        const az = Math.round(state.azimuth);
        const compass = this.getCompassDirection(az);
        if (this.sliderAzimuth) this.sliderAzimuth.value = az.toString();
        if (this.displayAzimuth) this.displayAzimuth.textContent = `${az}° (${compass})`;

        // Altitude
        const alt = Math.round(state.altitude);
        if (this.sliderAltitude) this.sliderAltitude.value = alt.toString();
        if (this.displayAltitude) this.displayAltitude.textContent = `${alt}°`;

        // Update style buttons
        this.updateStyleButtons(state.isSharp);

        // Update preset active state
        document.querySelectorAll('.sun-preset-btn').forEach(btn => {
            const t = parseFloat((btn as HTMLElement).dataset.time || '0');
            const isActive = Math.abs(t - state.timeOfDay) < 0.3;
            btn.classList.toggle('active', isActive);
        });
    }

    private updateStyleButtons(isSharp: boolean) {
        if (this.btnSharp) {
            this.btnSharp.classList.toggle('primary', isSharp);
            this.btnSharp.classList.toggle('secondary', !isSharp);
            this.btnSharp.classList.toggle('active', isSharp);
        }
        if (this.btnSoft) {
            this.btnSoft.classList.toggle('primary', !isSharp);
            this.btnSoft.classList.toggle('secondary', isSharp);
            this.btnSoft.classList.toggle('active', !isSharp);
        }
    }

    private getCompassDirection(deg: number): string {
        const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        const index = Math.round(((deg % 360) / 45)) % 8;
        return directions[index];
    }
}
