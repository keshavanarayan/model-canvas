import { supabase, isSupabaseConfigured } from '../../core/Supabase';
import { getCurrentUser } from '../../core/AuthService';
import type { Project } from '../../shared/Types';
import { bindModalBackdrop, showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import './bug-report.css';

const ATTACHMENTS_BUCKET = 'bug-report-attachments';
const MAX_DESCRIPTION_LENGTH = 5000;

type ReportCategory = 'bug' | 'feature_idea' | 'other';

interface BugReportProject extends Pick<Project, 'id' | 'name' | 'file_url' | 'format'> {}

export class BugReportController {
    private static initialized = false;
    private static world: any = null;
    private static currentProject: BugReportProject | null = null;
    private static previewUrl: string | null = null;
    private static isSubmitting = false;
    private static category: ReportCategory = 'bug';

    public static init(world?: any): void {
        if (world) this.world = world;
        if (this.initialized) return;

        const modal = document.getElementById('modal-bug-report');
        const form = document.getElementById('bug-report-form') as HTMLFormElement | null;
        const screenshotCheckbox = document.getElementById('bug-report-include-screenshot') as HTMLInputElement | null;
        const sendButton = document.getElementById('btn-send-bug-report') as HTMLButtonElement | null;
        const cancelButton = document.getElementById('btn-cancel-bug-report');
        const closeButton = document.getElementById('btn-close-bug-report');
        const prompt = document.getElementById('bug-report-prompt');

        if (!modal || !form || !screenshotCheckbox || !sendButton || !prompt) return;
        this.initialized = true;

        // Single delegated click listener handles both initial and re-rendered #btn-report-problem buttons
        document.addEventListener('click', (event) => {
            const btn = (event.target as HTMLElement | null)?.closest('#btn-report-problem');
            if (btn) {
                event.preventDefault();
                event.stopPropagation();
                document.getElementById('support-dropdown-menu')?.classList.add('hidden');
                document.getElementById('btn-support-toggle')?.setAttribute('aria-expanded', 'false');
                this.hidePrompt();
                this.open();
            }
        });
        document.getElementById('btn-prompt-report-problem')?.addEventListener('click', () => {
            this.hidePrompt();
            this.open();
        });
        document.getElementById('btn-prompt-model-looks-right')?.addEventListener('click', () => this.hidePrompt());
        document.getElementById('btn-close-bug-report-prompt')?.addEventListener('click', () => this.hidePrompt());

        document.querySelectorAll<HTMLButtonElement>('[data-report-category]').forEach((button) => {
            button.addEventListener('click', () => {
                this.setCategory(button.dataset.reportCategory as ReportCategory);
            });
        });

        document.querySelectorAll<HTMLButtonElement>('[data-issue-type]').forEach((button) => {
            button.addEventListener('click', () => {
                const selected = button.getAttribute('aria-pressed') === 'true';
                button.setAttribute('aria-pressed', String(!selected));
            });
        });

        screenshotCheckbox.addEventListener('change', () => {
            if (screenshotCheckbox.checked) {
                this.showScreenshotPreview().catch((error: unknown) => {
                    screenshotCheckbox.checked = false;
                    this.clearScreenshotPreview();
                    this.setStatus(this.errorMessage(error), 'error');
                });
            } else {
                this.clearScreenshotPreview();
            }
        });

        const emailCheckbox = document.getElementById('bug-report-include-email') as HTMLInputElement | null;
        const emailWrap = document.getElementById('bug-report-email-wrap');
        const emailField = document.getElementById('bug-report-email') as HTMLInputElement | null;
        if (emailCheckbox && emailWrap && emailField) {
            emailCheckbox.addEventListener('change', () => {
                if (emailCheckbox.checked) {
                    emailWrap.classList.remove('hidden');
                    emailField.disabled = false;
                    emailField.required = true;
                    emailField.focus();
                } else {
                    emailWrap.classList.add('hidden');
                    emailField.disabled = true;
                    emailField.required = false;
                }
            });
        }

        form.addEventListener('submit', (event) => {
            event.preventDefault();
            this.submit().catch((error: unknown) => {
                this.setStatus(this.errorMessage(error), 'error');
            });
        });

        const close = () => {
            if (!this.isSubmitting) this.close();
        };
        bindModalBackdrop(modal, close, [cancelButton, closeButton]);
        eventBus.on('PROJECT_LOADED', (data: { project?: BugReportProject; incremental?: boolean }) => {
            this.currentProject = data.project || null;
            this.updateModelFileLabel();
            if (!data.incremental && this.currentProject) this.showPromptForFirstOpen(this.currentProject);
        });
        eventBus.on('PROJECT_UNLOADED', () => {
            this.currentProject = null;
            this.updateModelFileLabel();
            this.close();
            this.hidePrompt();
        });
        eventBus.on('UI_NAVIGATE_HOME', () => {
            this.close();
            this.hidePrompt();
        });
    }

    public static open(): void {
        const modal = document.getElementById('modal-bug-report');
        const form = document.getElementById('bug-report-form') as HTMLFormElement | null;
        if (!modal || !form || this.isSubmitting) return;

        form.reset();
        this.category = 'bug';
        this.clearScreenshotPreview();
        this.setStatus('', 'info');
        this.setCategory('bug');
        document.querySelectorAll<HTMLButtonElement>('[data-issue-type]').forEach((button) => {
            button.setAttribute('aria-pressed', 'false');
        });
        this.updateModelFileLabel();
        const modelTitle = document.getElementById('bug-report-model-title');
        if (modelTitle) modelTitle.textContent = this.currentProject ? ` — ${this.currentProject.name}` : '';
        modal.classList.remove('hidden');
        document.getElementById('bug-report-description')?.focus();

        const screenshotCheckbox = document.getElementById('bug-report-include-screenshot') as HTMLInputElement | null;
        if (screenshotCheckbox?.checked) {
            this.showScreenshotPreview().catch(() => {});
        }

        const emailCheckbox = document.getElementById('bug-report-include-email') as HTMLInputElement | null;
        const emailWrap = document.getElementById('bug-report-email-wrap');
        const emailField = document.getElementById('bug-report-email') as HTMLInputElement | null;
        if (emailCheckbox && emailWrap && emailField) {
            emailCheckbox.checked = true;
            emailWrap.classList.remove('hidden');
            emailField.disabled = false;
            emailField.required = true;
            getCurrentUser().then((user) => {
                if (user?.email && emailField && !emailField.value) {
                    emailField.value = user.email;
                }
            }).catch(() => {});
            if (isSupabaseConfigured) {
                supabase.auth.getSession().then(({ data }) => {
                    const email = data?.session?.user?.email;
                    if (email && emailField && !emailField.value) {
                        emailField.value = email;
                    }
                }).catch(() => {});
            }
        }
    }

    private static close(): void {
        document.getElementById('modal-bug-report')?.classList.add('hidden');
        this.clearScreenshotPreview();
        this.updateModelFileLabel();
        eventBus.emit('UI_MODAL_CLOSED');
    }

    private static showPromptForFirstOpen(project: BugReportProject): void {
        const prompt = document.getElementById('bug-report-prompt');
        const title = document.getElementById('bug-report-prompt-title');
        if (!prompt || !title) return;
        prompt.classList.add('hidden');

        const promptKey = this.promptStorageKey(project);
        try {
            if (localStorage.getItem(promptKey)) return;
            localStorage.setItem(promptKey, 'seen');
        } catch (error) {
            console.warn('[BugReportController] Could not persist the first-open prompt state:', error);
        }

        title.textContent = `Does ${project.name} look right?`;
        prompt.classList.remove('hidden');
    }

    private static promptStorageKey(project: BugReportProject): string {
        const projectId = String(project.id || '');
        const identity = projectId.startsWith('local-')
            ? `${project.name.trim().toLowerCase()}|${project.format || ''}`
            : projectId;
        let hash = 2166136261;
        for (let index = 0; index < identity.length; index++) {
            hash ^= identity.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
        return `prevue_bug_report_prompt_seen:${(hash >>> 0).toString(16)}`;
    }

    private static hidePrompt(): void {
        document.getElementById('bug-report-prompt')?.classList.add('hidden');
    }

    private static setCategory(category: ReportCategory): void {
        this.category = category;
        document.querySelectorAll<HTMLButtonElement>('[data-report-category]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.reportCategory === category));
        });
        const issueFieldset = document.getElementById('bug-report-issue-fieldset');
        if (issueFieldset) issueFieldset.hidden = category !== 'bug';
    }

    private static async showScreenshotPreview(): Promise<void> {
        const { blob } = await this.captureScreenshot();
        const image = document.getElementById('bug-report-screenshot-preview') as HTMLImageElement | null;
        const wrapper = document.getElementById('bug-report-screenshot-preview-wrap');
        if (!image || !wrapper) return;

        this.clearScreenshotPreview();
        this.previewUrl = URL.createObjectURL(blob);
        image.src = this.previewUrl;
        wrapper.classList.remove('hidden');
    }

    private static clearScreenshotPreview(): void {
        const image = document.getElementById('bug-report-screenshot-preview') as HTMLImageElement | null;
        const wrapper = document.getElementById('bug-report-screenshot-preview-wrap');
        if (this.previewUrl) {
            URL.revokeObjectURL(this.previewUrl);
            this.previewUrl = null;
        }
        if (image) image.removeAttribute('src');
        wrapper?.classList.add('hidden');
    }

    private static captureScreenshot(): Promise<{ blob: Blob; mimeType: string; extension: string }> {
        const canvas = document.querySelector<HTMLCanvasElement>('#viewer-container canvas');
        if (!canvas) return Promise.reject(new Error('The 3D view is not available for a screenshot.'));

        // Trigger synchronous frame render before capturing canvas buffer
        try {
            if (this.world?.renderer?.three && this.world?.scene?.three && this.world?.camera?.three) {
                this.world.renderer.three.render(this.world.scene.three, this.world.camera.three);
            } else if (typeof this.world?.renderer?.update === 'function') {
                this.world.renderer.update();
            }
        } catch (renderErr) {
            console.warn('[BugReportController] Failed to force render prior to screenshot capture:', renderErr);
        }

        return new Promise((resolve, reject) => {
            // First attempt compressed WebP format (typically 50-80 KB)
            canvas.toBlob((blob) => {
                if (blob && blob.type === 'image/webp') {
                    resolve({ blob, mimeType: 'image/webp', extension: 'webp' });
                    return;
                }
                // Fallback to JPEG at 0.8 quality
                canvas.toBlob((jpgBlob) => {
                    if (jpgBlob) {
                        resolve({ blob: jpgBlob, mimeType: 'image/jpeg', extension: 'jpg' });
                    } else {
                        // Fallback to PNG
                        canvas.toBlob((pngBlob) => {
                            if (pngBlob) {
                                resolve({ blob: pngBlob, mimeType: 'image/png', extension: 'png' });
                            } else {
                                reject(new Error('Could not capture the 3D view. Try again or send the report without a screenshot.'));
                            }
                        }, 'image/png');
                    }
                }, 'image/jpeg', 0.8);
            }, 'image/webp', 0.8);
        });
    }

    private static updateModelFileLabel(): void {
        const label = document.getElementById('bug-report-file-name');
        const includeModelCheckbox = document.getElementById('bug-report-include-model') as HTMLInputElement | null;
        if (!label || !includeModelCheckbox) return;

        if (this.currentProject) {
            label.textContent = `Current model: ${this.currentProject.name}`;
            includeModelCheckbox.disabled = false;
        } else {
            label.textContent = 'No model currently open';
            includeModelCheckbox.disabled = true;
            includeModelCheckbox.checked = false;
        }
    }

    private static diagnostics(): Record<string, unknown> {
        return {
            app: 'Prevue',
            buildMode: import.meta.env.MODE,
            userAgent: navigator.userAgent,
            language: navigator.language,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            screen: { width: window.screen.width, height: window.screen.height }
        };
    }

    private static generateReportId(): string {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
            const rand = Math.floor(Math.random() * 16);
            const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
            return value.toString(16);
        });
    }

    private static async submit(): Promise<void> {
        if (this.isSubmitting) return;

        const form = document.getElementById('bug-report-form') as HTMLFormElement | null;
        const descriptionField = document.getElementById('bug-report-description') as HTMLTextAreaElement | null;
        const emailField = document.getElementById('bug-report-email') as HTMLInputElement | null;
        const screenshotCheckbox = document.getElementById('bug-report-include-screenshot') as HTMLInputElement | null;
        const modelCheckbox = document.getElementById('bug-report-include-model') as HTMLInputElement | null;
        const emailCheckbox = document.getElementById('bug-report-include-email') as HTMLInputElement | null;
        const detailsCheckbox = document.getElementById('bug-report-include-details') as HTMLInputElement | null;
        const sendButton = document.getElementById('btn-send-bug-report') as HTMLButtonElement | null;
        const cancelButton = document.getElementById('btn-cancel-bug-report') as HTMLButtonElement | null;
        const closeButton = document.getElementById('btn-close-bug-report') as HTMLButtonElement | null;
        if (!form || !descriptionField || !emailField || !screenshotCheckbox || !modelCheckbox || !detailsCheckbox || !sendButton) return;
        if (!form.reportValidity()) return;

        const description = descriptionField.value.trim();
        if (!description || description.length > MAX_DESCRIPTION_LENGTH) {
            this.setStatus('Please enter a description (up to 5,000 characters).', 'error');
            descriptionField.focus();
            return;
        }

        this.isSubmitting = true;
        sendButton.disabled = true;
        sendButton.textContent = 'Sending…';
        if (cancelButton) cancelButton.setAttribute('disabled', 'true');
        if (closeButton) closeButton.setAttribute('disabled', 'true');
        this.setStatus('Sending your report…', 'info');

        const uploadedPaths: string[] = [];
        try {
            if (!isSupabaseConfigured) {
                throw new Error('Supabase is not configured. Please set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
            }

            let userId: string | null = null;
            const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
            if (sessionData?.session?.user?.id) {
                userId = sessionData.session.user.id;
            } else {
                const { data: userData, error: authError } = await supabase.auth.getUser();
                if (authError) throw new Error(`Could not verify your account: ${authError.message}`);
                userId = userData?.user?.id || null;
            }

            if (!userId) {
                if (sessionError) throw new Error(`Could not verify your account: ${sessionError.message}`);
                throw new Error('Please sign in before sending a report.');
            }

            const reportId = this.generateReportId();
            let screenshotPath: string | null = null;

            if (screenshotCheckbox.checked) {
                try {
                    const { blob, mimeType, extension } = await this.captureScreenshot();
                    const path = `${userId}/${reportId}/screenshot.${extension}`;
                    const { error: uploadError } = await supabase.storage
                        .from(ATTACHMENTS_BUCKET)
                        .upload(path, blob, {
                            contentType: mimeType,
                            upsert: false
                        });
                    if (uploadError) {
                        console.warn('[BugReportController] Screenshot upload failed:', uploadError.message);
                    } else {
                        screenshotPath = path;
                        uploadedPaths.push(path);
                    }
                } catch (screenshotErr) {
                    console.warn('[BugReportController] Screenshot capture failed:', screenshotErr);
                }
            }

            const includeModelFile = Boolean(modelCheckbox.checked && this.currentProject);
            const { error: insertError } = await supabase.from('bug_reports').insert({
                id: reportId,
                user_id: userId,
                category: this.category,
                issue_types: this.category === 'bug'
                    ? Array.from(document.querySelectorAll<HTMLButtonElement>('[data-issue-type][aria-pressed="true"]'))
                        .map((button) => button.dataset.issueType)
                        .filter((value): value is string => Boolean(value))
                    : [],
                description,
                reply_email: (emailCheckbox && emailCheckbox.checked && emailField.value.trim()) ? emailField.value.trim() : null,
                model_name: this.currentProject?.name || null,
                model_format: this.currentProject?.format || null,
                model_size_bytes: null,
                include_screenshot: Boolean(screenshotPath),
                include_model_file: includeModelFile,
                include_app_details: detailsCheckbox.checked,
                screenshot_path: screenshotPath,
                model_file_path: includeModelFile ? (this.currentProject?.file_url || null) : null,
                app_details: detailsCheckbox.checked ? this.diagnostics() : null
            });
            if (insertError) {
                console.error('[BugReportController] Supabase bug_reports insert failed:', insertError);
                if (insertError.code === 'PGRST205') {
                    throw new Error('Could not save your report: the bug_reports table is missing in Supabase. Run the bug_reports migration in Supabase SQL Editor.');
                }
                throw new Error(`Could not save your report: ${insertError.message}`);
            }

            this.close();
            showToast('Report sent. Thank you for your feedback.', 'success');
        } catch (error) {
            if (uploadedPaths.length > 0) {
                await supabase.storage.from(ATTACHMENTS_BUCKET).remove(uploadedPaths).catch(() => {});
            }
            const message = this.errorMessage(error);
            this.setStatus(message, 'error');
            showToast(message, 'error');
        } finally {
            this.isSubmitting = false;
            sendButton.disabled = false;
            sendButton.textContent = 'Send';
            cancelButton?.removeAttribute('disabled');
            closeButton?.removeAttribute('disabled');
        }
    }

    private static setStatus(message: string, type: 'info' | 'error' | 'success'): void {
        const status = document.getElementById('bug-report-status');
        if (!status) return;
        status.textContent = message;
        status.classList.toggle('hidden', !message);
        status.classList.toggle('is-error', type === 'error');
        status.classList.toggle('is-success', type === 'success');
    }

    private static errorMessage(error: unknown): string {
        return error instanceof Error ? error.message : 'Something went wrong while sending the report. Please try again.';
    }
}
