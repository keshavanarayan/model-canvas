import guideModalHtml from './guide-modal.html?raw';
import usageGuideHtml from './usage-guide.html?raw';
import { bindModalBackdrop } from '../../shared/DOMUtils';

function mountGuideUI(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (!document.getElementById('modal-guide-overlay')) {
        const overlay = document.createElement('div');
        overlay.id = 'modal-guide-overlay';
        overlay.className = 'guide-overlay hidden';
        overlay.innerHTML = guideModalHtml;
        parent.appendChild(overlay);
    }

    if (!document.getElementById('usage-guide')) {
        const panel = document.createElement('div');
        panel.id = 'usage-guide';
        panel.className = 'guide-panel hidden';
        panel.innerHTML = usageGuideHtml;
        parent.appendChild(panel);
    }
}

/**
 * GuideManager
 * Manages the "Usage Guide" UI element and its instructional content.
 */
export class GuideManager {
    private usageGuide: HTMLElement;
    private guideTitle: HTMLElement;
    private guideContent: HTMLElement;

    private contentMap: Record<string, string> = {
        'Highlight': "Single click on <b>any object</b> to view its properties and metadata.",
        'Sectioning': "Adjust the 3D section box with interactive handles or range sliders to cut the model.",
        'Measurement': "Click <b>two points</b> to measure distance. Toggle <b>Units</b> for conversion.",
        'Commenting': "Click anywhere on the model to leave a review pin. Double click header for fullscreen and PDF export.",
        'Markup': "Draw freehand annotations on 3D geometry. Click <b>Save</b> to store viewpoints.",
        'Clash': "Select source and target layers to detect geometric collisions between disciplines.",
        'Zoom': "Fitting all loaded geometry to the viewport.",
        'View Style': "Cycling through display modes (Textured, Colors Only, Arctic, X-Ray).",
        'Layer Coloring': "Applying Rhino layer colors to all objects."
    };

    private modalOverlay: HTMLElement;
    private modalTitle: HTMLElement;
    private modalDesc: HTMLElement;
    private modalBrandIcon: HTMLImageElement;
    private modalImage: HTMLImageElement;
    private modalCloseBtn: HTMLElement;

    constructor() {
        mountGuideUI();
        this.usageGuide = document.getElementById('usage-guide')!;
        this.guideTitle = document.getElementById('guide-title')!;
        this.guideContent = document.getElementById('guide-content')!;
        this.modalOverlay = document.getElementById('modal-guide-overlay')!;
        this.modalTitle = document.getElementById('guide-modal-title')!;
        this.modalDesc = document.getElementById('guide-modal-description')!;
        this.modalBrandIcon = document.getElementById('guide-modal-brand-icon') as HTMLImageElement;
        this.modalImage = document.getElementById('guide-modal-image') as HTMLImageElement;
        this.modalCloseBtn = document.getElementById('btn-close-guide')!;

        this.initModalListeners();
    }

    private initModalListeners() {
        bindModalBackdrop(this.modalOverlay, () => this.hideModal(), [this.modalCloseBtn]);

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !this.modalOverlay.classList.contains('hidden')) {
                this.hideModal();
            }
        });
    }

    /**
     * Shows a detailed guide for cloud provider setup.
     */
    public showCloudSharedGuide(provider: 'zoho' | 'gdrive' | 'sharepoint' | 'egnyte' | 'dropbox') {
        const guides: Record<string, { title: string, logo: string, desc: string, img?: string }> = {
            'zoho': {
                title: 'Zoho WorkDrive: How to Link',
                logo: '/assets/zoho_logo.png',
                desc: `
                    <ol>
                        <li>Open your 3D model file in <b>Zoho WorkDrive</b>.</li>
                        <li>Click <b>Share</b> &gt; <b>New External Link</b> (or manage existing link).</li>
                        <li>Ensure <b>Allow Download</b> is enabled in the link permissions.</li>
                        <li>Copy the share link or direct download link.</li>
                        <li>Return to Prevue, paste your link into the URL field, and click <b>Load</b>.</li>
                    </ol>
                `,
                img: '/assets/zoho_guide.png'
            },
            'gdrive': {
                title: 'Google Drive: How to Link',
                logo: '/assets/gdrive_logo.png',
                desc: `
                    <ol>
                        <li>Right-click your 3D model file in <b>Google Drive</b> and select <b>Share</b> &gt; <b>Share</b>.</li>
                        <li>Under General access, change from Restricted to <b>Anyone with the link</b>.</li>
                        <li>Ensure the role is set to <b>Viewer</b>.</li>
                        <li>Click <b>Copy link</b>.</li>
                        <li>Return to Prevue, paste your link into the URL field, and click <b>Load</b>.</li>
                    </ol>
                `,
                img: '/assets/gdrive_guide.png'
            },
            'sharepoint': {
                title: 'SharePoint & OneDrive: How to Link',
                logo: '/assets/sharepoint_logo.png',
                desc: `
                    <ol>
                        <li>Open your 3D model file in <b>SharePoint</b> or <b>OneDrive for Business</b>.</li>
                        <li>Click <b>Share</b> in the top command bar.</li>
                        <li>Set access to <b>Anyone with the link can view</b> (or your organization link with download access).</li>
                        <li>Click <b>Copy Link</b>.</li>
                        <li>Return to Prevue, paste your link into the URL field, and click <b>Load</b>.</li>
                    </ol>
                    <p>Prevue automatically resolves SharePoint and OneDrive streaming downloads securely.</p>
                `
            },
            'egnyte': {
                title: 'Egnyte: How to Link',
                logo: '/assets/egnyte_logo.png',
                desc: `
                    <ol>
                        <li>Navigate to your 3D model file in <b>Egnyte</b>.</li>
                        <li>Click <b>Share</b> &gt; <b>Get share link</b>.</li>
                        <li>Ensure permissions allow <b>Downloads</b>.</li>
                        <li>Copy the shared link (e.g. <code>https://yourcompany.egnyte.com/fl/...</code>).</li>
                        <li>Return to Prevue, paste your link into the URL field, and click <b>Load</b>.</li>
                    </ol>
                `
            },
            'dropbox': {
                title: 'Dropbox: How to Link',
                logo: '/assets/dropbox_logo.png',
                desc: `
                    <ol>
                        <li>Right-click your 3D model file in <b>Dropbox</b>.</li>
                        <li>Click <b>Share</b> &gt; <b>Copy link</b> (or create a shareable link).</li>
                        <li>Verify the link permission is set to <b>Anyone with this link can view</b>.</li>
                        <li>Return to Prevue, paste your link into the URL field, and click <b>Load</b>.</li>
                    </ol>
                    <p>Prevue automatically converts Dropbox URLs for direct model streaming.</p>
                `
            }
        };

        const config = guides[provider];
        if (!config) return;

        this.modalTitle.textContent = config.title;
        this.modalDesc.innerHTML = config.desc;

        if (this.modalBrandIcon) {
            this.modalBrandIcon.src = config.logo;
            this.modalBrandIcon.alt = config.title;
            this.modalBrandIcon.classList.remove('hidden');
        }
        
        if (config.img) {
            this.modalImage.src = config.img;
            this.modalImage.classList.remove('hidden');
        } else {
            this.modalImage.classList.add('hidden');
        }

        this.modalOverlay.classList.remove('hidden');
    }

    public hideModal() {
        this.modalOverlay.classList.add('hidden');
    }

    /**
     * Updates the walkthrough guide with tool-specific instructions.
     */
    public update(activeTool: string | null) {
        if (!activeTool) {
            this.usageGuide.classList.add('hidden');
            return;
        }

        this.usageGuide.classList.remove('hidden');
        this.guideTitle.textContent = `Using ${activeTool}`;
        this.guideContent.innerHTML = this.contentMap[activeTool] || "";

        // Auto-hide transient guides
        if (['Zoom', 'View Style', 'Layer Coloring'].includes(activeTool)) {
            setTimeout(() => this.update(null), 3000);
        }
    }
}
