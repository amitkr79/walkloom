import { describe, expect, it, vi } from 'vitest';
import {
  ClarificationThread,
  createBrowserVoiceInput,
  detectInputLanguage,
  getActionSafetyBadge,
  wireVoiceInputToNavigator,
  type ClarificationRule,
  type VoiceInputAdapter,
} from '../assistant';
import { attachFormErrorRescue } from '../rescue';

describe('ClarificationThread (2-3 turn micro-thread)', () => {
  const RULES: ClarificationRule[] = [
    {
      id: 'license-type',
      slot: 'licenseType',
      question: 'Personal or commercial license?',
      triggerPhrases: ['renew license', 'license renewal'],
      options: [
        { label: 'Personal', value: 'personal', nextRuleId: 'address-change' },
        { label: 'Commercial', value: 'commercial', intentId: 'renew-commercial-license' },
      ],
    },
    {
      id: 'address-change',
      slot: 'changeAddress',
      question: 'Do you also need to update your address?',
      options: [
        { label: 'Yes', value: 'yes', intentId: 'renew-license-with-address' },
        { label: 'No', value: 'no', intentId: 'renew-personal-license' },
      ],
    },
  ];

  it('resolves multi-turn ambiguous query into a single verified intentId', () => {
    const thread = new ClarificationThread({ rules: RULES });

    const s0 = thread.begin('I want to renew license');
    expect(s0.status).toBe('clarifying');
    expect(s0.activeRule?.id).toBe('license-type');

    const s1 = thread.answer('Personal');
    expect(s1.status).toBe('clarifying');
    expect(s1.activeRule?.id).toBe('address-change');
    expect(s1.slots).toEqual({ licenseType: 'personal' });

    const s2 = thread.answer('yes, please');
    expect(s2.status).toBe('resolved');
    expect(s2.resolvedIntentId).toBe('renew-license-with-address');
    expect(s2.turns).toHaveLength(2);
  });

  it('resolves on turn 1 when option carries direct intentId', () => {
    const thread = new ClarificationThread({ rules: RULES });
    thread.begin('license renewal');
    const res = thread.answer('commercial');
    expect(res.status).toBe('resolved');
    expect(res.resolvedIntentId).toBe('renew-commercial-license');
  });

  it('returns idle when query is unambiguous and caps maxTurns at 3', () => {
    const thread = new ClarificationThread({ rules: RULES, maxTurns: 10 });
    expect(thread.getState().maxTurns).toBe(3);
    expect(thread.begin('export csv report').status).toBe('idle');
  });

  it('collapses to exhausted when turn cap is reached without resolving', () => {
    const thread = new ClarificationThread({ rules: RULES, maxTurns: 1 });
    thread.begin('renew license');
    const res = thread.answer('personal');
    expect(res.status).toBe('exhausted');
    expect(res.turns).toHaveLength(1);
  });
});

describe('Voice-In adapter & script detection', () => {
  it('detects Indic and Arabic scripts in spoken transcripts', () => {
    expect(detectInputLanguage('मुझे लाइसेंस रिन्यू करना है')).toBe('hi');
    expect(detectInputLanguage('renew my license')).toBeNull();
    expect(detectInputLanguage('مرحبا')).toBe('ar');
  });

  it('reports unsupported safely when SpeechRecognition is missing', () => {
    const voice = createBrowserVoiceInput({ SpeechRecognition: null });
    expect(voice.isSupported()).toBe(false);
    const onError = vi.fn();
    voice.start({ onResult: vi.fn(), onError });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('emits partial and final results and wires final transcripts to navigator.ask()', async () => {
    const instance = {
      lang: '',
      interimResults: false,
      continuous: false,
      onresult: null as
        | ((e: { results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }> }) => void)
        | null,
      onerror: null as ((e: { error?: string; message?: string }) => void) | null,
      onend: null as (() => void) | null,
      start: vi.fn(),
      stop: vi.fn(),
      abort: vi.fn(),
    };

    const FakeRec = function () {
      return instance;
    } as unknown as new () => typeof instance;

    const adapter: VoiceInputAdapter = createBrowserVoiceInput({
      lang: 'hi-IN',
      SpeechRecognition: FakeRec,
    });
    const ask = vi.fn().mockResolvedValue(undefined);
    const onPartial = vi.fn();
    const onFinal = vi.fn();

    const wired = wireVoiceInputToNavigator(adapter, { ask }, { onPartial, onFinal });
    expect(wired.isSupported()).toBe(true);
    await wired.start();

    instance.onresult?.({
      results: [{ isFinal: false, 0: { transcript: 'मुझे' } }],
    });
    expect(onPartial).toHaveBeenCalledWith('मुझे', 'hi');
    expect(ask).not.toHaveBeenCalled();

    instance.onresult?.({
      results: [{ isFinal: true, 0: { transcript: 'मुझे पता बदलना है' } }],
    });
    expect(onFinal).toHaveBeenCalledWith('मुझे पता बदलना है', 'hi');
    expect(ask).toHaveBeenCalledWith('मुझे पता बदलना है');
  });
});

describe('getActionSafetyBadge', () => {
  it('flags explicit and inferred high-impact actions', () => {
    expect(getActionSafetyBadge({ title: 'Next step', consequential: true }).level).toBe('high');
    expect(
      getActionSafetyBadge({ title: 'Submit tax return', content: 'Review first' }),
    ).toMatchObject({
      consequential: true,
      level: 'high',
      reason: 'submit',
    });
    expect(
      getActionSafetyBadge({ title: 'Open Reports', content: 'Navigate to tab' }),
    ).toMatchObject({
      consequential: false,
      level: 'normal',
    });
    expect(getActionSafetyBadge({ title: 'Delete draft', consequential: false })).toMatchObject({
      consequential: false,
      level: 'normal',
    });
  });
});

describe('attachFormErrorRescue', () => {
  it('catches invalid events, matches rule hints, ignores private fields, and respects dismiss', () => {
    document.body.innerHTML = `
      <form>
        <input id="doc" aria-label="Address Proof" />
        <div data-tour-private><input id="secret" aria-label="Password" /></div>
      </form>
    `;

    const offers: Array<{
      fieldLabel: string;
      hint: string;
      guideId?: string;
      dismiss: () => void;
    }> = [];
    const handle = attachFormErrorRescue({
      rules: [
        {
          id: 'pdf-size',
          pattern: /2\s*mb|pdf/i,
          hint: 'Upload a PDF smaller than 2 MB.',
          guideId: 'compress-pdf',
          severity: 'warning',
        },
      ],
      cooldownMs: 0,
      onOffer: (o) => offers.push(o),
    });

    const docInput = document.getElementById('doc') as HTMLInputElement;
    Object.defineProperty(docInput, 'validationMessage', {
      value: 'File exceeds 2 MB PDF limit',
      configurable: true,
    });
    docInput.dispatchEvent(new Event('invalid', { bubbles: false, cancelable: true }));

    // Private field must never emit an offer.
    const secret = document.getElementById('secret') as HTMLInputElement;
    Object.defineProperty(secret, 'validationMessage', { value: 'Too short', configurable: true });
    secret.dispatchEvent(new Event('invalid', { bubbles: false, cancelable: true }));

    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({
      fieldLabel: 'Address Proof',
      hint: 'Upload a PDF smaller than 2 MB.',
      guideId: 'compress-pdf',
    });

    // Dismiss suppresses duplicate alerts for the same field+message.
    offers[0]!.dismiss();
    docInput.dispatchEvent(new Event('invalid', { bubbles: false, cancelable: true }));
    expect(offers).toHaveLength(1);

    handle.stop();
    document.body.innerHTML = '';
  });
});
