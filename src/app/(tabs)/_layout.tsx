import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openAboutModal } from '../../components/NavDisclaimerModal';
import { Colors } from '../../theme/colors';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const [isWebStandalone, setIsWebStandalone] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const standalone =
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
      Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
    setIsWebStandalone(standalone);
  }, []);

  const nativeBottomPad = Math.max(insets.bottom, 10);
  const nativeTabHeight = 58 + nativeBottomPad;

  const webTabStyle = isWebStandalone
    ? ({
        height: 'auto',
        minHeight: 64,
        paddingBottom: 'calc(10px + env(safe-area-inset-bottom, 0px))',
      } as Record<string, unknown>)
    : {
        height: 64,
        paddingBottom: 10,
      };

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: Colors.surface,
        },
        headerTintColor: Colors.text,
        headerTitleStyle: {
          fontWeight: '700',
          fontSize: 18,
        },
        headerTitleAlign: 'center',
        headerShadowVisible: false,
        headerRight: () => (
          <Pressable
            onPress={openAboutModal}
            accessibilityLabel="About, Privacy, and Legal"
            accessibilityRole="button"
            hitSlop={10}
            style={({ pressed }) => ({
              marginRight: 14,
              padding: 4,
              opacity: pressed ? 0.6 : 0.78,
            })}
          >
            <Ionicons name="information-circle-outline" size={22} color={Colors.textSecondary} />
          </Pressable>
        ),
        sceneStyle: {
          backgroundColor: Colors.bg,
        },
        tabBarStyle: {
          backgroundColor: Colors.surface,
          borderTopColor: Colors.border,
          borderTopWidth: 1,
          paddingTop: 8,
          ...(Platform.OS === 'web'
            ? webTabStyle
            : {
                height: nativeTabHeight,
                paddingBottom: nativeBottomPad,
              }),
        },
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Log Catch',
          headerTitle: 'TideLine • Quick Log',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="add-circle" size={size + 2} color={typeof color === 'string' ? color : Colors.primary} />
          ),
        }}
      />
      <Tabs.Screen
        name="catches"
        options={{
          title: 'Logbook',
          headerTitle: 'Catch Logbook',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="fish" size={size} color={typeof color === 'string' ? color : Colors.primary} />
          ),
        }}
      />
      <Tabs.Screen
        name="spots"
        options={{
          title: 'Map',
          headerTitle: 'Fishing Map',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="location" size={size} color={typeof color === 'string' ? color : Colors.primary} />
          ),
        }}
      />
      <Tabs.Screen
        name="conditions"
        options={{
          title: 'Tides',
          headerTitle: 'Tides & Forecast',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="water" size={size} color={typeof color === 'string' ? color : Colors.primary} />
          ),
        }}
      />
      <Tabs.Screen
        name="trends"
        options={{
          title: 'Trends',
          headerTitle: 'Catch Trends',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="stats-chart" size={size} color={typeof color === 'string' ? color : Colors.primary} />
          ),
        }}
      />
    </Tabs>
  );
}
