/**
 * Optional `expo-av` adapter for `@walkloom/native` voice narration.
 *
 * Pass the `Audio` namespace exported by `expo-av`:
 * ```ts
 * import { Audio } from 'expo-av';
 * import { createExpoAvPlayer } from '@walkloom/native/expo-av';
 *
 * const player = createExpoAvPlayer(Audio);
 * ```
 *
 * Accepting the module rather than importing it directly keeps `expo-av`
 * completely optional — Metro never tries to resolve it for apps that don't
 * install `expo-av`.
 */
import type { NativeAudioPlayer, NativePreparedSound } from '../voice/types';

export interface ExpoAvSoundLike {
  playAsync(): Promise<unknown>;
  stopAsync(): Promise<unknown>;
  unloadAsync(): Promise<unknown>;
}

export interface ExpoAvStatusLike {
  isLoaded?: boolean;
  didJustFinish?: boolean;
}

export interface ExpoAvAudioModule {
  setAudioModeAsync(mode: {
    allowsRecordingIOS?: boolean;
    playsInSilentModeIOS?: boolean;
    staysActiveInBackground?: boolean;
    shouldDuckAndroid?: boolean;
  }): Promise<unknown>;
  Sound: {
    createAsync(
      source: { uri: string },
      initialStatus?: { shouldPlay?: boolean; volume?: number },
      onPlaybackStatusUpdate?: (status: ExpoAvStatusLike) => void,
    ): Promise<{ sound: ExpoAvSoundLike }>;
  };
}

export interface ExpoAvPlayerOptions {
  /** Play audio even when iOS hardware silent switch is enabled. Default `true`. */
  playsInSilentModeIOS?: boolean;
  /** Duck other Android audio while narrating. Default `true`. */
  shouldDuckAndroid?: boolean;
  /** Keep audio session active in background. Default `false`. */
  staysActiveInBackground?: boolean;
  /** MIME type used when wrapping base64 audio payloads. Default `'audio/mp3'`. */
  mimeType?: string;
}

/**
 * Wraps `expo-av`'s `Audio` API as a {@link NativeAudioPlayer} using the
 * battle-tested two-stage `createAsync({ shouldPlay: false })` → `playAsync()`
 * pattern from Rahi Seva so cancelled/skipped steps never leak audio.
 */
export function createExpoAvPlayer(
  audioModule: ExpoAvAudioModule,
  options: ExpoAvPlayerOptions = {},
): NativeAudioPlayer {
  const {
    playsInSilentModeIOS = true,
    shouldDuckAndroid = true,
    staysActiveInBackground = false,
    mimeType = 'audio/mp3',
  } = options;

  return {
    async configureAudioMode(): Promise<void> {
      await audioModule.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS,
        staysActiveInBackground,
        shouldDuckAndroid,
      });
    },

    async prepare(source, prepareOpts): Promise<NativePreparedSound> {
      const uri = prepareOpts.isBase64 ? `data:${mimeType};base64,${source}` : source;

      const { sound } = await audioModule.Sound.createAsync(
        { uri },
        { shouldPlay: false, volume: prepareOpts.volume ?? 1 },
        (status) => {
          if (status?.isLoaded && status.didJustFinish) {
            prepareOpts.onFinish?.();
          }
        },
      );

      return {
        play: async () => {
          await sound.playAsync();
        },
        stop: async () => {
          await sound.stopAsync();
        },
        unload: async () => {
          await sound.unloadAsync();
        },
      };
    },
  };
}
