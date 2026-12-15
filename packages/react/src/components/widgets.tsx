import { useEffect, useRef } from 'react';
import {
  ChecklistWidget,
  HotspotManager,
  type ChecklistConfig,
  type HotspotConfig,
} from '@walkloom/ui';

export type ChecklistProps = ChecklistConfig;

/** Floating onboarding checklist. Items update in place without remounting. */
export function Checklist(props: ChecklistProps) {
  const widgetRef = useRef<ChecklistWidget | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const p = propsRef.current;
    // Callbacks proxy to the latest props so they never go stale.
    const widget = new ChecklistWidget({
      ...p,
      onComplete: () => propsRef.current.onComplete?.(),
      onItemComplete: (item) => propsRef.current.onItemComplete?.(item),
    });
    widget.mount();
    widgetRef.current = widget;
    return () => {
      widget.destroy();
      widgetRef.current = null;
    };
    // Structural options are fixed at mount; remount with a React `key` to change them.
  }, [props.position, props.persistKey]);

  useEffect(() => {
    widgetRef.current?.updateItems(props.items);
  }, [props.items]);

  return null;
}

export type HotspotProps = HotspotConfig;

/**
 * A pulsing hotspot on `target`. Waits for the target to exist, so it works
 * with content that renders after the hotspot mounts.
 */
export function Hotspot(props: HotspotProps) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const targetKey = typeof props.target === 'string' ? props.target : JSON.stringify(props.target);

  useEffect(() => {
    const manager = new HotspotManager();
    const config: HotspotConfig = {
      ...propsRef.current,
      onClick: () => propsRef.current.onClick?.(),
    };

    if (manager.add(config)) return () => manager.destroy();

    // Target not rendered yet: retry when the DOM changes (coalesced per frame).
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (manager.add(config)) observer.disconnect();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      manager.destroy();
    };
  }, [props.id, targetKey, props.title, props.content]);

  return null;
}
