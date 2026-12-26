import { logAudit } from "./notificationService";
import {
  fetchMediaAsDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "./mediaStorageService";
import { isSupabaseConfigured, supabase } from "./supabase";

const REFUND_BANKS_KEY = "fieldforce:org_refund_banks";
const USER_SIGNATURES_KEY = "fieldforce:org_user_signatures";
const LETTERHEAD_KEY = "fieldforce:org_letterhead";
const APP_BRANDING_KEY = "fieldforce:org_app_branding";

const SUPABASE_KEY_BANKS = "ORG_REFUND_BANKS";
const SUPABASE_KEY_SIGNATURES = "ORG_USER_SIGNATURES";
const SUPABASE_KEY_LETTERHEAD = "ORG_LETTERHEAD";
const SUPABASE_KEY_BRANDING = "ORG_APP_BRANDING";

export interface RefundBankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  notes?: string;
  isDefault: boolean;
  updatedAt?: string;
}

export interface UserSignatureRecord {
  id: string;
  userCode: string;
  userName: string;
  userRole: string;
  signatureKey: string;
  signatureName: string;
  /** Ringan PNG/JPEG dataUrl (<= 420px) agar jsPDF sync langsung bisa render gambar TTD tanpa delay */
  signatureDataUrl?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface CompanyLetterheadConfig {
  companyName: string;
  divisionSubtitle: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  logoKey?: string;
  logoName?: string;
  /** Ringan PNG/JPEG dataUrl (<= 360px) agar jsPDF sync langsung bisa render logo kop surat */
  logoDataUrl?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_LETTERHEAD_CONFIG: CompanyLetterheadConfig = {
  companyName: "PT. GFF BLESSCOM INDONESIA",
  divisionSubtitle: "FieldForce Operations & Trade Marketing",
  address: "Jl. Raya Operasional No. 1, Surabaya, Jawa Timur",
  phone: "(031) 555-0199",
  email: "operasional@gffblesscom.co.id",
  website: "www.daysheet.id",
};

export interface AppBrandingConfig {
  brandName: string;
  systemName: string;
  logoKey?: string;
  logoName?: string;
  logoDataUrl?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_APP_BRANDING: AppBrandingConfig = {
  brandName: "GFF BLESSCOM",
  systemName: "FieldForce Hub",
};

// Cache memori untuk akses sinkron di generator PDF (jsPDF) & UI branding
let cachedBanks: RefundBankAccount[] | null = null;
let cachedSignatures: UserSignatureRecord[] | null = null;
let cachedLetterhead: CompanyLetterheadConfig | null = null;
let cachedBranding: AppBrandingConfig | null = null;

function notifyOrgConfigChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
  }
}

async function upsertSettingJson(settingKey: string, settingName: string, payload: unknown, actorName: string) {
  if (!isSupabaseConfigured || !supabase) return;
  const { error } = await supabase.from("attendance_settings").upsert(
    {
      setting_key: settingKey,
      setting_name: settingName,
      work_start_time: "08:00:00",
      safe_grace_minutes: 2,
      alert_threshold_minutes: 2,
      warning_threshold_minutes: 30,
      is_active: false,
      description: JSON.stringify(payload),
      updated_by: actorName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "setting_key" }
  );
  if (error) {
    console.warn(`Supabase upsertSettingJson (${settingKey}) error:`, error.message);
  }
}

async function fetchSettingJson<T>(settingKey: string): Promise<T | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("attendance_settings")
      .select("description")
      .eq("setting_key", settingKey)
      .maybeSingle();
    if (error || !data?.description) return null;
    return JSON.parse(data.description) as T;
  } catch {
    return null;
  }
}

/**
 * Resize gambar (logo / TTD) sambil MENJAGA transparansi PNG agar ringan disimpan di cache & tajam di PDF.
 */
export async function compressTransparentAsset(
  file: File,
  maxEdge = 420
): Promise<{ dataUrl: string; mime: "image/png" | "image/jpeg" }> {
  const isPng =
    file.type === "image/png" ||
    file.type === "image/svg+xml" ||
    file.type === "image/webp" ||
    /\.(png|svg|webp)$/i.test(file.name);
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Gagal membaca file gambar"));
    reader.readAsDataURL(file);
  });

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve({ dataUrl: rawUrl, mime: isPng ? "image/png" : "image/jpeg" });
        return;
      }
      if (!isPng) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      const mime: "image/png" | "image/jpeg" = isPng ? "image/png" : "image/jpeg";
      const out = isPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.86);
      resolve({ dataUrl: out, mime });
    };
    img.onerror = () => resolve({ dataUrl: rawUrl, mime: isPng ? "image/png" : "image/jpeg" });
    img.src = rawUrl;
  });
}

// =========================================================================
// 1. REKENING BANK REFUND FC (MULTIPLE + DEFAULT)
// =========================================================================
export function formatBankAccountLabel(b: RefundBankAccount): string {
  const base = `${b.bankName.trim()} - ${b.accountNumber.trim()} a.n. ${b.accountHolder.trim()}`;
  return b.notes?.trim() ? `${base} (${b.notes.trim()})` : base;
}

export function getRefundBankAccountsSync(): RefundBankAccount[] {
  if (cachedBanks) return cachedBanks;
  try {
    const raw = localStorage.getItem(REFUND_BANKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        cachedBanks = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export async function fetchRefundBankAccounts(): Promise<RefundBankAccount[]> {
  const remote = await fetchSettingJson<RefundBankAccount[]>(SUPABASE_KEY_BANKS);
  if (Array.isArray(remote)) {
    cachedBanks = remote;
    try {
      localStorage.setItem(REFUND_BANKS_KEY, JSON.stringify(remote));
    } catch {
      // ignore
    }
    return remote;
  }
  return getRefundBankAccountsSync();
}

export function getDefaultRefundBankAccount(list?: RefundBankAccount[]): RefundBankAccount | null {
  const items = list || getRefundBankAccountsSync();
  if (items.length === 0) return null;
  return items.find((b) => b.isDefault) || items[0];
}

export async function saveRefundBankAccount(
  payload: Omit<RefundBankAccount, "id" | "updatedAt"> & { id?: string },
  actorName = "FC"
): Promise<{ list: RefundBankAccount[]; saved: RefundBankAccount }> {
  const current = await fetchRefundBankAccounts();
  const nowIso = new Date().toISOString();
  const makeDefault = payload.isDefault || current.length === 0;
  const id = payload.id || `BANK-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`;

  const saved: RefundBankAccount = {
    id,
    bankName: payload.bankName.trim().toUpperCase(),
    accountNumber: payload.accountNumber.trim(),
    accountHolder: payload.accountHolder.trim(),
    notes: payload.notes?.trim() || undefined,
    isDefault: makeDefault,
    updatedAt: nowIso,
  };

  let next = current.some((b) => b.id === id)
    ? current.map((b) => (b.id === id ? saved : b))
    : [...current, saved];

  if (makeDefault) {
    next = next.map((b) => ({ ...b, isDefault: b.id === id }));
  } else if (!next.some((b) => b.isDefault) && next.length > 0) {
    next[0] = { ...next[0], isDefault: true };
  }

  cachedBanks = next;
  localStorage.setItem(REFUND_BANKS_KEY, JSON.stringify(next));
  await upsertSettingJson(SUPABASE_KEY_BANKS, "Daftar Rekening Refund FC", next, actorName);

  logAudit({
    actorName,
    actorRole: "FC",
    action: "SAVE_REFUND_BANK",
    module: "Setting",
    detail: `Simpan rekening refund ${formatBankAccountLabel(saved)}${saved.isDefault ? " [DEFAULT]" : ""}`,
  });
  notifyOrgConfigChanged();
  return { list: next, saved };
}

export async function setDefaultRefundBankAccount(
  id: string,
  actorName = "FC"
): Promise<RefundBankAccount[]> {
  const current = await fetchRefundBankAccounts();
  const next = current.map((b) => ({ ...b, isDefault: b.id === id }));
  cachedBanks = next;
  localStorage.setItem(REFUND_BANKS_KEY, JSON.stringify(next));
  await upsertSettingJson(SUPABASE_KEY_BANKS, "Daftar Rekening Refund FC", next, actorName);
  notifyOrgConfigChanged();
  return next;
}

export async function deleteRefundBankAccount(
  id: string,
  actorName = "FC"
): Promise<RefundBankAccount[]> {
  const current = await fetchRefundBankAccounts();
  const next = current.filter((b) => b.id !== id);
  if (next.length > 0 && !next.some((b) => b.isDefault)) {
    next[0] = { ...next[0], isDefault: true };
  }
  cachedBanks = next;
  localStorage.setItem(REFUND_BANKS_KEY, JSON.stringify(next));
  await upsertSettingJson(SUPABASE_KEY_BANKS, "Daftar Rekening Refund FC", next, actorName);
  notifyOrgConfigChanged();
  return next;
}

// =========================================================================
// 2. TANDA TANGAN DIGITAL (GAMBAR TTD) PER USER
// =========================================================================
export function getUserSignaturesSync(): UserSignatureRecord[] {
  if (cachedSignatures) return cachedSignatures;
  try {
    const raw = localStorage.getItem(USER_SIGNATURES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        cachedSignatures = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export async function fetchUserSignatures(): Promise<UserSignatureRecord[]> {
  const remote = await fetchSettingJson<UserSignatureRecord[]>(SUPABASE_KEY_SIGNATURES);
  const local = getUserSignaturesSync();
  const list = Array.isArray(remote) ? remote : local;

  // Pastikan dataUrl untuk PDF ter-hydrate dari cache lokal / IndexedDB / R2
  const hydrated = await Promise.all(
    list.map(async (sig) => {
      if (sig.signatureDataUrl?.startsWith("data:image/")) return sig;
      const localMatch = local.find(
        (l) => l.id === sig.id && l.signatureDataUrl?.startsWith("data:image/")
      );
      if (localMatch?.signatureDataUrl) {
        return { ...sig, signatureDataUrl: localMatch.signatureDataUrl };
      }
      if (sig.signatureKey) {
        const localUrl = await getMediaLocally(sig.signatureKey);
        if (localUrl?.startsWith("data:image/")) {
          return { ...sig, signatureDataUrl: localUrl };
        }
        const fetched = await fetchMediaAsDataUrl(sig.signatureKey);
        if (fetched?.startsWith("data:image/")) {
          return { ...sig, signatureDataUrl: fetched };
        }
      }
      return sig;
    })
  );

  cachedSignatures = hydrated;
  try {
    localStorage.setItem(USER_SIGNATURES_KEY, JSON.stringify(hydrated));
  } catch {
    // ignore quota error
  }
  return hydrated;
}

export async function uploadAndSaveUserSignature(
  target: { userCode: string; userName: string; userRole: string },
  file: File,
  actorName = "FC"
): Promise<UserSignatureRecord[]> {
  const { dataUrl, mime } = await compressTransparentAsset(file, 420);
  const ext = mime === "image/png" ? "png" : "jpg";
  const key = generateMediaKey("signatures", target.userCode || target.userName, ext);
  const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
  const finalKey = savedUrl.startsWith("/api/media/") ? savedUrl : key;

  const current = await fetchUserSignatures();
  const normCode = (target.userCode || "").trim().toLowerCase();
  const normName = (target.userName || "").trim().toLowerCase();
  const record: UserSignatureRecord = {
    id: `SIG-${target.userCode || Date.now()}`,
    userCode: target.userCode,
    userName: target.userName,
    userRole: target.userRole,
    signatureKey: finalKey,
    signatureName: file.name,
    signatureDataUrl: dataUrl,
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };

  const exists = current.some(
    (s) =>
      (normCode && s.userCode.trim().toLowerCase() === normCode) ||
      s.userName.trim().toLowerCase() === normName
  );
  const next = exists
    ? current.map((s) =>
        (normCode && s.userCode.trim().toLowerCase() === normCode) ||
        s.userName.trim().toLowerCase() === normName
          ? record
          : s
      )
    : [...current, record];

  cachedSignatures = next;
  try {
    localStorage.setItem(USER_SIGNATURES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }

  // Simpan ke Supabase (tanpa duplikasi dataUrl besar jika sudah tersimpan di R2; jika belum R2 tetap sertakan dataUrl)
  const dbPayload = next.map((s) => ({
    ...s,
    signatureDataUrl:
      s.signatureKey.startsWith("/api/media/") && (s.signatureDataUrl?.length || 0) > 220000
        ? undefined
        : s.signatureDataUrl,
  }));
  await upsertSettingJson(SUPABASE_KEY_SIGNATURES, "Tanda Tangan Digital User", dbPayload, actorName);

  logAudit({
    actorName,
    actorRole: "FC",
    action: "UPLOAD_USER_SIGNATURE",
    module: "Setting",
    detail: `Upload gambar TTD untuk ${target.userName} (${target.userRole})`,
  });
  notifyOrgConfigChanged();
  return next;
}

export async function deleteUserSignature(
  userCodeOrId: string,
  actorName = "FC"
): Promise<UserSignatureRecord[]> {
  const current = await fetchUserSignatures();
  const next = current.filter((s) => s.id !== userCodeOrId && s.userCode !== userCodeOrId);
  cachedSignatures = next;
  try {
    localStorage.setItem(USER_SIGNATURES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  const dbPayload = next.map((s) => ({
    ...s,
    signatureDataUrl:
      s.signatureKey.startsWith("/api/media/") && (s.signatureDataUrl?.length || 0) > 220000
        ? undefined
        : s.signatureDataUrl,
  }));
  await upsertSettingJson(SUPABASE_KEY_SIGNATURES, "Tanda Tangan Digital User", dbPayload, actorName);
  notifyOrgConfigChanged();
  return next;
}

/**
 * Cari gambar TTD (dataUrl) secara sinkron untuk PDF berdasarkan userCode, nama lengkap, atau role (misal "FC" / "TS1" / "HO").
 */
export function findUserSignatureDataUrl(query: {
  userCode?: string;
  name?: string;
  role?: string;
}): string | null {
  const list = getUserSignaturesSync();
  if (list.length === 0) return null;

  const qCode = (query.userCode || "").trim().toLowerCase();
  const qName = (query.name || "").trim().toLowerCase();
  const qRole = (query.role || "").trim().toLowerCase();

  // 1) Cocok persis userCode
  if (qCode) {
    const byCode = list.find(
      (s) => s.userCode.trim().toLowerCase() === qCode && s.signatureDataUrl
    );
    if (byCode?.signatureDataUrl) return byCode.signatureDataUrl;
  }

  // 2) Cocok nama persis atau substring (misal "TS Surabaya (TS1)" mengandung nama/kode)
  if (qName) {
    const exactName = list.find(
      (s) => s.userName.trim().toLowerCase() === qName && s.signatureDataUrl
    );
    if (exactName?.signatureDataUrl) return exactName.signatureDataUrl;

    const partialName = list.find(
      (s) =>
        s.signatureDataUrl &&
        (qName.includes(s.userName.trim().toLowerCase()) ||
          s.userName.trim().toLowerCase().includes(qName) ||
          (s.userCode && qName.includes(s.userCode.trim().toLowerCase())))
    );
    if (partialName?.signatureDataUrl) return partialName.signatureDataUrl;
  }

  // 3) Fallback berdasarkan role spesifik (hanya untuk peran tunggal seperti FC / HO)
  if (qRole && (qRole === "fc" || qRole === "ho" || qRole === "admin")) {
    const byRole = list.find(
      (s) => s.userRole.trim().toLowerCase() === qRole && s.signatureDataUrl
    );
    if (byRole?.signatureDataUrl) return byRole.signatureDataUrl;
  }

  return null;
}

// =========================================================================
// 3. KOP SURAT FORMAL & IDENTITAS PERUSAHAAN
// =========================================================================
export function getLetterheadConfigSync(): CompanyLetterheadConfig {
  if (cachedLetterhead) return cachedLetterhead;
  try {
    const raw = localStorage.getItem(LETTERHEAD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const merged: CompanyLetterheadConfig = { ...DEFAULT_LETTERHEAD_CONFIG, ...parsed };
        cachedLetterhead = merged;
        return merged;
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_LETTERHEAD_CONFIG;
}

export async function fetchLetterheadConfig(): Promise<CompanyLetterheadConfig> {
  const remote = await fetchSettingJson<CompanyLetterheadConfig>(SUPABASE_KEY_LETTERHEAD);
  const local = getLetterheadConfigSync();
  let merged: CompanyLetterheadConfig = remote
    ? { ...DEFAULT_LETTERHEAD_CONFIG, ...remote }
    : local;

  if (!merged.logoDataUrl?.startsWith("data:image/") && merged.logoKey) {
    if (local.logoKey === merged.logoKey && local.logoDataUrl?.startsWith("data:image/")) {
      merged = { ...merged, logoDataUrl: local.logoDataUrl };
    } else {
      const localUrl = await getMediaLocally(merged.logoKey);
      if (localUrl?.startsWith("data:image/")) {
        merged = { ...merged, logoDataUrl: localUrl };
      } else {
        const fetched = await fetchMediaAsDataUrl(merged.logoKey);
        if (fetched?.startsWith("data:image/")) {
          merged = { ...merged, logoDataUrl: fetched };
        }
      }
    }
  }

  cachedLetterhead = merged;
  try {
    localStorage.setItem(LETTERHEAD_KEY, JSON.stringify(merged));
  } catch {
    // ignore
  }
  return merged;
}

export async function uploadLetterheadLogo(
  file: File
): Promise<{ logoKey: string; logoName: string; logoDataUrl: string }> {
  const { dataUrl, mime } = await compressTransparentAsset(file, 360);
  const ext = mime === "image/png" ? "png" : "jpg";
  const key = generateMediaKey("branding", "company-logo", ext);
  let finalKey = key;
  try {
    const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
    if (savedUrl.startsWith("/api/media/")) finalKey = savedUrl;
  } catch (err) {
    console.warn("uploadLetterheadLogo storage fallback:", err);
  }
  return { logoKey: finalKey, logoName: file.name, logoDataUrl: dataUrl };
}

export async function saveLetterheadConfig(
  cfg: CompanyLetterheadConfig,
  actorName = "FC"
): Promise<CompanyLetterheadConfig> {
  const clean: CompanyLetterheadConfig = {
    companyName: cfg.companyName.trim() || DEFAULT_LETTERHEAD_CONFIG.companyName,
    divisionSubtitle: cfg.divisionSubtitle.trim(),
    address: cfg.address.trim(),
    phone: cfg.phone.trim(),
    email: cfg.email.trim(),
    website: cfg.website.trim(),
    logoKey: cfg.logoKey,
    logoName: cfg.logoName,
    logoDataUrl: cfg.logoDataUrl,
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };

  cachedLetterhead = clean;
  try {
    localStorage.setItem(LETTERHEAD_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }

  // Simpan logoDataUrl terkompresi langsung ke Supabase agar selalu muncul instan di localhost & production
  const dbPayload: CompanyLetterheadConfig = {
    ...clean,
    logoDataUrl:
      clean.logoKey?.startsWith("/api/media/") && (clean.logoDataUrl?.length || 0) > 220000
        ? undefined
        : clean.logoDataUrl,
  };
  await upsertSettingJson(SUPABASE_KEY_LETTERHEAD, "Pengaturan Kop Surat Perusahaan", dbPayload, actorName);

  logAudit({
    actorName,
    actorRole: "FC",
    action: "SAVE_LETTERHEAD",
    module: "Setting",
    detail: `Kop surat diperbarui: ${clean.companyName}`,
  });
  notifyOrgConfigChanged();
  return clean;
}

// =========================================================================
// 4. BRANDING APLIKASI (NAMA PERUSAHAAN, NAMA SISTEM & LOGO SIDEBAR - ADMIN)
// =========================================================================
export function getBrandInitials(name?: string): string {
  const words = (name || "FF")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "FF";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ""}${words[1][0] || ""}`.toUpperCase();
}

export function getAppBrandingSync(): AppBrandingConfig {
  if (cachedBranding) return cachedBranding;
  try {
    const raw = localStorage.getItem(APP_BRANDING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const merged: AppBrandingConfig = { ...DEFAULT_APP_BRANDING, ...parsed };
        cachedBranding = merged;
        return merged;
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_APP_BRANDING;
}

export async function fetchAppBranding(): Promise<AppBrandingConfig> {
  const remote = await fetchSettingJson<AppBrandingConfig>(SUPABASE_KEY_BRANDING);
  const local = getAppBrandingSync();
  let merged: AppBrandingConfig = remote ? { ...DEFAULT_APP_BRANDING, ...remote } : local;

  if (!merged.logoDataUrl?.startsWith("data:image/") && merged.logoKey) {
    if (local.logoKey === merged.logoKey && local.logoDataUrl?.startsWith("data:image/")) {
      merged = { ...merged, logoDataUrl: local.logoDataUrl };
    } else {
      const localUrl = await getMediaLocally(merged.logoKey);
      if (localUrl?.startsWith("data:image/")) {
        merged = { ...merged, logoDataUrl: localUrl };
      } else {
        const fetched = await fetchMediaAsDataUrl(merged.logoKey);
        if (fetched?.startsWith("data:image/")) {
          merged = { ...merged, logoDataUrl: fetched };
        }
      }
    }
  }

  cachedBranding = merged;
  try {
    localStorage.setItem(APP_BRANDING_KEY, JSON.stringify(merged));
  } catch {
    // ignore
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fieldforce:branding-changed", { detail: merged }));
  }
  return merged;
}

export async function uploadAppBrandLogo(
  file: File
): Promise<{ logoKey: string; logoName: string; logoDataUrl: string }> {
  const { dataUrl, mime } = await compressTransparentAsset(file, 280);
  const ext = mime === "image/png" ? "png" : "jpg";
  const key = generateMediaKey("branding", "app-logo", ext);
  let finalKey = key;
  try {
    const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
    if (savedUrl.startsWith("/api/media/")) finalKey = savedUrl;
  } catch (err) {
    console.warn("uploadAppBrandLogo storage fallback:", err);
  }
  return { logoKey: finalKey, logoName: file.name, logoDataUrl: dataUrl };
}

export async function saveAppBranding(
  cfg: AppBrandingConfig,
  actorName = "Administrator"
): Promise<AppBrandingConfig> {
  const clean: AppBrandingConfig = {
    brandName: cfg.brandName.trim() || DEFAULT_APP_BRANDING.brandName,
    systemName: cfg.systemName.trim() || DEFAULT_APP_BRANDING.systemName,
    logoKey: cfg.logoKey,
    logoName: cfg.logoName,
    logoDataUrl: cfg.logoDataUrl,
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  };

  cachedBranding = clean;
  try {
    localStorage.setItem(APP_BRANDING_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }

  const dbPayload: AppBrandingConfig = {
    ...clean,
    logoDataUrl:
      clean.logoKey?.startsWith("/api/media/") && (clean.logoDataUrl?.length || 0) > 220000
        ? undefined
        : clean.logoDataUrl,
  };
  await upsertSettingJson(
    SUPABASE_KEY_BRANDING,
    "Pengaturan Branding Aplikasi & Perusahaan",
    dbPayload,
    actorName
  );

  logAudit({
    actorName,
    actorRole: "ALL",
    action: "SAVE_APP_BRANDING",
    module: "Setting Sistem",
    detail: `Branding diperbarui: ${clean.brandName} - ${clean.systemName}`,
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fieldforce:branding-changed", { detail: clean }));
  }
  notifyOrgConfigChanged();
  return clean;
}

/**
 * Preload semua aset organisasi (Kop Surat + Logo, Gambar TTD, Rekening Refund, Branding Aplikasi) dari Supabase/R2
 * agar sinkron di semua perangkat dan siap langsung dipakai generator PDF & UI.
 */
export async function preloadOrgAssetsForPdf(): Promise<void> {
  await Promise.all([
    fetchRefundBankAccounts(),
    fetchUserSignatures(),
    fetchLetterheadConfig(),
    fetchAppBranding(),
  ]);
}
