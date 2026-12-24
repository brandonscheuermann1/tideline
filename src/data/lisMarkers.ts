export type LisMarkType = 'light' | 'buoy' | 'shoal';

export interface LisNavMark {
  id: string;
  name: string;
  shortLabel: string;
  type: LisMarkType;
  color: 'red' | 'green' | 'amber' | 'white';
  latitude: number;
  longitude: number;
  detail: string;
}

/**
 * Key Long Island Sound USCG Aids to Navigation, Lighthouses, and Major Shoals/Reefs.
 * Works 100% offline for map markers and crosshair identification.
 */
export const LIS_NAV_MARKS: LisNavMark[] = [
  {
    id: 'lis_stratford_shoal',
    name: 'Stratford Shoal (Middle Ground) Light',
    shortLabel: 'Stratford Shoal',
    type: 'light',
    color: 'white',
    latitude: 41.0592,
    longitude: -73.1014,
    detail: 'Fl W 5s • Middle Ground shoal',
  },
  {
    id: 'lis_buoy_11_bridgeport',
    name: 'Buoy 11 (Stratford / Bridgeport)',
    shortLabel: 'Buoy 11',
    type: 'buoy',
    color: 'green',
    latitude: 41.1195,
    longitude: -73.1842,
    detail: 'Green Can / Lighted Buoy 11',
  },
  {
    id: 'lis_penfield_reef',
    name: 'Penfield Reef Light',
    shortLabel: 'Penfield Reef',
    type: 'light',
    color: 'red',
    latitude: 41.117,
    longitude: -73.2223,
    detail: 'Fl R 6s • Rocky reef off Fairfield',
  },
  {
    id: 'lis_greens_ledge',
    name: 'Greens Ledge Light',
    shortLabel: 'Greens Ledge',
    type: 'light',
    color: 'white',
    latitude: 41.0417,
    longitude: -73.4437,
    detail: 'Fl (2) W 15s • Norwalk Islands',
  },
  {
    id: 'lis_execution_rocks',
    name: 'Execution Rocks Light',
    shortLabel: 'Execution Rocks',
    type: 'light',
    color: 'white',
    latitude: 40.8781,
    longitude: -73.7381,
    detail: 'Fl W 10s • Western Sound',
  },
  {
    id: 'lis_eatons_neck',
    name: 'Eatons Neck Light',
    shortLabel: 'Eatons Neck',
    type: 'light',
    color: 'white',
    latitude: 40.954,
    longitude: -73.3953,
    detail: 'Fl W 12s • Huntington / Northport',
  },
  {
    id: 'lis_old_field',
    name: 'Old Field Point Light',
    shortLabel: 'Old Field Pt',
    type: 'light',
    color: 'white',
    latitude: 40.9768,
    longitude: -73.1186,
    detail: 'Fl W 6s • Port Jefferson approach',
  },
  {
    id: 'lis_port_jeff_buoy_1',
    name: 'Port Jefferson Lighted Bell Buoy 1',
    shortLabel: 'PJ Bell 1',
    type: 'buoy',
    color: 'green',
    latitude: 40.9792,
    longitude: -73.0895,
    detail: 'Fl G 4s Bell • Port Jefferson entrance',
  },
  {
    id: 'lis_new_haven_sw_ledge',
    name: 'Southwest Ledge Light',
    shortLabel: 'SW Ledge',
    type: 'light',
    color: 'red',
    latitude: 41.2344,
    longitude: -72.9125,
    detail: 'Fl R 5s • New Haven Harbor',
  },
  {
    id: 'lis_charles_island',
    name: 'Charles Island / Welches Point',
    shortLabel: 'Charles Is.',
    type: 'shoal',
    color: 'amber',
    latitude: 41.1908,
    longitude: -73.0545,
    detail: 'Rocky bar & tombolo • Milford',
  },
  {
    id: 'lis_townshend_ledge',
    name: 'Townshend Ledge Gong Buoy 10A',
    shortLabel: 'Gong 10A',
    type: 'buoy',
    color: 'red',
    latitude: 41.2248,
    longitude: -72.8665,
    detail: 'Red Gong 10A • Branford / New Haven',
  },
  {
    id: 'lis_branford_reef',
    name: 'Branford Reef Light',
    shortLabel: 'Branford Reef',
    type: 'light',
    color: 'white',
    latitude: 41.2216,
    longitude: -72.8058,
    detail: 'Fl W 6s • Rock reef',
  },
  {
    id: 'lis_falkner_island',
    name: 'Falkner Island Light',
    shortLabel: 'Falkner Is.',
    type: 'light',
    color: 'white',
    latitude: 41.212,
    longitude: -72.6537,
    detail: 'Fl W 10s • Goose Island & shoals',
  },
  {
    id: 'lis_kimberly_reef',
    name: 'Kimberly Reef Lighted Bell Buoy KR',
    shortLabel: 'Kimberly Reef',
    type: 'buoy',
    color: 'red',
    latitude: 41.2015,
    longitude: -72.6285,
    detail: 'Fl (2+1) R 6s Bell • SE of Falkner',
  },
  {
    id: 'lis_six_mile_reef',
    name: 'Six Mile Reef Lighted Buoy 8C',
    shortLabel: 'Six Mile Reef',
    type: 'shoal',
    color: 'amber',
    latitude: 41.1815,
    longitude: -72.4915,
    detail: 'Major rip & reef structure',
  },
  {
    id: 'lis_long_sand_shoal',
    name: 'Long Sand Shoal West End Buoy',
    shortLabel: 'Long Sand Shoal',
    type: 'shoal',
    color: 'amber',
    latitude: 41.2422,
    longitude: -72.4045,
    detail: 'Shallow sandbar • Saybrook',
  },
  {
    id: 'lis_saybrook_outer',
    name: 'Saybrook Breakwater Light',
    shortLabel: 'Saybrook Lt',
    type: 'light',
    color: 'white',
    latitude: 41.2633,
    longitude: -72.3432,
    detail: 'Fl W 6s • Connecticut River mouth',
  },
  {
    id: 'lis_horton_point',
    name: 'Horton Point Light',
    shortLabel: 'Horton Pt',
    type: 'light',
    color: 'white',
    latitude: 41.0849,
    longitude: -72.4459,
    detail: 'Fl G 10s • Southold / North Fork',
  },
  {
    id: 'lis_orient_point',
    name: 'Orient Point Light (Coffee Pot)',
    shortLabel: 'Orient Pt',
    type: 'light',
    color: 'white',
    latitude: 41.1642,
    longitude: -72.2236,
    detail: 'Fl W 5s • Plum Gut west',
  },
  {
    id: 'lis_plum_gut',
    name: 'Plum Gut Light',
    shortLabel: 'Plum Gut',
    type: 'light',
    color: 'white',
    latitude: 41.1743,
    longitude: -72.2121,
    detail: 'Fl W 5s • Heavy current rip',
  },
  {
    id: 'lis_the_race',
    name: 'Race Rock Light',
    shortLabel: 'The Race',
    type: 'light',
    color: 'white',
    latitude: 41.2438,
    longitude: -72.0472,
    detail: 'Fl R 10s • Eastern Sound',
  },
  {
    id: 'lis_bartlett_reef',
    name: 'Bartlett Reef Lighted Bell Buoy 4',
    shortLabel: 'Bartlett Reef',
    type: 'buoy',
    color: 'red',
    latitude: 41.2747,
    longitude: -72.1422,
    detail: 'Fl R 4s Bell • Waterford / Niantic',
  },
  {
    id: 'lis_little_gull',
    name: 'Little Gull Island Light',
    shortLabel: 'Little Gull',
    type: 'light',
    color: 'white',
    latitude: 41.2064,
    longitude: -72.1066,
    detail: 'Fl (2) W 15s • The Race',
  },
  {
    id: 'lis_matinicock_pt',
    name: 'Matinicock Point Lighted Gong Buoy 21',
    shortLabel: 'Buoy 21',
    type: 'buoy',
    color: 'green',
    latitude: 40.9102,
    longitude: -73.6358,
    detail: 'Fl G 4s Gong • Hempstead Harbor',
  },
  {
    id: 'lis_lloyd_point',
    name: 'Lloyd Point Shoal Buoy 15',
    shortLabel: 'Buoy 15',
    type: 'buoy',
    color: 'green',
    latitude: 40.9598,
    longitude: -73.4922,
    detail: 'Green Lighted Buoy 15 • Huntington',
  },
  {
    id: 'lis_cable_and_anchor',
    name: 'Cable and Anchor Reef Buoy 24C',
    shortLabel: 'Buoy 24C',
    type: 'buoy',
    color: 'red',
    latitude: 41.0085,
    longitude: -73.4188,
    detail: 'Red Buoy 24C • Mid-Sound reef',
  },
];

export function findNearestNavMark(
  lat: number,
  lon: number,
  maxMiles = 0.65
): LisNavMark | null {
  let best: LisNavMark | null = null;
  let bestDistSq = Infinity;
  // Approximate miles at 41 deg N: 1 deg lat ~ 69 mi, 1 deg lon ~ 52 mi
  for (const mark of LIS_NAV_MARKS) {
    const dLat = (mark.latitude - lat) * 69;
    const dLon = (mark.longitude - lon) * 52;
    const distSq = dLat * dLat + dLon * dLon;
    if (distSq <= maxMiles * maxMiles && distSq < bestDistSq) {
      best = mark;
      bestDistSq = distSq;
    }
  }
  return best;
}
