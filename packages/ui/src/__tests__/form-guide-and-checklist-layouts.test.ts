// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChecklistWidget } from '../components/checklist';
import { CHECKLIST_THEMES_CSS, injectChecklistThemes } from '../checklist-themes';
import { createFormGuide } from '../form-guide';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('Checklist modal layout themes', () => {
  it('renders panel header ring & compact pill hooks inside buildPanel()', () => {
    injectChecklistThemes();
    const widget = new ChecklistWidget({
      title: 'Setup',
      position: 'inline',
      theme: 'progress-ring',
      items: [
        { id: 'a', title: 'Step A', completed: true },
        { id: 'b', title: 'Step B' },
      ],
    });
    widget.mount(document.body);

    expect(document.querySelector('.walkloom-checklist__header-ring-text')?.textContent).toBe(
      '50%',
    );
    expect(document.querySelector('.walkloom-checklist__header-pill')?.textContent).toBe('1/2');
    widget.destroy();
  });

  it('defines panel-level styles for numbered, progress-ring, and compact themes', () => {
    expect(CHECKLIST_THEMES_CSS).toContain(
      '[data-checklist-theme="numbered"] .walkloom-checklist__item-check::before',
    );
    expect(CHECKLIST_THEMES_CSS).toContain(
      '[data-checklist-theme="numbered"] .walkloom-checklist__item--completed .walkloom-checklist__item-check',
    );
    expect(CHECKLIST_THEMES_CSS).toContain(
      '[data-checklist-theme="progress-ring"] .walkloom-checklist__header-ring',
    );
    expect(CHECKLIST_THEMES_CSS).toContain(
      '[data-checklist-theme="compact"] .walkloom-checklist__header-pill',
    );
  });
});

describe('createFormGuide', () => {
  it('opens on typing without stealing focus and updates live validation in place', () => {
    document.body.innerHTML = `
      <form id="signup">
        <input id="slug" type="text" />
        <input id="email" type="email" />
        <button id="other" type="button">Outside</button>
      </form>
    `;

    const slug = document.getElementById('slug') as HTMLInputElement;
    const email = document.getElementById('email') as HTMLInputElement;
    const onFieldValid = vi.fn();

    const guide = createFormGuide(
      [
        {
          target: '#slug',
          title: 'Workspace slug',
          content: (v) => `URL: app.walkloom.dev/${v || 'your-team'}`,
          validate: (v) => (v.trim().length >= 3 ? true : 'Type at least 3 characters'),
          validMessage: 'Slug is available',
        },
        {
          target: '#email',
          title: 'Work email',
          content: 'Used only for billing & invites.',
        },
      ],
      { container: document.getElementById('signup')!, onFieldValid },
    );

    // Focus alone does not trigger under default trigger: 'input'
    slug.focus();
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();

    // Typing triggers guide and preserves focus in <input>
    slug.value = 'ab';
    slug.dispatchEvent(new Event('input', { bubbles: true }));
    const tooltip = document.querySelector('.walkloom-tooltip');
    expect(tooltip).not.toBeNull();
    expect(document.activeElement).toBe(slug);
    expect(tooltip?.textContent).toContain('Workspace slug');
    expect(tooltip?.textContent).toContain('app.walkloom.dev/ab');
    expect(tooltip?.textContent).toContain('Type at least 3 characters');
    // Footer with zero buttons is omitted cleanly
    expect(tooltip?.querySelector('.walkloom-tooltip__footer')).toBeNull();
    expect(onFieldValid).not.toHaveBeenCalled();

    // Continuing to type updates existing tooltip in place and marks valid
    slug.value = 'acme';
    slug.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelector('.walkloom-tooltip')?.textContent).toContain('Slug is available');
    expect(onFieldValid).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(slug);

    // Switching to another field and typing updates guide target cleanly
    email.focus();
    email.value = 'a@b.co';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelector('.walkloom-tooltip')?.textContent).toContain('Work email');
    expect(document.activeElement).toBe(email);

    // Blurring to outside element hides guide
    const other = document.getElementById('other') as HTMLButtonElement;
    email.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: other }));
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();

    guide.destroy();
  });

  it('supports trigger: "focus" and destroy()', () => {
    document.body.innerHTML = `<input id="api-key" type="text" />`;
    const input = document.getElementById('api-key') as HTMLInputElement;
    const guide = createFormGuide(
      [{ target: '#api-key', title: 'API key', content: 'Paste your secret token.' }],
      { trigger: 'focus' },
    );

    input.focus();
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(document.querySelector('.walkloom-tooltip')?.textContent).toContain('API key');

    guide.destroy();
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
  });
});
