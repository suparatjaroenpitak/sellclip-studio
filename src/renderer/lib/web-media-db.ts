const DB_NAME = 'sellclip_media_idb_v1';
const STORE_NAME = 'blobs';

const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function saveWebBlob(key: string, blob: Blob): Promise<string> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(key, url);
  return `idb://${key}`;
}

export async function hydrateAllWebBlobs(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = String(cursor.key);
          if (!objectUrlCache.has(key) && cursor.value instanceof Blob) {
            objectUrlCache.set(key, URL.createObjectURL(cursor.value));
          }
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

export async function getWebBlob(idbRef: string): Promise<Blob | null> {
  if (!idbRef.startsWith('idb://')) return null;
  const key = idbRef.slice('idb://'.length);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
    req.onerror = () => reject(req.error);
  });
}

export function resolveIdbUrl(ref: string): string {
  if (!ref.startsWith('idb://')) return ref;
  const key = ref.slice('idb://'.length);
  return objectUrlCache.get(key) || '';
}

export async function deleteWebBlob(idbRef: string | null | undefined): Promise<void> {
  if (!idbRef || !idbRef.startsWith('idb://')) return;
  const key = idbRef.slice('idb://'.length);
  const cached = objectUrlCache.get(key);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(key);
  }
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors on cleanup
  }
}

export async function triggerWebDownload(ref: string, filename = 'sellclip-video.webm'): Promise<boolean> {
  const blob = await getWebBlob(ref);
  const url = blob ? URL.createObjectURL(blob) : resolveIdbUrl(ref);
  if (!url) return false;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  if (blob) setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
