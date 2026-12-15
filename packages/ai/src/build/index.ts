/**
 * `@walkloom/ai/build`: build-time and tooling APIs (CLI, CI, servers, editors).
 * Kept out of the main entry so browser bundles only carry the runtime.
 */
export {
  refineTourFromPrompt,
  buildMultiPageTour,
  exportTourConfig,
  matchesSerializedElement,
} from './tour-tools';
export type { RefineTourResult, PageSnapshot, MultiPageTourDraft } from './tour-tools';

export { ContentReviewWorkflow } from '../content-workflow';
export type {
  ContentReviewStatus,
  ContentOrigin,
  ContentRevision,
  ContentWorkflowItem,
  ContentDiff,
} from '../content-workflow';

export {
  validateProviderKey,
  detectProviderConfig,
  resolveProvider,
  checkProviderHealth,
} from '../providers/registry';
export type {
  BuiltinProviderName,
  KeyValidationResult,
  DetectedProvider,
  ResolveProviderOptions,
  ProviderHealth,
} from '../providers/registry';
