import { Tabs } from 'expo-router'
import { Feather } from '@expo/vector-icons'
import { TAB_SCREEN_OPTIONS } from '@/constants/tabOptions'

// Admin has its own group (2026-10-09): user management and system status,
// without the player/attendance/fichajes screens of (subcomision).
export default function AdminLayout() {
  return (
    <Tabs screenOptions={TAB_SCREEN_OPTIONS}>
      <Tabs.Screen
        name="usuarios"
        options={{ title: 'Usuarios', tabBarIcon: ({ color, size }) => <Feather name="users" size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="comunicados"
        options={{ title: 'Comunicados', tabBarIcon: ({ color, size }) => <Feather name="rss" size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="sistema"
        options={{ title: 'Sistema', tabBarIcon: ({ color, size }) => <Feather name="server" size={size} color={color} /> }}
      />
      {/* Tennis bookings: hidden for admin (requested 2026-12-02); the tennis subcomisión manages them.
          The route stays so admin keeps server-side access. */}
      <Tabs.Screen
        name="canchas"
        options={{
          title: 'Canchas',
          href: null,
          tabBarIcon: ({ color, size }) => <Feather name="grid" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="sobre"
        options={{ title: 'Mi perfil', tabBarIcon: ({ color, size }) => <Feather name="user" size={size} color={color} /> }}
      />
    </Tabs>
  )
}
