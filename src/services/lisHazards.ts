import { LIS_BOUNDS, Region } from './lisContours';
import { fetchWithTimeout } from './netUtils';

export type HazardKind = 'wreck' | 'rock' | 'obstruction';

export interface LisHazard {
  id: string;
  kind: HazardKind;
  label: string;
  depthFt?: number;
  latitude: number;
  longitude: number;
}

const LIS_WRECKS_URL =
  'https://services5.arcgis.com/HDRa0B57OVrv2E1q/arcgis/rest/services/Wrecks_and_Obstructions/FeatureServer/0/query';

interface RawHazardFeature {
  attributes?: {
    OBJECTID_1?: number;
    vesselTerm?: string;
    depth?: number;
    history?: string;
    latitudeDD?: number;
    longitudeD?: number;
  };
  geometry?: {
    x?: number;
    y?: number;
  };
}

const viewportCache = new Map<string, LisHazard[]>();

function classifyHazard(vesselTerm?: string, history?: string): {
  kind: HazardKind;
  title: string;
} {
  const term = (vesselTerm ?? '').trim();
  const upperTerm = term.toUpperCase();
  const upperHist = (history ?? '').toUpperCase();

  if (
    upperHist.includes('ROCK') ||
    upperHist.includes('LEDGE') ||
    upperHist.includes('BOULDER') ||
    upperHist.includes('PINNACLE')
  ) {
    return { kind: 'rock', title: 'Rock / Ledge' };
  }

  if (
    upperTerm &&
    upperTerm !== 'UNKNOWN' &&
    upperTerm !== 'OBSTRUCTION' &&
    upperTerm !== 'NONE'
  ) {
    const formatted = term.charAt(0).toUpperCase() + term.slice(1).toLowerCase();
    return { kind: 'wreck', title: `Wreck (${formatted})` };
  }

  if (
    upperHist.includes('WRECK') ||
    upperHist.includes('BARGE') ||
    upperHist.includes('SCHOONER') ||
    upperHist.includes('TUG') ||
    upperHist.includes('VESSEL') ||
    upperHist.includes('HULL')
  ) {
    return { kind: 'wreck', title: 'Submerged Wreck' };
  }

  return { kind: 'obstruction', title: 'Obstruction' };
}

/**
 * Fetches NOAA AWOIS wrecks, rocks, and obstructions in the visible
 * Long Island Sound viewport when zoomed in.
 */
export async function fetchLisHazardsForRegion(
  region: Region,
  signal?: AbortSignal
): Promise<LisHazard[]> {
  if (
    !Number.isFinite(region.latitude) ||
    !Number.isFinite(region.longitude) ||
    !Number.isFinite(region.latitudeDelta) ||
    !Number.isFinite(region.longitudeDelta)
  ) {
    return [];
  }
  if (region.latitudeDelta > 0.25) {
    return [];
  }

  const halfLat = region.latitudeDelta * 0.6;
  const halfLon = region.longitudeDelta * 0.6;

  const minLon = Math.max(LIS_BOUNDS.southWest.longitude, region.longitude - halfLon);
  const maxLon = Math.min(LIS_BOUNDS.northEast.longitude, region.longitude + halfLon);
  const minLat = Math.max(LIS_BOUNDS.southWest.latitude, region.latitude - halfLat);
  const maxLat = Math.min(LIS_BOUNDS.northEast.latitude, region.latitude + halfLat);

  if (minLon >= maxLon || minLat >= maxLat) return [];

  const cacheKey = `${minLat.toFixed(2)},${minLon.toFixed(2)},${maxLat.toFixed(2)},${maxLon.toFixed(2)}`;
  const cached = viewportCache.get(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    geometry: `${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID_1,vesselTerm,depth,history,latitudeDD,longitudeD',
    outSR: '4326',
    resultRecordCount: '120',
    f: 'json',
  });

  try {
    const res = await fetchWithTimeout(`${LIS_WRECKS_URL}?${params.toString()}`, {
      timeoutMs: 8000,
      signal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as { features?: RawHazardFeature[] };
    const features = json?.features ?? [];

    const hazards: LisHazard[] = [];
    const seenCoords = new Set<string>();

    for (const feat of features) {
      const attr = feat.attributes;
      const lat = attr?.latitudeDD ?? feat.geometry?.y;
      const lon = attr?.longitudeD ?? feat.geometry?.x;
      if (typeof lat !== 'number' || typeof lon !== 'number') continue;

      // Deduplicate overlapping AWOIS survey records at the same coordinate
      const coordKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      if (seenCoords.has(coordKey)) continue;
      seenCoords.add(coordKey);

      const { kind, title } = classifyHazard(attr?.vesselTerm, attr?.history);
      const depthFt =
        typeof attr?.depth === 'number' && attr.depth > 0 ? attr.depth : undefined;

      hazards.push({
        id: `haz_${attr?.OBJECTID_1 ?? hazards.length}`,
        kind,
        label: depthFt ? `${title} • ${depthFt} ft` : title,
        depthFt,
        latitude: lat,
        longitude: lon,
      });
    }

    if (viewportCache.size > 40) {
      viewportCache.clear();
    }
    viewportCache.set(cacheKey, hazards);
    return hazards;
  } catch {
    return [];
  }
}
