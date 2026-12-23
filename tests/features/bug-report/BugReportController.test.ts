import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../../src/core/Supabase';
import { eventBus } from '../../../src/shared/EventBus';
import { showToast } from '../../../src/shared/DOMUtils';
import bugReportModalHtml from '../../../src/features/bug-report/bug-report-modal.html?raw';
import bugReportPromptHtml from '../../../src/features/bug-report/bug-report-prompt.html?raw';
import { BugReportController } from '../../../src/features/bug-report/BugReportController';

function mountSupportFormDom() {
  document.body.innerHTML = `
    <div id="support-dropdown-wrap">
      <button id="btn-support-toggle" aria-expanded="true">Support</button>
      <div id="support-dropdown-menu">
        <button type="button" id="btn-report-problem">Report a Problem</button>
      </div>
    </div>
    ${bugReportModalHtml}
    ${bugReportPromptHtml}
  `;
}

describe('BugReportController (Support Form -> Supabase)', () => {
  beforeEach(() => {
    (BugReportController as any).initialized = false;
    (BugReportController as any).currentProject = null;
    (BugReportController as any).isSubmitting = false;
    (BugReportController as any).category = 'bug';
    mountSupportFormDom();
    BugReportController.init();
  });

  it('opens the support form once, closes the support dropdown, and submits payload to Supabase bug_reports', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(supabase.from).mockReturnValue({ insert: insertMock } as any);

    eventBus.emit('PROJECT_LOADED', {
      project: {
        id: 'proj-123',
        name: 'Tower.3dm',
        file_url: 'https://drive.google.com/file/d/abc/view',
        format: '3dm',
      },
      incremental: true,
    });

    const openSpy = vi.spyOn(BugReportController, 'open');
    document.getElementById('btn-report-problem')!.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById('support-dropdown-menu')!.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('modal-bug-report')!.classList.contains('hidden')).toBe(false);

    // Select an issue chip and enter description + email
    const chip = document.querySelector<HTMLButtonElement>('[data-issue-type="Objects missing"]')!;
    chip.click();

    const description = document.getElementById('bug-report-description') as HTMLTextAreaElement;
    description.value = 'Missing roof slabs on Level 3';

    const email = document.getElementById('bug-report-email') as HTMLInputElement;
    email.value = 'architect@firm.com';

    const detailsCheckbox = document.getElementById('bug-report-include-details') as HTMLInputElement;
    detailsCheckbox.checked = true;

    const form = document.getElementById('bug-report-form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(insertMock).toHaveBeenCalledTimes(1);
    });

    expect(supabase.from).toHaveBeenCalledWith('bug_reports');
    const payload = insertMock.mock.calls[0][0];
    expect(payload).toMatchObject({
      user_id: 'test-user-id',
      category: 'bug',
      issue_types: ['Objects missing'],
      description: 'Missing roof slabs on Level 3',
      reply_email: 'architect@firm.com',
      model_name: 'Tower.3dm',
      model_format: '3dm',
      include_screenshot: false,
      include_model_file: false,
      model_file_path: null,
      include_app_details: true,
    });
    expect(payload.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(payload.app_details).toMatchObject({ app: 'Prevue' });
    expect(showToast).toHaveBeenCalledWith('Report sent. Thank you for your feedback.', 'success');
    expect(document.getElementById('modal-bug-report')!.classList.contains('hidden')).toBe(true);
  });

  it('includes model_file_path only when model consent checkbox is checked', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(supabase.from).mockReturnValue({ insert: insertMock } as any);

    eventBus.emit('PROJECT_LOADED', {
      project: {
        id: 'proj-456',
        name: 'Bridge.ifc',
        file_url: 'https://drive.google.com/file/d/xyz/view',
        format: 'ifc',
      },
      incremental: true,
    });

    BugReportController.open();
    (document.getElementById('bug-report-description') as HTMLTextAreaElement).value = 'Alignment offset';
    (document.getElementById('bug-report-email') as HTMLInputElement).value = 'user@firm.com';
    (document.getElementById('bug-report-include-model') as HTMLInputElement).checked = true;

    document.getElementById('bug-report-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(insertMock).toHaveBeenCalledTimes(1);
    });

    expect(insertMock.mock.calls[0][0]).toMatchObject({
      include_model_file: true,
      model_file_path: 'https://drive.google.com/file/d/xyz/view',
    });
  });

  it('shows a clear error message when Supabase insert fails', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: { message: 'new row violates row-level security policy' } });
    vi.mocked(supabase.from).mockReturnValue({ insert: insertMock } as any);

    BugReportController.open();
    (document.getElementById('bug-report-description') as HTMLTextAreaElement).value = 'Something broke';
    (document.getElementById('bug-report-email') as HTMLInputElement).value = 'user@firm.com';

    document.getElementById('bug-report-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      const status = document.getElementById('bug-report-status')!;
      expect(status.textContent).toContain('Could not save your report');
      expect(status.classList.contains('is-error')).toBe(true);
    });
  });
});
