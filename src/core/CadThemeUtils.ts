import * as THREE from 'three';

/**
 * Updates adaptive CAD line and text colors across loaded DWG/DXF models
 * so dark/light themes keep clear foreground contrast.
 */
export function applyCadLineThemeToModels(models: Iterable<THREE.Object3D>, isDark?: boolean): void {
    const dark = isDark !== undefined
        ? isDark
        : (typeof document !== 'undefined'
            ? document.body.classList.contains('is-dark-mode') ||
              document.documentElement.getAttribute('data-theme') === 'dark' ||
              localStorage.getItem('prevue_theme') === 'dark'
            : false);

    for (const model of models) {
        const format = (model.userData?.format || '').toLowerCase();
        if (!format.includes('dwg') && !format.includes('dxf')) continue;

        model.traverse((child: any) => {
            const isLine = child instanceof THREE.LineSegments;
            const isText = child instanceof THREE.Mesh && (child.name?.startsWith('CAD_Text_') || child.geometry instanceof THREE.PlaneGeometry);
            if (!isLine && !isText) return;

            const mat = child.material as (THREE.LineBasicMaterial | THREE.MeshBasicMaterial);
            if (!mat || !mat.color) return;

            if (child.userData.origCadColor === undefined) {
                child.userData.origCadColor = mat.color.getHex();
            }

            const isAdaptive = child.userData.isAdaptiveCadColor ?? (
                child.userData.origCadColor === 0xe4e4e7 ||
                child.userData.origCadColor === 0x18181b ||
                child.userData.origCadColor === 0xffffff ||
                child.userData.origCadColor === 0x000000
            );

            if (isAdaptive) {
                child.userData.isAdaptiveCadColor = true;
                mat.color.setHex(dark ? 0xe4e4e7 : 0x18181b);
                mat.needsUpdate = true;
            } else if (child.userData.aciColor === 2 || child.userData.origCadColor === 0xffff00 || child.userData.origCadColor === 0xd97706) {
                mat.color.setHex(dark ? 0xffff00 : 0xd97706);
                mat.needsUpdate = true;
            } else if (child.userData.aciColor === 4 || child.userData.origCadColor === 0x00ffff || child.userData.origCadColor === 0x0284c7) {
                mat.color.setHex(dark ? 0x00ffff : 0x0284c7);
                mat.needsUpdate = true;
            }
        });
    }
}
