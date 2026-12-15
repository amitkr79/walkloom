/**
 * Semi-transparent overlay with a spotlight cutout around the tour target.
 *
 * NOT VERIFIED ON DEVICE — this code requires a React Native runtime (Metro,
 * iOS Simulator or Android Emulator) that is not available in this build
 * environment. The API and structure are tested via mocked unit tests only.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { View, TouchableOpacity } from 'react-native';
import type { WalkLoomEngine, PlatformRect } from '@walkloom/core';

export interface TourOverlayProps {
  engine: WalkLoomEngine;
  color?: string;
  opacity?: number;
  children?: ReactNode;
  onPress?: () => void;
}

interface MeasurableView {
  measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void;
}

const FILL = { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 };

export function TourOverlay({
  engine,
  color = '#000',
  opacity: overlayOpacity = 0.5,
  children,
  onPress,
}: TourOverlayProps) {
  const [rect, setRect] = useState<PlatformRect | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const unsub = engine.subscribe((state) => {
      setVisible(state.status === 'active');
      const el = state.currentStep?.element as MeasurableView | null;
      if (el?.measureInWindow) {
        el.measureInWindow((x, y, w, h) => {
          setRect({ x, y, width: w, height: h });
        });
      } else {
        setRect(null);
      }
    });
    return unsub;
  }, [engine]);

  if (!visible) return null;

  const padding = 4;

  const regions = rect
    ? [
        { top: 0, left: 0, right: 0, height: Math.max(0, rect.y - padding) },
        {
          top: rect.y - padding,
          left: 0,
          width: Math.max(0, rect.x - padding),
          height: rect.height + padding * 2,
        },
        {
          top: rect.y - padding,
          left: rect.x + rect.width + padding,
          right: 0,
          height: rect.height + padding * 2,
        },
        { top: rect.y + rect.height + padding, left: 0, right: 0, bottom: 0 },
      ]
    : [{ top: 0, left: 0, right: 0, bottom: 0 }];

  return (
    <View style={FILL} pointerEvents="box-none" accessibilityRole="none">
      {regions.map((r, i) => (
        <TouchableOpacity
          key={i}
          activeOpacity={1}
          onPress={onPress}
          style={{
            position: 'absolute' as const,
            backgroundColor: color,
            opacity: overlayOpacity,
            ...r,
          }}
          accessibilityRole="none"
        />
      ))}
      {children}
    </View>
  );
}
