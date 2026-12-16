import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Svg from 'react-native-svg';
import { WalkLoomNativeProvider } from '@walkloom/native';

/**
 * The provider needs the insets from inside SafeAreaProvider, so it lives in
 * its own component one level down.
 */
function TourHost({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();

  return (
    <WalkLoomNativeProvider
      // Keeps the tooltip clear of the notch and the home indicator.
      insets={insets}
      // Enables the masked spotlight, so the cutout gets real rounded corners.
      svg={Svg}
    >
      {children}
    </WalkLoomNativeProvider>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <TourHost>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: true }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="details" options={{ title: 'Booking details' }} />
            <Stack.Screen name="sheet" options={{ title: 'Tour inside a sheet' }} />
          </Stack>
        </TourHost>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
