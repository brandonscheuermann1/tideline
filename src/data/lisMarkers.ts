import rawBuoys from './lisBuoys.json';

interface Region {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export type LisMarkType = 'light' | 'buoy' | 'shoal';

export interface LisNavMark {
  id: string;
  name: string;
  shortLabel: string;
  buoyNumber?: string;
  type: LisMarkType;
  color: 'red' | 'green' | 'amber' | 'white';
  latitude: number;
  longitude: number;
}

interface RawUsCgMark {
  id: string;
  name: string;
  type: 'light' | 'buoy';
  color: 'red' | 'green' | 'amber' | 'white';
  lat: number;
  lon: number;
  num?: string;
}

const ALL_USCG_MARKS: LisNavMark[] = (rawBuoys as RawUsCgMark[]).map((m) => ({
  id: m.id,
  name: m.name,
  shortLabel: m.num ? `Buoy ${m.num}` : m.name,
  buoyNumber: m.num,
  type: m.type,
  color: m.color,
  latitude: m.lat,
  longitude: m.lon,
}));

// Keep major lighthouses visible even at Sound-wide zoom
const MAJOR_LIGHT_MARKS = ALL_USCG_MARKS.filter(
  (m) => m.type === 'light' && /Light$/i.test(m.name)
).slice(0, 45);

/**
 * Returns USCG buoys and lights inside the current map viewport (capped for 60fps rendering).
 */
export function getVisibleLisNavMarks(region: Region): LisNavMark[] {
  if (region.latitudeDelta > 0.25) {
    return MAJOR_LIGHT_MARKS;
  }

  const halfLat = region.latitudeDelta * 0.65;
  const halfLon = region.longitudeDelta * 0.65;
  const minLat = region.latitude - halfLat;
  const maxLat = region.latitude + halfLat;
  const minLon = region.longitude - halfLon;
  const maxLon = region.longitude + halfLon;

  const visible: LisNavMark[] = [];
  for (const mark of ALL_USCG_MARKS) {
    if (
      mark.latitude >= minLat &&
      mark.latitude <= maxLat &&
      mark.longitude >= minLon &&
      mark.longitude <= maxLon
    ) {
      visible.push(mark);
      if (visible.length >= 90) break;
    }
  }
  return visible;
}

export function findNearestNavMark(
  lat: number,
  lon: number,
  maxMiles = 0.65
): LisNavMark | null {
  let best: LisNavMark | null = null;
  let bestDistSq = Infinity;
  // Approximate miles at 41 deg N: 1 deg lat ~ 69 mi, 1 deg lon ~ 52 mi
  for (const mark of ALL_USCG_MARKS) {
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
