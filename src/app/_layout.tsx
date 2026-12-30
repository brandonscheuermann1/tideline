import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavDisclaimerModal } from '../components/NavDisclaimerModal';
import { FishingProvider } from '../context/FishingContext';
import { Colors } from '../theme/colors';

export default function RootLayout() {
  const [webStandalone, setWebStandalone] = useState(false);
  const [showWebSplash, setShowWebSplash] = useState(Platform.OS === 'web');
  const splashOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const timer = setTimeout(() => {
      Animated.timing(splashOpacity, {
        toValue: 0,
        duration: 260,
        useNativeDriver: true,
      }).start(() => {
        setShowWebSplash(false);
      });
    }, 650);
    return () => clearTimeout(timer);
  }, [splashOpacity]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    if (!document.querySelector('link[rel="manifest"]')) {
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = '/manifest.json';
      document.head.appendChild(link);
    }

    if (!document.querySelector('link[rel="apple-touch-icon"]')) {
      const appleIcon = document.createElement('link');
      appleIcon.rel = 'apple-touch-icon';
      appleIcon.sizes = '180x180';
      appleIcon.href = '/apple-touch-icon.png';
      document.head.appendChild(appleIcon);
    }

    if (!document.querySelector('meta[name="apple-mobile-web-app-capable"]')) {
      const meta = document.createElement('meta');
      meta.name = 'apple-mobile-web-app-capable';
      meta.content = 'yes';
      document.head.appendChild(meta);
    }

    let statusMeta = document.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]'
    ) as HTMLMetaElement | null;
    if (!statusMeta) {
      statusMeta = document.createElement('meta');
      statusMeta.name = 'apple-mobile-web-app-status-bar-style';
      document.head.appendChild(statusMeta);
    }
    statusMeta.content = 'black-translucent';

    let themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!themeMeta) {
      themeMeta = document.createElement('meta');
      themeMeta.name = 'theme-color';
      document.head.appendChild(themeMeta);
    }
    themeMeta.content = Colors.surface;

    const setMetaProperty = (property: string, content: string) => {
      let el = document.querySelector(`meta[property="${property}"]`) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('property', property);
        document.head.appendChild(el);
      }
      el.content = content;
    };

    setMetaProperty('og:title', 'TideLine — Fishing Charts & Catch Logbook');
    setMetaProperty(
      'og:description',
      'Long Island Sound fishing charts, catch logbook, tides, and pattern analytics.'
    );
    setMetaProperty('og:image', '/icon-512.png');

    let viewportMeta = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
    if (!viewportMeta) {
      viewportMeta = document.createElement('meta');
      viewportMeta.name = 'viewport';
      viewportMeta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      document.head.appendChild(viewportMeta);
    } else if (!viewportMeta.content.includes('viewport-fit=cover')) {
      viewportMeta.content = viewportMeta.content
        ? `${viewportMeta.content}, viewport-fit=cover`
        : 'width=device-width, initial-scale=1, viewport-fit=cover';
    }

    document.documentElement.style.backgroundColor = Colors.surface;
    document.body.style.backgroundColor = Colors.bg;
    document.body.style.paddingTop = '0px';

    if (!document.getElementById('tideline-web-touch-fix')) {
      const styleEl = document.createElement('style');
      styleEl.id = 'tideline-web-touch-fix';
      styleEl.textContent = `
        html, body {
          height: 100%;
          height: 100dvh;
          overscroll-behavior: none;
          -webkit-tap-highlight-color: transparent;
          touch-action: manipulation;
        }
        #root {
          height: 100%;
          display: flex;
          flex-direction: column;
        }
        button, [role="button"], [role="tab"], a {
          touch-action: manipulation;
          -webkit-tap-highlight-color: transparent;
          cursor: pointer;
        }
      `;
      document.head.appendChild(styleEl);
    }

    const isStandalone =
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia?.('(display-mode: standalone)').matches;
    setWebStandalone(Boolean(isStandalone));

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
  return (
    <SafeAreaProvider>
      <View
        style={{
          flex: 1,
          backgroundColor: Colors.surface,
          ...(Platform.OS === 'web' && webStandalone
            ? ({
                paddingTop: 'env(safe-area-inset-top, 0px)',
                paddingLeft: 'env(safe-area-inset-left, 0px)',
                paddingRight: 'env(safe-area-inset-right, 0px)',
              } as Record<string, unknown>)
            : null),
        }}
      >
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
          <NavDisclaimerModal />
          {Platform.OS === 'web' && showWebSplash && (
            <Animated.View
              pointerEvents="none"
              style={[styles.webSplashOverlay, { opacity: splashOpacity }]}
            >
              <Image
                source={require('../../assets/icon.png')}
                style={styles.webSplashIcon}
                resizeMode="contain"
              />
              <Text style={styles.webSplashTitle}>TideLine</Text>
              <Text style={styles.webSplashSub}>Long Island Sound Fishing</Text>
            </Animated.View>
          )}
        </FishingProvider>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  webSplashOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    gap: 10,
  },
  webSplashIcon: {
    width: 112,
    height: 112,
    borderRadius: 24,
  },
  webSplashTitle: {
    color: Colors.text,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  webSplashSub: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
});
