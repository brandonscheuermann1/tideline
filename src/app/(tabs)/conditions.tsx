import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFishing } from '../../context/FishingContext';
import { getCurrentGpsFix } from '../../services/locationWeather';
import {
  ForecastSnapshot,
  TideForecast,
  TidePrediction,
  getCachedForecast,
  getCachedTides,
  refreshForecast,
  refreshTides,
} from '../../services/tides';
import { Colors } from '../../theme/colors';

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function format12Hour(hour24: number, minStr: string): string {
  if (!Number.isFinite(hour24)) return `--:${minStr}`;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minStr} ${period}`;
}

function formatTideTime(noaaTime: string): string {
  const timePart = noaaTime.split(' ')[1];
  if (!timePart) return noaaTime;
  const [hourStr, minStr] = timePart.split(':');
  return format12Hour(Number(hourStr), minStr);
}

function formatIsoClock(isoLocal: string): string {
  if (!isoLocal) return '--';
  const timePart = isoLocal.split('T')[1];
  if (!timePart) return isoLocal;
  const [hourStr, minStr] = timePart.split(':');
  return format12Hour(Number(hourStr), minStr);
}

function formatHourShort(isoLocal: string): string {
  const timePart = isoLocal.split('T')[1];
  if (!timePart) return isoLocal;
  const hour24 = Number(timePart.split(':')[0]);
  if (!Number.isFinite(hour24)) return timePart;
  const period = hour24 >= 12 ? 'p' : 'a';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}${period}`;
}

function formatDayLabel(dateKey: string, todayKey: string, tomorrowKey: string): string {
  if (dateKey === todayKey) return 'Today';
  if (dateKey === tomorrowKey) return 'Tomorrow';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatUpdatedAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function parseNoaaTimestamp(noaaTime: string): number {
  return new Date(noaaTime.replace(' ', 'T')).getTime();
}

export default function ConditionsScreen() {
  const { spots } = useFishing();

  const [tideForecast, setTideForecast] = useState<TideForecast | null>(null);
  const [weatherForecast, setWeatherForecast] = useState<ForecastSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([getCachedTides(), getCachedForecast()]).then(([tides, weather]) => {
      if (!active) return;
      if (tides) setTideForecast(tides);
      if (weather) setWeatherForecast(weather);
    });
    return () => {
      active = false;
    };
  }, []);

  const nextTide = useMemo(() => {
    const list = tideForecast?.predictions ?? [];
    if (list.length === 0) return null;
    const now = Date.now();
    const upcoming = list.find((p) => parseNoaaTimestamp(p.time) > now);
    const target = upcoming ?? list[0];
    const isRising = target.type === 'H';
    return {
      prediction: target,
      direction: isRising ? 'Rising' : 'Falling',
      targetLabel: isRising ? 'High Tide' : 'Low Tide',
      isRising,
    };
  }, [tideForecast]);

  const groupedTides = useMemo(() => {
    if (!tideForecast?.predictions.length) return [];
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const todayKey = toLocalDateKey(today);
    const tomorrowKey = toLocalDateKey(tomorrow);

    const groups = new Map<string, TidePrediction[]>();
    for (const pred of tideForecast.predictions) {
      const dateKey = pred.time.slice(0, 10);
      const list = groups.get(dateKey) ?? [];
      list.push(pred);
      groups.set(dateKey, list);
    }

    return Array.from(groups.entries()).map(([dateKey, items]) => ({
      dateKey,
      label: formatDayLabel(dateKey, todayKey, tomorrowKey),
      items,
    }));
  }, [tideForecast]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setOfflineNotice(null);
    try {
      const { fix } = await getCurrentGpsFix();
      const lat = fix?.latitude ?? spots[0]?.latitude;
      const lon = fix?.longitude ?? spots[0]?.longitude;

      if (lat === undefined || lon === undefined) {
        Alert.alert(
          'Location Needed',
          'Enable GPS or save a fishing spot first to fetch nearby NOAA tides and marine weather.'
        );
        return;
      }

      const [tidesRes, weatherRes] = await Promise.all([
        refreshTides(lat, lon),
        refreshForecast(lat, lon),
      ]);

      if (tidesRes.forecast) {
        setTideForecast(tidesRes.forecast);
      }
      if (weatherRes.forecast) {
        setWeatherForecast(weatherRes.forecast);
      }

      const anyFromCache = tidesRes.fromCache || weatherRes.fromCache;
      const hasAnyData = Boolean(tidesRes.forecast || weatherRes.forecast);

      if (anyFromCache && hasAnyData) {
        setOfflineNotice('Offline — showing your last cached tides & marine forecast.');
      } else if (!hasAnyData) {
        setOfflineNotice(
          'Offline — no cached forecast yet. Refresh once on signal to cache local tides & weather.'
        );
        Alert.alert(
          'Offline Mode',
          'No cell signal detected and no cached tides or marine forecast are saved yet.'
        );
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Refresh Action */}
      <Pressable
        onPress={handleRefreshAll}
        disabled={refreshing}
        style={({ pressed }) => [styles.refreshAllBtn, pressed && styles.pressed]}
      >
        {refreshing ? (
          <ActivityIndicator size="small" color={Colors.chipActiveText} />
        ) : (
          <Ionicons name="refresh" size={18} color={Colors.chipActiveText} />
        )}
        <Text style={styles.refreshAllBtnText}>
          {refreshing ? 'Refreshing Tides & Forecast...' : 'Refresh Tides & Forecast'}
        </Text>
      </Pressable>

      {offlineNotice && (
        <View style={styles.noticeBox}>
          <Ionicons name="cloud-offline-outline" size={15} color={Colors.accent} />
          <Text style={styles.noticeText}>{offlineNotice}</Text>
        </View>
      )}

      {/* Next Tide Highlight Banner */}
      {nextTide && (
        <View
          style={[
            styles.nextTideBanner,
            { borderColor: nextTide.isRising ? Colors.primary : Colors.accent },
          ]}
        >
          <View
            style={[
              styles.nextTideIconWrap,
              {
                backgroundColor: nextTide.isRising
                  ? 'rgba(46, 196, 182, 0.16)'
                  : 'rgba(255, 183, 3, 0.16)',
              },
            ]}
          >
            <Ionicons
              name={nextTide.isRising ? 'trending-up' : 'trending-down'}
              size={22}
              color={nextTide.isRising ? Colors.primary : Colors.accent}
            />
          </View>
          <View style={styles.nextTideBody}>
            <Text style={styles.nextTideEyebrow}>NEXT TIDE</Text>
            <Text style={styles.nextTideHeadline}>
              {nextTide.direction} toward {nextTide.targetLabel}
            </Text>
            <Text style={styles.nextTideMeta}>
              {formatTideTime(nextTide.prediction.time)} •{' '}
              {nextTide.prediction.heightFt.toFixed(1)} ft
            </Text>
          </View>
        </View>
      )}

      {/* NOAA Tide Predictions */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.titleCol}>
            <Text style={styles.sectionLabel}>NOAA Tide Predictions</Text>
            <Text style={styles.subHint}>
              {tideForecast
                ? `${tideForecast.stationName} • ${tideForecast.distanceMiles} mi away`
                : 'Nearest NOAA station • Cached offline'}
            </Text>
          </View>
          <Ionicons name="water-outline" size={20} color={Colors.primary} />
        </View>

        {groupedTides.length > 0 ? (
          <View style={styles.tideDaysWrap}>
            {groupedTides.map((group) => (
              <View key={group.dateKey} style={styles.tideDayBlock}>
                <Text style={styles.tideDayLabel}>{group.label}</Text>
                <View style={styles.tideGrid}>
                  {group.items.map((item) => {
                    const isHigh = item.type === 'H';
                    return (
                      <View key={`${item.time}-${item.type}`} style={styles.tidePill}>
                        <View style={styles.tidePillTop}>
                          <Ionicons
                            name={isHigh ? 'arrow-up' : 'arrow-down'}
                            size={13}
                            color={isHigh ? Colors.primary : Colors.accent}
                          />
                          <Text
                            style={[
                              styles.tideTypeText,
                              { color: isHigh ? Colors.primary : Colors.accent },
                            ]}
                          >
                            {isHigh ? 'High' : 'Low'}
                          </Text>
                        </View>
                        <Text style={styles.tideTimeText}>
                          {formatTideTime(item.time)}
                        </Text>
                        <Text style={styles.tideHeightText}>
                          {item.heightFt.toFixed(1)} ft
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            ))}
            {tideForecast && (
              <Text style={styles.updatedText}>
                Updated {formatUpdatedAt(tideForecast.fetchedAt)}
              </Text>
            )}
          </View>
        ) : (
          <Text style={styles.emptyText}>
            Tap Refresh Tides & Forecast while on signal to download today &amp; tomorrow&apos;s High/Low tide chart for offline use.
          </Text>
        )}
      </View>

      {/* Marine Weather & Wind */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.titleCol}>
            <Text style={styles.sectionLabel}>Marine Weather &amp; Wind</Text>
            <Text style={styles.subHint}>
              Current conditions &amp; next 12h hourly outlook
            </Text>
          </View>
          <Ionicons name="partly-sunny-outline" size={20} color={Colors.accent} />
        </View>

        {weatherForecast ? (
          <>
            <View style={styles.weatherSummaryRow}>
              <View style={styles.weatherStatBox}>
                <Text style={styles.weatherBigVal}>{weatherForecast.airTempF}°F</Text>
                <Text style={styles.weatherStatLabel}>{weatherForecast.weather}</Text>
              </View>
              <View style={styles.weatherStatBox}>
                <Text style={styles.weatherBigVal}>
                  {weatherForecast.windSpeedMph} mph {weatherForecast.windDir}
                </Text>
                <Text style={styles.weatherStatLabel}>
                  Gusts {weatherForecast.windGustsMph} mph
                </Text>
              </View>
            </View>

            <View style={styles.sunRow}>
              <View style={styles.sunPill}>
                <Ionicons name="sunny-outline" size={14} color={Colors.accent} />
                <Text style={styles.sunText}>
                  Sunrise {formatIsoClock(weatherForecast.sunrise)}
                </Text>
              </View>
              <View style={styles.sunPill}>
                <Ionicons name="moon-outline" size={14} color={Colors.primary} />
                <Text style={styles.sunText}>
                  Sunset {formatIsoClock(weatherForecast.sunset)}
                </Text>
              </View>
            </View>

            {weatherForecast.nextHours.length > 0 && (
              <View style={styles.hourlySection}>
                <Text style={styles.tideDayLabel}>Next 12 Hours</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.hourlyStrip}
                >
                  {weatherForecast.nextHours.map((hr) => (
                    <View key={hr.time} style={styles.hourCard}>
                      <Text style={styles.hourTime}>{formatHourShort(hr.time)}</Text>
                      <Text style={styles.hourTemp}>{hr.tempF}°</Text>
                      <Text style={styles.hourWind}>
                        {hr.windMph} {hr.windDir}
                      </Text>
                      <Text style={styles.hourPrecip}>{hr.precipProb}% rain</Text>
                    </View>
                  ))}
                </ScrollView>
              </View>
            )}

            <Text style={styles.updatedText}>
              Updated {formatUpdatedAt(weatherForecast.fetchedAt)}
            </Text>
          </>
        ) : (
          <Text style={styles.emptyText}>
            Tap Refresh Tides &amp; Forecast while on signal to cache wind, gusts, sunrise/sunset, and the 12-hour marine outlook.
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  content: { padding: 16, paddingBottom: 36, gap: 14 },
  refreshAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: 12,
  },
  refreshAllBtnText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  noticeText: {
    flex: 1,
    color: Colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  nextTideBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
  },
  nextTideIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextTideBody: {
    flex: 1,
    gap: 2,
  },
  nextTideEyebrow: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  nextTideHeadline: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  nextTideMeta: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 12,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  titleCol: { flex: 1, gap: 2 },
  sectionLabel: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  subHint: {
    color: Colors.textMuted,
    fontSize: 12,
  },
  tideDaysWrap: {
    gap: 10,
  },
  tideDayBlock: {
    gap: 6,
  },
  tideDayLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tideGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tidePill: {
    minWidth: '47%',
    flexGrow: 1,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  tidePillTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tideTypeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tideTimeText: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  tideHeightText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  weatherSummaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  weatherStatBox: {
    flex: 1,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 11,
    gap: 3,
  },
  weatherBigVal: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '800',
  },
  weatherStatLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  sunRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sunPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sunText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  hourlySection: {
    gap: 6,
  },
  hourlyStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  hourCard: {
    width: 78,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 3,
  },
  hourTime: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  hourTemp: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '800',
  },
  hourWind: {
    color: Colors.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  hourPrecip: {
    color: Colors.textSecondary,
    fontSize: 10,
    fontWeight: '600',
  },
  updatedText: {
    color: Colors.textMuted,
    fontSize: 11,
  },
  emptyText: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  pressed: { opacity: 0.78 },
});
