import { CatchEntry, ConditionsLog, FishingSpot } from '../types/fishing';
import { kvStore } from './kvStore';
export { persistCatchPhoto } from './photoPersist';

const KEYS = {
  CATCHES: 'tideline:catches:v1',
  SPOTS: 'tideline:spots:v1',
  CONDITIONS: 'tideline:conditions:v1',
  INITIALIZED: 'tideline:initialized:v1',
} as const;

export function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface LoadedFishingData {
  catches: CatchEntry[];
  spots: FishingSpot[];
  conditions: ConditionsLog[];
}

function safeJsonParseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function loadAllFishingData(): Promise<LoadedFishingData> {
  const initialized = await kvStore.getItem(KEYS.INITIALIZED);
  if (!initialized) {
    await kvStore.multiSet([
      [KEYS.CATCHES, JSON.stringify([])],
      [KEYS.SPOTS, JSON.stringify([])],
      [KEYS.CONDITIONS, JSON.stringify([])],
      [KEYS.INITIALIZED, '1'],
    ]);
    return {
      catches: [],
      spots: [],
      conditions: [],
    };
  }

  const [catchesRaw, spotsRaw, condsRaw] = await kvStore.multiGet([
    KEYS.CATCHES,
    KEYS.SPOTS,
    KEYS.CONDITIONS,
  ]);

  return {
    catches: safeJsonParseArray<CatchEntry>(catchesRaw[1]),
    spots: safeJsonParseArray<FishingSpot>(spotsRaw[1]),
    conditions: safeJsonParseArray<ConditionsLog>(condsRaw[1]),
  };
}

export async function saveCatches(catches: CatchEntry[]): Promise<void> {
  await kvStore.setItem(KEYS.CATCHES, JSON.stringify(catches));
}

export async function saveSpots(spots: FishingSpot[]): Promise<void> {
  await kvStore.setItem(KEYS.SPOTS, JSON.stringify(spots));
}

export async function saveConditions(conditions: ConditionsLog[]): Promise<void> {
  await kvStore.setItem(KEYS.CONDITIONS, JSON.stringify(conditions));
}

export async function clearDemoData(current?: LoadedFishingData): Promise<LoadedFishingData> {
  const source = current ?? (await loadAllFishingData());
  const next: LoadedFishingData = {
    catches: source.catches.filter((c) => !c.id.startsWith('catch_demo_')),
    spots: source.spots.filter((s) => !s.id.startsWith('spot_demo_')),
    conditions: source.conditions.filter((c) => !c.id.startsWith('cond_demo_')),
  };
  await kvStore.multiSet([
    [KEYS.CATCHES, JSON.stringify(next.catches)],
    [KEYS.SPOTS, JSON.stringify(next.spots)],
    [KEYS.CONDITIONS, JSON.stringify(next.conditions)],
  ]);
  return next;
}

function escapeCsvField(value: unknown): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvExport(catches: CatchEntry[]): string {
  const headers = [
    'id',
    'caughtAt',
    'species',
    'weightLbs',
    'lengthIn',
    'lureOrBait',
    'spotName',
    'latitude',
    'longitude',
    'released',
    'tideState',
    'waterClarity',
    'waterTempF',
    'airTempF',
    'windSpeedMph',
    'windDir',
    'weather',
    'notes',
  ];

  const rows = catches.map((c) =>
    [
      c.id,
      c.caughtAt,
      c.species,
      c.weightLbs,
      c.lengthIn,
      c.lureOrBait,
      c.spotName,
      c.latitude,
      c.longitude,
      c.released,
      c.conditions.tideState,
      c.conditions.waterClarity,
      c.conditions.waterTempF,
      c.conditions.airTempF,
      c.conditions.windSpeedMph,
      c.conditions.windDir,
      c.conditions.weather,
      c.notes,
    ]
      .map(escapeCsvField)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export function buildJsonExport(data: LoadedFishingData): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'TideLine',
      version: 1,
      ...data,
    },
    null,
    2
  );
}
