import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WindyMapEmbed } from '../../components/WindyMapEmbed';
import { useFishing } from '../../context/FishingContext';
import {
  CachedCurrentsBundle,
  computeLiveCurrentVectors,
  refreshLisCurrents,
} from '../../services/currents';
import { interpolateTideHeightFt } from '../../services/depthLookup';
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
  if (!Number.isFinite(hour24) || !minStr) return '--';
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minStr} ${period}`;
}

function formatTideTime(noaaTime: string): string {
  if (!noaaTime) return '--';
  const timePart = noaaTime.split(' ')[1];
  if (!timePart) return noaaTime;
  const [hourStr, minStr] = timePart.split(':');
  if (!hourStr || !minStr) return noaaTime;
  return format12Hour(Number(hourStr), minStr);
}

function formatIsoClock(isoLocal: string): string {
  if (!isoLocal) return '--';
  const timePart = isoLocal.split('T')[1];
  if (!timePart) return isoLocal;
  const [hourStr, minStr] = timePart.split(':');
  if (!hourStr || !minStr) return isoLocal;
  return format12Hour(Number(hourStr), minStr);
}

function formatHourShort(isoLocal: string): string {
  if (!isoLocal) return '--';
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
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return dateKey;
  const parsed = new Date(y, m - 1, d);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatUpdatedAt(iso: string): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function parseNoaaTimestamp(noaaTime: string): number {
  if (!noaaTime) return Number.NaN;
  const match = noaaTime.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (match) {
    const [, y, m, d, hh, mm, ss] = match;
    const ms = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      ss ? Number(ss) : 0
    ).getTime();
    return Number.isFinite(ms) ? ms : Number.NaN;
  }
  const fallback = new Date(noaaTime.replace(' ', 'T')).getTime();
  return Number.isFinite(fallback) ? fallback : Number.NaN;
}

function formatCompassDir(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function compassToDeg(dir: string): number | null {
  const map: Record<string, number> = {
    N: 0,
    NNE: 22.5,
    NE: 45,
    ENE: 67.5,
    E: 90,
    ESE: 112.5,
    SE: 135,
    SSE: 157.5,
    S: 180,
    SSW: 202.5,
    SW: 225,
    WSW: 247.5,
    W: 270,
    WNW: 292.5,
    NW: 315,
    NNW: 337.5,
  };
  return map[dir.trim().toUpperCase()] ?? null;
}

export default function ConditionsScreen() {
  const insets = useSafeAreaInsets();
  const { spots } = useFishing();

  const [tideForecast, setTideForecast] = useState<TideForecast | null>(null);
  const [weatherForecast, setWeatherForecast] = useState<ForecastSnapshot | null>(null);
  const [currentsBundle, setCurrentsBundle] = useState<CachedCurrentsBundle | null>(null);
  const [userCoords, setUserCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [windyOverlay, setWindyOverlay] = useState<'wind' | 'waves' | 'rain' | 'temp'>('wind');
  const [windyExpanded, setWindyExpanded] = useState(false);
  const [windyError, setWindyError] = useState(false);
  const [webAlert, setWebAlert] = useState<{ title: string; message: string } | null>(null);

  const showAlert = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      setWebAlert({ title, message });
    } else {
      Alert.alert(title, message);
    }
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      getCachedTides(),
      getCachedForecast(),
      refreshLisCurrents().catch(() => null),
      getCurrentGpsFix().catch(() => ({ fix: null })),
    ]).then(([tides, weather, currents, gps]) => {
      if (!active) return;
      if (tides) setTideForecast(tides);
      if (weather) setWeatherForecast(weather);
      if (currents) setCurrentsBundle(currents);
      if (gps?.fix) {
        setUserCoords({ latitude: gps.fix.latitude, longitude: gps.fix.longitude });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const nextTide = useMemo(() => {
    const list = tideForecast?.predictions ?? [];
    if (list.length === 0) return null;
    const now = Date.now();
    const upcoming = list.find((p) => {
      const ts = parseNoaaTimestamp(p.time);
      return Number.isFinite(ts) && ts > now;
    });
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

  const tideCurve24h = useMemo(() => {
    const preds = tideForecast?.predictions ?? [];
    if (preds.length < 2) return null;
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const points: { hour: number; heightFt: number }[] = [];
    for (let hour = 0; hour <= 24; hour += 1) {
      const sample = new Date(startOfDay.getTime() + hour * 3600_000);
      const heightFt = interpolateTideHeightFt(preds, sample);
      if (heightFt === null) return null;
      points.push({ hour, heightFt });
    }
    const minFt = Math.min(...points.map((p) => p.heightFt));
    const maxFt = Math.max(...points.map((p) => p.heightFt));
    const nowHours = now.getHours() + now.getMinutes() / 60;
    const nowHeightFt = interpolateTideHeightFt(preds, now);
    return {
      points,
      minFt,
      maxFt,
      nowHours,
      nowHeightFt,
    };
  }, [tideForecast]);

  const nearestCurrent = useMemo(() => {
    const vectors = computeLiveCurrentVectors(currentsBundle, new Date());
    if (vectors.length === 0) return null;
    const refLat = userCoords?.latitude ?? spots[0]?.latitude;
    const refLon = userCoords?.longitude ?? spots[0]?.longitude;
    let best = vectors[0];
    if (refLat !== undefined && refLon !== undefined) {
      let bestDist = Number.POSITIVE_INFINITY;
      for (const vec of vectors) {
        const dLat = vec.latitude - refLat;
        const dLon = (vec.longitude - refLon) * Math.cos((refLat * Math.PI) / 180);
        const dist = dLat * dLat + dLon * dLon;
        if (dist < bestDist) {
          bestDist = dist;
          best = vec;
        }
      }
    }
    const speedMph = Number((best.speedKts * 1.15078).toFixed(1));
    return {
      ...best,
      speedMph,
      compass: formatCompassDir(best.directionDeg),
    };
  }, [currentsBundle, userCoords, spots]);

  const windyUrl = useMemo(() => {
    const lat = (userCoords?.latitude ?? spots[0]?.latitude ?? 41.05).toFixed(4);
    const lon = (userCoords?.longitude ?? spots[0]?.longitude ?? -73.15).toFixed(4);
    return `https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=%C2%B0F&metricWind=mph&zoom=9&overlay=${windyOverlay}&product=ecmwf&level=surface&lat=${lat}&lon=${lon}&detailLat=${lat}&detailLon=${lon}&marker=true`;
  }, [userCoords, spots, windyOverlay]);

  const windVsTideCheck = useMemo(() => {
    if (!weatherForecast || !nearestCurrent) return null;
    const windFromDeg = compassToDeg(weatherForecast.windDir);
    if (windFromDeg === null) return null;

    if (nearestCurrent.phase === 'Slack' || nearestCurrent.speedMph < 0.2) {
      return {
        tone: 'neutral' as const,
        icon: 'pause-circle-outline' as const,
        headline: 'Slack Water Drift',
        detail: `Minimal current (${nearestCurrent.speedMph.toFixed(1)} mph) — boat drift follows ${weatherForecast.windSpeedMph} mph ${weatherForecast.windDir} wind.`,
      };
    }

    const phaseLower = nearestCurrent.phase.toLowerCase();

    if (weatherForecast.windSpeedMph < 4) {
      return {
        tone: 'good' as const,
        icon: 'checkmark-circle-outline' as const,
        headline: 'Clean Current Drift',
        detail: `Light ${weatherForecast.windSpeedMph} mph wind — smooth ${nearestCurrent.speedMph.toFixed(1)} mph ${phaseLower} drift.`,
      };
    }

    const windPushDeg = (windFromDeg + 180) % 360;
    const diff = Math.abs(((windPushDeg - nearestCurrent.directionDeg + 540) % 360) - 180);

    if (diff >= 120) {
      return {
        tone: 'warn' as const,
        icon: 'warning-outline' as const,
        headline: 'Wind Opposing Tide',
        detail: `${weatherForecast.windSpeedMph} mph ${weatherForecast.windDir} against ${phaseLower} (${nearestCurrent.speedMph.toFixed(1)} mph) — expect steeper chop & slowed drift.`,
      };
    }

    if (diff <= 60) {
      return {
        tone: 'good' as const,
        icon: 'navigate-circle-outline' as const,
        headline: 'Wind With Tide',
        detail: `${weatherForecast.windSpeedMph} mph ${weatherForecast.windDir} pushing with ${phaseLower} — smooth water, faster drift.`,
      };
    }

    return {
      tone: 'neutral' as const,
      icon: 'swap-horizontal-outline' as const,
      headline: 'Cross-Wind Drift',
      detail: `${weatherForecast.windSpeedMph} mph ${weatherForecast.windDir} blowing across ${phaseLower} (${nearestCurrent.speedMph.toFixed(1)} mph ${nearestCurrent.compass}).`,
    };
  }, [weatherForecast, nearestCurrent]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setOfflineNotice(null);
    try {
      const { fix } = await getCurrentGpsFix();
      const lat = fix?.latitude ?? spots[0]?.latitude;
      const lon = fix?.longitude ?? spots[0]?.longitude;
      if (fix) {
        setUserCoords({ latitude: fix.latitude, longitude: fix.longitude });
      }

      if (lat === undefined || lon === undefined) {
        showAlert(
          'Location Needed',
          'Enable GPS or save a fishing spot first to fetch nearby NOAA tides and marine weather.'
        );
        return;
      }

      const [tidesRes, weatherRes, currentsRes] = await Promise.all([
        refreshTides(lat, lon),
        refreshForecast(lat, lon),
        refreshLisCurrents().catch(() => null),
      ]);

      if (tidesRes.forecast) {
        setTideForecast(tidesRes.forecast);
      }
      if (weatherRes.forecast) {
        setWeatherForecast(weatherRes.forecast);
      }
      if (currentsRes) {
        setCurrentsBundle(currentsRes);
      }

      const anyFromCache = tidesRes.fromCache || weatherRes.fromCache;
      const hasAnyData = Boolean(tidesRes.forecast || weatherRes.forecast);

      if (anyFromCache && hasAnyData) {
        setOfflineNotice('Offline — showing your last cached tides & marine forecast.');
      } else if (!hasAnyData) {
        setOfflineNotice(
          'Offline — no cached forecast yet. Refresh once on signal to cache local tides & weather.'
        );
        showAlert(
          'Offline Mode',
          'No cell signal detected and no cached tides or marine forecast are saved yet.'
        );
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        Platform.OS === 'web' && styles.webContent,
      ]}
    >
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
              {Number.isFinite(nextTide.prediction.heightFt)
                ? nextTide.prediction.heightFt.toFixed(1)
                : '--'}{' '}
              ft
            </Text>
          </View>
        </View>
      )}

      {/* Wind-vs-Tide Drift Check */}
      {windVsTideCheck && (
        <View
          style={[
            styles.driftCheckBanner,
            windVsTideCheck.tone === 'warn'
              ? { borderColor: Colors.accent }
              : windVsTideCheck.tone === 'good'
              ? { borderColor: Colors.primary }
              : null,
          ]}
        >
          <Ionicons
            name={windVsTideCheck.icon}
            size={20}
            color={
              windVsTideCheck.tone === 'warn'
                ? Colors.accent
                : windVsTideCheck.tone === 'good'
                ? Colors.primary
                : Colors.textSecondary
            }
          />
          <View style={styles.driftCheckBody}>
            <Text style={styles.driftCheckHeadline}>{windVsTideCheck.headline}</Text>
            <Text style={styles.driftCheckDetail}>{windVsTideCheck.detail}</Text>
          </View>
        </View>
      )}

      {/* Visual 24-Hour Tide Curve + Nearest Current */}
      {tideCurve24h && (
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.titleCol}>
              <Text style={styles.sectionLabel}>24-Hour Tide Curve</Text>
              <Text style={styles.subHint}>
                {tideCurve24h.nowHeightFt !== null
                  ? `Now: ${tideCurve24h.nowHeightFt >= 0 ? '+' : ''}${tideCurve24h.nowHeightFt.toFixed(1)} ft`
                  : 'Today'}
                {` • Range ${tideCurve24h.minFt.toFixed(1)}–${tideCurve24h.maxFt.toFixed(1)} ft`}
              </Text>
            </View>
            <Ionicons name="pulse-outline" size={20} color={Colors.primary} />
          </View>

          <View style={styles.curveBox}>
            <View style={styles.curvePlot}>
              {tideCurve24h.points.map((pt) => {
                const span = Math.max(0.5, tideCurve24h.maxFt - tideCurve24h.minFt);
                const norm = (pt.heightFt - tideCurve24h.minFt) / span;
                const bottomPct = Math.round(12 + norm * 72);
                const isPast = pt.hour < tideCurve24h.nowHours;
                return (
                  <View key={pt.hour} style={styles.curveCol}>
                    <View
                      style={[
                        styles.curveBar,
                        {
                          height: `${bottomPct}%`,
                          backgroundColor: isPast
                            ? 'rgba(46, 196, 182, 0.22)'
                            : 'rgba(46, 196, 182, 0.42)',
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.curveDot,
                        { bottom: `${bottomPct}%` },
                      ]}
                    />
                  </View>
                );
              })}
              {tideCurve24h.nowHeightFt !== null && (
                <View
                  style={[
                    styles.curveNowDot,
                    {
                      left: `${Math.min(98, Math.max(2, (tideCurve24h.nowHours / 24) * 100))}%`,
                      bottom: `${Math.round(
                        12 +
                          ((tideCurve24h.nowHeightFt - tideCurve24h.minFt) /
                            Math.max(0.5, tideCurve24h.maxFt - tideCurve24h.minFt)) *
                            72
                      )}%`,
                    },
                  ]}
                />
              )}
            </View>
            <View style={styles.curveAxisRow}>
              <Text style={styles.curveAxisLabel}>12a</Text>
              <Text style={styles.curveAxisLabel}>6a</Text>
              <Text style={styles.curveAxisLabel}>12p</Text>
              <Text style={styles.curveAxisLabel}>6p</Text>
              <Text style={styles.curveAxisLabel}>12a</Text>
            </View>
          </View>

          {nearestCurrent && (
            <View style={styles.currentSummaryRow}>
              <View style={styles.currentBadge}>
                <Ionicons name="navigate-outline" size={16} color={Colors.primary} />
              </View>
              <View style={styles.currentInfo}>
                <Text style={styles.currentTitle} numberOfLines={1}>
                  Nearest Current: {nearestCurrent.name}
                </Text>
                <Text style={styles.currentMeta}>
                  {nearestCurrent.phase.toUpperCase()} • {nearestCurrent.speedMph.toFixed(1)} mph •{' '}
                  {nearestCurrent.compass} ({Math.round(nearestCurrent.directionDeg)}°)
                </Text>
              </View>
            </View>
          )}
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
                <Text style={styles.weatherBigVal} numberOfLines={1} adjustsFontSizeToFit>
                  {weatherForecast.airTempF}°F
                </Text>
                <Text style={styles.weatherStatLabel} numberOfLines={1}>
                  {weatherForecast.weather}
                </Text>
              </View>
              <View style={styles.weatherStatBox}>
                <Text style={styles.weatherBigVal} numberOfLines={1} adjustsFontSizeToFit>
                  {weatherForecast.windSpeedMph} mph {weatherForecast.windDir}
                </Text>
                <Text style={styles.weatherStatLabel} numberOfLines={1}>
                  Gusts {weatherForecast.windGustsMph} mph
                </Text>
              </View>
            </View>

            <View style={styles.sunRow}>
              <View style={styles.sunPill}>
                <Ionicons name="sunny-outline" size={14} color={Colors.accent} />
                <Text style={styles.sunText} numberOfLines={1}>
                  Sunrise {formatIsoClock(weatherForecast.sunrise)}
                </Text>
              </View>
              <View style={styles.sunPill}>
                <Ionicons name="moon-outline" size={14} color={Colors.primary} />
                <Text style={styles.sunText} numberOfLines={1}>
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

      {/* Windy.com Live Wind & Wave Map */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.titleCol}>
            <Text style={styles.sectionLabel}>Windy.com Live Map</Text>
            <Text style={styles.subHint}>
              Interactive wind, waves &amp; radar (requires signal)
            </Text>
          </View>
          <Pressable
            onPress={() => setWindyExpanded(true)}
            style={({ pressed }) => [styles.windyExpandBtn, pressed && styles.pressed]}
          >
            <Ionicons name="expand-outline" size={16} color={Colors.primary} />
            <Text style={styles.windyExpandText}>Expand</Text>
          </Pressable>
        </View>

        <View style={styles.windyLayerRow}>
          {(
            [
              { id: 'wind', label: 'Wind' },
              { id: 'waves', label: 'Waves' },
              { id: 'rain', label: 'Rain' },
              { id: 'temp', label: 'Temp' },
            ] as const
          ).map((layer) => {
            const active = windyOverlay === layer.id;
            return (
              <Pressable
                key={layer.id}
                onPress={() => {
                  setWindyError(false);
                  setWindyOverlay(layer.id);
                }}
                style={[styles.windyLayerChip, active && styles.windyLayerChipActive]}
              >
                <Text
                  style={[
                    styles.windyLayerChipText,
                    active && styles.windyLayerChipTextActive,
                  ]}
                >
                  {layer.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.windyFrameWrap}>
          {windyError ? (
            <View style={styles.windyOfflineBox}>
              <Ionicons name="cloud-offline-outline" size={24} color={Colors.textMuted} />
              <Text style={styles.windyOfflineText}>
                Windy.com map is unavailable offline.
              </Text>
              <Pressable
                onPress={() => setWindyError(false)}
                style={styles.windyRetryBtn}
              >
                <Text style={styles.windyRetryText}>Retry</Text>
              </Pressable>
            </View>
          ) : (
            <WindyMapEmbed
              url={windyUrl}
              style={styles.windyWebView}
              onError={() => setWindyError(true)}
            />
          )}
        </View>
      </View>

      <Modal
        visible={windyExpanded}
        animationType="slide"
        onRequestClose={() => setWindyExpanded(false)}
      >
        <View
          style={[
            styles.windyModalContainer,
            Platform.OS === 'web'
              ? ({
                  paddingTop: 'max(16px, env(safe-area-inset-top, 0px))',
                  paddingBottom: 'env(safe-area-inset-bottom, 0px)',
                } as unknown as Record<string, unknown>)
              : {
                  paddingTop: Math.max(16, insets.top),
                  paddingBottom: insets.bottom,
                },
          ]}
        >
          <View style={styles.windyModalHeader}>
            <Text style={styles.windyModalTitle}>Windy.com Live Map</Text>
            <Pressable
              onPress={() => setWindyExpanded(false)}
              style={styles.windyModalClose}
            >
              <Ionicons name="close" size={22} color={Colors.text} />
            </Pressable>
          </View>
          {windyError ? (
            <View style={styles.windyOfflineBox}>
              <Ionicons name="cloud-offline-outline" size={24} color={Colors.textMuted} />
              <Text style={styles.windyOfflineText}>
                Windy.com map is unavailable offline.
              </Text>
              <Pressable
                onPress={() => setWindyError(false)}
                style={styles.windyRetryBtn}
              >
                <Text style={styles.windyRetryText}>Retry</Text>
              </Pressable>
            </View>
          ) : (
            <WindyMapEmbed
              url={windyUrl}
              style={styles.windyModalWebView}
              onError={() => setWindyError(true)}
            />
          )}
        </View>
      </Modal>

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
              <Pressable
                onPress={() => setWebAlert(null)}
                style={styles.webAlertBtn}
              >
                <Text style={styles.webAlertBtnText}>OK</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  content: { padding: 16, paddingBottom: 36, gap: 14 },
  webContent: {
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
  },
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
    flexShrink: 1,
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
  curveBox: {
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 6,
  },
  curvePlot: {
    height: 92,
    flexDirection: 'row',
    alignItems: 'flex-end',
    position: 'relative',
    paddingHorizontal: 2,
  },
  curveCol: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
    position: 'relative',
  },
  curveBar: {
    width: '70%',
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  curveDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.primary,
    marginBottom: -2,
  },
  curveNowDot: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: Colors.accent,
    borderWidth: 2,
    borderColor: Colors.bg,
    marginLeft: -5,
    marginBottom: -5,
  },
  curveAxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  curveAxisLabel: {
    color: Colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  currentSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  currentBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: 'rgba(46, 196, 182, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentInfo: {
    flex: 1,
    gap: 2,
  },
  currentTitle: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  currentMeta: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  windyExpandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  windyExpandText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  windyLayerRow: {
    flexDirection: 'row',
    gap: 8,
  },
  windyLayerChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: Colors.bg,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  windyLayerChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  windyLayerChipText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  windyLayerChipTextActive: {
    color: Colors.chipActiveText,
  },
  windyFrameWrap: {
    height: 310,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  windyWebView: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  windyOfflineBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
  },
  windyOfflineText: {
    color: Colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
  },
  windyRetryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  windyRetryText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  windyModalContainer: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  windyModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  windyModalTitle: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '800',
  },
  windyModalClose: {
    padding: 6,
    borderRadius: 10,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  windyModalWebView: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  driftCheckBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  driftCheckBody: {
    flex: 1,
    gap: 2,
  },
  driftCheckHeadline: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  driftCheckDetail: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  pressed: { opacity: 0.78 },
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
  webAlertBtn: {
    alignSelf: 'flex-end',
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 10,
    marginTop: 4,
  },
  webAlertBtnText: {
    color: Colors.chipActiveText,
    fontSize: 14,
    fontWeight: '800',
  },
});
