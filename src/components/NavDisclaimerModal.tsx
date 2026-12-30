import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { kvStore } from '../services/kvStore';
import { Colors } from '../theme/colors';

const DISCLAIMER_ACK_KEY = 'tideline:nav_disclaimer_ack:v1';

const openListeners = new Set<() => void>();

/** Opens the About / Privacy / Legal & Navigation Disclaimer modal from anywhere in the app. */
export function openAboutModal() {
  openListeners.forEach((listener) => listener());
}

const DATA_CREDITS = [
  { name: 'NOAA', detail: 'ENC Bathymetry, Nautical Charts, Tides & Currents' },
  { name: 'USCG', detail: 'Aids to Navigation & Local Notice to Mariners' },
  { name: 'CT DEEP', detail: 'Connecticut Marine & Inland Fishing Data' },
  { name: 'Open-Meteo', detail: 'Marine, Wind & Weather Forecasts' },
  { name: 'Windy', detail: 'Interactive Wind & Wave Forecast Links' },
];

export function NavDisclaimerModal({ delayMs = 0 }: { delayMs?: number }) {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  const [acknowledged, setAcknowledged] = useState(true);

  useEffect(() => {
    let active = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    const handleOpen = () => {
      if (active) setVisible(true);
    };
    openListeners.add(handleOpen);

    kvStore
      .getItem(DISCLAIMER_ACK_KEY)
      .then((val) => {
        if (!active) return;
        const isAcked = val === '1';
        setAcknowledged(isAcked);
        if (!isAcked) {
          if (delayMs > 0) {
            delayTimer = setTimeout(() => {
              if (active) setVisible(true);
            }, delayMs);
          } else {
            setVisible(true);
          }
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (delayTimer) clearTimeout(delayTimer);
      openListeners.delete(handleOpen);
    };
  }, [delayMs]);

  const handleAcknowledge = async () => {
    setVisible(false);
    setAcknowledged(true);
    await kvStore.setItem(DISCLAIMER_ACK_KEY, '1').catch(() => {});
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleAcknowledge}>
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Math.max(20, insets.top + 8),
            paddingBottom: Math.max(20, insets.bottom + 8),
          },
        ]}
      >
        <View style={styles.card}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.cardContent}
          >
            <View style={styles.headerRow}>
              <View style={styles.headerTextWrap}>
                <Text style={styles.appTitle}>TideLine</Text>
                <Text style={styles.versionText}>v1.0.0 • About, Privacy &amp; Legal</Text>
              </View>
              {acknowledged && (
                <Pressable
                  onPress={handleAcknowledge}
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  hitSlop={10}
                  style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="close" size={20} color={Colors.textSecondary} />
                </Pressable>
              )}
            </View>

            <View style={styles.sectionBox}>
              <View style={styles.iconRow}>
                <View style={styles.iconCircle}>
                  <Ionicons name="warning-outline" size={20} color={Colors.accent} />
                </View>
                <Text style={styles.sectionTitle}>Not for Navigation</Text>
              </View>
              <Text style={styles.body}>
                TideLine displays NOAA, USCG, and CT DEEP depths, buoys, hazards, tides, and
                currents for recreational fishing reference only.
              </Text>
              <Text style={styles.body}>
                Do not use this app for official marine navigation. Always rely on official NOAA
                nautical charts, your vessel&apos;s depth sounder, and maintain a proper lookout.
              </Text>
            </View>

            <View style={styles.sectionBox}>
              <View style={styles.iconRow}>
                <View style={[styles.iconCircle, styles.privacyCircle]}>
                  <Ionicons name="shield-checkmark-outline" size={20} color={Colors.primary} />
                </View>
                <Text style={styles.sectionTitle}>100% On-Device Privacy</Text>
              </View>
              <Text style={styles.body}>
                All catch logs, saved spots, photos, and drift tracks are stored locally on your
                device. TideLine has no accounts, no cloud tracking, and no analytics.
              </Text>
            </View>

            <View style={styles.sectionBox}>
              <View style={styles.iconRow}>
                <View style={[styles.iconCircle, styles.creditsCircle]}>
                  <Ionicons name="layers-outline" size={20} color={Colors.textSecondary} />
                </View>
                <Text style={styles.sectionTitle}>Data Sources &amp; Credits</Text>
              </View>
              <View style={styles.creditsList}>
                {DATA_CREDITS.map((credit) => (
                  <View key={credit.name} style={styles.creditRow}>
                    <Text style={styles.creditName}>{credit.name}</Text>
                    <Text style={styles.creditDetail}>{credit.detail}</Text>
                  </View>
                ))}
              </View>
            </View>

            <Text style={styles.footerVersion}>TideLine v1.0.0</Text>

            <Pressable
              onPress={handleAcknowledge}
              style={({ pressed }) => [styles.ackBtn, pressed && styles.pressed]}
            >
              <Text style={styles.ackBtnText}>{acknowledged ? 'Close' : 'I Understand'}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '88%',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cardContent: {
    padding: 20,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTextWrap: {
    flex: 1,
  },
  appTitle: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: '800',
  },
  versionText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBox: {
    backgroundColor: Colors.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 13,
    gap: 8,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 183, 3, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyCircle: {
    backgroundColor: 'rgba(46, 196, 182, 0.14)',
  },
  creditsCircle: {
    backgroundColor: 'rgba(156, 180, 201, 0.14)',
  },
  sectionTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '800',
  },
  body: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  creditsList: {
    gap: 6,
  },
  creditRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  creditName: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
    minWidth: 82,
  },
  creditDetail: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
  },
  footerVersion: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  ackBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  ackBtnText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
  pressed: { opacity: 0.8 },
});
