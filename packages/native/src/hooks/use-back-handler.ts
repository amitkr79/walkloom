import { useEffect } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * Intercepts the Android hardware back button while a tour is running, so back
 * dismisses the tour instead of navigating the screen away and leaving an
 * orphaned overlay behind. No-op on iOS.
 */
export function useBackHandler(enabled: boolean, onBack: () => void): void {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true; // handled: don't pop the navigation stack
    });
    return () => sub.remove();
  }, [enabled, onBack]);
}
