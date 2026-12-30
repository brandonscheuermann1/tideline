import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChipSelector } from '../../components/ChipSelector';
import { useFishing } from '../../context/FishingContext';
import {
  findNearestNavMark,
  getVisibleLisNavMarks,
  LisNavMark,
} from '../../data/lisMarkers';
import {
  computeLiveCurrentVectors,
  LiveCurrentVector,
  refreshLisCurrents,
} from '../../services/currents';
import {
  CrosshairDepthReading,
  fetchTideAdjustedDepth,
} from '../../services/depthLookup';
import {
  ContourPolyline,
  fetchLisContoursForRegion,
  isInsideLisBounds,
  LIS_BOUNDS,
  LIS_CENTER_REGION,
  Region,
} from '../../services/lisContours';
import { fetchLisHazardsForRegion, LisHazard } from '../../services/lisHazards';
import { formatCoords, getDistanceAndBearing } from '../../services/locationWeather';
import { Colors } from '../../theme/colors';
import {
  CatchEntry,
  FishingSpot,
  SpotCategory,
  WATER_TYPES,
  WaterType,
} from '../../types/fishing';

const NOAA_BAG_RELIEF_URL =
  'https://gis.ngdc.noaa.gov/arcgis/rest/services/bag_bathymetry/ImageServer/exportImage?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size=256,256&' +
  'format=png32&transparent=true&renderingRule=%7B%22rasterFunction%22%3A%22ColorHillshadeBAG%22%7D&f=image';
const NOAA_MCS_BUOYS_HAZARDS_URL =
  'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/ENCOnline/MapServer/exts/MaritimeChartService/MapServer/export?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size=256,256&' +
  'layers=show:3,4,6,7,10&format=png32&transparent=true&f=image';

type ChartMode = 'ocean' | 'hybrid' | 'standard';

function tileToMercatorBbox(x: number, y: number, z: number) {
  const originShift = 20037508.342789244;
  const n = Math.pow(2, z);
  const tileSize = (2 * originShift) / n;
  const minX = -originShift + x * tileSize;
  const maxX = -originShift + (x + 1) * tileSize;
  const maxY = originShift - y * tileSize;
  const minY = originShift - (y + 1) * tileSize;
  return { minX, minY, maxX, maxY };
}

function formatMeasureReadout(
  pinA: { latitude: number; longitude: number },
  pinB: { latitude: number; longitude: number }
): string {
  const { distanceMiles } = getDistanceAndBearing(
    pinA.latitude,
    pinA.longitude,
    pinB.latitude,
    pinB.longitude
  );
  if (!Number.isFinite(distanceMiles)) return '0 ft';
  if (distanceMiles < 0.1) {
    return `${Math.round(distanceMiles * 5280)} ft`;
  }
  const roundedMiles = Number(distanceMiles.toFixed(distanceMiles < 1 ? 2 : 1));
  return `${roundedMiles} mi`;
}

function isValidCoord(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon)
  );
}

function getGeolocationErrorMessage(err?: GeolocationPositionError | null): string {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return 'GPS requires HTTPS on mobile browsers.';
  }
  if (!err) {
    return 'Allow browser location access to use GPS features.';
  }
  if (err.code === 1) {
    return 'Location permission denied. Enable Location in browser or iOS Settings.';
  }
  if (err.code === 2) {
    return 'GPS position unavailable. Move to an open area and try again.';
  }
  if (err.code === 3) {
    return 'GPS request timed out. Try again.';
  }
  return 'Allow browser location access to use GPS features.';
}

function showWebNotice(title: string, message: string) {
  if (typeof window !== 'undefined' && typeof window.alert === 'function') {
    window.alert(`${title}\n\n${message}`);
  }
}

function confirmWebAction(message: string): boolean {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm(message);
  }
  return true;
}

export default function SpotsWebScreen() {
  const {
    spots,
    catches,
    addSpot,
    renameSpot,
    updateSpot,
    deleteSpot,
    setPreselectedSpotId,
  } = useFishing();

  const { width } = useWindowDimensions();
  const isCompactScreen = width < 400;
  const insets = useSafeAreaInsets();

  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [chartMode, setChartMode] = useState<ChartMode>('ocean');
  const [contours, setContours] = useState<ContourPolyline[]>([]);
  const [hazards, setHazards] = useState<LisHazard[]>([]);
  const [visibleNavMarks, setVisibleNavMarks] = useState<LisNavMark[]>(() =>
    getVisibleLisNavMarks(LIS_CENTER_REGION)
  );
  const [modalVisible, setModalVisible] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [wakeLockUnsupported, setWakeLockUnsupported] = useState(false);
  const [userLocation, setUserLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [heading, setHeading] = useState<number>(0);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<import('leaflet').Map | null>(null);
  const tileLayersRef = useRef<import('leaflet').Layer[]>([]);
  const contoursLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const hazardsLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const buoysLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const currentsLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const driftLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const pinsLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const boatLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const measureLayerRef = useRef<import('leaflet').LayerGroup | null>(null);

  const currentRegionRef = useRef<Region>(LIS_CENTER_REGION);
  const hasAutoCenteredRef = useRef(false);
  const contourAbortRef = useRef<AbortController | null>(null);
  const contourDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hazardAbortRef = useRef<AbortController | null>(null);
  const depthAbortRef = useRef<AbortController | null>(null);
  const lastLiveDepthFetchMsRef = useRef<number>(0);
  const crosshairHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isCrosshairActiveRef = useRef(false);

  const [crosshairVisible, setCrosshairVisible] = useState(false);
  const [depthLoading, setDepthLoading] = useState(false);
  const [depthReading, setDepthReading] = useState<CrosshairDepthReading | null>(null);
  const [nearestPinLabel, setNearestPinLabel] = useState<string | null>(null);

  const [editingSpotId, setEditingSpotId] = useState<string | null>(null);
  const [editingSpotName, setEditingSpotName] = useState('');
  const [editingSpotCategory, setEditingSpotCategory] = useState<SpotCategory>('spot');
  const [selectedCatch, setSelectedCatch] = useState<CatchEntry | null>(null);

  // Follow-Boat, Speed, Drift Track & Layer Filters
  const [followBoat, setFollowBoat] = useState(false);
  const followBoatRef = useRef(false);
  const isMovingRef = useRef(false);
  const [speedKts, setSpeedKts] = useState<number>(0);
  const [recordingDrift, setRecordingDrift] = useState(false);
  const recordingDriftRef = useRef(false);
  const [driftPoints, setDriftPoints] = useState<{ latitude: number; longitude: number }[]>([]);
  const [showLayerMenu, setShowLayerMenu] = useState(false);
  const [showContoursLayer, setShowContoursLayer] = useState(true);
  const [showBuoysLayer, setShowBuoysLayer] = useState(true);
  const [showHazardsLayer, setShowHazardsLayer] = useState(true);
  const [showCurrentsLayer, setShowCurrentsLayer] = useState(true);
  const [currentVectors, setCurrentVectors] = useState<LiveCurrentVector[]>([]);

  // Measure Distance
  const [measureActive, setMeasureActive] = useState(false);
  const measureActiveRef = useRef(false);
  const [measurePinA, setMeasurePinA] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [measurePinB, setMeasurePinB] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const measurePinsRef = useRef<{
    a: { latitude: number; longitude: number } | null;
    b: { latitude: number; longitude: number } | null;
  }>({ a: null, b: null });

  // Add spot form state
  const [spotName, setSpotName] = useState('');
  const [waterType, setWaterType] = useState<WaterType>('Ocean / Surf');
  const [structure, setStructure] = useState('');
  const [notes, setNotes] = useState('');
  const [pinCoords, setPinCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);

  useEffect(() => {
    followBoatRef.current = followBoat;
  }, [followBoat]);

  useEffect(() => {
    recordingDriftRef.current = recordingDrift;
  }, [recordingDrift]);

  // Keep screen awake during drift recording on mobile web (with fallback notice on iOS <16.4 / unsupported browsers)
  useEffect(() => {
    if (!recordingDrift) {
      setWakeLockUnsupported(false);
      return;
    }
    if (typeof navigator === 'undefined') {
      setWakeLockUnsupported(true);
      return;
    }
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      setWakeLockUnsupported(true);
      return;
    }

    let sentinel: { release: () => Promise<void> } | null = null;
    let active = true;

    const acquire = async () => {
      try {
        if (active && nav.wakeLock) {
          sentinel = await nav.wakeLock.request('screen');
          if (active) setWakeLockUnsupported(false);
        }
      } catch {
        if (active && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
          setWakeLockUnsupported(true);
        }
      }
    };

    acquire();

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && active && !sentinel) {
        acquire();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      active = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      sentinel?.release().catch(() => {});
    };
  }, [recordingDrift]);

  useEffect(() => {
    measureActiveRef.current = measureActive;
  }, [measureActive]);

  useEffect(() => {
    measurePinsRef.current = { a: measurePinA, b: measurePinB };
  }, [measurePinA, measurePinB]);

  const initialRegion = useMemo(() => {
    if (userLocation && isInsideLisBounds(userLocation.latitude, userLocation.longitude)) {
      return {
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      };
    }
    return LIS_CENTER_REGION;
  }, [userLocation]);

  const catchCountBySpot = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of catches) {
      if (c.spotId) {
        counts[c.spotId] = (counts[c.spotId] || 0) + 1;
      }
    }
    return counts;
  }, [catches]);

  // Inject Leaflet CSS and scoped dark theme overrides on web
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('leaflet-css-cdn')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css-cdn';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('tideline-leaflet-theme-css')) {
      const style = document.createElement('style');
      style.id = 'tideline-leaflet-theme-css';
      style.textContent = `
        .tideline-leaflet-map .leaflet-control-attribution {
          background: rgba(9, 21, 33, 0.84);
          color: #9CB4C9;
          border: 1px solid rgba(37, 66, 94, 0.8);
          border-radius: 999px;
          padding: 2px 8px;
          margin: 0 16px 2px 0;
          font-size: 10px;
          line-height: 1.2;
          box-shadow: none;
          backdrop-filter: blur(6px);
          max-width: calc(100vw - 32px);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .tideline-leaflet-map .leaflet-control-attribution a {
          color: #9CB4C9;
          text-decoration: none;
        }
        .tideline-leaflet-map .leaflet-control-attribution a:hover {
          color: #F4F8FB;
          text-decoration: underline;
        }
        .tideline-leaflet-map .leaflet-bottom.leaflet-left .leaflet-control-scale {
          margin: 0 0 64px 16px;
        }
        .tideline-leaflet-map .leaflet-control-scale-line {
          background: rgba(9, 21, 33, 0.92);
          color: #F4F8FB;
          border: 1px solid #25425E;
          border-radius: 999px;
          padding: 4px 10px;
          font-size: 11px;
          font-weight: 700;
          line-height: 1.15;
          letter-spacing: 0.2px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
          backdrop-filter: blur(6px);
          text-align: center;
        }
        @media (max-width: 399px) {
          .tideline-leaflet-map .leaflet-control-attribution {
            margin: 0 10px 2px 0;
            max-width: calc(100vw - 20px);
          }
          .tideline-leaflet-map .leaflet-bottom.leaflet-left .leaflet-control-scale {
            margin: 0 0 58px 10px;
          }
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // Live currents refresh
  useEffect(() => {
    let active = true;
    const loadCurrents = async () => {
      const bundle = await refreshLisCurrents().catch(() => null);
      if (active && bundle) {
        setCurrentVectors(computeLiveCurrentVectors(bundle));
      }
    };
    loadCurrents();
    const interval = setInterval(loadCurrents, 120_000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Browser GPS watch
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(getGeolocationErrorMessage(null));
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!isValidCoord(pos.coords.latitude, pos.coords.longitude)) return;
        const nextCoord = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        setGpsError(null);
        setUserLocation(nextCoord);

        const mph =
          typeof pos.coords.speed === 'number' &&
          Number.isFinite(pos.coords.speed) &&
          pos.coords.speed >= 0
            ? Number((pos.coords.speed * 2.23694).toFixed(1))
            : 0;
        setSpeedKts(mph);

        const moving =
          typeof pos.coords.speed === 'number' &&
          Number.isFinite(pos.coords.speed) &&
          pos.coords.speed > 1.2;
        isMovingRef.current = moving;
        if (
          typeof pos.coords.heading === 'number' &&
          Number.isFinite(pos.coords.heading) &&
          pos.coords.heading >= 0
        ) {
          setHeading(pos.coords.heading);
        }

        if (followBoatRef.current && leafletMapRef.current) {
          leafletMapRef.current.panTo([nextCoord.latitude, nextCoord.longitude], {
            animate: true,
            duration: 0.4,
          });
        }

        if (recordingDriftRef.current) {
          setDriftPoints((prev) => {
            const last = prev[prev.length - 1];
            if (last) {
              const dLat = Math.abs(nextCoord.latitude - last.latitude);
              const dLon = Math.abs(nextCoord.longitude - last.longitude);
              if (dLat < 0.000045 && dLon < 0.000045) return prev;
            }
            return [...prev.slice(-400), nextCoord];
          });
        }
      },
      (err) => {
        setGpsError(getGeolocationErrorMessage(err));
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      if (crosshairHideTimerRef.current) clearTimeout(crosshairHideTimerRef.current);
      if (contourDebounceRef.current) clearTimeout(contourDebounceRef.current);
      contourAbortRef.current?.abort();
      hazardAbortRef.current?.abort();
      depthAbortRef.current?.abort();
    };
  }, []);

  // Auto-center once on userLocation if inside LIS
  useEffect(() => {
    if (
      mapReady &&
      leafletMapRef.current &&
      userLocation &&
      !hasAutoCenteredRef.current &&
      isInsideLisBounds(userLocation.latitude, userLocation.longitude)
    ) {
      hasAutoCenteredRef.current = true;
      leafletMapRef.current.setView([userLocation.latitude, userLocation.longitude], 13, {
        animate: false,
      });
    }
  }, [mapReady, userLocation]);

  const fadeInCrosshair = () => {
    if (isCrosshairActiveRef.current) return;
    isCrosshairActiveRef.current = true;
    setCrosshairVisible(true);
  };

  const fadeOutCrosshair = () => {
    isCrosshairActiveRef.current = false;
    setCrosshairVisible(false);
  };

  const findHoveredPinLabel = (
    reg: Region,
    currentHazards: LisHazard[]
  ): string | null => {
    const hoverMiles = Math.min(0.45, Math.max(0.05, reg.latitudeDelta * 2.2));
    const maxSq = hoverMiles * hoverMiles;

    let bestLabel: string | null = null;
    let bestSq = Infinity;

    for (const spot of spots) {
      if (!isValidCoord(spot.latitude, spot.longitude)) continue;
      const dLat = (spot.latitude - reg.latitude) * 69;
      const dLon = (spot.longitude - reg.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = spot.name;
      }
    }

    for (const c of catches) {
      if (
        typeof c.latitude !== 'number' ||
        typeof c.longitude !== 'number' ||
        !isValidCoord(c.latitude, c.longitude)
      ) {
        continue;
      }
      const dLat = (c.latitude - reg.latitude) * 69;
      const dLon = (c.longitude - reg.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = c.species;
      }
    }

    const navMark = findNearestNavMark(reg.latitude, reg.longitude, hoverMiles);
    if (navMark) {
      const dLat = (navMark.latitude - reg.latitude) * 69;
      const dLon = (navMark.longitude - reg.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq < bestSq) {
        bestSq = sq;
        bestLabel = navMark.name;
      }
    }

    for (const haz of currentHazards) {
      const dLat = (haz.latitude - reg.latitude) * 69;
      const dLon = (haz.longitude - reg.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = haz.label;
      }
    }

    return bestLabel;
  };

  // Keep latest spots/catches/hazards accessible inside Leaflet event callbacks
  const hoverDataRef = useRef({ spots, catches, hazards });
  useEffect(() => {
    hoverDataRef.current = { spots, catches, hazards };
  }, [spots, catches, hazards]);

  const computeHoverLabelRef = useRef<(reg: Region) => string | null>(() => null);
  computeHoverLabelRef.current = (reg: Region) =>
    findHoveredPinLabel(reg, hoverDataRef.current.hazards);

  const queryDepthAtCenter = (reg: Region, scheduleHide: boolean) => {
    setNearestPinLabel(computeHoverLabelRef.current(reg));

    depthAbortRef.current?.abort();
    const controller = new AbortController();
    depthAbortRef.current = controller;
    if (!depthReading) {
      setDepthLoading(true);
    }

    fetchTideAdjustedDepth(reg.latitude, reg.longitude, controller.signal)
      .then((reading) => {
        if (!controller.signal.aborted) {
          if (reading) setDepthReading(reading);
          setDepthLoading(false);
          if (scheduleHide) {
            if (crosshairHideTimerRef.current) {
              clearTimeout(crosshairHideTimerRef.current);
            }
            crosshairHideTimerRef.current = setTimeout(() => {
              fadeOutCrosshair();
            }, 3000);
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDepthLoading(false);
        }
      });
  };

  const loadContoursForViewport = (reg: Region, mode: ChartMode) => {
    if (mode === 'ocean' || mode === 'hybrid') {
      setVisibleNavMarks(getVisibleLisNavMarks(reg));
      hazardAbortRef.current?.abort();
      const hazCtrl = new AbortController();
      hazardAbortRef.current = hazCtrl;
      fetchLisHazardsForRegion(reg, hazCtrl.signal)
        .then((items) => {
          if (!hazCtrl.signal.aborted) {
            setHazards(items);
          }
        })
        .catch(() => {});
    } else {
      setVisibleNavMarks([]);
      setHazards([]);
    }

    if (mode !== 'ocean') {
      setContours([]);
      return;
    }
    contourAbortRef.current?.abort();
    const controller = new AbortController();
    contourAbortRef.current = controller;
    fetchLisContoursForRegion(reg, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setContours(data.polylines);
        }
      })
      .catch(() => {});
  };

  const chartModeRef = useRef<ChartMode>(chartMode);
  useEffect(() => {
    chartModeRef.current = chartMode;
  }, [chartMode]);

  const scheduleContoursForViewport = (reg: Region) => {
    if (contourDebounceRef.current) {
      clearTimeout(contourDebounceRef.current);
    }
    contourDebounceRef.current = setTimeout(() => {
      loadContoursForViewport(reg, chartModeRef.current);
    }, 280);
  };

  // Initialize Leaflet map
  useEffect(() => {
    if (viewMode !== 'map' || !mapContainerRef.current) return;
    if (leafletMapRef.current) return;

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let orientationTimer: ReturnType<typeof setTimeout> | null = null;
    const containerEl = mapContainerRef.current;

    const handleInvalidateSize = () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.invalidateSize({ pan: false });
      }
    };

    const handleOrientationChange = () => {
      if (orientationTimer) clearTimeout(orientationTimer);
      orientationTimer = setTimeout(handleInvalidateSize, 180);
    };

    import('leaflet').then((L) => {
      if (cancelled || !mapContainerRef.current) return;

      const startReg = currentRegionRef.current ?? LIS_CENTER_REGION;
      const bounds = L.latLngBounds(
        [LIS_BOUNDS.southWest.latitude, LIS_BOUNDS.southWest.longitude],
        [LIS_BOUNDS.northEast.latitude, LIS_BOUNDS.northEast.longitude]
      );

      const map = L.map(mapContainerRef.current, {
        center: [startReg.latitude, startReg.longitude],
        zoom: 11,
        minZoom: 9,
        maxBounds: bounds,
        maxBoundsViscosity: 0.7,
        zoomControl: false,
        preferCanvas: true,
        tap: false,
      } as import('leaflet').MapOptions & { tap?: boolean });

      L.control
        .scale({ imperial: true, metric: false, position: 'bottomleft' })
        .addTo(map);

      const contoursGroup = L.layerGroup().addTo(map);
      const hazardsGroup = L.layerGroup().addTo(map);
      const buoysGroup = L.layerGroup().addTo(map);
      const currentsGroup = L.layerGroup().addTo(map);
      const driftGroup = L.layerGroup().addTo(map);
      const pinsGroup = L.layerGroup().addTo(map);
      const boatGroup = L.layerGroup().addTo(map);
      const measureGroup = L.layerGroup().addTo(map);

      const getMapRegion = (): Region => {
        const c = map.getCenter();
        const b = map.getBounds();
        return {
          latitude: Number.isFinite(c.lat) ? c.lat : LIS_CENTER_REGION.latitude,
          longitude: Number.isFinite(c.lng) ? c.lng : LIS_CENTER_REGION.longitude,
          latitudeDelta: Math.max(0.002, b.getNorth() - b.getSouth()),
          longitudeDelta: Math.max(0.002, b.getEast() - b.getWest()),
        };
      };

      map.on('movestart zoomstart', () => {
        if (followBoatRef.current) {
          setFollowBoat(false);
        }
        if (crosshairHideTimerRef.current) {
          clearTimeout(crosshairHideTimerRef.current);
        }
        fadeInCrosshair();
      });

      map.on('move', () => {
        const nextReg = getMapRegion();
        currentRegionRef.current = nextReg;
        if (!isCrosshairActiveRef.current) return;
        setNearestPinLabel(computeHoverLabelRef.current(nextReg));
        const now = Date.now();
        if (now - lastLiveDepthFetchMsRef.current >= 250) {
          lastLiveDepthFetchMsRef.current = now;
          queryDepthAtCenter(nextReg, false);
        }
      });

      map.on('moveend zoomend', () => {
        const nextReg = getMapRegion();
        currentRegionRef.current = nextReg;
        scheduleContoursForViewport(nextReg);
        if (isCrosshairActiveRef.current) {
          lastLiveDepthFetchMsRef.current = Date.now();
          queryDepthAtCenter(nextReg, true);
        }
      });

      map.on('click', (e: import('leaflet').LeafletMouseEvent) => {
        if (!measureActiveRef.current) return;
        const { a, b } = measurePinsRef.current;
        if (!a || !b) return;
        if (!isValidCoord(e.latlng.lat, e.latlng.lng)) return;
        const tap = { latitude: e.latlng.lat, longitude: e.latlng.lng };
        const dA = Math.pow(tap.latitude - a.latitude, 2) + Math.pow(tap.longitude - a.longitude, 2);
        const dB = Math.pow(tap.latitude - b.latitude, 2) + Math.pow(tap.longitude - b.longitude, 2);
        if (dA <= dB) {
          setMeasurePinA(tap);
        } else {
          setMeasurePinB(tap);
        }
      });

      map.on('contextmenu', (e: import('leaflet').LeafletMouseEvent) => {
        if (measureActiveRef.current) return;
        if (!isValidCoord(e.latlng.lat, e.latlng.lng)) return;
        setPinCoords({
          latitude: Number(e.latlng.lat.toFixed(6)),
          longitude: Number(e.latlng.lng.toFixed(6)),
        });
        setModalVisible(true);
      });

      leafletMapRef.current = map;
      contoursLayerRef.current = contoursGroup;
      hazardsLayerRef.current = hazardsGroup;
      buoysLayerRef.current = buoysGroup;
      currentsLayerRef.current = currentsGroup;
      driftLayerRef.current = driftGroup;
      pinsLayerRef.current = pinsGroup;
      boatLayerRef.current = boatGroup;
      measureLayerRef.current = measureGroup;
      setMapReady(true);

      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(handleInvalidateSize);
      }
      if (typeof ResizeObserver !== 'undefined' && containerEl) {
        resizeObserver = new ResizeObserver(handleInvalidateSize);
        resizeObserver.observe(containerEl);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', handleInvalidateSize);
        window.addEventListener('orientationchange', handleOrientationChange);
        window.visualViewport?.addEventListener('resize', handleInvalidateSize);
      }

      const initialReg = getMapRegion();
      currentRegionRef.current = initialReg;
      loadContoursForViewport(initialReg, chartModeRef.current);
    });

    return () => {
      cancelled = true;
      setMapReady(false);
      if (orientationTimer) clearTimeout(orientationTimer);
      resizeObserver?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleInvalidateSize);
        window.removeEventListener('orientationchange', handleOrientationChange);
        window.visualViewport?.removeEventListener('resize', handleInvalidateSize);
      }
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        contoursLayerRef.current = null;
        hazardsLayerRef.current = null;
        buoysLayerRef.current = null;
        currentsLayerRef.current = null;
        driftLayerRef.current = null;
        pinsLayerRef.current = null;
        boatLayerRef.current = null;
        measureLayerRef.current = null;
        tileLayersRef.current = [];
      }
    };
  }, [viewMode]);

  // Reload contours & hazards when chartMode changes
  useEffect(() => {
    if (!mapReady || viewMode !== 'map') return;
    loadContoursForViewport(currentRegionRef.current ?? initialRegion, chartMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartMode, mapReady, viewMode]);

  // Sync base + NOAA chart tile layers
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map || !mapReady) return;

    import('leaflet').then((L) => {
      for (const layer of tileLayersRef.current) {
        map.removeLayer(layer);
      }
      tileLayersRef.current = [];

      const addTile = (url: string, opacity = 1, maxZoom = 19) => {
        const tl = L.tileLayer(url, {
          opacity,
          maxZoom,
          updateWhenIdle: true,
          updateWhenZooming: false,
          keepBuffer: 4,
        }).addTo(map);
        tileLayersRef.current.push(tl);
      };

      const addMercatorBboxLayer = (
        template: string,
        opacity = 1,
        maxZoom = 19,
        maxNativeZoom = 15
      ) => {
        const BboxLayer = L.TileLayer.extend({
          getTileUrl(coords: { x: number; y: number; z: number }) {
            const { minX, minY, maxX, maxY } = tileToMercatorBbox(coords.x, coords.y, coords.z);
            return template
              .replace('{minX}', String(minX))
              .replace('{minY}', String(minY))
              .replace('{maxX}', String(maxX))
              .replace('{maxY}', String(maxY));
          },
        });
        const layer = new (BboxLayer as unknown as new (
          u: string,
          o: {
            opacity: number;
            maxZoom: number;
            maxNativeZoom: number;
            tileSize: number;
            updateWhenIdle: boolean;
            updateWhenZooming: boolean;
            keepBuffer: number;
          }
        ) => import('leaflet').TileLayer)('', {
          opacity,
          maxZoom,
          maxNativeZoom,
          tileSize: 256,
          updateWhenIdle: true,
          updateWhenZooming: false,
          keepBuffer: 4,
        }).addTo(map);
        tileLayersRef.current.push(layer);
      };

      if (chartMode === 'ocean') {
        addTile(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
          1,
          19
        );
        addMercatorBboxLayer(NOAA_BAG_RELIEF_URL, 0.85, 19, 16);
      } else if (chartMode === 'hybrid') {
        addTile(
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          1,
          19
        );
        addMercatorBboxLayer(NOAA_MCS_BUOYS_HAZARDS_URL, 0.85, 19, 15);
      } else {
        addTile(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
          1,
          19
        );
      }
    });
  }, [chartMode, viewMode, mapReady]);

  // Sync crisp bathymetric contour polylines
  useEffect(() => {
    const group = contoursLayerRef.current;
    if (!group || !mapReady) return;

    import('leaflet').then((L) => {
      group.clearLayers();
      if (chartMode !== 'ocean' || !showContoursLayer) return;

      for (const line of contours) {
        const isIndexContour = line.depthM % 5 === 0;
        L.polyline(
          line.coordinates.map((pt) => [pt.latitude, pt.longitude] as [number, number]),
          {
            color: isIndexContour ? 'rgba(6, 18, 28, 0.9)' : 'rgba(10, 26, 40, 0.62)',
            weight: isIndexContour ? 1.5 : 0.9,
            interactive: false,
          }
        ).addTo(group);
      }
    });
  }, [contours, chartMode, showContoursLayer, viewMode, mapReady]);

  // Sync Hazards (Rocks / Wrecks / Obstructions)
  useEffect(() => {
    const group = hazardsLayerRef.current;
    if (!group || !mapReady) return;

    import('leaflet').then((L) => {
      group.clearLayers();
      if ((chartMode !== 'ocean' && chartMode !== 'hybrid') || !showHazardsLayer) return;

      for (const haz of hazards) {
        const isWreck = haz.kind === 'wreck';
        const isRock = haz.kind === 'rock';
        const bg = isWreck || isRock ? 'rgba(15, 25, 36, 0.88)' : 'rgba(15, 25, 36, 0.8)';
        const border = isWreck ? '#FF6B6B' : isRock ? '#FFB703' : '#94A3B8';
        const textColor = isWreck ? '#FF6B6B' : isRock ? '#FFB703' : '#CBD5E1';
        const symbol = isWreck ? '✕' : isRock ? '*' : '○';
        const fontSize = isRock ? '13px' : isWreck ? '10px' : '9px';

        const icon = L.divIcon({
          className: 'tideline-hazard-icon',
          html: `<div style="width:16px;height:16px;border-radius:8px;background:${bg};border:1px solid ${border};display:flex;align-items:center;justify-content:center;color:${textColor};font-size:${fontSize};font-weight:900;line-height:1;">${symbol}</div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        L.marker([haz.latitude, haz.longitude], { icon })
          .bindTooltip(haz.depthFt !== undefined ? `${haz.label} (${haz.depthFt} ft)` : haz.label)
          .addTo(group);
      }
    });
  }, [hazards, chartMode, showHazardsLayer, viewMode, mapReady]);

  // Sync USCG Buoys & Nav Marks
  useEffect(() => {
    const group = buoysLayerRef.current;
    if (!group || !mapReady) return;

    import('leaflet').then((L) => {
      group.clearLayers();
      if ((chartMode !== 'ocean' && chartMode !== 'hybrid') || !showBuoysLayer) return;

      for (const mark of visibleNavMarks) {
        const colorMap: Record<LisNavMark['color'], string> = {
          red: '#DC2626',
          green: '#16A34A',
          amber: '#F59E0B',
          white: '#F8FAFC',
        };
        const bg = colorMap[mark.color];

        const icon =
          mark.type === 'buoy' && mark.buoyNumber
            ? L.divIcon({
                className: 'tideline-buoy-badge',
                html: `<div style="min-width:18px;height:16px;padding:0 3px;border-radius:4px;background:${bg};border:1.2px solid #FFFFFF;display:inline-flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:9px;font-weight:900;line-height:11px;box-sizing:border-box;">${mark.buoyNumber}</div>`,
                iconSize: [22, 16],
                iconAnchor: [11, 8],
              })
            : L.divIcon({
                className: 'tideline-nav-dot',
                html: `<div style="width:11px;height:11px;border-radius:6px;background:${bg};border:1.5px solid #0A1622;box-sizing:border-box;"></div>`,
                iconSize: [11, 11],
                iconAnchor: [5.5, 5.5],
              });

        L.marker([mark.latitude, mark.longitude], { icon })
          .bindTooltip(mark.name)
          .addTo(group);
      }
    });
  }, [visibleNavMarks, chartMode, showBuoysLayer, viewMode, mapReady]);

  // Sync Live Tidal Currents
  useEffect(() => {
    const group = currentsLayerRef.current;
    if (!group || !mapReady) return;

    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !leafletMapRef.current) return;
      group.clearLayers();
      if (!showCurrentsLayer) return;

      for (const vec of currentVectors) {
        if (!isValidCoord(vec.latitude, vec.longitude)) continue;
        const speedKts = Number.isFinite(vec.speedKts) ? vec.speedKts : 0;
        const dirDeg = Number.isFinite(vec.directionDeg) ? vec.directionDeg : 0;
        const currentMph = Number((speedKts * 1.15078).toFixed(1));
        const pillBg =
          vec.phase === 'Flood'
            ? '#38BDF8'
            : vec.phase === 'Ebb'
            ? '#F59E0B'
            : '#94A3B8';

        const icon = L.divIcon({
          className: 'tideline-current-arrow',
          html: `<div style="transform:rotate(${dirDeg}deg);display:flex;flex-direction:column;align-items:center;gap:1px;">
            <div style="width:22px;height:22px;border-radius:11px;background:${pillBg};border:1.5px solid #07131D;display:flex;align-items:center;justify-content:center;color:#07131D;font-size:12px;font-weight:900;">↑</div>
            <div style="color:#FFFFFF;background:rgba(9,21,33,0.85);font-size:9px;font-weight:800;padding:0 3px;border-radius:4px;white-space:nowrap;">${currentMph} mph</div>
          </div>`,
          iconSize: [54, 38],
          iconAnchor: [27, 19],
        });

        L.marker([vec.latitude, vec.longitude], { icon })
          .bindTooltip(`${vec.name}: ${currentMph} mph ${vec.phase}`)
          .addTo(group);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentVectors, showCurrentsLayer, viewMode, mapReady]);

  // Sync Drift Track Polyline
  useEffect(() => {
    const group = driftLayerRef.current;
    if (!group || !mapReady) return;

    import('leaflet').then((L) => {
      group.clearLayers();
      if (driftPoints.length < 2) return;

      L.polyline(
        driftPoints.map((pt) => [pt.latitude, pt.longitude] as [number, number]),
        {
          color: '#38BDF8',
          weight: 3,
          dashArray: '6, 6',
          interactive: false,
        }
      ).addTo(group);
    });
  }, [driftPoints, viewMode, mapReady]);

  // Sync Saved Spots & Logged Catches
  useEffect(() => {
    const group = pinsLayerRef.current;
    if (!group || !mapReady) return;

    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !leafletMapRef.current) return;
      group.clearLayers();

      for (const spot of spots) {
        if (!isValidCoord(spot.latitude, spot.longitude)) continue;
        const cat = spot.category ?? 'spot';
        const icon =
          cat === 'spot'
            ? L.divIcon({
                className: 'tideline-spot-pin',
                html: `<div style="display:flex;flex-direction:column;align-items:center;">
                  <div style="width:18px;height:18px;border-radius:9px;background:${Colors.primary};border:2px solid #FFFFFF;box-shadow:0 2px 5px rgba(0,0,0,0.45);"></div>
                  <div style="width:2px;height:6px;background:#FFFFFF;margin-top:-1px;"></div>
                </div>`,
                iconSize: [18, 24],
                iconAnchor: [9, 23],
              })
            : L.divIcon({
                className: 'tideline-custom-pin',
                html: `<div style="width:24px;height:24px;border-radius:12px;background:#0F1924;border:2px solid ${
                  cat === 'rock' ? Colors.accent : Colors.danger
                };display:flex;align-items:center;justify-content:center;color:${
                  cat === 'rock' ? Colors.accent : Colors.danger
                };font-size:${cat === 'rock' ? '16px' : '12px'};font-weight:900;">${
                  cat === 'rock' ? '*' : '✕'
                }</div>`,
                iconSize: [24, 24],
                iconAnchor: [12, 12],
              });

        const marker = L.marker([spot.latitude, spot.longitude], { icon }).bindTooltip(
          spot.name,
          { direction: 'top' }
        );
        marker.on('click', () => {
          setEditingSpotId(spot.id);
          setEditingSpotName(spot.name);
          setEditingSpotCategory(cat);
        });
        marker.addTo(group);
      }

      for (const c of catches) {
        if (
          typeof c.latitude !== 'number' ||
          typeof c.longitude !== 'number' ||
          !isValidCoord(c.latitude, c.longitude)
        ) {
          continue;
        }
        const marker = L.circleMarker([c.latitude, c.longitude], {
          radius: 6,
          color: '#FFFFFF',
          weight: 1.5,
          fillColor: Colors.accent,
          fillOpacity: 0.95,
        }).bindTooltip(`${c.species}${c.lureOrBait ? ` • ${c.lureOrBait}` : ''}`, {
          direction: 'top',
        });
        marker.on('click', () => {
          setSelectedCatch(c);
        });
        marker.addTo(group);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [spots, catches, viewMode, mapReady]);

  // Sync Boat GPS Marker
  useEffect(() => {
    const group = boatLayerRef.current;
    if (!group || !mapReady) return;

    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !leafletMapRef.current) return;
      group.clearLayers();
      if (!userLocation || !isValidCoord(userLocation.latitude, userLocation.longitude)) return;

      const safeHeading = Number.isFinite(heading) ? heading : 0;
      const boatIcon = L.divIcon({
        className: 'tideline-boat-icon',
        html: `<div style="transform:rotate(${safeHeading}deg);width:34px;height:34px;border-radius:17px;background:rgba(46,196,182,0.22);border:1.5px solid ${Colors.primary};display:flex;align-items:center;justify-content:center;box-sizing:border-box;">
          <div style="width:13px;height:21px;background:${Colors.primary};border-radius:9px 9px 2px 2px;border:1.5px solid #FFFFFF;display:flex;align-items:flex-start;justify-content:center;box-sizing:border-box;">
            <div style="width:7px;height:6px;border-radius:1.5px;background:#07131D;margin-top:3px;"></div>
          </div>
        </div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      });

      L.marker([userLocation.latitude, userLocation.longitude], {
        icon: boatIcon,
        zIndexOffset: 500,
      }).addTo(group);
    });
    return () => {
      cancelled = true;
    };
  }, [userLocation, heading, viewMode, mapReady]);

  // Sync Measure Distance Pins with smooth real-time drag updates
  useEffect(() => {
    const group = measureLayerRef.current;
    if (!group || !mapReady) return;

    import('leaflet').then((L) => {
      group.clearLayers();
      if (!measureActive || !measurePinA || !measurePinB) return;

      let liveA = { ...measurePinA };
      let liveB = { ...measurePinB };

      const line = L.polyline(
        [
          [liveA.latitude, liveA.longitude],
          [liveB.latitude, liveB.longitude],
        ],
        { color: '#0A0F14', weight: 2.5, dashArray: '7, 5', interactive: false }
      ).addTo(group);

      const makeBubbleIcon = (text: string) =>
        L.divIcon({
          className: 'tideline-measure-pill',
          html: `<div style="background:rgba(10,15,20,0.92);color:#FFFFFF;padding:4px 9px;border-radius:9px;border:1px solid #FFFFFF;font-size:12px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;display:inline-block;">${text}</div>`,
          iconSize: [80, 26],
          iconAnchor: [40, 13],
        });

      const midMarker = L.marker(
        [(liveA.latitude + liveB.latitude) / 2, (liveA.longitude + liveB.longitude) / 2],
        {
          interactive: false,
          zIndexOffset: 700,
          icon: makeBubbleIcon(formatMeasureReadout(liveA, liveB)),
        }
      ).addTo(group);

      const updateGeometry = () => {
        line.setLatLngs([
          [liveA.latitude, liveA.longitude],
          [liveB.latitude, liveB.longitude],
        ]);
        midMarker.setLatLng([
          (liveA.latitude + liveB.latitude) / 2,
          (liveA.longitude + liveB.longitude) / 2,
        ]);
        midMarker.setIcon(makeBubbleIcon(formatMeasureReadout(liveA, liveB)));
      };

      const makePushpinIcon = (bgColor: string) =>
        L.divIcon({
          className: 'tideline-pushpin',
          html: `<div style="display:flex;flex-direction:column;align-items:center;">
            <div style="width:22px;height:22px;border-radius:11px;background:${bgColor};border:2px solid #FFFFFF;box-shadow:0 2px 4px rgba(0,0,0,0.45);display:flex;align-items:flex-start;justify-content:flex-start;padding-top:3px;padding-left:4px;box-sizing:border-box;">
              <div style="width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.65);"></div>
            </div>
            <div style="width:2.5px;height:11px;background:#CBD5E1;border-left:0.5px solid #1E293B;border-right:0.5px solid #1E293B;"></div>
            <div style="width:4px;height:4px;border-radius:2px;background:#0A0F14;margin-top:-1px;"></div>
          </div>`,
          iconSize: [22, 36],
          iconAnchor: [11, 35],
        });

      const pinMarkerA = L.marker([liveA.latitude, liveA.longitude], {
        draggable: true,
        zIndexOffset: 650,
        icon: makePushpinIcon('#EF4444'),
      }).addTo(group);

      const pinMarkerB = L.marker([liveB.latitude, liveB.longitude], {
        draggable: true,
        zIndexOffset: 660,
        icon: makePushpinIcon('#2563EB'),
      }).addTo(group);

      pinMarkerA.on('drag', () => {
        const ll = pinMarkerA.getLatLng();
        liveA = { latitude: ll.lat, longitude: ll.lng };
        updateGeometry();
      });
      pinMarkerA.on('dragend', () => {
        const ll = pinMarkerA.getLatLng();
        setMeasurePinA({ latitude: ll.lat, longitude: ll.lng });
      });

      pinMarkerB.on('drag', () => {
        const ll = pinMarkerB.getLatLng();
        liveB = { latitude: ll.lat, longitude: ll.lng };
        updateGeometry();
      });
      pinMarkerB.on('dragend', () => {
        const ll = pinMarkerB.getLatLng();
        setMeasurePinB({ latitude: ll.lat, longitude: ll.lng });
      });
    });
  }, [measureActive, measurePinA, measurePinB, viewMode, mapReady]);

  const handleToggleMeasure = () => {
    if (measureActive) {
      setMeasureActive(false);
      setMeasurePinA(null);
      setMeasurePinB(null);
      return;
    }
    const center = currentRegionRef.current ?? initialRegion;
    const offsetLon = Math.max(0.004, center.longitudeDelta * 0.18);
    setMeasurePinA({
      latitude: center.latitude,
      longitude: center.longitude - offsetLon,
    });
    setMeasurePinB({
      latitude: center.latitude,
      longitude: center.longitude + offsetLon,
    });
    setMeasureActive(true);
  };

  const requestBrowserFix = (): Promise<{
    coords: { latitude: number; longitude: number } | null;
    error: string | null;
  }> =>
    new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        resolve({ coords: null, error: getGeolocationErrorMessage(null) });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!isValidCoord(pos.coords.latitude, pos.coords.longitude)) {
            resolve({ coords: null, error: 'Received invalid GPS coordinates.' });
            return;
          }
          resolve({
            coords: {
              latitude: Number(pos.coords.latitude.toFixed(6)),
              longitude: Number(pos.coords.longitude.toFixed(6)),
            },
            error: null,
          });
        },
        (err) => resolve({ coords: null, error: getGeolocationErrorMessage(err) }),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
    });

  const handleCenterOnMe = async () => {
    if (followBoat) {
      setFollowBoat(false);
      return;
    }
    let target = userLocation;
    if (!target) {
      const result = await requestBrowserFix();
      if (!result.coords) {
        const msg = result.error ?? getGeolocationErrorMessage(null);
        setGpsError(msg);
        showWebNotice('GPS Unavailable', msg);
        return;
      }
      setGpsError(null);
      target = result.coords;
      setUserLocation(target);
    }
    setFollowBoat(true);
    leafletMapRef.current?.setView([target.latitude, target.longitude], 14, { animate: true });
  };

  const handlePinAtCrosshair = async () => {
    const target = currentRegionRef.current ?? initialRegion;
    const lat = Number(target.latitude.toFixed(6));
    const lon = Number(target.longitude.toFixed(6));
    const mark = findNearestNavMark(lat, lon, 0.55);
    const defaultName = mark ? mark.shortLabel : `Spot ${spots.length + 1}`;
    await addSpot({
      name: defaultName,
      waterType: 'Ocean / Surf',
      latitude: lat,
      longitude: lon,
    });
  };

  const handleDropGpsSpot = async () => {
    setGpsLoading(true);
    let fix = userLocation;
    let errMsg: string | null = null;
    if (!fix) {
      const result = await requestBrowserFix();
      fix = result.coords;
      errMsg = result.error;
    }
    setGpsLoading(false);
    if (!fix) {
      const msg = errMsg ?? getGeolocationErrorMessage(null);
      setGpsError(msg);
      showWebNotice('GPS Unavailable', msg);
      return;
    }
    setGpsError(null);
    setPinCoords({
      latitude: Number(fix.latitude.toFixed(6)),
      longitude: Number(fix.longitude.toFixed(6)),
    });
    setModalVisible(true);
  };

  const handleSaveSpot = async () => {
    if (!spotName.trim()) {
      showWebNotice('Spot Name Required', 'Give this fishing spot a name.');
      return;
    }
    if (!pinCoords) {
      showWebNotice('Coordinates Required', 'Tag GPS or right-click the map to pick a spot.');
      return;
    }

    await addSpot({
      name: spotName.trim(),
      waterType,
      latitude: pinCoords.latitude,
      longitude: pinCoords.longitude,
      structure: structure.trim() || undefined,
      notes: notes.trim() || undefined,
    });

    setSpotName('');
    setStructure('');
    setNotes('');
    setPinCoords(null);
    setModalVisible(false);
  };

  const handleSaveInlineRename = async () => {
    if (editingSpotId) {
      await updateSpot(editingSpotId, {
        name: editingSpotName.trim() || undefined,
        category: editingSpotCategory,
      });
      if (editingSpotName.trim()) {
        await renameSpot(editingSpotId, editingSpotName.trim());
      }
    }
    setEditingSpotId(null);
    setEditingSpotName('');
  };

  const handleLogHere = (spot: FishingSpot) => {
    setPreselectedSpotId(spot.id);
    router.push('/(tabs)');
  };

  const handleDeleteSpot = (spot: FishingSpot) => {
    if (confirmWebAction(`Delete "${spot.name}" from saved spots?`)) {
      deleteSpot(spot.id);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Toolbar */}
      <View style={[styles.toolbar, isCompactScreen && styles.toolbarCompact]}>
        <View style={styles.toggleGroup}>
          <Pressable
            onPress={() => setViewMode('map')}
            style={[
              styles.toggleBtn,
              isCompactScreen && styles.toggleBtnCompact,
              viewMode === 'map' && styles.toggleBtnActive,
            ]}
          >
            <Ionicons
              name="map"
              size={15}
              color={viewMode === 'map' ? Colors.chipActiveText : Colors.textSecondary}
            />
            <Text style={[styles.toggleText, viewMode === 'map' && styles.toggleTextActive]}>
              Map
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setViewMode('list')}
            style={[
              styles.toggleBtn,
              isCompactScreen && styles.toggleBtnCompact,
              viewMode === 'list' && styles.toggleBtnActive,
            ]}
          >
            <Ionicons
              name="list"
              size={15}
              color={viewMode === 'list' ? Colors.chipActiveText : Colors.textSecondary}
            />
            <Text style={[styles.toggleText, viewMode === 'list' && styles.toggleTextActive]}>
              Offline List
            </Text>
          </Pressable>
        </View>

        <Pressable
          onPress={handleDropGpsSpot}
          disabled={gpsLoading}
          style={({ pressed }) => [
            styles.addSpotBtn,
            isCompactScreen && styles.addSpotBtnCompact,
            pressed && styles.pressed,
          ]}
        >
          {gpsLoading ? (
            <ActivityIndicator size="small" color={Colors.chipActiveText} />
          ) : (
            <>
              <Ionicons name="navigate" size={15} color={Colors.chipActiveText} />
              <Text style={styles.addSpotText}>Pin GPS Spot</Text>
            </>
          )}
        </Pressable>
      </View>

      {viewMode === 'map' ? (
        <View style={styles.mapWrap}>
          <div
            ref={mapContainerRef}
            className="tideline-leaflet-map"
            style={{
              width: '100%',
              height: '100%',
              backgroundColor: Colors.bg,
              position: 'relative',
              zIndex: 0,
              isolation: 'isolate',
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              WebkitTouchCallout: 'none',
            }}
          />

          {/* Minimal Panning Crosshair + Smooth Fade Depth & Hover Pill */}
          <View
            style={[
              styles.crosshairOverlay,
              {
                opacity: crosshairVisible ? 1 : 0,
                transform: [{ scale: crosshairVisible ? 1 : 0.92 }],
              },
            ]}
            pointerEvents="none"
          >
            {(depthLoading ||
              nearestPinLabel ||
              (depthReading && !depthReading.isLand && Number.isFinite(depthReading.actualDepthFt))) && (
              <View style={styles.depthBadge}>
                {nearestPinLabel && (
                  <Text style={styles.depthBadgeMark} numberOfLines={1}>
                    {nearestPinLabel}
                  </Text>
                )}
                {depthReading &&
                !depthReading.isLand &&
                Number.isFinite(depthReading.actualDepthFt) ? (
                  <Text style={styles.depthBadgeMain}>
                    {depthReading.actualDepthFt} ft
                    {depthReading.tideOffsetFt !== null &&
                    depthReading.tideOffsetFt !== undefined &&
                    Number.isFinite(depthReading.tideOffsetFt)
                      ? ` (${depthReading.tideOffsetFt >= 0 ? '+' : ''}${depthReading.tideOffsetFt})`
                      : ''}
                  </Text>
                ) : depthLoading ? (
                  <Text style={styles.depthBadgeMain}>...</Text>
                ) : null}
              </View>
            )}
            <View style={styles.crosshairReticle}>
              <View style={styles.crosshairH} />
              <View style={styles.crosshairV} />
              <View style={styles.crosshairDot} />
            </View>
          </View>

          {/* Top HUD Container (prevents chart bar & speed/layer controls from overlapping on small screens) */}
          <View style={styles.topHudOverlay} pointerEvents="box-none">
            <View style={styles.chartBar}>
              {(
                [
                  { id: 'ocean', label: isCompactScreen ? 'LIS Relief' : 'LIS Relief + Contours' },
                  { id: 'hybrid', label: isCompactScreen ? 'Satellite' : 'Satellite + Buoys' },
                  { id: 'standard', label: 'Standard' },
                ] as const
              ).map((opt) => {
                const active = chartMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setChartMode(opt.id)}
                    style={[
                      styles.chartPill,
                      isCompactScreen && styles.chartPillCompact,
                      active && styles.chartPillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chartPillText,
                        isCompactScreen && styles.chartPillTextCompact,
                        active && styles.chartPillTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.hudSecondRow} pointerEvents="box-none">
              <View style={styles.hudLeftCol} pointerEvents="box-none">
                {userLocation ? (
                  <View style={styles.speedHud}>
                    <Ionicons name="speedometer-outline" size={14} color={Colors.primary} />
                    <Text style={styles.speedHudText}>
                      {(Number.isFinite(speedKts) ? speedKts : 0).toFixed(1)} mph •{' '}
                      {Number.isFinite(heading) ? Math.round(heading) : 0}°
                    </Text>
                  </View>
                ) : gpsError ? (
                  <Pressable
                    onPress={() => setGpsError(null)}
                    style={styles.gpsStatusPill}
                  >
                    <Ionicons name="location-outline" size={13} color={Colors.accent} />
                    <Text style={styles.gpsStatusText} numberOfLines={2}>
                      {gpsError}
                    </Text>
                    <Ionicons name="close" size={13} color={Colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.hudRightCol} pointerEvents="box-none">
                <Pressable
                  onPress={() => setShowLayerMenu((v) => !v)}
                  style={({ pressed }) => [
                    styles.layersToggleBtn,
                    showLayerMenu && styles.layersToggleBtnActive,
                    pressed && styles.pressed,
                  ]}
                  accessibilityLabel="Map Layers"
                >
                  <Ionicons
                    name="layers-outline"
                    size={18}
                    color={showLayerMenu ? Colors.chipActiveText : Colors.text}
                  />
                </Pressable>

                <Pressable
                  onPress={handleToggleMeasure}
                  style={({ pressed }) => [
                    styles.measureToggleBtn,
                    measureActive && styles.measureToggleBtnActive,
                    pressed && styles.pressed,
                  ]}
                  accessibilityLabel="Measure Distance"
                >
                  <Ionicons
                    name="resize-outline"
                    size={18}
                    color={measureActive ? Colors.chipActiveText : Colors.accent}
                  />
                </Pressable>

                {showLayerMenu && (
                  <View style={styles.layerMenuCard}>
                    <Text style={styles.layerMenuTitle}>Map Layers</Text>
                    {[
                      {
                        label: 'Tidal Currents',
                        active: showCurrentsLayer,
                        toggle: () => setShowCurrentsLayer((v) => !v),
                      },
                      {
                        label: 'Depth Contours',
                        active: showContoursLayer,
                        toggle: () => setShowContoursLayer((v) => !v),
                      },
                      {
                        label: 'USCG Buoys & Lights',
                        active: showBuoysLayer,
                        toggle: () => setShowBuoysLayer((v) => !v),
                      },
                      {
                        label: 'Wrecks & Rocks',
                        active: showHazardsLayer,
                        toggle: () => setShowHazardsLayer((v) => !v),
                      },
                    ].map((item) => (
                      <Pressable
                        key={item.label}
                        onPress={item.toggle}
                        style={styles.layerMenuRow}
                      >
                        <Text style={styles.layerMenuLabel}>{item.label}</Text>
                        <Ionicons
                          name={item.active ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={item.active ? Colors.primary : Colors.textMuted}
                        />
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* Bottom-Left Controls: Record Drift */}
          <View style={[styles.bottomLeftCol, isCompactScreen && styles.bottomLeftColCompact]}>
            {recordingDrift && wakeLockUnsupported && (
              <View style={styles.wakeLockNotice}>
                <Ionicons name="sunny-outline" size={12} color={Colors.accent} />
                <Text style={styles.wakeLockNoticeText}>Keep screen awake manually</Text>
              </View>
            )}
            <View style={styles.driftRow}>
              <Pressable
                onPress={() => setRecordingDrift((v) => !v)}
                style={({ pressed }) => [
                  styles.driftBtn,
                  isCompactScreen && styles.bottomBtnCompact,
                  recordingDrift && styles.driftBtnActive,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name={recordingDrift ? 'radio-button-on' : 'analytics-outline'}
                  size={15}
                  color={recordingDrift ? '#FFFFFF' : '#38BDF8'}
                />
                <Text
                  style={[
                    styles.driftBtnText,
                    recordingDrift && styles.driftBtnTextActive,
                  ]}
                >
                  {recordingDrift ? 'Recording' : 'Record Drift'}
                </Text>
              </Pressable>

              {driftPoints.length > 0 && !recordingDrift && (
                <Pressable
                  onPress={() => setDriftPoints([])}
                  style={styles.clearDriftBtn}
                  accessibilityLabel="Clear Drift"
                >
                  <Ionicons name="close" size={16} color={Colors.textSecondary} />
                </Pressable>
              )}
            </View>
          </View>

          {/* Bottom-Right Controls: Pin Spot & Center on Me */}
          <View style={[styles.mapActionsCol, isCompactScreen && styles.mapActionsColCompact]}>
            <Pressable
              onPress={handlePinAtCrosshair}
              accessibilityLabel="Pin Crosshair"
              style={({ pressed }) => [
                styles.pinHereBtn,
                isCompactScreen && styles.bottomBtnCompact,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="pin" size={18} color={Colors.chipActiveText} />
              <Text style={styles.pinHereText}>Pin Spot</Text>
            </Pressable>

            <Pressable
              onPress={handleCenterOnMe}
              accessibilityLabel="Center on Me"
              style={({ pressed }) => [
                styles.centerBtn,
                isCompactScreen && styles.bottomBtnCompact,
                followBoat && styles.centerBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name={followBoat ? 'navigate' : 'locate'}
                size={19}
                color={followBoat ? Colors.chipActiveText : Colors.primary}
              />
              <Text
                style={[
                  styles.centerBtnText,
                  followBoat && styles.centerBtnTextActive,
                ]}
              >
                {followBoat ? 'Following' : 'Center on Me'}
              </Text>
            </Pressable>
          </View>

          {/* Spot Details / Rename Modal */}
          <Modal
            visible={editingSpotId !== null}
            animationType="fade"
            transparent
            onRequestClose={() => {
              setEditingSpotId(null);
              setEditingSpotName('');
            }}
          >
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
              style={styles.renameModalOverlay}
            >
              <View style={styles.renameModalCard}>
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  bounces={false}
                  contentContainerStyle={styles.modalScrollInner}
                >
                  <View style={styles.modalHeader}>
                    <View>
                      <Text style={styles.modalTitle}>Spot Details</Text>
                      {editingSpotId && (
                        <Text style={styles.spotCountSub}>
                          {catchCountBySpot[editingSpotId] || 0} catches logged here
                        </Text>
                      )}
                    </View>
                    <Pressable
                      onPress={() => {
                        setEditingSpotId(null);
                        setEditingSpotName('');
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="close" size={22} color={Colors.textSecondary} />
                    </Pressable>
                  </View>

                  <TextInput
                    style={styles.input}
                    value={editingSpotName}
                    onChangeText={setEditingSpotName}
                    placeholder="Enter pin name..."
                    placeholderTextColor={Colors.textMuted}
                    autoFocus
                    selectTextOnFocus
                    returnKeyType="done"
                    onSubmitEditing={handleSaveInlineRename}
                  />

                  <View style={styles.pinTypeRow}>
                    {(
                      [
                        { id: 'spot', label: 'Spot', symbol: '●' },
                        { id: 'rock', label: 'Rock', symbol: '*' },
                        { id: 'wreck', label: 'Wreck', symbol: '✕' },
                      ] as const
                    ).map((opt) => {
                      const active = editingSpotCategory === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          onPress={() => setEditingSpotCategory(opt.id)}
                          style={[styles.pinTypePill, active && styles.pinTypePillActive]}
                        >
                          <Text
                            style={[styles.pinTypeText, active && styles.pinTypeTextActive]}
                          >
                            {opt.symbol} {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {editingSpotId && (
                    <Pressable
                      onPress={() => {
                        const target = spots.find((s) => s.id === editingSpotId);
                        setEditingSpotId(null);
                        setEditingSpotName('');
                        if (target) handleLogHere(target);
                      }}
                      style={styles.logCatchPinBtn}
                    >
                      <Ionicons name="add-circle" size={18} color={Colors.primary} />
                      <Text style={styles.logCatchPinText}>Log Catch Here</Text>
                    </Pressable>
                  )}

                  <View style={styles.renameBtnRow}>
                    <Pressable
                      onPress={() => {
                        const target = spots.find((s) => s.id === editingSpotId);
                        setEditingSpotId(null);
                        setEditingSpotName('');
                        if (target) handleDeleteSpot(target);
                      }}
                      style={styles.renameDeleteBtn}
                    >
                      <Ionicons name="trash-outline" size={18} color={Colors.danger} />
                      <Text style={styles.renameDeleteText}>Delete</Text>
                    </Pressable>

                    <Pressable onPress={handleSaveInlineRename} style={styles.renameSaveBtn}>
                      <Text style={styles.renameSaveText}>Save Pin</Text>
                    </Pressable>
                  </View>
                </ScrollView>
              </View>
            </KeyboardAvoidingView>
          </Modal>

          {/* Catch Details Modal */}
          <Modal
            visible={selectedCatch !== null}
            animationType="fade"
            transparent
            onRequestClose={() => setSelectedCatch(null)}
          >
            <View style={styles.renameModalOverlay}>
              <View style={styles.renameModalCard}>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  bounces={false}
                  contentContainerStyle={styles.modalScrollInner}
                >
                  <View style={styles.modalHeader}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.modalTitle}>{selectedCatch?.species}</Text>
                      <Text style={styles.spotCountSub}>
                        {selectedCatch
                          ? (() => {
                              const d = new Date(selectedCatch.caughtAt);
                              return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
                            })()
                          : ''}
                      </Text>
                    </View>
                    <Pressable onPress={() => setSelectedCatch(null)} hitSlop={8}>
                      <Ionicons name="close" size={22} color={Colors.textSecondary} />
                    </Pressable>
                  </View>

                  {selectedCatch?.lureOrBait && (
                    <Text style={styles.spotMeta}>
                      Lure / Bait: {selectedCatch.lureOrBait}
                    </Text>
                  )}
                  {(selectedCatch?.lengthIn || selectedCatch?.weightLbs) && (
                    <Text style={styles.spotMeta}>
                      Size:{' '}
                      {[
                        selectedCatch.lengthIn ? `${selectedCatch.lengthIn} in` : null,
                        selectedCatch.weightLbs ? `${selectedCatch.weightLbs} lbs` : null,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  )}
                  {selectedCatch?.spotName && (
                    <Text style={styles.spotMeta}>Spot: {selectedCatch.spotName}</Text>
                  )}
                  {selectedCatch?.notes && (
                    <Text style={styles.spotNotes}>{selectedCatch.notes}</Text>
                  )}
                </ScrollView>
              </View>
            </View>
          </Modal>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(32, insets.bottom + 16) },
          ]}
        >
          {spots.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="location-outline" size={42} color={Colors.textMuted} />
              <Text style={styles.emptyTitle}>No saved spots yet</Text>
              <Text style={styles.emptySub}>
                Tap Pin GPS Spot to save your current boat or beach coordinates offline.
              </Text>
            </View>
          ) : (
            spots.map((item) => (
              <View key={item.id} style={styles.spotCard}>
                <View style={styles.spotHeader}>
                  <Pressable
                    onPress={() => {
                      setEditingSpotId(item.id);
                      setEditingSpotName(item.name);
                      setEditingSpotCategory(item.category ?? 'spot');
                    }}
                    style={styles.spotTitleWrap}
                  >
                    <Text style={styles.spotName}>{item.name}</Text>
                    <Text style={styles.spotType}>
                      {item.waterType} • {formatCoords(item.latitude, item.longitude)}
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => handleDeleteSpot(item)} hitSlop={8}>
                    <Ionicons name="trash-outline" size={18} color={Colors.textMuted} />
                  </Pressable>
                </View>

                {item.structure && (
                  <Text style={styles.spotMeta}>Structure: {item.structure}</Text>
                )}
                {item.notes && <Text style={styles.spotNotes}>{item.notes}</Text>}

                <View style={styles.spotFooter}>
                  <Text style={styles.catchCountText}>
                    {catchCountBySpot[item.id] || 0} logged catches
                  </Text>
                  <Pressable onPress={() => handleLogHere(item)} style={styles.logHereBtn}>
                    <Ionicons name="add" size={16} color={Colors.chipActiveText} />
                    <Text style={styles.logHereText}>Log Catch Here</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* Add Spot Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View
            style={[
              styles.modalCard,
              { paddingBottom: Math.max(20, insets.bottom + 12) },
            ]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={styles.modalScrollInner}
            >
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Save Fishing Spot</Text>
                <Pressable onPress={() => setModalVisible(false)}>
                  <Ionicons name="close" size={24} color={Colors.textSecondary} />
                </Pressable>
              </View>

              {pinCoords && (
                <Text style={styles.coordsLabel}>
                  GPS: {formatCoords(pinCoords.latitude, pinCoords.longitude)}
                </Text>
              )}

              <TextInput
                style={styles.input}
                placeholder="Spot name (e.g. South Inlet Sandbar)"
                placeholderTextColor={Colors.textMuted}
                value={spotName}
                onChangeText={setSpotName}
              />

              <Text style={styles.fieldHint}>Water Type</Text>
              <ChipSelector options={WATER_TYPES} selected={waterType} onSelect={setWaterType} />

              <TextInput
                style={styles.input}
                placeholder="Structure (e.g. Reef, drop-off, dock pilings)"
                placeholderTextColor={Colors.textMuted}
                value={structure}
                onChangeText={setStructure}
              />

              <TextInput
                style={[styles.input, styles.notesInput]}
                placeholder="Notes (best tide, wind direction, hazards...)"
                placeholderTextColor={Colors.textMuted}
                value={notes}
                onChangeText={setNotes}
                multiline
              />

              <Pressable onPress={handleSaveSpot} style={styles.saveBtn}>
                <Text style={styles.saveBtnText}>Save Spot Offline</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  toolbarCompact: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  toggleGroup: {
    flexDirection: 'row',
    backgroundColor: Colors.bg,
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  toggleBtnCompact: {
    paddingHorizontal: 9,
    gap: 4,
  },
  toggleBtnActive: {
    backgroundColor: Colors.primary,
  },
  toggleText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  toggleTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '700',
  },
  addSpotBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.accent,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 18,
  },
  addSpotBtnCompact: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4,
  },
  addSpotText: {
    color: Colors.chipActiveText,
    fontSize: 13,
    fontWeight: '800',
  },
  mapWrap: { flex: 1, position: 'relative' },
  topHudOverlay: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    gap: 8,
    zIndex: 1000,
  },
  chartBar: {
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  chartPill: {
    backgroundColor: 'rgba(9, 21, 33, 0.88)',
    borderColor: Colors.border,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
  },
  chartPillCompact: {
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  chartPillActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  chartPillText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  chartPillTextCompact: {
    fontSize: 11,
  },
  chartPillTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '800',
  },
  hudSecondRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  hudLeftCol: {
    flexShrink: 1,
    paddingRight: 8,
  },
  hudRightCol: {
    position: 'relative',
    alignItems: 'flex-end',
    gap: 8,
  },
  crosshairOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 490,
  },
  depthBadge: {
    position: 'absolute',
    transform: [{ translateY: -26 }],
    backgroundColor: 'rgba(15, 25, 36, 0.78)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    alignItems: 'center',
  },
  depthBadgeMain: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  depthBadgeMark: {
    color: Colors.accent,
    fontSize: 11,
    fontWeight: '800',
    maxWidth: 220,
  },
  crosshairReticle: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  crosshairH: {
    position: 'absolute',
    width: 22,
    height: 1.5,
    backgroundColor: 'rgba(17, 24, 39, 0.85)',
    borderRadius: 1,
  },
  crosshairV: {
    position: 'absolute',
    width: 1.5,
    height: 22,
    backgroundColor: 'rgba(17, 24, 39, 0.85)',
    borderRadius: 1,
  },
  crosshairDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.accent,
  },
  speedHud: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(9, 21, 33, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  speedHudText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  gpsStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    maxWidth: 250,
  },
  gpsStatusText: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  layersToggleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(9, 21, 33, 0.9)',
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  layersToggleBtnActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  measureToggleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(9, 21, 33, 0.9)',
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  measureToggleBtnActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  layerMenuCard: {
    position: 'absolute',
    top: 0,
    right: 46,
    zIndex: 1010,
    width: 205,
    backgroundColor: 'rgba(17, 34, 51, 0.96)',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  layerMenuTitle: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  layerMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  layerMenuLabel: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  bottomLeftCol: {
    position: 'absolute',
    left: 16,
    bottom: 18,
    zIndex: 1000,
    alignItems: 'flex-start',
    gap: 8,
  },
  bottomLeftColCompact: {
    left: 10,
    bottom: 14,
  },
  wakeLockNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  wakeLockNoticeText: {
    color: Colors.accent,
    fontSize: 10,
    fontWeight: '700',
  },
  bottomBtnCompact: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  driftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  driftBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  driftBtnActive: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  driftBtnText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  driftBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  clearDriftBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapActionsCol: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    zIndex: 1000,
    alignItems: 'flex-end',
    gap: 8,
  },
  mapActionsColCompact: {
    right: 10,
    bottom: 14,
  },
  pinHereBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
  },
  pinHereText: {
    color: Colors.chipActiveText,
    fontSize: 13,
    fontWeight: '800',
  },
  centerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  centerBtnActive: {
    backgroundColor: Colors.primary,
  },
  centerBtnText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  centerBtnTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '800',
  },
  spotCountSub: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  pinTypeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pinTypePill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: Colors.bg,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  pinTypePillActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  pinTypeText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  pinTypeTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '800',
  },
  logCatchPinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  logCatchPinText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  renameModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  renameModalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  modalScrollInner: {
    gap: 12,
  },
  renameBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  renameDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.danger,
  },
  renameDeleteText: {
    color: Colors.danger,
    fontSize: 14,
    fontWeight: '700',
  },
  renameSaveBtn: {
    flex: 1,
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameSaveText: {
    color: Colors.chipActiveText,
    fontSize: 15,
    fontWeight: '800',
  },
  listContent: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
  },
  spotCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 8,
  },
  spotHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  spotTitleWrap: { flex: 1, gap: 2 },
  spotName: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  spotType: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  spotMeta: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  spotNotes: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  spotFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  catchCountText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  logHereBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  logHereText: {
    color: Colors.chipActiveText,
    fontSize: 12,
    fontWeight: '800',
  },
  emptyBox: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 8,
  },
  emptyTitle: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  emptySub: {
    color: Colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  pressed: { opacity: 0.8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '88%',
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    color: Colors.text,
    fontSize: 19,
    fontWeight: '800',
  },
  coordsLabel: {
    color: Colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  fieldHint: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    backgroundColor: Colors.bg,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    color: Colors.text,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
  },
  notesInput: {
    minHeight: 70,
    textAlignVertical: 'top',
  },
  saveBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  saveBtnText: {
    color: Colors.chipActiveText,
    fontSize: 16,
    fontWeight: '800',
  },
});
