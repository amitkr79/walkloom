export { WalkLoomPlugin, WalkLoomKey, vTourTarget } from './plugin';
export type { WalkLoomRegistry, WalkLoomPluginOptions } from './plugin';

export { useTour, useCreateTour } from './composables/use-tour';
export type { UseTourReturn, CreateTourOptions } from './composables/use-tour';
export { useStep } from './composables/use-step';
export type { UseStepReturn } from './composables/use-step';

export { WalkLoomTour } from './component';
export { TourStep } from './step';

export { createWalkLoomNuxtPlugin } from './nuxt';
export { useTourPiniaStore } from './pinia';
export type { TourPiniaStore } from './pinia';
export { vueRouter } from './router';
export type { VueRouterLike, VueRouterAdapterOptions } from './router';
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
