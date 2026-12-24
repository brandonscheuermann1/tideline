import { getCachedTides, refreshTides, TideForecast, TidePrediction } from './tides';

const BAG_IDENTIFY_URL =
  'https://gis.ngdc.noaa.gov/arcgis/rest/services/bag_bathymetry/ImageServer/identify';
const CUDEM_IDENTIFY_URL =
  'https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_tiles_mosaic_hillshade/ImageServer/identify';

// In-memory caches so panning feels instant
const depthPointCache = new Map<string, number | null>();
let cachedTideState: {
  tideOffsetFt: number | null;
  stationName?: string;
  cachedAtMs: number;
} | null = null;

function parseNoaaTimeMs(timeStr: string): number {
  const iso = timeStr.replace(' ', 'T');
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Computes the current tide height in feet (relative to MLLW) using
 * smooth cosine interpolation between the surrounding High and Low tide predictions.
 */
export function interpolateTideHeightFt(
  predictions: TidePrediction[],
  now = new Date()
): number | null {
  const events = predictions
    .map((p) => ({ ...p, ms: parseNoaaTimeMs(p.time) }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);

  if (events.length === 0) return null;

  const nowMs = now.getTime();
  let prev: (TidePrediction & { ms: number }) | null = null;
  let next: (TidePrediction & { ms: number }) | null = null;

  for (let i = 0; i < events.length; i += 1) {
    if (events[i].ms <= nowMs) {
      prev = events[i];
    } else {
      next = events[i];
      break;
    }
  }

  if (prev && next) {
    const span = next.ms - prev.ms;
    if (span <= 0) return prev.heightFt;
    const progress = Math.max(0, Math.min(1, (nowMs - prev.ms) / span));
    const cosineFactor = (1 - Math.cos(Math.PI * progress)) / 2;
    return Number((prev.heightFt + (next.heightFt - prev.heightFt) * cosineFactor).toFixed(1));
  }

  if (prev) return prev.heightFt;
  if (next) return next.heightFt;
  return null;
}

async function queryIdentifyElevationMeters(
  baseUrl: string,
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<number | null> {
  const params = new URLSearchParams({
    geometry: `${lon.toFixed(6)},${lat.toFixed(6)}`,
    geometryType: 'esriGeometryPoint',
    returnGeometry: 'false',
    returnCatalogItems: 'false',
    f: 'json',
  });

  const res = await fetch(`${baseUrl}?${params.toString()}`, { signal });
  if (!res.ok) return null;

  const json = (await res.json()) as { value?: string };
  if (!json?.value || json.value === 'NoData') return null;

  const num = parseFloat(json.value);
  return Number.isFinite(num) ? num : null;
}

export interface CrosshairDepthReading {
  isLand: boolean;
  chartedDepthFt?: number;
  tideOffsetFt?: number | null;
  actualDepthFt?: number;
  stationName?: string;
}

async function getCachedOrFreshTideOffset(
  lat: number,
  lon: number
): Promise<{ tideOffsetFt: number | null; stationName?: string }> {
  if (cachedTideState && Date.now() - cachedTideState.cachedAtMs < 5 * 60 * 1000) {
    return {
      tideOffsetFt: cachedTideState.tideOffsetFt,
      stationName: cachedTideState.stationName,
    };
  }

  let tideForecast: TideForecast | null = await getCachedTides();
  if (!tideForecast) {
    const res = await refreshTides(lat, lon);
    tideForecast = res.forecast;
  }

  const tideOffsetFt = tideForecast
    ? interpolateTideHeightFt(tideForecast.predictions)
    : null;

  cachedTideState = {
    tideOffsetFt,
    stationName: tideForecast?.stationName,
    cachedAtMs: Date.now(),
  };

  return {
    tideOffsetFt,
    stationName: tideForecast?.stationName,
  };
}

/**
 * Queries the charted seafloor depth (MLLW) at (lat, lon) using NOAA BAG
 * with CUDEM fallback in parallel, and adjusts it by the current NOAA tide height.
 */
export async function fetchTideAdjustedDepth(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<CrosshairDepthReading | null> {
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  let elevMeters: number | null | undefined = depthPointCache.get(cacheKey);

  if (elevMeters === undefined) {
    // Query BAG and CUDEM in parallel so nearshore fallback adds zero extra wait
    const [bagMeters, cudemMeters] = await Promise.all([
      queryIdentifyElevationMeters(BAG_IDENTIFY_URL, lat, lon, signal).catch(() => null),
      queryIdentifyElevationMeters(CUDEM_IDENTIFY_URL, lat, lon, signal).catch(() => null),
    ]);
    elevMeters = bagMeters !== null ? bagMeters : cudemMeters;
    if (!signal?.aborted) {
      if (depthPointCache.size > 400) {
        depthPointCache.clear();
      }
      depthPointCache.set(cacheKey, elevMeters);
    }
  }

  if (elevMeters === null) return null;

  if (elevMeters >= 0) {
    return { isLand: true };
  }

  const chartedDepthFt = Number((Math.abs(elevMeters) * 3.28084).toFixed(1));
  const { tideOffsetFt, stationName } = await getCachedOrFreshTideOffset(lat, lon);

  const actualDepthFt =
    tideOffsetFt !== null
      ? Number(Math.max(0, chartedDepthFt + tideOffsetFt).toFixed(1))
      : chartedDepthFt;

  return {
    isLand: false,
    chartedDepthFt,
    tideOffsetFt,
    actualDepthFt,
    stationName,
  };
}
