import type { IntentConfig, IntentSignal, TargetConfig } from '../types';
import { resolveTarget } from '../targeting/resolver';

/**
 * Intent signals: start a tour because the user looks like they need it, not
 * because a timer expired.
 *
 * The research behind this is blunt — click-triggered tours complete at ~67%
 * against ~31% for delay-triggered, and manual at ~49% against ~17% for
 * auto-start. A timer measures our patience; these measure theirs.
 */

const VISIT_PREFIX = 'walkloom_visits_';

export function normalizeIntent(
  intent: IntentConfig | IntentSignal | undefined,
): IntentConfig | null {
  if (!intent) return null;
  return typeof intent === 'string' ? { signal: intent } : intent;
}

/** Visit counter, incremented once per page load per tour. */
export function recordVisit(tourId: string): number {
  try {
    const key = `${VISIT_PREFIX}${tourId}`;
    const next = Number(localStorage.getItem(key) ?? '0') + 1;
    localStorage.setItem(key, String(next));
    return next;
  } catch {
    return 1; // storage unavailable: behave as a first visit
  }
}

export function readVisits(tourId: string): number {
  try {
    return Number(localStorage.getItem(`${VISIT_PREFIX}${tourId}`) ?? '0');
  } catch {
    return 0;
  }
}

function targetOf(target: string | TargetConfig | undefined): HTMLElement | null {
  return target ? (resolveTarget(target)?.element ?? null) : null;
}

/**
 * Starts watching for `intent` and calls `onFire` once, the first time the
 * signal is seen. Returns a cleanup function.
 */
export function watchIntent(intent: IntentConfig, tourId: string, onFire: () => void): () => void {
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    onFire();
  };

  switch (intent.signal) {
    case 'exit-intent':
      return watchExitIntent(fire);
    case 'rage-click':
      return watchRageClick(intent, fire);
    case 'hesitation':
      return watchHesitation(intent, fire);
    case 'dwell':
      return watchDwell(intent, fire);
    case 'scroll-depth':
      return watchScrollDepth(intent, fire);
    case 'repeat-visit': {
      if (readVisits(tourId) >= (intent.visit ?? 2)) queueMicrotask(fire);
      return () => {};
    }
    default:
      return () => {};
  }
}

/**
 * The pointer leaves the top of the document toward the browser chrome — the
 * classic "about to close the tab" tell. Pointer-only, so it never fires on
 * touch devices; pair it with another signal for mobile.
 */
function watchExitIntent(fire: () => void): () => void {
  const onOut = (event: MouseEvent) => {
    // `relatedTarget === null` means the pointer left the document entirely,
    // rather than moving between two elements inside it.
    if (event.relatedTarget === null && event.clientY <= 0) fire();
  };
  document.addEventListener('mouseout', onOut);
  return () => document.removeEventListener('mouseout', onOut);
}

/**
 * Repeated clicks in the same place: the user expects something to happen and
 * it is not happening. `count` clicks within `window` ms on one element.
 */
function watchRageClick(intent: IntentConfig, fire: () => void): () => void {
  const needed = intent.count ?? 3;
  const span = intent.window ?? 800;
  const scoped = intent.target;

  let last: EventTarget | null = null;
  let times: number[] = [];

  const onClick = (event: MouseEvent) => {
    if (scoped) {
      const el = targetOf(scoped);
      if (!el || !(event.target instanceof Node) || !el.contains(event.target)) return;
    }
    const now = Date.now();
    if (event.target !== last) {
      last = event.target;
      times = [];
    }
    times = times.filter((t) => now - t < span);
    times.push(now);
    if (times.length >= needed) fire();
  };

  document.addEventListener('click', onClick, { capture: true, passive: true });
  return () => document.removeEventListener('click', onClick, { capture: true });
}

/**
 * The pointer hovers near a control without using it. Strong "I'm not sure
 * what this does" signal, and the cheapest place to offer help.
 */
function watchHesitation(intent: IntentConfig, fire: () => void): () => void {
  const dwell = intent.duration ?? 1500;
  const radius = intent.radius ?? 40;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onMove = (event: PointerEvent) => {
    const el = targetOf(intent.target);
    if (!el) {
      clear();
      return;
    }
    const r = el.getBoundingClientRect();
    // Distance from the target's box, zero when the pointer is inside it.
    const dx = Math.max(r.left - event.clientX, 0, event.clientX - r.right);
    const dy = Math.max(r.top - event.clientY, 0, event.clientY - r.bottom);
    const near = Math.hypot(dx, dy) <= radius;

    if (near && timer === null) timer = setTimeout(fire, dwell);
    else if (!near) clear();
  };

  // Acting on the control means they were not hesitating after all.
  const onAct = () => clear();

  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('click', onAct, { capture: true, passive: true });
  document.addEventListener('keydown', onAct, { capture: true });
  return () => {
    clear();
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('click', onAct, { capture: true });
    document.removeEventListener('keydown', onAct, { capture: true });
  };
}

/**
 * Active time on the page. Unlike a plain delay this stops counting while the
 * tab is hidden and while the user is doing nothing, so "30 seconds in" means
 * thirty seconds of actual attention rather than a backgrounded tab.
 */
function watchDwell(intent: IntentConfig, fire: () => void): () => void {
  const needed = intent.duration ?? 30_000;
  const idleAfter = intent.idleAfter ?? 15_000;

  let active = 0;
  let since = Date.now();
  let lastInput = Date.now();
  let counting = typeof document === 'undefined' || !document.hidden;

  const flush = () => {
    if (!counting) return;
    const now = Date.now();
    // Time after the user went idle does not count as attention.
    const until = Math.min(now, lastInput + idleAfter);
    if (until > since) active += until - since;
    since = now;
  };

  const tick = () => {
    flush();
    if (active >= needed) fire();
  };

  const onInput = () => {
    flush();
    lastInput = Date.now();
    since = Date.now();
  };

  const onVisibility = () => {
    if (document.hidden) {
      flush();
      counting = false;
    } else {
      counting = true;
      since = Date.now();
      lastInput = Date.now();
    }
  };

  const interval = setInterval(tick, 1000);
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const) {
    document.addEventListener(name, onInput, opts);
  }
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    clearInterval(interval);
    for (const name of ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const) {
      document.removeEventListener(name, onInput, opts);
    }
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** The user has read this far down, so they are engaged rather than bouncing. */
function watchScrollDepth(intent: IntentConfig, fire: () => void): () => void {
  const depth = intent.depth ?? 0.6;

  const check = () => {
    const doc = document.documentElement;
    const scrollable = doc.scrollHeight - doc.clientHeight;
    // A page that does not scroll is trivially "fully read".
    const fraction = scrollable <= 0 ? 1 : (window.scrollY + doc.clientHeight) / doc.scrollHeight;
    if (fraction >= depth) fire();
  };

  window.addEventListener('scroll', check, { passive: true });
  check();
  return () => window.removeEventListener('scroll', check);
}
