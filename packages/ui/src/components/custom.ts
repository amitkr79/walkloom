import type {
  ComputedPosition,
  Placement,
  PositionConfig,
  StepRenderContext,
  StepRenderer,
  VirtualElement,
} from '@walkloom/core';
import { computeStepPosition, createAutoUpdater } from '@walkloom/core';
import { el } from '../dom';
import { startEnterMotion, startExitMotion, type ResolvedMotion } from '../motion/runtime';

export interface CustomRenderOptions {
  render: StepRenderer;
  ctx: StepRenderContext;
  /** Offset, flip/shift and boundary overrides (from the step's `position`). */
  position?: PositionConfig;
  /**
   * Anchorless steps have nothing to position against. `'center'` pins the
   * container to the middle of the viewport; `'none'` leaves placement to the
   * renderer's own CSS.
   */
  anchorless?: 'center' | 'none';
  motion?: ResolvedMotion;
  nonce?: string;
}

/**
 * Hosts a developer-supplied renderer.
 *
 * WalkLoom contributes only what is genuinely hard — resolving the target,
 * keeping a floating container glued to it through scroll, flip and shift,
 * and the enter/exit motion — and contributes no markup, no classes beyond
 * the hook, and no styling. Everything inside the container belongs to the
 * caller, including its accessibility semantics.
 */
export class CustomRenderer {
  private container: HTMLElement;
  private root: HTMLElement | null = null;
  private cleanup: (() => void) | null = null;
  private autoUpdateCleanup: (() => void) | null = null;
  private options: CustomRenderOptions | null = null;
  private enterFrame: number | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
    if (this.root?.isConnected) container.appendChild(this.root);
  }

  show(options: CustomRenderOptions): HTMLElement {
    this.hide();
    this.options = options;

    const root = el('div', 'walkloom-custom', { 'data-walkloom-custom': '' });
    // The host owns the inside, so the container must not impose a box.
    root.style.position = 'fixed';
    root.style.zIndex = 'var(--wl-z-tooltip, 99999)';
    this.root = root;
    this.container.appendChild(root);

    // Render before positioning: the measured size must include the content.
    const dispose = options.render(root, options.ctx);
    this.cleanup = typeof dispose === 'function' ? dispose : null;

    const anchor = options.ctx.anchor;
    if (anchor) {
      this.position(anchor, options.ctx.placement, options.position);
    } else if (options.anchorless !== 'none') {
      root.style.inset = '0';
      root.style.display = 'grid';
      root.style.placeItems = 'center';
      root.style.pointerEvents = 'none';
      // Only the rendered content should take clicks, not the full-screen box.
      for (const child of Array.from(root.children)) {
        if (child instanceof HTMLElement) child.style.pointerEvents = 'auto';
      }
    }

    if (options.motion) {
      this.enterFrame = requestAnimationFrame(() => {
        this.enterFrame = null;
        if (this.root !== root) return;
        startEnterMotion(root, options.motion, { nonce: options.nonce });
      });
    }
    return root;
  }

  hide(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.autoUpdateCleanup?.();
    this.autoUpdateCleanup = null;

    const root = this.root;
    const cleanup = this.cleanup;
    const motion = this.options?.motion;
    const nonce = this.options?.nonce;
    this.root = null;
    this.cleanup = null;
    this.options = null;
    if (!root) return;

    // The host's cleanup runs before removal so a framework can unmount a real
    // component tree rather than having its nodes yanked out from under it.
    const finish = () => {
      cleanup?.();
      root.remove();
    };
    if (!startExitMotion(root, motion, finish, nonce)) finish();
  }

  destroy(): void {
    this.hide();
  }

  getElement(): HTMLElement | null {
    return this.root;
  }

  /** Follows a re-rendered target; the host's rendered content is untouched. */
  retarget(reference: HTMLElement | VirtualElement): void {
    const o = this.options;
    if (!this.root || !o?.ctx.anchor) return;
    this.autoUpdateCleanup?.();
    this.position(reference, o.ctx.placement, o.position);
  }

  // ─── Positioning ───────────────────────────────────────

  private position(
    reference: HTMLElement | VirtualElement,
    placement: Placement,
    overrides?: PositionConfig,
  ): void {
    const root = this.root;
    if (!root) return;
    // The renderer opts into arrow positioning by drawing an element marked
    // `data-walkloom-arrow`; without one the middleware stays off.
    const arrow = root.querySelector<HTMLElement>('[data-walkloom-arrow]') ?? undefined;
    const config: PositionConfig = { offset: 12, ...overrides, placement, arrow: !!arrow };

    const apply = (pos: ComputedPosition) => {
      if (this.root !== root) return; // superseded
      root.style.position = pos.strategy;
      // A framework renderer (a React portal) fills the container a tick after
      // show(), so the first measurement can be of an empty box. Stay hidden
      // until there is something to place; autoUpdate re-fires on resize.
      const empty = root.offsetWidth === 0 && root.offsetHeight === 0;
      root.style.visibility = pos.referenceHidden || empty ? 'hidden' : '';
      root.style.left = `${pos.x}px`;
      root.style.top = `${pos.y}px`;
      // Expose the resolved placement so the renderer can style its arrow.
      root.dataset.placement = pos.placement;
      if (arrow && pos.arrow) {
        arrow.style.left = pos.arrow.x != null ? `${pos.arrow.x}px` : '';
        arrow.style.top = pos.arrow.y != null ? `${pos.arrow.y}px` : '';
      }
    };

    void computeStepPosition(reference, root, config, arrow).then(apply);
    this.autoUpdateCleanup = createAutoUpdater(reference, root, apply, config, arrow);
  }
}
