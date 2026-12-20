export interface KeyboardConfig {
  enabled?: boolean;
  escapeToClose?: boolean;
  arrowNavigation?: boolean;
  tabTrapping?: boolean;
  /** Keys per action; replaces that action's defaults (see `BehaviorConfig.keyboardShortcuts`). */
  shortcuts?: Partial<Record<ShortcutAction, string[]>>;
}

export type KeyboardAction = 'next' | 'prev' | 'close' | 'none';
type ShortcutAction = Exclude<KeyboardAction, 'none'>;

interface Shortcut {
  action: ShortcutAction;
  key: string; // lower-cased KeyboardEvent.key
  code: string | null; // layout-independent fallback for letters/digits
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  shift: boolean | null; // null: don't care (symbols like '?' that need Shift)
}

const DEFAULT_SHORTCUTS: Record<ShortcutAction, string[]> = {
  next: ['ArrowRight', 'ArrowDown'],
  prev: ['ArrowLeft', 'ArrowUp'],
  close: ['Escape'],
};

/** Parses 'Ctrl+Shift+K', 'n', '?', 'Shift++' into a matcher. */
function parseShortcut(action: ShortcutAction, spec: string): Shortcut {
  const parts = spec.split('+');
  // 'Shift++' splits into ['Shift', '', '']: the key itself is '+'.
  const key = (spec.endsWith('+') ? '+' : parts.pop()!).toLowerCase();
  const mods = new Set(parts.map((m) => m.toLowerCase()).filter(Boolean));
  const single = key.length === 1;
  const alnum = /^[a-z0-9]$/.test(key);
  return {
    action,
    key,
    code: alnum ? (/\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : null,
    ctrl: mods.has('ctrl') || mods.has('control'),
    alt: mods.has('alt') || mods.has('option'),
    meta: mods.has('meta') || mods.has('cmd') || mods.has('command'),
    shift: mods.has('shift') ? true : single && !alnum ? null : false,
  };
}

function matches(s: Shortcut, e: KeyboardEvent): boolean {
  if (s.ctrl !== e.ctrlKey || s.alt !== e.altKey || s.meta !== e.metaKey) return false;
  if (s.shift !== null && s.shift !== e.shiftKey) return false;
  // e.code covers non-Latin layouts, where 'n' arrives as e.g. 'т'.
  return e.key.toLowerCase() === s.key || (s.code !== null && e.code === s.code);
}

export interface KeyboardCallbacks {
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

const EDITABLE_INPUT_TYPES = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'range',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && EDITABLE_INPUT_TYPES.has(target.type);
}

export class KeyboardManager {
  private listener: ((e: KeyboardEvent) => void) | null = null;
  private focusTrapCleanup: (() => void) | null = null;
  private shortcuts: Shortcut[] = [];

  constructor(private config: KeyboardConfig = {}) {
    this.compile();
  }

  private compile(): void {
    const { shortcuts = {}, arrowNavigation, escapeToClose } = this.config;
    const enabled: Record<ShortcutAction, boolean> = {
      next: arrowNavigation !== false || shortcuts.next !== undefined,
      prev: arrowNavigation !== false || shortcuts.prev !== undefined,
      close: escapeToClose !== false,
    };
    this.shortcuts = (Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]).flatMap((action) =>
      enabled[action]
        ? (shortcuts[action] ?? DEFAULT_SHORTCUTS[action]).map((k) => parseShortcut(action, k))
        : [],
    );
  }

  attach(callbacks: KeyboardCallbacks): void {
    this.detach();

    this.listener = (e: KeyboardEvent) => {
      const action = this.resolveAction(e);
      if (action === 'none') return;

      e.preventDefault();
      e.stopPropagation();

      switch (action) {
        case 'next':
          callbacks.onNext();
          break;
        case 'prev':
          callbacks.onPrev();
          break;
        case 'close':
          callbacks.onClose();
          break;
      }
    };

    if (typeof document === 'undefined') return;
    document.addEventListener('keydown', this.listener, true);
  }

  detach(): void {
    if (this.listener) {
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', this.listener, true);
      }
      this.listener = null;
    }
    this.releaseFocusTrap();
  }

  trapFocus(container: HTMLElement): void {
    this.releaseFocusTrap();

    const focusableSelector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    const handler = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return;

      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    container.addEventListener('keydown', handler);
    this.focusTrapCleanup = () => {
      container.removeEventListener('keydown', handler);
    };

    const firstFocusable = container.querySelector<HTMLElement>(focusableSelector);
    firstFocusable?.focus();
  }

  releaseFocusTrap(): void {
    this.focusTrapCleanup?.();
    this.focusTrapCleanup = null;
  }

  updateConfig(config: Partial<KeyboardConfig>): void {
    this.config = { ...this.config, ...config };
    this.compile();
  }

  private resolveAction(e: KeyboardEvent): KeyboardAction {
    if (this.config.enabled === false) return 'none';
    // Never hijack IME composition (keyCode 229: Safari fires keydown after compositionend).
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return 'none';
    const shortcut = this.shortcuts.find((s) => matches(s, e));
    if (!shortcut) return 'none';
    // A held key would race through every step.
    if (e.repeat && shortcut.action !== 'close') return 'none';
    // While typing, only Escape may act; every other key belongs to the field.
    if (isEditableTarget(e.target) && shortcut.key !== 'escape') return 'none';
    return shortcut.action;
  }

  destroy(): void {
    this.detach();
  }
}
