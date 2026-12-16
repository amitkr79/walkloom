import { useCallback, useRef, useState } from 'react';
import { Link } from 'expo-router';
import {
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  TourOverlay,
  TourTooltip,
  createScrollIntoView,
  useNativeEngine,
  useNativeTour,
  useTourTarget,
} from '@walkloom/native';
import { homeTour } from '../../tours/home';

const ROWS = Array.from({ length: 25 }, (_, i) => `Booking #${1000 + i}`);

export default function Home() {
  const scrollRef = useRef<ScrollView>(null);
  const offset = useRef(0);

  // Tracking the offset lets scroll-into-view compute an absolute position
  // from a window-relative measurement.
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  }, []);

  const [scrollTo] = useState(() =>
    createScrollIntoView(() => scrollRef.current, { getOffset: () => offset.current }),
  );

  // scrollTo is per-screen: this screen owns the ScrollView.
  const engine = useNativeEngine(homeTour, { scrollTo });
  const tour = useNativeTour(engine);

  const greetingRef = useTourTarget<View>('greeting');
  const avatarRef = useTourTarget<View>('avatar');
  const searchRef = useTourTarget<View>('search');

  return (
    <View style={{ flex: 1, backgroundColor: '#fafafa' }}>
      <ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <View
            ref={avatarRef}
            collapsable={false}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: '#18181b',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '600' }}>AK</Text>
          </View>

          <View ref={greetingRef} collapsable={false} style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: '700', color: '#09090b' }}>Good morning</Text>
            <Text style={{ fontSize: 14, color: '#52525b' }}>Where are you heading?</Text>
          </View>
        </View>

        <View
          ref={searchRef}
          collapsable={false}
          style={{
            backgroundColor: '#fff',
            borderRadius: 14,
            borderWidth: 1,
            borderColor: 'rgba(9,9,11,0.09)',
            padding: 16,
            marginBottom: 20,
          }}
        >
          <Text style={{ color: '#52525b' }}>Search for a destination…</Text>
        </View>

        <TouchableOpacity
          onPress={() => void tour.start()}
          style={{
            backgroundColor: '#18181b',
            borderRadius: 12,
            paddingVertical: 14,
            alignItems: 'center',
            marginBottom: 24,
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>
            {tour.isActive ? 'Tour running…' : 'Start the tour'}
          </Text>
        </TouchableOpacity>

        <Link href="/sheet" asChild>
          <TouchableOpacity style={{ alignItems: 'center', marginBottom: 24 }}>
            <Text style={{ color: '#18181b', fontWeight: '600' }}>
              Check a tour inside a bottom sheet →
            </Text>
          </TouchableOpacity>
        </Link>

        <Text style={{ fontSize: 13, color: '#52525b', marginBottom: 8 }}>
          Recent bookings — step 4 targets row 15, below the fold.
        </Text>

        {ROWS.map((label, i) => (
          <Row key={label} label={label} index={i} />
        ))}
      </ScrollView>

      {/* Renders in a Modal, so it dims the tab bar and the header too.
          Step 2 targets the avatar, so the cutout goes round for that one. */}
      <TourOverlay engine={engine} shape={tour.state.currentStepIndex === 1 ? 'circle' : 'rect'}>
        <TourTooltip engine={engine} />
      </TourOverlay>
    </View>
  );
}

function Row({ label, index }: { label: string; index: number }) {
  const ref = useTourTarget<View>(`row-${index}`);
  return (
    <View
      ref={ref}
      collapsable={false}
      style={{
        backgroundColor: '#fff',
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(9,9,11,0.06)',
        padding: 14,
        marginBottom: 8,
      }}
    >
      <Text style={{ color: '#09090b', fontWeight: '500' }}>{label}</Text>
      <Text style={{ color: '#52525b', fontSize: 13, marginTop: 2 }}>
        Completed · ₹{240 + index * 7}
      </Text>
    </View>
  );
}
