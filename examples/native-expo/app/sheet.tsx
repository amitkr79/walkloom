import { useState } from 'react';
import { Modal, Text, TouchableOpacity, View } from 'react-native';
import {
  TourOverlay,
  TourTooltip,
  useNativeEngine,
  useNativeTour,
  useTourTarget,
} from '@walkloom/native';
import type { WalkLoomConfig } from '@walkloom/native';

/**
 * A tour step whose target lives inside the app's own Modal.
 *
 * Two React Native modals are separate native windows with no defined z-order,
 * so the overlay must NOT present a second one here. `hostMode="inline"` drops
 * the Modal and renders into the sheet's own view tree instead; the overlay
 * measures its host's window offset so the cutout still lands on the target.
 */
const sheetTour: Omit<WalkLoomConfig, 'headless' | 'platform'> = {
  id: 'native-sheet',
  steps: [
    {
      target: 'sheet-confirm',
      title: 'Inside a sheet',
      content:
        'This step targets a button inside a Modal. The overlay renders inline, not as a second modal.',
      placement: 'top',
    },
  ],
};

export default function SheetScreen() {
  const [open, setOpen] = useState(false);
  const engine = useNativeEngine(sheetTour);
  const tour = useNativeTour(engine);

  const confirmRef = useTourTarget<View>('sheet-confirm');

  return (
    <View style={{ flex: 1, padding: 16, backgroundColor: '#fafafa' }}>
      <Text style={{ fontSize: 15, color: '#09090b', marginBottom: 16 }}>
        Open the sheet, then start the tour. The dim should appear inside the sheet, with the
        confirm button cut out — not behind it, and not as a second stacked modal.
      </Text>

      <TouchableOpacity
        onPress={() => setOpen(true)}
        style={{
          backgroundColor: '#18181b',
          borderRadius: 12,
          paddingVertical: 14,
          alignItems: 'center',
        }}
      >
        <Text style={{ color: '#fff', fontWeight: '600' }}>Open sheet</Text>
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.3)' }}>
          <View
            style={{
              backgroundColor: '#fff',
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              padding: 20,
              paddingBottom: 40,
            }}
          >
            <Text style={{ fontSize: 17, fontWeight: '600', marginBottom: 4 }}>
              Confirm booking
            </Text>
            <Text style={{ color: '#52525b', marginBottom: 20 }}>
              Airport transfer · 09:30 · ₹480
            </Text>

            <View ref={confirmRef} collapsable={false}>
              <TouchableOpacity
                style={{
                  backgroundColor: '#18181b',
                  borderRadius: 12,
                  paddingVertical: 14,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '600' }}>Confirm</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => void tour.start()}
              style={{ marginTop: 16, alignItems: 'center' }}
            >
              <Text style={{ color: '#18181b', fontWeight: '600' }}>
                {tour.isActive ? 'Tour running…' : 'Start the tour in here'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setOpen(false)}
              style={{ marginTop: 12, alignItems: 'center' }}
            >
              <Text style={{ color: '#52525b' }}>Close</Text>
            </TouchableOpacity>

            {/* Inline: lives in the sheet's view tree, no second native window. */}
            <TourOverlay engine={engine} hostMode="inline">
              <TourTooltip engine={engine} />
            </TourOverlay>
          </View>
        </View>
      </Modal>
    </View>
  );
}
