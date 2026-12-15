import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { StepConfig, WalkLoomConfig } from '@walkloom/core';
import type { VoiceCaptionCue, VoiceManifest, VoiceManifestClip } from '@walkloom/ui/voice';
import { scanTourFiles } from './compile';

export type TTSProviderName = 'openai' | 'gemini' | 'elevenlabs';

export interface TTSSynthesisRequest {
  text: string;
  lang: string;
  voice: string;
  format: 'mp3' | 'wav';
  provider: TTSProviderName;
}

export type TTSSynthesizer = (
  req: TTSSynthesisRequest,
) => Promise<{ audio: Uint8Array; durationMs?: number; cues?: VoiceCaptionCue[] }>;

export interface VoiceBuildOptions {
  files: string[];
  outDir: string;
  provider?: TTSProviderName;
  voice?: string;
  language?: string;
  format?: 'mp3' | 'wav';
  force?: boolean;
  /** Optional custom synthesizer (bypasses network APIs for testing or custom gateways). */
  synthesizer?: TTSSynthesizer;
}

export interface VoiceBuildReport {
  files: number;
  generated: number;
  cached: number;
  untouched: number;
  manifestPath: string;
  clips: VoiceManifestClip[];
}

function defaultVoiceFor(provider: TTSProviderName, explicit?: string): string {
  if (explicit) return explicit;
  if (provider === 'openai') return 'alloy';
  if (provider === 'gemini') return 'Kore';
  return 'EXAVITQu4vr4xnSDxMaL';
}

function stepNarrationText(step: StepConfig): string {
  const custom = step.voice?.script ?? step.data?.narration;
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return [step.title, step.content].filter(Boolean).join('. ').trim();
}

function estimateCuesForText(text: string, totalDurationMs?: number): VoiceCaptionCue[] {
  const sentences = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return [];

  const totalWords = sentences.reduce((n, s) => n + s.split(/\s+/).length, 0) || 1;
  const estTotal =
    totalDurationMs && totalDurationMs > 0
      ? totalDurationMs
      : Math.round((totalWords / 160) * 60_000);
  const cues: VoiceCaptionCue[] = [];
  let cursor = 0;

  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).length;
    const dur = Math.max(400, Math.round((words / totalWords) * estTotal));
    cues.push({ startMs: cursor, endMs: cursor + dur, text: sentence });
    cursor += dur;
  }
  return cues;
}

function formatVttTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const h = String(Math.floor(clamped / 3_600_000)).padStart(2, '0');
  const m = String(Math.floor((clamped % 3_600_000) / 60_000)).padStart(2, '0');
  const s = String(Math.floor((clamped % 60_000) / 1_000)).padStart(2, '0');
  const rem = String(clamped % 1_000).padStart(3, '0');
  return `${h}:${m}:${s}.${rem}`;
}

export function renderWebVTT(cues: readonly VoiceCaptionCue[]): string {
  const lines = ['WEBVTT', ''];
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]!;
    lines.push(`${formatVttTime(c.startMs)} --> ${formatVttTime(c.endMs)}`, c.text, '');
  }
  return lines.join('\n');
}

function pcm16ToWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const byteRate = sampleRate * channels * 2;
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);

  const wav = new Uint8Array(44 + pcm.byteLength);
  wav.set(new Uint8Array(header), 0);
  wav.set(pcm, 44);
  return wav;
}

export function createBuiltinSynthesizer(): TTSSynthesizer {
  return async (req) => {
    if (req.provider === 'openai') {
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey)
        throw new Error('OPENAI_API_KEY environment variable is required for --provider openai.');
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1',
          input: req.text,
          voice: req.voice,
          response_format: req.format,
        }),
      });
      if (!res.ok) throw new Error(`OpenAI TTS failed (${res.status}): ${await res.text()}`);
      return { audio: new Uint8Array(await res.arrayBuffer()) };
    }

    if (req.provider === 'gemini') {
      const apiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
      if (!apiKey)
        throw new Error('GEMINI_API_KEY environment variable is required for --provider gemini.');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: req.text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voice } },
            },
          },
        }),
      });
      if (!res.ok) throw new Error(`Gemini TTS failed (${res.status}): ${await res.text()}`);
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
        }>;
      };
      const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) throw new Error('Gemini TTS response missing inline audio data.');
      const raw = new Uint8Array(Buffer.from(inline.data, 'base64'));
      const mime = inline.mimeType ?? 'audio/L16;rate=24000';
      const audio = /pcm|L16/i.test(mime) ? pcm16ToWav(raw) : raw;
      return { audio };
    }

    const elevenKey = process.env.ELEVENLABS_API_KEY;
    if (!elevenKey) {
      throw new Error(
        'ELEVENLABS_API_KEY environment variable is required for --provider elevenlabs.',
      );
    }
    const elUrl = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(req.voice)}`;
    const res = await fetch(elUrl, {
      method: 'POST',
      headers: {
        'xi-api-key': elevenKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: req.text }),
    });
    if (!res.ok) throw new Error(`ElevenLabs TTS failed (${res.status}): ${await res.text()}`);
    return { audio: new Uint8Array(await res.arrayBuffer()) };
  };
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

function safeSlug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'step';
}

/**
 * Generates build-time audio files + `.vtt` caption tracks + `voice.manifest.json`,
 * skipping clips whose script/voice/locale hash already exists cleanly on disk.
 */
export async function buildVoiceAssets(options: VoiceBuildOptions): Promise<VoiceBuildReport> {
  const provider: TTSProviderName = options.provider ?? 'openai';
  const format = options.format ?? (provider === 'gemini' ? 'wav' : 'mp3');
  const defaultVoice = defaultVoiceFor(provider, options.voice);
  const synthesizer = options.synthesizer ?? createBuiltinSynthesizer();
  const outDir = resolve(options.outDir);
  const manifestPath = join(outDir, 'voice.manifest.json');

  await mkdir(outDir, { recursive: true });

  let prevManifest: VoiceManifest | null = null;
  try {
    prevManifest = JSON.parse(await readFile(manifestPath, 'utf8')) as VoiceManifest;
  } catch {
    prevManifest = null;
  }

  const paths = await scanTourFiles(options.files);
  const clips: Record<string, VoiceManifestClip> = { ...(prevManifest?.clips ?? {}) };
  const resultClips: VoiceManifestClip[] = [];

  let generated = 0;
  let cached = 0;
  let untouched = 0;

  for (const file of paths) {
    const tour = JSON.parse(await readFile(file, 'utf8')) as WalkLoomConfig;
    const tourId = tour.id ?? safeSlug(file);
    const tourLang = options.language ?? tour.locale?.language ?? 'en-US';
    const steps = Array.isArray(tour.steps) ? tour.steps : [];

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const stepId = step.id ?? `step-${i}`;
      const script = stepNarrationText(step);
      if (!script) {
        untouched++;
        continue;
      }

      const lang = step.voice?.lang ?? tourLang;
      const voice = step.voice?.voice ?? defaultVoice;
      const key = `${tourId}:${stepId}:${lang}`;
      const hash = createHash('sha256')
        .update(JSON.stringify({ script, lang, voice, provider, format }))
        .digest('hex')
        .slice(0, 16);

      const audioFileName = `${safeSlug(tourId)}-${safeSlug(stepId)}-${safeSlug(lang)}.${format}`;
      const vttFileName = `${safeSlug(tourId)}-${safeSlug(stepId)}-${safeSlug(lang)}.vtt`;
      const existing = clips[key];

      if (
        !options.force &&
        existing &&
        existing.hash === hash &&
        (await fileExists(join(outDir, existing.audioUrl)))
      ) {
        cached++;
        resultClips.push(existing);
        continue;
      }

      const synth = await synthesizer({ text: script, lang, voice, format, provider });
      const cues = synth.cues?.length ? synth.cues : estimateCuesForText(script, synth.durationMs);
      await writeFile(join(outDir, audioFileName), synth.audio);
      await writeFile(join(outDir, vttFileName), renderWebVTT(cues));

      const clip: VoiceManifestClip = {
        key,
        tourId,
        stepId,
        lang,
        hash,
        audioUrl: audioFileName,
        vttUrl: vttFileName,
        ...(synth.durationMs ? { durationMs: synth.durationMs } : {}),
        cues,
      };
      clips[key] = clip;
      resultClips.push(clip);
      generated++;
    }
  }

  const nextManifest: VoiceManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    provider,
    voice: defaultVoice,
    clips,
  };
  await writeFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`);

  return {
    files: paths.length,
    generated,
    cached,
    untouched,
    manifestPath,
    clips: resultClips,
  };
}

export function formatVoiceBuildReport(report: VoiceBuildReport): string {
  return [
    `Processed ${report.files} tour file${report.files === 1 ? '' : 's'}`,
    `  generated: ${report.generated} clip${report.generated === 1 ? '' : 's'}`,
    `  cached:    ${report.cached} unchanged`,
    `  skipped:   ${report.untouched} without narration text`,
    `Manifest written to ${report.manifestPath}`,
  ].join('\n');
}
