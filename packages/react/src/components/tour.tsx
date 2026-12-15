import {
  Children,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  WalkLoomEngine,
  type WalkLoomConfig,
  type StepConfig,
  type StepRenderContext,
} from '@walkloom/core';
import { WalkLoomUI, type WalkLoomUIConfig } from '@walkloom/ui';
import { useWalkLoomContext } from '../context';
import { Step, type StepProps, type StepRenderFn } from './step';

type EngineOptions = Omit<
  WalkLoomConfig,
  'id' | 'steps' | 'onStart' | 'onComplete' | 'onSkip' | 'onError' | 'onStepChange'
>;

export interface TourProps extends EngineOptions {
  id: string;
  /** `<Step>` children, or use `steps` for config-driven tours. */
  children?: ReactNode;
  steps?: StepConfig[];

  /**
   * `manual` (default): call `start()` yourself. `page-load`: start on mount.
   * `first-visit`: start on mount unless a previous session completed or
   * skipped it (enables persistence automatically).
   */
  trigger?: 'manual' | 'first-visit' | 'page-load';
  autoStartDelay?: number;

  /** UI options for this tour; overrides the provider default. `false` = headless. */
  ui?: WalkLoomUIConfig | false;
  /**
   * DOM element to portal the UI into. Escapes z-index stacking contexts by
   * rendering the overlay/tooltip at the specified location (default: document.body).
   */
  portalContainer?: HTMLElement;

  onStart?: WalkLoomConfig['onStart'];
  onComplete?: WalkLoomConfig['onComplete'];
  onSkip?: WalkLoomConfig['onSkip'];
  onError?: WalkLoomConfig['onError'];
  onStepChange?: WalkLoomConfig['onStepChange'];
}

export interface TourRef {
  getEngine(): WalkLoomEngine | undefined;
}

/** What `<Tour>` currently has portalled into WalkLoom's container. */
interface ActivePortal {
  container: HTMLElement;
  ctx: StepRenderContext;
  render: StepRenderFn;
  /** Distinguishes consecutive mounts so React remounts rather than patches. */
  key: number;
}

function stepsFromChildren(
  children: ReactNode,
  mount: (portal: ActivePortal | null) => void,
  nextKey: () => number,
): StepConfig[] {
  const steps: StepConfig[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<StepProps>(child) || child.type !== Step) return;
    const { children: body, content, ...rest } = child.props;

    if (typeof body === 'function') {
      const render = body as StepRenderFn;
      steps.push({
        ...rest,
        content,
        // The core calls this with its positioned container; we answer with a
        // portal so the content renders inside the host's React tree. The
        // returned cleanup unmounts it when the step hides.
        render: (container, ctx) => {
          mount({ container, ctx, render, key: nextKey() });
          return () => mount(null);
        },
      });
      return;
    }
    steps.push({ ...rest, content: typeof body === 'string' ? body : content });
  });
  return steps;
}

/**
 * Serializable fingerprint of the steps. The engine is rebuilt only when this
 * changes, so inline step arrays and re-renders don't reset a running tour.
 */
function stepsKey(steps: StepConfig[]): string {
  return JSON.stringify(steps, (_key, value) =>
    typeof value === 'function' || value instanceof Element ? undefined : value,
  );
}

/**
 * Declares a tour. Renders nothing itself; the engine and default UI are
 * created after mount (SSR- and StrictMode-safe) and destroyed on unmount.
 *
 * Accepts a ref exposing `{ getEngine() }` for imperative access.
 */
export const Tour = /* @__PURE__ */ forwardRef<TourRef, TourProps>(function Tour(props, ref) {
  const { registry, ui: defaultUI } = useWalkLoomContext();
  const {
    id,
    children,
    steps: stepsProp,
    trigger = 'manual',
    autoStartDelay = 0,
    ui,
    headless,
    portalContainer,
  } = props;

  const [portal, setPortal] = useState<ActivePortal | null>(null);
  const portalKey = useRef(0);
  const nextKey = useCallback(() => ++portalKey.current, []);

  const steps = useMemo(
    () => stepsProp ?? stepsFromChildren(children, setPortal, nextKey),
    [stepsProp, children, nextKey],
  );
  const key = stepsKey(steps);

  // Latest props for callbacks, read at call time so they never go stale.
  const propsRef = useRef(props);
  const stepsRef = useRef(steps);
  useEffect(() => {
    propsRef.current = props;
    stepsRef.current = steps;
  });

  const uiConfig = ui ?? defaultUI;
  const uiKey = uiConfig === false || headless ? 'none' : stepsKey([uiConfig as StepConfig]);

  const engineRef = useRef<WalkLoomEngine | undefined>(undefined);
  useImperativeHandle(ref, () => ({ getEngine: () => engineRef.current }), []);

  useEffect(() => {
    const p = propsRef.current;
    const engine = new WalkLoomEngine({
      ...p,
      id,
      steps: stepsRef.current,
      persistence: p.persistence ?? (trigger === 'first-visit' ? { enabled: true } : undefined),
      onStart: (s) => propsRef.current.onStart?.(s),
      onComplete: (s) => propsRef.current.onComplete?.(s),
      onSkip: (s, step, reason) => propsRef.current.onSkip?.(s, step, reason),
      onError: (e, ctx) => propsRef.current.onError?.(e, ctx),
      onStepChange: (from, to) => propsRef.current.onStepChange?.(from, to),
    });

    engineRef.current = engine;
    const resolvedUIConfig =
      uiKey === 'none'
        ? null
        : { ...(uiConfig || {}), ...(portalContainer ? { container: portalContainer } : {}) };
    const ui = resolvedUIConfig ? new WalkLoomUI(engine, resolvedUIConfig) : null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    void (async () => {
      await ui?.init();
      if (cancelled) return;
      registry.register(id, engine);

      if (trigger === 'manual') return;
      if (trigger === 'first-visit') {
        const saved = await engine.getSavedProgress();
        // Finished or dismissed tours stay closed; interrupted ones start again.
        if (cancelled || saved?.completed || saved?.dismissed) return;
      }
      timer = setTimeout(() => {
        if (!cancelled) void engine.start();
      }, autoStartDelay);
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      engineRef.current = undefined;
      registry.unregister(id, engine);
      ui?.destroy();
      engine.destroy();
    };
    // uiConfig is captured via uiKey; engine options via propsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, id, key, trigger, autoStartDelay, uiKey, portalContainer]);

  // A render-function step mounts here, inside the host's tree, through a
  // portal into the container WalkLoom positioned for it.
  if (!portal) return null;
  return createPortal(portal.render(portal.ctx), portal.container, String(portal.key));
});
