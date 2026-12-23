import type { Feature, FeatureContext } from '../index';
import { SunController, SunModalController, type SunState } from './SunController';
import { eventBus } from '../../shared/EventBus';
import './sun.css';

export { SunController, SunModalController, type SunState };

/**
 * SunFeature
 * Independent feature managing directional sun lighting, solar calculations,
 * shadow mapping, and the sun controls modal.
 */
export const SunFeature: Feature = {
    id: 'sun',

    init: (context: FeatureContext) => {
        const { world } = context;
        const sunController = new SunController(world);
        const sunModalController = new SunModalController(sunController);

        const unsubProjectLoaded = eventBus.on('PROJECT_LOADED', () => {
            sunController.tagMeshesWithShadows();
        });

        const unsubSunParams = eventBus.on('SUN_SET_PARAMS', (params: any) => {
            if (!params || typeof params !== 'object') return;
            if (typeof params.timeOfDay === 'number') sunController.setTimeOfDay(params.timeOfDay);
            if (typeof params.azimuth === 'number') sunController.setAzimuth(params.azimuth);
            if (typeof params.altitude === 'number') sunController.setAltitude(params.altitude);
            if (typeof params.intensity === 'number') sunController.setIntensity(params.intensity);
            if (typeof params.isSharp === 'boolean') sunController.setSharpShadows(params.isSharp);
        });

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
            sunModalController.close();
        });

        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
            sunModalController.close();
        });

        return () => {
            unsubProjectLoaded();
            unsubSunParams();
            unsubUnload();
            unsubHome();
            sunController.dispose();
            sunModalController.close();
        };
    }
};
