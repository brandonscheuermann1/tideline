const DB_NAME = 'tideline-db';
const STORE_NAME = 'kv';
const IDB_OPEN_TIMEOUT_MS = 2500;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        dbPromise = null;
        reject(new Error('IndexedDB open timed out'));
      }
    }, IDB_OPEN_TIMEOUT_MS);

    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        if (settled) {
          req.result.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB'));
      };
      req.onblocked = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        dbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      };
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        dbPromise = null;
        reject(err instanceof Error ? err : new Error('Failed to open IndexedDB'));
      }
    }
  });

  return dbPromise;
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB get aborted'));
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB set failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB set aborted'));
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });
}

async function idbMultiSet(entries: readonly [string, string][]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const [k, v] of entries) {
        store.put(v, k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB multiSet failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB multiSet aborted'));
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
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
    // Ignore localStorage quota / Private Browsing errors
  }
}

export const kvStore = {
  async getItem(key: string): Promise<string | null> {
    try {
      const val = await idbGet(key);
      if (val !== null) return val;
      const legacy = lsGet(key);
      if (legacy !== null) {
        await idbSet(key, legacy).catch(() => {});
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
