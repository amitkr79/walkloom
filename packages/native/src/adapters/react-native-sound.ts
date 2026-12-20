/**
 * Optional `react-native-sound` adapter for bare React Native CLI apps
 * (no Expo required).
 *
 * Pass the `Sound` class imported from `react-native-sound` so this package
 * adds zero required native dependencies:
 * ```ts
 * import Sound from 'react-native-sound';
 * import RNFS from 'react-native-fs';
 * import { createReactNativeSoundPlayer } from '@walkloom/native/react-native-sound';
 *
 * const player = createReactNativeSoundPlayer(Sound, {
 *   writeTempFile: async (base64, ext) => {
 *     const path = `${RNFS.CachesDirectoryPath}/walkloom-${Date.now()}.${ext}`;
 *     await RNFS.writeFile(path, base64, 'base64');
 *     return path;
 *   },
 *   deleteTempFile: (path) => RNFS.unlink(path),
 * });
 * ```
 *
 * If your TTS backend returns HTTPS/file URIs directly, `writeTempFile` is not
 * needed at all — URIs are passed straight to `new Sound(uri, '', cb)`.
 */
import type { NativeAudioPlayer, NativePreparedSound } from '../voice/types';

export interface ReactNativeSoundInstance {
  setVolume(value: number): unknown;
  play(onEnd?: (success: boolean) => void): unknown;
  stop(onStop?: () => void): unknown;
  release(): unknown;
}

export interface ReactNativeSoundConstructor {
  setCategory?(value: string, mixWithOthers?: boolean): void;
  new (
    filename: string,
    basePath: string,
    onError: (error: unknown) => void,
  ): ReactNativeSoundInstance;
}

export interface ReactNativeSoundPlayerOptions {
  /** iOS audio session category passed to `Sound.setCategory`. Default `'Playback'`. */
  category?: string;
  /** File extension used for base64 temp files. Default `'mp3'`. */
  fileExtension?: string;
  /**
   * Required only when your TTS fetcher returns raw base64 audio instead of a
   * playable URI/path (e.g. wrap `react-native-fs` or `react-native-blob-util`).
   */
  writeTempFile?: (base64: string, extension: string) => Promise<string>;
  /** Optional cleanup called when the sound unloads. */
  deleteTempFile?: (filePath: string) => Promise<void> | void;
}

/**
 * Wraps `react-native-sound` as a {@link NativeAudioPlayer} with the same
 * two-stage `prepare()` → cancel check → `play()` guarantee used by the Expo
 * adapter so skipped/cancelled steps never leak audio.
 */
export function createReactNativeSoundPlayer(
  Sound: ReactNativeSoundConstructor,
  options: ReactNativeSoundPlayerOptions = {},
): NativeAudioPlayer {
  const { category = 'Playback', fileExtension = 'mp3', writeTempFile, deleteTempFile } = options;

  let categoryConfigured = false;

  return {
    async configureAudioMode(): Promise<void> {
      if (!categoryConfigured && typeof Sound.setCategory === 'function') {
        Sound.setCategory(category, false);
        categoryConfigured = true;
      }
    },

    async prepare(source, prepareOpts): Promise<NativePreparedSound> {
      let tempPath: string | null = null;
      let playablePath = source;

      if (prepareOpts.isBase64) {
        if (!writeTempFile) {
          throw new Error(
            '[WalkLoom] react-native-sound requires `writeTempFile` to play base64 audio (or return a file/HTTPS URI from `synthesize`).',
          );
        }
        tempPath = await writeTempFile(source, fileExtension);
        playablePath = tempPath;
      }

      const cleanupTemp = async () => {
        if (tempPath && deleteTempFile) {
          const p = tempPath;
          tempPath = null;
          try {
            await deleteTempFile(p);
          } catch {
            // Ignore temp file cleanup errors.
          }
        }
      };

      const sound = await new Promise<ReactNativeSoundInstance>((resolve, reject) => {
        let syncReady = false;
        let syncError: unknown = null;
        let hasError = false;
        const instance: ReactNativeSoundInstance = new Sound(playablePath, '', (err) => {
          if (err) {
            hasError = true;
            syncError = err;
            if (syncReady) {
              void cleanupTemp();
              reject(err instanceof Error ? err : new Error(String(err)));
            }
            return;
          }
          if (syncReady) {
            instance.setVolume(prepareOpts.volume ?? 1);
            resolve(instance);
          } else {
            syncReady = true;
          }
        });

        if (hasError) {
          void cleanupTemp();
          reject(syncError instanceof Error ? syncError : new Error(String(syncError)));
        } else if (syncReady) {
          instance.setVolume(prepareOpts.volume ?? 1);
          resolve(instance);
        } else {
          syncReady = true;
        }
      });

      return {
        play: () =>
          new Promise<void>((resolve) => {
            sound.play(() => {
              prepareOpts.onFinish?.();
              resolve();
            });
          }),
        stop: () =>
          new Promise<void>((resolve) => {
            sound.stop(() => resolve());
          }),
        unload: async () => {
          sound.release();
          await cleanupTemp();
        },
      };
    },
  };
}
