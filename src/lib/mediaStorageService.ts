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

export function normalizeR2ObjectKey(rawKey?: string): string | null {
  if (!rawKey) return null;
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return null;

  if (trimmed.startsWith("media://")) {
    return trimmed.slice("media://".length).replace(/^\/+/, "");
  }
  if (trimmed.startsWith("r2://")) {
    return trimmed.slice("r2://".length).replace(/^\/+/, "");
  }
  if (trimmed.startsWith("/api/media/")) {
    return decodeURIComponent(trimmed.slice("/api/media/".length)).replace(/^\/+/, "");
  }
  try {
    const u = new URL(trimmed);
    if (u.pathname.startsWith("/api/media/")) {
      return decodeURIComponent(u.pathname.slice("/api/media/".length)).replace(/^\/+/, "");
    }
  } catch {
    // not a full URL
  }
  return null;
}

export function isStoredInR2(rawKey?: string): boolean {
  if (!rawKey) return false;
  const trimmed = rawKey.trim();
  if (trimmed.startsWith("/api/media/")) return true;
  try {
    const u = new URL(trimmed);
    return u.pathname.startsWith("/api/media/");
  } catch {
    return false;
  }
}

export function getR2MediaUrl(rawKey?: string, absolute = false): string | null {
  const objectKey = normalizeR2ObjectKey(rawKey);
  if (!objectKey) return null;
  const encodedPath = objectKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const relative = `/api/media/${encodedPath}`;
  if (absolute && typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${relative}`;
  }
  return relative;
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; contentType: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  try {
    const contentType = match[1] || "application/octet-stream";
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { blob: new Blob([bytes], { type: contentType }), contentType };
  } catch {
    return null;
  }
}

export async function uploadMediaToR2(
  rawKey: string,
  dataUrl: string,
  fileName?: string
): Promise<string | null> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return null;
  const r2Url = getR2MediaUrl(rawKey, false);
  if (!r2Url) return null;

  const parsed = dataUrlToBlob(dataUrl);
  if (!parsed) return null;

  const headers: Record<string, string> = {
    "Content-Type": parsed.contentType,
  };
  if (fileName) {
    headers["X-File-Name"] = fileName.replace(/[^\x20-\x7E]/g, "_");
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(r2Url, {
        method: "PUT",
        headers,
        body: parsed.blob,
      });

      if (!res.ok) {
        console.warn(`Upload R2 gagal (${res.status}) untuk ${r2Url} (percobaan ${attempt + 1})`);
        if (res.status >= 400 && res.status < 500) {
          return null;
        }
        continue;
      }

      const json = (await res.json().catch(() => null)) as { ok?: boolean; url?: string } | null;
      if (json?.ok && json.url) {
        return json.url;
      }
      return r2Url;
    } catch (err) {
      console.warn("Gagal upload media ke Cloudflare R2:", err);
    }
  }
  return null;
}

/**
 * Mencari media secara lokal (memory / localStorage / IndexedDB) dengan mencocokkan
 * key mentah maupun bentuk media://<objectKey> agar kompatibel lintas format key.
 */
async function readLocalMediaOnly(key: string): Promise<string | null> {
  const candidates = new Set<string>([key]);
  const objKey = normalizeR2ObjectKey(key);
  if (objKey) {
    candidates.add(`media://${objKey}`);
    candidates.add(`/api/media/${objKey}`);
  }

  for (const cand of candidates) {
    const cached = memoryMediaCache.get(cand);
    if (cached?.dataUrl) return cached.dataUrl;
  }

  for (const cand of candidates) {
    try {
      const raw = localStorage.getItem(`ff_media:${cand}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.dataUrl) {
          memoryMediaCache.set(cand, parsed);
          return parsed.dataUrl;
        }
      }
    } catch {
      // ignore
    }
  }

  try {
    const db = await openMediaDB();
    for (const cand of candidates) {
      const res = await new Promise<{ key: string; dataUrl: string; fileName?: string } | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(cand);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }
      );
      if (res?.dataUrl) {
        memoryMediaCache.set(cand, { dataUrl: res.dataUrl, fileName: res.fileName });
        return res.dataUrl;
      }
    }
  } catch (err) {
    console.warn("Gagal membaca media dari IndexedDB:", err);
  }

  return null;
}

/**
 * Memastikan file benar-benar dapat dibuka (cek R2 via HEAD; jika 404 cek cache lokal &
 * auto-migrate upload ke R2 jika ketemu). Mengembalikan URL yang aman dibuka atau null jika tidak ditemukan.
 */
export async function resolveVerifiedMediaUrl(
  rawKey?: string,
  fileName?: string
): Promise<{ url: string; source: "r2" | "local" | "direct" } | null> {
  if (!rawKey) return null;
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return { url: trimmed, source: "direct" };
  }

  const r2Url = getR2MediaUrl(trimmed, false);
  if (r2Url && typeof fetch !== "undefined") {
    try {
      const headRes = await fetch(r2Url, { method: "HEAD" });
      if (headRes.ok) {
        return { url: r2Url, source: "r2" };
      }
    } catch {
      // fallback to local check
    }
  }

  const localDataUrl = await readLocalMediaOnly(trimmed);
  if (localDataUrl) {
    // Auto-migrate ke R2 di background jika file sebelumnya hanya tersimpan lokal
    if (r2Url) {
      void uploadMediaToR2(trimmed, localDataUrl, fileName);
    }
    return { url: localDataUrl, source: "local" };
  }

  if (
    (trimmed.startsWith("http://") || trimmed.startsWith("https://")) &&
    !isStoredInR2(trimmed)
  ) {
    return { url: trimmed, source: "direct" };
  }

  return null;
}

export async function deleteMediaFromR2(rawKey: string): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return;
  const r2Url = getR2MediaUrl(rawKey, false);
  if (!r2Url) return;
  try {
    await fetch(r2Url, { method: "DELETE" });
  } catch {
    // best-effort delete
  }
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
    // Ignore localStorage quota exceeded; IndexedDB + R2 handle large blobs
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

  // Upload langsung ke Cloudflare R2 Bucket melalui Worker API
  const uploadedR2Url = await uploadMediaToR2(key, dataUrl, fileName);
  if (uploadedR2Url) {
    memoryMediaCache.set(uploadedR2Url, { dataUrl, fileName });
    try {
      const db = await openMediaDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).put({
          key: uploadedR2Url,
          dataUrl,
          fileName: fileName || uploadedR2Url,
          savedAt: new Date().toISOString(),
        });
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // ignore secondary local index error
    }
    return uploadedR2Url;
  }

  return key;
}

export async function getMediaLocally(key?: string): Promise<string | null> {
  if (!key) return null;
  if (key.startsWith("data:") || key.startsWith("blob:")) {
    return key;
  }

  // Untuk URL R2 atau key media://, cek cache lokal dulu jika ada agar cepat & tetap jalan walau file belum di R2
  const localHit = await readLocalMediaOnly(key);
  if (localHit) {
    return localHit;
  }

  if (
    key.startsWith("http://") ||
    key.startsWith("https://") ||
    key.startsWith("/api/media/")
  ) {
    return key;
  }

  // Fallback lintas device/browser: ambil langsung dari Cloudflare R2 via Worker
  const r2Url = getR2MediaUrl(key, false);
  if (r2Url) return r2Url;

  return null;
}

export async function fetchMediaAsDataUrl(urlOrKey?: string): Promise<string | null> {
  if (!urlOrKey) return null;
  const resolved = await getMediaLocally(urlOrKey);
  if (!resolved) return null;
  if (resolved.startsWith("data:")) return resolved;

  try {
    const res = await fetch(resolved);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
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
  await deleteMediaFromR2(key);
}
