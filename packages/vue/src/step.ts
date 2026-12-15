import { defineComponent, type PropType } from 'vue';
import type { Placement, StepType } from '@walkloom/core';

/**
 * Declarative step marker. Use as a slot child of `<WalkLoomTour>`:
 *
 * ```vue
 * <WalkLoomTour id="demo">
 *   <TourStep target="save" title="Save your work" />
 *   <TourStep target="publish" title="Then publish" />
 * </WalkLoomTour>
 * ```
 *
 * Renders nothing — the tour reads each step's props.
 */
export const TourStep = /* @__PURE__ */ defineComponent({
  name: 'TourStep',
  props: {
    target: { type: String, default: undefined },
    title: { type: String, default: undefined },
    content: { type: String, default: undefined },
    placement: { type: String as PropType<Placement>, default: undefined },
    type: { type: String as PropType<StepType>, default: undefined },
    canGoBack: { type: Boolean, default: undefined },
    canSkip: { type: Boolean, default: undefined },
    data: { type: Object as PropType<Record<string, unknown>>, default: undefined },
  },
  render() {
    return null;
  },
});
