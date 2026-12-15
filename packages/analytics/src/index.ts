export { AnalyticsCollector } from './collector';
export type { TourAnalytics, StepAnalytics, NavigationEntry } from './collector';

export { AnalyticsReporter } from './reporter';
export type {
  AnalyticsEvent,
  AnalyticsPayload,
  AnalyticsExporter,
  AssistantTelemetryEvent,
  ReporterConfig,
  PrivacyOptions,
  ConsentRecord,
} from './reporter';

export {
  getAnonymousId,
  resetAnonymousId,
  browserOptedOut,
  pseudonymize,
  exportLocalData,
  deleteLocalData,
  WALKLOOM_PREFIXES,
} from './privacy';

export { trackExporter, ga4Exporter, consoleExporter, eventsToCSV } from './exporters';

export {
  ABTestEngine,
  computeABResults,
  twoProportionPValue,
  launchDarklyAssigner,
  statsigAssigner,
  growthbookAssigner,
} from './ab-testing';
export type {
  ABTest,
  ABVariant,
  ABTestResults,
  ABVariantResult,
  ABTestEngineOptions,
  ABExperimentEvent,
  ABVariantCounts,
  VariantAssigner,
} from './ab-testing';

export { FunnelTracker } from './funnel';
export type { FunnelData, FunnelStep, DropOffInfo } from './funnel';

// Charts and the full dashboard: `@walkloom/analytics/dashboard`.
// Aggregation (segments, trends, journeys): `@walkloom/analytics/insights`.

export { ActivationTracker, computeActivationLift } from './activation';
export type {
  ActivationConfig,
  ActivationRecord,
  ActivationCohort,
  ActivationLift,
  CohortSummary,
} from './activation';
