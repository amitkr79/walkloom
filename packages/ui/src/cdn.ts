/**
 * Entry of the CDN build (`dist/cdn/index.js`): the whole API as ES modules,
 * core and Floating UI included, for `<script type="module">`, except the
 * experience packs. Those are fetched on demand: name one (`pack: 'neon'`,
 * `setPack('neon')`, `loadPack('neon')`) and only its chunk downloads. The
 * pack objects themselves are in `dist/cdn/packs.js`.
 *
 * Imports come from leaf modules, never `./index` or `./packs`: esbuild
 * splits code by which modules are reachable, so reaching the pack registry
 * would put every pack in the entry's chunks. A test keeps this list in step
 * with `./index`.
 */
export * from '@walkloom/core';
export {
  corporateTheme,
  darkTheme,
  defaultTheme,
  glassTheme,
  minimalTheme,
  neonTheme,
  playfulTheme,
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
export { resolveMotionLayers } from './packs/layers';
export { loadPack, loadedPack, resolvePackAsync } from './packs/load';
export { buildPackCss, injectPackStyles, removePackStyles } from './packs/inject';
export {
  animations,
  defineAnimation,
  composeAnimations,
  solveSpring,
  removeMotionStyles,
} from './motion';
export { TooltipRenderer } from './components/tooltip';
export { ModalRenderer, resolveModalAnchor } from './components/modal';
export { SlideoutRenderer } from './components/slideout';
export { BannerManager } from './components/banner';
export { BeaconRenderer } from './components/beacon';
export { HotspotManager } from './components/hotspot';
export { ProgressIndicator, formatStepLabel } from './components/progress';
export { ChecklistWidget, CHECKLIST_LAUNCHER_VARIANTS } from './components/checklist';
export { LetterboxChrome } from './components/chrome';
export { WalkLoomUI } from './renderer';
export { highlight } from './highlight';
export { setClassPrefix, getClassPrefix } from './dom';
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
export { defineWalkLoomElements } from './elements';
export type * from './index';
