import AsyncStorage from '@react-native-async-storage/async-storage';

const CURRENTS_CACHE_KEY = 'tideline:currents:v2';
const PREDICTIONS_BASE_URL = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';

export interface CurrentStationDef {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  bin?: string;
}

export const LIS_CURRENT_STATIONS: CurrentStationDef[] = [
  { id: 'LIS1036', name: 'Execution Rocks', latitude: 40.87325, longitude: -73.7334, bin: '1' },
  { id: 'LIS1032', name: 'Eatons Neck N', latitude: 41.00505, longitude: -73.405, bin: '1' },
  { id: 'LIS1029', name: 'Bridgeport', latitude: 41.12138, longitude: -73.18945, bin: '1' },
  { id: 'LIS1026', name: 'Stratford Pt', latitude: 41.08998, longitude: -73.10452, bin: '1' },
  { id: 'LIS1027', name: 'Stratford Shoal', latitude: 41.02297, longitude: -73.10477, bin: '1' },
  { id: 'ACT3026', name: 'Crane Neck Pt', latitude: 40.96667, longitude: -73.16667 },
  { id: 'ACT3011', name: 'Old Field Pt', latitude: 41.00383, longitude: -73.095 },
  { id: 'LIS1023', name: 'New Haven', latitude: 41.22238, longitude: -72.90932, bin: '1' },
  { id: 'LIS1018', name: 'Six Mile Reef', latitude: 41.16835, longitude: -72.4994, bin: '1' },
  { id: 'LIS1016', name: 'Cornfield Pt', latitude: 41.18945, longitude: -72.3696, bin: '1' },
  { id: 'LIS1012', name: 'Plum Gut', latitude: 41.15917, longitude: -72.2075, bin: '1' },
  { id: 'LIS1001', name: 'The Race', latitude: 41.22818, longitude: -72.06252, bin: '1' },
];

export interface CurrentPredictionEvent {
  time: string;
  type: 'flood' | 'ebb' | 'slack';
  velocityKts: number; // positive = flood, negative = ebb, 0 = slack
  floodDirDeg: number;
  ebbDirDeg: number;
}

export interface StationCurrentForecast {
  stationId: string;
  name: string;
  latitude: number;
  longitude: number;
  events: CurrentPredictionEvent[];
}

export interface CachedCurrentsBundle {
  stations: StationCurrentForecast[];
  fetchedAt: string;
}

export interface LiveCurrentVector {
  stationId: string;
  name: string;
  latitude: number;
  longitude: number;
  speedKts: number;
  directionDeg: number;
  phase: 'Flood' | 'Ebb' | 'Slack';
}

interface NoaaCpItem {
  Type?: string;
  meanFloodDir?: number;
  meanEbbDir?: number;
  Time?: string;
  Velocity_Major?: number;
}

function formatYyyyMmDd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function parseNoaaTimeMs(timeStr: string): number {
  const ms = new Date(timeStr.replace(' ', 'T')).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

async function fetchStationCurrents(
  station: CurrentStationDef,
  beginDate: string,
  endDate: string
): Promise<StationCurrentForecast | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const binParam = station.bin ? `&bin=${station.bin}` : '';
    const url =
      `${PREDICTIONS_BASE_URL}?begin_date=${beginDate}&end_date=${endDate}` +
      `&station=${encodeURIComponent(station.id)}${binParam}` +
      `&product=currents_predictions&time_zone=lst_ldt&units=english&format=json`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = (await res.json()) as {
      current_predictions?: { cp?: NoaaCpItem[] };
    };
    const cp = json?.current_predictions?.cp ?? [];
    if (cp.length === 0) return null;

    const events: CurrentPredictionEvent[] = cp
      .filter((item) => item.Time && typeof item.Velocity_Major === 'number')
      .map((item) => ({
        time: item.Time!,
        type:
          item.Type === 'flood' || item.Type === 'ebb' || item.Type === 'slack'
            ? item.Type
            : 'slack',
        velocityKts: Number(item.Velocity_Major ?? 0),
        floodDirDeg: Number(item.meanFloodDir ?? 265),
        ebbDirDeg: Number(item.meanEbbDir ?? 85),
      }));

    if (events.length === 0) return null;
    return {
      stationId: station.id,
      name: station.name,
      latitude: station.latitude,
      longitude: station.longitude,
      events,
    };
  } catch {
    return null;
  }
}

export async function getCachedCurrents(): Promise<CachedCurrentsBundle | null> {
  try {
    const raw = await AsyncStorage.getItem(CURRENTS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCurrentsBundle;
    return Array.isArray(parsed?.stations) ? parsed : null;
  } catch {
    return null;
  }
}

export async function refreshLisCurrents(): Promise<CachedCurrentsBundle | null> {
  const cached = await getCachedCurrents();
  if (cached?.fetchedAt) {
    const ageMs = Date.now() - new Date(cached.fetchedAt).getTime();
    if (ageMs < 6 * 60 * 60 * 1000 && cached.stations.length > 0) {
      return cached;
    }
  }

  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const beginDate = formatYyyyMmDd(today);
  const endDate = formatYyyyMmDd(tomorrow);

  const results = await Promise.all(
    LIS_CURRENT_STATIONS.map((s) => fetchStationCurrents(s, beginDate, endDate))
  );
  const valid = results.filter((r): r is StationCurrentForecast => r !== null);
  if (valid.length === 0) return cached;

  const bundle: CachedCurrentsBundle = {
    stations: valid,
    fetchedAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(CURRENTS_CACHE_KEY, JSON.stringify(bundle)).catch(() => {});
  return bundle;
}

export function computeLiveCurrentVectors(
  bundle: CachedCurrentsBundle | null,
  now = new Date()
): LiveCurrentVector[] {
  if (!bundle) return [];
  const nowMs = now.getTime();

  return bundle.stations.map((st) => {
    const sorted = st.events
      .map((e) => ({ ...e, ms: parseNoaaTimeMs(e.time) }))
      .filter((e) => Number.isFinite(e.ms))
      .sort((a, b) => a.ms - b.ms);

    let prev = sorted[0];
    let next = sorted[sorted.length - 1];
    for (let i = 0; i < sorted.length; i += 1) {
      if (sorted[i].ms <= nowMs) {
        prev = sorted[i];
      } else {
        next = sorted[i];
        break;
      }
    }

    let signedVel = prev?.velocityKts ?? 0;
    if (prev && next && next.ms > prev.ms) {
      const progress = Math.max(0, Math.min(1, (nowMs - prev.ms) / (next.ms - prev.ms)));
      const cosFactor = (1 - Math.cos(Math.PI * progress)) / 2;
      signedVel = prev.velocityKts + (next.velocityKts - prev.velocityKts) * cosFactor;
    }

    const absSpeed = Number(Math.abs(signedVel).toFixed(1));
    const floodDir = prev?.floodDirDeg ?? 265;
    const ebbDir = prev?.ebbDirDeg ?? 85;

    if (absSpeed < 0.15) {
      return {
        stationId: st.stationId,
        name: st.name,
        latitude: st.latitude,
        longitude: st.longitude,
        speedKts: absSpeed,
        directionDeg: signedVel >= 0 ? floodDir : ebbDir,
        phase: 'Slack',
      };
    }

    return {
      stationId: st.stationId,
      name: st.name,
      latitude: st.latitude,
      longitude: st.longitude,
      speedKts: absSpeed,
      directionDeg: signedVel > 0 ? floodDir : ebbDir,
      phase: signedVel > 0 ? 'Flood' : 'Ebb',
    };
  });
}
