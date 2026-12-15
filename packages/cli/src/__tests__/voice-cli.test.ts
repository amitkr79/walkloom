import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildVoiceAssets, renderWebVTT } from '../voice';
import { run } from '../cli';

const dirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'walkloom-voice-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('§7.B walkloom voice build-time TTS & captions', () => {
  it('renders WebVTT timestamps cleanly and caches unchanged clips by content hash', async () => {
    const dir = makeTempDir();
    const tourPath = join(dir, 'onboarding.json');
    const outDir = join(dir, 'voice-out');

    writeFileSync(
      tourPath,
      JSON.stringify({
        id: 'onboarding',
        locale: { language: 'en-US' },
        steps: [
          { id: 's1', target: 'box', title: 'Welcome', content: 'Let us begin. Click Next.' },
          { id: 's2', target: 'save', title: 'Save', voice: { script: 'Click save now.' } },
        ],
      }),
    );

    const synthesizer = vi.fn(async (req) => ({
      audio: new Uint8Array([1, 2, 3, 4]),
      durationMs: 2000,
      cues: [{ startMs: 0, endMs: 2000, text: req.text }],
    }));

    const first = await buildVoiceAssets({
      files: [tourPath],
      outDir,
      provider: 'openai',
      synthesizer,
    });
    expect(first.generated).toBe(2);
    expect(first.cached).toBe(0);
    expect(synthesizer).toHaveBeenCalledTimes(2);

    const manifest = JSON.parse(await readFile(first.manifestPath, 'utf8'));
    expect(manifest.version).toBe(1);
    expect(manifest.clips['onboarding:s1:en-US'].vttUrl).toBe('onboarding-s1-en-US.vtt');
    const vtt = await readFile(join(outDir, 'onboarding-s1-en-US.vtt'), 'utf8');
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:00:00.000 --> 00:00:02.000');

    // Second run with unchanged text hits cache and makes 0 synthesis calls
    const second = await buildVoiceAssets({
      files: [tourPath],
      outDir,
      provider: 'openai',
      synthesizer,
    });
    expect(second.generated).toBe(0);
    expect(second.cached).toBe(2);
    expect(synthesizer).toHaveBeenCalledTimes(2);

    // Updating step s2 invalidates only s2
    writeFileSync(
      tourPath,
      JSON.stringify({
        id: 'onboarding',
        locale: { language: 'en-US' },
        steps: [
          { id: 's1', target: 'box', title: 'Welcome', content: 'Let us begin. Click Next.' },
          { id: 's2', target: 'save', title: 'Save', voice: { script: 'Updated script!' } },
        ],
      }),
    );
    const third = await buildVoiceAssets({
      files: [tourPath],
      outDir,
      provider: 'openai',
      synthesizer,
    });
    expect(third.generated).toBe(1);
    expect(third.cached).toBe(1);
    expect(synthesizer).toHaveBeenCalledTimes(3);

    expect(renderWebVTT([{ startMs: 0, endMs: 1250, text: 'Hello' }])).toContain('00:00:01.250');
  });

  it('wires `walkloom voice` CLI arguments and returns helpful usage error on missing API key', async () => {
    const dir = makeTempDir();
    const tourPath = join(dir, 'empty.json');
    writeFileSync(tourPath, JSON.stringify({ id: 't', steps: [{ id: 's1', title: 'Hello' }] }));

    const errors: string[] = [];
    const oldKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const code = await run(
        ['voice', tourPath, '--out', join(dir, 'out'), '--provider', 'openai'],
        () => {},
        (m) => errors.push(m),
      );
      expect(code).toBe(1);
      expect(errors.join('\n')).toContain('OPENAI_API_KEY');
    } finally {
      if (oldKey !== undefined) process.env.OPENAI_API_KEY = oldKey;
    }
  });
});
