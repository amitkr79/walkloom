import { playfulTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

export const playfulPack: WalkLoomPack = {
  name: 'playful',
  tokens: playfulTheme,
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'scale(0.84) translateY(10px)' },
        { opacity: 1, transform: 'none' },
      ],
      spring: { stiffness: 320, damping: 16, mass: 1 },
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(0.92)' },
      ],
      duration: 180,
      easing: 'ease-in',
    },
    stagger: 40,
  },
  camera: {
    spotlightTransition: {
      spring: { stiffness: 280, damping: 22 },
    },
    pushIn: 16,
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
