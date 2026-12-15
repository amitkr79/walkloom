import { describe, it, expect } from 'vitest';
import { packs } from '../packs/resolve';
import type { WalkLoomTheme } from '../styles/variables';

/**
 * WCAG contrast guard for every built-in pack. Previously this was a one-off
 * script run by hand, so a new pack could ship below AA unnoticed; it is a test
 * now so CI catches it.
 */

/** `#rgb`, `#rrggbb` or `rgb()/rgba()`. Alpha is composited over `over`. */
function parseColor(value: string, over: [number, number, number] = [255, 255, 255]) {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1]!;
    const full =
      h.length === 3
        ? h
            .split('')
            .map((c) => c + c)
            .join('')
        : h;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ] as [number, number, number];
  }

  const rgb = value.match(/rgba?\(([^)]+)\)/i);
  if (!rgb) throw new Error(`Unsupported color: ${value}`);
  const parts = rgb[1]!.split(',').map((p) => Number(p.trim()));
  const [r, g, b] = parts as [number, number, number];
  const a = parts[3] ?? 1;
  // Composite against the page behind a translucent surface (glass pack).
  return [
    Math.round(r * a + over[0] * (1 - a)),
    Math.round(g * a + over[1] * (1 - a)),
    Math.round(b * a + over[2] * (1 - a)),
  ] as [number, number, number];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string, over?: [number, number, number]): number {
  const la = relativeLuminance(parseColor(a, over));
  const lb = relativeLuminance(parseColor(b, over));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

const AA_NORMAL = 4.5;
const AA_LARGE = 3;

describe('contrast ratios', () => {
  it('computes known ratios correctly', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  for (const [name, pack] of Object.entries(packs)) {
    describe(`${name} pack`, () => {
      const theme: WalkLoomTheme = pack.tokens;
      const { primary, primaryText, bg, text, textSecondary } = theme.colors;
      // Translucent surfaces sit over the page; assume the worst case of white.
      const behind: [number, number, number] = [255, 255, 255];

      it('primary button label clears AA', () => {
        expect(contrastRatio(primaryText ?? '#ffffff', primary)).toBeGreaterThanOrEqual(AA_NORMAL);
      });

      it('body text clears AA on the surface', () => {
        expect(contrastRatio(text, bg, behind)).toBeGreaterThanOrEqual(AA_NORMAL);
      });

      it('secondary text clears AA on the surface', () => {
        expect(contrastRatio(textSecondary, bg, behind)).toBeGreaterThanOrEqual(AA_NORMAL);
      });

      it('primary accent is distinguishable against the surface', () => {
        // Accents are used for focus rings, markers and dots: non-text UI, so
        // the 3:1 threshold applies rather than 4.5:1.
        expect(contrastRatio(primary, bg, behind)).toBeGreaterThanOrEqual(AA_LARGE);
      });
    });
  }
});
