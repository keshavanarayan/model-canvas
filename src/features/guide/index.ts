import { type Feature } from '../index';
import { GuideManager } from './GuideManager';
import { TutorialManager } from './TutorialManager';
import { eventBus } from '../../shared/EventBus';
import { STORAGE_KEYS } from '../../shared/Config';
import './guide.css';

/**
 * GuideFeature
 * Standalone notification area for tool usage instructions and interactive tutorials.
 */
export const GuideFeature: Feature = {
    id: 'guide',

    init: () => {
        const manager = new GuideManager();
        const tutorial = new TutorialManager();

        // Listen for guide update requests
        const unsubGuide = eventBus.on('UPDATE_USAGE_GUIDE', (label: string | null) => {
            manager.update(label);
        });

        // Listen for interactive tutorial requests
        const unsubTutorial = eventBus.on('START_TUTORIAL', () => {
            tutorial.start();
        });

        // Auto-run tutorial on first project load for new users
        const unsubProjectLoaded = eventBus.on('PROJECT_LOADED', () => {
            manager.hideModal();
            const hasSeen = localStorage.getItem(STORAGE_KEYS.TUTORIAL_SEEN);
            if (!hasSeen) {
                // Short delay so viewer camera and scene finish settling
                setTimeout(() => {
                    const stillNotSeen = localStorage.getItem(STORAGE_KEYS.TUTORIAL_SEEN);
                    if (!stillNotSeen && !document.body.classList.contains('is-landing')) {
                        tutorial.start('viewer');
                    }
                }, 1200);
            }
        });

        // Listen for SHOW_CLOUD_GUIDE requests from landing manager or other sources
        const unsubShowCloudGuide = eventBus.on('SHOW_CLOUD_GUIDE', (provider: any) => {
            if (provider) {
                manager.showCloudSharedGuide(provider);
            }
        });

        // Attach delegated listener for landing page cloud guides
        const onDocumentClick = (e: MouseEvent) => {
            const target = (e.target as HTMLElement).closest('button');
            if (!target) return;
            if (target.id === 'btn-guide-zoho') {
                manager.showCloudSharedGuide('zoho');
            } else if (target.id === 'btn-guide-gdrive') {
                manager.showCloudSharedGuide('gdrive');
            } else if (target.id === 'btn-guide-sharepoint') {
                manager.showCloudSharedGuide('sharepoint');
            } else if (target.id === 'btn-guide-egnyte') {
                manager.showCloudSharedGuide('egnyte');
            } else if (target.id === 'btn-guide-dropbox') {
                manager.showCloudSharedGuide('dropbox');
            }
        };
        document.addEventListener('click', onDocumentClick);

        // Stop tutorial and clear guide on home navigation or unload
        const handleHomeOrUnload = () => {
            tutorial.stop();
            manager.update(null);
            manager.hideModal();
        };
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', handleHomeOrUnload);
        const unsubUnload = eventBus.on('PROJECT_UNLOADED', handleHomeOrUnload);

        // Cleanup
        return () => {
            document.removeEventListener('click', onDocumentClick);
            unsubGuide();
            unsubTutorial();
            unsubProjectLoaded();
            unsubShowCloudGuide();
            unsubHome();
            unsubUnload();
            tutorial.stop();
        };
    }
};
