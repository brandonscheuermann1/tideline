import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';
import { Colors } from '../../theme/colors';

export default function TabsLayout() {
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
        sceneStyle: {
          backgroundColor: Colors.bg,
        },
        tabBarStyle:
          Platform.OS === 'web'
            ? ({
                backgroundColor: Colors.surface,
                borderTopColor: Colors.border,
                borderTopWidth: 1,
                height: 'calc(64px + env(safe-area-inset-bottom, 0px))',
                paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
                paddingTop: 8,
              } as unknown as Record<string, unknown>)
            : {
                backgroundColor: Colors.surface,
                borderTopColor: Colors.border,
                borderTopWidth: 1,
                height: Platform.OS === 'ios' ? 84 : 66,
                paddingBottom: Platform.OS === 'ios' ? 24 : 10,
                paddingTop: 8,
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
