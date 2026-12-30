import * as Location from 'expo-location';
import { WeatherCondition } from '../types/fishing';
import { fetchWithTimeout } from './netUtils';

export interface GpsFix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

const GPS_TIMEOUT_MS = 10_000;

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
 * Gets current GPS coordinates from the device's GPS chip.
 * Works offline on a boat or beach without cell service, and enforces a hard
 * timeout so iOS 15–18+ CoreLocation / Safari Web Geolocation never hangs.
 */
export async function getCurrentGpsFix(): Promise<{ fix?: GpsFix; error?: string }> {
  try {
    const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
    if (!servicesEnabled) {
      return { error: 'Location services are turned off. Enable Location in device Settings.' };
    }

    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      return {
        error: perm.canAskAgain === false
          ? 'Location permission denied. Enable GPS in Settings to tag spots.'
          : 'Location permission is required to tag GPS coordinates.',
      };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 60_000,
    }).catch(() => null);

    const current = await withTimeout(
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }).catch(() => lastKnown),
      GPS_TIMEOUT_MS,
      lastKnown
    );

    if (
      !current ||
      !Number.isFinite(current.coords.latitude) ||
      !Number.isFinite(current.coords.longitude)
    ) {
      return { error: 'Could not acquire GPS fix yet. Try again outdoors.' };
    }

    return {
      fix: {
        latitude: Number(current.coords.latitude.toFixed(6)),
        longitude: Number(current.coords.longitude.toFixed(6)),
        accuracy: current.coords.accuracy,
      },
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Unable to read GPS location.',
    };
  }
}

export interface LiveWeatherReading {
  airTempF: number;
  windSpeedMph: number;
  windDir: string;
  weather: WeatherCondition;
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
 * Optional online weather lookup using Open-Meteo (free, no API key).
 * Returns null gracefully when offline so manual logging always works.
 */
export async function fetchLiveWeatherIfOnline(
  latitude: number,
  longitude: number
): Promise<LiveWeatherReading | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph`;

    const res = await fetchWithTimeout(url, { timeoutMs: 5000 });
    if (!res.ok) return null;

    const json = await res.json();
    const cur = json?.current;
    if (!cur) return null;

    const windSpeedMph = Math.round(Number(cur.wind_speed_10m ?? 0));
    const airTempF = Math.round(Number(cur.temperature_2m ?? 0));
    const windDir = degreesToCompass(Number(cur.wind_direction_10m ?? 0));
    const weather = mapWmoCodeToWeather(Number(cur.weather_code ?? 0), windSpeedMph);

    return { airTempF, windSpeedMph, windDir, weather };
  } catch {
    return null;
  }
}

export function formatCoords(lat?: number, lon?: number): string {
  if (lat === undefined || lon === undefined) return 'No GPS';
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

/**
 * Computes nautical-mile distance and compass bearing from (lat1, lon1) to (lat2, lon2).
 */
export function getDistanceAndBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): { distanceNm: number; distanceMiles: number; bearingDeg: number; compass: string } {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;

  const rNm = 3440.065;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const rawNm = rNm * c;
  const distanceNm = Number(rawNm.toFixed(distanceNmPrecision(rawNm)));
  const distanceMiles = rawNm * 1.15078;

  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  const bearingDeg = Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = dirs[Math.round(bearingDeg / 22.5) % 16];

  return { distanceNm, distanceMiles, bearingDeg, compass };
}

function distanceNmPrecision(nm: number): number {
  return nm < 10 ? 1 : 0;
}
