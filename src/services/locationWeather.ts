import * as Location from 'expo-location';
import { WeatherCondition } from '../types/fishing';

export interface GpsFix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

/**
 * Gets current GPS coordinates from the device's GPS chip.
 * Works offline on a boat or beach without cell service.
 */
export async function getCurrentGpsFix(): Promise<{ fix?: GpsFix; error?: string }> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      return { error: 'Location permission denied. Enable GPS in Settings to tag spots.' };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 60_000,
    });

    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }).catch(() => lastKnown);

    if (!current) {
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
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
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
