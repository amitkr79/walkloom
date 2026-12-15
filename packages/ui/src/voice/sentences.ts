import type { VoiceCaptionCue } from './types';

const MAX_CHUNK_CHARS = 180;

/**
 * Splits narration text into sentence/clause chunks safely below Chrome's ~15 s
 * single-utterance cutoff limit, preserving readable boundaries.
 */
export function splitIntoSentences(raw: string): string[] {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const rawSentences = normalized.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/);
  const chunks: string[] = [];

  for (const part of rawSentences) {
    const s = part.trim();
    if (!s) continue;
    if (s.length <= MAX_CHUNK_CHARS) {
      chunks.push(s);
      continue;
    }

    // Split overly long sentences cleanly on clause punctuation or word boundaries.
    const words = s.split(' ');
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length > MAX_CHUNK_CHARS && cur) {
        chunks.push(cur);
        cur = w;
      } else {
        cur = next;
      }
    }
    if (cur) chunks.push(cur);
  }

  return chunks;
}

/**
 * Estimates per-word timing offsets (ms) when browser `SpeechSynthesisUtterance`
 * omits `boundary` events or before VTT cues are available.
 */
export function estimateWordTimings(
  text: string,
  wordsPerMinute = 165,
  rate = 1,
): Array<{ word: string; startMs: number; endMs: number }> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const baseMsPerWord = 60_000 / Math.max(60, wordsPerMinute) / Math.max(0.5, rate);
  const out: Array<{ word: string; startMs: number; endMs: number }> = [];
  let cursor = 0;

  for (const word of words) {
    const lengthFactor = Math.max(0.75, Math.min(1.6, word.length / 5));
    const pause = /[.!?]$/.test(word) ? 180 : /[,;:]$/.test(word) ? 90 : 0;
    const dur = Math.round(baseMsPerWord * lengthFactor + pause);
    out.push({ word, startMs: cursor, endMs: cursor + dur });
    cursor += dur;
  }

  return out;
}

function parseTimestamp(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return Math.round((parts[0]! * 3600 + parts[1]! * 60 + parts[2]!) * 1000);
  }
  if (parts.length === 2) {
    return Math.round((parts[0]! * 60 + parts[1]!) * 1000);
  }
  return Math.round((parts[0] ?? 0) * 1000);
}

/** Parses WebVTT timestamp cues cleanly for synced pre-generated captions. */
export function parseWebVTT(vtt: string): VoiceCaptionCue[] {
  const lines = vtt.replace(/\r\n?/g, '\n').split('\n');
  const cues: VoiceCaptionCue[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const arrowIdx = line.indexOf('-->');
    if (arrowIdx < 0) continue;

    const startStr = line.slice(0, arrowIdx).trim();
    const endPart =
      line
        .slice(arrowIdx + 3)
        .trim()
        .split(/\s+/)[0] ?? '';
    const startMs = parseTimestamp(startStr);
    const endMs = parseTimestamp(endPart);

    const textLines: string[] = [];
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== '') {
      i++;
      textLines.push(lines[i]!.trim());
    }
    const text = textLines.join(' ').trim();
    if (text) cues.push({ startMs, endMs: Math.max(endMs, startMs + 200), text });
  }

  return cues;
}
