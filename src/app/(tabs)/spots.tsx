import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Linking,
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
import MapView, {
  LongPressEvent,
  Marker,
  Polyline,
  Region,
  WMSTile,
} from 'react-native-maps';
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
} from '../../services/lisContours';
import { fetchLisHazardsForRegion, LisHazard } from '../../services/lisHazards';
import {
  formatCoords,
  getCurrentGpsFix,
  getDistanceAndBearing,
} from '../../services/locationWeather';
import {
  hasPredownloadedLisTiles,
  predownloadLisTiles,
} from '../../services/tileDownloader';
import { Colors } from '../../theme/colors';
import {
  FishingSpot,
  SpotCategory,
  WATER_TYPES,
  WaterType,
} from '../../types/fishing';

const NOAA_BAG_RELIEF_URL =
  'https://gis.ngdc.noaa.gov/arcgis/rest/services/bag_bathymetry/ImageServer/exportImage?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size={width},{height}&' +
  'format=png32&transparent=true&renderingRule=%7B%22rasterFunction%22%3A%22ColorHillshadeBAG%22%7D&f=image';
const NOAA_MCS_BUOYS_HAZARDS_URL =
  'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/ENCOnline/MapServer/exts/MaritimeChartService/MapServer/export?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size={width},{height}&' +
  'layers=show:3,4,6,7,10&format=png32&transparent=true&f=image';

const OPENSEAMAP_CACHE_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days
const LIS_CACHED_KEY = 'tideline:lis_cached:v1';

type ChartMode = 'ocean' | 'hybrid' | 'standard';

function isValidCoord(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon)
  );
}

export default function SpotsScreen() {
  const {
    spots,
    catches,
    addSpot,
    renameSpot,
    updateSpot,
    deleteSpot,
    setPreselectedSpotId,
  } = useFishing();

  const tileCachePaths = useMemo(() => {
    const ensureDir = (sub: string) => {
      try {
        const dir = new Directory(Paths.document, 'map-tiles', sub);
        if (!dir.exists) {
          dir.create({ intermediates: true, idempotent: true });
        }
        return dir.uri;
      } catch {
        return undefined;
      }
    };
    return {
      bag: ensureDir('bag'),
      mcs: ensureDir('mcs_v4'),
    };
  }, []);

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
  const [locationDenied, setLocationDenied] = useState(false);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(
    null
  );
  const [locationReady, setLocationReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [tilesReady, setTilesReady] = useState(false);
  const [mcsReady, setMcsReady] = useState(false);
  const [heading, setHeading] = useState<number>(0);

  const mapRef = useRef<MapView | null>(null);
  const currentRegionRef = useRef<Region>(LIS_CENTER_REGION);
  const hasAutoCenteredRef = useRef(false);
  const contourAbortRef = useRef<AbortController | null>(null);
  const contourDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hazardAbortRef = useRef<AbortController | null>(null);
  const depthAbortRef = useRef<AbortController | null>(null);
  const lastLiveDepthFetchMsRef = useRef<number>(0);
  const crosshairHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const crosshairOpacity = useRef(new Animated.Value(0)).current;
  const crosshairScale = useRef(new Animated.Value(0.9)).current;
  const isCrosshairActiveRef = useRef(false);

  const [depthLoading, setDepthLoading] = useState(false);
  const [depthReading, setDepthReading] = useState<CrosshairDepthReading | null>(null);
  const [nearestPinLabel, setNearestPinLabel] = useState<string | null>(null);
  const [editingSpotId, setEditingSpotId] = useState<string | null>(null);
  const [editingSpotName, setEditingSpotName] = useState('');
  const [editingSpotCategory, setEditingSpotCategory] = useState<SpotCategory>('spot');
  const [downloadingTiles, setDownloadingTiles] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [lisCached, setLisCached] = useState(false);
  const downloadAbortRef = useRef<AbortController | null>(null);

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
  const [measureActive, setMeasureActive] = useState(false);
  const [measurePinA, setMeasurePinA] = useState<{ latitude: number; longitude: number } | null>(
    null
  );
  const [measurePinB, setMeasurePinB] = useState<{ latitude: number; longitude: number } | null>(
    null
  );

  useEffect(() => {
    followBoatRef.current = followBoat;
  }, [followBoat]);

  useEffect(() => {
    recordingDriftRef.current = recordingDrift;
  }, [recordingDrift]);

  useEffect(() => {
    if (hasPredownloadedLisTiles(tileCachePaths.bag)) {
      setLisCached(true);
    }
  }, [tileCachePaths.bag]);

  useEffect(() => {
    let active = true;
    const loadCurrents = async () => {
      const bundle = await refreshLisCurrents();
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

  // Add spot form state
  const [spotName, setSpotName] = useState('');
  const [waterType, setWaterType] = useState<WaterType>('Ocean / Surf');
  const [structure, setStructure] = useState('');
  const [notes, setNotes] = useState('');
  const [pinCoords, setPinCoords] = useState<{ latitude: number; longitude: number } | null>(
    null
  );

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

  useEffect(() => {
    let isMounted = true;
    let positionSub: Location.LocationSubscription | null = null;
    let headingSub: Location.LocationSubscription | null = null;

    const startTracking = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!isMounted || status !== 'granted') {
          if (isMounted) {
            setLocationDenied(status !== 'granted');
            setLocationReady(true);
          }
          return;
        }
        if (isMounted) setLocationDenied(false);

        // Immediately grab last-known or current position before showing the map
        const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 600_000 });
        if (isMounted && lastKnown) {
          setUserLocation({
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          });
          setLocationReady(true);
        } else {
          const current = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }).catch(() => null);
          if (isMounted && current) {
            setUserLocation({
              latitude: current.coords.latitude,
              longitude: current.coords.longitude,
            });
          }
          if (isMounted) setLocationReady(true);
        }

        const posSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            distanceInterval: 0,
            timeInterval: 500,
          },
          (loc) => {
            if (!isMounted) return;
            if (!isValidCoord(loc.coords.latitude, loc.coords.longitude)) return;
            const nextCoord = {
              latitude: loc.coords.latitude,
              longitude: loc.coords.longitude,
            };
            setLocationDenied(false);
            setUserLocation(nextCoord);

            const mph =
              typeof loc.coords.speed === 'number' &&
              Number.isFinite(loc.coords.speed) &&
              loc.coords.speed >= 0
                ? Number((loc.coords.speed * 2.23694).toFixed(1))
                : 0;
            setSpeedKts(mph);

            // Use GPS course-over-ground when underway (> ~2.7 mph) so bow
            // strictly follows boat travel direction even if phone is sideways
            const moving =
              typeof loc.coords.speed === 'number' &&
              Number.isFinite(loc.coords.speed) &&
              loc.coords.speed > 1.2;
            isMovingRef.current = moving;
            if (
              moving &&
              typeof loc.coords.heading === 'number' &&
              Number.isFinite(loc.coords.heading) &&
              loc.coords.heading >= 0
            ) {
              setHeading(loc.coords.heading);
            }

            if (followBoatRef.current) {
              mapRef.current?.animateCamera({ center: nextCoord }, { duration: 400 });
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

            setLocationReady(true);
          }
        );
        if (!isMounted) {
          posSub.remove();
          return;
        }
        positionSub = posSub;

        const headSub = await Location.watchHeadingAsync((headingObj) => {
          if (!isMounted || isMovingRef.current) return;
          const nextHeading =
            headingObj.trueHeading >= 0 ? headingObj.trueHeading : headingObj.magHeading;
          if (Number.isFinite(nextHeading) && nextHeading >= 0) {
            setHeading(nextHeading);
          }
        });
        if (!isMounted) {
          headSub.remove();
          return;
        }
        headingSub = headSub;
      } catch {
        // Location or compass hardware may be unavailable on some devices/simulators
        if (isMounted) setLocationReady(true);
      }
    };

    startTracking();

    return () => {
      isMounted = false;
      positionSub?.remove();
      headingSub?.remove();
      if (crosshairHideTimerRef.current) {
        clearTimeout(crosshairHideTimerRef.current);
      }
      if (contourDebounceRef.current) {
        clearTimeout(contourDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (viewMode !== 'map') {
      setMapReady(false);
      setTilesReady(false);
      setMcsReady(false);
      return;
    }
    if (!mapReady) {
      setTilesReady(false);
      setMcsReady(false);
      return;
    }
    const timer1 = setTimeout(() => {
      setTilesReady(true);
    }, 350);
    const timer2 = setTimeout(() => {
      setMcsReady(true);
    }, 550);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [mapReady, viewMode]);

  useEffect(() => {
    if (mapReady) {
      if (
        userLocation &&
        !hasAutoCenteredRef.current &&
        isInsideLisBounds(userLocation.latitude, userLocation.longitude)
      ) {
        hasAutoCenteredRef.current = true;
        mapRef.current?.animateToRegion(
          {
            latitude: userLocation.latitude,
            longitude: userLocation.longitude,
            latitudeDelta: 0.05,
            longitudeDelta: 0.05,
          },
          0
        );
      }
    }
  }, [mapReady, userLocation]);

  const fadeInCrosshair = () => {
    if (isCrosshairActiveRef.current) return;
    isCrosshairActiveRef.current = true;
    Animated.parallel([
      Animated.timing(crosshairOpacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.spring(crosshairScale, {
        toValue: 1,
        speed: 24,
        bounciness: 4,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const fadeOutCrosshair = () => {
    isCrosshairActiveRef.current = false;
    Animated.parallel([
      Animated.timing(crosshairOpacity, {
        toValue: 0,
        duration: 360,
        useNativeDriver: true,
      }),
      Animated.timing(crosshairScale, {
        toValue: 0.92,
        duration: 360,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handlePanStart = () => {
    if (followBoatRef.current) {
      setFollowBoat(false);
    }
    if (crosshairHideTimerRef.current) {
      clearTimeout(crosshairHideTimerRef.current);
    }
    fadeInCrosshair();
  };

  const findHoveredPinLabel = (region: Region): string | null => {
    // Zoom-aware hover radius in miles so name shows when crosshair is over a pin and disappears off it
    const hoverMiles = Math.min(0.45, Math.max(0.05, region.latitudeDelta * 2.2));
    const maxSq = hoverMiles * hoverMiles;

    let bestLabel: string | null = null;
    let bestSq = Infinity;

    for (const spot of spots) {
      if (!isValidCoord(spot.latitude, spot.longitude)) continue;
      const dLat = (spot.latitude - region.latitude) * 69;
      const dLon = (spot.longitude - region.longitude) * 52;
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
      const dLat = (c.latitude - region.latitude) * 69;
      const dLon = (c.longitude - region.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = c.species;
      }
    }

    const navMark = findNearestNavMark(region.latitude, region.longitude, hoverMiles);
    if (navMark) {
      const dLat = (navMark.latitude - region.latitude) * 69;
      const dLon = (navMark.longitude - region.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq < bestSq) {
        bestSq = sq;
        bestLabel = navMark.name;
      }
    }

    for (const haz of hazards) {
      const dLat = (haz.latitude - region.latitude) * 69;
      const dLon = (haz.longitude - region.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = haz.label;
      }
    }

    return bestLabel;
  };

  const queryDepthAtCenter = (region: Region, scheduleHide: boolean) => {
    setNearestPinLabel(findHoveredPinLabel(region));

    depthAbortRef.current?.abort();
    const controller = new AbortController();
    depthAbortRef.current = controller;
    if (!depthReading) {
      setDepthLoading(true);
    }

    fetchTideAdjustedDepth(region.latitude, region.longitude, controller.signal)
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

  const handleMapRegionChange = (region: Region) => {
    currentRegionRef.current = region;
    if (!isCrosshairActiveRef.current) return;
    setNearestPinLabel(findHoveredPinLabel(region));
    const now = Date.now();
    if (now - lastLiveDepthFetchMsRef.current >= 250) {
      lastLiveDepthFetchMsRef.current = now;
      queryDepthAtCenter(region, false);
    }
  };

  const scheduleContoursForViewport = (region: Region) => {
    if (contourDebounceRef.current) {
      clearTimeout(contourDebounceRef.current);
    }
    contourDebounceRef.current = setTimeout(() => {
      loadContoursForViewport(region);
    }, 280);
  };

  const handleMapRegionComplete = (region: Region) => {
    if (
      !Number.isFinite(region.latitude) ||
      !Number.isFinite(region.longitude) ||
      !Number.isFinite(region.latitudeDelta) ||
      !Number.isFinite(region.longitudeDelta)
    ) {
      return;
    }
    // Gently keep camera within Long Island Sound without locking iOS MapKit gestures
    const clampedLat = Math.max(
      LIS_BOUNDS.southWest.latitude,
      Math.min(LIS_BOUNDS.northEast.latitude, region.latitude)
    );
    const clampedLon = Math.max(
      LIS_BOUNDS.southWest.longitude,
      Math.min(LIS_BOUNDS.northEast.longitude, region.longitude)
    );
    const maxLatDelta = 0.75;
    const needsClamp =
      clampedLat !== region.latitude ||
      clampedLon !== region.longitude ||
      region.latitudeDelta > maxLatDelta;

    if (needsClamp) {
      const nextRegion: Region = {
        latitude: clampedLat,
        longitude: clampedLon,
        latitudeDelta: Math.min(region.latitudeDelta, maxLatDelta),
        longitudeDelta: Math.min(region.longitudeDelta, 1.15),
      };
      currentRegionRef.current = nextRegion;
      mapRef.current?.animateToRegion(nextRegion, 220);
      scheduleContoursForViewport(nextRegion);
      return;
    }

    currentRegionRef.current = region;
    scheduleContoursForViewport(region);

    if (!isCrosshairActiveRef.current) return;
    lastLiveDepthFetchMsRef.current = Date.now();
    queryDepthAtCenter(region, true);
  };

  const loadContoursForViewport = (region: Region) => {
    if (chartMode === 'ocean' || chartMode === 'hybrid') {
      setVisibleNavMarks(getVisibleLisNavMarks(region));
      hazardAbortRef.current?.abort();
      const hazCtrl = new AbortController();
      hazardAbortRef.current = hazCtrl;
      fetchLisHazardsForRegion(region, hazCtrl.signal)
        .then((items) => {
          if (!hazCtrl.signal.aborted) {
            setHazards(items);
          }
        })
        .catch(() => {});
    } else {
      setHazards([]);
    }

    if (chartMode !== 'ocean') {
      setContours([]);
      return;
    }
    contourAbortRef.current?.abort();
    const controller = new AbortController();
    contourAbortRef.current = controller;
    fetchLisContoursForRegion(region, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setContours(data.polylines);
        }
      })
      .catch(() => {
        // Ignore aborted or offline contour fetches
      });
  };

  useEffect(() => {
    if (tilesReady && (chartMode === 'ocean' || chartMode === 'hybrid')) {
      loadContoursForViewport(currentRegionRef.current ?? initialRegion);
    } else if (chartMode === 'standard') {
      setContours([]);
      setHazards([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tilesReady, chartMode]);

  const showGpsUnavailableAlert = (message: string) => {
    const isPerm =
      locationDenied || /denied|permission|settings/i.test(message);
    if (isPerm) {
      Alert.alert('Location Permission Needed', message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) },
      ]);
    } else {
      Alert.alert('GPS Unavailable', message);
    }
  };

  const handleCenterOnMe = async () => {
    if (followBoat) {
      setFollowBoat(false);
      return;
    }

    let target = userLocation;
    if (!target) {
      const { fix, error } = await getCurrentGpsFix();
      if (error || !fix || !isValidCoord(fix.latitude, fix.longitude)) {
        showGpsUnavailableAlert(error ?? 'Waiting for a live GPS fix.');
        return;
      }
      setLocationDenied(false);
      target = { latitude: fix.latitude, longitude: fix.longitude };
      setUserLocation(target);
    }

    setFollowBoat(true);
    mapRef.current?.animateToRegion(
      {
        latitude: target.latitude,
        longitude: target.longitude,
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
      },
      500
    );
  };

  const handlePredownloadLis = async () => {
    if (downloadingTiles) {
      downloadAbortRef.current?.abort();
      setDownloadingTiles(false);
      setDownloadPercent(null);
      return;
    }
    if (!tileCachePaths.bag || !tileCachePaths.mcs) {
      Alert.alert('Storage Unavailable', 'Local tile cache directory is not ready.');
      return;
    }

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadingTiles(true);
    setDownloadPercent(0);

    try {
      const result = await predownloadLisTiles(
        [
          { template: NOAA_BAG_RELIEF_URL, cacheDirUri: tileCachePaths.bag },
          { template: NOAA_MCS_BUOYS_HAZARDS_URL, cacheDirUri: tileCachePaths.mcs },
        ],
        (p) => setDownloadPercent(p.percent),
        controller.signal
      );

      if (!controller.signal.aborted) {
        setDownloadPercent(100);
        setLisCached(true);
        await AsyncStorage.setItem(LIS_CACHED_KEY, '1').catch(() => {});
        Alert.alert(
          'Long Island Sound Cached',
          result.total === 0
            ? 'All Long Island Sound overview tiles are already cached on your phone.'
            : `Saved ${result.completed - result.failed} tiles for fast offline panning.`
        );
      }
    } finally {
      setDownloadingTiles(false);
    }
  };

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

  const measureReadout = useMemo(() => {
    if (!measureActive || !measurePinA || !measurePinB) return null;
    const { distanceMiles } = getDistanceAndBearing(
      measurePinA.latitude,
      measurePinA.longitude,
      measurePinB.latitude,
      measurePinB.longitude
    );
    if (!Number.isFinite(distanceMiles)) return '0 ft';
    if (distanceMiles < 0.1) {
      return `${Math.round(distanceMiles * 5280)} ft`;
    }
    const roundedMiles = Number(distanceMiles.toFixed(distanceMiles < 1 ? 2 : 1));
    return `${roundedMiles} mi`;
  }, [measureActive, measurePinA, measurePinB]);

  const measureMidpoint = useMemo(() => {
    if (!measureActive || !measurePinA || !measurePinB) return null;
    return {
      latitude: (measurePinA.latitude + measurePinB.latitude) / 2,
      longitude: (measurePinA.longitude + measurePinB.longitude) / 2,
    };
  }, [measureActive, measurePinA, measurePinB]);

  const handleMapTap = (e: { nativeEvent: { coordinate: { latitude: number; longitude: number } } }) => {
    if (!measureActive || !measurePinA || !measurePinB) return;
    const tap = e.nativeEvent.coordinate;
    const dA =
      Math.pow(tap.latitude - measurePinA.latitude, 2) +
      Math.pow(tap.longitude - measurePinA.longitude, 2);
    const dB =
      Math.pow(tap.latitude - measurePinB.latitude, 2) +
      Math.pow(tap.longitude - measurePinB.longitude, 2);
    Haptics.selectionAsync().catch(() => {});
    if (dA <= dB) {
      setMeasurePinA(tap);
    } else {
      setMeasurePinB(tap);
    }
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

  const handleDropGpsSpot = async () => {
    setGpsLoading(true);
    const { fix, error } = await getCurrentGpsFix();
    setGpsLoading(false);
    if (error || !fix || !isValidCoord(fix.latitude, fix.longitude)) {
      showGpsUnavailableAlert(error ?? 'Could not acquire GPS fix.');
      return;
    }
    setLocationDenied(false);
    setPinCoords({ latitude: fix.latitude, longitude: fix.longitude });
    setModalVisible(true);
  };

  const handleMapLongPress = (e: LongPressEvent) => {
    if (measureActive) return;
    const { latitude, longitude } = e.nativeEvent.coordinate;
    setPinCoords({
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
    });
    setModalVisible(true);
  };

  const handleSaveSpot = async () => {
    if (!spotName.trim()) {
      Alert.alert('Spot Name Required', 'Give this fishing spot a name.');
      return;
    }
    if (!pinCoords) {
      Alert.alert('Coordinates Required', 'Tag GPS or long-press the map to pick a spot.');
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

  const handleLogHere = (spot: FishingSpot) => {
    setPreselectedSpotId(spot.id);
    router.push('/(tabs)');
  };

  const handleDeleteSpot = (spot: FishingSpot) => {
    Alert.alert('Remove Spot', `Delete "${spot.name}" from saved spots?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteSpot(spot.id) },
    ]);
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
            <Text
              style={[styles.toggleText, viewMode === 'map' && styles.toggleTextActive]}
            >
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
            <Text
              style={[styles.toggleText, viewMode === 'list' && styles.toggleTextActive]}
            >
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
          {!locationReady ? (
            <View style={styles.locatingBox}>
              <ActivityIndicator size="large" color={Colors.primary} />
              <Text style={styles.locatingText}>Centering map on your location...</Text>
            </View>
          ) : (
            <MapView
              ref={mapRef}
              style={styles.map}
              initialRegion={initialRegion}
              mapType={chartMode === 'hybrid' ? 'hybrid' : 'standard'}
              onMapReady={() => setMapReady(true)}
              onPanDrag={handlePanStart}
              onRegionChange={handleMapRegionChange}
              onRegionChangeComplete={handleMapRegionComplete}
              onPress={handleMapTap}
              onLongPress={handleMapLongPress}
            >
              {tilesReady && chartMode === 'ocean' && (
                <WMSTile
                  urlTemplate={NOAA_BAG_RELIEF_URL}
                  tileCachePath={tileCachePaths.bag}
                  tileCacheMaxAge={OPENSEAMAP_CACHE_MAX_AGE_SEC}
                  zIndex={1}
                  opacity={0.85}
                />
              )}
              {mcsReady && (chartMode === 'ocean' || chartMode === 'hybrid') && (
                <WMSTile
                  urlTemplate={NOAA_MCS_BUOYS_HAZARDS_URL}
                  maximumNativeZ={15}
                  tileCachePath={tileCachePaths.mcs}
                  tileCacheMaxAge={OPENSEAMAP_CACHE_MAX_AGE_SEC}
                  zIndex={2}
                  opacity={0.85}
                />
              )}
              {(chartMode === 'ocean' || chartMode === 'hybrid') &&
                showHazardsLayer &&
                hazards.map((haz) => (
                  <Marker
                    key={haz.id}
                    coordinate={{ latitude: haz.latitude, longitude: haz.longitude }}
                    anchor={{ x: 0.5, y: 0.5 }}
                    tracksViewChanges={false}
                    zIndex={6}
                  >
                    <View
                      style={[
                        styles.hazardBadge,
                        haz.kind === 'wreck' && styles.hazardWreck,
                        haz.kind === 'rock' && styles.hazardRock,
                        haz.kind === 'obstruction' && styles.hazardObs,
                      ]}
                    >
                      <Text
                        style={[
                          styles.hazardSymbol,
                          haz.kind === 'wreck' && styles.hazardWreckText,
                          haz.kind === 'rock' && styles.hazardRockText,
                          haz.kind === 'obstruction' && styles.hazardObsText,
                        ]}
                      >
                        {haz.kind === 'wreck' ? '✕' : haz.kind === 'rock' ? '*' : '○'}
                      </Text>
                    </View>
                  </Marker>
                ))}
              {(chartMode === 'ocean' || chartMode === 'hybrid') &&
                showBuoysLayer &&
                visibleNavMarks.map((mark) => (
                  <Marker
                    key={mark.id}
                    coordinate={{ latitude: mark.latitude, longitude: mark.longitude }}
                    anchor={{ x: 0.5, y: 0.5 }}
                    tracksViewChanges={false}
                    zIndex={7}
                  >
                    {mark.type === 'buoy' && mark.buoyNumber ? (
                      <View
                        style={[
                          styles.buoyBadge,
                          mark.color === 'red' ? styles.navMarkRed : styles.navMarkGreen,
                        ]}
                      >
                        <Text style={styles.buoyNumberText}>{mark.buoyNumber}</Text>
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.navMarkDot,
                          mark.color === 'red' && styles.navMarkRed,
                          mark.color === 'green' && styles.navMarkGreen,
                          mark.color === 'amber' && styles.navMarkAmber,
                          mark.color === 'white' && styles.navMarkWhite,
                        ]}
                      />
                    )}
                  </Marker>
                ))}
              {chartMode === 'ocean' &&
                showContoursLayer &&
                contours.map((line) => {
                  const isIndexContour = line.depthM % 5 === 0;
                  return (
                    <Polyline
                      key={line.id}
                      coordinates={line.coordinates}
                      strokeColor={
                        isIndexContour
                          ? 'rgba(6, 18, 28, 0.9)'
                          : 'rgba(10, 26, 40, 0.62)'
                      }
                      strokeWidth={isIndexContour ? 1.5 : 0.9}
                      zIndex={5}
                    />
                  );
                })}
              {showCurrentsLayer &&
                currentVectors
                  .filter((vec) => isValidCoord(vec.latitude, vec.longitude))
                  .map((vec) => {
                    const safeSpeedKts = Number.isFinite(vec.speedKts) ? vec.speedKts : 0;
                    const safeDir = Number.isFinite(vec.directionDeg) ? vec.directionDeg : 0;
                    const currentMph = Number((safeSpeedKts * 1.15078).toFixed(1));
                    return (
                      <Marker
                        key={vec.stationId}
                        coordinate={{ latitude: vec.latitude, longitude: vec.longitude }}
                        rotation={safeDir}
                        flat
                        anchor={{ x: 0.5, y: 0.5 }}
                        tracksViewChanges={false}
                        zIndex={8}
                      >
                      <View style={styles.currentArrowWrap}>
                        <View
                          style={[
                            styles.currentArrowPill,
                            vec.phase === 'Flood' && styles.currentFlood,
                            vec.phase === 'Ebb' && styles.currentEbb,
                            vec.phase === 'Slack' && styles.currentSlack,
                          ]}
                        >
                          <Ionicons name="arrow-up" size={14} color="#07131D" />
                        </View>
                        <Text style={styles.currentSpeedLabel}>{currentMph} mph</Text>
                      </View>
                    </Marker>
                  );
                })}
              {driftPoints.length >= 2 && (
                <Polyline
                  coordinates={driftPoints}
                  strokeColor="#38BDF8"
                  strokeWidth={3}
                  lineDashPattern={[6, 6]}
                  zIndex={8}
                />
              )}
              {measureActive && measurePinA && measurePinB && (
                <>
                  <Polyline
                    coordinates={[measurePinA, measurePinB]}
                    strokeColor="#0A0F14"
                    strokeWidth={2.5}
                    lineDashPattern={[7, 5]}
                    zIndex={11}
                  />
                  {measureMidpoint && measureReadout && (
                    <Marker
                      coordinate={measureMidpoint}
                      anchor={{ x: 0.5, y: 0.5 }}
                      tracksViewChanges
                      zIndex={14}
                    >
                      <View style={styles.pinMidBubble}>
                        <Text style={styles.pinMidBubbleText}>{measureReadout}</Text>
                      </View>
                    </Marker>
                  )}
                  <Marker
                    coordinate={measurePinA}
                    draggable
                    anchor={{ x: 0.5, y: 1 }}
                    tracksViewChanges={false}
                    zIndex={12}
                    onDragStart={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                    }}
                    onDrag={(e) => setMeasurePinA(e.nativeEvent.coordinate)}
                    onDragEnd={(e) => {
                      setMeasurePinA(e.nativeEvent.coordinate);
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }}
                  >
                    <View style={styles.pushpinWrap}>
                      <View style={[styles.pushpinHead, styles.pushpinRed]}>
                        <View style={styles.pushpinGloss} />
                      </View>
                      <View style={styles.pushpinNeedle} />
                      <View style={styles.pushpinTipDot} />
                    </View>
                  </Marker>
                  <Marker
                    coordinate={measurePinB}
                    draggable
                    anchor={{ x: 0.5, y: 1 }}
                    tracksViewChanges={false}
                    zIndex={13}
                    onDragStart={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                    }}
                    onDrag={(e) => setMeasurePinB(e.nativeEvent.coordinate)}
                    onDragEnd={(e) => {
                      setMeasurePinB(e.nativeEvent.coordinate);
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }}
                  >
                    <View style={styles.pushpinWrap}>
                      <View style={[styles.pushpinHead, styles.pushpinBlue]}>
                        <View style={styles.pushpinGloss} />
                      </View>
                      <View style={styles.pushpinNeedle} />
                      <View style={styles.pushpinTipDot} />
                    </View>
                  </Marker>
                </>
              )}
            {userLocation && isValidCoord(userLocation.latitude, userLocation.longitude) && (
              <Marker
                coordinate={userLocation}
                rotation={Number.isFinite(heading) ? heading : 0}
                flat
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges={false}
                zIndex={10}
              >
                <View style={styles.userBoatHalo}>
                  <View style={styles.boatHull}>
                    <View style={styles.boatCabin} />
                  </View>
                </View>
              </Marker>
            )}
            {spots
              .filter((spot) => isValidCoord(spot.latitude, spot.longitude))
              .map((spot) => {
              const cat = spot.category ?? 'spot';
              return (
                <Marker
                  key={spot.id}
                  coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
                  pinColor={cat === 'spot' ? Colors.primary : undefined}
                  anchor={cat === 'spot' ? undefined : { x: 0.5, y: 0.5 }}
                  tracksViewChanges={false}
                  zIndex={9}
                  onPress={() => {
                    setEditingSpotId(spot.id);
                    setEditingSpotName(spot.name);
                    setEditingSpotCategory(cat);
                  }}
                >
                  {cat !== 'spot' ? (
                    <View
                      style={[
                        styles.customPinBadge,
                        cat === 'rock' ? styles.customPinRock : styles.customPinWreck,
                      ]}
                    >
                      <Text
                        style={[
                          styles.customPinSymbol,
                          cat === 'rock'
                            ? styles.customPinRockText
                            : styles.customPinWreckText,
                        ]}
                      >
                        {cat === 'rock' ? '*' : '✕'}
                      </Text>
                    </View>
                  ) : undefined}
                </Marker>
              );
            })}
            {catches
              .filter((c) => isValidCoord(c.latitude, c.longitude))
              .map((c) => (
                <Marker
                  key={c.id}
                  coordinate={{ latitude: c.latitude!, longitude: c.longitude! }}
                  title={c.species}
                  description={c.lureOrBait || 'Logged catch'}
                  pinColor={Colors.accent}
                />
              ))}
            </MapView>
          )}
          {/* Minimal Panning Crosshair + Smooth Fade Depth & Buoy Pill */}
          <Animated.View
            style={[
              styles.crosshairOverlay,
              {
                opacity: crosshairOpacity,
                transform: [{ scale: crosshairScale }],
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
          </Animated.View>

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
                ) : locationDenied ? (
                  <Pressable
                    onPress={() => Linking.openSettings().catch(() => {})}
                    style={styles.gpsDeniedPill}
                  >
                    <Ionicons name="location-outline" size={13} color={Colors.accent} />
                    <Text style={styles.gpsDeniedText}>GPS off • Enable in Settings</Text>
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

          {/* Bottom-Left Controls: Drift Track & Download LIS */}
          <View style={[styles.bottomLeftCol, isCompactScreen && styles.bottomLeftColCompact]}>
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

            {chartMode !== 'standard' && !lisCached && (
              <Pressable
                onPress={handlePredownloadLis}
                style={({ pressed }) => [
                  styles.downloadBtnInline,
                  isCompactScreen && styles.bottomBtnCompact,
                  pressed && styles.pressed,
                ]}
              >
                {downloadingTiles ? (
                  <>
                    <ActivityIndicator size="small" color={Colors.primary} />
                    <Text style={styles.downloadBtnText}>
                      {downloadPercent ?? 0}% (Tap to stop)
                    </Text>
                  </>
                ) : (
                  <>
                    <Ionicons
                      name="cloud-download-outline"
                      size={16}
                      color={Colors.primary}
                    />
                    <Text style={styles.downloadBtnText}>Download LIS</Text>
                  </>
                )}
              </Pressable>
            )}
          </View>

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

          {/* Clean Centered Spot / Rename Pin Window */}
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
                          style={[
                            styles.pinTypePill,
                            active && styles.pinTypePillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.pinTypeText,
                              active && styles.pinTypeTextActive,
                            ]}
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

                    <Pressable
                      onPress={handleSaveInlineRename}
                      style={styles.renameSaveBtn}
                    >
                      <Text style={styles.renameSaveText}>Save Pin</Text>
                    </Pressable>
                  </View>
                </ScrollView>
              </View>
            </KeyboardAvoidingView>
          </Modal>
        </View>
      ) : (
        <FlatList
          data={spots}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(32, insets.bottom + 16) },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="location-outline" size={42} color={Colors.textMuted} />
              <Text style={styles.emptyTitle}>No saved spots yet</Text>
              <Text style={styles.emptySub}>
                Tap Pin GPS Spot to save your current boat or beach coordinates offline.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.spotCard}>
              <View style={styles.spotHeader}>
                <View style={styles.spotTitleWrap}>
                  <Text style={styles.spotName}>{item.name}</Text>
                  <Text style={styles.spotType}>
                    {item.waterType} • {formatCoords(item.latitude, item.longitude)}
                  </Text>
                </View>
                <Pressable onPress={() => handleDeleteSpot(item)}>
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
                <Pressable
                  onPress={() => handleLogHere(item)}
                  style={styles.logHereBtn}
                >
                  <Ionicons name="add" size={16} color={Colors.chipActiveText} />
                  <Text style={styles.logHereText}>Log Catch Here</Text>
                </Pressable>
              </View>
            </View>
          )}
        />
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
              <ChipSelector
                options={WATER_TYPES}
                selected={waterType}
                onSelect={setWaterType}
              />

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
  mapWrap: { flex: 1 },
  map: { flex: 1 },
  locatingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: Colors.bg,
  },
  locatingText: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  topHudOverlay: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    gap: 8,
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
  userBoatHalo: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(46, 196, 182, 0.22)',
    borderWidth: 1.5,
    borderColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boatHull: {
    width: 13,
    height: 21,
    backgroundColor: Colors.primary,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  boatCabin: {
    width: 7,
    height: 6,
    borderRadius: 1.5,
    backgroundColor: '#07131D',
    marginTop: 2,
  },
  depthLabelPill: {
    backgroundColor: 'rgba(235, 248, 242, 0.78)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  depthLabelText: {
    color: '#0A1E2E',
    fontSize: 10,
    fontWeight: '800',
  },
  crosshairOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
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
  navMarkDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#0A1622',
  },
  buoyBadge: {
    minWidth: 18,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 4,
    borderWidth: 1.2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buoyNumberText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '900',
    lineHeight: 11,
  },
  navMarkRed: { backgroundColor: '#DC2626' },
  navMarkGreen: { backgroundColor: '#16A34A' },
  navMarkAmber: { backgroundColor: '#F59E0B' },
  navMarkWhite: { backgroundColor: '#F8FAFC' },
  hazardBadge: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  hazardWreck: {
    backgroundColor: 'rgba(15, 25, 36, 0.88)',
    borderColor: '#FF6B6B',
  },
  hazardRock: {
    backgroundColor: 'rgba(15, 25, 36, 0.88)',
    borderColor: '#FFB703',
  },
  hazardObs: {
    backgroundColor: 'rgba(15, 25, 36, 0.8)',
    borderColor: '#94A3B8',
  },
  hazardSymbol: {
    fontSize: 10,
    fontWeight: '900',
    lineHeight: 12,
  },
  hazardWreckText: { color: '#FF6B6B' },
  hazardRockText: { color: '#FFB703', fontSize: 13, lineHeight: 14 },
  hazardObsText: { color: '#CBD5E1', fontSize: 9 },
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
  currentArrowWrap: {
    alignItems: 'center',
    gap: 1,
  },
  currentArrowPill: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#07131D',
  },
  currentFlood: {
    backgroundColor: '#38BDF8',
  },
  currentEbb: {
    backgroundColor: '#F59E0B',
  },
  currentSlack: {
    backgroundColor: '#94A3B8',
  },
  currentSpeedLabel: {
    color: '#FFFFFF',
    backgroundColor: 'rgba(9, 21, 33, 0.85)',
    fontSize: 9,
    fontWeight: '800',
    paddingHorizontal: 3,
    borderRadius: 4,
    overflow: 'hidden',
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
  gpsDeniedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(9, 21, 33, 0.92)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  gpsDeniedText: {
    color: Colors.accent,
    fontSize: 11,
    fontWeight: '700',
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
  pinMidBubble: {
    backgroundColor: 'rgba(10, 15, 20, 0.92)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  pinMidBubbleText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  pushpinWrap: {
    alignItems: 'center',
  },
  pushpinHead: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    paddingTop: 3,
    paddingLeft: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 2,
  },
  pushpinRed: {
    backgroundColor: '#EF4444',
  },
  pushpinBlue: {
    backgroundColor: '#2563EB',
  },
  pushpinGloss: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.65)',
  },
  pushpinNeedle: {
    width: 2.5,
    height: 11,
    backgroundColor: '#CBD5E1',
    borderLeftWidth: 0.5,
    borderRightWidth: 0.5,
    borderColor: '#1E293B',
  },
  pushpinTipDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#0A0F14',
    marginTop: -1,
  },
  layerMenuCard: {
    position: 'absolute',
    top: 0,
    right: 46,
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
    alignItems: 'flex-start',
    gap: 8,
  },
  bottomLeftColCompact: {
    left: 10,
    bottom: 14,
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
  downloadBtnInline: {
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
  mapActionsCol: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    alignItems: 'flex-end',
    gap: 8,
  },
  mapActionsColCompact: {
    right: 10,
    bottom: 14,
  },
  downloadBtnText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  customPinBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  customPinRock: {
    backgroundColor: '#0F1924',
    borderColor: Colors.accent,
  },
  customPinWreck: {
    backgroundColor: '#0F1924',
    borderColor: Colors.danger,
  },
  customPinSymbol: {
    fontSize: 13,
    fontWeight: '900',
  },
  customPinRockText: {
    color: Colors.accent,
    fontSize: 16,
    lineHeight: 18,
  },
  customPinWreckText: {
    color: Colors.danger,
    fontSize: 12,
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
    paddingHorizontal: 24,
  },
  renameModalCard: {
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
    justifyContent: 'flex-end',
  },
  modalCard: {
    maxHeight: '88%',
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    borderTopWidth: 1,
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
