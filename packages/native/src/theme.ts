/**
 * Native theme, mirroring the web default (`@walkloom/ui` `defaultTheme`):
 * ink primary, zinc neutrals, hairline borders, soft layered shadow.
 */
export interface NativeTheme {
  primary: string;
  primaryText: string;
  bg: string;
  text: string;
  textSecondary: string;
  border: string;
  overlay: string;
  radius: number;
  padding: number;
  gap: number;
  fontSizeSm: number;
  fontSizeBase: number;
  fontSizeLg: number;
}

export const defaultNativeTheme: NativeTheme = /* @__PURE__ */ (() => ({
  primary: '#18181b',
  primaryText: '#ffffff',
  bg: '#ffffff',
  text: '#09090b',
  textSecondary: '#52525b',
  border: 'rgba(9, 9, 11, 0.09)',
  overlay: 'rgba(9, 9, 11, 0.45)',
  radius: 14,
  padding: 18,
  gap: 12,
  fontSizeSm: 13,
  fontSizeBase: 14,
  fontSizeLg: 15,
}))();

export const darkNativeTheme: NativeTheme = /* @__PURE__ */ (() => ({
  ...defaultNativeTheme,
  primary: '#fafafa',
  primaryText: '#09090b',
  bg: '#18181b',
  text: '#fafafa',
  textSecondary: '#a1a1aa',
  border: 'rgba(255, 255, 255, 0.10)',
  overlay: 'rgba(0, 0, 0, 0.65)',
}))();
