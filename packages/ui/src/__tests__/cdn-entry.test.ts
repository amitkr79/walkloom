import { describe, it, expect } from 'vitest';
import * as core from '@walkloom/core';
import * as ui from '../index';
import * as packs from '../packs';
import * as cdn from '../cdn';

describe('CDN entry', () => {
  it('exports everything core and ui do, except what packs.js provides', () => {
    const everything = new Set([...Object.keys(core), ...Object.keys(ui)]);
    const missing = [...everything].filter((name) => !(name in cdn));
    // Anything left out of the CDN entry must be served by cdn/packs.js instead.
    expect(missing.filter((name) => !(name in packs))).toEqual([]);
    expect(missing.sort()).toEqual(
      [
        'cinematicPack',
        'cinematicTheme',
        'commercePack',
        'commerceTheme',
        'corporatePack',
        'darkPack',
        'defaultPack',
        'gamingPack',
        'gamingTheme',
        'glassPack',
        'minimalPack',
        'neonPack',
        'packs',
        'playfulPack',
        'resolvePack',
        'sketchPack',
        'sketchTheme',
        'trailerPack',
        'trailerTheme',
      ].sort(),
    );
  });
});
