import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  buildCsvExport,
  buildJsonExport,
  clearDemoData as clearDemoDataStorage,
  createId,
  importJsonBackup,
  loadAllFishingData,
  LoadedFishingData,
  saveCatches,
  saveConditions,
  saveSpots,
} from '../services/storage';
import { CatchEntry, ConditionsLog, FishingSpot } from '../types/fishing';

export { buildCsvExport, buildJsonExport };

interface FishingContextValue {
  catches: CatchEntry[];
  spots: FishingSpot[];
  conditions: ConditionsLog[];
  isLoading: boolean;
  preselectedSpotId: string | null;
  setPreselectedSpotId: (id: string | null) => void;
  addCatch: (entry: Omit<CatchEntry, 'id'>) => Promise<CatchEntry>;
  updateCatch: (id: string, updates: Partial<Omit<CatchEntry, 'id'>>) => Promise<void>;
  deleteCatch: (id: string) => Promise<void>;
  addSpot: (spot: Omit<FishingSpot, 'id' | 'createdAt'>) => Promise<FishingSpot>;
  renameSpot: (id: string, name: string) => Promise<void>;
  updateSpot: (id: string, updates: Partial<Pick<FishingSpot, 'name' | 'category'>>) => Promise<void>;
  deleteSpot: (id: string) => Promise<void>;
  addConditionLog: (log: Omit<ConditionsLog, 'id'>) => Promise<ConditionsLog>;
  deleteConditionLog: (id: string) => Promise<void>;
  clearDemoData: () => Promise<void>;
  restoreBackup: (rawJson: string) => Promise<LoadedFishingData>;
  recentLures: string[];
  recentSpecies: string[];
}

const FishingContext = createContext<FishingContextValue | undefined>(undefined);

export function FishingProvider({ children }: { children: React.ReactNode }) {
  const [catches, setCatches] = useState<CatchEntry[]>([]);
  const [spots, setSpots] = useState<FishingSpot[]>([]);
  const [conditions, setConditions] = useState<ConditionsLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [preselectedSpotId, setPreselectedSpotId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadAllFishingData()
      .then((data) => {
        if (!active) return;
        setCatches(data.catches);
        setSpots(data.spots);
        setConditions(data.conditions);
      })
      .catch((err) => {
        console.warn('Failed to load fishing data:', err);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const addCatch = useCallback(
    async (entry: Omit<CatchEntry, 'id'>) => {
      const nextEntry: CatchEntry = { ...entry, id: createId('catch') };
      setCatches((prev) => {
        const updated = [nextEntry, ...prev];
        saveCatches(updated).catch(console.warn);
        return updated;
      });
      return nextEntry;
    },
    []
  );

  const updateCatch = useCallback(
    async (id: string, updates: Partial<Omit<CatchEntry, 'id'>>) => {
      setCatches((prev) => {
        const updated = prev.map((c) => (c.id === id ? { ...c, ...updates } : c));
        saveCatches(updated).catch(console.warn);
        return updated;
      });
    },
    []
  );

  const deleteCatch = useCallback(async (id: string) => {
    setCatches((prev) => {
      const updated = prev.filter((c) => c.id !== id);
      saveCatches(updated).catch(console.warn);
      return updated;
    });
  }, []);

  const addSpot = useCallback(async (spot: Omit<FishingSpot, 'id' | 'createdAt'>) => {
    const nextSpot: FishingSpot = {
      ...spot,
      id: createId('spot'),
      createdAt: new Date().toISOString(),
    };
    setSpots((prev) => {
      const updated = [nextSpot, ...prev];
      saveSpots(updated).catch(console.warn);
      return updated;
    });
    return nextSpot;
  }, []);

  const renameSpot = useCallback(async (id: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setSpots((prev) => {
      const updated = prev.map((s) => (s.id === id ? { ...s, name: clean } : s));
      saveSpots(updated).catch(console.warn);
      return updated;
    });
  }, []);

  const updateSpot = useCallback(
    async (id: string, updates: Partial<Pick<FishingSpot, 'name' | 'category'>>) => {
      setSpots((prev) => {
        const updated = prev.map((s) => (s.id === id ? { ...s, ...updates } : s));
        saveSpots(updated).catch(console.warn);
        return updated;
      });
    },
    []
  );

  const deleteSpot = useCallback(async (id: string) => {
    setSpots((prev) => {
      const updated = prev.filter((s) => s.id !== id);
      saveSpots(updated).catch(console.warn);
      return updated;
    });
  }, []);

  const addConditionLog = useCallback(async (log: Omit<ConditionsLog, 'id'>) => {
    const nextLog: ConditionsLog = { ...log, id: createId('cond') };
    setConditions((prev) => {
      const updated = [nextLog, ...prev];
      saveConditions(updated).catch(console.warn);
      return updated;
    });
    return nextLog;
  }, []);

  const deleteConditionLog = useCallback(async (id: string) => {
    setConditions((prev) => {
      const updated = prev.filter((c) => c.id !== id);
      saveConditions(updated).catch(console.warn);
      return updated;
    });
  }, []);

  const clearDemoData = useCallback(async () => {
    const updated = await clearDemoDataStorage({ catches, spots, conditions });
    setCatches(updated.catches);
    setSpots(updated.spots);
    setConditions(updated.conditions);
    setPreselectedSpotId((prev) => (prev?.startsWith('spot_demo_') ? null : prev));
  }, [catches, spots, conditions]);

  const restoreBackup = useCallback(async (rawJson: string) => {
    const restored = await importJsonBackup(rawJson);
    setCatches(restored.catches);
    setSpots(restored.spots);
    setConditions(restored.conditions);
    setPreselectedSpotId((prev) =>
      prev && restored.spots.some((s) => s.id === prev) ? prev : null
    );
    return restored;
  }, []);

  const recentLures = useMemo(() => {
    const seen = new Set<string>();
    for (const c of catches) {
      if (c.lureOrBait?.trim()) seen.add(c.lureOrBait.trim());
    }
    return Array.from(seen).slice(0, 6);
  }, [catches]);

  const recentSpecies = useMemo(() => {
    const seen = new Set<string>();
    for (const c of catches) {
      if (c.species?.trim()) seen.add(c.species.trim());
    }
    return Array.from(seen).slice(0, 6);
  }, [catches]);

  const value = useMemo(
    () => ({
      catches,
      spots,
      conditions,
      isLoading,
      preselectedSpotId,
      setPreselectedSpotId,
      addCatch,
      updateCatch,
      deleteCatch,
      addSpot,
      renameSpot,
      updateSpot,
      deleteSpot,
      addConditionLog,
      deleteConditionLog,
      clearDemoData,
      restoreBackup,
      recentLures,
      recentSpecies,
    }),
    [
      catches,
      spots,
      conditions,
      isLoading,
      preselectedSpotId,
      addCatch,
      updateCatch,
      deleteCatch,
      addSpot,
      renameSpot,
      updateSpot,
      deleteSpot,
      addConditionLog,
      deleteConditionLog,
      clearDemoData,
      restoreBackup,
      recentLures,
      recentSpecies,
    ]
  );

  return <FishingContext.Provider value={value}>{children}</FishingContext.Provider>;
}

export function useFishing(): FishingContextValue {
  const ctx = useContext(FishingContext);
  if (!ctx) throw new Error('useFishing must be used inside FishingProvider');
  return ctx;
}
