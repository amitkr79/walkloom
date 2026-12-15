import { forwardRef, type ReactNode } from 'react';
import type { StepConfig, StepRenderContext } from '@walkloom/core';

/**
 * Renders a step's UI from the step's live context. Returned nodes are mounted
 * through a portal into WalkLoom's positioned container, so they stay inside
 * your React tree: context, theme providers and hooks all work normally.
 */
export type StepRenderFn = (ctx: StepRenderContext) => ReactNode;

export interface StepProps extends Omit<StepConfig, 'render'> {
  /**
   * A string is used as the step's body. A function takes over rendering
   * entirely — WalkLoom still resolves and spotlights the target and keeps
   * the container glued to it, but every pixel inside is yours.
   */
  children?: ReactNode | StepRenderFn;
}

/** Declarative step. Renders nothing; `<Tour>` reads its props. Accepts ref for type safety. */
export const Step = /* @__PURE__ */ forwardRef<unknown, StepProps>(function Step(_props, _ref) {
  return null;
});
