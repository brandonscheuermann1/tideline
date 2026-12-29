import { Directory, File } from 'expo-file-system';
import { LIS_BOUNDS } from './lisContours';

const EARTH_HALF_CIRCUMFERENCE_M = 20037508.342789244;

function lonToTileX(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

function latToTileY(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
      Math.pow(2, zoom)
  );
}

function tileToWebMercatorBbox(x: number, y: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const tileMeters = (2 * EARTH_HALF_CIRCUMFERENCE_M) / n;
  const minX = -EARTH_HALF_CIRCUMFERENCE_M + x * tileMeters;
  const maxX = minX + tileMeters;
  const maxY = EARTH_HALF_CIRCUMFERENCE_M - y * tileMeters;
  const minY = maxY - tileMeters;
  return { minX, minY, maxX, maxY };
}

function buildWmsTileUrl(template: string, x: number, y: number, zoom: number): string {
  const { minX, minY, maxX, maxY } = tileToWebMercatorBbox(x, y, zoom);
  return template
    .replace('{minX}', String(minX))
    .replace('{minY}', String(minY))
    .replace('{maxX}', String(maxX))
    .replace('{maxY}', String(maxY))
    .replace('{width}', '256')
    .replace('{height}', '256');
}

export interface TileDownloadJob {
  template: string;
  cacheDirUri: string;
}

export interface DownloadProgress {
  completed: number;
  total: number;
  percent: number;
}

/**
 * Checks on-device storage to see whether Long Island Sound zoom 12 tiles
 * have already been pre-downloaded into the local tile cache.
 */
export function hasPredownloadedLisTiles(bagCacheDirUri?: string): boolean {
  if (!bagCacheDirUri) return false;
  try {
    const z13Dir = new Directory(new Directory(bagCacheDirUri), '13');
    if (!z13Dir.exists) return false;
    const xDirs = z13Dir.list();
    // Full LIS z=13 download creates 35+ column directories
    return xDirs.length >= 30;
  } catch {
    return false;
  }
}

/**
 * Pre-downloads Long Island Sound map tiles (zooms 10-13 across the Sound)
 * into react-native-maps' exact `{cacheDir}/{z}/{x}/{y}` structure.
 */
export async function predownloadLisTiles(
  jobs: TileDownloadJob[],
  onProgress: (progress: DownloadProgress) => void,
  signal?: AbortSignal
): Promise<{ completed: number; total: number; failed: number }> {
  const zooms = [10, 11, 12, 13];
  const tasks: { url: string; zDir: Directory; xDir: Directory; destFile: File }[] = [];

  for (const job of jobs) {
    if (!job.cacheDirUri) continue;
    const rootDir = new Directory(job.cacheDirUri);
    for (const z of zooms) {
      // Tighten z=13 to the Sound's water band to skip inland tiles
      const minLatBound = z === 13 ? 40.86 : LIS_BOUNDS.southWest.latitude;
      const maxLatBound = z === 13 ? 41.32 : LIS_BOUNDS.northEast.latitude;
      const minLonBound = z === 13 ? -73.85 : LIS_BOUNDS.southWest.longitude;
      const maxLonBound = z === 13 ? -71.85 : LIS_BOUNDS.northEast.longitude;

      const minX = lonToTileX(minLonBound, z);
      const maxX = lonToTileX(maxLonBound, z);
      const minY = latToTileY(maxLatBound, z);
      const maxY = latToTileY(minLatBound, z);

      const zDir = new Directory(rootDir, String(z));
      for (let x = minX; x <= maxX; x += 1) {
        const xDir = new Directory(zDir, String(x));
        for (let y = minY; y <= maxY; y += 1) {
          const destFile = new File(xDir, String(y));
          if (destFile.exists) continue;
          tasks.push({
            url: buildWmsTileUrl(job.template, x, y, z),
            zDir,
            xDir,
            destFile,
          });
        }
      }
    }
  }

  const total = tasks.length;
  if (total === 0) {
    onProgress({ completed: 1, total: 1, percent: 100 });
    return { completed: 0, total: 0, failed: 0 };
  }

  let completed = 0;
  let failed = 0;
  let cursor = 0;
  const CONCURRENCY = 6;

  onProgress({ completed: 0, total, percent: 0 });

  const downloadWithTimeout = (url: string, destFile: File, timeoutMs = 6000) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      File.downloadFileAsync(url, destFile, { idempotent: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Tile download timed out')), timeoutMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  const worker = async () => {
    while (cursor < tasks.length) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const task = tasks[idx];

      try {
        if (!task.xDir.exists) {
          task.xDir.create({ intermediates: true, idempotent: true });
        }
        await downloadWithTimeout(task.url, task.destFile, 6000);
      } catch {
        failed += 1;
      } finally {
        completed += 1;
        if (completed % 5 === 0 || completed === total) {
          onProgress({
            completed,
            total,
            percent: Math.round((completed / total) * 100),
          });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  return { completed, total, failed };
}
