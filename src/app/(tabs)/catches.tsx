import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChipSelector } from '../../components/ChipSelector';
import { buildCsvExport, buildJsonExport, useFishing } from '../../context/FishingContext';
import { formatCoords } from '../../services/locationWeather';
import { Colors } from '../../theme/colors';
import {
  CatchEntry,
  TIDE_STATES,
  TideState,
  WATER_CLARITIES,
  WEATHER_CONDITIONS,
  WaterClarity,
  WeatherCondition,
} from '../../types/fishing';

function formatCatchDate(iso: string): string {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function downloadWebFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface WebAlertState {
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm?: () => void | Promise<void>;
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
  const insets = useSafeAreaInsets();
  const { catches, spots, conditions, updateCatch, deleteCatch, clearDemoData, restoreBackup } =
    useFishing();
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'photos'>('list');
  const [selectedCatch, setSelectedCatch] = useState<CatchEntry | null>(null);
  const [isEditing, setIsEditing] = useState(false);

  // Edit form fields
  const [editSpecies, setEditSpecies] = useState('');
  const [editWeight, setEditWeight] = useState('');
  const [editLength, setEditLength] = useState('');
  const [editLure, setEditLure] = useState('');
  const [editReleased, setEditReleased] = useState(true);
  const [editTide, setEditTide] = useState<TideState | undefined>(undefined);
  const [editClarity, setEditClarity] = useState<WaterClarity | undefined>(undefined);
  const [editWeather, setEditWeather] = useState<WeatherCondition | undefined>(undefined);
  const [editNotes, setEditNotes] = useState('');
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreJsonText, setRestoreJsonText] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [webAlert, setWebAlert] = useState<WebAlertState | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
      if (Platform.OS === 'web') {
        setWebAlert({
          title: 'Nothing to Export',
          message: 'Log at least one catch before exporting CSV.',
        });
      } else {
        Alert.alert('Nothing to Export', 'Log at least one catch before exporting CSV.');
      }
      return;
    }
    const csv = buildCsvExport(catches);
    if (Platform.OS === 'web') {
      try {
        const dateSlug = new Date().toISOString().slice(0, 10);
        const filename = `tideline-catches-${dateSlug}.csv`;
        downloadWebFile(filename, csv, 'text/csv;charset=utf-8');
        setWebAlert({
          title: 'CSV Downloaded',
          message: `Saved ${filename} (${catches.length} ${catches.length === 1 ? 'catch' : 'catches'}).`,
        });
      } catch {
        setWebAlert({
          title: 'Export Failed',
          message: 'Unable to download CSV right now.',
        });
      }
      return;
    }
    try {
      await Share.share({
        title: 'TideLine Catches (CSV)',
        message: csv,
      });
    } catch {
      Alert.alert('Export Failed', 'Unable to open the share sheet right now.');
    }
  };

  const handleExportJson = async () => {
    if (catches.length === 0 && spots.length === 0 && conditions.length === 0) {
      if (Platform.OS === 'web') {
        setWebAlert({
          title: 'Nothing to Export',
          message: 'Your logbook is currently empty.',
        });
      } else {
        Alert.alert('Nothing to Export', 'Your logbook is currently empty.');
      }
      return;
    }
    const json = buildJsonExport({ catches, spots, conditions });
    if (Platform.OS === 'web') {
      try {
        const dateSlug = new Date().toISOString().slice(0, 10);
        const filename = `tideline-backup-${dateSlug}.json`;
        downloadWebFile(filename, json, 'application/json;charset=utf-8');
        setWebAlert({
          title: 'Backup Downloaded',
          message: `Saved ${filename} with ${catches.length} catches and ${spots.length} spots.`,
        });
      } catch {
        setWebAlert({
          title: 'Export Failed',
          message: 'Unable to download JSON backup right now.',
        });
      }
      return;
    }
    try {
      await Share.share({
        title: 'TideLine Backup (JSON)',
        message: json,
      });
    } catch {
      Alert.alert('Export Failed', 'Unable to open the share sheet right now.');
    }
  };

  const handleImportSuccessAlert = (
    catchCount: number,
    spotCount: number,
    conditionCount: number
  ) => {
    const summary = `Restored ${catchCount} ${catchCount === 1 ? 'catch' : 'catches'}, ${spotCount} ${spotCount === 1 ? 'spot' : 'spots'}, and ${conditionCount} condition ${conditionCount === 1 ? 'log' : 'logs'}.`;
    if (Platform.OS === 'web') {
      setWebAlert({
        title: 'Backup Restored',
        message: summary,
      });
    } else {
      Alert.alert('Backup Restored', summary);
    }
  };

  const applyRestore = async (rawJson: string) => {
    setRestoring(true);
    setRestoreError(null);
    try {
      const restored = await restoreBackup(rawJson);
      setSelectedCatch(null);
      setIsEditing(false);
      setRestoreModalOpen(false);
      setRestoreJsonText('');
      handleImportSuccessAlert(
        restored.catches.length,
        restored.spots.length,
        restored.conditions.length
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to import this backup file.';
      if (Platform.OS === 'web') {
        setWebAlert({
          title: 'Import Failed',
          message,
        });
      } else {
        setRestoreError(message);
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleImportBackupPress = () => {
    setBackupModalOpen(false);
    if (Platform.OS === 'web') {
      fileInputRef.current?.click();
      return;
    }
    setRestoreError(null);
    setRestoreJsonText('');
    setRestoreModalOpen(true);
  };

  const handleWebFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      await applyRestore(text);
    } catch {
      setWebAlert({
        title: 'Import Failed',
        message: 'Could not read the selected JSON file.',
      });
    }
  };

  const confirmClearDemo = () => {
    const runClear = async () => {
      await clearDemoData();
      if (selectedCatch?.id.startsWith('catch_demo_')) {
        setSelectedCatch(null);
      }
    };
    if (Platform.OS === 'web') {
      setWebAlert({
        title: 'Clear Demo Data',
        message:
          'Remove all seeded demo catches, spots, and conditions? Your own logged entries will be kept.',
        confirmLabel: 'Clear Demo',
        destructive: true,
        onConfirm: runClear,
      });
      return;
    }
    Alert.alert(
      'Clear Demo Data',
      'Remove all seeded demo catches, spots, and conditions? Your own logged entries will be kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Demo',
          style: 'destructive',
          onPress: runClear,
        },
      ]
    );
  };

  const photoCatches = useMemo(
    () => filtered.filter((c) => Boolean(c.photoUri)),
    [filtered]
  );

  const openCatchModal = (item: CatchEntry) => {
    setSelectedCatch(item);
    setIsEditing(false);
    setEditSpecies(item.species);
    setEditWeight(item.weightLbs !== undefined ? String(item.weightLbs) : '');
    setEditLength(item.lengthIn !== undefined ? String(item.lengthIn) : '');
    setEditLure(item.lureOrBait ?? '');
    setEditReleased(item.released ?? true);
    setEditTide(item.conditions.tideState);
    setEditClarity(item.conditions.waterClarity);
    setEditWeather(item.conditions.weather);
    setEditNotes(item.notes ?? '');
  };

  const handleSaveEdit = async () => {
    if (!selectedCatch) return;
    const cleanSpecies = editSpecies.trim();
    if (!cleanSpecies) {
      if (Platform.OS === 'web') {
        setWebAlert({
          title: 'Species Required',
          message: 'Enter a species name.',
        });
      } else {
        Alert.alert('Species Required', 'Enter a species name.');
      }
      return;
    }
    const w = parseFloat(editWeight);
    const l = parseFloat(editLength);
    const nextConditions = {
      ...selectedCatch.conditions,
      tideState: editTide,
      waterClarity: editClarity,
      weather: editWeather,
    };
    const updates: Partial<Omit<CatchEntry, 'id'>> = {
      species: cleanSpecies,
      weightLbs: Number.isFinite(w) ? w : undefined,
      lengthIn: Number.isFinite(l) ? l : undefined,
      lureOrBait: editLure.trim() || undefined,
      released: editReleased,
      notes: editNotes.trim() || undefined,
      conditions: nextConditions,
    };
    await updateCatch(selectedCatch.id, updates);
    setSelectedCatch({ ...selectedCatch, ...updates });
    setIsEditing(false);
  };

  const confirmDelete = (item: CatchEntry) => {
    const runDelete = async () => {
      await deleteCatch(item.id);
      if (selectedCatch?.id === item.id) setSelectedCatch(null);
    };
    if (Platform.OS === 'web') {
      setWebAlert({
        title: 'Delete Catch',
        message: `Remove ${item.species} from your logbook?`,
        confirmLabel: 'Delete',
        destructive: true,
        onConfirm: runDelete,
      });
      return;
    }
    Alert.alert('Delete Catch', `Remove ${item.species} from your logbook?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: runDelete,
      },
    ]);
  };

  return (
    <View style={styles.container}>
      {/* Stats Row */}
      <View style={[styles.statsRow, Platform.OS === 'web' && styles.webCentered]}>
        <View style={styles.statBox}>
          <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
            {stats.total}
          </Text>
          <Text style={styles.statLabel}>Catches</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
            {stats.personalBest}
          </Text>
          <Text style={styles.statLabel}>Heaviest</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
            {stats.speciesCount}
          </Text>
          <Text style={styles.statLabel}>Species</Text>
        </View>
      </View>

      {/* Search + List/Photos Toggle */}
      <View style={[styles.searchRow, Platform.OS === 'web' && styles.webCentered]}>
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

        <View style={styles.viewToggle}>
          <Pressable
            onPress={() => setViewMode('list')}
            style={[styles.viewToggleBtn, viewMode === 'list' && styles.viewToggleBtnActive]}
            accessibilityLabel="List View"
          >
            <Ionicons
              name="list"
              size={17}
              color={viewMode === 'list' ? Colors.chipActiveText : Colors.textSecondary}
            />
          </Pressable>
          <Pressable
            onPress={() => setViewMode('photos')}
            style={[styles.viewToggleBtn, viewMode === 'photos' && styles.viewToggleBtnActive]}
            accessibilityLabel="Photo Grid"
          >
            <Ionicons
              name="grid-outline"
              size={16}
              color={viewMode === 'photos' ? Colors.chipActiveText : Colors.textSecondary}
            />
          </Pressable>
        </View>

        <Pressable
          onPress={() => setBackupModalOpen(true)}
          style={({ pressed }) => [styles.backupIconBtn, pressed && styles.pressed]}
          accessibilityLabel="Backup & Data"
        >
          <Ionicons name="cloud-download-outline" size={18} color={Colors.primary} />
        </Pressable>
      </View>

      {viewMode === 'photos' ? (
        <FlatList
          key="photo-grid"
          data={photoCatches}
          numColumns={3}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.photoGridContent,
            Platform.OS === 'web' && styles.webCentered,
          ]}
          columnWrapperStyle={styles.photoGridRow}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="images-outline" size={44} color={Colors.textMuted} />
              <Text style={styles.emptyTitle}>No catch photos yet</Text>
              <Text style={styles.emptySub}>
                Snap a photo when logging a catch and it will appear here.
              </Text>
              {catches.length === 0 && (
                <Pressable
                  onPress={() => router.push('/(tabs)')}
                  style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="add-circle-outline" size={18} color={Colors.chipActiveText} />
                  <Text style={styles.emptyActionBtnText}>Log First Catch</Text>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => openCatchModal(item)}
              style={({ pressed }) => [styles.photoTile, pressed && styles.pressed]}
            >
              <Image source={{ uri: item.photoUri }} style={styles.photoTileImg} />
              <View style={styles.photoTileCaption}>
                <Text style={styles.photoTileSpecies} numberOfLines={1}>
                  {item.species}
                </Text>
                {item.weightLbs !== undefined && (
                  <Text style={styles.photoTileWeight}>{item.weightLbs} lb</Text>
                )}
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          key="catch-list"
          data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          Platform.OS === 'web' && styles.webCentered,
        ]}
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
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="fish-outline" size={44} color={Colors.textMuted} />
            <Text style={styles.emptyTitle}>
              {catches.length === 0 ? 'No catches logged yet' : 'No matching catches'}
            </Text>
            <Text style={styles.emptySub}>
              {catches.length === 0
                ? 'Use the Log Catch tab to record your next fish offline.'
                : 'Try adjusting your search filter.'}
            </Text>
            {catches.length === 0 && (
              <Pressable
                onPress={() => router.push('/(tabs)')}
                style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
              >
                <Ionicons name="add-circle-outline" size={18} color={Colors.chipActiveText} />
                <Text style={styles.emptyActionBtnText}>Log First Catch</Text>
              </Pressable>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => openCatchModal(item)}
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
      )}

      {/* Detail & Edit Modal */}
      <Modal
        visible={selectedCatch !== null}
        animationType="slide"
        transparent
        onRequestClose={() => {
          setSelectedCatch(null);
          setIsEditing(false);
        }}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View
            style={[
              styles.modalSheet,
              Platform.OS === 'web' && styles.webModalSheet,
            ]}
          >
            {selectedCatch && (
              <ScrollView
                contentContainerStyle={[
                  styles.modalContent,
                  Platform.OS !== 'web' && {
                    paddingBottom: Math.max(24, insets.bottom + 12),
                  },
                ]}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
              >
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>
                    {isEditing ? 'Edit Catch' : selectedCatch.species}
                  </Text>
                  <View style={styles.modalHeaderActions}>
                    {!isEditing && (
                      <Pressable
                        onPress={() => setIsEditing(true)}
                        style={styles.editTriggerBtn}
                      >
                        <Ionicons name="create-outline" size={17} color={Colors.primary} />
                        <Text style={styles.editTriggerText}>Edit</Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => {
                        setSelectedCatch(null);
                        setIsEditing(false);
                      }}
                    >
                      <Ionicons name="close" size={26} color={Colors.textSecondary} />
                    </Pressable>
                  </View>
                </View>

                {isEditing ? (
                  <View style={styles.editForm}>
                    <Text style={styles.detailLabel}>Species *</Text>
                    <TextInput
                      style={styles.editInput}
                      value={editSpecies}
                      onChangeText={setEditSpecies}
                      placeholder="Species"
                      placeholderTextColor={Colors.textMuted}
                    />

                    <View style={styles.editRow}>
                      <View style={styles.editHalf}>
                        <Text style={styles.detailLabel}>Weight (lbs)</Text>
                        <TextInput
                          style={styles.editInput}
                          value={editWeight}
                          onChangeText={setEditWeight}
                          placeholder="e.g. 10.5"
                          placeholderTextColor={Colors.textMuted}
                          keyboardType="decimal-pad"
                        />
                      </View>
                      <View style={styles.editHalf}>
                        <Text style={styles.detailLabel}>Length (in)</Text>
                        <TextInput
                          style={styles.editInput}
                          value={editLength}
                          onChangeText={setEditLength}
                          placeholder="e.g. 28"
                          placeholderTextColor={Colors.textMuted}
                          keyboardType="decimal-pad"
                        />
                      </View>
                    </View>

                    <Text style={styles.detailLabel}>Lure / Bait</Text>
                    <TextInput
                      style={styles.editInput}
                      value={editLure}
                      onChangeText={setEditLure}
                      placeholder="Lure or bait"
                      placeholderTextColor={Colors.textMuted}
                    />

                    <View style={styles.editSwitchRow}>
                      <Text style={styles.editSwitchLabel}>Catch &amp; Release</Text>
                      <Switch
                        value={editReleased}
                        onValueChange={setEditReleased}
                        trackColor={{ false: Colors.border, true: Colors.primaryDark }}
                        thumbColor={editReleased ? Colors.primary : Colors.textSecondary}
                      />
                    </View>

                    <Text style={styles.detailLabel}>Tide</Text>
                    <ChipSelector
                      options={TIDE_STATES}
                      selected={editTide}
                      onSelect={(v) => setEditTide(editTide === v ? undefined : v)}
                    />

                    <Text style={styles.detailLabel}>Water Clarity</Text>
                    <ChipSelector
                      options={WATER_CLARITIES}
                      selected={editClarity}
                      onSelect={(v) => setEditClarity(editClarity === v ? undefined : v)}
                    />

                    <Text style={styles.detailLabel}>Weather</Text>
                    <ChipSelector
                      options={WEATHER_CONDITIONS}
                      selected={editWeather}
                      onSelect={(v) => setEditWeather(editWeather === v ? undefined : v)}
                    />

                    <Text style={styles.detailLabel}>Notes</Text>
                    <TextInput
                      style={[styles.editInput, styles.editNotesInput]}
                      value={editNotes}
                      onChangeText={setEditNotes}
                      placeholder="Notes..."
                      placeholderTextColor={Colors.textMuted}
                      multiline
                    />

                    <View style={styles.editBtnRow}>
                      <Pressable
                        onPress={() => setIsEditing(false)}
                        style={styles.editCancelBtn}
                      >
                        <Text style={styles.editCancelText}>Cancel</Text>
                      </Pressable>
                      <Pressable onPress={handleSaveEdit} style={styles.editSaveBtn}>
                        <Text style={styles.editSaveText}>Save Changes</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <>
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
                  </>
                )}
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={backupModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setBackupModalOpen(false)}
      >
        <Pressable
          style={styles.webAlertOverlay}
          onPress={() => setBackupModalOpen(false)}
        >
          <Pressable style={styles.backupModalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Backup &amp; Data</Text>
              <Pressable onPress={() => setBackupModalOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={styles.backupModalSub}>
              All catches and spots are stored on this device. Export a copy anytime.
            </Text>
            <View style={styles.backupModalActions}>
              <Pressable
                onPress={() => {
                  setBackupModalOpen(false);
                  handleExportCsv();
                }}
                style={({ pressed }) => [styles.backupModalBtn, pressed && styles.pressed]}
              >
                <Ionicons name="document-text-outline" size={18} color={Colors.primary} />
                <Text style={styles.backupModalBtnText}>Export Catches (CSV)</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setBackupModalOpen(false);
                  handleExportJson();
                }}
                style={({ pressed }) => [styles.backupModalBtn, pressed && styles.pressed]}
              >
                <Ionicons name="code-slash-outline" size={18} color={Colors.primary} />
                <Text style={styles.backupModalBtnText}>Export Full Backup (JSON)</Text>
              </Pressable>
              <Pressable
                onPress={handleImportBackupPress}
                style={({ pressed }) => [styles.backupModalBtn, pressed && styles.pressed]}
              >
                <Ionicons name="cloud-upload-outline" size={18} color={Colors.primary} />
                <View style={styles.backupModalBtnCopy}>
                  <Text style={styles.backupModalBtnText}>Import Backup (JSON)</Text>
                  <Text style={styles.backupModalBtnSub}>Restore Data</Text>
                </View>
              </Pressable>
              {hasDemoData && (
                <Pressable
                  onPress={() => {
                    setBackupModalOpen(false);
                    confirmClearDemo();
                  }}
                  style={({ pressed }) => [
                    styles.backupModalBtn,
                    styles.actionBtnDanger,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="trash-outline" size={18} color={Colors.danger} />
                  <Text style={[styles.backupModalBtnText, styles.actionBtnDangerText]}>
                    Clear Demo Data
                  </Text>
                </Pressable>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {Platform.OS === 'web' && (
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: 'none' }}
          onChange={handleWebFileChange}
        />
      )}

      {Platform.OS !== 'web' && (
        <Modal
          visible={restoreModalOpen}
          animationType="slide"
          transparent
          onRequestClose={() => setRestoreModalOpen(false)}
        >
          <KeyboardAvoidingView
            style={styles.webAlertOverlay}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <Pressable
              style={styles.restoreModalCard}
              onPress={() => {}}
            >
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Restore Data (JSON)</Text>
                <Pressable onPress={() => setRestoreModalOpen(false)} hitSlop={8}>
                  <Ionicons name="close" size={22} color={Colors.textSecondary} />
                </Pressable>
              </View>
              <Text style={styles.backupModalSub}>
                Paste a TideLine JSON backup below to restore your catches, spots, and
                condition logs.
              </Text>
              <TextInput
                value={restoreJsonText}
                onChangeText={(text) => {
                  setRestoreJsonText(text);
                  if (restoreError) setRestoreError(null);
                }}
                placeholder='{"app": "TideLine", "catches": [...]}'
                placeholderTextColor={Colors.textMuted}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                textAlignVertical="top"
                style={styles.restoreInput}
              />
              {restoreError && <Text style={styles.restoreErrorText}>{restoreError}</Text>}
              <View style={styles.webAlertActions}>
                <Pressable
                  onPress={() => setRestoreModalOpen(false)}
                  style={styles.webAlertCancelBtn}
                  disabled={restoring}
                >
                  <Text style={styles.webAlertCancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={() => applyRestore(restoreJsonText)}
                  style={[
                    styles.webAlertConfirmBtn,
                    restoring && styles.pressed,
                  ]}
                  disabled={restoring}
                >
                  <Text style={styles.webAlertConfirmText}>
                    {restoring ? 'Restoring...' : 'Restore Data'}
                  </Text>
                </Pressable>
              </View>
            </Pressable>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {Platform.OS === 'web' && (
        <Modal
          visible={webAlert !== null}
          animationType="fade"
          transparent
          onRequestClose={() => setWebAlert(null)}
        >
          <Pressable
            style={styles.webAlertOverlay}
            onPress={() => setWebAlert(null)}
          >
            <Pressable style={styles.webAlertCard} onPress={() => {}}>
              <Text style={styles.webAlertTitle}>{webAlert?.title}</Text>
              <Text style={styles.webAlertMessage}>{webAlert?.message}</Text>
              <View style={styles.webAlertActions}>
                {webAlert?.onConfirm && (
                  <Pressable
                    onPress={() => setWebAlert(null)}
                    style={styles.webAlertCancelBtn}
                  >
                    <Text style={styles.webAlertCancelText}>Cancel</Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={async () => {
                    const action = webAlert?.onConfirm;
                    setWebAlert(null);
                    if (action) await action();
                  }}
                  style={[
                    styles.webAlertConfirmBtn,
                    webAlert?.destructive && styles.webAlertDestructiveBtn,
                  ]}
                >
                  <Text
                    style={[
                      styles.webAlertConfirmText,
                      webAlert?.destructive && styles.webAlertDestructiveText,
                    ]}
                  >
                    {webAlert?.confirmLabel ?? 'OK'}
                  </Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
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
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
  },
  viewToggle: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 3,
    gap: 2,
  },
  viewToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
  },
  viewToggleBtnActive: {
    backgroundColor: Colors.primary,
  },
  backupIconBtn: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 11,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backupModalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 18,
    gap: 12,
  },
  backupModalSub: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  backupModalActions: {
    gap: 8,
  },
  backupModalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backupModalBtnText: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  backupModalBtnCopy: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  backupModalBtnSub: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  restoreModalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 18,
    gap: 12,
  },
  restoreInput: {
    minHeight: 150,
    maxHeight: 240,
    backgroundColor: Colors.bg,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    padding: 12,
    color: Colors.text,
    fontSize: 12,
  },
  restoreErrorText: {
    color: Colors.danger,
    fontSize: 12,
    fontWeight: '600',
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
  emptyActionBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
  },
  emptyActionBtnText: {
    color: Colors.chipActiveText,
    fontSize: 14,
    fontWeight: '800',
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
    flexBasis: '47%',
    flexGrow: 1,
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
  photoGridContent: {
    padding: 16,
    gap: 8,
    paddingBottom: 32,
  },
  photoGridRow: {
    gap: 8,
  },
  photoTile: {
    flex: 1,
    maxWidth: '32%',
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  photoTileImg: {
    width: '100%',
    height: '100%',
  },
  photoTileCaption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(9, 21, 33, 0.78)',
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  photoTileSpecies: {
    color: Colors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  photoTileWeight: {
    color: Colors.accent,
    fontSize: 10,
    fontWeight: '700',
  },
  modalHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  editTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  editTriggerText: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  editForm: {
    gap: 12,
  },
  editInput: {
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.text,
    fontSize: 15,
  },
  editRow: {
    flexDirection: 'row',
    gap: 10,
  },
  editHalf: {
    flex: 1,
    gap: 4,
  },
  editSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  editSwitchLabel: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  editNotesInput: {
    minHeight: 74,
    textAlignVertical: 'top',
  },
  editBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  editCancelBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  editCancelText: {
    color: Colors.textSecondary,
    fontSize: 15,
    fontWeight: '700',
  },
  editSaveBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: Colors.primary,
  },
  editSaveText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
  webCentered: {
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
  },
  webModalSheet: {
    maxWidth: 620,
    width: '100%',
    alignSelf: 'center',
  },
  webAlertOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  webAlertCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 20,
    gap: 12,
  },
  webAlertTitle: {
    color: Colors.text,
    fontSize: 18,
    fontWeight: '800',
  },
  webAlertMessage: {
    color: Colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  webAlertActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  webAlertCancelBtn: {
    backgroundColor: Colors.bg,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  webAlertCancelText: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  webAlertConfirmBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 10,
  },
  webAlertConfirmText: {
    color: Colors.chipActiveText,
    fontSize: 14,
    fontWeight: '800',
  },
  webAlertDestructiveBtn: {
    backgroundColor: Colors.danger,
  },
  webAlertDestructiveText: {
    color: Colors.text,
  },
});
