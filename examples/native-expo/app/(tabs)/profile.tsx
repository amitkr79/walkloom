import { useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  TourOverlay,
  TourScreen,
  TourTooltip,
  useNativeEngine,
  useNativeTour,
  useTourTarget,
} from '@walkloom/native';
import { profileTour } from '../../tours/home';

export default function Profile() {
  return (
    <TourScreen name="profile">
      <ProfileContent />
    </TourScreen>
  );
}

function ProfileContent() {
  const engine = useNativeEngine(profileTour);
  const tour = useNativeTour(engine);
  const [name, setName] = useState('');

  const nameRef = useTourTarget<View>('name-field');
  const saveRef = useTourTarget<View>('save');

  return (
    <View style={{ flex: 1, backgroundColor: '#fafafa' }}>
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 13, color: '#52525b', marginBottom: 16 }}>
          Start the tour, then tap the field. The tooltip moves above the keyboard.
        </Text>

        <View ref={nameRef} collapsable={false} style={{ marginBottom: 16 }}>
          <Text style={{ fontSize: 13, color: '#52525b', marginBottom: 6 }}>Full name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Amit Kumar"
            style={{
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: 'rgba(9,9,11,0.09)',
              borderRadius: 12,
              paddingHorizontal: 14,
              paddingVertical: 12,
              fontSize: 15,
            }}
          />
        </View>

        {/* Pushes the save button far enough down that the keyboard overlaps it. */}
        <View style={{ height: 320 }} />

        <View ref={saveRef} collapsable={false}>
          <TouchableOpacity
            style={{
              backgroundColor: '#18181b',
              borderRadius: 12,
              paddingVertical: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '600' }}>Save changes</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          onPress={() => void tour.start()}
          style={{ marginTop: 20, alignItems: 'center' }}
        >
          <Text style={{ color: '#18181b', fontWeight: '600' }}>
            {tour.isActive ? 'Tour running…' : 'Start the profile tour'}
          </Text>
        </TouchableOpacity>
      </ScrollView>

      <TourOverlay engine={engine}>
        <TourTooltip engine={engine} />
      </TourOverlay>
    </View>
  );
}
