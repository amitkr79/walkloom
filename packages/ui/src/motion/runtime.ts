import type { AnimationSpec, PackMotion, StaggerConfig } from '../packs/types';
import { compileAnimation, prefersReducedMotion, resolveTiming } from './compiler';

export interface ResolvedMotion extends PackMotion {
  reducedMotion?: boolean;
}

const STAGGER_SPEC: AnimationSpec = {
  keyframes: [
    { opacity: 0, transform: 'translateY(6px)' },
    { opacity: 1, transform: 'none' },
  ],
  duration: 200,
  easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
  fill: 'backwards',
};

const ACTIVE_CLEANUP = new WeakMap<HTMLElement, () => void>();

function rootOf(el: HTMLElement): Document | ShadowRoot {
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root : document;
}

function cancelActive(el: HTMLElement): void {
  ACTIVE_CLEANUP.get(el)?.();
  ACTIVE_CLEANUP.delete(el);
}

/**
 * Applies staggered CSS `@keyframes` entrance delays to `targets` with zero
 * layout reads. Returns a cleanup function that clears child inline animations.
 */
export function applyStagger(
  targets: HTMLElement[],
  stagger: number | StaggerConfig,
  nonce?: string,
): () => void {
  const n = targets.length;
  if (n === 0 || prefersReducedMotion()) return () => {};

  const cfg: StaggerConfig = typeof stagger === 'number' ? { delay: stagger } : stagger;
  if (cfg.delay <= 0) return () => {};

  const root = rootOf(targets[0]!);
  const compiled = compileAnimation(STAGGER_SPEC, root, nonce);
  if (!compiled.animation) return () => {};

  const from = cfg.from ?? 'start';
  for (let i = 0; i < n; i++) {
    const order = from === 'end' ? n - 1 - i : from === 'center' ? Math.abs(i - (n - 1) / 2) : i;
    const rawDelay = Math.round(order * cfg.delay);
    const delay = cfg.maxDelay !== undefined ? Math.min(rawDelay, cfg.maxDelay) : rawDelay;
    const child = targets[i]!;
    child.style.animation = compiled.animation;
    child.style.animationDelay = `${delay}ms`;
  }

  return () => {
    for (const child of targets) {
      child.style.animation = '';
      child.style.animationDelay = '';
    }
  };
}

/**
 * Runs the step component's `enter → hold` CSS `@keyframes` timeline.
 * Sets `data-motion-phase="enter"` then transitions to `"hold"` when `enter` completes.
 */
export function startEnterMotion(
  el: HTMLElement,
  motion?: ResolvedMotion,
  opts?: { staggerTargets?: HTMLElement[]; nonce?: string },
): void {
  cancelActive(el);
  if (!motion) return;

  const osReduced = prefersReducedMotion();
  const skipAnimation = osReduced;

  let staggerCleanup: (() => void) | null = null;
  if (motion.stagger && !skipAnimation && !motion.reducedMotion && opts?.staggerTargets?.length) {
    staggerCleanup = applyStagger(opts.staggerTargets, motion.stagger, opts.nonce);
  }

  const enterHold = () => {
    if (!el.isConnected) return;
    el.dataset.motionPhase = 'hold';
    if (motion.hold && !skipAnimation && !motion.reducedMotion) {
      const holdCompiled = compileAnimation(motion.hold, rootOf(el), opts?.nonce);
      el.style.animation = holdCompiled.animation;
    } else {
      el.style.animation = '';
    }
  };

  if (!motion.enter || skipAnimation) {
    enterHold();
    return;
  }

  el.dataset.motionPhase = 'enter';
  const compiled = compileAnimation(motion.enter, rootOf(el), opts?.nonce);
  if (!compiled.animation || compiled.maxDuration === 0) {
    enterHold();
    return;
  }

  el.style.animation = compiled.animation;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    el.removeEventListener('animationend', onEnd);
    staggerCleanup?.();
    staggerCleanup = null;
  };

  const finish = () => {
    cleanup();
    if (ACTIVE_CLEANUP.get(el) === cleanup) ACTIVE_CLEANUP.delete(el);
    enterHold();
  };

  const onEnd = (e: Event) => {
    if (e.target === el) finish();
  };

  ACTIVE_CLEANUP.set(el, cleanup);
  el.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, compiled.maxDuration + 60);
}

/**
 * Runs the `exit` phase (`data-motion-phase="exit"`) and invokes `onDone` once
 * complete. Returns `true` if handled, or `false` when no custom exit is defined.
 */
export function startExitMotion(
  el: HTMLElement,
  motion: ResolvedMotion | undefined,
  onDone: () => void,
  nonce?: string,
): boolean {
  cancelActive(el);
  if (!motion?.exit) return false;

  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.dataset.motionPhase = 'exit';

  if (prefersReducedMotion()) {
    el.style.animation = '';
    onDone();
    return true;
  }

  const compiled = compileAnimation(motion.exit, rootOf(el), nonce, 'forwards');
  if (!compiled.animation || compiled.maxDuration === 0) {
    el.style.animation = '';
    onDone();
    return true;
  }

  el.style.animation = compiled.animation;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = () => {
    if (done) return;
    done = true;
    if (timer !== null) clearTimeout(timer);
    el.removeEventListener('animationend', onEnd);
    if (ACTIVE_CLEANUP.get(el) === finish) ACTIVE_CLEANUP.delete(el);
    onDone();
  };

  const onEnd = (e: Event) => {
    if (e.target === el) finish();
  };

  ACTIVE_CLEANUP.set(el, finish);
  el.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, compiled.maxDuration + 60);
  return true;
}

/** Extracts normalized duration & easing from an `AnimationSpec` (e.g. for directional edge slides). */
export function getSpecTiming(specs: AnimationSpec | AnimationSpec[]): {
  duration: number;
  easing: string;
} {
  const first = Array.isArray(specs) ? specs[0] : specs;
  if (!first) return { duration: 250, easing: 'ease' };
  const t = resolveTiming(first);
  return { duration: t.duration, easing: t.easing };
}
