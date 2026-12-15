import { addClass, el, toggleClass } from '../dom';

/**
 * `'text'` is an alias of `'fraction'` kept so a pack's `frame.progress` and a
 * `progressStyle` option accept the same vocabulary. `'chapters'` renders wide
 * segment markers with a label ("Chapter 2 of 5") for the cinematic pack.
 * `'stories'` renders pill story tracks along the top edge (commerce pack).
 */
export type ProgressStyle = 'dots' | 'bar' | 'fraction' | 'text' | 'chapters' | 'stories';

/** The shapes actually rendered; `'text'` normalizes to `'fraction'`. */
type RenderStyle = 'dots' | 'bar' | 'fraction' | 'chapters' | 'stories';

export type StepOfFormatter = string | ((current: number, total: number) => string);

export interface ProgressOptions {
  style?: ProgressStyle;
  className?: string;
  dotClassName?: string;
  /** Accessible name of the progress bar (default "Tour progress"). */
  ariaLabel?: string;
  /** Formats the accessible / fraction label (`'{{current}} of {{total}}'` or function). */
  label?: StepOfFormatter;
}

const defaultLabel = (current: number, total: number) => `${current} of ${total}`;

/** Formats `'{{current}} of {{total}}'` templates or callback formatters uniformly. */
export function formatStepLabel(
  label: StepOfFormatter | undefined,
  current: number,
  total: number,
): string {
  if (typeof label === 'function') return label(current, total);
  if (typeof label === 'string') {
    return label
      .replace(/\{\{current\}\}/g, String(current))
      .replace(/\{\{total\}\}/g, String(total));
  }
  return defaultLabel(current, total);
}

function normalize(style: ProgressStyle): RenderStyle {
  return style === 'text' ? 'fraction' : style;
}

/**
 * Step progress indicator (dots, bar, fraction or chapter markers). `update`
 * mutates existing nodes and reuses markers rather than rebuilding them.
 */
export class ProgressIndicator {
  readonly element: HTMLElement;
  private readonly style: RenderStyle;
  private readonly dotClass: string;
  private readonly label: StepOfFormatter;
  private readonly fill: HTMLElement | null = null;
  /** Chapter marker track and caption, built once in the constructor. */
  private readonly track: HTMLElement | null = null;
  private readonly caption: HTMLElement | null = null;

  constructor(options: ProgressOptions = {}) {
    this.style = normalize(options.style ?? 'dots');
    this.dotClass = options.dotClassName ?? 'walkloom-progress__dot';
    this.label = options.label ?? defaultLabel;
    this.element = el(
      'div',
      options.className ?? `walkloom-progress walkloom-progress--${this.style}`,
      {
        role: 'progressbar',
        'aria-label': options.ariaLabel ?? 'Tour progress',
        'aria-valuemin': '1',
      },
    );

    if (this.style === 'bar') {
      addClass(this.element, 'walkloom-progress-bar');
      this.fill = el('div', 'walkloom-progress-bar__fill');
      this.element.appendChild(this.fill);
    } else if (this.style === 'fraction') {
      addClass(this.element, 'walkloom-progress-text');
    } else if (this.style === 'chapters' || this.style === 'stories') {
      // Markers and caption are decorative: the accessible value lives on the
      // progressbar role via aria-valuenow/aria-valuetext.
      addClass(
        this.element,
        this.style === 'stories' ? 'walkloom-progress-stories' : 'walkloom-progress-chapters',
      );
      this.track = el(
        'div',
        this.style === 'stories'
          ? 'walkloom-progress-stories__track'
          : 'walkloom-progress-chapters__track',
        { 'aria-hidden': 'true' },
      );
      if (this.style === 'chapters') {
        this.caption = el('div', 'walkloom-progress-chapters__label', { 'aria-hidden': 'true' });
        this.element.append(this.track, this.caption);
      } else {
        this.element.append(this.track);
      }
    }
  }

  update(index: number, total: number): void {
    const current = Math.max(1, Math.min(index + 1, total));
    const text = formatStepLabel(this.label, current, total);
    this.element.setAttribute('aria-valuenow', String(current));
    this.element.setAttribute('aria-valuemax', String(total));
    this.element.setAttribute('aria-valuetext', text);

    if (this.fill) {
      this.fill.style.width = `${total > 0 ? (current / total) * 100 : 0}%`;
      return;
    }
    if (this.style === 'fraction') {
      this.element.textContent = text;
      return;
    }
    if (this.track) {
      const cls =
        this.style === 'stories'
          ? 'walkloom-progress-stories__segment'
          : 'walkloom-progress-chapters__marker';
      this.syncMarkers(this.track, cls, index, total);
      if (this.caption) this.caption.textContent = text;
      return;
    }

    this.syncMarkers(this.element, this.dotClass, index, total);
  }

  /** Reuses existing marker nodes, adding or removing only the difference. */
  private syncMarkers(parent: HTMLElement, cls: string, index: number, total: number): void {
    const markers = parent.children;
    while (markers.length < total) parent.appendChild(el('span', cls, { 'aria-hidden': 'true' }));
    while (markers.length > total) parent.lastElementChild!.remove();
    for (let i = 0; i < total; i++) {
      const marker = markers[i]!;
      toggleClass(marker, `${cls}--completed`, i < index);
      toggleClass(marker, `${cls}--current`, i === index);
    }
  }
}
