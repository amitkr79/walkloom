import { useCallback, useEffect, useRef, useState } from 'react';
import type { TourState, WalkLoomEngine } from '@walkloom/core';
import { NativeVoiceController } from './controller';
import type { NativeVoiceOptions } from './types';

export interface UseNativeVoiceReturn {
  isMuted: boolean;
  isSpeaking: boolean;
  isLoading: boolean;
  toggleMute: () => void;
  setMuted: (muted: boolean) => void;
  speak: (text: string, language?: string) => Promise<void>;
  replay: () => Promise<void>;
  stop: () => Promise<void>;
  clearCache: () => Promise<void>;
  controller: NativeVoiceController;
}

function getStepNarration(state: TourState): { text: string; lang?: string } | null {
  const step = state.currentStep?.config;
  if (!step) return null;
  const text = step.voice?.script ?? [step.title, step.content].filter(Boolean).join('. ');
  if (!text.trim()) return null;
  return { text, lang: step.voice?.lang };
}

/**
 * Wires a {@link NativeVoiceController} to a `WalkLoomEngine`:
 * - Automatically speaks each active step (respecting `step.voice.script` & `lang`).
 * - Stops immediately when the tour ends, pauses, skips, or unmounts.
 * - Exposes `toggleMute`, `replay`, `stop`, and `clearCache` for tooltip controls.
 */
export function useNativeVoice(
  engine: WalkLoomEngine,
  options: NativeVoiceOptions,
): UseNativeVoiceReturn {
  const controllerRef = useRef<NativeVoiceController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new NativeVoiceController(options);
  }
  const controller = controllerRef.current;

  const [isMuted, setIsMutedState] = useState(controller.isMuted);
  const [isSpeaking, setIsSpeaking] = useState(controller.isSpeaking);
  const [isLoading, setIsLoading] = useState(controller.isLoading);
  const autoSpeak = options.autoSpeak ?? true;

  useEffect(() => {
    const sync = () => {
      setIsMutedState(controller.isMuted);
      setIsSpeaking(controller.isSpeaking);
      setIsLoading(controller.isLoading);
    };
    const unsub = controller.subscribe(sync);
    sync();
    return () => {
      unsub();
    };
  }, [controller]);

  useEffect(() => {
    const handleState = (s: TourState) => {
      if (s.status !== 'active' || !s.currentStep) {
        controller.resetSpoken();
        void controller.stop();
        return;
      }
      if (!autoSpeak) return;
      const narration = getStepNarration(s);
      if (!narration) return;
      const stepKey = `${s.currentStepIndex}-${s.currentStep.id ?? ''}`;
      controller.scheduleSpeak(stepKey, narration.text, narration.lang);
    };

    const unsub = engine.subscribe(handleState);
    handleState(engine.getState());

    return () => {
      unsub();
      controller.destroy();
    };
  }, [engine, controller, autoSpeak]);

  const toggleMute = useCallback(() => {
    controller.toggleMute();
  }, [controller]);

  const setMuted = useCallback(
    (muted: boolean) => {
      controller.setMuted(muted);
    },
    [controller],
  );

  const speak = useCallback(
    (text: string, language?: string) => controller.speak(text, { language, force: true }),
    [controller],
  );

  const replay = useCallback(async () => {
    const narration = getStepNarration(engine.getState());
    if (!narration) return;
    await controller.speak(narration.text, { language: narration.lang, force: true });
  }, [engine, controller]);

  const stop = useCallback(() => controller.stop(), [controller]);
  const clearCache = useCallback(() => controller.clearCache(), [controller]);

  return {
    isMuted,
    isSpeaking,
    isLoading,
    toggleMute,
    setMuted,
    speak,
    replay,
    stop,
    clearCache,
    controller,
  };
}
