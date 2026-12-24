import { Ionicons } from '@expo/vector-icons';
import { Directory, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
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
  LIS_NAV_MARKS,
  LisNavMark,
} from '../../data/lisMarkers';
import {
  CrosshairDepthReading,
  fetchTideAdjustedDepth,
} from '../../services/depthLookup';
import {
  ContourLabel,
  ContourPolyline,
  fetchLisContoursForRegion,
  isInsideLisBounds,
  LIS_BOUNDS,
  LIS_CENTER_REGION,
} from '../../services/lisContours';
import { fetchLisHazardsForRegion, LisHazard } from '../../services/lisHazards';
import { formatCoords, getCurrentGpsFix } from '../../services/locationWeather';
import { Colors } from '../../theme/colors';
import { FishingSpot, WATER_TYPES, WaterType } from '../../types/fishing';

const NOAA_BAG_RELIEF_URL =
  'https://gis.ngdc.noaa.gov/arcgis/rest/services/bag_bathymetry/ImageServer/exportImage?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size={width},{height}&' +
  'format=png32&transparent=true&renderingRule=%7B%22rasterFunction%22%3A%22ColorHillshadeBAG%22%7D&f=image';
const NOAA_MCS_BUOYS_HAZARDS_URL =
  'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/ENCOnline/MapServer/exts/MaritimeChartService/MapServer/export?' +
  'bbox={minX},{minY},{maxX},{maxY}&bboxSR=3857&imageSR=3857&size={width},{height}&' +
  'layers=show:3,4,6,7&format=png32&transparent=true&f=image';

const OPENSEAMAP_CACHE_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

type ChartMode = 'ocean' | 'hybrid' | 'standard';

export default function SpotsScreen() {
  const { spots, catches, addSpot, renameSpot, deleteSpot, setPreselectedSpotId } =
    useFishing();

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
      mcs: ensureDir('mcs_v2'),
    };
  }, []);

  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [chartMode, setChartMode] = useState<ChartMode>('ocean');
  const [contours, setContours] = useState<ContourPolyline[]>([]);
  const [contourLabels, setContourLabels] = useState<ContourLabel[]>([]);
  const [hazards, setHazards] = useState<LisHazard[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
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
          if (isMounted) setLocationReady(true);
          return;
        }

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
            setUserLocation({
              latitude: loc.coords.latitude,
              longitude: loc.coords.longitude,
            });
            // Use GPS course-over-ground when underway (> ~2.3 kts) so arrow
            // follows boat direction even if the phone is resting sideways
            if (
              typeof loc.coords.speed === 'number' &&
              loc.coords.speed > 1.2 &&
              typeof loc.coords.heading === 'number' &&
              loc.coords.heading >= 0
            ) {
              setHeading(loc.coords.heading);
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
          if (!isMounted) return;
          const nextHeading =
            headingObj.trueHeading >= 0 ? headingObj.trueHeading : headingObj.magHeading;
          setHeading(nextHeading);
        });
        if (!isMounted) {
          headSub.remove();
          return;
        }
        headingSub = headSub;
      } catch {
        // Location or compass hardware may be unavailable on some devices/simulators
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
      mapRef.current?.setMapBoundaries(LIS_BOUNDS.northEast, LIS_BOUNDS.southWest);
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
      const dLat = (spot.latitude - region.latitude) * 69;
      const dLon = (spot.longitude - region.longitude) * 52;
      const sq = dLat * dLat + dLon * dLon;
      if (sq <= maxSq && sq < bestSq) {
        bestSq = sq;
        bestLabel = spot.name;
      }
    }

    for (const c of catches) {
      if (c.latitude === undefined || c.longitude === undefined) continue;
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

  const handleMapRegionComplete = (region: Region) => {
    currentRegionRef.current = region;
    loadContoursForViewport(region);

    if (!isCrosshairActiveRef.current) return;
    lastLiveDepthFetchMsRef.current = Date.now();
    queryDepthAtCenter(region, true);
  };

  const loadContoursForViewport = (region: Region) => {
    if (chartMode === 'ocean' || chartMode === 'hybrid') {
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
      setContourLabels([]);
      return;
    }
    contourAbortRef.current?.abort();
    const controller = new AbortController();
    contourAbortRef.current = controller;
    fetchLisContoursForRegion(region, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setContours(data.polylines);
          setContourLabels(data.labels);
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
      setContourLabels([]);
      setHazards([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tilesReady, chartMode]);

  const handleCenterOnMe = async () => {
    let target = userLocation;
    if (!target) {
      const { fix, error } = await getCurrentGpsFix();
      if (error || !fix) {
        Alert.alert('GPS Unavailable', error ?? 'Waiting for a live GPS fix.');
        return;
      }
      target = { latitude: fix.latitude, longitude: fix.longitude };
      setUserLocation(target);
    }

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
    if (editingSpotId && editingSpotName.trim()) {
      await renameSpot(editingSpotId, editingSpotName.trim());
    }
    setEditingSpotId(null);
    setEditingSpotName('');
  };

  const handleDropGpsSpot = async () => {
    setGpsLoading(true);
    const { fix, error } = await getCurrentGpsFix();
    setGpsLoading(false);
    if (error || !fix) {
      Alert.alert('GPS Unavailable', error ?? 'Could not acquire GPS fix.');
      return;
    }
    setPinCoords({ latitude: fix.latitude, longitude: fix.longitude });
    setModalVisible(true);
  };

  const handleMapLongPress = (e: LongPressEvent) => {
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
      <View style={styles.toolbar}>
        <View style={styles.toggleGroup}>
          <Pressable
            onPress={() => setViewMode('map')}
            style={[styles.toggleBtn, viewMode === 'map' && styles.toggleBtnActive]}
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
            style={[styles.toggleBtn, viewMode === 'list' && styles.toggleBtnActive]}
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
          style={({ pressed }) => [styles.addSpotBtn, pressed && styles.pressed]}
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
              minZoomLevel={9}
              mapType={chartMode === 'hybrid' ? 'hybrid' : 'standard'}
              onMapReady={() => setMapReady(true)}
              onPanDrag={handlePanStart}
              onRegionChange={handleMapRegionChange}
              onRegionChangeComplete={handleMapRegionComplete}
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
                  tileCachePath={tileCachePaths.mcs}
                  tileCacheMaxAge={OPENSEAMAP_CACHE_MAX_AGE_SEC}
                  zIndex={2}
                  opacity={0.85}
                />
              )}
              {(chartMode === 'ocean' || chartMode === 'hybrid') &&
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
                LIS_NAV_MARKS.map((mark) => (
                  <Marker
                    key={mark.id}
                    coordinate={{ latitude: mark.latitude, longitude: mark.longitude }}
                    title={mark.name}
                    description={mark.detail}
                    anchor={{ x: 0.5, y: 0.5 }}
                    tracksViewChanges={false}
                    zIndex={7}
                  >
                    <View
                      style={[
                        styles.navMarkDot,
                        mark.color === 'red' && styles.navMarkRed,
                        mark.color === 'green' && styles.navMarkGreen,
                        mark.color === 'amber' && styles.navMarkAmber,
                        mark.color === 'white' && styles.navMarkWhite,
                      ]}
                    />
                  </Marker>
                ))}
              {chartMode === 'ocean' &&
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
              {chartMode === 'ocean' &&
                contourLabels.map((lbl) => (
                  <Marker
                    key={lbl.id}
                    coordinate={lbl.coordinate}
                    anchor={{ x: 0.5, y: 0.5 }}
                    tracksViewChanges={false}
                    zIndex={6}
                  >
                    <View style={styles.depthLabelPill}>
                      <Text style={styles.depthLabelText}>{lbl.depthFt} ft</Text>
                    </View>
                  </Marker>
                ))}
            {userLocation && (
              <Marker
                coordinate={userLocation}
                rotation={heading}
                flat
                anchor={{ x: 0.5, y: 0.5 }}
                title="Your Location"
                zIndex={10}
              >
                <View style={styles.userArrowHalo}>
                  <View style={styles.userArrowCore}>
                    <Ionicons
                      name="navigate"
                      size={18}
                      color={Colors.chipActiveText}
                      style={styles.userArrowIcon}
                    />
                  </View>
                </View>
              </Marker>
            )}
            {spots.map((spot) => (
              <Marker
                key={spot.id}
                coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
                pinColor={Colors.primary}
                onPress={() => {
                  setEditingSpotId(spot.id);
                  setEditingSpotName(spot.name);
                }}
              />
            ))}
            {catches
              .filter((c) => c.latitude !== undefined && c.longitude !== undefined)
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
            {(depthLoading || nearestPinLabel || (depthReading && !depthReading.isLand)) && (
              <View style={styles.depthBadge}>
                {nearestPinLabel && (
                  <Text style={styles.depthBadgeMark} numberOfLines={1}>
                    {nearestPinLabel}
                  </Text>
                )}
                {depthReading && !depthReading.isLand ? (
                  <Text style={styles.depthBadgeMain}>
                    {depthReading.actualDepthFt} ft
                    {depthReading.tideOffsetFt !== null &&
                    depthReading.tideOffsetFt !== undefined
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
          {/* Chart Layer Switcher */}
          <View style={styles.chartBar}>
            {(
              [
                { id: 'ocean', label: 'LIS Relief + Contours' },
                { id: 'hybrid', label: 'Satellite + Buoys' },
                { id: 'standard', label: 'Standard' },
              ] as const
            ).map((opt) => {
              const active = chartMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setChartMode(opt.id)}
                  style={[styles.chartPill, active && styles.chartPillActive]}
                >
                  <Text
                    style={[
                      styles.chartPillText,
                      active && styles.chartPillTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.mapActionsCol}>
            <Pressable
              onPress={handlePinAtCrosshair}
              accessibilityLabel="Pin Crosshair"
              style={({ pressed }) => [styles.pinHereBtn, pressed && styles.pressed]}
            >
              <Ionicons name="pin" size={18} color={Colors.chipActiveText} />
              <Text style={styles.pinHereText}>Pin Spot</Text>
            </Pressable>

            <Pressable
              onPress={handleCenterOnMe}
              accessibilityLabel="Center on Me"
              style={({ pressed }) => [styles.centerBtn, pressed && styles.pressed]}
            >
              <Ionicons name="locate" size={20} color={Colors.primary} />
              <Text style={styles.centerBtnText}>Center on Me</Text>
            </Pressable>
          </View>

          {/* Clean Centered Rename Pin Window */}
          <Modal
            visible={editingSpotId !== null}
            animationType="fade"
            transparent
            onRequestClose={() => {
              setEditingSpotId(null);
              setEditingSpotName('');
            }}
          >
            <View style={styles.renameModalOverlay}>
              <View style={styles.renameModalCard}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>Rename Pin</Text>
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
                    <Text style={styles.renameSaveText}>Save Name</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </Modal>
        </View>
      ) : (
        <FlatList
          data={spots}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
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
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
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
          </View>
        </View>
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
  chartBar: {
    position: 'absolute',
    top: 12,
    left: 14,
    right: 14,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  chartPill: {
    backgroundColor: 'rgba(9, 21, 33, 0.88)',
    borderColor: Colors.border,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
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
  chartPillTextActive: {
    color: Colors.chipActiveText,
    fontWeight: '800',
  },
  userArrowHalo: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(46, 196, 182, 0.28)',
    borderWidth: 1.5,
    borderColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userArrowCore: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userArrowIcon: {
    transform: [{ rotate: '-45deg' }],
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
  navMarkRed: { backgroundColor: '#EF4444' },
  navMarkGreen: { backgroundColor: '#22C55E' },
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
  mapActionsCol: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    alignItems: 'flex-end',
    gap: 8,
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
  centerBtnText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  renameModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 10, 16, 0.72)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  renameModalCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: Colors.border,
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
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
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
