import type { WalkLoomPack } from './types';
import { defaultPack } from './default';
import { darkPack } from './dark';
import { glassPack } from './glass';
import { minimalPack } from './minimal';
import { playfulPack } from './playful';
import { corporatePack } from './corporate';
import { neonPack } from './neon';
import { cinematicPack } from './cinematic';
import { sketchPack } from './sketch';
import { commercePack } from './commerce';
import { trailerPack } from './trailer';
import { gamingPack } from './gaming';

export const packs = {
  default: defaultPack,
  dark: darkPack,
  glass: glassPack,
  minimal: minimalPack,
  playful: playfulPack,
  corporate: corporatePack,
  neon: neonPack,
  cinematic: cinematicPack,
  sketch: sketchPack,
  commerce: commercePack,
  trailer: trailerPack,
  gaming: gamingPack,
} as const;

export type PackName = keyof typeof packs;

export type PackInput = PackName | WalkLoomPack;

export function resolvePack(input: PackInput): WalkLoomPack {
  if (typeof input === 'string') {
    const p = packs[input as PackName];
    if (!p) {
      throw new Error(
        `[WalkLoom] Unknown pack "${input}". Available packs: ${Object.keys(packs).join(', ')}.`,
      );
    }
    return p;
  }
  return input;
}

export { REDUCED_MOTION_FALLBACK, resolveMotionLayers } from './layers';
