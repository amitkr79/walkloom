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
import { measureTarget } from '../measure';
import { useOptionalNativeContext } from '../provider';

export interface TourOverlayProps {
  engine: WalkLoomEngine;
  color?: string;
  opacity?: number;
  children?: ReactNode;
  onPress?: () => void;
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

  const measure = useOptionalNativeContext()?.measure;

  useEffect(() => {
    let measureToken = 0;
    const unsub = engine.subscribe((state) => {
      setVisible(state.status === 'active');
      const el = state.currentStep?.element;
      const token = ++measureToken;
      void measureTarget(el, measure).then((rect) => {
        if (token === measureToken) setRect(rect);
      });
    });
    return unsub;
  }, [engine, measure]);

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
