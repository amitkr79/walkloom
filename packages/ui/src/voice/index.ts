export { VoiceController, attachVoice } from './voice';
export { BrowserVoiceAdapter, selectSpeechVoice } from './browser-adapter';
export {
  AudioElementVoiceAdapter,
  loadManifestFromSource,
  resolveClipAudioUrl,
  resolveCuesForClip,
  resolveManifestClip,
} from './audio-adapter';
export { estimateWordTimings, parseWebVTT, splitIntoSentences } from './sentences';
export type { VoiceStatus } from './voice';
export type {
  VoiceAdapter,
  VoiceCaptionCue,
  VoiceManifest,
  VoiceManifestClip,
  VoiceOptions,
  VoiceProviderMode,
  VoiceSpeakCallbacks,
  VoiceSpeakRequest,
} from './types';
