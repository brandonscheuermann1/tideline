import * as Location from 'expo-location';
import { CatchConditions, TideState, WeatherCondition } from '../types/fishing';
import { kvStore } from './kvStore';
import { getCurrentGpsFix } from './locationWeather';
import { fetchWithTimeout, parseNoaaTimeMs } from './netUtils';
import {
  getCachedForecast,
  getCachedTides,
  refreshForecast,
  refreshTides,
  TidePrediction,
} from './tides';

const SST_CACHE_KEY = 'tideline:sst:v1';

interface CachedSst {
  waterTempF: number;
  fetchedAt: string;
}

/**
 * Computes the moon phase name 100% offline from the current date.
 */
export function getMoonPhase(date = new Date()): string {
  const safeDate = Number.isFinite(date.getTime()) ? date : new Date();
  // Known New Moon reference: 2000-01-06 18:14 UTC
  const knownNewMoonMs = Date.UTC(2000, 0, 6, 18, 14, 0);
  const synodicMonthDays = 29.53058867;
  const daysSince = (safeDate.getTime() - knownNewMoonMs) / 86_400_000;
  const phase = ((daysSince % synodicMonthDays) + synodicMonthDays) % synodicMonthDays;
  const fraction = phase / synodicMonthDays;

  if (fraction < 0.0625 || fraction >= 0.9375) return 'New Moon';
  if (fraction < 0.1875) return 'Waxing Crescent';
  if (fraction < 0.3125) return 'First Quarter';
  if (fraction < 0.4375) return 'Waxing Gibbous';
  if (fraction < 0.5625) return 'Full Moon';
  if (fraction < 0.6875) return 'Waning Gibbous';
  if (fraction < 0.8125) return 'Last Quarter';
  return 'Waning Crescent';
}

/**
 * Derives current TideState (Incoming, High, Outgoing, Low) from NOAA H/L predictions.
 */
export function deriveTideStateFromPredictions(
  predictions: TidePrediction[],
  now = new Date()
): TideState | undefined {
  const nowMs = now.getTime();
  const events = predictions
    .map((p) => ({ ...p, ms: parseNoaaTimeMs(p.time) }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);

  if (events.length === 0) return undefined;

  const SLACK_WINDOW_MS = 25 * 60 * 1000;
  for (const ev of events) {
    if (Math.abs(nowMs - ev.ms) <= SLACK_WINDOW_MS) {
      return ev.type === 'H' ? 'High' : 'Low';
    }
  }

  const next = events.find((e) => e.ms > nowMs);
  if (next) {
    return next.type === 'H' ? 'Incoming' : 'Outgoing';
  }

  const last = events[events.length - 1];
  return last.type === 'H' ? 'Outgoing' : 'Incoming';
}

async function getCachedSst(): Promise<CachedSst | null> {
  try {
    const raw = await kvStore.getItem(SST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSst;
    return typeof parsed?.waterTempF === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchOrCachedWaterTempF(
  lat?: number,
  lon?: number
): Promise<number | undefined> {
  if (
    lat !== undefined &&
    lon !== undefined &&
    Number.isFinite(lat) &&
    Number.isFinite(lon)
  ) {
    try {
      const url =
        `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
        `&current=sea_surface_temperature&temperature_unit=fahrenheit`;
      const res = await fetchWithTimeout(url, { timeoutMs: 4500 });
      if (res.ok) {
        const json = await res.json();
        const sst = json?.current?.sea_surface_temperature;
        if (typeof sst === 'number' && Number.isFinite(sst)) {
          const rounded = Math.round(sst);
          await kvStore
            .setItem(
              SST_CACHE_KEY,
              JSON.stringify({ waterTempF: rounded, fetchedAt: new Date().toISOString() })
            )
            .catch(() => {});
          return rounded;
        }
      }
    } catch {
      // Offline or inland coordinate — fall back to cache
    }
  }

  const cached = await getCachedSst();
  return cached?.waterTempF;
}

function isFreshEnough(iso?: string, maxAgeMs = 3 * 60 * 60 * 1000): boolean {
  if (!iso) return false;
  const ms = new Date(iso).getTime();
  const ageMs = Date.now() - ms;
  return Number.isFinite(ms) && ageMs >= 0 && ageMs < maxAgeMs;
}

export interface AutoStampResult {
  latitude?: number;
  longitude?: number;
  conditions: {
    tideState?: TideState;
    windSpeedMph?: number;
    windDir?: string;
    airTempF?: number;
    waterTempF?: number;
    weather?: WeatherCondition;
    moonPhase: string;
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

/**
 * Automatically resolves GPS, current tide phase, wind, weather, water temp,
 * and moon phase when logging a catch — running network calls in parallel with
 * strict timeouts so saving a catch always finishes quickly.
 */
export async function resolveAutoStamp(existingCoords?: {
  latitude?: number;
  longitude?: number;
}): Promise<AutoStampResult> {
  let lat = Number.isFinite(existingCoords?.latitude) ? existingCoords?.latitude : undefined;
  let lon = Number.isFinite(existingCoords?.longitude) ? existingCoords?.longitude : undefined;

  if (lat === undefined || lon === undefined) {
    const perm = await withTimeout(
      Location.getForegroundPermissionsAsync().catch(() => null),
      500,
      null
    );
    if (perm?.granted) {
      const { fix } = await withTimeout(getCurrentGpsFix(), 1500, {});
      if (fix) {
        lat = fix.latitude;
        lon = fix.longitude;
      }
    }
  }

  const moonPhase = getMoonPhase(new Date());

  const [cachedTides, cachedForecast] = await Promise.all([
    getCachedTides().catch(() => null),
    getCachedForecast().catch(() => null),
  ]);

  let tideForecast = cachedTides;
  let forecast = cachedForecast;
  let waterTempF: number | undefined;

  if (lat !== undefined && lon !== undefined) {
    const needTides = !tideForecast || !isFreshEnough(tideForecast.fetchedAt, 6 * 60 * 60 * 1000);
    const needForecast = !forecast || !isFreshEnough(forecast.fetchedAt, 2 * 60 * 60 * 1000);

    const [freshTides, freshForecast, freshWaterTemp] = await Promise.all([
      needTides
        ? withTimeout(refreshTides(lat, lon), 1800, { forecast: null, fromCache: true })
        : Promise.resolve({ forecast: tideForecast, fromCache: true }),
      needForecast
        ? withTimeout(refreshForecast(lat, lon), 1800, { forecast: null, fromCache: true })
        : Promise.resolve({ forecast, fromCache: true }),
      withTimeout(fetchOrCachedWaterTempF(lat, lon), 1800, undefined),
    ]);

    if (freshTides.forecast) tideForecast = freshTides.forecast;
    if (freshForecast.forecast) forecast = freshForecast.forecast;
    waterTempF = freshWaterTemp;
  } else {
    waterTempF = await withTimeout(fetchOrCachedWaterTempF(undefined, undefined), 400, undefined);
  }

  const tideState = tideForecast
    ? deriveTideStateFromPredictions(tideForecast.predictions)
    : undefined;

  return {
    latitude: lat,
    longitude: lon,
    conditions: {
      tideState,
      windSpeedMph: forecast?.windSpeedMph,
      windDir: forecast?.windDir,
      airTempF: forecast?.airTempF,
      waterTempF,
      weather: forecast?.weather,
      moonPhase,
    },
  };
}

export function mergeWithManualConditions(
  manual: CatchConditions,
  auto: AutoStampResult['conditions']
): CatchConditions {
  return {
    tideState: manual.tideState ?? auto.tideState,
    waterClarity: manual.waterClarity,
    waterTempF: manual.waterTempF ?? auto.waterTempF,
    airTempF: manual.airTempF ?? auto.airTempF,
    windSpeedMph: manual.windSpeedMph ?? auto.windSpeedMph,
    windDir: manual.windDir ?? auto.windDir,
    weather: manual.weather ?? auto.weather,
    moonPhase: manual.moonPhase ?? auto.moonPhase,
  };
}
