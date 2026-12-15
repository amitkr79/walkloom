import { defineComponent, type PropType, type VNode } from 'vue';
import type { StepConfig, WalkLoomConfig } from '@walkloom/core';
import type { WalkLoomUIConfig } from '@walkloom/ui';
import { useCreateTour } from './composables/use-tour';
import { TourStep } from './step';

function stepsFromSlots(children: VNode[]): StepConfig[] {
  const steps: StepConfig[] = [];
  for (const vnode of children) {
    if (vnode.type !== TourStep || !vnode.props) continue;
    const p = vnode.props;
    const step: StepConfig = {};
    if (p.target != null) step.target = p.target;
    if (p.title != null) step.title = p.title;
    if (p.content != null) step.content = p.content;
    if (p.placement != null) step.placement = p.placement;
    if (p.type != null) step.type = p.type;
    if (p.canGoBack != null) step.canGoBack = p.canGoBack;
    if (p.canSkip != null) step.canSkip = p.canSkip;
    if (p.data != null) step.data = p.data;
    steps.push(step);
  }
  return steps;
}

/**
 * Declarative tour: `<WalkLoomTour id="onboarding" :steps="steps" auto-start />`.
 * Renders nothing; control it with `useTour('onboarding')`. Steps and options
 * are read once on mount; change `key` to rebuild the tour.
 *
 * Steps can be provided via the `steps` prop or via `<TourStep>` slot children.
 */
export const WalkLoomTour = /* @__PURE__ */ defineComponent({
  name: 'WalkLoomTour',
  props: {
    id: { type: String, required: true },
    steps: { type: Array as PropType<StepConfig[]>, default: undefined },
    options: {
      type: Object as PropType<Omit<WalkLoomConfig, 'id' | 'steps'>>,
      default: () => ({}),
    },
    ui: { type: [Object, Boolean] as PropType<WalkLoomUIConfig | false>, default: undefined },
    autoStart: { type: Boolean, default: false },
    trigger: {
      type: String as PropType<'manual' | 'first-visit' | 'page-load'>,
      default: undefined,
    },
    autoStartDelay: { type: Number, default: undefined },
    container: { type: Object as PropType<HTMLElement>, default: undefined },
  },
  setup(props, { slots }) {
    // Read slot children once at setup. The warn about "slot invoked outside
    // render" is benign — we only need the static step props, not reactivity.
    let resolvedSteps: StepConfig[];
    if (props.steps) {
      resolvedSteps = props.steps;
    } else if (slots.default) {
      // Suppress Vue's slot-outside-render warning (we're reading static props)
      const prevWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        if (typeof args[0] === 'string' && args[0].includes('Slot "default" invoked outside'))
          return;
        prevWarn(...args);
      };
      resolvedSteps = stepsFromSlots(slots.default());
      console.warn = prevWarn;
    } else {
      resolvedSteps = [];
    }

    useCreateTour(
      props.id,
      { ...props.options, steps: resolvedSteps },
      {
        ui: props.ui,
        autoStart: props.autoStart,
        trigger: props.trigger,
        autoStartDelay: props.autoStartDelay,
        container: props.container,
      },
    );
    return () => null;
  },
});
