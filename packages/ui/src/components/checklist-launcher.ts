import { addClass, el, setContent, toggleClass, type ContentOptions } from '../dom';

export const CHECKLIST_LAUNCHER_VARIANTS = [
  'auto',
  'ring',
  'pill',
  'chip',
  'progress-pill',
  'icon-badge',
  'dock',
  'split',
  'minimal-dot',
] as const;

export type ChecklistLauncherVariant = (typeof CHECKLIST_LAUNCHER_VARIANTS)[number];
export type ChecklistLauncherShape = 'circle' | 'pill' | 'rounded' | 'square';
export type ChecklistLauncherIcon =
  'checklist' | 'rocket' | 'sparkles' | 'compass' | 'gift' | 'bolt' | 'none';
export type ChecklistLauncherProgress =
  'auto' | 'ring' | 'mini-ring' | 'bar' | 'fill' | 'count' | 'none';

export interface ChecklistLauncherConfig {
  /** Visual FAB / chip preset (`'auto'` uses `'ring'` for short counters and `'pill'` for text labels). */
  variant?: ChecklistLauncherVariant;
  /** Corner rounding override across any variant. */
  shape?: ChecklistLauncherShape;
  /** Built-in icon name (`'checklist'`, `'rocket'`, `'sparkles'`, `'compass'`, `'gift'`, `'bolt'`, `'none'`) or custom markup string. */
  icon?: ChecklistLauncherIcon | (string & {});
  /** How task progress is shown on the launcher. */
  progress?: ChecklistLauncherProgress;
  /** Corner badge (`true` renders remaining count / check mark, or pass a token string). */
  badge?: boolean | string;
  /** Subtle attention pulse dot while incomplete (disabled under reduced motion). */
  pulse?: boolean;
  /** Collapse wide pill/split launchers to a compact icon + badge below 640px. */
  collapseOnMobile?: boolean;
}

export type ChecklistLauncherInput = ChecklistLauncherVariant | ChecklistLauncherConfig;

export interface ResolvedLauncherSpec {
  explicit: boolean;
  variant: Exclude<ChecklistLauncherVariant, 'auto'>;
  shape?: ChecklistLauncherShape;
  icon: string;
  progress: Exclude<ChecklistLauncherProgress, 'auto'>;
  showLabel: boolean;
  badge: boolean | string;
  pulse: boolean;
  collapseOnMobile: boolean;
}

export interface LauncherMetrics {
  completed: number;
  total: number;
  remaining: number;
  percentage: number;
}

export const LAUNCHER_SHAPE_RADIUS: Record<ChecklistLauncherShape, string> = {
  circle: '50%',
  pill: '999px',
  rounded: '12px',
  square: '4px',
};

const ICON_PATHS: Record<Exclude<ChecklistLauncherIcon, 'none'>, string> = {
  checklist: 'M3 4.5l1.5 1.5L7 3.5M9 5h4M3 10.5l1.5 1.5L7 9.5M9 11h4',
  rocket:
    'M9.5 2.5c2 0 4 2 4 4 0 2.5-2.5 5-5 6L6 10c1-2.5 3.5-5 3.5-7.5zM5.5 10.5L3 13M5 7l-2 1 1 2M9 11l-1 2-2-1',
  sparkles:
    'M8 2l1.2 3.3L12.5 6.5 9.2 7.7 8 11 6.8 7.7 3.5 6.5l3.3-1.2zM12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z',
  compass: 'M8 2a6 6 0 100 12A6 6 0 008 2zm2.2 3.8L9 9l-3.2 1.2L7 7z',
  gift: 'M2.5 6.5h11v7h-11zm-.5 0h12v-2H2zM8 4.5v9M8 4.5c-1-2-3.5-2-3 0M8 4.5c1-2 3.5-2 3 0',
  bolt: 'M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z',
};

// Tuple: [defaultProgress, defaultIcon, bitFlags (1=showLabel, 2=badge, 4=collapseOnMobile)]
type VariantMeta = readonly [
  Exclude<ChecklistLauncherProgress, 'auto'>,
  ChecklistLauncherIcon,
  number,
];

const VARIANT_META: Record<Exclude<ChecklistLauncherVariant, 'auto'>, VariantMeta> = {
  ring: ['ring', 'none', 1],
  pill: ['mini-ring', 'none', 1],
  chip: ['none', 'checklist', 1],
  'progress-pill': ['fill', 'none', 1],
  'icon-badge': ['none', 'rocket', 2],
  dock: ['bar', 'checklist', 1],
  split: ['mini-ring', 'none', 5],
  'minimal-dot': ['none', 'checklist', 1],
};

function isCompactLabel(text: string): boolean {
  const t = text.trim();
  return t.length <= 4 && !/\s/.test(t);
}

/** Resolves `ChecklistConfig.launcher` + visible label into a consistent rendering spec. */
export function resolveLauncherSpec(
  input: ChecklistLauncherInput | undefined,
  visibleText: string,
): ResolvedLauncherSpec {
  const cfg: ChecklistLauncherConfig =
    typeof input === 'string' ? { variant: input } : (input ?? {});
  const rawVariant = cfg.variant ?? 'auto';
  const compact = isCompactLabel(visibleText);

  let variant: Exclude<ChecklistLauncherVariant, 'auto'> =
    rawVariant === 'auto' ? (compact ? 'ring' : 'pill') : rawVariant;

  // Prevent wide custom text from colliding with the 44x44 circle ring unless explicitly forced.
  if (variant === 'ring' && !compact && cfg.progress !== 'ring') {
    variant = 'pill';
  }

  const [defProg, defIcon, flags] = VARIANT_META[variant];
  let progress: Exclude<ChecklistLauncherProgress, 'auto'> =
    !cfg.progress || cfg.progress === 'auto' ? defProg : cfg.progress;
  if (variant !== 'ring' && progress === 'ring') {
    progress = 'mini-ring';
  }

  return {
    explicit: rawVariant !== 'auto',
    variant,
    shape: cfg.shape,
    icon: cfg.icon ?? defIcon,
    progress,
    showLabel: (flags & 1) !== 0,
    badge: cfg.badge ?? (flags & 2) !== 0,
    pulse: cfg.pulse ?? false,
    collapseOnMobile: cfg.collapseOnMobile ?? (flags & 4) !== 0,
  };
}

function appendIcon(parent: HTMLElement, icon: string, contentOpts: ContentOptions): void {
  if (!icon || icon === 'none') return;
  const wrap = el('span', 'walkloom-checklist__launcher-icon', { 'aria-hidden': 'true' });
  const d = ICON_PATHS[icon as Exclude<ChecklistLauncherIcon, 'none'>];
  if (d) {
    wrap.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  } else {
    setContent(wrap, icon, contentOpts);
  }
  parent.appendChild(wrap);
}

function buildRingSvg(percentage: number, mini: boolean): SVGElement {
  const size = mini ? 20 : 44;
  const r = mini ? 7 : 18;
  const c = 2 * Math.PI * r;
  const half = String(size / 2);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', mini ? 'walkloom-checklist__mini-ring' : 'walkloom-checklist__ring');
  svg.setAttribute('aria-hidden', 'true');
  const ring = (extra: Record<string, string>) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [k, v] of Object.entries({
      cx: half,
      cy: half,
      r: String(r),
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': mini ? '2.5' : '3',
      ...extra,
    })) {
      node.setAttribute(k, v);
    }
    return node;
  };
  svg.append(
    ring({ opacity: '0.2' }),
    ring({
      'stroke-linecap': 'round',
      'stroke-dasharray': String(c),
      'stroke-dashoffset': String(c - (percentage / 100) * c),
      class: mini ? 'walkloom-checklist__mini-ring-progress' : 'walkloom-checklist__ring-progress',
    }),
  );
  return svg;
}

function appendBar(parent: HTMLElement, percentage: number): void {
  const bar = el('span', 'walkloom-checklist__launcher-bar', { 'aria-hidden': 'true' });
  const fill = el('span', 'walkloom-checklist__launcher-bar-fill');
  fill.style.width = `${percentage}%`;
  bar.appendChild(fill);
  parent.appendChild(bar);
}

export interface BuildLauncherOptions {
  spec: ResolvedLauncherSpec;
  metrics: LauncherMetrics;
  done: boolean;
  expanded: boolean;
  title: string;
  visibleText: string;
  badgeText?: string;
  splitActionLabel?: string;
  contentOpts: ContentOptions;
  onToggle: () => void;
  onSplitAction?: () => void;
}

/** Builds the checklist launcher control (single trigger button or two-zone split capsule). */
export function buildChecklistLauncher(opts: BuildLauncherOptions): {
  rootEl: HTMLElement;
  triggerEl: HTMLElement;
} {
  const { spec, metrics, done, expanded, title, visibleText, badgeText, contentOpts } = opts;
  const isSplit = spec.variant === 'split';

  const btn = el('button', 'walkloom-checklist__trigger', { type: 'button' });
  btn.dataset.key = 'trigger';
  btn.setAttribute('aria-expanded', String(expanded));
  addClass(btn, `walkloom-checklist__trigger--${spec.variant}`);
  toggleClass(btn, 'walkloom-checklist__split-toggle', isSplit);
  toggleClass(btn, 'walkloom-checklist__trigger--fill', spec.progress === 'fill');

  if (!isSplit && (spec.progress === 'ring' || spec.progress === 'mini-ring')) {
    btn.appendChild(buildRingSvg(metrics.percentage, spec.progress === 'mini-ring'));
  }
  if (!isSplit) appendIcon(btn, spec.icon, contentOpts);

  const srBefore = el('span', 'walkloom-sr-only');
  srBefore.textContent = `${title}, `;
  btn.appendChild(srBefore);

  if (spec.showLabel && !isSplit) {
    const label = el('span', 'walkloom-checklist__count');
    label.textContent = visibleText;
    btn.appendChild(label);
  } else if (isSplit) {
    btn.setAttribute('aria-label', `Toggle ${title} checklist`);
    const chev = el('span', 'walkloom-checklist__split-caret', { 'aria-hidden': 'true' });
    chev.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3.5 8.5L7 5l3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.appendChild(chev);
  } else {
    const srCount = el('span', 'walkloom-checklist__count walkloom-sr-only');
    srCount.textContent = visibleText;
    btn.appendChild(srCount);
  }

  const srAfter = el('span', 'walkloom-sr-only');
  srAfter.textContent = ' completed';
  btn.appendChild(srAfter);

  if (!isSplit && spec.progress === 'bar') appendBar(btn, metrics.percentage);

  const appendOverlays = (target: HTMLElement) => {
    if (spec.badge) {
      const badgeEl = el('span', 'walkloom-checklist__launcher-badge', { 'aria-hidden': 'true' });
      badgeEl.textContent = badgeText ?? (done ? '\u2713' : String(metrics.remaining));
      target.appendChild(badgeEl);
    }
    if (spec.pulse && !done) {
      target.appendChild(
        el('span', 'walkloom-checklist__launcher-pulse', { 'aria-hidden': 'true' }),
      );
    }
  };

  btn.addEventListener('click', opts.onToggle);
  if (!isSplit) {
    appendOverlays(btn);
    return { rootEl: btn, triggerEl: btn };
  }

  const split = el('div', 'walkloom-checklist__split');
  toggleClass(split, 'walkloom-checklist__split--fill', spec.progress === 'fill');

  const actionBtn = el('button', 'walkloom-checklist__split-action', { type: 'button' });
  actionBtn.dataset.key = 'trigger-action';
  if (spec.progress === 'mini-ring') actionBtn.appendChild(buildRingSvg(metrics.percentage, true));
  appendIcon(actionBtn, spec.icon, contentOpts);

  const actionText = el('span', 'walkloom-checklist__count');
  actionText.textContent = opts.splitActionLabel ?? visibleText;
  actionBtn.appendChild(actionText);
  actionBtn.addEventListener('click', () =>
    opts.onSplitAction ? opts.onSplitAction() : opts.onToggle(),
  );
  if (spec.progress === 'bar') appendBar(actionBtn, metrics.percentage);

  split.append(actionBtn, btn);
  appendOverlays(split);

  return { rootEl: split, triggerEl: btn };
}
