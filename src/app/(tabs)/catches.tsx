import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { buildCsvExport, buildJsonExport, useFishing } from '../../context/FishingContext';
import { formatCoords } from '../../services/locationWeather';
import { Colors } from '../../theme/colors';
import { CatchEntry } from '../../types/fishing';

function formatCatchDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface TopCount {
  label: string;
  count: number;
}

function getTopCount(values: (string | undefined)[]): TopCount | null {
  const counts = new Map<string, TopCount>();
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { label: trimmed, count: 1 });
    }
  }
  let best: TopCount | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  return best;
}

export default function CatchesScreen() {
  const { catches, spots, conditions, deleteCatch, clearDemoData } = useFishing();
  const [query, setQuery] = useState('');
  const [selectedCatch, setSelectedCatch] = useState<CatchEntry | null>(null);

  const stats = useMemo(() => {
    const speciesSet = new Set(catches.map((c) => c.species.trim().toLowerCase()));
    let maxWeight = 0;
    for (const c of catches) {
      if (c.weightLbs && c.weightLbs > maxWeight) maxWeight = c.weightLbs;
    }
    return {
      total: catches.length,
      speciesCount: speciesSet.size,
      personalBest: maxWeight > 0 ? `${maxWeight} lb` : '—',
    };
  }, [catches]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catches;
    return catches.filter(
      (c) =>
        c.species.toLowerCase().includes(q) ||
        (c.lureOrBait && c.lureOrBait.toLowerCase().includes(q)) ||
        (c.spotName && c.spotName.toLowerCase().includes(q)) ||
        (c.notes && c.notes.toLowerCase().includes(q))
    );
  }, [catches, query]);

  const insights = useMemo(() => {
    return {
      topTide: getTopCount(filtered.map((c) => c.conditions.tideState)),
      topLure: getTopCount(filtered.map((c) => c.lureOrBait)),
      topSpot: getTopCount(filtered.map((c) => c.spotName)),
    };
  }, [filtered]);

  const hasDemoData = useMemo(() => {
    return (
      catches.some((c) => c.id.startsWith('catch_demo_')) ||
      spots.some((s) => s.id.startsWith('spot_demo_')) ||
      conditions.some((c) => c.id.startsWith('cond_demo_'))
    );
  }, [catches, spots, conditions]);

  const handleExportCsv = async () => {
    if (catches.length === 0) {
      Alert.alert('Nothing to Export', 'Log at least one catch before exporting CSV.');
      return;
    }
    try {
      await Share.share({
        title: 'TideLine Catches (CSV)',
        message: buildCsvExport(catches),
      });
    } catch {
      Alert.alert('Export Failed', 'Unable to open the share sheet right now.');
    }
  };

  const handleExportJson = async () => {
    if (catches.length === 0 && spots.length === 0 && conditions.length === 0) {
      Alert.alert('Nothing to Export', 'Your logbook is currently empty.');
      return;
    }
    try {
      await Share.share({
        title: 'TideLine Backup (JSON)',
        message: buildJsonExport({ catches, spots, conditions }),
      });
    } catch {
      Alert.alert('Export Failed', 'Unable to open the share sheet right now.');
    }
  };

  const confirmClearDemo = () => {
    Alert.alert(
      'Clear Demo Data',
      'Remove all seeded demo catches, spots, and conditions? Your own logged entries will be kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Demo',
          style: 'destructive',
          onPress: async () => {
            await clearDemoData();
            if (selectedCatch?.id.startsWith('catch_demo_')) {
              setSelectedCatch(null);
            }
          },
        },
      ]
    );
  };

  const confirmDelete = (item: CatchEntry) => {
    Alert.alert('Delete Catch', `Remove ${item.species} from your logbook?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteCatch(item.id);
          if (selectedCatch?.id === item.id) setSelectedCatch(null);
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      {/* Stats Row */}
      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{stats.total}</Text>
          <Text style={styles.statLabel}>Catches</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{stats.personalBest}</Text>
          <Text style={styles.statLabel}>Heaviest</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{stats.speciesCount}</Text>
          <Text style={styles.statLabel}>Species</Text>
        </View>
      </View>

      {/* Search */}
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search species, lure, spot..."
          placeholderTextColor={Colors.textMuted}
          value={query}
          onChangeText={setQuery}
        />
        {query.length > 0 && (
          <Pressable onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
          </Pressable>
        )}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            {/* What's Working Insights Card */}
            {filtered.length > 0 && (
              <View style={styles.insightsCard}>
                <View style={styles.insightsHeader}>
                  <View style={styles.insightsTitleRow}>
                    <Ionicons name="sparkles-outline" size={16} color={Colors.accent} />
                    <Text style={styles.insightsTitle}>What&apos;s Working</Text>
                  </View>
                  <Text style={styles.insightsSub}>
                    {query.trim()
                      ? `${filtered.length} matching`
                      : `${filtered.length} ${filtered.length === 1 ? 'catch' : 'catches'}`}
                  </Text>
                </View>

                <View style={styles.insightsGrid}>
                  <View style={styles.insightTile}>
                    <Text style={styles.insightLabel}>Top Tide</Text>
                    <Text style={styles.insightValue} numberOfLines={1}>
                      {insights.topTide
                        ? `${insights.topTide.label} (${insights.topTide.count})`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.insightTile}>
                    <Text style={styles.insightLabel}>Top Lure</Text>
                    <Text style={styles.insightValue} numberOfLines={1}>
                      {insights.topLure
                        ? `${insights.topLure.label} (${insights.topLure.count})`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.insightTile}>
                    <Text style={styles.insightLabel}>Top Spot</Text>
                    <Text style={styles.insightValue} numberOfLines={1}>
                      {insights.topSpot
                        ? `${insights.topSpot.label} (${insights.topSpot.count})`
                        : '—'}
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Backup & Data Action Row */}
            <View style={styles.backupRow}>
              <Text style={styles.backupLabel}>Backup &amp; Data</Text>
              <View style={styles.backupActions}>
                <Pressable
                  onPress={handleExportCsv}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="document-text-outline" size={14} color={Colors.primary} />
                  <Text style={styles.actionBtnText}>Export CSV</Text>
                </Pressable>
                <Pressable
                  onPress={handleExportJson}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="code-slash-outline" size={14} color={Colors.primary} />
                  <Text style={styles.actionBtnText}>Export JSON</Text>
                </Pressable>
                <Pressable
                  onPress={confirmClearDemo}
                  disabled={!hasDemoData}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.actionBtnDanger,
                    !hasDemoData && styles.actionBtnDisabled,
                    pressed && hasDemoData && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={14}
                    color={hasDemoData ? Colors.danger : Colors.textMuted}
                  />
                  <Text
                    style={[
                      styles.actionBtnText,
                      hasDemoData ? styles.actionBtnDangerText : styles.actionBtnDisabledText,
                    ]}
                  >
                    Clear Demo
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="fish-outline" size={44} color={Colors.textMuted} />
            <Text style={styles.emptyTitle}>No catches logged yet</Text>
            <Text style={styles.emptySub}>
              Use the Log Catch tab to record your next fish offline.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => setSelectedCatch(item)}
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            {item.photoUri ? (
              <Image source={{ uri: item.photoUri }} style={styles.thumb} />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <Ionicons name="fish" size={26} color={Colors.primary} />
              </View>
            )}

            <View style={styles.cardBody}>
              <View style={styles.cardHeader}>
                <Text style={styles.speciesTitle} numberOfLines={1}>
                  {item.species}
                </Text>
                <Text style={styles.dateText}>{formatCatchDate(item.caughtAt)}</Text>
              </View>

              <View style={styles.metricsRow}>
                {item.weightLbs !== undefined && (
                  <Text style={styles.metricBadge}>{item.weightLbs} lb</Text>
                )}
                {item.lengthIn !== undefined && (
                  <Text style={styles.metricBadge}>{item.lengthIn} in</Text>
                )}
                {item.lureOrBait && (
                  <Text style={styles.lureText} numberOfLines={1}>
                    • {item.lureOrBait}
                  </Text>
                )}
              </View>

              <View style={styles.metaRow}>
                <Ionicons name="location-outline" size={13} color={Colors.textSecondary} />
                <Text style={styles.metaText} numberOfLines={1}>
                  {item.spotName || formatCoords(item.latitude, item.longitude)}
                </Text>
                {item.conditions.tideState && (
                  <Text style={styles.tidePill}>{item.conditions.tideState}</Text>
                )}
              </View>
            </View>
          </Pressable>
        )}
      />

      {/* Detail Modal */}
      <Modal
        visible={selectedCatch !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedCatch(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            {selectedCatch && (
              <ScrollView contentContainerStyle={styles.modalContent}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>{selectedCatch.species}</Text>
                  <Pressable onPress={() => setSelectedCatch(null)}>
                    <Ionicons name="close" size={26} color={Colors.textSecondary} />
                  </Pressable>
                </View>

                {selectedCatch.photoUri && (
                  <Image
                    source={{ uri: selectedCatch.photoUri }}
                    style={styles.modalPhoto}
                  />
                )}

                <Text style={styles.modalDate}>
                  {formatCatchDate(selectedCatch.caughtAt)} •{' '}
                  {selectedCatch.released ? 'Released' : 'Kept'}
                </Text>

                <View style={styles.detailGrid}>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Weight</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.weightLbs !== undefined
                        ? `${selectedCatch.weightLbs} lb`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Length</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.lengthIn !== undefined
                        ? `${selectedCatch.lengthIn} in`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Lure / Bait</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.lureOrBait || '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Spot / GPS</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.spotName ||
                        formatCoords(selectedCatch.latitude, selectedCatch.longitude)}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Tide</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.conditions.tideState || '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Water / Weather</Text>
                    <Text style={styles.detailValue}>
                      {[
                        selectedCatch.conditions.waterClarity,
                        selectedCatch.conditions.weather,
                      ]
                        .filter(Boolean)
                        .join(' • ') || '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Wind</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.conditions.windSpeedMph !== undefined
                        ? `${selectedCatch.conditions.windSpeedMph} mph${selectedCatch.conditions.windDir ? ` ${selectedCatch.conditions.windDir}` : ''}`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Water Temp</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.conditions.waterTempF !== undefined
                        ? `${selectedCatch.conditions.waterTempF}°F`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>Moon Phase</Text>
                    <Text style={styles.detailValue}>
                      {selectedCatch.conditions.moonPhase || '—'}
                    </Text>
                  </View>
                </View>

                {selectedCatch.notes && (
                  <View style={styles.notesBox}>
                    <Text style={styles.detailLabel}>Notes</Text>
                    <Text style={styles.notesText}>{selectedCatch.notes}</Text>
                  </View>
                )}

                <Pressable
                  onPress={() => confirmDelete(selectedCatch)}
                  style={styles.deleteBtn}
                >
                  <Ionicons name="trash-outline" size={18} color={Colors.danger} />
                  <Text style={styles.deleteBtnText}>Delete Catch</Text>
                </Pressable>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  statBox: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  statValue: {
    color: Colors.primary,
    fontSize: 20,
    fontWeight: '800',
  },
  statLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    color: Colors.text,
    fontSize: 15,
  },
  listContent: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
  },
  listHeader: {
    gap: 10,
  },
  insightsCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 10,
  },
  insightsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  insightsTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  insightsTitle: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  insightsSub: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  insightsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  insightTile: {
    flex: 1,
    backgroundColor: Colors.bg,
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 2,
  },
  insightLabel: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  insightValue: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  backupRow: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 8,
  },
  backupLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  backupActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  actionBtnText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  actionBtnDanger: {
    borderColor: Colors.danger,
  },
  actionBtnDangerText: {
    color: Colors.danger,
  },
  actionBtnDisabled: {
    borderColor: Colors.border,
    opacity: 0.45,
  },
  actionBtnDisabledText: {
    color: Colors.textMuted,
  },
  card: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 12,
    alignItems: 'center',
  },
  thumb: {
    width: 66,
    height: 66,
    borderRadius: 10,
  },
  thumbPlaceholder: {
    width: 66,
    height: 66,
    borderRadius: 10,
    backgroundColor: Colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: {
    flex: 1,
    gap: 5,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  speciesTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  dateText: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metricBadge: {
    color: Colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  lureText: {
    color: Colors.textSecondary,
    fontSize: 13,
    flex: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    color: Colors.textSecondary,
    fontSize: 12,
    flex: 1,
  },
  tidePill: {
    backgroundColor: Colors.surfaceElevated,
    color: Colors.primary,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  emptyBox: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 8,
  },
  emptyTitle: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  emptySub: {
    color: Colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  pressed: { opacity: 0.78 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.78)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  modalContent: {
    padding: 20,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    color: Colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  modalPhoto: {
    width: '100%',
    height: 220,
    borderRadius: 14,
  },
  modalDate: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  detailGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  detailItem: {
    width: '48%',
    backgroundColor: Colors.bg,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  detailLabel: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  detailValue: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  notesBox: {
    backgroundColor: Colors.bg,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  notesText: {
    color: Colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.danger,
    marginTop: 4,
  },
  deleteBtnText: {
    color: Colors.danger,
    fontSize: 15,
    fontWeight: '700',
  },
});
