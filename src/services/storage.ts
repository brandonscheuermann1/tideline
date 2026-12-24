import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { CatchEntry, ConditionsLog, FishingSpot } from '../types/fishing';

const KEYS = {
  CATCHES: 'tideline:catches:v1',
  SPOTS: 'tideline:spots:v1',
  CONDITIONS: 'tideline:conditions:v1',
  INITIALIZED: 'tideline:initialized:v1',
} as const;

export function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Copies a temporary camera/gallery photo into persistent document storage
 * so catch photos remain available offline across app restarts.
 */
export async function persistCatchPhoto(tempUri: string): Promise<string> {
  try {
    const photosDir = new Directory(Paths.document, 'catch-photos');
    if (!photosDir.exists) {
      photosDir.create({ intermediates: true, idempotent: true });
    }
    const extMatch = tempUri.match(/\.(jpg|jpeg|png|heic|webp)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const destFile = new File(photosDir, `catch_${Date.now()}.${ext}`);
    const sourceFile = new File(tempUri);
    sourceFile.copy(destFile);
    return destFile.uri;
  } catch {
    return tempUri;
  }
}

const SEED_SPOTS: FishingSpot[] = [
  {
    id: 'spot_demo_1',
    name: 'North Jetty Point',
    waterType: 'Ocean / Surf',
    latitude: 40.4468,
    longitude: -73.9812,
    structure: 'Rock jetty & sandbar drop-off',
    notes: 'Best on first 2 hours of outgoing tide.',
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
  },
  {
    id: 'spot_demo_2',
    name: 'Cedar Creek Marsh',
    waterType: 'Bay / Inshore',
    latitude: 40.4615,
    longitude: -74.0124,
    structure: 'Spartina grass edge & oyster bed',
    notes: 'Topwater bite at dawn, paddle tails on high slack.',
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
];

const SEED_CATCHES: CatchEntry[] = [
  {
    id: 'catch_demo_1',
    species: 'Striped Bass',
    weightLbs: 14.5,
    lengthIn: 33,
    lureOrBait: 'Bucktail Jig',
    spotId: 'spot_demo_1',
    spotName: 'North Jetty Point',
    latitude: 40.4468,
    longitude: -73.9812,
    notes: 'Hit right along the current seam.',
    conditions: {
      tideState: 'Outgoing',
      waterClarity: 'Clear',
      waterTempF: 58,
      windSpeedMph: 9,
      windDir: 'NW',
      weather: 'Partly Cloudy',
    },
    caughtAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    released: true,
  },
  {
    id: 'catch_demo_2',
    species: 'Redfish',
    weightLbs: 7.2,
    lengthIn: 25.5,
    lureOrBait: 'Soft Plastic Paddle Tail',
    spotId: 'spot_demo_2',
    spotName: 'Cedar Creek Marsh',
    latitude: 40.4615,
    longitude: -74.0124,
    notes: 'Tailing in 2ft of water near oyster bar.',
    conditions: {
      tideState: 'Incoming',
      waterClarity: 'Stained',
      waterTempF: 64,
      windSpeedMph: 6,
      windDir: 'SE',
      weather: 'Sunny',
    },
    caughtAt: new Date(Date.now() - 86400000).toISOString(),
    released: true,
  },
];

const SEED_CONDITIONS: ConditionsLog[] = [
  {
    id: 'cond_demo_1',
    spotId: 'spot_demo_1',
    spotName: 'North Jetty Point',
    tideState: 'Outgoing',
    waterClarity: 'Clear',
    waterTempF: 58,
    airTempF: 62,
    windSpeedMph: 9,
    windDir: 'NW',
    weather: 'Partly Cloudy',
    notes: 'Clean green water, baitfish schooling near rocks.',
    loggedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
];

export interface LoadedFishingData {
  catches: CatchEntry[];
  spots: FishingSpot[];
  conditions: ConditionsLog[];
}

export async function loadAllFishingData(): Promise<LoadedFishingData> {
  const initialized = await AsyncStorage.getItem(KEYS.INITIALIZED);
  if (!initialized) {
    await AsyncStorage.multiSet([
      [KEYS.CATCHES, JSON.stringify(SEED_CATCHES)],
      [KEYS.SPOTS, JSON.stringify(SEED_SPOTS)],
      [KEYS.CONDITIONS, JSON.stringify(SEED_CONDITIONS)],
      [KEYS.INITIALIZED, '1'],
    ]);
    return {
      catches: SEED_CATCHES,
      spots: SEED_SPOTS,
      conditions: SEED_CONDITIONS,
    };
  }

  const [catchesRaw, spotsRaw, condsRaw] = await AsyncStorage.multiGet([
    KEYS.CATCHES,
    KEYS.SPOTS,
    KEYS.CONDITIONS,
  ]);

  return {
    catches: catchesRaw[1] ? JSON.parse(catchesRaw[1]) : [],
    spots: spotsRaw[1] ? JSON.parse(spotsRaw[1]) : [],
    conditions: condsRaw[1] ? JSON.parse(condsRaw[1]) : [],
  };
}

export async function saveCatches(catches: CatchEntry[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.CATCHES, JSON.stringify(catches));
}

export async function saveSpots(spots: FishingSpot[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.SPOTS, JSON.stringify(spots));
}

export async function saveConditions(conditions: ConditionsLog[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.CONDITIONS, JSON.stringify(conditions));
}

export async function clearDemoData(current?: LoadedFishingData): Promise<LoadedFishingData> {
  const source = current ?? (await loadAllFishingData());
  const next: LoadedFishingData = {
    catches: source.catches.filter((c) => !c.id.startsWith('catch_demo_')),
    spots: source.spots.filter((s) => !s.id.startsWith('spot_demo_')),
    conditions: source.conditions.filter((c) => !c.id.startsWith('cond_demo_')),
  };
  await AsyncStorage.multiSet([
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
