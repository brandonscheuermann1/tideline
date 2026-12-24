import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ChipSelector } from '../../components/ChipSelector';
import { useFishing } from '../../context/FishingContext';
import {
  getMoonPhase,
  mergeWithManualConditions,
  resolveAutoStamp,
} from '../../services/autoStamp';
import { formatCoords, getCurrentGpsFix } from '../../services/locationWeather';
import { persistCatchPhoto } from '../../services/storage';
import { Colors } from '../../theme/colors';
import {
  COMMON_LURES,
  COMMON_SPECIES,
  TIDE_STATES,
  TideState,
  WATER_CLARITIES,
  WEATHER_CONDITIONS,
  WaterClarity,
  WeatherCondition,
} from '../../types/fishing';

interface PickerModalProps {
  visible: boolean;
  title: string;
  placeholder: string;
  options: string[];
  selectedValue: string;
  onSelect: (value: string) => void;
  onClose: () => void;
}

function SearchablePickerModal({
  visible,
  title,
  placeholder,
  options,
  selectedValue,
  onSelect,
  onClose,
}: PickerModalProps) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (visible) setSearch('');
  }, [visible]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.toLowerCase().includes(q));
  }, [options, search]);

  const exactMatch = options.some(
    (o) => o.toLowerCase() === search.trim().toLowerCase()
  );

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.pickerSheet}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={26} color={Colors.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={Colors.textMuted} />
            <TextInput
              style={styles.searchInput}
              placeholder={placeholder}
              placeholderTextColor={Colors.textMuted}
              value={search}
              onChangeText={setSearch}
              autoFocus
              returnKeyType="done"
            />
            {search.length > 0 && (
              <Pressable onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
              </Pressable>
            )}
          </View>

          {search.trim().length > 0 && !exactMatch && (
            <Pressable
              onPress={() => {
                onSelect(search.trim());
                onClose();
              }}
              style={styles.customOptionRow}
            >
              <Ionicons name="add-circle" size={20} color={Colors.primary} />
              <Text style={styles.customOptionText}>
                Use &ldquo;{search.trim()}&rdquo;
              </Text>
            </Pressable>
          )}

          <FlatList
            data={filtered}
            keyExtractor={(item) => item}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.pickerList}
            renderItem={({ item }) => {
              const active = item === selectedValue;
              return (
                <Pressable
                  onPress={() => {
                    onSelect(item);
                    onClose();
                  }}
                  style={[styles.pickerRow, active && styles.pickerRowActive]}
                >
                  <Text style={[styles.pickerRowText, active && styles.pickerRowTextActive]}>
                    {item}
                  </Text>
                  {active && <Ionicons name="checkmark" size={20} color={Colors.primary} />}
                </Pressable>
              );
            }}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function LogCatchScreen() {
  const {
    spots,
    addCatch,
    recentLures,
    recentSpecies,
    preselectedSpotId,
    setPreselectedSpotId,
  } = useFishing();

  const [species, setSpecies] = useState('');
  const [lureOrBait, setLureOrBait] = useState('');
  const [photoUri, setPhotoUri] = useState<string | undefined>(undefined);

  // More Details modal fields
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [speciesModalOpen, setSpeciesModalOpen] = useState(false);
  const [lureModalOpen, setLureModalOpen] = useState(false);

  const [weightText, setWeightText] = useState('');
  const [lengthText, setLengthText] = useState('');
  const [released, setReleased] = useState(true);
  const [selectedSpotId, setSelectedSpotId] = useState<string | undefined>(undefined);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [notes, setNotes] = useState('');

  // Optional manual condition overrides (auto-stamped if left unset)
  const [tideState, setTideState] = useState<TideState | undefined>(undefined);
  const [waterClarity, setWaterClarity] = useState<WaterClarity | undefined>(undefined);
  const [weather, setWeather] = useState<WeatherCondition | undefined>(undefined);
  const [waterTempText, setWaterTempText] = useState('');
  const [windText, setWindText] = useState('');

  const [saving, setSaving] = useState(false);
  const moonPhaseLabel = useMemo(() => getMoonPhase(), []);

  useEffect(() => {
    if (preselectedSpotId) {
      const spot = spots.find((s) => s.id === preselectedSpotId);
      if (spot) {
        setSelectedSpotId(spot.id);
        setCoords({ latitude: spot.latitude, longitude: spot.longitude });
      }
      setPreselectedSpotId(null);
    }
  }, [preselectedSpotId, spots, setPreselectedSpotId]);

  const allSpecies = useMemo(
    () => Array.from(new Set([...recentSpecies, ...COMMON_SPECIES])),
    [recentSpecies]
  );

  const topSpecies = useMemo(() => allSpecies.slice(0, 4), [allSpecies]);

  const allLures = useMemo(
    () => Array.from(new Set([...recentLures, ...COMMON_LURES])),
    [recentLures]
  );

  const topLures = useMemo(() => allLures.slice(0, 3), [allLures]);

  const selectedSpot = useMemo(
    () => spots.find((s) => s.id === selectedSpotId),
    [spots, selectedSpotId]
  );

  const extraDetailsCount = useMemo(() => {
    let count = 0;
    if (weightText.trim() || lengthText.trim()) count += 1;
    if (selectedSpotId) count += 1;
    if (tideState || waterClarity || weather || waterTempText.trim() || windText.trim()) {
      count += 1;
    }
    if (notes.trim()) count += 1;
    if (!released) count += 1;
    return count;
  }, [
    weightText,
    lengthText,
    selectedSpotId,
    tideState,
    waterClarity,
    weather,
    waterTempText,
    windText,
    notes,
    released,
  ]);

  const handleTagGps = async () => {
    setGpsLoading(true);
    const { fix, error } = await getCurrentGpsFix();
    setGpsLoading(false);
    if (error || !fix) {
      Alert.alert('GPS Unavailable', error ?? 'Could not get GPS fix.');
      return;
    }
    setCoords({ latitude: fix.latitude, longitude: fix.longitude });
  };

  const launchImagePicker = async (useCamera: boolean) => {
    try {
      if (useCamera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Camera Permission', 'Allow camera access to snap catch photos.');
          return;
        }
        const res = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          quality: 0.75,
          allowsEditing: true,
        });
        if (!res.canceled && res.assets[0]?.uri) {
          setPhotoUri(await persistCatchPhoto(res.assets[0].uri));
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Photos Permission', 'Allow photo library access to attach catch photos.');
          return;
        }
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.75,
          allowsEditing: true,
        });
        if (!res.canceled && res.assets[0]?.uri) {
          setPhotoUri(await persistCatchPhoto(res.assets[0].uri));
        }
      }
    } catch {
      Alert.alert('Photo Error', 'Could not attach photo.');
    }
  };

  const handlePhotoPress = () => {
    Alert.alert('Catch Photo', 'Choose how to add a photo:', [
      { text: 'Take Photo', onPress: () => launchImagePicker(true) },
      { text: 'Photo Library', onPress: () => launchImagePicker(false) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleSelectSpot = (spotId: string) => {
    if (selectedSpotId === spotId) {
      setSelectedSpotId(undefined);
      return;
    }
    setSelectedSpotId(spotId);
    const found = spots.find((s) => s.id === spotId);
    if (found) {
      setCoords({ latitude: found.latitude, longitude: found.longitude });
    }
  };

  const resetForm = () => {
    setSpecies('');
    setWeightText('');
    setLengthText('');
    setPhotoUri(undefined);
    setNotes('');
  };

  const handleSave = async () => {
    const cleanSpecies = species.trim();
    if (!cleanSpecies) {
      Alert.alert('Species Required', 'Pick or enter a fish species first.');
      return;
    }

    setSaving(true);
    try {
      const parsedWeight = parseFloat(weightText);
      const parsedLength = parseFloat(lengthText);
      const parsedWaterTemp = parseFloat(waterTempText);
      const parsedWind = parseFloat(windText);

      const baseLat = coords?.latitude ?? selectedSpot?.latitude;
      const baseLon = coords?.longitude ?? selectedSpot?.longitude;
      const autoStamp = await resolveAutoStamp({
        latitude: baseLat,
        longitude: baseLon,
      });

      const mergedConditions = mergeWithManualConditions(
        {
          tideState,
          waterClarity,
          weather,
          waterTempF: Number.isFinite(parsedWaterTemp) ? parsedWaterTemp : undefined,
          windSpeedMph: Number.isFinite(parsedWind) ? parsedWind : undefined,
        },
        autoStamp.conditions
      );

      await addCatch({
        species: cleanSpecies,
        weightLbs: Number.isFinite(parsedWeight) ? parsedWeight : undefined,
        lengthIn: Number.isFinite(parsedLength) ? parsedLength : undefined,
        lureOrBait: lureOrBait.trim() || undefined,
        spotId: selectedSpot?.id,
        spotName: selectedSpot?.name,
        latitude: autoStamp.latitude ?? baseLat,
        longitude: autoStamp.longitude ?? baseLon,
        photoUri,
        notes: notes.trim() || undefined,
        released,
        caughtAt: new Date().toISOString(),
        conditions: mergedConditions,
      });

      resetForm();
      Alert.alert('Catch Saved', `${cleanSpecies} logged with auto-stamped GPS, tide, wind & moon.`, [
        { text: 'Log Another', style: 'cancel' },
        { text: 'View Logbook', onPress: () => router.push('/(tabs)/catches') },
      ]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.screen}>
      {/* Minimalist Single-Screen Card */}
      <View style={styles.mainContent}>
        {/* 1. Photo Hero Box */}
        <Pressable
          onPress={handlePhotoPress}
          style={({ pressed }) => [styles.photoHero, pressed && styles.pressed]}
        >
          {photoUri ? (
            <>
              <Image source={{ uri: photoUri }} style={styles.photoHeroImg} />
              <Pressable
                onPress={() => setPhotoUri(undefined)}
                style={styles.removePhotoBtn}
                hitSlop={8}
              >
                <Ionicons name="close-circle" size={26} color={Colors.danger} />
              </Pressable>
            </>
          ) : (
            <View style={styles.photoEmpty}>
              <View style={styles.cameraCircle}>
                <Ionicons name="camera" size={28} color={Colors.primary} />
              </View>
              <Text style={styles.photoTitle}>Tap to Add Catch Photo</Text>
              <Text style={styles.photoSub}>Camera or Photo Library</Text>
            </View>
          )}

          {/* Auto-Stamp Badge in corner */}
          <View style={styles.autoStampPill}>
            <Ionicons name="sparkles" size={12} color={Colors.accent} />
            <Text style={styles.autoStampText} numberOfLines={1}>
              {selectedSpot
                ? selectedSpot.name
                : coords
                ? formatCoords(coords.latitude, coords.longitude)
                : `Auto GPS • Tide • ${moonPhaseLabel}`}
            </Text>
          </View>
        </Pressable>

        {/* 2. Species Picker */}
        <View style={styles.fieldCard}>
          <View style={styles.fieldHeader}>
            <Text style={styles.fieldLabel}>Species *</Text>
            <Pressable
              onPress={() => setSpeciesModalOpen(true)}
              style={styles.browseBtn}
            >
              <Text style={styles.browseBtnText}>
                {species ? species : 'All Species'}
              </Text>
              <Ionicons name="chevron-down" size={15} color={Colors.primary} />
            </Pressable>
          </View>

          <View style={styles.pillRow}>
            {topSpecies.map((item) => {
              const active = species === item;
              return (
                <Pressable
                  key={item}
                  onPress={() => setSpecies(active ? '' : item)}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>
                    {item}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setSpeciesModalOpen(true)}
              style={styles.otherPill}
            >
              <Text style={styles.otherPillText}>Other...</Text>
            </Pressable>
          </View>
        </View>

        {/* 3. Lure / Bait Picker */}
        <View style={styles.fieldCard}>
          <View style={styles.fieldHeader}>
            <Text style={styles.fieldLabel}>Lure / Bait</Text>
            <Pressable
              onPress={() => setLureModalOpen(true)}
              style={styles.browseBtn}
            >
              <Text style={styles.browseBtnText}>
                {lureOrBait ? lureOrBait : 'All Lures'}
              </Text>
              <Ionicons name="chevron-down" size={15} color={Colors.primary} />
            </Pressable>
          </View>

          <View style={styles.pillRow}>
            {topLures.map((item) => {
              const active = lureOrBait === item;
              return (
                <Pressable
                  key={item}
                  onPress={() => setLureOrBait(active ? '' : item)}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>
                    {item}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setLureModalOpen(true)}
              style={styles.otherPill}
            >
              <Text style={styles.otherPillText}>Other...</Text>
            </Pressable>
          </View>
        </View>

        {/* 4. More Details Button */}
        <Pressable
          onPress={() => setDetailsOpen(true)}
          style={({ pressed }) => [styles.moreBtn, pressed && styles.pressed]}
        >
          <View style={styles.moreBtnLeft}>
            <Ionicons name="options-outline" size={18} color={Colors.textSecondary} />
            <Text style={styles.moreBtnText}>
              {extraDetailsCount > 0
                ? `More Details (${extraDetailsCount} added)`
                : '+ More Details (Weight, Spot, Notes)'}
            </Text>
          </View>
          <Ionicons name="chevron-up" size={18} color={Colors.textMuted} />
        </Pressable>
      </View>

      {/* 5. Anchored Save CTA */}
      <View style={styles.footer}>
        <Pressable
          onPress={handleSave}
          disabled={saving}
          style={({ pressed }) => [
            styles.saveBtn,
            pressed && styles.pressed,
            saving && styles.saveBtnDisabled,
          ]}
        >
          {saving ? (
            <ActivityIndicator color={Colors.chipActiveText} />
          ) : (
            <>
              <Ionicons name="checkmark-circle" size={22} color={Colors.chipActiveText} />
              <Text style={styles.saveBtnText}>Save Catch</Text>
            </>
          )}
        </Pressable>
      </View>

      {/* Searchable Species Modal */}
      <SearchablePickerModal
        visible={speciesModalOpen}
        title="Select Species"
        placeholder="Search or type custom species..."
        options={allSpecies}
        selectedValue={species}
        onSelect={setSpecies}
        onClose={() => setSpeciesModalOpen(false)}
      />

      {/* Searchable Lure Modal */}
      <SearchablePickerModal
        visible={lureModalOpen}
        title="Select Lure or Bait"
        placeholder="Search or type custom lure/bait..."
        options={allLures}
        selectedValue={lureOrBait}
        onSelect={setLureOrBait}
        onClose={() => setLureModalOpen(false)}
      />

      {/* More Details Slide-Up Sheet */}
      <Modal
        visible={detailsOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setDetailsOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.detailsSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>More Catch Details</Text>
              <Pressable onPress={() => setDetailsOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={26} color={Colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.detailsScroll}
              keyboardShouldPersistTaps="handled"
            >
              {/* Size & Release */}
              <Text style={styles.sheetSectionTitle}>Size &amp; Release</Text>
              <View style={styles.rowGap}>
                <View style={styles.halfField}>
                  <Text style={styles.fieldHint}>Weight (lbs)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 8.5"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                    value={weightText}
                    onChangeText={setWeightText}
                  />
                </View>
                <View style={styles.halfField}>
                  <Text style={styles.fieldHint}>Length (in)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 24"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                    value={lengthText}
                    onChangeText={setLengthText}
                  />
                </View>
              </View>

              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Catch &amp; Release</Text>
                <Switch
                  value={released}
                  onValueChange={setReleased}
                  trackColor={{ false: Colors.border, true: Colors.primaryDark }}
                  thumbColor={released ? Colors.primary : Colors.textSecondary}
                />
              </View>

              {/* Spot & GPS */}
              <View style={styles.rowBetween}>
                <Text style={styles.sheetSectionTitle}>Spot &amp; GPS</Text>
                <Pressable
                  onPress={handleTagGps}
                  disabled={gpsLoading}
                  style={styles.gpsBtn}
                >
                  {gpsLoading ? (
                    <ActivityIndicator size="small" color={Colors.chipActiveText} />
                  ) : (
                    <>
                      <Ionicons name="navigate" size={13} color={Colors.chipActiveText} />
                      <Text style={styles.gpsBtnText}>Tag GPS Now</Text>
                    </>
                  )}
                </Pressable>
              </View>

              {coords && (
                <Text style={styles.coordsText}>
                  GPS: {formatCoords(coords.latitude, coords.longitude)}
                </Text>
              )}

              {spots.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.spotChipsRow}
                >
                  {spots.map((spot) => {
                    const active = selectedSpotId === spot.id;
                    return (
                      <Pressable
                        key={spot.id}
                        onPress={() => handleSelectSpot(spot.id)}
                        style={[styles.spotChip, active && styles.spotChipActive]}
                      >
                        <Text
                          style={[
                            styles.spotChipText,
                            active && styles.spotChipTextActive,
                          ]}
                        >
                          {spot.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {/* Manual Overrides */}
              <Text style={styles.sheetSectionTitle}>
                Conditions (Auto-Stamped if Blank)
              </Text>
              <Text style={styles.fieldHint}>Tide Override</Text>
              <ChipSelector
                options={TIDE_STATES}
                selected={tideState}
                onSelect={(v) => setTideState(tideState === v ? undefined : v)}
              />

              <Text style={styles.fieldHint}>Water Clarity</Text>
              <ChipSelector
                options={WATER_CLARITIES}
                selected={waterClarity}
                onSelect={(v) => setWaterClarity(waterClarity === v ? undefined : v)}
              />

              <Text style={styles.fieldHint}>Weather Override</Text>
              <ChipSelector
                options={WEATHER_CONDITIONS}
                selected={weather}
                onSelect={(v) => setWeather(weather === v ? undefined : v)}
              />

              <View style={styles.rowGap}>
                <View style={styles.halfField}>
                  <Text style={styles.fieldHint}>Water Temp (°F)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Auto"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                    value={waterTempText}
                    onChangeText={setWaterTempText}
                  />
                </View>
                <View style={styles.halfField}>
                  <Text style={styles.fieldHint}>Wind (mph)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Auto"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                    value={windText}
                    onChangeText={setWindText}
                  />
                </View>
              </View>

              {/* Notes */}
              <Text style={styles.sheetSectionTitle}>Notes</Text>
              <TextInput
                style={[styles.input, styles.notesInput]}
                placeholder="Depth, structure, baitfish, tide movement..."
                placeholderTextColor={Colors.textMuted}
                value={notes}
                onChangeText={setNotes}
                multiline
              />

              <Pressable
                onPress={() => setDetailsOpen(false)}
                style={styles.doneSheetBtn}
              >
                <Text style={styles.doneSheetBtnText}>Done</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.bg,
    justifyContent: 'space-between',
  },
  mainContent: {
    flex: 1,
    padding: 16,
    gap: 12,
  },
  photoHero: {
    flex: 1,
    minHeight: 150,
    maxHeight: 220,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoHeroImg: {
    width: '100%',
    height: '100%',
  },
  removePhotoBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: Colors.bg,
    borderRadius: 14,
  },
  photoEmpty: {
    alignItems: 'center',
    gap: 6,
  },
  cameraCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  photoSub: {
    color: Colors.textMuted,
    fontSize: 12,
  },
  autoStampPill: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(9, 21, 33, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  autoStampText: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
  fieldCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 10,
  },
  fieldHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldLabel: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  browseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  browseBtnText: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    backgroundColor: Colors.chipBg,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  pillActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  pillText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  pillTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '700',
  },
  otherPill: {
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.border,
    borderStyle: 'dashed',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  otherPillText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  moreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  moreBtnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  moreBtnText: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  footer: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 4,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 16,
    borderRadius: 14,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    color: Colors.chipActiveText,
    fontSize: 17,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.78)',
    justifyContent: 'flex-end',
  },
  pickerSheet: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    maxHeight: '78%',
    gap: 12,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  detailsSheet: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    maxHeight: '88%',
    gap: 12,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  detailsScroll: {
    gap: 12,
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    color: Colors.text,
    fontSize: 19,
    fontWeight: '800',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    color: Colors.text,
    fontSize: 15,
  },
  customOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surfaceElevated,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  customOptionText: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  pickerList: {
    gap: 6,
    paddingBottom: 20,
  },
  pickerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: Colors.bg,
  },
  pickerRowActive: {
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  pickerRowText: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  pickerRowTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  sheetSectionTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 4,
  },
  fieldHint: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  rowGap: {
    flexDirection: 'row',
    gap: 10,
  },
  halfField: {
    flex: 1,
    gap: 4,
  },
  input: {
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    color: Colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  notesInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  switchLabel: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primary,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
  },
  gpsBtnText: {
    color: Colors.chipActiveText,
    fontSize: 12,
    fontWeight: '700',
  },
  coordsText: {
    color: Colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  spotChipsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  spotChip: {
    backgroundColor: Colors.chipBg,
    borderColor: Colors.border,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  spotChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  spotChipText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  spotChipTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '700',
  },
  doneSheetBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  doneSheetBtnText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
});
