import { neonTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

export const neonPack: WalkLoomPack = {
  name: 'neon',
  tokens: neonTheme,
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 250,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-4px)' },
      ],
      duration: 180,
      easing: 'ease-in',
    },
  },
  camera: {
    spotlightTransition: {
      duration: 250,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    },
  },
  reducedMotion: {
    motion: {
      enter: {
        keyframes: [{ opacity: 0 }, { opacity: 1 }],
        duration: 150,
        easing: 'ease',
      },
      exit: {
        keyframes: [{ opacity: 1 }, { opacity: 0 }],
        duration: 100,
        easing: 'ease',
      },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
  },
};
