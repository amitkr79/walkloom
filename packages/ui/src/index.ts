// Themes & styles
export {
  defaultTheme,
  darkTheme,
  glassTheme,
  minimalTheme,
  playfulTheme,
  corporateTheme,
  neonTheme,
  themes,
  resolveTheme,
  themeToCustomProperties,
  injectThemeStyles,
  removeThemeStyles,
  getBaseStyles,
  injectBaseStyles,
  injectChecklistStyles,
  removeBaseStyles,
  COMPONENT_STYLES,
} from './styles';
export type { WalkLoomTheme, ThemeName, ThemeInput } from './styles';

// Experience packs
export {
  defaultPack,
  darkPack,
  glassPack,
  minimalPack,
  playfulPack,
  corporatePack,
  neonPack,
  cinematicPack,
  cinematicTheme,
  sketchPack,
  sketchTheme,
  commercePack,
  commerceTheme,
  trailerPack,
  trailerTheme,
  gamingPack,
  gamingTheme,
  packs,
  resolvePack,
  resolveMotionLayers,
  loadPack,
  loadedPack,
  resolvePackAsync,
  buildPackCss,
  injectPackStyles,
  removePackStyles,
} from './packs';
export type {
  WalkLoomPack,
  PackComponentOverrides,
  ComponentTokens,
  AnimationSpec,
  SpringConfig,
  StaggerConfig,
  PackMotion,
  PackCamera,
  PackFrame,
  PackSound,
  PackName,
  PackInput,
} from './packs';

// Motion system (CSS-keyframe compiler, spring physics, stagger, composition)
export {
  animations,
  defineAnimation,
  composeAnimations,
  solveSpring,
  removeMotionStyles,
} from './motion';
export type { AnimationPair, PresetOptions, SpringSolution, ResolvedMotion } from './motion';

// Components
export { TooltipRenderer } from './components/tooltip';
export type { TooltipOptions } from './components/tooltip';
export { ModalRenderer, resolveModalAnchor } from './components/modal';
export type {
  ModalOptions,
  ModalAnchor,
  ModalField,
  ModalFieldType,
  ModalFormValues,
  ModalSubStep,
} from './components/modal';
export { SlideoutRenderer } from './components/slideout';
export type { SlideoutOptions, SlideoutSide } from './components/slideout';
export { BannerManager } from './components/banner';
export type { BannerOptions } from './components/banner';
export { BeaconRenderer } from './components/beacon';
export type { BeaconOptions, BeaconCorner } from './components/beacon';
export { HotspotManager } from './components/hotspot';
export type { HotspotConfig, HotspotManagerOptions } from './components/hotspot';
export { ProgressIndicator, formatStepLabel } from './components/progress';
export type { ProgressOptions, ProgressStyle, StepOfFormatter } from './components/progress';
export { ChecklistWidget, CHECKLIST_LAUNCHER_VARIANTS } from './components/checklist';
export type {
  ChecklistConfig,
  ChecklistItem,
  ChecklistItemState,
  ChecklistCompletion,
  ChecklistPosition,
  ChecklistBanner,
  ChecklistLauncherVariant,
  ChecklistLauncherShape,
  ChecklistLauncherIcon,
  ChecklistLauncherProgress,
  ChecklistLauncherConfig,
  ChecklistLauncherInput,
} from './components/checklist';
export { LetterboxChrome } from './components/chrome';

// Orchestrator & one-off highlight
export { WalkLoomUI } from './renderer';
export type { WalkLoomUIConfig, WalkLoomUILabels } from './renderer';
export { highlight } from './highlight';
export type { HighlightOptions, HighlightHandle } from './highlight';

// Content safety
export type { HTMLSanitizer, ContentOptions } from './dom';

// Custom class prefix (adds `<prefix>-*` beside each `walkloom-*` class)
export { setClassPrefix, getClassPrefix } from './dom';

// SVG shape system
export {
  rectPath,
  blobPath,
  speechBubblePath,
  handDrawnRectPath,
  shieldPath,
  ellipsePath,
  shapeGenerators,
  SeededRandom,
  wobblePath,
  doubleStrokePath,
  wobblePoints,
  ShapeDecoration,
  resolveShapeConfig,
  TextAnnotation,
  AnnotationManager,
} from './shapes';
export type {
  ShapeName,
  WobbleConfig,
  TooltipShapeConfig,
  SpotlightShapeConfig,
  AnnotationStyle,
  AnnotationConfig,
  StepHighlight,
  PackShape,
  PathOptions,
} from './shapes';

// Web components
export { defineWalkLoomElements } from './elements';
