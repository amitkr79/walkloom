import {
  WalkLoomEngine,
  type StepConfig,
  type StepType,
  type Placement,
  type TourEventMap,
} from '@walkloom/core';
import { WalkLoomUI } from './renderer';
import type { ThemeName } from './styles/variables';

/** Engine events re-dispatched as DOM `CustomEvent`s named `walkloom:<event>`. */
const FORWARDED_EVENTS = [
  'tour:start',
  'tour:complete',
  'tour:skip',
  'tour:error',
  'step:show',
  'step:hide',
] as const satisfies ReadonlyArray<keyof TourEventMap>;

export interface DefineElementsOptions {
  /** Tag for the tour element (default `walk-loom`). */
  tourTag?: string;
  /** Tag for step elements (default `tour-step`). */
  stepTag?: string;
}

/**
 * Registers `<walk-loom>` and `<tour-step>` custom elements so tours can be
 * declared in plain HTML or any framework. Safe to call more than once and a
 * no-op outside the browser.
 *
 * ```html
 * <walk-loom tour-id="onboarding" theme="dark" auto-start>
 *   <tour-step target="new-project" title="Create a project" placement="right">
 *     Start here.
 *   </tour-step>
 * </walk-loom>
 * ```
 */
export function defineWalkLoomElements(options: DefineElementsOptions = {}): void {
  if (typeof window === 'undefined' || typeof customElements === 'undefined') return;
  const tourTag = options.tourTag ?? 'walk-loom';
  const stepTag = options.stepTag ?? 'tour-step';
  if (customElements.get(tourTag)) return;

  class TourStepElement extends HTMLElement {
    toConfig(): StepConfig {
      const attr = (name: string) => this.getAttribute(name) ?? undefined;
      const target =
        attr('target') ?? (attr('selector') ? { selector: attr('selector')! } : undefined);
      return {
        id: attr('step-id'),
        target,
        title: attr('title'),
        content: this.textContent?.trim() || attr('content'),
        type: attr('type') as StepType | undefined,
        placement: attr('placement') as Placement | undefined,
        canSkip: this.getAttribute('can-skip') !== 'false',
        canGoBack: this.getAttribute('can-go-back') !== 'false',
      };
    }
  }

  class WalkLoomElement extends HTMLElement {
    static observedAttributes = ['theme'];

    private engine: WalkLoomEngine | null = null;
    private ui: WalkLoomUI | null = null;
    private disposers: Array<() => void> = [];
    private shadowContainer: HTMLElement | null = null;

    connectedCallback(): void {
      // Steps are declarative content; keep them out of the layout.
      this.style.display = 'none';

      if (this.hasAttribute('shadow-dom')) {
        const shadow = this.attachShadow({ mode: 'open' });
        const container = document.createElement('div');
        shadow.appendChild(container);
        this.shadowContainer = container;
      }

      if (this.hasAttribute('auto-start')) {
        // Defer so child <tour-step> elements are parsed first.
        queueMicrotask(() => void this.start());
      }
    }

    disconnectedCallback(): void {
      this.teardown();
    }

    attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
      if (name === 'theme' && this.ui && value) this.ui.setTheme(value as ThemeName);
    }

    /** Builds the tour from the current child steps and starts it. */
    async start(fromStep = 0): Promise<void> {
      this.teardown();
      const steps = Array.from(this.querySelectorAll<TourStepElement>(stepTag)).map((s) =>
        s.toConfig(),
      );
      const engine = new WalkLoomEngine({ id: this.getAttribute('tour-id') ?? undefined, steps });
      const ui = new WalkLoomUI(engine, {
        theme: (this.getAttribute('theme') as ThemeName | null) ?? undefined,
        ...(this.shadowContainer ? { container: this.shadowContainer } : {}),
      });
      await ui.init();

      for (const event of FORWARDED_EVENTS) {
        this.disposers.push(
          engine.on(event, (detail) => {
            this.dispatchEvent(
              new CustomEvent(`walkloom:${event}`, { detail, bubbles: true, composed: true }),
            );
          }),
        );
      }
      this.engine = engine;
      this.ui = ui;
      await engine.start(fromStep);
    }

    next(): Promise<void> {
      return this.engine?.next() ?? Promise.resolve();
    }

    prev(): Promise<void> {
      return this.engine?.prev() ?? Promise.resolve();
    }

    skip(): Promise<void> {
      return this.engine?.skip('api') ?? Promise.resolve();
    }

    get tour(): WalkLoomEngine | null {
      return this.engine;
    }

    private teardown(): void {
      for (const dispose of this.disposers.splice(0)) dispose();
      this.ui?.destroy();
      this.engine?.destroy();
      this.ui = null;
      this.engine = null;
    }
  }

  customElements.define(stepTag, TourStepElement);
  customElements.define(tourTag, WalkLoomElement);
}
