import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  I18nManager,
  Modal,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useOptionalNativeContext } from '../provider';
import { defaultNativeTheme, type NativeTheme } from '../theme';

export interface TourWelcomeModalProps {
  visible: boolean;
  /** Hero heading displayed in the centre (e.g. `"Welcome..."`). */
  title: string;
  /** Optional subtitle below the title. */
  description?: string;
  /** Primary bottom CTA label. Default `"Continue"`. */
  continueLabel?: string;
  /** Top-right dismiss label. Default `"Skip"`. */
  skipLabel?: string;
  /** Optional mute button toggle callback (when voice narration is enabled). */
  isMuted?: boolean;
  onToggleMute?: () => void;
  /** Called when the user continues into the guided tour. */
  onContinue: () => void;
  /** Called when the user skips or presses Android back. */
  onSkip: () => void;
  /** Optional theme overrides. */
  theme?: Partial<NativeTheme>;
  /** Override RTL mirroring for the top action row. */
  isRTL?: boolean;
  /** Animation duration in ms. Default 280. */
  duration?: number;
}

/**
 * Animated full-screen welcome screen before a spotlight tour begins.
 * Extracted from Rahi Seva's battle-tested `WelcomeTourGuide` modal with
 * safe-area awareness, theme tokens, and Reduced Motion support.
 */
export function TourWelcomeModal({
  visible,
  title,
  description,
  continueLabel = 'Continue',
  skipLabel = 'Skip',
  isMuted,
  onToggleMute,
  onContinue,
  onSkip,
  theme: themeOverride,
  isRTL: isRTLProp,
  duration = 280,
}: TourWelcomeModalProps) {
  const ctx = useOptionalNativeContext();
  const baseTheme = ctx?.theme ?? defaultNativeTheme;
  const theme: NativeTheme = themeOverride ? { ...baseTheme, ...themeOverride } : baseTheme;
  const insets = ctx?.insets ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const isRTL = isRTLProp ?? ctx?.isRTL ?? Boolean(I18nManager?.isRTL);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.86)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((on) => alive && setReduceMotion(!!on))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    fadeAnim.setValue(0);
    scaleAnim.setValue(reduceMotion ? 1 : 0.86);
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: reduceMotion ? 0 : duration,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 50,
        friction: 7,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, duration, reduceMotion, fadeAnim, scaleAnim]);

  if (!visible) return null;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={onSkip}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: theme.overlay,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 28,
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: insets.top + 16,
            ...(isRTL ? { left: insets.left + 20 } : { right: insets.right + 20 }),
            flexDirection: isRTL ? 'row-reverse' : 'row',
            alignItems: 'center',
            gap: 10,
            zIndex: 10,
          }}
        >
          {onToggleMute ? (
            <TouchableOpacity
              onPress={onToggleMute}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={isMuted ? 'Unmute narration' : 'Mute narration'}
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: 'rgba(255, 255, 255, 0.2)',
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '600' }}>
                {isMuted ? 'Off' : 'On'}
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            onPress={onSkip}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={skipLabel}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 8,
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ color: theme.primary, fontSize: 16, fontWeight: '600', marginRight: 4 }}>
              {skipLabel}
            </Text>
            <Text style={{ color: theme.primary, fontSize: 20, fontWeight: '700' }}>›</Text>
          </TouchableOpacity>
        </View>

        <Animated.View
          style={{
            alignItems: 'center',
            opacity: fadeAnim,
            transform: [{ scale: scaleAnim }],
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              fontSize: 40,
              fontWeight: '700',
              color: '#ffffff',
              textAlign: 'center',
              letterSpacing: 1,
              textShadowColor: 'rgba(0, 0, 0, 0.4)',
              textShadowOffset: { width: 0, height: 2 },
              textShadowRadius: 6,
            }}
          >
            {title}
          </Text>
          {description ? (
            <Text
              style={{
                marginTop: 14,
                fontSize: 16,
                lineHeight: 24,
                color: 'rgba(255, 255, 255, 0.92)',
                textAlign: 'center',
                maxWidth: 320,
              }}
            >
              {description}
            </Text>
          ) : null}
        </Animated.View>

        <Animated.View
          style={{
            position: 'absolute',
            bottom: insets.bottom + 44,
            left: 0,
            right: 0,
            alignItems: 'center',
            paddingHorizontal: 24,
            opacity: fadeAnim,
          }}
        >
          <TouchableOpacity
            onPress={onContinue}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={continueLabel}
            style={{
              backgroundColor: theme.primary,
              paddingVertical: 15,
              paddingHorizontal: 44,
              borderRadius: 999,
              minWidth: 200,
              alignItems: 'center',
              shadowColor: '#000',
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.3,
              shadowRadius: 8,
              elevation: 8,
            }}
          >
            <Text style={{ color: theme.primaryText, fontSize: 17, fontWeight: '700' }}>
              {continueLabel}
            </Text>
          </TouchableOpacity>
        </Animated.View>
      </View>
    </Modal>
  );
}
