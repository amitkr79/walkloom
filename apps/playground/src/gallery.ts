/**
 * Component gallery: every `@walkloom/ui` component, variant and experience
 * pack rendered side by side.
 *
 * It is both the documentation surface (what Storybook would have given us,
 * without a second build pipeline) and the fixture the visual-regression suite
 * screenshots — `e2e/gallery.spec.ts` snapshots one case at a time by its
 * `data-case` id.
 *
 * One pack per page load (`gallery.html?pack=neon`): packs inject global token
 * and component CSS, so rendering eight at once would need selector rewriting
 * that no real app does. Loading one at a time keeps the gallery faithful to
 * production injection.
 *
 * Determinism rules for anything added here: no random values, no dates, no
 * network images, and no entrance animation left running (every case is
 * rendered, then `settle()` strips motion) — otherwise snapshots flake.
 */
import {
  BannerManager,
  BeaconRenderer,
  ChecklistWidget,
  LetterboxChrome,
  ModalRenderer,
  ProgressIndicator,
  ShapeDecoration,
  SlideoutRenderer,
  TooltipRenderer,
  injectBaseStyles,
  injectPackStyles,
  injectThemeStyles,
  packs,
  resolvePack,
  resolveShapeConfig,
  type ChecklistItem,
  type ModalField,
  type PackName,
  type ProgressStyle,
  type TooltipShapeConfig,
} from '@walkloom/ui';

const gallery = document.getElementById('gallery')!;

const requested = new URLSearchParams(location.search).get('pack') ?? 'default';
const packName: PackName = requested in packs ? (requested as PackName) : 'default';
const pack = resolvePack(packName);

// Exactly what a host app does: base stylesheet, then the pack's tokens and CSS.
injectBaseStyles(document.head);
injectThemeStyles(pack.tokens, document.head);
injectPackStyles(pack, document.head);

document.title = `WalkLoom gallery — ${packName} pack`;
document.querySelector('h1')!.textContent = `WalkLoom component gallery — ${packName} pack`;

interface CaseOptions {
  /** Stable id used by the snapshot test and the snapshot file name. */
  id: string;
  label: string;
  tall?: boolean;
  /** Renders into the stage; the target button is passed when one exists. */
  render: (stage: HTMLElement, target: HTMLButtonElement) => void;
}

function addCase(options: CaseOptions): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'case';
  wrapper.dataset.case = options.id;

  const label = document.createElement('div');
  label.className = 'case__label';
  label.textContent = options.label;

  const stage = document.createElement('div');
  stage.className = options.tall ? 'case__stage case__stage--tall' : 'case__stage';

  const target = document.createElement('button');
  target.type = 'button';
  target.className = 'case__target';
  target.textContent = 'Export report';
  stage.appendChild(target);

  wrapper.append(label, stage);
  gallery.appendChild(wrapper);

  options.render(stage, target);
  return stage;
}

const TOOLTIP_BASE = {
  title: 'Export your data',
  content: 'Download a CSV of everything in the current view, filters included.',
  placement: 'bottom' as const,
  stepIndex: 1,
  totalSteps: 4,
  canGoBack: true,
  canSkip: true,
  showProgress: true,
  nextLabel: 'Next',
  prevLabel: 'Back',
  skipLabel: 'Skip',
  finishLabel: 'Done',
  closeLabel: 'Close',
  isFirst: false,
  isLast: false,
  // Focus rings would differ between runs depending on which case rendered last.
  autoFocus: false,
  onNext: () => {},
  onPrev: () => {},
  onSkip: () => {},
  onClose: () => {},
};

const CHECKLIST_ITEMS: ChecklistItem[] = [
  { id: 'repo', title: 'Connect a repository', description: 'Link the project you work in.' },
  { id: 'invite', title: 'Invite your team', description: 'Onboarding works better together.' },
  { id: 'ship', title: 'Ship a change', description: 'Watch it flow through the pipeline.' },
];

const FORM_FIELDS: ModalField[] = [
  { name: 'role', label: 'What is your role?', placeholder: 'Platform engineer' },
  {
    name: 'size',
    label: 'Team size',
    type: 'select',
    value: '2-10',
    options: [
      { value: 'solo', label: 'Just me' },
      { value: '2-10', label: '2–10' },
      { value: '11+', label: '11 or more' },
    ],
  },
  { name: 'digest', label: 'Send me a weekly digest', type: 'checkbox', value: true },
];

// ─── Tooltip, one case per pack ──────────────────────────

addCase({
  id: 'tooltip',
  label: `Tooltip — ${packName} pack`,
  tall: true,
  render: (stage, target) => {
    const root = new TooltipRenderer(stage).show(target, {
      ...TOOLTIP_BASE,
      progressStyle: pack.frame?.progress,
      stepOfLabel: pack.frame?.progressLabel,
    });
    if (pack.frame?.tooltipClass) root.classList.add(pack.frame.tooltipClass);
    if (pack.frame?.letterbox) new LetterboxChrome(stage).show(pack.frame.letterbox);
  },
});

// ─── Shape system cases ────────────────────────────────

addCase({
  id: 'tooltip-shaped',
  label: `Tooltip — ${packName} pack shape decoration`,
  tall: true,
  render: (stage, target) => {
    const shapeConfig = resolveShapeConfig(pack.shape, undefined) ?? { shape: 'speechBubble' };
    const root = new TooltipRenderer(stage).show(target, {
      ...TOOLTIP_BASE,
      shapeConfig,
      shapeDecoration: new ShapeDecoration(shapeConfig),
      progressStyle: pack.frame?.progress,
      stepOfLabel: pack.frame?.progressLabel,
    });
    if (pack.frame?.tooltipClass) root.classList.add(pack.frame.tooltipClass);
  },
});

const SHAPE_CONFIGS: Array<{ id: string; label: string; config: TooltipShapeConfig }> = [
  {
    id: 'shape-blob',
    label: 'Shape — blob',
    config: {
      shape: 'blob',
      wobble: { intensity: 0.5, seed: 42 },
      fill: '#f5f3ff',
      stroke: '#7c3aed',
      strokeWidth: 2,
    },
  },
  {
    id: 'shape-speech-bubble',
    label: 'Shape — speech bubble',
    config: { shape: 'speechBubble', fill: '#eef2ff', stroke: '#4f46e5', strokeWidth: 1.5 },
  },
  {
    id: 'shape-hand-drawn',
    label: 'Shape — hand-drawn rect',
    config: {
      shape: 'handDrawnRect',
      wobble: { intensity: 0.7, seed: 42, doubleStroke: true },
      fill: '#faf9f6',
      stroke: '#78716c',
      strokeWidth: 2.5,
    },
  },
  {
    id: 'shape-shield',
    label: 'Shape — shield',
    config: { shape: 'shield', fill: '#f0f9ff', stroke: '#0284c7', strokeWidth: 1.5 },
  },
  {
    id: 'shape-ellipse',
    label: 'Shape — ellipse',
    config: {
      shape: 'ellipse',
      wobble: { intensity: 0.3, seed: 42 },
      fill: '#faf5ff',
      stroke: '#9333ea',
      strokeWidth: 2,
    },
  },
];

for (const { id, label, config } of SHAPE_CONFIGS) {
  addCase({
    id,
    label,
    tall: true,
    render: (stage, target) => {
      new TooltipRenderer(stage).show(target, {
        ...TOOLTIP_BASE,
        shapeConfig: config,
        shapeDecoration: new ShapeDecoration(config),
      });
    },
  });
}

// ─── Tooltip variants ───────────────────────────────────

addCase({
  id: 'tooltip-compact',
  label: 'Tooltip — compact variant',
  render: (stage, target) => {
    new TooltipRenderer(stage).show(target, {
      ...TOOLTIP_BASE,
      compact: true,
      content: 'Filters apply to the export.',
    });
  },
});

addCase({
  id: 'tooltip-rtl',
  label: 'Tooltip — RTL layout',
  render: (stage, target) => {
    new TooltipRenderer(stage).show(target, { ...TOOLTIP_BASE, isRtl: true });
  },
});

for (const style of ['dots', 'bar', 'fraction', 'chapters', 'stories'] as ProgressStyle[]) {
  addCase({
    id: `progress-${style}`,
    label: `Progress — ${style}`,
    render: (stage) => {
      const indicator = new ProgressIndicator({
        style,
        label: (c, t) => (style === 'chapters' ? `Chapter ${c} of ${t}` : `${c} of ${t}`),
      });
      indicator.update(1, 4);
      Object.assign(indicator.element.style, {
        position: 'absolute',
        top: '140px',
        left: '24px',
        right: '24px',
      });
      stage.appendChild(indicator.element);
    },
  });
}

// ─── Modal variants ─────────────────────────────────────

addCase({
  id: 'modal-centered',
  label: 'Modal — centered',
  tall: true,
  render: (stage) => {
    new ModalRenderer(stage).show({
      title: 'Welcome to Acme',
      content: 'A two-minute tour of the parts people use most.',
      actionLabel: 'Start the tour',
      onAction: () => {},
      secondaryActionLabel: 'Maybe later',
      onSecondaryAction: () => {},
    });
  },
});

addCase({
  id: 'modal-positioned',
  label: 'Modal — positioned (bottom-end, page stays usable)',
  tall: true,
  render: (stage) => {
    new ModalRenderer(stage).show({
      title: 'New: saved views',
      content: 'Pin the filters you use every day.',
      variant: 'positioned',
      anchor: 'bottom-end',
      actionLabel: 'Show me',
      onAction: () => {},
    });
  },
});

addCase({
  id: 'modal-substeps',
  label: 'Modal — sub-steps (pane 2 of 3)',
  tall: true,
  render: (stage) => {
    const modal = new ModalRenderer(stage);
    modal.show({
      subSteps: [
        { title: 'Plan', content: 'Decide what to ship.' },
        { title: 'Build', content: 'Each pane is one sub-step inside a single modal.' },
        { title: 'Ship', content: 'Then hand back to the tour.' },
      ],
      actionLabel: 'Finish',
      onAction: () => {},
    });
    // Advance one pane so the snapshot shows mid-sequence progress.
    stage.querySelector<HTMLButtonElement>('.walkloom-modal__btn--primary')?.click();
  },
});

addCase({
  id: 'modal-form',
  label: 'Modal — form fields',
  tall: true,
  render: (stage) => {
    new ModalRenderer(stage).show({
      title: 'Tell us about your team',
      content: 'We use this to pick the right starting template.',
      fields: FORM_FIELDS,
      actionLabel: 'Continue',
      onAction: () => {},
    });
  },
});

addCase({
  id: 'modal-form-invalid',
  label: 'Modal — form validation',
  tall: true,
  render: (stage) => {
    new ModalRenderer(stage).show({
      title: 'Almost there',
      fields: [{ name: 'email', label: 'Work email', required: true }],
      actionLabel: 'Continue',
      onAction: () => {},
    });
    // Submitting empty surfaces the inline error state.
    stage.querySelector<HTMLButtonElement>('.walkloom-modal__btn--primary')?.click();
  },
});

addCase({
  id: 'modal-packed',
  label: `Modal — ${packName} pack frame`,
  tall: true,
  render: (stage) => {
    new ModalRenderer(stage).show({
      title: 'Opening titles',
      content: 'The pack decides the frame, the motion and the camera.',
      panelClass: pack.frame?.modalClass,
      subStepProgress: pack.frame?.progress,
      subStepLabel: pack.frame?.progressLabel,
      actionLabel: 'Continue',
      onAction: () => {},
    });
    if (pack.frame?.letterbox) new LetterboxChrome(stage).show(pack.frame.letterbox);
  },
});

// ─── Slideout, banner, beacon ───────────────────────────

for (const side of ['right', 'left', 'bottom'] as const) {
  addCase({
    id: `slideout-${side}`,
    label: `Slideout — ${side}`,
    tall: true,
    render: (stage) => {
      new SlideoutRenderer(stage).show({
        title: `Deployment guide (${side})`,
        content: 'Slideouts hold a whole mini-guide without covering the product.',
        side,
        actionLabel: 'Next',
        onAction: () => {},
      });
    },
  });
}

for (const position of ['top', 'bottom'] as const) {
  addCase({
    id: `banner-${position}`,
    label: `Banner — ${position}`,
    render: (stage) => {
      new BannerManager(stage).show({
        id: `banner-${position}`,
        title: 'Scheduled maintenance',
        content: 'The API is read-only for the next ten minutes.',
        icon: '⚡',
        position,
        ctaLabel: 'Read more',
        onCta: () => {},
        dismissible: true,
        onDismiss: () => {},
      });
    },
  });
}

for (const variant of ['pulse', 'badge'] as const) {
  addCase({
    id: `beacon-${variant}`,
    label: `Beacon — ${variant}`,
    render: (stage, target) => {
      new BeaconRenderer(stage).show(target, { variant, onClick: () => {} });
    },
  });
}

// ─── Checklist states and layouts ───────────────────────

addCase({
  id: 'checklist-states',
  label: 'Checklist — task states (todo / in-progress / completed)',
  tall: true,
  render: (stage) => {
    const list = new ChecklistWidget({
      // Distinct titles: each panel is a landmark, and duplicate landmark names
      // on one page are an accessibility violation in their own right.
      title: 'Task states',
      items: CHECKLIST_ITEMS,
      startExpanded: true,
      minimizable: true,
      celebrate: false,
    });
    list.mount(stage);
    list.completeItem('repo');
    list.startItem('invite');
  },
});

addCase({
  id: 'checklist-skipped',
  label: 'Checklist — skipped task',
  tall: true,
  render: (stage) => {
    const list = new ChecklistWidget({
      title: 'Skipped task',
      items: CHECKLIST_ITEMS,
      startExpanded: true,
      celebrate: false,
    });
    list.mount(stage);
    list.completeItem('repo');
    list.skipItem('invite');
  },
});

addCase({
  id: 'checklist-complete',
  label: 'Checklist — completion badge',
  tall: true,
  render: (stage) => {
    const list = new ChecklistWidget({
      title: 'Completion badge',
      items: CHECKLIST_ITEMS,
      startExpanded: true,
      // The confetti burst is time-based, so the snapshot shows the badge only.
      celebrate: false,
    });
    list.mount(stage);
    for (const item of CHECKLIST_ITEMS) list.completeItem(item.id);
  },
});

addCase({
  id: 'checklist-collapsed',
  label: 'Checklist — collapsed trigger',
  render: (stage) => {
    const list = new ChecklistWidget({
      title: 'Collapsed trigger',
      items: CHECKLIST_ITEMS,
      celebrate: false,
    });
    list.mount(stage);
    list.completeItem('repo');
  },
});

addCase({
  id: 'checklist-minimized',
  label: 'Checklist — minimized pill',
  render: (stage) => {
    const list = new ChecklistWidget({
      title: 'Minimized pill',
      items: CHECKLIST_ITEMS,
      minimizable: true,
      celebrate: false,
    });
    list.mount(stage);
    list.minimize();
  },
});

addCase({
  id: 'checklist-inline',
  label: 'Checklist — inline layout',
  tall: true,
  render: (stage) => {
    const host = document.createElement('div');
    Object.assign(host.style, { position: 'absolute', inset: '20px' });
    stage.appendChild(host);
    const list = new ChecklistWidget({
      title: 'Inline layout',
      items: CHECKLIST_ITEMS,
      position: 'inline',
      celebrate: false,
    });
    list.mount(host);
    list.completeItem('repo');
  },
});

addCase({
  id: 'checklist-sidebar',
  label: 'Checklist — sidebar layout',
  tall: true,
  render: (stage) => {
    const list = new ChecklistWidget({
      title: 'Sidebar layout',
      items: CHECKLIST_ITEMS,
      position: 'sidebar',
      celebrate: false,
    });
    list.mount(stage);
    list.startItem('repo');
  },
});

// ─── Settle: freeze every entrance so snapshots are stable ───

/**
 * Drops every transition and animation inside the gallery and forces the
 * "visible" end state, so a screenshot never catches a component mid-entrance.
 */
function settle(): void {
  const freeze = document.createElement('style');
  freeze.textContent = `
    .gallery *, .gallery *::before, .gallery *::after {
      transition: none !important;
      animation: none !important;
    }
    .gallery .walkloom-tooltip { opacity: 1 !important; transform: none !important; }
    .gallery .walkloom-modal { opacity: 1 !important; }
    .gallery .walkloom-modal__content { transform: none !important; }
    .gallery .walkloom-slideout { transform: none !important; }
    .gallery .walkloom-letterbox__bar { transform: none !important; }
  `;
  document.head.appendChild(freeze);
  document.body.dataset.ready = 'true';
}

// Two frames: one for the components' own requestAnimationFrame entrance, one
// for the layout that follows it.
requestAnimationFrame(() => requestAnimationFrame(settle));
