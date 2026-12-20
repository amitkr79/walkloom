/**
 * Live form validation / error rescue watcher (`@walkloom/ai/rescue`).
 *
 * Watches native HTML5 `invalid` events, `aria-invalid="true"` attribute
 * flips, and alert/error elements — strictly client-side with zero API calls —
 * and surfaces human-readable fix hints (plus optional `guideId` links).
 * Never modifies form values or auto-submits.
 */

export interface FormErrorRule {
  id: string;
  /** Matches error text or field name/label. */
  pattern: string | RegExp;
  /** Actionable plain-English fix hint. */
  hint: string;
  /** Optional WalkLoom intent/tour ID to launch for full walkthrough help. */
  guideId?: string;
  severity?: 'info' | 'warning' | 'error';
}

export interface FormErrorOffer {
  field: Element | null;
  fieldLabel: string;
  message: string;
  hint: string;
  ruleId?: string;
  guideId?: string;
  severity: 'info' | 'warning' | 'error';
  dismiss(): void;
}

export interface FormErrorRescueOptions {
  /** Author-defined error pattern rules (checked before native fallback). */
  rules?: readonly FormErrorRule[];
  /** Called whenever a fresh form/validation error is detected. */
  onOffer: (offer: FormErrorOffer) => void;
  /** Root container to observe (default `document`). */
  root?: Document | HTMLElement;
  /** Extra selector for custom alert/error nodes (default `'[role="alert"], [data-tour-error]'`). */
  errorSelector?: string;
  /** Suppress duplicate offers for the same field+message within this window (default `3000` ms). */
  cooldownMs?: number;
}

export interface FormErrorRescueHandle {
  stop(): void;
}

function getFieldLabel(el: Element | null): string {
  if (!el) return 'Form';
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) return aria.trim();
  const id = el.getAttribute('id');
  if (id && typeof document !== 'undefined') {
    const label = document.querySelector(`label[for="${CSS.escape ? CSS.escape(id) : id}"]`);
    if (label?.textContent?.trim()) return label.textContent.trim();
  }
  const name = el.getAttribute('name');
  if (name?.trim()) return name.trim();
  return el.tagName.toLowerCase();
}

function isPrivateNode(el: Element | null): boolean {
  return Boolean(el?.closest?.('[data-tour-private], [data-tour-redact]'));
}

function matchRule(
  rules: readonly FormErrorRule[],
  message: string,
  fieldLabel: string,
): FormErrorRule | undefined {
  const hay = `${fieldLabel} ${message}`;
  const lower = hay.toLowerCase();
  for (const rule of rules) {
    if (typeof rule.pattern === 'string') {
      if (lower.includes(rule.pattern.toLowerCase())) return rule;
    } else if (rule.pattern.test(hay)) {
      return rule;
    }
  }
  return undefined;
}

function resolveAriaErrorMessage(el: Element): string {
  const describedBy = el.getAttribute('aria-describedby');
  if (describedBy && typeof document !== 'undefined') {
    const texts = describedBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean);
    if (texts.length > 0) return texts.join(' ');
  }
  const msg = (el as HTMLInputElement).validationMessage;
  return msg?.trim() || 'Please check this field.';
}

/**
 * Watches form errors and emits proactive, zero-API-call fix offers.
 * Safely returns a no-op handle when `document` is unavailable (SSR / RN).
 */
export function attachFormErrorRescue(options: FormErrorRescueOptions): FormErrorRescueHandle {
  const {
    rules = [],
    onOffer,
    errorSelector = '[role="alert"], [data-tour-error]',
    cooldownMs = 3000,
  } = options;

  const root = options.root ?? (typeof document !== 'undefined' ? document : null);
  if (!root) {
    return { stop: () => {} };
  }

  const recent = new Map<string, number>();
  const dismissed = new Set<string>();

  const emitOffer = (field: Element | null, rawMessage: string) => {
    if (isPrivateNode(field)) return;
    const message = rawMessage.trim();
    if (!message) return;

    const fieldLabel = getFieldLabel(field);
    const key = `${fieldLabel}::${message}`;
    if (dismissed.has(key)) return;

    const now = Date.now();
    const last = recent.get(key) ?? 0;
    if (now - last < cooldownMs) return;
    recent.set(key, now);

    const rule = matchRule(rules, message, fieldLabel);
    onOffer({
      field,
      fieldLabel,
      message,
      hint: rule?.hint ?? message,
      ...(rule?.id ? { ruleId: rule.id } : {}),
      ...(rule?.guideId ? { guideId: rule.guideId } : {}),
      severity: rule?.severity ?? 'error',
      dismiss: () => {
        dismissed.add(key);
      },
    });
  };

  const onInvalid = (event: Event) => {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    emitOffer(target, target.validationMessage || 'Invalid value.');
  };

  root.addEventListener('invalid', onInvalid, true);

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined') {
    const observeRoot = root === document ? document.body : (root as HTMLElement);
    if (observeRoot) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'attributes' && m.attributeName === 'aria-invalid') {
            const el = m.target as Element;
            if (el.getAttribute('aria-invalid') === 'true') {
              emitOffer(el, resolveAriaErrorMessage(el));
            }
          } else if (m.type === 'childList') {
            for (const node of m.addedNodes) {
              if (node.nodeType !== 1) continue;
              const el = node as Element;
              if (el.matches?.(errorSelector) && el.textContent?.trim()) {
                emitOffer(el, el.textContent.trim());
              }
              const nested = el.querySelectorAll?.(errorSelector);
              if (nested) {
                for (const alertEl of nested) {
                  if (alertEl.textContent?.trim()) emitOffer(alertEl, alertEl.textContent.trim());
                }
              }
            }
          }
        }
      });

      observer.observe(observeRoot, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-invalid'],
      });
    }
  }

  return {
    stop() {
      root.removeEventListener('invalid', onInvalid, true);
      observer?.disconnect();
      observer = null;
    },
  };
}
