import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const engine = new WalkLoomEngine({
  id: 'sketch-playground',
  behavior: { overlayClickBehavior: 'none', targetTimeout: 4000 },
  steps: [
    {
      type: 'modal',
      title: 'Welcome to Sketchbook',
      content:
        'A quick tour using the sketch pack — hand-drawn shapes, wobbly lines, and paper textures.',
    },
    {
      target: 'new-note',
      title: 'Create a note',
      content: 'Start a new sketch or text note here.',
      placement: 'bottom',
      data: {
        shape: {
          shape: 'speechBubble',
          wobble: { intensity: 0.6, seed: 7 },
          fill: '#faf9f6',
          stroke: '#78716c',
          strokeWidth: 2.5,
        },
      },
    },
    {
      target: 'canvas',
      title: 'Your canvas',
      content:
        'This is where your work appears. The hand-drawn rectangle follows the tooltip placement.',
      placement: 'bottom',
      spotlight: { shape: 'handDrawnRect', padding: 12 },
      data: {
        highlight: [
          { text: 'hand-drawn shapes', style: 'marker', color: 'rgba(251, 191, 36, 0.35)' },
        ],
      },
    },
    {
      target: 'tools',
      title: 'Pick a tool',
      content: 'The blob shape gives an organic, sticker-like feel to the tooltip.',
      placement: 'top',
      data: {
        shape: {
          shape: 'blob',
          wobble: { intensity: 0.5, seed: 42 },
          fill: '#faf9f6',
          stroke: '#78716c',
          strokeWidth: 2,
        },
      },
    },
    {
      target: 'gallery',
      title: 'Your gallery',
      content: 'Scroll down to see the spotlight follow with a sketchy cutout.',
      placement: 'top',
      spotlight: { shape: 'blob', padding: 16 },
    },
  ],
  onError: (error) => console.warn(error.message),
});

const ui = new WalkLoomUI(engine, { pack: 'sketch' });
await ui.init();

const status = document.getElementById('status')!;
engine.subscribe(
  (s) => (status.textContent = `${s.status} · ${s.progress.current}/${s.progress.total}`),
);

document.getElementById('start')!.addEventListener('click', () => void engine.start());
