import { afterEach, describe, expect, it } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '../renderer';

let engine: WalkLoomEngine | null = null;
let ui: WalkLoomUI | null = null;

afterEach(() => {
  ui?.destroy();
  engine?.destroy();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

async function mount(uiConfig: ConstructorParameters<typeof WalkLoomUI>[1] = {}) {
  engine = new WalkLoomEngine({
    locale: { language: 'ar', rtl: true, strings: { finish: 'إنهاء' } },
    steps: [{ id: 'm', type: 'modal', title: 'مرحبا', content: '...' }],
  });
  ui = new WalkLoomUI(engine, uiConfig);
  await ui.init();
  await engine.start();
}

describe('engine locale fallback', () => {
  it('uses locale.strings and locale.rtl when the UI config sets none', async () => {
    await mount();
    expect(document.body.textContent).toContain('إنهاء');
    expect(document.querySelector('[dir="rtl"]')).not.toBeNull();
  });

  it('lets explicit UI labels and isRtl win', async () => {
    await mount({ labels: { finish: 'Done' }, isRtl: false });
    expect(document.body.textContent).toContain('Done');
    expect(document.querySelector('[dir="rtl"]')).toBeNull();
  });
});
