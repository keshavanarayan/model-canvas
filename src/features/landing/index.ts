import type { Feature, FeatureContext } from '../index';
import { LandingManager } from './LandingManager';
import './landing.css';

/**
 * LandingFeature
 * Orchestrates the application landing state, project creation, and URL loading.
 */
export const LandingFeature: Feature = {
    id: 'landing',

    init: (context: FeatureContext) => {
        const { projectManager } = context;

        // Initialize the LandingManager
        new LandingManager(projectManager);

        console.info('[LandingFeature] Initialized.');
    }
};
