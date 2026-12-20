export {
  validateTourConfig,
  generateTourTemplate,
  starterTour,
  formatValidationOutput,
} from './validate';
export type { ValidateResult } from './validate';

export { migrate, formatMigrationResult } from './migrate';
export type { SourceLibrary, MigrationResult } from './migrate';
export {
  compileTours,
  compileToursWithReport,
  scanTourFiles,
  formatCompileReport,
} from './compile';
export type {
  CompileOptions,
  CompileReport,
  CompileStepEntry,
  DetailedCompileReport,
} from './compile';

export { generateTour, formatGeneratedPreview, CAPTURE_DOM_PROBE } from './generate';
export type { GenerateOptions, GenerateResult } from './generate';

export { checkTours, formatCheckReport, resolveProbe } from './check';
export type {
  CheckOptions,
  CheckReport,
  CheckStatus,
  StepCheck,
  TourCheck,
  CheckBrowser,
  CheckPage,
} from './check';

export { defineConfig, findConfig, loadConfig, editDistance, CONFIG_FILES } from './config';
export type { WalkLoomCLIConfig, LoadedConfig } from './config';

export {
  buildPreviewPage,
  startPreviewServer,
  previewInApp,
  loadTourFile,
  watchFile,
  globalBundlePath,
} from './preview';
export type { PreviewServer, PreviewBrowser, PreviewPage } from './preview';

export { generateTourCode, CODEGEN_TARGETS } from '@walkloom/devtools/codegen';
export type { CodegenTarget, CodegenResult } from '@walkloom/devtools/codegen';

export { buildInApp, builderBundlePath, BUILD_STORAGE_KEY } from './build';
export {
  launchDevTools,
  playwrightLauncher,
  normalizeAppUrl,
  resolveExtensionPath,
  defaultProfileDir,
  waitForServer,
  formatDevToolsBanner,
  DevToolsLaunchError,
} from './devtools';
export type {
  DevToolsOptions,
  DevToolsSession,
  DevToolsContext,
  DevToolsPage,
  PersistentLauncher,
  PersistentLaunchOptions,
} from './devtools';
export type { BuildBrowser, BuildPage, BuildSession } from './build';

export {
  runCodemod,
  codemodSource,
  collectSourceFiles,
  formatCodemodReport,
  CODEMOD_SOURCES,
} from './codemod';
export type { CodemodSource, CodemodFile, CodemodReport } from './codemod';
export { migrateFromAppcues } from './migrate';

export {
  runReview,
  reviewPathFor,
  readReviewFile,
  writeReviewFile,
  REVIEW_ACTIONS,
} from './review';
export type { ReviewCommand, ReviewRunOptions } from './review';

export {
  buildVoiceAssets,
  createBuiltinSynthesizer,
  formatVoiceBuildReport,
  renderWebVTT,
} from './voice';
export type {
  TTSProviderName,
  TTSSynthesisRequest,
  TTSSynthesizer,
  VoiceBuildOptions,
  VoiceBuildReport,
} from './voice';

export {
  SITE_INDEX_PROBE,
  checkSiteIndex,
  formatIndexCheckReport,
  formatIndexReport,
  indexSite,
} from './index-site';
export type {
  IndexCheckIssue,
  IndexCheckReport,
  IndexSiteOptions,
  IndexSiteReport,
} from './index-site';

export { healTourSelectors, applyHealPatches, formatHealReport } from './heal';
export type { HealCandidate, HealOptions, HealPatch, HealReport, HealUnresolved } from './heal';

export { evalIntents, formatEvalReport } from './eval';
export type { EvalIssue, EvalOptions, EvalReport } from './eval';

export { parseSitemapXml, ingestMarkdownToSnippets, mergeSnippetsIntoSiteIndex } from './ingest';
export type { ParseSitemapOptions } from './ingest';
