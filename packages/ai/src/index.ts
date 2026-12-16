export type {
  AIProvider,
  AIProviderConfig,
  AITargetResult,
  AIUsage,
  ContentContext,
  GeneratedContent,
  GeneratedTourStep,
  UserSignal,
  UserLevel,
  UserClassification,
} from './providers';

export { ClaudeProvider } from './providers/claude';
export type { ClaudeProviderConfig } from './providers/claude';
export { GeminiProvider } from './providers/gemini';
export type { GeminiProviderConfig } from './providers/gemini';
export { OpenAIProvider } from './providers/openai';
export type { OpenAIProviderConfig } from './providers/openai';
export { CustomProvider } from './providers/custom';
export type { CustomProviderConfig } from './providers/custom';
export { GuardedProvider, guardProvider } from './providers/guard';
export type { ProviderGuardConfig } from './providers/guard';
export { createSpendLimiter, memorySpendStore } from './providers/spend';
export type {
  SpendLimiter,
  SpendLimiterOptions,
  SpendLimit,
  SpendLimits,
  SpendReservation,
  SpendScope,
  SpendStore,
  SpendTotals,
} from './providers/spend';
export {
  StructuredProvider,
  AIRefusalError,
  AIResponseError,
  AIBudgetExceededError,
  AIRateLimitError,
} from './providers/base';

export {
  SemanticTargeter,
  TargetCache,
  serializeDOM,
  scoreElement,
  rankElements,
  buildStableSelector,
  fnv1aHash,
} from './semantic-targeting';
export type { TargetCandidate, SemanticTargeterOptions } from './semantic-targeting';

export { ContentGenerator } from './content-generation';
export type {
  StepContentConfig,
  ContentLength,
  ContentFormat,
  ContentTemplate,
} from './content-generation';

export { AdaptiveEngine } from './adaptive';
export type { AdaptiveConfig, AdaptiveRecommendation } from './adaptive';
export {
  DEFAULT_DECISION_TREE,
  compileThresholdsToTree,
  evaluateDecisionTree,
  extractBehaviorFeatures,
  selectDecisionTreeVariant,
} from './decision-tree';
export type {
  AdaptiveActionType,
  BehaviorFeatures,
  DecisionLeaf,
  DecisionBranch,
  DecisionTreeNode,
  DecisionThresholds,
  DecisionTreeVariant,
} from './decision-tree';

export { trackBehavior } from './behavior';
export type { BehaviorTrackingOptions } from './behavior';
export { attachAdaptive } from './adaptive-runtime';
export type { AdaptiveRuntimeOptions } from './adaptive-runtime';

export { buildTourFromPrompt } from './tour-builder';
export type { BuildTourOptions } from './tour-builder';
// Build-time tooling (refine/multi-page/export, review workflow, provider
// registry) lives in `@walkloom/ai/build` to keep runtime bundles small.

export { redisSpendStore, kvSpendStore } from './providers/stores';
export type { RedisLike, KVNamespaceLike } from './providers/stores';
