import { useCallback, useMemo, useRef, useState } from 'react';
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
  TourErrorBoundary,
  TourOverlay,
  TourScreen,
  TourTooltip,
  TourWelcomeModal,
  createScrollIntoView,
  useNativeEngine,
  useNativeTour,
  useNativeVoice,
  useTourPreparation,
  useTourTarget,
  type NativeAudioPlayer,
  type NativeTooltipVariant,
} from '@walkloom/native';
import { homeTour } from '../../tours/home';

const ROWS = Array.from({ length: 25 }, (_, i) => `Booking #${1000 + i}`);

/** Zero-dep mock player so the harness demonstrates voice controls on device without API keys. */
function createMockVoicePlayer(onStatus?: (label: string) => void): NativeAudioPlayer {
  return {
    async prepare(_source, opts) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      return {
        async play() {
          onStatus?.('Speaking (mock)…');
          timer = setTimeout(() => {
            onStatus?.('Idle');
            opts.onFinish?.();
          }, 1800);
        },
        async stop() {
          if (timer) clearTimeout(timer);
          onStatus?.('Stopped');
        },
        async unload() {
          if (timer) clearTimeout(timer);
        },
      };
    },
  };
}

export default function Home() {
  const scrollRef = useRef<ScrollView>(null);
  const offset = useRef(0);

  const [variant, setVariant] = useState<NativeTooltipVariant>('floating');
  const [compact, setCompact] = useState(false);
  const [morph, setMorph] = useState(true);
  const [isRTL, setIsRTL] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('Idle');

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  }, []);

  const [scrollTo] = useState(() =>
    createScrollIntoView(() => scrollRef.current, {
      getOffset: () => offset.current,
      align: 'center',
      waitForSettle: true,
    }),
  );

  const engine = useNativeEngine(homeTour, { scrollTo });
  const tour = useNativeTour(engine);
  const prep = useTourPreparation(engine, { scrollSource: () => scrollRef.current });

  const mockPlayer = useMemo(() => createMockVoicePlayer(setVoiceStatus), []);
  const voice = useNativeVoice(engine, {
    player: mockPlayer,
    synthesize: async () => 'MOCK_AUDIO',
    startDelayMs: 250,
    stopDelayMs: 20,
  });

  return (
    <TourScreen name="home">
      <HomeContent
        scrollRef={scrollRef}
        onScroll={onScroll}
        engine={engine}
        tour={tour}
        prep={prep}
        voice={voice}
        voiceStatus={voiceStatus}
        variant={variant}
        setVariant={setVariant}
        compact={compact}
        setCompact={setCompact}
        morph={morph}
        setMorph={setMorph}
        isRTL={isRTL}
        setIsRTL={setIsRTL}
        showWelcome={showWelcome}
        setShowWelcome={setShowWelcome}
      />
    </TourScreen>
  );
}

function HomeContent({
  scrollRef,
  onScroll,
  engine,
  tour,
  prep,
  voice,
  voiceStatus,
  variant,
  setVariant,
  compact,
  setCompact,
  morph,
  setMorph,
  isRTL,
  setIsRTL,
  showWelcome,
  setShowWelcome,
}: {
  scrollRef: React.RefObject<ScrollView>;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  engine: ReturnType<typeof useNativeEngine>;
  tour: ReturnType<typeof useNativeTour>;
  prep: ReturnType<typeof useTourPreparation>;
  voice: ReturnType<typeof useNativeVoice>;
  voiceStatus: string;
  variant: NativeTooltipVariant;
  setVariant: (v: NativeTooltipVariant) => void;
  compact: boolean;
  setCompact: (v: boolean) => void;
  morph: boolean;
  setMorph: (v: boolean) => void;
  isRTL: boolean;
  setIsRTL: (v: boolean) => void;
  showWelcome: boolean;
  setShowWelcome: (v: boolean) => void;
}) {
  const greetingRef = useTourTarget<View>('greeting');
  const avatarRef = useTourTarget<View>('avatar');
  const searchRef = useTourTarget<View>('search');
  // Intentionally reuses the name 'save' from Profile tab to verify screen scoping.
  const saveRef = useTourTarget<View>('save');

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
            <Text style={{ fontSize: 14, color: '#52525b' }}>
              Voice: {voice.isMuted ? 'Muted' : voiceStatus}
            </Text>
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
            marginBottom: 16,
          }}
        >
          <Text style={{ color: '#52525b' }}>Search for a destination…</Text>
        </View>

        {/* Variant selector */}
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
          {(['floating', 'card', 'sheet'] as const).map((v) => (
            <TouchableOpacity
              key={v}
              onPress={() => setVariant(v)}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: 10,
                alignItems: 'center',
                backgroundColor: variant === v ? '#18181b' : '#fff',
                borderWidth: 1,
                borderColor: 'rgba(9,9,11,0.12)',
              }}
            >
              <Text style={{ color: variant === v ? '#fff' : '#18181b', fontWeight: '600' }}>
                {v}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Feature toggles */}
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
          <ToggleChip label="Compact" active={compact} onPress={() => setCompact(!compact)} />
          <ToggleChip label="Morph" active={morph} onPress={() => setMorph(!morph)} />
          <ToggleChip label="RTL" active={isRTL} onPress={() => setIsRTL(!isRTL)} />
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
          <TouchableOpacity
            onPress={() => prep.prepareAndStart()}
            style={{
              flex: 1,
              backgroundColor: '#18181b',
              borderRadius: 12,
              paddingVertical: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '600' }}>
              {prep.isPreparing
                ? 'Preparing…'
                : tour.isActive
                  ? 'Tour running…'
                  : `Start (${variant})`}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            ref={saveRef}
            onPress={() => setShowWelcome(true)}
            style={{
              paddingHorizontal: 16,
              backgroundColor: '#f4f4f5',
              borderRadius: 12,
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: 'rgba(9,9,11,0.1)',
            }}
          >
            <Text style={{ color: '#18181b', fontWeight: '600' }}>Welcome</Text>
          </TouchableOpacity>
        </View>

        <Link href="/sheet" asChild>
          <TouchableOpacity style={{ alignItems: 'center', marginBottom: 20 }}>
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

      <TourErrorBoundary>
        <TourWelcomeModal
          visible={showWelcome}
          title="Welcome..."
          description="Explore WalkLoom's battle-tested mobile tour guide with voice, morphing spotlight, compact mode, and RTL."
          isMuted={voice.isMuted}
          onToggleMute={voice.toggleMute}
          isRTL={isRTL}
          onSkip={() => setShowWelcome(false)}
          onContinue={() => {
            setShowWelcome(false);
            prep.prepareAndStart();
          }}
        />

        <TourOverlay
          engine={engine}
          isPreparing={prep.isPreparing}
          shape={tour.state.currentStepIndex === 1 ? 'circle' : 'rect'}
          highlightBorderColor={variant === 'floating' ? '#FEBB1B' : undefined}
          transitionMode={variant === 'floating' ? 'first-step' : 'always'}
          morph={morph}
        >
          <TourTooltip
            engine={engine}
            variant={variant}
            layout={compact ? 'compact' : 'auto'}
            isRTL={isRTL}
            voice={voice}
            transitionMode={variant === 'floating' ? 'first-step' : 'always'}
          />
        </TourOverlay>
      </TourErrorBoundary>
    </View>
  );
}

function ToggleChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{
        flex: 1,
        paddingVertical: 8,
        borderRadius: 999,
        alignItems: 'center',
        backgroundColor: active ? '#FEBB1B' : '#fff',
        borderWidth: 1,
        borderColor: active ? '#FEBB1B' : 'rgba(9,9,11,0.12)',
      }}
    >
      <Text style={{ color: '#09090b', fontSize: 13, fontWeight: '600' }}>
        {label}: {active ? 'ON' : 'OFF'}
      </Text>
    </TouchableOpacity>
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
