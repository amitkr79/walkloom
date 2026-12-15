import { getGlobalNonce } from '@walkloom/core';
export interface WalkLoomTheme {
  colors: {
    primary: string;
    primaryHover: string;
    bg: string;
    text: string;
    textSecondary: string;
    border: string;
    shadow: string;
    overlayBg: string;
    /** Text on primary-colored surfaces. Defaults to white. */
    primaryText?: string;
    /** Hover background for subtle controls. */
    bgHover?: string;
  };
  effects?: {
    /** CSS `backdrop-filter` applied to surfaces (e.g. glass theme). */
    backdropFilter?: string;
  };
  spacing: {
    padding: string;
    gap: string;
    borderRadius: string;
  };
  typography: {
    fontFamily: string;
    fontSizeSm: string;
    fontSizeBase: string;
    fontSizeLg: string;
  };
  transition: {
    duration: string;
    easing: string;
  };
  zIndex: {
    overlay: number;
    tooltip: number;
  };
}

/**
 * Neutral, product-grade default: ink primary, zinc neutrals, hairline
 * borders and layered soft shadows, so the tour reads as part of the host
 * app rather than a third-party widget. Packs override colors as needed.
 */
export const defaultTheme: WalkLoomTheme = {
  colors: {
    primary: '#18181b',
    primaryHover: '#3f3f46',
    bg: '#ffffff',
    text: '#09090b',
    textSecondary: '#52525b',
    border: 'rgba(9, 9, 11, 0.09)',
    shadow: 'rgba(9, 9, 11, 0.10)',
    overlayBg: 'rgba(9, 9, 11, 0.45)',
    bgHover: 'rgba(9, 9, 11, 0.045)',
  },
  spacing: {
    padding: '18px',
    gap: '12px',
    borderRadius: '14px',
  },
  typography: {
    fontFamily:
      'Inter, "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSizeSm: '13px',
    fontSizeBase: '14px',
    fontSizeLg: '15px',
  },
  transition: {
    duration: '220ms',
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
  },
  zIndex: {
    overlay: 99990,
    tooltip: 99999,
  },
};

export const darkTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#fafafa',
    primaryHover: '#e4e4e7',
    bg: '#18181b',
    text: '#fafafa',
    textSecondary: '#a1a1aa',
    border: 'rgba(255, 255, 255, 0.10)',
    shadow: 'rgba(0, 0, 0, 0.45)',
    overlayBg: 'rgba(0, 0, 0, 0.65)',
    primaryText: '#09090b',
    bgHover: 'rgba(255, 255, 255, 0.07)',
  },
}))();

export const glassTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#4f46e5',
    primaryHover: '#4338ca',
    bg: 'rgba(255, 255, 255, 0.72)',
    text: '#1e1e2e',
    textSecondary: '#64748b',
    border: 'rgba(255, 255, 255, 0.3)',
    shadow: 'rgba(0, 0, 0, 0.06)',
    overlayBg: 'rgba(0, 0, 0, 0.3)',
  },
  effects: {
    backdropFilter: 'blur(16px) saturate(180%)',
  },
  spacing: {
    padding: '20px',
    gap: '12px',
    borderRadius: '16px',
  },
}))();

export const minimalTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#171717',
    primaryHover: '#404040',
    bg: '#ffffff',
    text: '#171717',
    textSecondary: '#737373',
    border: '#e5e5e5',
    shadow: 'rgba(0, 0, 0, 0.04)',
    overlayBg: 'rgba(0, 0, 0, 0.4)',
  },
  spacing: {
    padding: '16px',
    gap: '8px',
    borderRadius: '6px',
  },
  typography: {
    ...defaultTheme.typography,
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  },
}))();

export const playfulTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#e11d48',
    primaryHover: '#be123c',
    bg: '#fffbeb',
    text: '#1c1917',
    textSecondary: '#78716c',
    border: '#fed7aa',
    shadow: 'rgba(251, 146, 60, 0.15)',
    overlayBg: 'rgba(0, 0, 0, 0.4)',
  },
  spacing: {
    padding: '24px',
    gap: '14px',
    borderRadius: '20px',
  },
  typography: {
    fontFamily: '"Nunito", "Comic Neue", -apple-system, sans-serif',
    fontSizeSm: '13px',
    fontSizeBase: '15px',
    fontSizeLg: '18px',
  },
  transition: {
    duration: '300ms',
    easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  },
}))();

export const corporateTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#1e40af',
    primaryHover: '#1d4ed8',
    bg: '#ffffff',
    text: '#111827',
    textSecondary: '#6b7280',
    border: '#d1d5db',
    shadow: 'rgba(0, 0, 0, 0.05)',
    overlayBg: 'rgba(0, 0, 0, 0.5)',
  },
  spacing: {
    padding: '20px',
    gap: '12px',
    borderRadius: '8px',
  },
  typography: {
    fontFamily: '"Source Sans Pro", "Segoe UI", Roboto, sans-serif',
    fontSizeSm: '12px',
    fontSizeBase: '14px',
    fontSizeLg: '16px',
  },
}))();

export const neonTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#06b6d4',
    primaryHover: '#22d3ee',
    bg: '#0f172a',
    text: '#e2e8f0',
    textSecondary: '#94a3b8',
    border: '#1e293b',
    shadow: 'rgba(6, 182, 212, 0.15)',
    overlayBg: 'rgba(0, 0, 0, 0.7)',
    primaryText: '#0f172a',
    bgHover: 'rgba(255, 255, 255, 0.08)',
  },
  spacing: {
    padding: '20px',
    gap: '12px',
    borderRadius: '10px',
  },
  transition: {
    duration: '250ms',
    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
  },
}))();

export const themes = {
  default: defaultTheme,
  dark: darkTheme,
  glass: glassTheme,
  minimal: minimalTheme,
  playful: playfulTheme,
  corporate: corporateTheme,
  neon: neonTheme,
} as const;

export type ThemeName = keyof typeof themes;

export type ThemeInput = ThemeName | DeepPartial<WalkLoomTheme>;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };

/**
 * Resolves a theme name or a partial override onto a base theme. Each token
 * group is shallow-merged so overrides only need the values they change.
 */
export function resolveTheme(
  input: ThemeInput | undefined,
  base: WalkLoomTheme = defaultTheme,
): WalkLoomTheme {
  if (input === undefined) return base;
  if (typeof input === 'string') {
    const named = themes[input];
    if (!named) {
      throw new Error(
        `[WalkLoom] Unknown theme "${input}". Available themes: ${Object.keys(themes).join(', ')}.`,
      );
    }
    return named;
  }
  return mergeTheme(input, base);
}

/**
 * Shallow-merges each token group of `input` onto `base`. Unlike
 * `resolveTheme` it takes no names, so it carries no theme table with it.
 */
export function mergeTheme(
  input: DeepPartial<WalkLoomTheme> | undefined,
  base: WalkLoomTheme,
): WalkLoomTheme {
  if (!input) return base;
  return {
    colors: { ...base.colors, ...input.colors },
    effects: { ...base.effects, ...input.effects },
    spacing: { ...base.spacing, ...input.spacing },
    typography: { ...base.typography, ...input.typography },
    transition: { ...base.transition, ...input.transition },
    zIndex: { ...base.zIndex, ...input.zIndex },
  };
}

export function themeToCustomProperties(theme: WalkLoomTheme): string {
  const { colors, spacing, typography, transition, zIndex } = theme;
  const vars: Record<string, string | number> = {
    'color-primary': colors.primary,
    'color-primary-hover': colors.primaryHover,
    'color-primary-text': colors.primaryText ?? '#ffffff',
    'color-bg': colors.bg,
    'color-bg-hover': colors.bgHover ?? 'rgba(0, 0, 0, 0.05)',
    'color-text': colors.text,
    'color-text-secondary': colors.textSecondary,
    'color-border': colors.border,
    'color-shadow': colors.shadow,
    'color-overlay-bg': colors.overlayBg,
    'backdrop-filter': theme.effects?.backdropFilter ?? 'none',
    'spacing-padding': spacing.padding,
    'spacing-gap': spacing.gap,
    'spacing-radius': spacing.borderRadius,
    'font-family': typography.fontFamily,
    'font-size-sm': typography.fontSizeSm,
    'font-size-base': typography.fontSizeBase,
    'font-size-lg': typography.fontSizeLg,
    'transition-duration': transition.duration,
    'transition-easing': transition.easing,
    'z-overlay': zIndex.overlay,
    'z-tooltip': zIndex.tooltip,
    'z-index': zIndex.tooltip,
  };
  return Object.entries(vars)
    .map(([k, v]) => `  --wl-${k}: ${v};`)
    .join('\n');
}

const STYLE_ID = 'walkloom-theme';

/**
 * Writes the theme's custom properties to a single style element, updating it
 * in place on subsequent calls (runtime theme switching costs one text write).
 */
export function injectThemeStyles(
  theme: WalkLoomTheme = defaultTheme,
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): HTMLStyleElement {
  const root = container instanceof ShadowRoot ? container : document;
  const selector = container instanceof ShadowRoot ? ':host' : ':root';
  const css = `${selector} {
${themeToCustomProperties(theme)}
}`;

  const existing = root.getElementById(STYLE_ID);
  if (existing instanceof HTMLStyleElement) {
    if (existing.textContent !== css) existing.textContent = css;
    return existing;
  }

  const style = document.createElement('style');
  style.id = STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = css;
  container.appendChild(style);
  return style;
}

export function removeThemeStyles(container: Document | ShadowRoot = document): void {
  container.getElementById(STYLE_ID)?.remove();
}
