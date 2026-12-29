const DB_NAME = 'tideline-db';
const STORE_NAME = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB set failed'));
  });
}

async function idbMultiSet(entries: readonly [string, string][]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const [k, v] of entries) {
      store.put(v, k);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB multiSet failed'));
  });
}

function lsGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Ignore localStorage quota errors when IndexedDB is primary
  }
}

export const kvStore = {
  async getItem(key: string): Promise<string | null> {
    try {
      const val = await idbGet(key);
      if (val !== null) return val;
      const legacy = lsGet(key);
      if (legacy !== null) {
        await idbSet(key, legacy);
        return legacy;
      }
      return null;
    } catch {
      return lsGet(key);
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    try {
      await idbSet(key, value);
    } catch {
      lsSet(key, value);
    }
  },

  async multiGet(keys: readonly string[]): Promise<readonly [string, string | null][]> {
    return Promise.all(
      keys.map(async (k) => [k, await kvStore.getItem(k)] as [string, string | null])
    );
  },

  async multiSet(entries: readonly [string, string][]): Promise<void> {
    try {
      await idbMultiSet(entries);
    } catch {
      for (const [k, v] of entries) lsSet(k, v);
    }
  },
};
