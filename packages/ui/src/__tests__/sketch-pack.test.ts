import { describe, it, expect } from 'vitest';
import { sketchPack, sketchTheme } from '../packs/sketch';

describe('sketchPack', () => {
  it('has the correct name', () => {
    expect(sketchPack.name).toBe('sketch');
  });

  it('uses the sketch theme tokens', () => {
    expect(sketchPack.tokens).toBe(sketchTheme);
  });

  it('has shape configuration', () => {
    expect(sketchPack.shape).toBeDefined();
    expect(sketchPack.shape?.tooltip?.shape).toBe('handDrawnRect');
    expect(sketchPack.shape?.tooltip?.wobble).toBeDefined();
  });

  it('has motion configuration', () => {
    expect(sketchPack.motion).toBeDefined();
    expect(sketchPack.motion?.enter).toBeDefined();
    expect(sketchPack.motion?.exit).toBeDefined();
  });

  it('has camera configuration', () => {
    expect(sketchPack.camera).toBeDefined();
  });

  it('has reduced motion fallback', () => {
    expect(sketchPack.reducedMotion).toBeDefined();
    expect(sketchPack.reducedMotion?.motion).toBeDefined();
    expect(sketchPack.reducedMotion?.camera).toBeDefined();
  });

  it('has frame configuration with custom class', () => {
    expect(sketchPack.frame?.tooltipClass).toBe('walkloom-sketch__tooltip');
  });

  it('has custom CSS', () => {
    expect(sketchPack.css).toContain('walkloom-sketch__tooltip');
    expect(sketchPack.css).toContain('walkloom-tooltip__dot--current');
    expect(sketchPack.css).not.toContain('walkloom-tooltip__dot--active');
    expect(sketchPack.css).toContain('color: #78716c');
  });

  it('theme has paper-white palette', () => {
    expect(sketchTheme.colors.bg).toBe('#faf9f6');
    expect(sketchTheme.colors.text).toBe('#1c1917');
    expect(sketchTheme.colors.border).toBe('#78716c');
  });

  it('theme uses handwriting font', () => {
    expect(sketchTheme.typography.fontFamily).toContain('Segoe Print');
  });

  it('wobble config uses non-zero intensity', () => {
    const wobble = sketchPack.shape?.tooltip?.wobble;
    expect(wobble).not.toBe(false);
    expect(typeof wobble === 'object' && wobble?.intensity).toBeGreaterThan(0);
  });

  it('spotlight shape is hand-drawn', () => {
    expect(sketchPack.shape?.spotlight?.shape).toBe('handDrawnRect');
  });
});
