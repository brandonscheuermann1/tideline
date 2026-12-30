import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { kvStore } from '../services/kvStore';
import { Colors } from '../theme/colors';

const DISCLAIMER_ACK_KEY = 'tideline:nav_disclaimer_ack:v1';

export function NavDisclaimerModal() {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    kvStore
      .getItem(DISCLAIMER_ACK_KEY)
      .then((val) => {
        if (active && val !== '1') {
          setVisible(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleAcknowledge = async () => {
    setVisible(false);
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
            <View style={styles.iconRow}>
              <View style={styles.iconCircle}>
                <Ionicons name="warning-outline" size={24} color={Colors.accent} />
              </View>
              <Text style={styles.title}>Not for Navigation</Text>
            </View>

            <Text style={styles.body}>
              TideLine displays NOAA, USCG, and CT DEEP depths, buoys, hazards, tides, and
              currents for recreational fishing reference only.
            </Text>
            <Text style={styles.body}>
              Do not use this app for official marine navigation. Always rely on official NOAA
              nautical charts, your vessel&apos;s depth sounder, and maintain a proper lookout.
            </Text>

            <Pressable
              onPress={handleAcknowledge}
              style={({ pressed }) => [styles.ackBtn, pressed && styles.pressed]}
            >
              <Text style={styles.ackBtnText}>I Understand</Text>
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
    maxWidth: 400,
    maxHeight: '85%',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.accent,
  },
  cardContent: {
    padding: 20,
    gap: 12,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 183, 3, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: Colors.text,
    fontSize: 19,
    fontWeight: '800',
  },
  body: {
    color: Colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  ackBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  ackBtnText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
  pressed: { opacity: 0.8 },
});
