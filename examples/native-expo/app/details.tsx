import { Text, View } from 'react-native';

/** A pushed stack screen, for checking the overlay covers the stack header. */
export default function Details() {
  return (
    <View style={{ flex: 1, padding: 16, backgroundColor: '#fafafa' }}>
      <Text style={{ fontSize: 15, color: '#09090b' }}>
        Pushed screen. Start a tour here to confirm the overlay dims the header above.
      </Text>
    </View>
  );
}
