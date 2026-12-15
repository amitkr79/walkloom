import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import {
  attachVoice,
  BrowserVoiceAdapter,
  estimateWordTimings,
  parseWebVTT,
  resolveManifestClip,
  selectSpeechVoice,
  splitIntoSentences,
  type VoiceManifest,
} from '../voice';

const cleanups: Array<() => void> = [];

function addButton(id: string): HTMLElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

class MockUtterance {
  text: string;
  lang = '';
  rate = 1;
  pitch = 1;
  volume = 1;
  voice: SpeechSynthesisVoice | null = null;
  onboundary: ((ev: { name: string; charIndex: number }) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('§7 Voice narration utilities & browser quirks', () => {
  it('splits long text sentence-by-sentence below Chrome cutoff and parses VTT captions', () => {
    const longParagraph =
      'Welcome to your billing overview! ' +
      'Here you can review invoices, download PDFs, manage payment methods, configure spend alerts, and export monthly ledgers for accounting teams without leaving your workspace. ' +
      'Click Next when ready.';
    const parts = splitIntoSentences(longParagraph);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.every((p) => p.length <= 180)).toBe(true);

    const vtt = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:01.500',
      'First caption line',
      '',
      '00:00:01.600 --> 00:00:03.000',
      'Second caption line',
    ].join('\n');
    expect(parseWebVTT(vtt)).toEqual([
      { startMs: 0, endMs: 1500, text: 'First caption line' },
      { startMs: 1600, endMs: 3000, text: 'Second caption line' },
    ]);

    const timings = estimateWordTimings('Click save button', 180);
    expect(timings).toHaveLength(3);
    expect(timings[1]!.startMs).toBeGreaterThan(0);
  });

  it('selects matching SpeechSynthesisVoice for locale and handles Android sentence-restart pause/resume', async () => {
    const voices = [
      { name: 'English US', lang: 'en-US', default: true },
      { name: 'Spanish MX', lang: 'es-MX', default: false },
    ] as unknown as SpeechSynthesisVoice[];
    expect(selectSpeechVoice(voices, 'es-ES')?.name).toBe('Spanish MX');
    expect(selectSpeechVoice(voices, 'en-US')?.name).toBe('English US');

    const spoken: MockUtterance[] = [];
    const cancel = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => voices,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        speak: (u: MockUtterance) => {
          spoken.push(u);
        },
        cancel,
        pause: vi.fn(),
        resume: vi.fn(),
      },
    });

    const adapter = new BrowserVoiceAdapter({ restartOnResume: true });
    const captions: Array<{ text: string; idx?: number }> = [];
    const ac = new AbortController();
    const done = adapter.speak({
      tourId: 't',
      stepId: 's1',
      text: 'Sentence one. Sentence two.',
      lang: 'es-ES',
      rate: 1,
      pitch: 1,
      volume: 1,
      signal: ac.signal,
      callbacks: {
        onCaption: (text, idx) => captions.push({ text, idx }),
      },
    });

    await vi.waitFor(() => expect(spoken).toHaveLength(1));
    expect(spoken[0]!.voice?.name).toBe('Spanish MX');

    // Advance sentence 1 -> starts sentence 2
    spoken[0]!.onend?.();
    await vi.waitFor(() => expect(spoken).toHaveLength(2));

    // Pause cancels and resume restarts at sentence 2 (NOT sentence 1)
    adapter.pause();
    expect(cancel).toHaveBeenCalled();
    adapter.resume();
    await vi.waitFor(() => expect(spoken).toHaveLength(3));
    expect(spoken[2]!.text).toBe('Sentence two.');

    spoken[2]!.onend?.();
    await done;
    expect(captions.length).toBeGreaterThan(0);
  });

  it('surfaces "Play narration" on autoplay block and falls back from missing audio manifest clip to Web Speech', async () => {
    addButton('a');
    addButton('b');

    const manifest: VoiceManifest = {
      version: 1,
      generatedAt: '2026-12-11T00:00:00.000Z',
      provider: 'openai',
      clips: {
        'voiced:s1:en-US': {
          key: 'voiced:s1:en-US',
          tourId: 'voiced',
          stepId: 's1',
          lang: 'en-US',
          hash: 'abc',
          audioUrl: '/audio/s1.mp3',
          cues: [{ startMs: 0, endMs: 1200, text: 'Manifest clip caption' }],
        },
      },
    };
    expect(resolveManifestClip(manifest, 'voiced', 's1', 'en-US')?.audioUrl).toBe('/audio/s1.mp3');

    const spoken: MockUtterance[] = [];
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [],
        addEventListener: (_: string, fn: () => void) => setTimeout(fn, 0),
        removeEventListener: vi.fn(),
        speak: (u: MockUtterance) => {
          spoken.push(u);
          if (spoken.length === 1) {
            u.onerror?.({ error: 'not-allowed' });
          } else {
            u.onend?.();
          }
        },
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
      },
    });

    const engine = new WalkLoomEngine({
      id: 'voiced',
      headless: true,
      locale: { language: 'en-US' },
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [{ id: 's2', target: 'b', title: 'Export', content: 'Click export button.' }],
    });
    const blocked = vi.fn();
    const voice = attachVoice(engine, {
      manifest,
      onAutoplayBlocked: blocked,
    });
    cleanups.push(() => {
      voice.destroy();
      engine.destroy();
    });

    // Step s2 has no manifest clip -> falls back to Web Speech -> blocked first time -> shows Play narration CTA
    await engine.start();
    await vi.waitFor(() => expect(voice.getStatus()).toBe('blocked'));
    expect(blocked).toHaveBeenCalledTimes(1);

    const playBtn = document.querySelector<HTMLButtonElement>('[data-voice-action="toggle"]')!;
    expect(playBtn.textContent).toBe('Play narration');
    playBtn.click();
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThanOrEqual(2));
  });

  it('auto-advances after narration ends with a visible cancellable countdown', async () => {
    vi.useFakeTimers();
    addButton('step-1');
    addButton('step-2');

    let finishSpeech: (() => void) | null = null;
    const engine = new WalkLoomEngine({
      id: 'auto-voice',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { id: 's1', target: 'step-1', title: 'Step 1', content: 'First' },
        { id: 's2', target: 'step-2', title: 'Step 2', content: 'Second' },
      ],
    });
    const voice = attachVoice(engine, {
      autoAdvance: { delayMs: 2000 },
      provider: {
        name: 'audio',
        speak: (req) =>
          new Promise<void>((resolve) => {
            req.callbacks.onStart?.();
            finishSpeech = () => {
              req.callbacks.onEnd?.();
              resolve();
            };
          }),
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
      },
    });
    cleanups.push(() => {
      voice.destroy();
      engine.destroy();
    });

    await engine.start();
    expect(engine.currentStep?.id).toBe('s1');
    finishSpeech!();
    await Promise.resolve();

    const countdown = document.querySelector('[data-voice-countdown="true"]');
    const cancelBtn = document.querySelector<HTMLButtonElement>(
      '[data-voice-action="cancel-advance"]',
    )!;
    expect(countdown?.textContent).toBe('Next in 2s');
    expect(cancelBtn).not.toBeNull();

    await vi.advanceTimersByTimeAsync(1000);
    expect(document.querySelector('[data-voice-countdown="true"]')?.textContent).toBe('Next in 1s');

    // Advance remaining 1000ms -> moves automatically to Step 2
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.currentStep?.id).toBe('s2');

    // Finishing Step 2 narration then cancelling stops auto-advance cleanly
    finishSpeech!();
    await Promise.resolve();
    const cancel2 = document.querySelector<HTMLButtonElement>(
      '[data-voice-action="cancel-advance"]',
    )!;
    expect(cancel2).not.toBeNull();
    cancel2.click();
    await vi.advanceTimersByTimeAsync(2500);
    expect(engine.isActive).toBe(true);
    expect(voice.getAutoAdvanceRemainingMs()).toBeNull();
  });
});
