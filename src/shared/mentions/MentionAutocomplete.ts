import { escapeHTML } from '../Utilities';

export interface CollaboratorInfo {
    name: string;
    email: string;
    handle: string;
    color: string;
    initials: string;
}

export interface IssueMentionInfo {
    id: string;
    index: number;
    title: string;
    priority?: string;
    author?: string;
}

/**
 * Attaches a reusable @mention autocomplete menu to a textarea.
 * When user types '@', a menu displays listing members and review issues.
 */
export class MentionAutocomplete {
    private textarea: HTMLTextAreaElement;
    private menuEl: HTMLElement;
    private collaborators: CollaboratorInfo[] = [];
    private issues: IssueMentionInfo[] = [];
    private activeIndex = 0;
    private isOpen = false;
    private mentionStartIdx = -1;

    constructor(textarea: HTMLTextAreaElement, container?: HTMLElement) {
        this.textarea = textarea;

        this.menuEl = document.createElement('div');
        this.menuEl.className = 'mention-autocomplete-menu hidden';

        const parent = container || textarea.parentElement || document.body;
        parent.classList.add('mention-relative-container');
        parent.appendChild(this.menuEl);

        this.initEvents();
    }

    public setCollaborators(collaborators: CollaboratorInfo[]): void {
        this.collaborators = collaborators;
    }

    public setIssues(issues: IssueMentionInfo[]): void {
        this.issues = issues;
    }

    private initEvents(): void {
        this.textarea.addEventListener('input', () => this.handleInput());
        this.textarea.addEventListener('keydown', (e) => this.handleKeyDown(e));

        document.addEventListener('click', (e) => {
            if (!this.isOpen) return;
            if (!this.menuEl.contains(e.target as Node) && e.target !== this.textarea) {
                this.close();
            }
        });
    }

    private handleInput(): void {
        const val = this.textarea.value;
        const cursor = this.textarea.selectionStart || 0;

        // Find '@' before the cursor
        const textBeforeCursor = val.slice(0, cursor);
        const lastAtIdx = textBeforeCursor.lastIndexOf('@');

        if (lastAtIdx === -1) {
            this.close();
            return;
        }

        // Only trigger if '@' is at start of line or preceded by whitespace
        if (lastAtIdx > 0 && !/\s/.test(val[lastAtIdx - 1])) {
            this.close();
            return;
        }

        const query = textBeforeCursor.slice(lastAtIdx + 1);

        // If there is whitespace after '@', close menu
        if (/[\s\n]/.test(query)) {
            this.close();
            return;
        }

        this.mentionStartIdx = lastAtIdx;
        this.renderMenu(query.toLowerCase());
    }

    private handleKeyDown(e: KeyboardEvent): void {
        if (!this.isOpen) return;

        const items = this.menuEl.querySelectorAll<HTMLElement>('.mention-menu-item');
        if (items.length === 0) {
            if (e.key === 'Escape') {
                e.preventDefault();
                this.close();
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.activeIndex = (this.activeIndex + 1) % items.length;
            this.updateActiveHighlight(items);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.activeIndex = (this.activeIndex - 1 + items.length) % items.length;
            this.updateActiveHighlight(items);
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            const activeItem = items[this.activeIndex];
            if (activeItem) {
                const rep = activeItem.dataset.replacement;
                if (rep) this.insertMention(rep);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.close();
        }
    }

    private renderMenu(filter: string): void {
        const cleanFilter = filter.trim().toLowerCase();

        const matchedCollaborators = this.collaborators.filter(c =>
            c.name.toLowerCase().includes(cleanFilter) ||
            c.email.toLowerCase().includes(cleanFilter) ||
            c.handle.toLowerCase().includes(cleanFilter)
        );

        const matchedIssues = this.issues.filter(issue => {
            if (!cleanFilter) return true;
            const searchIndex = `#${issue.index}`;
            return issue.title.toLowerCase().includes(cleanFilter) ||
                   String(issue.index).includes(cleanFilter) ||
                   searchIndex.includes(cleanFilter) ||
                   (issue.priority && issue.priority.toLowerCase().includes(cleanFilter));
        });

        this.menuEl.innerHTML = '';
        this.activeIndex = 0;

        if (matchedCollaborators.length === 0 && matchedIssues.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'mention-menu-empty';
            emptyEl.textContent = 'No matching members or issues';
            this.menuEl.appendChild(emptyEl);
            this.menuEl.classList.remove('hidden');
            this.isOpen = true;
            return;
        }

        let itemIndex = 0;

        // 1. Render Issue Matches
        if (matchedIssues.length > 0) {
            const header = document.createElement('div');
            header.className = 'mention-menu-header';
            header.textContent = 'Issues & Review Notes';
            this.menuEl.appendChild(header);

            matchedIssues.slice(0, 10).forEach(issue => {
                const item = document.createElement('div');
                item.className = 'mention-menu-item mention-item-issue';
                if (itemIndex === 0) item.classList.add('active');
                itemIndex++;

                const priorityClass = (issue.priority || 'medium').toLowerCase();
                item.innerHTML = `
                    <div class="mention-issue-badge">#${issue.index}</div>
                    <div class="mention-info">
                        <div class="mention-title-row">
                            <span class="mention-name">${escapeHTML(issue.title)}</span>
                            <span class="mention-issue-priority ${priorityClass}">${escapeHTML(priorityClass)}</span>
                        </div>
                        <span class="mention-email">${escapeHTML(issue.author || 'Review Note')}</span>
                    </div>
                `;

                item.dataset.replacement = `@[#${issue.index}: ${issue.title}](issue:${issue.id}) `;

                item.onclick = (e) => {
                    e.stopPropagation();
                    this.insertMention(item.dataset.replacement!);
                };

                this.menuEl.appendChild(item);
            });
        }

        // 2. Render Collaborator Matches
        if (matchedCollaborators.length > 0) {
            const header = document.createElement('div');
            header.className = 'mention-menu-header';
            header.textContent = 'Project Members';
            this.menuEl.appendChild(header);

            matchedCollaborators.slice(0, 10).forEach(c => {
                const item = document.createElement('div');
                item.className = 'mention-menu-item mention-item-user';
                if (itemIndex === 0) item.classList.add('active');
                itemIndex++;

                item.innerHTML = `
                    <div class="mention-avatar">${escapeHTML(c.initials)}</div>
                    <div class="mention-info">
                        <span class="mention-name">${escapeHTML(c.name)}</span>
                        <span class="mention-email">${escapeHTML(c.email)}</span>
                    </div>
                `;
                const avatarEl = item.querySelector('.mention-avatar') as HTMLElement | null;
                if (avatarEl && c.color) {
                    avatarEl.style.setProperty('--user-color', c.color);
                }

                item.dataset.replacement = `@${c.handle} `;

                item.onclick = (e) => {
                    e.stopPropagation();
                    this.insertMention(item.dataset.replacement!);
                };

                this.menuEl.appendChild(item);
            });
        }

        this.menuEl.classList.remove('hidden');
        this.isOpen = true;
    }

    private updateActiveHighlight(items: NodeListOf<HTMLElement>): void {
        items.forEach((item, idx) => {
            item.classList.toggle('active', idx === this.activeIndex);
        });
        const active = items[this.activeIndex];
        active?.scrollIntoView({ block: 'nearest' });
    }

    private insertMention(replacementText: string): void {
        if (this.mentionStartIdx === -1) return;

        const val = this.textarea.value;
        const cursor = this.textarea.selectionStart || 0;

        const before = val.slice(0, this.mentionStartIdx);
        const after = val.slice(cursor);

        this.textarea.value = before + replacementText + after;

        const newCursorPos = before.length + replacementText.length;
        this.textarea.setSelectionRange(newCursorPos, newCursorPos);
        this.textarea.focus();

        this.textarea.dispatchEvent(new Event('input', { bubbles: true }));
        this.close();
    }

    public close(): void {
        this.menuEl.classList.add('hidden');
        this.menuEl.innerHTML = '';
        this.isOpen = false;
        this.mentionStartIdx = -1;
    }
}

/**
 * Formats @mentions and issue references in text as interactive highlight badges.
 */
export function formatMentions(text: string): string {
    if (!text) return '';
    let safe = escapeHTML(text);

    // Format Issue References: @[#1: Title](issue:uuid)
    safe = safe.replace(/@\[#(\d+):\s*([^\]]+)\]\(issue:([a-zA-Z0-9_\-]+)\)/g, (_match, index, title, id) => {
        return `<span class="chat-issue-tag" data-issue-id="${id}" data-issue-index="${index}" role="button" tabindex="0" title="Click to view issue in 3D"><svg class="issue-tag-hash-icon" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line></svg>#${index} ${title}</span>`;
    });

    // Format loose Issue References: @#1
    safe = safe.replace(/@#(\d+)\b/g, (_match, index) => {
        return `<span class="chat-issue-tag" data-issue-index="${index}" role="button" tabindex="0" title="Click to view issue in 3D"><svg class="issue-tag-hash-icon" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line></svg>#${index}</span>`;
    });

    // Format User Mentions: @username
    safe = safe.replace(/@([a-zA-Z0-9_\.\-]+)/g, '<span class="chat-mention-tag">@$1</span>');

    return safe;
}
