import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { eventBus } from '../../shared/EventBus';
import { bindModalBackdrop, showToast } from '../../shared/DOMUtils';
import { ThreePointAligner, type AlignmentResult } from './ThreePointAligner';
import alignmentModalHtml from './alignment-modal.html?raw';
import './layers.css';

export class ModelAlignmentModal {
    private isMounted = false;
    private activeModel: THREE.Object3D | null = null;
    private activeModelKey: string | null = null;
    private currentModels: Map<string, THREE.Object3D> = new Map();

    private world: OBC.World | null = null;
    private container: HTMLElement | null = null;

    // 3D Gizmo
    private gizmo: TransformControls | null = null;
    private gizmoPivot: THREE.Object3D = new THREE.Object3D();
    private lastPivotPos = new THREE.Vector3();
    private lastPivotQuat = new THREE.Quaternion();
    private isGizmoDragging = false;
    private isGizmoVisible = true;
    private activeGizmoMode: 'translate' | 'rotate' = 'translate';
    private gizmoPivotMode: 'center' | 'origin' = 'center';

    // 3-Point Aligner
    private threePointAligner: ThreePointAligner | null = null;
    private lastComputedResult: AlignmentResult | null = null;

    // Initial transform snapshot for Reset
    private initialTransform = {
        position: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        quaternion: new THREE.Quaternion(),
        scale: new THREE.Vector3()
    };

    constructor() {
        eventBus.on('UI_NAVIGATE_HOME', () => this.close(true));
        eventBus.on('PROJECT_UNLOADED', () => this.close(false));
    }

    public ensureMounted(world?: OBC.World, container?: HTMLElement) {
        if (world) this.world = world;
        if (container) this.container = container;

        if (this.isMounted || document.getElementById('model-alignment-overlay')) return;

        const wrapper = document.createElement('div');
        wrapper.innerHTML = alignmentModalHtml;
        const overlay = wrapper.firstElementChild as HTMLElement;
        if (overlay) {
            document.body.appendChild(overlay);
            this.isMounted = true;
            this.bindEvents(overlay);
        }
    }

    private setupGizmo() {
        if (!this.world || this.gizmo) return;

        const camera = this.world.camera?.three as THREE.PerspectiveCamera | THREE.OrthographicCamera | undefined;
        const renderer = this.world.renderer?.three;
        if (!camera || !renderer) return;

        this.gizmo = new TransformControls(camera, renderer.domElement);
        this.gizmo.size = 1.0;
        this.gizmo.space = 'world';
        this.gizmo.enabled = false;

        this.gizmoPivot.name = 'model-alignment-gizmo-pivot';
        this.world.scene.three.add(this.gizmoPivot);

        const helper = this.gizmo.getHelper();
        if (helper) {
            helper.visible = false;
            helper.renderOrder = 9999;
            this.world.scene.three.add(helper);
        }

        this.gizmo.addEventListener('change', () => {
            if (this.activeModel && this.isGizmoDragging) {
                // Apply delta position from pivot to activeModel
                const deltaPos = new THREE.Vector3().subVectors(this.gizmoPivot.position, this.lastPivotPos);
                this.activeModel.position.add(deltaPos);
                this.lastPivotPos.copy(this.gizmoPivot.position);

                // Apply rotation around pivot center
                if (this.activeGizmoMode === 'rotate') {
                    const deltaQuat = new THREE.Quaternion().multiplyQuaternions(
                        this.gizmoPivot.quaternion,
                        this.lastPivotQuat.clone().invert()
                    );

                    const offset = new THREE.Vector3().subVectors(this.activeModel.position, this.gizmoPivot.position);
                    offset.applyQuaternion(deltaQuat);
                    this.activeModel.position.copy(this.gizmoPivot.position).add(offset);

                    this.activeModel.quaternion.premultiply(deltaQuat);
                    this.activeModel.rotation.setFromQuaternion(this.activeModel.quaternion, 'XYZ');
                    this.lastPivotQuat.copy(this.gizmoPivot.quaternion);
                }

                this.activeModel.updateMatrixWorld(true);
                this.syncInputsFromModel();
                this.emitTransformChanged();
            }
        });

        this.gizmo.addEventListener('dragging-changed', (event: any) => {
            this.isGizmoDragging = event.value;
            const controls = (this.world?.camera as any)?.controls;
            if (controls) {
                controls.enabled = !event.value;
            }
            if (event.value) {
                this.lastPivotPos.copy(this.gizmoPivot.position);
                this.lastPivotQuat.copy(this.gizmoPivot.quaternion);
            } else {
                this.updateGizmoPivotLocation();
            }
        });
    }

    private setupThreePointAligner() {
        if (!this.world || !this.container || this.threePointAligner) return;

        this.threePointAligner = new ThreePointAligner(this.world, this.container);

        this.threePointAligner.onPointsUpdated = () => {
            this.updatePointChipsUI();
            this.updateStepIndicatorUI();
        };

        this.threePointAligner.onAlignmentCalculated = (result) => {
            this.lastComputedResult = result;
            const resultCard = document.getElementById('align-result-card');
            const rmseEl = document.getElementById('align-residual-rmse');

            if (result && resultCard && rmseEl) {
                resultCard.classList.remove('hidden');
                const rmseMm = (result.rmse * 1000).toFixed(1);
                rmseEl.textContent = `RMSE: ${result.rmse.toFixed(4)} m (${rmseMm} mm)`;
            } else if (resultCard) {
                resultCard.classList.add('hidden');
            }
        };
    }

    private bindEvents(overlay: HTMLElement) {
        const btnClose = document.getElementById('btn-close-alignment-modal');
        const btnDone = document.getElementById('btn-done-alignment');
        const btnReset = document.getElementById('btn-reset-alignment');

        // Tab buttons
        const btnTabGizmo = document.getElementById('btn-align-tab-gizmo');
        const btnTab3Pt = document.getElementById('btn-align-tab-3pt');
        const tabContentGizmo = document.getElementById('align-tab-content-gizmo');
        const tabContent3Pt = document.getElementById('align-tab-content-3pt');

        if (btnTabGizmo && btnTab3Pt && tabContentGizmo && tabContent3Pt) {
            btnTabGizmo.onclick = () => {
                btnTabGizmo.classList.add('active');
                btnTab3Pt.classList.remove('active');
                tabContentGizmo.classList.remove('hidden');
                tabContent3Pt.classList.add('hidden');
                this.threePointAligner?.stopPicking();
                this.updatePickingButtonState(false);
                if (this.gizmo && this.isGizmoVisible && this.activeModel) {
                    this.gizmo.enabled = true;
                    const helper = this.gizmo.getHelper();
                    if (helper) helper.visible = true;
                }
            };

            btnTab3Pt.onclick = () => {
                btnTab3Pt.classList.add('active');
                btnTabGizmo.classList.remove('active');
                tabContent3Pt.classList.remove('hidden');
                tabContentGizmo.classList.add('hidden');
                if (this.gizmo) {
                    this.gizmo.enabled = false;
                    const helper = this.gizmo.getHelper();
                    if (helper) helper.visible = false;
                }
                this.updateStepIndicatorUI();
            };
        }

        // Gizmo mode buttons
        const btnGizmoMove = document.getElementById('btn-gizmo-mode-translate');
        const btnGizmoRotate = document.getElementById('btn-gizmo-mode-rotate');
        const btnGizmoToggleVis = document.getElementById('btn-gizmo-toggle-vis');
        const gizmoVisText = document.getElementById('align-gizmo-vis-text');
        const btnGizmoPivotCenter = document.getElementById('btn-gizmo-pivot-center');
        const btnGizmoPivotOrigin = document.getElementById('btn-gizmo-pivot-origin');

        if (btnGizmoMove && btnGizmoRotate) {
            btnGizmoMove.onclick = () => {
                this.activeGizmoMode = 'translate';
                btnGizmoMove.className = 'pill-btn primary sm align-gizmo-btn active';
                btnGizmoRotate.className = 'pill-btn secondary sm align-gizmo-btn';
                this.gizmo?.setMode('translate');
            };

            btnGizmoRotate.onclick = () => {
                this.activeGizmoMode = 'rotate';
                btnGizmoRotate.className = 'pill-btn primary sm align-gizmo-btn active';
                btnGizmoMove.className = 'pill-btn secondary sm align-gizmo-btn';
                this.gizmo?.setMode('rotate');
            };
        }

        if (btnGizmoToggleVis && gizmoVisText) {
            btnGizmoToggleVis.onclick = () => {
                this.isGizmoVisible = !this.isGizmoVisible;
                if (this.gizmo) {
                    this.gizmo.enabled = this.isGizmoVisible;
                    const helper = this.gizmo.getHelper();
                    if (helper) helper.visible = this.isGizmoVisible;
                }
                gizmoVisText.textContent = this.isGizmoVisible ? 'Hide Gizmo' : 'Show Gizmo';
                btnGizmoToggleVis.classList.toggle('active', !this.isGizmoVisible);
            };
        }

        if (btnGizmoPivotCenter && btnGizmoPivotOrigin) {
            btnGizmoPivotCenter.onclick = () => {
                this.gizmoPivotMode = 'center';
                this.updateGizmoPivotLocation();
            };

            btnGizmoPivotOrigin.onclick = () => {
                this.gizmoPivotMode = 'origin';
                this.updateGizmoPivotLocation();
            };
        }

        // Coordinate numeric inputs
        const inputX = document.getElementById('align-pos-x') as HTMLInputElement | null;
        const inputY = document.getElementById('align-pos-y') as HTMLInputElement | null;
        const inputZ = document.getElementById('align-pos-z') as HTMLInputElement | null;
        const inputRotZ = document.getElementById('align-rot-z') as HTMLInputElement | null;
        const inputRotX = document.getElementById('align-rot-x') as HTMLInputElement | null;
        const inputRotY = document.getElementById('align-rot-y') as HTMLInputElement | null;
        const inputScale = document.getElementById('align-scale') as HTMLInputElement | null;
        const inputOpacity = document.getElementById('align-opacity') as HTMLInputElement | null;
        const opacityValueEl = document.getElementById('align-opacity-value');

        const updateModelFromInputs = () => {
            if (!this.activeModel) return;
            const x = parseFloat(inputX?.value || '0') || 0;
            const y = parseFloat(inputY?.value || '0') || 0;
            const z = parseFloat(inputZ?.value || '0') || 0;
            const rzDeg = parseFloat(inputRotZ?.value || '0') || 0;
            const rxDeg = parseFloat(inputRotX?.value || '0') || 0;
            const ryDeg = parseFloat(inputRotY?.value || '0') || 0;
            const scaleVal = Math.max(0.001, parseFloat(inputScale?.value || '1') || 1);

            this.activeModel.position.set(x, y, z);
            this.activeModel.rotation.set(
                THREE.MathUtils.degToRad(rxDeg),
                THREE.MathUtils.degToRad(ryDeg),
                THREE.MathUtils.degToRad(rzDeg),
                'XYZ'
            );
            this.activeModel.scale.setScalar(scaleVal);
            this.activeModel.updateMatrixWorld(true);

            this.updateGizmoPivotLocation();
            this.emitTransformChanged();
        };

        [inputX, inputY, inputZ, inputRotZ, inputRotX, inputRotY, inputScale].forEach((input) => {
            input?.addEventListener('input', updateModelFromInputs);
        });

        inputOpacity?.addEventListener('input', () => {
            const pct = Math.max(10, Math.min(100, parseInt(inputOpacity.value || '100', 10) || 100));
            if (opacityValueEl) opacityValueEl.textContent = `${pct}%`;
            this.applyModelOpacity(pct / 100);
        });

        // 3-Point Alignment buttons
        const btnTogglePicking = document.getElementById('btn-toggle-point-picking');
        const btnUndoPoint = document.getElementById('btn-undo-point');
        const btnClearPoints = document.getElementById('btn-clear-points');
        const btnApply3Pt = document.getElementById('btn-apply-3pt-alignment');

        if (btnTogglePicking) {
            btnTogglePicking.onclick = () => {
                if (!this.threePointAligner) return;
                const isNowPicking = !this.threePointAligner.isPicking;
                if (isNowPicking) {
                    this.threePointAligner.startPicking();
                } else {
                    this.threePointAligner.stopPicking();
                }
                this.updatePickingButtonState(isNowPicking);
            };
        }

        if (btnUndoPoint) {
            btnUndoPoint.onclick = () => {
                this.threePointAligner?.undoLastPoint();
            };
        }

        if (btnClearPoints) {
            btnClearPoints.onclick = () => {
                this.threePointAligner?.clearAllPoints();
            };
        }

        if (btnApply3Pt) {
            btnApply3Pt.onclick = () => {
                if (!this.activeModel || !this.lastComputedResult || !this.threePointAligner) return;
                this.threePointAligner.applyComputedTransformToModel(this.activeModel, this.lastComputedResult);
                this.syncInputsFromModel();
                this.updateGizmoPivotLocation();
                this.emitTransformChanged();
                showToast(`3-Point Alignment applied (RMSE: ${(this.lastComputedResult.rmse * 1000).toFixed(1)} mm)`, 'success');
                this.lastComputedResult = null;
                this.updatePickingButtonState(false);
            };
        }

        // Reset button
        if (btnReset) {
            btnReset.onclick = (e) => {
                e.stopPropagation();
                if (this.activeModel) {
                    this.activeModel.position.copy(this.initialTransform.position);
                    this.activeModel.quaternion.copy(this.initialTransform.quaternion);
                    this.activeModel.scale.copy(this.initialTransform.scale);
                    this.activeModel.updateMatrixWorld(true);

                    this.updateGizmoPivotLocation();
                    this.syncInputsFromModel();
                    this.emitTransformChanged();
                }
                this.threePointAligner?.clearAllPoints();
                this.threePointAligner?.stopPicking();
                this.updatePickingButtonState(false);
                showToast('Model alignment reset to initial state.', 'info');
            };
        }

        bindModalBackdrop(overlay, () => this.close(false), [btnClose]);

        if (btnDone) {
            btnDone.onclick = () => {
                this.commitAlignment();
                this.close(false);
            };
        }
    }

    public commitAlignment() {
        if (!this.activeModel) return;
        let targetModelId: string | null = this.activeModelKey;
        if (!targetModelId) {
            for (const [key, val] of this.currentModels.entries()) {
                if (val === this.activeModel) {
                    targetModelId = key;
                    break;
                }
            }
        }

        const x = this.activeModel.position.x;
        const y = this.activeModel.position.y;
        const z = this.activeModel.position.z;
        const rzDeg = THREE.MathUtils.radToDeg(this.activeModel.rotation.z);

        if (targetModelId) {
            eventBus.emit('MODEL_ALIGNMENT_CONFIRMED', {
                modelId: targetModelId,
                position: { x, y, z },
                rotationZ: rzDeg,
                rotation: {
                    x: this.activeModel.rotation.x,
                    y: this.activeModel.rotation.y,
                    z: this.activeModel.rotation.z
                },
                scale: {
                    x: this.activeModel.scale.x,
                    y: this.activeModel.scale.y,
                    z: this.activeModel.scale.z
                }
            });
        }
    }

    public close(commitCurrentAlignment = false) {
        if (commitCurrentAlignment && this.activeModel) {
            this.commitAlignment();
        }
        const overlay = document.getElementById('model-alignment-overlay');
        if (overlay) {
            overlay.classList.add('hidden');
        }
        this.threePointAligner?.stopPicking();
        this.threePointAligner?.clearAllPoints();
        document.querySelectorAll('.align-point-badge').forEach(el => el.remove());
        if (this.gizmo) {
            this.gizmo.detach();
            this.gizmo.enabled = false;
            const helper = this.gizmo.getHelper();
            if (helper) helper.visible = false;
        }
        this.activeModel = null;
        this.activeModelKey = null;
        eventBus.emit('UI_MODAL_CLOSED');
    }

    private emitTransformChanged() {
        if (!this.activeModel) return;
        eventBus.emit('MODEL_TRANSFORM_CHANGED', {
            model: this.activeModel,
            position: {
                x: this.activeModel.position.x,
                y: this.activeModel.position.y,
                z: this.activeModel.position.z
            },
            rotationZ: THREE.MathUtils.radToDeg(this.activeModel.rotation.z),
            rotation: {
                x: this.activeModel.rotation.x,
                y: this.activeModel.rotation.y,
                z: this.activeModel.rotation.z
            }
        });
    }

    private syncInputsFromModel() {
        if (!this.activeModel) return;
        const inputX = document.getElementById('align-pos-x') as HTMLInputElement | null;
        const inputY = document.getElementById('align-pos-y') as HTMLInputElement | null;
        const inputZ = document.getElementById('align-pos-z') as HTMLInputElement | null;
        const inputRotZ = document.getElementById('align-rot-z') as HTMLInputElement | null;
        const inputRotX = document.getElementById('align-rot-x') as HTMLInputElement | null;
        const inputRotY = document.getElementById('align-rot-y') as HTMLInputElement | null;
        const inputScale = document.getElementById('align-scale') as HTMLInputElement | null;
        const inputOpacity = document.getElementById('align-opacity') as HTMLInputElement | null;
        const opacityValueEl = document.getElementById('align-opacity-value');

        if (inputX) inputX.value = this.activeModel.position.x.toFixed(3).replace(/\.?0+$/, '');
        if (inputY) inputY.value = this.activeModel.position.y.toFixed(3).replace(/\.?0+$/, '');
        if (inputZ) inputZ.value = this.activeModel.position.z.toFixed(3).replace(/\.?0+$/, '');

        if (inputRotZ) {
            const rzDeg = THREE.MathUtils.radToDeg(this.activeModel.rotation.z);
            inputRotZ.value = rzDeg.toFixed(2).replace(/\.?0+$/, '');
        }
        if (inputRotX) {
            const rxDeg = THREE.MathUtils.radToDeg(this.activeModel.rotation.x);
            inputRotX.value = rxDeg.toFixed(2).replace(/\.?0+$/, '');
        }
        if (inputRotY) {
            const ryDeg = THREE.MathUtils.radToDeg(this.activeModel.rotation.y);
            inputRotY.value = ryDeg.toFixed(2).replace(/\.?0+$/, '');
        }
        if (inputScale) {
            inputScale.value = this.activeModel.scale.x.toFixed(3).replace(/\.?0+$/, '');
        }
        if (inputOpacity) {
            const pct = Math.round((this.activeModel.userData.__overlayOpacity ?? 1) * 100);
            inputOpacity.value = String(pct);
            if (opacityValueEl) opacityValueEl.textContent = `${pct}%`;
        }
    }

    private applyModelOpacity(opacityFactor: number): void {
        if (!this.activeModel) return;
        this.activeModel.userData.__overlayOpacity = opacityFactor;
        this.activeModel.traverse((obj: THREE.Object3D) => {
            if (obj.name.startsWith('PDF_Vector_Snap_Lines_')) return;
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh || !mesh.material) return;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
                if (mat.userData.__baseOpacity === undefined) {
                    mat.userData.__baseOpacity = mat.opacity;
                    mat.userData.__baseTransparent = mat.transparent;
                }
                mat.opacity = mat.userData.__baseOpacity * opacityFactor;
                mat.transparent = opacityFactor < 1 || Boolean(mat.userData.__baseTransparent);
                mat.needsUpdate = true;
            }
        });
    }

    private updatePickingButtonState(isPicking: boolean) {
        const btn = document.getElementById('btn-toggle-point-picking');
        const text = document.getElementById('picking-btn-text');
        if (btn && text) {
            if (isPicking) {
                btn.className = 'pill-btn secondary sm';
                text.textContent = 'Pause Picking';
            } else {
                btn.className = 'pill-btn primary sm';
                text.textContent = 'Start Picking';
            }
        }
    }

    private updateGizmoPivotLocation() {
        if (!this.activeModel) return;

        const targetPos = new THREE.Vector3();
        if (this.gizmoPivotMode === 'center') {
            const box = new THREE.Box3().setFromObject(this.activeModel);
            if (!box.isEmpty()) {
                box.getCenter(targetPos);
            } else {
                this.activeModel.getWorldPosition(targetPos);
            }
        } else {
            this.activeModel.getWorldPosition(targetPos);
        }

        this.gizmoPivot.position.copy(targetPos);
        this.gizmoPivot.quaternion.copy(this.activeModel.quaternion);
        this.gizmoPivot.scale.set(1, 1, 1);
        this.gizmoPivot.updateMatrixWorld(true);

        this.lastPivotPos.copy(targetPos);
        this.lastPivotQuat.copy(this.activeModel.quaternion);

        this.updateGizmoPivotUI();
    }

    private updateGizmoPivotUI() {
        const btnCenter = document.getElementById('btn-gizmo-pivot-center');
        const btnOrigin = document.getElementById('btn-gizmo-pivot-origin');
        if (btnCenter && btnOrigin) {
            if (this.gizmoPivotMode === 'center') {
                btnCenter.className = 'pill-btn primary sm align-gizmo-btn active';
                btnOrigin.className = 'pill-btn secondary sm align-gizmo-btn';
            } else {
                btnOrigin.className = 'pill-btn primary sm align-gizmo-btn active';
                btnCenter.className = 'pill-btn secondary sm align-gizmo-btn';
            }
        }
    }

    private updateStepIndicatorUI() {
        if (!this.threePointAligner) return;
        const step = this.threePointAligner.activeStep;
        const stepSource = document.getElementById('align-step-source');
        const stepTarget = document.getElementById('align-step-target');
        const instructionText = document.getElementById('align-instruction-text');

        const sCount = this.threePointAligner.sourcePoints.length;
        const tCount = this.threePointAligner.targetPoints.length;

        if (stepSource) {
            stepSource.querySelector('.step-text')!.textContent = `Linked Model Points (${sCount}/3)`;
            stepSource.classList.toggle('active', step === 'source');
            stepSource.classList.toggle('completed', sCount === 3);
        }

        if (stepTarget) {
            stepTarget.querySelector('.step-text')!.textContent = `Parent Model Points (${tCount}/3)`;
            stepTarget.classList.toggle('active', step === 'target');
            stepTarget.classList.toggle('completed', tCount === 3);
        }

        if (instructionText) {
            if (step === 'source') {
                instructionText.innerHTML = `Click point <strong>S${sCount + 1}</strong> on the <strong>Linked Model</strong>. Magnetic vertex snap is active.`;
            } else if (step === 'target') {
                instructionText.innerHTML = `Click corresponding point <strong>T${tCount + 1}</strong> on the <strong>Parent Model</strong>.`;
            } else {
                instructionText.innerHTML = `All 6 points picked. Inspect alignment RMSE and click <strong>Apply Alignment</strong>.`;
            }
        }
    }

    private updatePointChipsUI() {
        if (!this.threePointAligner) return;
        const sourceChipsWrap = document.getElementById('align-source-chips');
        const targetChipsWrap = document.getElementById('align-target-chips');

        if (sourceChipsWrap) {
            sourceChipsWrap.innerHTML = '';
            for (let i = 0; i < 3; i++) {
                const pt = this.threePointAligner.sourcePoints[i];
                const chip = document.createElement('div');
                if (pt) {
                    chip.className = 'align-point-chip filled source';
                    chip.innerHTML = `<span class="chip-label">S${i + 1}</span><span class="chip-coords">${pt.worldPos.x.toFixed(2)}, ${pt.worldPos.y.toFixed(2)}, ${pt.worldPos.z.toFixed(2)}</span>`;
                } else {
                    chip.className = 'align-point-chip empty';
                    chip.innerHTML = `<span>S${i + 1}: Not picked</span>`;
                }
                sourceChipsWrap.appendChild(chip);
            }
        }

        if (targetChipsWrap) {
            targetChipsWrap.innerHTML = '';
            for (let i = 0; i < 3; i++) {
                const pt = this.threePointAligner.targetPoints[i];
                const chip = document.createElement('div');
                if (pt) {
                    chip.className = 'align-point-chip filled target';
                    chip.innerHTML = `<span class="chip-label">T${i + 1}</span><span class="chip-coords">${pt.worldPos.x.toFixed(2)}, ${pt.worldPos.y.toFixed(2)}, ${pt.worldPos.z.toFixed(2)}</span>`;
                } else {
                    chip.className = 'align-point-chip empty';
                    chip.innerHTML = `<span>T${i + 1}: Not picked</span>`;
                }
                targetChipsWrap.appendChild(chip);
            }
        }
    }

    public open(model: THREE.Object3D, currentModels?: Map<string, THREE.Object3D>, modelKey?: string) {
        if (currentModels) this.currentModels = currentModels;

        // Guard: Do not allow parent model to be moved
        const primaryKey = this.currentModels.keys().next().value;
        const isPrimary = (modelKey && modelKey === primaryKey) || this.currentModels.size <= 1;
        if (isPrimary) {
            showToast('The parent model is locked and cannot be moved.', 'warning');
            return;
        }

        this.ensureMounted();
        const overlay = document.getElementById('model-alignment-overlay');
        if (!overlay) return;

        this.setupGizmo();
        this.setupThreePointAligner();

        this.activeModel = model;
        this.activeModelKey = modelKey || null;

        // Snapshot initial transform
        this.initialTransform.position.copy(model.position);
        this.initialTransform.rotation.copy(model.rotation);
        this.initialTransform.quaternion.copy(model.quaternion);
        this.initialTransform.scale.copy(model.scale);

        // Configure 3Point Aligner with current model hierarchy
        this.threePointAligner?.setModels(model, this.currentModels);
        this.threePointAligner?.clearAllPoints();

        const titleSubtitle = document.getElementById('alignment-modal-model-name');
        if (titleSubtitle) {
            titleSubtitle.textContent = model.name || 'Adjust position & rotation';
        }

        this.syncInputsFromModel();

        // Default to Gizmo tab
        const btnTabGizmo = document.getElementById('btn-align-tab-gizmo');
        const btnTab3Pt = document.getElementById('btn-align-tab-3pt');
        const tabContentGizmo = document.getElementById('align-tab-content-gizmo');
        const tabContent3Pt = document.getElementById('align-tab-content-3pt');
        btnTabGizmo?.classList.add('active');
        btnTab3Pt?.classList.remove('active');
        tabContentGizmo?.classList.remove('hidden');
        tabContent3Pt?.classList.add('hidden');

        // Position 3D Gizmo according to selected pivot anchor mode
        this.updateGizmoPivotLocation();

        // Attach stock Three.js 3D Gizmo to the pivot
        if (this.gizmo && this.world) {
            this.gizmo.camera = this.world.camera.three as any;
            this.gizmo.attach(this.gizmoPivot);
            this.gizmo.setMode(this.activeGizmoMode);
            this.gizmo.size = 1.0;
            this.gizmo.enabled = this.isGizmoVisible;

            const helper = this.gizmo.getHelper();
            if (helper) {
                helper.visible = this.isGizmoVisible;
                helper.renderOrder = 9999;
                helper.traverse((c: any) => {
                    if (c.material) {
                        c.material.depthTest = false;
                        c.material.depthWrite = false;
                    }
                });
            }
        }

        this.updateStepIndicatorUI();
        this.updatePointChipsUI();

        overlay.classList.remove('hidden');
    }
}

