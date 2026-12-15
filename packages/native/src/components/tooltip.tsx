/**
 * Native tooltip positioned near the current step's target.
 *
 * NOT VERIFIED ON DEVICE — this code requires a React Native runtime that is
 * not available in this build environment. Tested via mocked unit tests only.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { View, Text, TouchableOpacity, Dimensions } from 'react-native';
import type { WalkLoomEngine, PlatformRect, Placement } from '@walkloom/core';
import { measureTarget } from '../measure';
import { useOptionalNativeContext } from '../provider';

export interface TourTooltipProps {
  engine: WalkLoomEngine;
  renderContent?: (ctx: TooltipContext) => ReactNode;
}

export interface TooltipContext {
  title: string | undefined;
  content: string | undefined;
  index: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
  next: () => void;
  prev: () => void;
  skip: () => void;
}

const TOOLTIP_MARGIN = 8;

function computeTooltipPosition(
  targetRect: PlatformRect,
  screenWidth: number,
  screenHeight: number,
  placement: Placement = 'bottom',
): { top: number; left: number; maxWidth: number } {
  const maxWidth = Math.min(screenWidth - 32, 300);
  let top: number;
  const left = Math.max(16, Math.min(targetRect.x, screenWidth - maxWidth - 16));

  if (placement.startsWith('top')) {
    top = targetRect.y - TOOLTIP_MARGIN - 80;
  } else {
    top = targetRect.y + targetRect.height + TOOLTIP_MARGIN;
  }

  if (top < 16) top = targetRect.y + targetRect.height + TOOLTIP_MARGIN;
  if (top + 80 > screenHeight) top = targetRect.y - TOOLTIP_MARGIN - 80;

  return { top, left, maxWidth };
}

export function TourTooltip({ engine, renderContent }: TourTooltipProps) {
  const [state, setState] = useState(engine.getState());
  const [targetRect, setTargetRect] = useState<PlatformRect | null>(null);

  const measure = useOptionalNativeContext()?.measure;

  useEffect(() => {
    let measureToken = 0;
    return engine.subscribe((s) => {
      setState(s);
      const el = s.currentStep?.element;
      const token = ++measureToken;
      void measureTarget(el, measure).then((rect) => {
        if (token === measureToken) setTargetRect(rect);
      });
    });
  }, [engine, measure]);

  if (state.status !== 'active' || !state.currentStep) return null;

  const step = state.currentStep;
  const screen = Dimensions.get('window');
  const placement = step.config.placement ?? 'bottom';
  const pos = targetRect
    ? computeTooltipPosition(targetRect, screen.width, screen.height, placement)
    : { top: screen.height / 2 - 40, left: 16, maxWidth: screen.width - 32 };

  const ctx: TooltipContext = {
    title: step.config.title,
    content: step.config.content,
    index: state.currentStepIndex,
    total: state.steps.length,
    isFirst: state.currentStepIndex <= 0,
    isLast: state.currentStepIndex >= state.steps.length - 1,
    next: () => engine.next(),
    prev: () => engine.prev(),
    skip: () => engine.skip(),
  };

  if (renderContent) {
    return (
      <View
        style={{ position: 'absolute', top: pos.top, left: pos.left, maxWidth: pos.maxWidth }}
        accessible
        accessibilityRole="alert"
      >
        {renderContent(ctx)}
      </View>
    );
  }

  return (
    <View
      style={{
        position: 'absolute',
        top: pos.top,
        left: pos.left,
        maxWidth: pos.maxWidth,
        backgroundColor: '#fff',
        borderRadius: 8,
        padding: 16,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 8,
        elevation: 5,
      }}
      accessible
      accessibilityRole="alert"
    >
      {step.config.title ? (
        <Text
          style={{ fontSize: 16, fontWeight: '600', marginBottom: 4 }}
          accessibilityRole="header"
        >
          {step.config.title}
        </Text>
      ) : null}
      {step.config.content ? (
        <Text style={{ fontSize: 14, color: '#333', marginBottom: 12 }}>{step.config.content}</Text>
      ) : null}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 12, color: '#999' }}>
          {state.currentStepIndex + 1} / {state.steps.length}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {!ctx.isFirst && (
            <TouchableOpacity onPress={ctx.prev} accessibilityLabel="Previous step">
              <Text style={{ color: '#666', fontSize: 14 }}>Back</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={ctx.isLast ? () => engine.complete() : ctx.next}
            accessibilityLabel={ctx.isLast ? 'Finish tour' : 'Next step'}
          >
            <Text style={{ color: '#007AFF', fontSize: 14, fontWeight: '600' }}>
              {ctx.isLast ? 'Done' : 'Next'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}
