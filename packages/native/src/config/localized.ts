import type { Placement, StepConfig } from '@walkloom/core';
import type { NativeStepMeta } from '../types';

export interface LocalizedStepTranslation {
  title: string;
  description: string;
  /** Optional pre-recorded audio URL or asset key for this locale. */
  audioUrl?: string;
}

/**
 * Declarative multi-language step schema modelled after Rahi Seva's
 * `tourGuideConfig.ts`, mapped cleanly onto Walkloom `StepConfig[]`.
 */
export interface LocalizedNativeStepConfig<TLang extends string = string> {
  /** Target name registered via `<TourTarget name>` or `useTourTarget(name)`. */
  name: string;
  translations: Record<TLang, LocalizedStepTranslation>;
  position?: Placement | 'center';
  highlightOffsetX?: number;
  highlightOffsetY?: number;
  highlightPadding?: number;
  borderRadius?: number;
  shape?: 'rect' | 'circle';
  tooltipSpacing?: number;
  tooltipOffsetX?: number;
  tooltipOffsetY?: number;
  compactLayout?: boolean;
  tabBarHeight?: number;
  bottomScrollPadding?: number;
  enableAutoScroll?: boolean;
  spotlightBorderColor?: string;
  spotlightBorderWidth?: number;
  variant?: NativeStepMeta['variant'];
}

export interface BuildLocalizedStepsOptions<TLang extends string = string> {
  /** Preferred language code. */
  language: TLang;
  /** Fallback language used if `language` is missing on a step. */
  fallbackLanguage?: TLang;
  /** Optional filter of registered target names; omits steps whose target isn't present. */
  availableTargets?: ReadonlySet<string> | readonly string[];
}

/**
 * Converts Rahi Seva–style multi-language step configs into Walkloom
 * `StepConfig[]`, preserving all native layout & spotlight overrides inside
 * `step.data.native` and populating `step.voice`.
 */
export function buildLocalizedNativeSteps<TLang extends string = string>(
  configs: readonly LocalizedNativeStepConfig<TLang>[],
  options: BuildLocalizedStepsOptions<TLang>,
): StepConfig[] {
  const { language, fallbackLanguage, availableTargets } = options;
  const allow = availableTargets
    ? availableTargets instanceof Set
      ? availableTargets
      : new Set(availableTargets)
    : null;

  const steps: StepConfig[] = [];

  for (const item of configs) {
    if (allow && !allow.has(item.name)) continue;

    const translation =
      item.translations[language] ??
      (fallbackLanguage ? item.translations[fallbackLanguage] : undefined) ??
      Object.values<LocalizedStepTranslation>(item.translations)[0];

    if (!translation) continue;

    const native: NativeStepMeta = {
      highlightOffsetX: item.highlightOffsetX,
      highlightOffsetY: item.highlightOffsetY,
      highlightPadding: item.highlightPadding,
      borderRadius: item.borderRadius,
      shape: item.shape,
      tooltipSpacing: item.tooltipSpacing,
      tooltipOffsetX: item.tooltipOffsetX,
      tooltipOffsetY: item.tooltipOffsetY,
      compactLayout: item.compactLayout,
      tabBarHeight: item.tabBarHeight,
      bottomScrollPadding: item.bottomScrollPadding,
      enableAutoScroll: item.enableAutoScroll,
      spotlightBorderColor: item.spotlightBorderColor,
      spotlightBorderWidth: item.spotlightBorderWidth,
      variant: item.variant,
    };

    const isCenter = item.position === 'center';

    const placement: Placement | undefined = item.position === 'center' ? 'auto' : item.position;

    steps.push({
      id: item.name,
      target: item.name,
      type: isCenter ? 'modal' : 'tooltip',
      title: translation.title,
      content: translation.description,
      placement,
      scrollIntoView: item.enableAutoScroll === false ? false : undefined,
      spotlight: {
        padding: item.highlightPadding,
        borderRadius: item.borderRadius,
        shape: item.shape,
      },
      voice: {
        script: `${translation.title}. ${translation.description}`,
        lang: language,
        url: translation.audioUrl,
      },
      data: { native },
    });
  }

  return steps;
}
