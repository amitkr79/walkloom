import type { AnnotationConfig, AnnotationStyle } from './types';
import { ellipsePath } from './paths';
import { wobblePath } from './wobble';
import { prefersReducedMotion } from '../motion/compiler';

const SVG_NS = 'http://www.w3.org/2000/svg';

const DEFAULT_COLORS: Record<AnnotationStyle, string> = {
  marker: 'rgba(139, 92, 246, 0.25)',
  circle: '#c084fc',
  underline: '#818cf8',
  strikethrough: '#ef4444',
  bracket: '#fbbf24',
  box: 'rgba(139, 92, 246, 0.4)',
  arrow: '#f59e0b',
  redline: '#ef4444',
  'diff-add': '#4ade80',
  'diff-del': '#ef4444',
  'code-comment': '#4ade80',
  ember: 'rgba(239, 68, 68, 0.4)',
};

function findTextRange(container: Element, text: string): Range | null {
  if (!text) return null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const segments: Array<{ node: Text; start: number; end: number }> = [];
  let joined = '';
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    const content = node.textContent ?? '';
    const idx = content.indexOf(text);
    if (idx >= 0) {
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, idx + text.length);
      return range;
    }
    const start = joined.length;
    joined += content;
    segments.push({ node, start, end: joined.length });
  }

  const idx = joined.indexOf(text);
  if (idx < 0) return null;
  const targetEnd = idx + text.length;
  const startSeg = segments.find((s) => idx >= s.start && idx < s.end);
  const endSeg = segments.find((s) => targetEnd > s.start && targetEnd <= s.end);
  if (!startSeg || !endSeg) return null;
  const range = document.createRange();
  range.setStart(startSeg.node, idx - startSeg.start);
  range.setEnd(endSeg.node, targetEnd - endSeg.start);
  return range;
}

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const key in attrs) el.setAttribute(key, attrs[key]!);
  return el;
}

function bboxFromRects(
  rects: DOMRectList,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (rects.length === 0) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    minX = Math.min(minX, r.left);
    minY = Math.min(minY, r.top);
    maxX = Math.max(maxX, r.right);
    maxY = Math.max(maxY, r.bottom);
  }
  return { minX, minY, maxX, maxY };
}

let annoCounter = 0;

function eachRect(
  rects: DOMRectList,
  pad: number,
  ox: number,
  oy: number,
  fn: (rx: number, ry: number, rw: number, rh: number) => void,
): void {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    fn(r.left - ox + pad, r.top - oy + pad, r.width, r.height);
  }
}

export class TextAnnotation {
  private svg: SVGSVGElement | null = null;
  private range: Range | null = null;
  private readonly config: AnnotationConfig;
  private readonly container: Element;
  private readonly host: HTMLElement;
  private readonly gradId = `wl-anno-ug-${++annoCounter}`;
  private rafId: number | null = null;
  private scrollHandler: (() => void) | null = null;
  private ro: ResizeObserver | null = null;

  constructor(container: Element, config: AnnotationConfig, host: HTMLElement = document.body) {
    this.container = container;
    this.config = config;
    this.host = host;
  }

  show(): boolean {
    this.range = findTextRange(this.container, this.config.text);
    if (!this.range) return false;

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.classList.add('wl-annotation');
    this.svg.setAttribute('aria-hidden', 'true');
    this.svg.style.cssText =
      'position:fixed;pointer-events:none;z-index:var(--wl-z-tooltip,99999);overflow:visible;';
    this.host.appendChild(this.svg);

    this.updatePosition();
    this.scrollHandler = () => this.scheduleUpdate();
    window.addEventListener('scroll', this.scrollHandler, { passive: true, capture: true });
    window.addEventListener('resize', this.scrollHandler, { passive: true });
    if (typeof ResizeObserver === 'function') {
      this.ro = new ResizeObserver(this.scrollHandler);
      this.ro.observe(this.container);
    }
    return true;
  }

  hide(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ro?.disconnect();
    this.ro = null;
    if (this.scrollHandler) {
      window.removeEventListener('scroll', this.scrollHandler, {
        capture: true,
      } as EventListenerOptions);
      window.removeEventListener('resize', this.scrollHandler);
      this.scrollHandler = null;
    }
    this.svg?.remove();
    this.svg = null;
    this.range = null;
  }

  private scheduleUpdate(): void {
    if (prefersReducedMotion()) {
      this.updatePosition();
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.updatePosition();
    });
  }

  private updatePosition(): void {
    if (!this.svg || !this.range) return;
    if (!this.container.isConnected) {
      this.svg.style.display = 'none';
      return;
    }
    const rects = this.range.getClientRects();
    const bbox = bboxFromRects(rects);
    if (!bbox || (bbox.maxX <= bbox.minX && bbox.maxY <= bbox.minY)) {
      this.svg.style.display = 'none';
      return;
    }
    this.svg.style.display = '';

    const pad = 8;
    const x = bbox.minX - pad;
    const y = bbox.minY - pad;
    const w = bbox.maxX - bbox.minX + pad * 2;
    const h = bbox.maxY - bbox.minY + pad * 2;

    this.svg.style.left = `${x}px`;
    this.svg.style.top = `${y}px`;
    this.svg.style.width = `${w}px`;
    this.svg.style.height = `${h}px`;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);

    const color = this.config.color ?? DEFAULT_COLORS[this.config.style] ?? '#c084fc';
    this.renderStyle(w, h, pad, color, rects, bbox.minX, bbox.minY);
  }

  private renderStyle(
    w: number,
    h: number,
    pad: number,
    color: string,
    rects: DOMRectList,
    ox: number,
    oy: number,
  ): void {
    const svg = this.svg!;
    const wobbleCfg = this.config.wobble;
    const reduced = prefersReducedMotion();
    const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, sw: number) =>
      svg.appendChild(
        svgNode('line', {
          x1: String(x1),
          y1: String(y1),
          x2: String(x2),
          y2: String(y2),
          stroke,
          'stroke-width': String(sw),
          'stroke-linecap': 'round',
        }),
      );
    const box = (x: number, y: number, bw: number, bh: number, fill: string, rx = '0') =>
      svg.appendChild(
        svgNode('rect', {
          x: String(x),
          y: String(y),
          width: String(bw),
          height: String(bh),
          rx,
          fill,
          stroke: 'none',
        }),
      );

    switch (this.config.style) {
      case 'marker':
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) => {
          let d = `M${rx},${ry + rh * 0.3}L${rx + rw},${ry + rh * 0.25}L${rx + rw},${ry + rh * 0.85}L${rx},${ry + rh * 0.9}Z`;
          if (wobbleCfg !== false && !reduced) {
            d = wobblePath(d, {
              intensity: 0.3,
              seed: 42,
              ...(wobbleCfg && typeof wobbleCfg === 'object' ? wobbleCfg : {}),
            });
          }
          svg.appendChild(svgNode('path', { d, fill: color, stroke: 'none' }));
        });
        break;
      case 'circle': {
        const cx = w / 2;
        const cy = h / 2;
        let d = ellipsePath(Math.max(4, w - 4), Math.max(4, h - 4));
        if (wobbleCfg !== false && !reduced) {
          d = wobblePath(d, {
            intensity: 0.4,
            seed: 17,
            ...(wobbleCfg && typeof wobbleCfg === 'object' ? wobbleCfg : {}),
          });
        }
        svg.appendChild(
          svgNode('path', {
            d,
            fill: 'none',
            stroke: color,
            'stroke-width': '2',
            transform: `translate(2, 2) rotate(-2, ${cx - 2}, ${cy - 2})`,
          }),
        );
        break;
      }
      case 'underline': {
        const defs = svgNode('defs', {});
        const grad = svgNode('linearGradient', { id: this.gradId, x1: '0%', x2: '100%' });
        for (const [c, off] of [
          ['#c084fc', '0%'],
          ['#818cf8', '50%'],
          ['#38bdf8', '100%'],
        ] as const) {
          grad.appendChild(svgNode('stop', { offset: off, 'stop-color': c }));
        }
        defs.appendChild(grad);
        svg.appendChild(defs);
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) =>
          line(rx, ry + rh + 1, rx + rw, ry + rh + 1, `url(#${this.gradId})`, 3),
        );
        break;
      }
      case 'strikethrough':
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) =>
          line(rx - 2, ry + rh * 0.52, rx + rw + 2, ry + rh * 0.52, color, 2),
        );
        break;
      case 'bracket': {
        const attrs = { fill: color, opacity: '0.6', 'font-size': '18', 'font-weight': '300' };
        for (const [ch, xp] of [
          ['{', pad - 4],
          ['}', w - pad - 2],
        ] as const) {
          const t = svgNode('text', { ...attrs, x: String(xp), y: String(h / 2 + 5) });
          t.textContent = ch;
          svg.appendChild(t);
        }
        break;
      }
      case 'box':
        svg.appendChild(
          svgNode('rect', {
            x: String(pad - 2),
            y: String(pad - 2),
            width: String(w - (pad - 2) * 2),
            height: String(h - (pad - 2) * 2),
            rx: '4',
            fill: 'rgba(139, 92, 246, 0.06)',
            stroke: color,
            'stroke-width': '1',
          }),
        );
        break;
      case 'arrow': {
        const sx = w - pad + 18;
        const sy = -10;
        const ex = w - pad;
        const ey = pad - 1;
        const attrs = {
          fill: 'none',
          stroke: color,
          'stroke-width': '2',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        };
        svg.appendChild(
          svgNode('path', { ...attrs, d: `M${sx},${sy} Q${sx - 6},${sy + 10} ${ex},${ey}` }),
        );
        svg.appendChild(
          svgNode('path', {
            ...attrs,
            d: `M${ex - 3},${ey - 5} L${ex},${ey} L${ex + 5},${ey - 2}`,
          }),
        );
        break;
      }
      case 'ember':
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) => {
          box(rx - 1, ry - 1, rw + 2, rh + 2, 'rgba(239, 68, 68, 0.12)', '3');
          line(rx, ry + rh + 1, rx + rw, ry + rh + 1, color, 2);
        });
        break;
      case 'redline': {
        const r = rects[0];
        if (r) {
          const rx = r.left - ox + pad;
          const ry = r.top - oy + pad;
          line(rx, ry - 2, rx + r.width, ry - 2, color, 1);
        }
        break;
      }
      case 'diff-add':
      case 'diff-del': {
        const isDel = this.config.style === 'diff-del';
        const fill = isDel ? 'rgba(239, 68, 68, 0.12)' : 'rgba(74, 222, 128, 0.12)';
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) => {
          box(rx - 1, ry - 1, rw + 2, rh + 2, fill);
          line(rx - 1, ry - 1, rx - 1, ry + rh + 1, color, 2);
          if (isDel) line(rx, ry + rh * 0.52, rx + rw, ry + rh * 0.52, color, 1.5);
        });
        break;
      }
      case 'code-comment':
        eachRect(rects, pad, ox, oy, (rx, ry, rw, rh) =>
          box(rx - 2, ry - 1, rw + 4, rh + 2, 'rgba(74, 222, 128, 0.08)', '3'),
        );
        break;
    }
  }
}

export class AnnotationManager {
  private annotations: TextAnnotation[] = [];

  show(container: Element, configs: AnnotationConfig[], host: HTMLElement = document.body): void {
    this.hide();
    for (const config of configs) {
      const anno = new TextAnnotation(container, config, host);
      if (anno.show()) this.annotations.push(anno);
    }
  }

  hide(): void {
    for (const anno of this.annotations) anno.hide();
    this.annotations = [];
  }

  destroy(): void {
    this.hide();
  }
}
