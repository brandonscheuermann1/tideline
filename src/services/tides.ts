import { WeatherCondition } from '../types/fishing';
import { kvStore } from './kvStore';
import { fetchWithTimeout } from './netUtils';

const TIDES_CACHE_KEY = 'tideline:tides:v1';
const FORECAST_CACHE_KEY = 'tideline:forecast:v1';
const STATIONS_URL =
  'https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions';
const PREDICTIONS_BASE_URL = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
const OPEN_METEO_BASE_URL = 'https://api.open-meteo.com/v1/forecast';
const REQUEST_TIMEOUT_MS = 10_000;

export type TideEventType = 'H' | 'L';

export interface TidePrediction {
  time: string; // NOAA local time string: "YYYY-MM-DD HH:mm"
  type: TideEventType;
  heightFt: number;
}

export interface TideForecast {
  stationId: string;
  stationName: string;
  distanceMiles: number;
  predictions: TidePrediction[];
  fetchedAt: string; // ISO timestamp
}

export interface RefreshTidesResult {
  forecast: TideForecast | null;
  fromCache: boolean;
  error?: string;
}

export interface HourlyForecastPoint {
  time: string; // ISO local time string from Open-Meteo: "YYYY-MM-DDTHH:mm"
  tempF: number;
  windMph: number;
  windDir: string;
  precipProb: number;
}

export interface ForecastSnapshot {
  airTempF: number;
  windSpeedMph: number;
  windGustsMph: number;
  windDir: string;
  weather: WeatherCondition;
  sunrise: string;
  sunset: string;
  nextHours: HourlyForecastPoint[];
  fetchedAt: string; // ISO timestamp
}

export interface RefreshForecastResult {
  forecast: ForecastSnapshot | null;
  fromCache: boolean;
  error?: string;
}

interface NoaaStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

interface NoaaStationsResponse {
  stations?: NoaaStation[];
}

interface NoaaPredictionRaw {
  t: string;
  v: string;
  type: string;
}

interface NoaaPredictionsResponse {
  predictions?: NoaaPredictionRaw[];
  error?: { message?: string };
}

let cachedStationsInMemory: NoaaStation[] | null = null;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes great-circle distance in statute miles between two coordinates.
 */
export function haversineMiles(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusMiles = 3958.7613;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMiles * c;
}

function formatYyyyMmDd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const res = await fetchWithTimeout(url, { timeoutMs });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function getTideStations(): Promise<NoaaStation[]> {
  if (cachedStationsInMemory && cachedStationsInMemory.length > 0) {
    return cachedStationsInMemory;
  }
  const data = await fetchJsonWithTimeout<NoaaStationsResponse>(STATIONS_URL);
  const valid = (data.stations ?? []).filter(
    (s) =>
      Boolean(s.id) &&
      Boolean(s.name) &&
      typeof s.lat === 'number' &&
      typeof s.lng === 'number' &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng)
  );
  if (valid.length === 0) {
    throw new Error('No NOAA tide prediction stations returned.');
  }
  cachedStationsInMemory = valid;
  return valid;
}

function findNearestStation(
  stations: NoaaStation[],
  lat: number,
  lon: number
): { station: NoaaStation; distanceMiles: number } {
  let best = stations[0];
  let bestDist = haversineMiles(lat, lon, best.lat, best.lng);

  for (let i = 1; i < stations.length; i += 1) {
    const candidate = stations[i];
    const dist = haversineMiles(lat, lon, candidate.lat, candidate.lng);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }

  return {
    station: best,
    distanceMiles: Number(bestDist.toFixed(1)),
  };
}

/**
 * Reads the last cached NOAA tide forecast from AsyncStorage.
 */
export async function getCachedTides(): Promise<TideForecast | null> {
  try {
    const raw = await kvStore.getItem(TIDES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TideForecast;
    if (!parsed?.stationName || !Array.isArray(parsed?.predictions)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Fetches today's and tomorrow's High/Low tide predictions from the nearest
 * NOAA CO-OPS station and caches the result. Falls back to cached data when offline.
 */
export async function refreshTides(
  lat: number,
  lon: number
): Promise<RefreshTidesResult> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    const cached = await getCachedTides();
    return { forecast: cached, fromCache: true, error: 'Invalid coordinates.' };
  }
  try {
    const stations = await getTideStations();
    const { station, distanceMiles } = findNearestStation(stations, lat, lon);

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);

    const beginDate = formatYyyyMmDd(today);
    const endDate = formatYyyyMmDd(tomorrow);

    const url =
      `${PREDICTIONS_BASE_URL}?begin_date=${beginDate}&end_date=${endDate}` +
      `&station=${encodeURIComponent(station.id)}` +
      `&product=predictions&datum=MLLW&time_zone=lst_ldt&interval=hilo&units=english&format=json`;

    const payload = await fetchJsonWithTimeout<NoaaPredictionsResponse>(url);
    if (payload.error?.message) {
      throw new Error(payload.error.message);
    }

    const predictions: TidePrediction[] = (payload.predictions ?? [])
      .filter((p) => p.type === 'H' || p.type === 'L')
      .map((p) => ({
        time: p.t,
        type: p.type as TideEventType,
        heightFt: Number(parseFloat(p.v).toFixed(2)),
      }))
      .filter((p) => Number.isFinite(p.heightFt));

    if (predictions.length === 0) {
      throw new Error('No tide predictions available for this station.');
    }

    const forecast: TideForecast = {
      stationId: station.id,
      stationName: station.name,
      distanceMiles,
      predictions,
      fetchedAt: new Date().toISOString(),
    };

    await kvStore.setItem(TIDES_CACHE_KEY, JSON.stringify(forecast)).catch(() => {});
    return { forecast, fromCache: false };
  } catch (err) {
    const cached = await getCachedTides();
    const message =
      err instanceof Error ? err.message : 'Unable to reach NOAA tide service.';
    return {
      forecast: cached,
      fromCache: true,
      error: message,
    };
  }
}

interface OpenMeteoResponse {
  current?: {
    time?: string;
    temperature_2m?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    wind_speed_10m?: number[];
    wind_direction_10m?: number[];
    precipitation_probability?: number[];
  };
  daily?: {
    sunrise?: string[];
    sunset?: string[];
  };
}

function degreesToCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

function mapWmoCodeToWeather(code: number, windMph: number): WeatherCondition {
  if (code >= 51 && code <= 99) return 'Rain';
  if (code === 45 || code === 48) return 'Fog';
  if (windMph >= 18) return 'Windy';
  if (code === 3) return 'Overcast';
  if (code === 1 || code === 2) return 'Partly Cloudy';
  return 'Sunny';
}

/**
 * Reads the last cached marine weather & wind forecast from AsyncStorage.
 */
export async function getCachedForecast(): Promise<ForecastSnapshot | null> {
  try {
    const raw = await kvStore.getItem(FORECAST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ForecastSnapshot;
    if (
      typeof parsed?.airTempF !== 'number' ||
      !Array.isArray(parsed?.nextHours)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Fetches current marine weather, wind/gusts, sunrise/sunset, and next 12h hourly
 * forecast from Open-Meteo and caches it. Falls back to cached data when offline.
 */
export async function refreshForecast(
  lat: number,
  lon: number
): Promise<RefreshForecastResult> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    const cached = await getCachedForecast();
    return { forecast: cached, fromCache: true, error: 'Invalid coordinates.' };
  }
  try {
    const url =
      `${OPEN_METEO_BASE_URL}?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
      `&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation_probability` +
      `&daily=sunrise,sunset&temperature_unit=fahrenheit&wind_speed_unit=mph` +
      `&timezone=auto&forecast_days=2`;

    const data = await fetchJsonWithTimeout<OpenMeteoResponse>(url);
    const cur = data.current;
    if (!cur || typeof cur.temperature_2m !== 'number') {
      throw new Error('Marine weather data unavailable.');
    }

    const windSpeedMph = Math.round(Number(cur.wind_speed_10m ?? 0));
    const windGustsMph = Math.round(Number(cur.wind_gusts_10m ?? windSpeedMph));
    const airTempF = Math.round(Number(cur.temperature_2m));
    const windDir = degreesToCompass(Number(cur.wind_direction_10m ?? 0));
    const weather = mapWmoCodeToWeather(Number(cur.weather_code ?? 0), windSpeedMph);

    const hourlyTimes = data.hourly?.time ?? [];
    const hourlyTemps = data.hourly?.temperature_2m ?? [];
    const hourlyWinds = data.hourly?.wind_speed_10m ?? [];
    const hourlyDirs = data.hourly?.wind_direction_10m ?? [];
    const hourlyPrecip = data.hourly?.precipitation_probability ?? [];

    const currentHourPrefix = (cur.time ?? '').slice(0, 13);
    let startIdx = hourlyTimes.findIndex((t) => t.slice(0, 13) >= currentHourPrefix);
    if (startIdx < 0) startIdx = 0;

    const nextHours: HourlyForecastPoint[] = [];
    for (let i = startIdx; i < Math.min(startIdx + 12, hourlyTimes.length); i += 1) {
      nextHours.push({
        time: hourlyTimes[i],
        tempF: Math.round(Number(hourlyTemps[i] ?? airTempF)),
        windMph: Math.round(Number(hourlyWinds[i] ?? windSpeedMph)),
        windDir: degreesToCompass(Number(hourlyDirs[i] ?? 0)),
        precipProb: Math.round(Number(hourlyPrecip[i] ?? 0)),
      });
    }

    const forecast: ForecastSnapshot = {
      airTempF,
      windSpeedMph,
      windGustsMph,
      windDir,
      weather,
      sunrise: data.daily?.sunrise?.[0] ?? '',
      sunset: data.daily?.sunset?.[0] ?? '',
      nextHours,
      fetchedAt: new Date().toISOString(),
    };

    await kvStore.setItem(FORECAST_CACHE_KEY, JSON.stringify(forecast)).catch(() => {});
    return { forecast, fromCache: false };
  } catch (err) {
    const cached = await getCachedForecast();
    const message =
      err instanceof Error ? err.message : 'Unable to reach weather service.';
    return {
      forecast: cached,
      fromCache: true,
      error: message,
    };
  }
}
