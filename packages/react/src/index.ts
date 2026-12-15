export { WalkLoomProvider, useTourEngine, TourRegistry } from './context';
export type { WalkLoomProviderProps } from './context';

export { useTour, useTourProgress, useTourEvent } from './hooks/use-tour';
export type { UseTourReturn } from './hooks/use-tour';
export { useStep } from './hooks/use-step';
export type { UseStepReturn } from './hooks/use-step';

export { Tour } from './components/tour';
export type { TourProps, TourRef } from './components/tour';
export { Step } from './components/step';
export type { StepProps } from './components/step';
export { Checklist, Hotspot } from './components/widgets';
export type { ChecklistProps, HotspotProps } from './components/widgets';

export { withTour } from './hoc';
export type { WithTourProps } from './hoc';

export { reactRouter, nextPagesRouter, useRouterAdapter } from './router';
export type { ReactRouterLike, NextPagesRouterLike } from './router';
export type { RouterAdapter } from '@walkloom/core/multipage';

export type {
  WalkLoomConfig,
  TourState,
  TourProgress,
  ResolvedStep,
  StepConfig,
  Placement,
  StepType,
  TourStatus,
  TourContext,
} from '@walkloom/core';
export type { WalkLoomUIConfig, ThemeName } from '@walkloom/ui';
