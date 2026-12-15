import type * as Core from '@walkloom/core';
import type * as UI from '@walkloom/ui';
import type * as Triggers from '@walkloom/core/triggers';
import type * as Content from '@walkloom/core/content';
import type * as DevPanel from '@walkloom/devtools/inspector';
import type * as AIWorker from '@walkloom/ai/worker';
import type * as AIOffline from '@walkloom/ai/offline';
import type * as MiniPlayerMod from '@walkloom/ui/miniplayer';
import type * as VoiceMod from '@walkloom/ui/voice';
import type * as RescueMod from '@walkloom/ai/rescue';

/**
 * Shape of `window` on fixture.html: the SDK is exposed as `TF`, plus a few
 * counters tests set inside `page.evaluate`. Type-only, so nothing is bundled.
 */
export type FixtureWindow = Window & {
  TF: typeof Core & typeof UI & typeof Triggers;
  WLDev: typeof DevPanel;
  WLContent: typeof Content;
  WLMini: typeof MiniPlayerMod;
  WLVoice: typeof VoiceMod;
  WLRescue: typeof RescueMod;
  WLAI: {
    workerEmbedder: typeof AIWorker.workerEmbedder;
    EmbeddingTargeter: typeof AIOffline.EmbeddingTargeter;
    startEmbedWorker(): Worker;
  };
  content: Content.ContentRuntime;
  ctaClicks: number;
  launched: number;
  checklist: UI.ChecklistWidget;
  engines: Record<string, Core.WalkLoomEngine>;
  manager: Triggers.TourManager;
};
