import { Tabs } from 'expo-router';
import { Text } from 'react-native';

/**
 * A real bottom tab bar. This is the thing that used to paint over the tour
 * overlay: the overlay now renders inside a Modal, so it covers this bar.
 */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: '#18181b',
        headerTitleStyle: { fontSize: 17, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 18 }}>●</Text>,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 18 }}>◆</Text>,
        }}
      />
    </Tabs>
  );
}
