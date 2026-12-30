import { fetchWithTimeout } from './netUtils';

export interface Region {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export const LIS_BOUNDS = {
  southWest: { latitude: 40.78, longitude: -73.92 },
  northEast: { latitude: 41.45, longitude: -71.75 },
} as const;

export const LIS_CENTER_REGION: Region = {
  latitude: 41.12,
  longitude: -72.88,
  latitudeDelta: 0.28,
  longitudeDelta: 0.45,
};

export function isInsideLisBounds(lat: number, lon: number): boolean {
  return (
    lat >= LIS_BOUNDS.southWest.latitude &&
    lat <= LIS_BOUNDS.northEast.latitude &&
    lon >= LIS_BOUNDS.southWest.longitude &&
    lon <= LIS_BOUNDS.northEast.longitude
  );
}

export interface ContourLabel {
  id: string;
  depthFt: number;
  coordinate: { latitude: number; longitude: number };
}

export interface ContourViewportData {
  polylines: ContourPolyline[];
  labels: ContourLabel[];
}

const LIS_CONTOURS_URL =
  'https://services1.arcgis.com/FjPcSmEFuDYlIdKC/arcgis/rest/services/Bathymetric_Contours_in_Meters_for_long_Island_Sound/FeatureServer/0/query';

interface ArcGisFeature {
  attributes?: {
    OBJECTID?: number;
    DEPTH_M?: number;
  };
  geometry?: {
    paths?: number[][][];
  };
}

export interface ContourPolyline {
  id: string;
  depthM: number;
  coordinates: { latitude: number; longitude: number }[];
}

/**
 * Fetches high-resolution Long Island Sound bathymetric contour polylines
 * and depth labels (in feet) for the current map viewport from CT DEEP / NOAA.
 */
export async function fetchLisContoursForRegion(
  region: Region,
  signal?: AbortSignal
): Promise<ContourViewportData> {
  if (
    !Number.isFinite(region.latitude) ||
    !Number.isFinite(region.longitude) ||
    !Number.isFinite(region.latitudeDelta) ||
    !Number.isFinite(region.longitudeDelta)
  ) {
    return { polylines: [], labels: [] };
  }
  // Only fetch detailed contours when zoomed in enough to read them cleanly
  if (region.latitudeDelta > 0.45) {
    return { polylines: [], labels: [] };
  }

  const halfLat = region.latitudeDelta * 0.6;
  const halfLon = region.longitudeDelta * 0.6;

  const minLon = Math.max(LIS_BOUNDS.southWest.longitude, region.longitude - halfLon);
  const maxLon = Math.min(LIS_BOUNDS.northEast.longitude, region.longitude + halfLon);
  const minLat = Math.max(LIS_BOUNDS.southWest.latitude, region.latitude - halfLat);
  const maxLat = Math.min(LIS_BOUNDS.northEast.latitude, region.latitude + halfLat);

  if (minLon >= maxLon || minLat >= maxLat) {
    return { polylines: [], labels: [] };
  }

  // Keep fine curve precision when zoomed in on structure
  const maxAllowableOffset =
    region.latitudeDelta > 0.15 ? 0.00025 : region.latitudeDelta > 0.06 ? 0.00008 : 0.00004;

  const params = new URLSearchParams({
    geometry: `${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID,DEPTH_M',
    outSR: '4326',
    maxAllowableOffset: String(maxAllowableOffset),
    resultRecordCount: '750',
    f: 'json',
  });

  try {
    const res = await fetchWithTimeout(`${LIS_CONTOURS_URL}?${params.toString()}`, {
      timeoutMs: 8000,
      signal,
    });
    if (!res.ok) return { polylines: [], labels: [] };

    const json = (await res.json()) as { features?: ArcGisFeature[] };
    const features = json?.features ?? [];

    const polylines: ContourPolyline[] = [];
    const labels: ContourLabel[] = [];
    const showLabels = region.latitudeDelta <= 0.14;

    for (const feat of features) {
      const idBase = feat.attributes?.OBJECTID;
      const depthM = feat.attributes?.DEPTH_M ?? 0;
      const paths = feat.geometry?.paths ?? [];

      paths.forEach((path, idx) => {
        if (path.length < 2) return;
        const coords = path.map(([lon, lat]) => ({
          latitude: lat,
          longitude: lon,
        }));
        const id = `${idBase ?? polylines.length}_${idx}`;
        polylines.push({
          id,
          depthM,
          coordinates: coords,
        });

        if (
          showLabels &&
          labels.length < 35 &&
          depthM > 0 &&
          depthM % 3 === 0 &&
          coords.length >= 6
        ) {
          const mid = coords[Math.floor(coords.length / 2)];
          labels.push({
            id: `lbl_${id}`,
            depthFt: Math.round(depthM * 3.28084),
            coordinate: mid,
          });
        }
      });
    }

    return { polylines, labels };
  } catch {
    return { polylines: [], labels: [] };
  }
}
