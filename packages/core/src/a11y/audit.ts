export interface A11yIssue {
  severity: 'error' | 'warning' | 'info';
  rule: string;
  message: string;
  element?: string;
  suggestion: string;
}

export interface A11yAuditConfig {
  checkContrast: boolean;
  checkFocusable: boolean;
  checkAriaLabels: boolean;
  checkKeyboardNav: boolean;
  checkReducedMotion: boolean;
  checkScreenReader: boolean;
}

const DEFAULT_CONFIG: A11yAuditConfig = {
  checkContrast: true,
  checkFocusable: true,
  checkAriaLabels: true,
  checkKeyboardNav: true,
  checkReducedMotion: true,
  checkScreenReader: true,
};

interface StepLike {
  target?: string;
  title?: string;
  content?: string;
  type?: string;
}

export class A11yAuditor {
  private config: A11yAuditConfig;

  constructor(config?: Partial<A11yAuditConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  auditStep(step: StepLike): A11yIssue[] {
    const issues: A11yIssue[] = [];

    if (!step.title && !step.content) {
      issues.push({
        severity: 'error',
        rule: 'step-content',
        message: 'Step has no title or content.',
        suggestion: 'Add a title or content so users understand the step purpose.',
      });
    }

    if (step.title) {
      if (step.title.length > 80) {
        issues.push({
          severity: 'warning',
          rule: 'title-length',
          message: `Step title is ${step.title.length} characters. Titles over 80 characters may be hard to read.`,
          suggestion: 'Shorten the title and move details to the content field.',
        });
      }
      if (step.title.length < 3) {
        issues.push({
          severity: 'warning',
          rule: 'title-length',
          message: 'Step title is very short and may not be descriptive enough.',
          suggestion: 'Use a descriptive title that explains what this step is about.',
        });
      }
    }

    if (step.target && typeof document !== 'undefined') {
      try {
        const el = document.querySelector(step.target);
        if (!el) {
          issues.push({
            severity: 'error',
            rule: 'target-exists',
            message: `Target element "${step.target}" not found in the DOM.`,
            element: step.target,
            suggestion: 'Verify the selector is correct and the element exists when the tour runs.',
          });
        } else {
          issues.push(...this.auditTargetElement(el, step.target));
        }
      } catch {
        issues.push({
          severity: 'error',
          rule: 'target-selector',
          message: `Invalid CSS selector: "${step.target}".`,
          element: step.target,
          suggestion: 'Fix the CSS selector syntax.',
        });
      }
    }

    return issues;
  }

  auditTour(steps: StepLike[]): A11yIssue[] {
    const issues: A11yIssue[] = [];

    if (steps.length > 15) {
      issues.push({
        severity: 'warning',
        rule: 'tour-length',
        message: `Tour has ${steps.length} steps. More than 15 steps may cause cognitive overload.`,
        suggestion: 'Consider splitting into multiple shorter tours or making some steps optional.',
      });
    }

    if (steps.length === 0) {
      issues.push({
        severity: 'error',
        rule: 'tour-empty',
        message: 'Tour has no steps.',
        suggestion: 'Add at least one step to the tour.',
      });
    }

    const targets = steps.map((s) => s.target).filter(Boolean);
    const duplicates = targets.filter((t, i) => targets.indexOf(t) !== i);
    const uniqueDuplicates = [...new Set(duplicates)];
    for (const dup of uniqueDuplicates) {
      issues.push({
        severity: 'info',
        rule: 'duplicate-target',
        message: `Multiple steps target the same element: "${dup}".`,
        element: dup,
        suggestion:
          'Verify this is intentional. Consider combining steps or using different targets.',
      });
    }

    if (this.config.checkKeyboardNav) {
      issues.push({
        severity: 'info',
        rule: 'keyboard-hint',
        message: 'Ensure keyboard navigation instructions are communicated to users.',
        suggestion:
          'Include a note about keyboard shortcuts (arrow keys, Escape) in the first step or tour intro.',
      });
    }

    for (const step of steps) {
      issues.push(...this.auditStep(step));
    }

    return issues;
  }

  auditElement(element: Element): A11yIssue[] {
    const issues: A11yIssue[] = [];
    const tagDesc = describeElement(element);

    if (this.config.checkAriaLabels) {
      const name = getAccessibleName(element);
      if (!name) {
        issues.push({
          severity: 'warning',
          rule: 'accessible-name',
          message: `Element ${tagDesc} has no accessible name.`,
          element: tagDesc,
          suggestion: 'Add an aria-label, aria-labelledby, or visible text content.',
        });
      }
    }

    if (typeof window !== 'undefined') {
      const styles = window.getComputedStyle(element);

      if (styles.display === 'none' || styles.visibility === 'hidden') {
        issues.push({
          severity: 'error',
          rule: 'hidden-element',
          message: `Element ${tagDesc} is hidden via CSS.`,
          element: tagDesc,
          suggestion:
            'Hidden elements cannot be tour targets. Ensure the element is visible when the step shows.',
        });
      }

      if (element.getAttribute('aria-hidden') === 'true') {
        issues.push({
          severity: 'error',
          rule: 'aria-hidden',
          message: `Element ${tagDesc} has aria-hidden="true".`,
          element: tagDesc,
          suggestion:
            'Remove aria-hidden or use a different target. Screen readers cannot access this element.',
        });
      }

      if (this.config.checkContrast && element instanceof HTMLElement) {
        const textColor = styles.color;
        const bgColor = styles.backgroundColor;

        const fg = parseColor(textColor);
        const bg = parseColor(bgColor);

        if (fg && bg && bg.a > 0) {
          const ratio = getContrastRatio(fg, bg);
          const fontSize = parseFloat(styles.fontSize);
          const isBold = parseInt(styles.fontWeight, 10) >= 700;
          const isLargeText = fontSize >= 24 || (fontSize >= 18.66 && isBold);
          const minRatio = isLargeText ? 3 : 4.5;

          if (ratio < minRatio) {
            issues.push({
              severity: 'error',
              rule: 'color-contrast',
              message: `Insufficient color contrast (${ratio.toFixed(2)}:1). Minimum for ${isLargeText ? 'large' : 'normal'} text is ${minRatio}:1.`,
              element: tagDesc,
              suggestion:
                'Increase the contrast between text and background colors to meet WCAG AA requirements.',
            });
          }
        }
      }

      if (this.config.checkFocusable) {
        if (!isFocusable(element)) {
          issues.push({
            severity: 'info',
            rule: 'focusable',
            message: `Element ${tagDesc} is not natively focusable.`,
            element: tagDesc,
            suggestion:
              'Add tabindex="0" if this element should receive keyboard focus during the tour.',
          });
        }
      }
    }

    return issues;
  }

  auditOverlay(overlayElement: Element): A11yIssue[] {
    const issues: A11yIssue[] = [];

    const role = overlayElement.getAttribute('role');
    if (role !== 'dialog' && role !== 'alertdialog') {
      issues.push({
        severity: 'error',
        rule: 'overlay-role',
        message: 'Overlay element is missing role="dialog".',
        suggestion: 'Add role="dialog" to the overlay container for screen reader compatibility.',
      });
    }

    if (!overlayElement.hasAttribute('aria-modal')) {
      issues.push({
        severity: 'warning',
        rule: 'overlay-modal',
        message: 'Overlay is missing aria-modal attribute.',
        suggestion: 'Add aria-modal="true" to indicate this is a modal dialog.',
      });
    }

    const focusable = overlayElement.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length === 0) {
      issues.push({
        severity: 'error',
        rule: 'overlay-focusable',
        message: 'Overlay contains no focusable elements.',
        suggestion: 'Add at least one focusable element (e.g., a close button) for keyboard users.',
      });
    }

    const closeBtn = overlayElement.querySelector(
      '[aria-label*="close" i], [aria-label*="dismiss" i], .walkloom-btn--close',
    );
    if (!closeBtn) {
      issues.push({
        severity: 'warning',
        rule: 'overlay-close',
        message: 'No visible close mechanism found in overlay.',
        suggestion:
          'Add a close button with aria-label="Close" for keyboard and screen reader users.',
      });
    }

    return issues;
  }

  generateReport(issues: A11yIssue[]): string {
    if (issues.length === 0) return 'No accessibility issues found.';

    const errors: A11yIssue[] = [];
    const warnings: A11yIssue[] = [];
    const infos: A11yIssue[] = [];
    for (const issue of issues) {
      if (issue.severity === 'error') errors.push(issue);
      else if (issue.severity === 'warning') warnings.push(issue);
      else infos.push(issue);
    }

    const lines: string[] = [
      `Accessibility Audit Report`,
      `${'='.repeat(40)}`,
      `${issues.length} issue(s) found: ${errors.length} error(s), ${warnings.length} warning(s), ${infos.length} info`,
      '',
    ];

    const sections: Array<{ label: string; items: A11yIssue[] }> = [
      { label: 'ERRORS', items: errors },
      { label: 'WARNINGS', items: warnings },
      { label: 'INFO', items: infos },
    ];

    for (const section of sections) {
      if (section.items.length === 0) continue;
      lines.push(`--- ${section.label} ---`);
      for (const issue of section.items) {
        lines.push(`  [${issue.rule}] ${issue.message}`);
        if (issue.element) lines.push(`    Element: ${issue.element}`);
        lines.push(`    Fix: ${issue.suggestion}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  private auditTargetElement(element: Element, selector: string): A11yIssue[] {
    const issues: A11yIssue[] = [];

    if (this.config.checkAriaLabels) {
      const name = getAccessibleName(element);
      if (!name) {
        issues.push({
          severity: 'warning',
          rule: 'target-accessible-name',
          message: `Target "${selector}" has no accessible name.`,
          element: selector,
          suggestion: 'Add aria-label or aria-labelledby to provide context for screen readers.',
        });
      }
    }

    if (this.config.checkFocusable && !isFocusable(element)) {
      issues.push({
        severity: 'info',
        rule: 'target-focusable',
        message: `Target "${selector}" is not focusable.`,
        element: selector,
        suggestion:
          'Consider adding tabindex="0" so keyboard users can interact with the highlighted element.',
      });
    }

    return issues;
  }
}

// ─── Helpers ────────────────────────────────────────

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls =
    el.className && typeof el.className === 'string'
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
      : '';
  return `<${tag}${id}${cls}>`;
}

function getAccessibleName(el: Element): string | null {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel?.trim()) return ariaLabel.trim();

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => {
        const ref = document.getElementById(id);
        return ref?.textContent?.trim() ?? '';
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }

  const textContent = el.textContent?.trim();
  if (textContent) return textContent;

  if (el instanceof HTMLImageElement) {
    return el.alt || null;
  }

  if (el instanceof HTMLInputElement) {
    return el.placeholder || el.title || null;
  }

  return null;
}

function isFocusable(el: Element): boolean {
  if (el.hasAttribute('tabindex')) {
    return parseInt(el.getAttribute('tabindex') ?? '-1', 10) >= 0;
  }

  const tag = el.tagName.toLowerCase();
  const focusableTags = new Set([
    'a',
    'button',
    'input',
    'select',
    'textarea',
    'details',
    'summary',
  ]);
  if (focusableTags.has(tag)) {
    if (tag === 'a') return el.hasAttribute('href');
    return !(el as HTMLButtonElement).disabled;
  }

  return false;
}

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(color: string): RGBA | null {
  if (!color || color === 'transparent') return null;

  const rgbaMatch = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/);
  if (rgbaMatch) {
    return {
      r: parseInt(rgbaMatch[1]!, 10),
      g: parseInt(rgbaMatch[2]!, 10),
      b: parseInt(rgbaMatch[3]!, 10),
      a: rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1,
    };
  }

  const hexMatch = color.match(/^#([0-9a-f]{3,8})$/i);
  if (hexMatch && hexMatch[1]) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0]! + hex[0]!, 16),
        g: parseInt(hex[1]! + hex[1]!, 16),
        b: parseInt(hex[2]! + hex[2]!, 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
  }

  return null;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs! + 0.7152 * gs! + 0.0722 * bs!;
}

function getContrastRatio(fg: RGBA, bg: RGBA): number {
  const l1 = relativeLuminance(fg.r, fg.g, fg.b);
  const l2 = relativeLuminance(bg.r, bg.g, bg.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
