import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFishing } from '../../context/FishingContext';
import { Colors } from '../../theme/colors';
import { CatchEntry, TIDE_STATES, TideState } from '../../types/fishing';

interface TimeBucket {
  id: string;
  label: string;
  range: string;
  matches: (hour: number) => boolean;
}

const TIME_BUCKETS: TimeBucket[] = [
  {
    id: 'dawn',
    label: 'Dawn',
    range: '5–8am',
    matches: (h) => h >= 5 && h < 8,
  },
  {
    id: 'morning',
    label: 'Morning',
    range: '8–12pm',
    matches: (h) => h >= 8 && h < 12,
  },
  {
    id: 'afternoon',
    label: 'Afternoon',
    range: '12–5pm',
    matches: (h) => h >= 12 && h < 17,
  },
  {
    id: 'dusk',
    label: 'Dusk',
    range: '5–8pm',
    matches: (h) => h >= 17 && h < 20,
  },
  {
    id: 'night',
    label: 'Night',
    range: '8pm–5am',
    matches: (h) => h >= 20 || h < 5,
  },
];

interface LeaderboardItem {
  label: string;
  count: number;
  maxWeight: number;
}

interface NumericSummary {
  count: number;
  min: number;
  max: number;
  avg: number;
}

function summarizeNumbers(values: number[]): NumericSummary | null {
  if (values.length === 0) return null;
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return {
    count: values.length,
    min,
    max,
    avg: sum / values.length,
  };
}

function formatWeight(weight: number): string {
  const rounded = Math.round(weight * 10) / 10;
  return `${rounded} lb`;
}

function buildLeaderboard(
  catches: CatchEntry[],
  getLabel: (c: CatchEntry) => string | undefined,
  limit = 5
): LeaderboardItem[] {
  const map = new Map<string, LeaderboardItem>();
  for (const c of catches) {
    const raw = getLabel(c)?.trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    const weight = typeof c.weightLbs === 'number' && c.weightLbs > 0 ? c.weightLbs : 0;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (weight > existing.maxWeight) existing.maxWeight = weight;
    } else {
      map.set(key, { label: raw, count: 1, maxWeight: weight });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || b.maxWeight - a.maxWeight || a.label.localeCompare(b.label))
    .slice(0, limit);
}

export default function TrendsScreen() {
  const { catches, isLoading } = useFishing();
  const [selectedSpecies, setSelectedSpecies] = useState<string>('ALL');

  const speciesOptions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const c of catches) {
      const trimmed = c.species?.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { label: trimmed, count: 1 });
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
      .map(([key, val]) => ({ key, label: val.label, count: val.count }));
  }, [catches]);

  const activeSpeciesKey = useMemo(() => {
    if (selectedSpecies === 'ALL') return 'ALL';
    const exists = speciesOptions.some((s) => s.key === selectedSpecies);
    return exists ? selectedSpecies : 'ALL';
  }, [selectedSpecies, speciesOptions]);

  const filteredCatches = useMemo(() => {
    if (activeSpeciesKey === 'ALL') return catches;
    return catches.filter((c) => c.species.trim().toLowerCase() === activeSpeciesKey);
  }, [catches, activeSpeciesKey]);

  const kpis = useMemo(() => {
    const total = filteredCatches.length;
    if (total === 0) {
      return {
        total: 0,
        releasePct: '—',
        avgWeight: '—',
        personalBest: '—',
      };
    }

    const releasedCount = filteredCatches.filter((c) => c.released === true).length;
    const releasePct = `${Math.round((releasedCount / total) * 100)}%`;

    const weights = filteredCatches
      .map((c) => c.weightLbs)
      .filter((w): w is number => typeof w === 'number' && !Number.isNaN(w) && w > 0);

    const weightSummary = summarizeNumbers(weights);
    return {
      total,
      releasePct,
      avgWeight: weightSummary ? formatWeight(weightSummary.avg) : '—',
      personalBest: weightSummary ? formatWeight(weightSummary.max) : '—',
    };
  }, [filteredCatches]);

  const tideBreakdown = useMemo(() => {
    const counts: Record<TideState, number> = {
      Incoming: 0,
      High: 0,
      Outgoing: 0,
      Low: 0,
      Slack: 0,
    };
    let loggedCount = 0;
    for (const c of filteredCatches) {
      const tide = c.conditions?.tideState;
      if (tide && tide in counts) {
        counts[tide] += 1;
        loggedCount += 1;
      }
    }
    const maxCount = Math.max(...TIDE_STATES.map((t) => counts[t]), 0);
    return {
      loggedCount,
      maxCount,
      rows: TIDE_STATES.map((tide) => {
        const count = counts[tide];
        const pct = loggedCount > 0 ? Math.round((count / loggedCount) * 100) : 0;
        return { tide, count, pct };
      }),
    };
  }, [filteredCatches]);

  const timeBreakdown = useMemo(() => {
    const counts = TIME_BUCKETS.map(() => 0);
    let validCount = 0;
    for (const c of filteredCatches) {
      const d = new Date(c.caughtAt);
      const hour = d.getHours();
      if (Number.isNaN(hour)) continue;
      const idx = TIME_BUCKETS.findIndex((b) => b.matches(hour));
      if (idx >= 0) {
        counts[idx] += 1;
        validCount += 1;
      }
    }
    const maxCount = Math.max(...counts, 0);
    return {
      validCount,
      maxCount,
      rows: TIME_BUCKETS.map((bucket, idx) => {
        const count = counts[idx];
        const pct = validCount > 0 ? Math.round((count / validCount) * 100) : 0;
        return { ...bucket, count, pct };
      }),
    };
  }, [filteredCatches]);

  const topLures = useMemo(
    () => buildLeaderboard(filteredCatches, (c) => c.lureOrBait, 5),
    [filteredCatches]
  );

  const topSpots = useMemo(
    () => buildLeaderboard(filteredCatches, (c) => c.spotName, 5),
    [filteredCatches]
  );

  const sweetSpot = useMemo(() => {
    const temps: number[] = [];
    const winds: number[] = [];
    for (const c of filteredCatches) {
      const t = c.conditions?.waterTempF;
      if (typeof t === 'number' && !Number.isNaN(t)) temps.push(t);
      const w = c.conditions?.windSpeedMph;
      if (typeof w === 'number' && !Number.isNaN(w) && w >= 0) winds.push(w);
    }
    return {
      waterTemp: summarizeNumbers(temps),
      wind: summarizeNumbers(winds),
    };
  }, [filteredCatches]);

  if (isLoading) {
    return (
      <View style={styles.centerState}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.centerSubtitle}>Loading catch trends...</Text>
      </View>
    );
  }

  if (catches.length === 0) {
    return (
      <View style={styles.centerState}>
        <View style={styles.emptyIconWrap}>
          <Ionicons name="stats-chart-outline" size={34} color={Colors.primary} />
        </View>
        <Text style={styles.centerTitle}>No Catch Data Yet</Text>
        <Text style={styles.centerSubtitle}>
          Log your first catch in the Log Catch tab to unlock tide stage, time-of-day, lure, and
          water condition trends.
        </Text>
      </View>
    );
  }

  const isSmallSample = filteredCatches.length > 0 && filteredCatches.length < 3;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Species Filter Chip Row */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        <Pressable
          onPress={() => setSelectedSpecies('ALL')}
          style={[styles.chip, activeSpeciesKey === 'ALL' && styles.chipActive]}
        >
          <Text style={[styles.chipText, activeSpeciesKey === 'ALL' && styles.chipTextActive]}>
            All Species ({catches.length})
          </Text>
        </Pressable>
        {speciesOptions.map((sp) => {
          const active = activeSpeciesKey === sp.key;
          return (
            <Pressable
              key={sp.key}
              onPress={() => setSelectedSpecies(sp.key)}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {sp.label} ({sp.count})
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {isSmallSample && (
        <View style={styles.sampleBanner}>
          <Ionicons name="information-circle-outline" size={18} color={Colors.accent} />
          <Text style={styles.sampleBannerText}>
            Small sample ({filteredCatches.length}{' '}
            {filteredCatches.length === 1 ? 'catch' : 'catches'}) — log a few more catches for
            stronger pattern confidence.
          </Text>
        </View>
      )}

      {/* Summary KPI Grid */}
      <View style={styles.kpiGrid}>
        <View style={styles.kpiCard}>
          <Text style={styles.kpiLabel}>Total Catches</Text>
          <Text style={styles.kpiValue}>{kpis.total}</Text>
        </View>
        <View style={styles.kpiCard}>
          <Text style={styles.kpiLabel}>Release %</Text>
          <Text style={[styles.kpiValue, styles.kpiValueSuccess]}>{kpis.releasePct}</Text>
        </View>
        <View style={styles.kpiCard}>
          <Text style={styles.kpiLabel}>Avg Weight</Text>
          <Text style={styles.kpiValue}>{kpis.avgWeight}</Text>
        </View>
        <View style={styles.kpiCard}>
          <Text style={styles.kpiLabel}>Personal Best</Text>
          <Text style={[styles.kpiValue, styles.kpiValueAccent]}>{kpis.personalBest}</Text>
        </View>
      </View>

      {/* Bite by Tide Stage */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="water-outline" size={18} color={Colors.primary} />
            <Text style={styles.cardTitle}>Bite by Tide Stage</Text>
          </View>
          <Text style={styles.cardSub}>{tideBreakdown.loggedCount} logged</Text>
        </View>

        {tideBreakdown.loggedCount === 0 ? (
          <Text style={styles.emptyCardHint}>
            No tide stage recorded for these catches yet.
          </Text>
        ) : (
          <View style={styles.barList}>
            {tideBreakdown.rows.map((row) => {
              const isLeader = tideBreakdown.maxCount > 0 && row.count === tideBreakdown.maxCount;
              return (
                <View key={row.tide} style={styles.barRow}>
                  <View style={styles.barLabelCol}>
                    <Text style={[styles.barLabel, isLeader && styles.barLabelLeader]}>
                      {row.tide}
                    </Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        isLeader ? styles.barFillLeader : styles.barFillSecondary,
                        { width: `${row.pct}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.barCount}>
                    {row.count} ({row.pct}%)
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Best Time of Day */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="time-outline" size={18} color={Colors.accent} />
            <Text style={styles.cardTitle}>Best Time of Day</Text>
          </View>
          <Text style={styles.cardSub}>{timeBreakdown.validCount} timed</Text>
        </View>

        {timeBreakdown.validCount === 0 ? (
          <Text style={styles.emptyCardHint}>No valid catch timestamps found.</Text>
        ) : (
          <View style={styles.barList}>
            {timeBreakdown.rows.map((row) => {
              const isLeader = timeBreakdown.maxCount > 0 && row.count === timeBreakdown.maxCount;
              return (
                <View key={row.id} style={styles.barRow}>
                  <View style={styles.barLabelColWide}>
                    <Text style={[styles.barLabel, isLeader && styles.barLabelLeader]}>
                      {row.label}
                    </Text>
                    <Text style={styles.barRange}>{row.range}</Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        isLeader ? styles.barFillAccent : styles.barFillSecondary,
                        { width: `${row.pct}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.barCount}>
                    {row.count} ({row.pct}%)
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Top Lures & Baits */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="fish-outline" size={18} color={Colors.primary} />
            <Text style={styles.cardTitle}>Top Lures & Baits</Text>
          </View>
          <Text style={styles.cardSub}>Top 5</Text>
        </View>

        {topLures.length === 0 ? (
          <Text style={styles.emptyCardHint}>
            No lures or baits logged for these catches yet.
          </Text>
        ) : (
          <View style={styles.leaderList}>
            {topLures.map((item, idx) => (
              <View key={item.label} style={styles.leaderRow}>
                <View style={[styles.rankBadge, idx === 0 && styles.rankBadgeTop]}>
                  <Text style={[styles.rankText, idx === 0 && styles.rankTextTop]}>
                    #{idx + 1}
                  </Text>
                </View>
                <View style={styles.leaderInfo}>
                  <Text style={styles.leaderName} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {item.maxWeight > 0 && (
                    <Text style={styles.leaderMeta}>
                      Biggest: {formatWeight(item.maxWeight)}
                    </Text>
                  )}
                </View>
                <Text style={styles.leaderCount}>
                  {item.count} {item.count === 1 ? 'catch' : 'catches'}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Top Spots */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="location-outline" size={18} color={Colors.primary} />
            <Text style={styles.cardTitle}>Top Spots</Text>
          </View>
          <Text style={styles.cardSub}>Top 5</Text>
        </View>

        {topSpots.length === 0 ? (
          <Text style={styles.emptyCardHint}>
            No spots linked to these catches yet.
          </Text>
        ) : (
          <View style={styles.leaderList}>
            {topSpots.map((item, idx) => (
              <View key={item.label} style={styles.leaderRow}>
                <View style={[styles.rankBadge, idx === 0 && styles.rankBadgeTop]}>
                  <Text style={[styles.rankText, idx === 0 && styles.rankTextTop]}>
                    #{idx + 1}
                  </Text>
                </View>
                <View style={styles.leaderInfo}>
                  <Text style={styles.leaderName} numberOfLines={1}>
                    {item.label}
                  </Text>
                </View>
                <Text style={styles.leaderCount}>
                  {item.count} {item.count === 1 ? 'catch' : 'catches'}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Water Temp & Wind Sweet Spot */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="thermometer-outline" size={18} color={Colors.primary} />
            <Text style={styles.cardTitle}>Water Temp & Wind Sweet Spot</Text>
          </View>
        </View>

        {!sweetSpot.waterTemp && !sweetSpot.wind ? (
          <Text style={styles.emptyCardHint}>
            Log water temperature (°F) or wind speed (mph) on catches to see your sweet spot.
          </Text>
        ) : (
          <View style={styles.sweetGrid}>
            <View style={styles.sweetBox}>
              <Text style={styles.sweetBoxTitle}>Water Temp (°F)</Text>
              {sweetSpot.waterTemp ? (
                <>
                  <Text style={styles.sweetAvg}>
                    {Math.round(sweetSpot.waterTemp.avg * 10) / 10}°F avg
                  </Text>
                  <Text style={styles.sweetRange}>
                    Min {Math.round(sweetSpot.waterTemp.min * 10) / 10}° • Max{' '}
                    {Math.round(sweetSpot.waterTemp.max * 10) / 10}°
                  </Text>
                  <Text style={styles.sweetSamples}>
                    {sweetSpot.waterTemp.count}{' '}
                    {sweetSpot.waterTemp.count === 1 ? 'catch' : 'catches'}
                  </Text>
                </>
              ) : (
                <Text style={styles.emptyCardHint}>Not logged</Text>
              )}
            </View>

            <View style={styles.sweetBox}>
              <Text style={styles.sweetBoxTitle}>Wind Speed (mph)</Text>
              {sweetSpot.wind ? (
                <>
                  <Text style={styles.sweetAvg}>
                    {Math.round(sweetSpot.wind.avg * 10) / 10} mph avg
                  </Text>
                  <Text style={styles.sweetRange}>
                    Min {Math.round(sweetSpot.wind.min * 10) / 10} • Max{' '}
                    {Math.round(sweetSpot.wind.max * 10) / 10}
                  </Text>
                  <Text style={styles.sweetSamples}>
                    {sweetSpot.wind.count}{' '}
                    {sweetSpot.wind.count === 1 ? 'catch' : 'catches'}
                  </Text>
                </>
              ) : (
                <Text style={styles.emptyCardHint}>Not logged</Text>
              )}
            </View>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  centerState: {
    flex: 1,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 10,
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  centerTitle: {
    color: Colors.text,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  centerSubtitle: {
    color: Colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    backgroundColor: Colors.chipBg,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipActive: {
    backgroundColor: Colors.chipActiveBg,
    borderColor: Colors.chipActiveBg,
  },
  chipText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  chipTextActive: {
    color: Colors.chipActiveText,
  },
  sampleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sampleBannerText: {
    flex: 1,
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    gap: 4,
  },
  kpiLabel: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  kpiValue: {
    color: Colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  kpiValueSuccess: {
    color: Colors.success,
  },
  kpiValueAccent: {
    color: Colors.accent,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 14,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  cardTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '800',
  },
  cardSub: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyCardHint: {
    color: Colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
  },
  barList: {
    gap: 10,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  barLabelCol: {
    width: 72,
  },
  barLabelColWide: {
    width: 96,
  },
  barLabel: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  barLabelLeader: {
    color: Colors.text,
  },
  barRange: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  barTrack: {
    flex: 1,
    height: 10,
    backgroundColor: Colors.bg,
    borderRadius: 999,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  barFill: {
    height: '100%',
    borderRadius: 999,
  },
  barFillLeader: {
    backgroundColor: Colors.primary,
  },
  barFillAccent: {
    backgroundColor: Colors.accent,
  },
  barFillSecondary: {
    backgroundColor: Colors.primaryDark,
  },
  barCount: {
    width: 64,
    textAlign: 'right',
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  leaderList: {
    gap: 10,
  },
  leaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  rankBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: Colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankBadgeTop: {
    backgroundColor: Colors.primary,
  },
  rankText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '800',
  },
  rankTextTop: {
    color: Colors.chipActiveText,
  },
  leaderInfo: {
    flex: 1,
    gap: 2,
  },
  leaderName: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  leaderMeta: {
    color: Colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  leaderCount: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  sweetGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  sweetBox: {
    flex: 1,
    backgroundColor: Colors.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    gap: 4,
  },
  sweetBoxTitle: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  sweetAvg: {
    color: Colors.primary,
    fontSize: 18,
    fontWeight: '800',
  },
  sweetRange: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  sweetSamples: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
});
