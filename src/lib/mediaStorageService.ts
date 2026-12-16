import { compressImageToDataUrl } from "./selfieStorageService";

const DB_NAME = "fieldforce_hub_media";
const DB_VERSION = 1;
const STORE_NAME = "operational_media";

const memoryMediaCache = new Map<string, { dataUrl: string; fileName?: string }>();

function openMediaDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB tidak didukung"));
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = (ev.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function generateMediaKey(folder: string, prefix: string, ext = "jpg"): string {
  const cleanPrefix = (prefix || "doc").replace(/[^a-zA-Z0-9_-]/g, "_");
  const cleanExt = ext.replace(/[^a-zA-Z0-9]/g, "") || "dat";
  return `media://${folder}/${cleanPrefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}.${cleanExt}`;
}

export async function fileToDataUrl(file: File, compressIfImage = true): Promise<string> {
  if (compressIfImage && file.type.startsWith("image/")) {
    return compressImageToDataUrl(file, 1080, 0.82);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Gagal membaca file"));
    reader.readAsDataURL(file);
  });
}

export async function saveMediaLocally(
  key: string,
  dataUrl: string,
  fileName?: string
): Promise<string> {
  memoryMediaCache.set(key, { dataUrl, fileName });

  try {
    localStorage.setItem(`ff_media:${key}`, JSON.stringify({ dataUrl, fileName }));
  } catch {
    // Ignore localStorage quota exceeded; IndexedDB handles large blobs
  }

  try {
    const db = await openMediaDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put({
        key,
        dataUrl,
        fileName: fileName || key,
        savedAt: new Date().toISOString(),
      });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("Gagal simpan media ke IndexedDB:", err);
  }

  return key;
}

export async function getMediaLocally(key?: string): Promise<string | null> {
  if (!key) return null;
  if (
    key.startsWith("data:") ||
    key.startsWith("http://") ||
    key.startsWith("https://") ||
    key.startsWith("blob:")
  ) {
    return key;
  }

  const cached = memoryMediaCache.get(key);
  if (cached?.dataUrl) return cached.dataUrl;

  try {
    const raw = localStorage.getItem(`ff_media:${key}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.dataUrl) {
        memoryMediaCache.set(key, parsed);
        return parsed.dataUrl;
      }
    }
  } catch {
    // ignore
  }

  try {
    const db = await openMediaDB();
    const res = await new Promise<{ key: string; dataUrl: string; fileName?: string } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }
    );
    if (res?.dataUrl) {
      memoryMediaCache.set(key, { dataUrl: res.dataUrl, fileName: res.fileName });
      return res.dataUrl;
    }
  } catch (err) {
    console.warn("Gagal membaca media dari IndexedDB:", err);
  }

  return null;
}

export async function deleteMediaLocally(key: string): Promise<void> {
  memoryMediaCache.delete(key);
  try {
    localStorage.removeItem(`ff_media:${key}`);
  } catch {
    // ignore
  }
  try {
    const db = await openMediaDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const req = tx.objectStore(STORE_NAME).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore
  }
}
