import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FishingProvider } from '../context/FishingContext';
import { Colors } from '../theme/colors';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <FishingProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: Colors.bg },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        </Stack>
      </FishingProvider>
    </SafeAreaProvider>
  );
}
