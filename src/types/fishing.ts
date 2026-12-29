export type TideState = 'Incoming' | 'High' | 'Outgoing' | 'Low' | 'Slack';
export type WaterClarity = 'Clear' | 'Stained' | 'Murky' | 'Muddy';
export type WaterType = 'Ocean / Surf' | 'Bay / Inshore' | 'Lake / Pond' | 'River / Stream';
export type WeatherCondition = 'Sunny' | 'Partly Cloudy' | 'Overcast' | 'Windy' | 'Rain' | 'Fog';

export interface CatchConditions {
  tideState?: TideState;
  waterClarity?: WaterClarity;
  waterTempF?: number;
  airTempF?: number;
  windSpeedMph?: number;
  windDir?: string;
  weather?: WeatherCondition;
  moonPhase?: string;
}

export interface CatchEntry {
  id: string;
  species: string;
  weightLbs?: number;
  lengthIn?: number;
  lureOrBait?: string;
  spotId?: string;
  spotName?: string;
  latitude?: number;
  longitude?: number;
  photoUri?: string;
  notes?: string;
  conditions: CatchConditions;
  caughtAt: string;
  released?: boolean;
}

export type SpotCategory = 'spot' | 'rock' | 'wreck';

export interface FishingSpot {
  id: string;
  name: string;
  waterType: WaterType;
  category?: SpotCategory;
  latitude: number;
  longitude: number;
  structure?: string;
  notes?: string;
  createdAt: string;
}

export interface ConditionsLog {
  id: string;
  spotId?: string;
  spotName?: string;
  tideState: TideState;
  waterClarity: WaterClarity;
  waterTempF?: number;
  airTempF?: number;
  windSpeedMph?: number;
  windDir?: string;
  weather: WeatherCondition;
  notes?: string;
  loggedAt: string;
}

export const COMMON_SPECIES = [
  // Long Island Sound & Northeast Favorites
  'Striped Bass',
  'Bluefish',
  'Fluke (Summer Flounder)',
  'Black Sea Bass',
  'Tautog (Blackfish)',
  'Scup (Porgy)',
  'Weakfish',
  'False Albacore',
  'Atlantic Bonito',
  'Winter Flounder',
  'Spanish Mackerel',
  'Atlantic Mackerel',
  'Hickory Shad',
  'Sea Robin',
  'Cunner',
  'Smooth Dogfish',
  'Spiny Dogfish',
  'Skate',
  'Oyster Toadfish',
  'Atlantic Cod',
  'Haddock',
  'Pollock',
  // Mid-Atlantic, Southeast & Gulf Coast
  'Redfish',
  'Snook',
  'Speckled Trout',
  'Black Drum',
  'Sheepshead',
  'Pompano',
  'Tarpon',
  'Permit',
  'Bonefish',
  'Cobia',
  'King Mackerel',
  'Jack Crevalle',
  'Ladyfish',
  'Tripletail',
  'Red Snapper',
  'Mangrove Snapper',
  'Mutton Snapper',
  'Yellowtail Snapper',
  'Gag Grouper',
  'Red Grouper',
  'Black Grouper',
  'Hogfish',
  'Triggerfish',
  'Tilefish',
  'Greater Amberjack',
  'Great Barracuda',
  // Offshore Pelagic & West Coast
  'Mahi-Mahi',
  'Yellowfin Tuna',
  'Bluefin Tuna',
  'Blackfin Tuna',
  'Albacore',
  'Wahoo',
  'Sailfish',
  'White Marlin',
  'Blue Marlin',
  'Pacific Halibut',
  'California Halibut',
  'White Seabass',
  'Lingcod',
  'Rockfish',
  'Chinook Salmon',
  'Coho Salmon',
];

export const COMMON_LURES = [
  // Long Island Sound & Saltwater Go-Tos
  'Bucktail Jig',
  'Diamond Jig',
  'Topwater Plug',
  'Soft Plastic Paddle Tail',
  'Epoxy Jig',
  'Tube & Worm',
  'Live Bunker (Menhaden)',
  'Live Eel',
  'Clam / Squid',
  'Green / Asian Crab',
  'Sandworm',
  'Live Shrimp',
  'Live Mullet',
  'Spoon',
  'Cut Bait',
];

export const TIDE_STATES: TideState[] = ['Incoming', 'High', 'Outgoing', 'Low', 'Slack'];
export const WATER_CLARITIES: WaterClarity[] = ['Clear', 'Stained', 'Murky', 'Muddy'];
export const WATER_TYPES: WaterType[] = [
  'Ocean / Surf',
  'Bay / Inshore',
  'Lake / Pond',
  'River / Stream',
];
export const WEATHER_CONDITIONS: WeatherCondition[] = [
  'Sunny',
  'Partly Cloudy',
  'Overcast',
  'Windy',
  'Rain',
  'Fog',
];
