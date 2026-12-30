import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFishing } from '../../context/FishingContext';
import { deriveTideStateFromPredictions, getMoonPhase } from '../../services/autoStamp';
import { getCachedForecast, getCachedTides } from '../../services/tides';
import { Colors } from '../../theme/colors';
import {
  CatchEntry,
  TIDE_STATES,
  TideState,
  WATER_CLARITIES,
  WEATHER_CONDITIONS,
} from '../../types/fishing';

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

const MOON_BUCKETS = [
  { id: 'new', label: 'New Moon', sub: 'Spring Tide', matches: (m: string) => m === 'New Moon' },
  {
    id: 'waxing',
    label: 'Waxing / 1st Qtr',
    sub: 'Neap → Spring',
    matches: (m: string) =>
      m === 'Waxing Crescent' || m === 'First Quarter' || m === 'Waxing Gibbous',
  },
  { id: 'full', label: 'Full Moon', sub: 'Spring Tide', matches: (m: string) => m === 'Full Moon' },
  {
    id: 'waning',
    label: 'Waning / 3rd Qtr',
    sub: 'Spring → Neap',
    matches: (m: string) =>
      m === 'Waning Gibbous' || m === 'Last Quarter' || m === 'Waning Crescent',
  },
];

export default function TrendsScreen() {
  const { catches, isLoading } = useFishing();
  const [selectedSpecies, setSelectedSpecies] = useState<string>('ALL');
  const [liveConditions, setLiveConditions] = useState<{
    tideState?: TideState;
    windSpeedMph?: number;
    moonPhase: string;
  }>(() => ({ moonPhase: getMoonPhase() }));

  useEffect(() => {
    let active = true;
    Promise.all([getCachedTides(), getCachedForecast()]).then(([tides, forecast]) => {
      if (!active) return;
      const tideState = tides?.predictions.length
        ? deriveTideStateFromPredictions(tides.predictions, new Date())
        : undefined;
      setLiveConditions({
        tideState,
        windSpeedMph: forecast?.windSpeedMph,
        moonPhase: getMoonPhase(),
      });
    });
    return () => {
      active = false;
    };
  }, []);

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
      .filter((w): w is number => typeof w === 'number' && Number.isFinite(w) && w > 0);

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
      if (!c.caughtAt) continue;
      const d = new Date(c.caughtAt);
      if (Number.isNaN(d.getTime())) continue;
      const hour = d.getHours();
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

  const topSpots = useMemo(() => {
    const base = buildLeaderboard(filteredCatches, (c) => c.spotName, 5);
    return base.map((item) => {
      const spotCatches = filteredCatches.filter(
        (c) => c.spotName?.trim().toLowerCase() === item.label.toLowerCase()
      );
      const tideCounts = new Map<TideState, number>();
      let tideTotal = 0;
      for (const sc of spotCatches) {
        const t = sc.conditions?.tideState;
        if (t) {
          tideCounts.set(t, (tideCounts.get(t) ?? 0) + 1);
          tideTotal += 1;
        }
      }
      let bestTide: { tide: TideState; pct: number } | null = null;
      for (const [tide, count] of tideCounts.entries()) {
        const pct = Math.round((count / tideTotal) * 100);
        if (!bestTide || count > (tideCounts.get(bestTide.tide) ?? 0)) {
          bestTide = { tide, pct };
        }
      }
      return { ...item, bestTide };
    });
  }, [filteredCatches]);

  const patternMatch = useMemo(() => {
    if (filteredCatches.length === 0) return null;
    const isSpringMoon = (m?: string) => m === 'New Moon' || m === 'Full Moon';
    const liveIsSpring = isSpringMoon(liveConditions.moonPhase);

    const matched: CatchEntry[] = [];
    for (const c of filteredCatches) {
      let score = 0;
      if (liveConditions.tideState && c.conditions?.tideState === liveConditions.tideState) {
        score += 1;
      }
      if (
        c.conditions?.moonPhase &&
        (c.conditions.moonPhase === liveConditions.moonPhase ||
          isSpringMoon(c.conditions.moonPhase) === liveIsSpring)
      ) {
        score += 1;
      }
      if (
        typeof liveConditions.windSpeedMph === 'number' &&
        typeof c.conditions?.windSpeedMph === 'number' &&
        Math.abs(c.conditions.windSpeedMph - liveConditions.windSpeedMph) <= 6
      ) {
        score += 1;
      }
      if (score > 0) matched.push(c);
    }

    const bestLure = buildLeaderboard(matched, (c) => c.lureOrBait, 1)[0]?.label;
    const bestSpot = buildLeaderboard(matched, (c) => c.spotName, 1)[0]?.label;
    const pct = Math.round((matched.length / filteredCatches.length) * 100);
    return {
      matchedCount: matched.length,
      totalCount: filteredCatches.length,
      pct,
      bestLure,
      bestSpot,
    };
  }, [filteredCatches, liveConditions]);

  const moonBreakdown = useMemo(() => {
    const counts = MOON_BUCKETS.map(() => 0);
    let loggedCount = 0;
    for (const c of filteredCatches) {
      const m = c.conditions?.moonPhase;
      if (!m) continue;
      const idx = MOON_BUCKETS.findIndex((b) => b.matches(m));
      if (idx >= 0) {
        counts[idx] += 1;
        loggedCount += 1;
      }
    }
    const maxCount = Math.max(...counts, 0);
    return {
      loggedCount,
      maxCount,
      rows: MOON_BUCKETS.map((b, idx) => ({
        ...b,
        count: counts[idx],
        pct: loggedCount > 0 ? Math.round((counts[idx] / loggedCount) * 100) : 0,
      })),
    };
  }, [filteredCatches]);

  const tempBandsBreakdown = useMemo(() => {
    const temps = filteredCatches
      .map((c) => c.conditions?.waterTempF)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    const loggedCount = temps.length;
    if (loggedCount === 0) {
      return { loggedCount: 0, maxCount: 0, rows: [] };
    }

    const minT = Math.floor(Math.min(...temps));
    const maxT = Math.ceil(Math.max(...temps));
    const span = maxT - minT + 1;
    const step = Math.max(1, Math.ceil(span / 4));

    const buckets: { id: string; label: string; start: number; end: number; count: number }[] = [];
    for (let start = minT; start <= maxT; start += step) {
      const end = Math.min(maxT, start + step - 1);
      buckets.push({
        id: `${start}-${end}`,
        label: start === end ? `${start}°F` : `${start}–${end}°F`,
        start,
        end,
        count: 0,
      });
    }

    for (const t of temps) {
      const rounded = Math.round(t);
      const bucket = buckets.find((b) => rounded >= b.start && rounded <= b.end);
      if (bucket) bucket.count += 1;
    }

    const maxCount = Math.max(...buckets.map((b) => b.count), 0);
    return {
      loggedCount,
      maxCount,
      rows: buckets.map((b) => ({
        id: b.id,
        label: b.label,
        count: b.count,
        pct: Math.round((b.count / loggedCount) * 100),
      })),
    };
  }, [filteredCatches]);

  const clarityAndWeather = useMemo(() => {
    const clarityCounts = new Map<string, number>();
    let clarityTotal = 0;
    const weatherCounts = new Map<string, number>();
    let weatherTotal = 0;

    for (const c of filteredCatches) {
      if (c.conditions?.waterClarity) {
        clarityCounts.set(
          c.conditions.waterClarity,
          (clarityCounts.get(c.conditions.waterClarity) ?? 0) + 1
        );
        clarityTotal += 1;
      }
      if (c.conditions?.weather) {
        weatherCounts.set(
          c.conditions.weather,
          (weatherCounts.get(c.conditions.weather) ?? 0) + 1
        );
        weatherTotal += 1;
      }
    }

    return {
      clarityTotal,
      clarityRows: WATER_CLARITIES.map((label) => {
        const count = clarityCounts.get(label) ?? 0;
        return {
          label,
          count,
          pct: clarityTotal > 0 ? Math.round((count / clarityTotal) * 100) : 0,
        };
      }),
      weatherTotal,
      weatherRows: WEATHER_CONDITIONS.map((label) => {
        const count = weatherCounts.get(label) ?? 0;
        return {
          label,
          count,
          pct: weatherTotal > 0 ? Math.round((count / weatherTotal) * 100) : 0,
        };
      }).filter((r) => r.count > 0 || weatherTotal === 0),
    };
  }, [filteredCatches]);

  const sweetSpot = useMemo(() => {
    const temps: number[] = [];
    const winds: number[] = [];
    for (const c of filteredCatches) {
      const t = c.conditions?.waterTempF;
      if (typeof t === 'number' && Number.isFinite(t)) temps.push(t);
      const w = c.conditions?.windSpeedMph;
      if (typeof w === 'number' && Number.isFinite(w) && w >= 0) winds.push(w);
    }
    return {
      waterTemp: summarizeNumbers(temps),
      wind: summarizeNumbers(winds),
    };
  }, [filteredCatches]);

  const monthlySeasonality = useMemo(() => {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const counts = new Array<number>(12).fill(0);
    for (const c of filteredCatches) {
      if (!c.caughtAt) continue;
      const d = new Date(c.caughtAt);
      if (Number.isNaN(d.getTime())) continue;
      const m = d.getMonth();
      if (Number.isFinite(m) && m >= 0 && m < 12) {
        counts[m] += 1;
      }
    }
    const maxCount = Math.max(...counts, 0);
    return {
      maxCount,
      months: monthNames.map((label, idx) => ({
        label,
        count: counts[idx],
        pct: maxCount > 0 ? Math.round((counts[idx] / maxCount) * 100) : 0,
      })),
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
        <Pressable
          onPress={() => router.push('/(tabs)')}
          style={({ pressed }) => [styles.emptyActionBtn, pressed && styles.pressed]}
        >
          <Ionicons name="add-circle-outline" size={18} color={Colors.chipActiveText} />
          <Text style={styles.emptyActionBtnText}>Log First Catch</Text>
        </Pressable>
      </View>
    );
  }

  const isSmallSample = filteredCatches.length > 0 && filteredCatches.length < 3;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        Platform.OS === 'web' && styles.webContent,
      ]}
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

      {/* Right Now Pattern Match */}
      {patternMatch && (
        <View style={styles.patternCard}>
          <View style={styles.cardHeader}>
            <View style={styles.cardTitleRow}>
              <Ionicons name="sparkles" size={18} color={Colors.accent} />
              <Text style={styles.cardTitle}>Right Now Pattern Match</Text>
            </View>
            <Text style={styles.patternPct}>{patternMatch.pct}% match</Text>
          </View>
          <Text style={styles.patternLiveSub}>
            {[
              liveConditions.tideState ? `${liveConditions.tideState} Tide` : null,
              typeof liveConditions.windSpeedMph === 'number'
                ? `${liveConditions.windSpeedMph} mph Wind`
                : null,
              liveConditions.moonPhase,
            ]
              .filter(Boolean)
              .join(' • ')}
          </Text>
          <Text style={styles.patternDesc}>
            Matches {patternMatch.matchedCount} of {patternMatch.totalCount} logged{' '}
            {activeSpeciesKey === 'ALL' ? 'catches' : 'catches for this species'}.
          </Text>
          {(patternMatch.bestLure || patternMatch.bestSpot) && (
            <View style={styles.patternRecRow}>
              {patternMatch.bestLure && (
                <View style={styles.patternRecPill}>
                  <Text style={styles.patternRecLabel}>Top Lure Now</Text>
                  <Text style={styles.patternRecVal} numberOfLines={1}>
                    {patternMatch.bestLure}
                  </Text>
                </View>
              )}
              {patternMatch.bestSpot && (
                <View style={styles.patternRecPill}>
                  <Text style={styles.patternRecLabel}>Top Spot Now</Text>
                  <Text style={styles.patternRecVal} numberOfLines={1}>
                    {patternMatch.bestSpot}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>
      )}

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

        {tempBandsBreakdown.loggedCount > 0 && (
          <View style={styles.subSection}>
            <Text style={styles.subSectionTitle}>LIS Water Temp Trigger Bands</Text>
            <View style={styles.barList}>
              {tempBandsBreakdown.rows.map((row) => {
                const isLeader =
                  tempBandsBreakdown.maxCount > 0 && row.count === tempBandsBreakdown.maxCount;
                return (
                  <View key={row.id} style={styles.barRow}>
                    <View style={styles.barLabelCol}>
                      <Text style={[styles.barLabel, isLeader && styles.barLabelLeader]}>
                        {row.label}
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
          </View>
        )}
      </View>

      {/* Moon Phase (Spring vs Neap Tides) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="moon-outline" size={18} color={Colors.accent} />
            <Text style={styles.cardTitle}>Moon Phase (Spring vs. Neap)</Text>
          </View>
          <Text style={styles.cardSub}>{moonBreakdown.loggedCount} logged</Text>
        </View>

        {moonBreakdown.loggedCount === 0 ? (
          <Text style={styles.emptyCardHint}>
            Moon phase is auto-stamped on new catches to reveal spring vs. neap tide patterns.
          </Text>
        ) : (
          <View style={styles.barList}>
            {moonBreakdown.rows.map((row) => {
              const isLeader = moonBreakdown.maxCount > 0 && row.count === moonBreakdown.maxCount;
              return (
                <View key={row.id} style={styles.barRow}>
                  <View style={styles.barLabelColWide}>
                    <Text style={[styles.barLabel, isLeader && styles.barLabelLeader]}>
                      {row.label}
                    </Text>
                    <Text style={styles.barRange}>{row.sub}</Text>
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

      {/* Water Clarity & Sky */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <Ionicons name="eye-outline" size={18} color={Colors.primary} />
            <Text style={styles.cardTitle}>Water Clarity &amp; Sky</Text>
          </View>
          <Text style={styles.cardSub}>
            {clarityAndWeather.clarityTotal + clarityAndWeather.weatherTotal} logged
          </Text>
        </View>

        {clarityAndWeather.clarityTotal === 0 && clarityAndWeather.weatherTotal === 0 ? (
          <Text style={styles.emptyCardHint}>
            Log water clarity or sky conditions on catches to track post-storm and overcast bites.
          </Text>
        ) : (
          <View style={styles.subSection}>
            {clarityAndWeather.clarityTotal > 0 && (
              <>
                <Text style={styles.subSectionTitle}>Water Clarity</Text>
                <View style={styles.barList}>
                  {clarityAndWeather.clarityRows.map((row) => (
                    <View key={row.label} style={styles.barRow}>
                      <View style={styles.barLabelCol}>
                        <Text style={styles.barLabel}>{row.label}</Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            styles.barFillLeader,
                            { width: `${row.pct}%` },
                          ]}
                        />
                      </View>
                      <Text style={styles.barCount}>
                        {row.count} ({row.pct}%)
                      </Text>
                    </View>
                  ))}
                </View>
              </>
            )}

            {clarityAndWeather.weatherTotal > 0 && (
              <>
                <Text style={styles.subSectionTitle}>Sky &amp; Weather</Text>
                <View style={styles.barList}>
                  {clarityAndWeather.weatherRows.map((row) => (
                    <View key={row.label} style={styles.barRow}>
                      <View style={styles.barLabelCol}>
                        <Text style={styles.barLabel}>{row.label}</Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            styles.barFillAccent,
                            { width: `${row.pct}%` },
                          ]}
                        />
                      </View>
                      <Text style={styles.barCount}>
                        {row.count} ({row.pct}%)
                      </Text>
                    </View>
                  ))}
                </View>
              </>
            )}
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
  webContent: {
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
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
  pressed: { opacity: 0.8 },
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
  monthChartRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 4,
    paddingTop: 6,
  },
  monthCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  monthCountText: {
    color: Colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    height: 14,
  },
  monthTrack: {
    width: '100%',
    height: 76,
    backgroundColor: Colors.bg,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: Colors.border,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  monthFill: {
    width: '100%',
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  monthFillNormal: {
    backgroundColor: Colors.primaryDark,
  },
  monthFillPeak: {
    backgroundColor: Colors.accent,
  },
  monthLabel: {
    color: Colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  monthLabelPeak: {
    color: Colors.accent,
  },
  patternCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.accent,
    padding: 14,
    gap: 8,
  },
  patternPct: {
    color: Colors.accent,
    fontSize: 13,
    fontWeight: '800',
  },
  patternLiveSub: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  patternDesc: {
    color: Colors.textSecondary,
    fontSize: 13,
  },
  patternRecRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  patternRecPill: {
    flex: 1,
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  patternRecLabel: {
    color: Colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  patternRecVal: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '800',
  },
  subSection: {
    gap: 8,
    marginTop: 4,
  },
  subSectionTitle: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
});
