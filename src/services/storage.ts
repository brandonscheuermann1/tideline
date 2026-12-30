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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidCatchEntry(value: unknown): value is CatchEntry {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (!isNonEmptyString(value.species)) return false;
  if (!isNonEmptyString(value.caughtAt) || Number.isNaN(Date.parse(value.caughtAt))) {
    return false;
  }
  if (!isPlainObject(value.conditions)) return false;
  return true;
}

function isValidFishingSpot(value: unknown): value is FishingSpot {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (!isNonEmptyString(value.name)) return false;
  if (!isNonEmptyString(value.waterType)) return false;
  if (typeof value.latitude !== 'number' || !Number.isFinite(value.latitude)) return false;
  if (typeof value.longitude !== 'number' || !Number.isFinite(value.longitude)) return false;
  if (!isNonEmptyString(value.createdAt)) return false;
  return true;
}

function isValidConditionsLog(value: unknown): value is ConditionsLog {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (!isNonEmptyString(value.tideState)) return false;
  if (!isNonEmptyString(value.waterClarity)) return false;
  if (!isNonEmptyString(value.weather)) return false;
  if (!isNonEmptyString(value.loggedAt)) return false;
  return true;
}

export async function importJsonBackup(rawJson: string): Promise<LoadedFishingData> {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error('Backup JSON is empty.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('Invalid JSON format. Please check the backup file.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Backup root must be a JSON object.');
  }

  if (parsed.app !== undefined && parsed.app !== 'TideLine') {
    throw new Error('This file does not appear to be a TideLine backup.');
  }

  const hasAnyArray =
    Array.isArray(parsed.catches) ||
    Array.isArray(parsed.spots) ||
    Array.isArray(parsed.conditions);

  if (!hasAnyArray) {
    throw new Error('Backup JSON must include a catches, spots, or conditions array.');
  }

  const rawCatches = parsed.catches ?? [];
  const rawSpots = parsed.spots ?? [];
  const rawConditions = parsed.conditions ?? [];

  if (!Array.isArray(rawCatches) || !rawCatches.every(isValidCatchEntry)) {
    throw new Error('Backup contains invalid catch entries.');
  }
  if (!Array.isArray(rawSpots) || !rawSpots.every(isValidFishingSpot)) {
    throw new Error('Backup contains invalid fishing spots.');
  }
  if (!Array.isArray(rawConditions) || !rawConditions.every(isValidConditionsLog)) {
    throw new Error('Backup contains invalid condition logs.');
  }

  const next: LoadedFishingData = {
    catches: rawCatches,
    spots: rawSpots,
    conditions: rawConditions,
  };

  await kvStore.multiSet([
    [KEYS.CATCHES, JSON.stringify(next.catches)],
    [KEYS.SPOTS, JSON.stringify(next.spots)],
    [KEYS.CONDITIONS, JSON.stringify(next.conditions)],
    [KEYS.INITIALIZED, '1'],
  ]);

  return next;
}
