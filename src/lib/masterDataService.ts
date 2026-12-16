import {
  INITIAL_CITY_TS_MAPPINGS,
  INITIAL_HOLIDAYS,
  INITIAL_MASTER_SKUS,
} from "../data/masterSkuData";
import { logAudit } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { AttendanceSettings } from "./attendanceService";
import type { CityTsMapping, HolidayItem, SellOutRecord, SkuItem } from "../types";

const SKU_STORAGE_KEY = "fieldforce:master_skus";
const HOLIDAY_STORAGE_KEY = "fieldforce:holidays";
const CITY_TS_STORAGE_KEY = "fieldforce:city_ts_mappings";
const SELLOUT_STORAGE_KEY = "fieldforce:sellout_records";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

// =========================================================================
// 1. MASTER SKU (59 Produk - tidak menggunakan barcode sebagai PK)
// =========================================================================
export async function fetchMasterSkus(): Promise<SkuItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("master_skus")
        .select("*")
        .order("id", { ascending: true });
      if (!error && data && data.length > 0) {
        const mapped: SkuItem[] = data.map((d: any) => ({
          id: d.id,
          barcode: d.barcode,
          itemName: d.item_name,
          brand: d.brand || "",
          active: d.active ?? true,
        }));
        localStorage.setItem(SKU_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch {
      // fallback local
    }
  }
  try {
    const raw = localStorage.getItem(SKU_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(SKU_STORAGE_KEY, JSON.stringify(INITIAL_MASTER_SKUS));
  return INITIAL_MASTER_SKUS;
}

export async function saveMasterSku(sku: SkuItem, actorName = "Admin"): Promise<SkuItem[]> {
  const current = await fetchMasterSkus();
  const exists = current.some((s) => s.id === sku.id);
  const next = exists
    ? current.map((s) => (s.id === sku.id ? sku : s))
    : [...current, sku];
  localStorage.setItem(SKU_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("master_skus")
      .upsert(
        {
          id: sku.id,
          barcode: sku.barcode,
          item_name: sku.itemName,
          brand: sku.brand || sku.itemName.split(" ")[0],
          active: sku.active ?? true,
        },
        { onConflict: "id" }
      )
      .then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: exists ? "UPDATE_SKU" : "CREATE_SKU",
    module: "Master Data",
    detail: `${sku.id} (${sku.itemName})`,
  });
  notifyChange();
  return next;
}

export async function deleteMasterSku(skuId: string, actorName = "Admin"): Promise<SkuItem[]> {
  const current = await fetchMasterSkus();
  const next = current.filter((s) => s.id !== skuId);
  localStorage.setItem(SKU_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase.from("master_skus").delete().eq("id", skuId).then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: "DELETE_SKU",
    module: "Master Data",
    detail: `Hapus SKU ${skuId}`,
  });
  notifyChange();
  return next;
}

// =========================================================================
// 2. HOLIDAY SETTINGS (Nasional & Area)
// =========================================================================
export async function fetchHolidays(): Promise<HolidayItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("holidays")
        .select("*")
        .order("holiday_date", { ascending: true });
      if (!error && data && data.length > 0) {
        const mapped: HolidayItem[] = data.map((d: any) => ({
          id: d.id,
          date: d.holiday_date,
          name: d.name,
          scope: (d.scope as "Nasional" | "Area") || "Nasional",
          areaCode: d.area_code || undefined,
        }));
        localStorage.setItem(HOLIDAY_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch {
      // fallback
    }
  }
  try {
    const raw = localStorage.getItem(HOLIDAY_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(HOLIDAY_STORAGE_KEY, JSON.stringify(INITIAL_HOLIDAYS));
  return INITIAL_HOLIDAYS;
}

export async function saveHoliday(
  holiday: Omit<HolidayItem, "id"> & { id?: string },
  actorName = "Admin"
): Promise<HolidayItem[]> {
  const current = await fetchHolidays();
  const item: HolidayItem = {
    ...holiday,
    id: holiday.id || `HOL-${Date.now()}`,
  };
  const next = [...current.filter((h) => h.id !== item.id), item].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  localStorage.setItem(HOLIDAY_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("holidays")
      .insert({
        holiday_date: item.date,
        name: item.name,
        scope: item.scope,
        area_code: item.areaCode || null,
      })
      .then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: "ADD_HOLIDAY",
    module: "Master Data",
    detail: `${item.date} - ${item.name} (${item.scope})`,
  });
  notifyChange();
  return next;
}

export async function deleteHoliday(id: string, actorName = "Admin"): Promise<HolidayItem[]> {
  const current = await fetchHolidays();
  const next = current.filter((h) => h.id !== id);
  localStorage.setItem(HOLIDAY_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    void supabase.from("holidays").delete().eq("id", id).then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: "DELETE_HOLIDAY",
    module: "Master Data",
    detail: `Hapus hari libur ${id}`,
  });
  notifyChange();
  return next;
}

// =========================================================================
// 3. CITY -> TS MAPPINGS (Otomatis untuk SKP)
// =========================================================================
export async function fetchCityTsMappings(): Promise<CityTsMapping[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("city_ts_mappings")
        .select("*")
        .order("city", { ascending: true });
      if (!error && data && data.length > 0) {
        const mapped: CityTsMapping[] = data.map((d: any) => ({
          id: d.id,
          city: d.city,
          tsCode: d.ts_code,
          tsName: d.ts_name,
          areaGroup: d.area_group || undefined,
        }));
        localStorage.setItem(CITY_TS_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch {
      // fallback
    }
  }
  try {
    const raw = localStorage.getItem(CITY_TS_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(CITY_TS_STORAGE_KEY, JSON.stringify(INITIAL_CITY_TS_MAPPINGS));
  return INITIAL_CITY_TS_MAPPINGS;
}

export function getCachedCityTsMappings(): CityTsMapping[] {
  try {
    const raw = localStorage.getItem(CITY_TS_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return INITIAL_CITY_TS_MAPPINGS;
}

export function resolveTsForCity(city: string): { tsCode: string; tsName: string } {
  const mappings = getCachedCityTsMappings();
  const clean = (city || "").trim().toLowerCase();
  const match = mappings.find((m) => m.city.toLowerCase() === clean);
  if (match) return { tsCode: match.tsCode, tsName: match.tsName };
  if (clean.includes("malang") || clean.includes("probolinggo")) {
    return { tsCode: "TS2", tsName: "TS Malang & Sekitar (TS2)" };
  }
  if (clean.includes("jember") || clean.includes("banyuwangi")) {
    return { tsCode: "TS3", tsName: "TS Jember & Banyuwangi (TS3)" };
  }
  if (clean.includes("madiun") || clean.includes("kediri")) {
    return { tsCode: "TS4", tsName: "TS Madiun & Kediri (TS4)" };
  }
  if (clean.includes("denpasar") || clean.includes("bali") || clean.includes("mataram")) {
    return { tsCode: "TS5", tsName: "TS Bali & Nusra (TS5)" };
  }
  return { tsCode: "TS1", tsName: "TS Surabaya & Sekitar (TS1)" };
}

export async function saveCityTsMapping(
  mapping: Omit<CityTsMapping, "id"> & { id?: string },
  actorName = "Admin"
): Promise<CityTsMapping[]> {
  const current = await fetchCityTsMappings();
  const item: CityTsMapping = {
    ...mapping,
    id: mapping.id || `MAP-${Date.now()}`,
  };
  const next = [
    ...current.filter((m) => m.id !== item.id && m.city.toLowerCase() !== item.city.toLowerCase()),
    item,
  ].sort((a, b) => a.city.localeCompare(b.city));
  localStorage.setItem(CITY_TS_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("city_ts_mappings")
      .upsert(
        {
          city: item.city,
          ts_code: item.tsCode,
          ts_name: item.tsName,
          area_group: item.areaGroup || null,
        },
        { onConflict: "city" }
      )
      .then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: "SAVE_CITY_TS",
    module: "Master Data",
    detail: `${item.city} -> ${item.tsName}`,
  });
  notifyChange();
  return next;
}

export async function deleteCityTsMapping(id: string): Promise<CityTsMapping[]> {
  const current = await fetchCityTsMappings();
  const next = current.filter((m) => m.id !== id);
  localStorage.setItem(CITY_TS_STORAGE_KEY, JSON.stringify(next));
  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    void supabase.from("city_ts_mappings").delete().eq("id", id).then(() => undefined, () => undefined);
  }
  notifyChange();
  return next;
}

// =========================================================================
// 4. DATA SELL OUT COMPILATION
// =========================================================================
const INITIAL_SELLOUT: SellOutRecord[] = [
  {
    id: "SO-001",
    periodKey: "2026-09",
    area: "Surabaya",
    storeName: "Apotek Sehat Surabaya",
    barcode: "8993478101039",
    skuId: "SKU-001",
    itemName: "ACTIFED SYRUP 60ML",
    qty: 120,
    valueAmount: 7800000,
    uploadedBy: "Siti Firdaus",
    sourceFile: "sellout_sby_sep26.xlsx",
    createdAt: "2026-09-28",
  },
  {
    id: "SO-002",
    periodKey: "2026-09",
    area: "Denpasar",
    storeName: "Toko Denpasar Farma",
    barcode: "8991991161332",
    skuId: "SKU-038",
    itemName: "SENSODYNE TP FRESH MINT 100G",
    qty: 240,
    valueAmount: 9120000,
    uploadedBy: "Ni Putu Yuni Sartika S.Pd",
    sourceFile: "sellout_dps_sep26.xlsx",
    createdAt: "2026-09-28",
  },
];

export async function fetchSellOutRecords(): Promise<SellOutRecord[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("sellout_records")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data && data.length > 0) {
        const mapped: SellOutRecord[] = data.map((d: any) => ({
          id: d.id,
          periodKey: d.period_key,
          area: d.area,
          storeName: d.store_name,
          barcode: d.barcode || "",
          skuId: d.sku_id || undefined,
          itemName: d.item_name,
          qty: Number(d.qty || 0),
          valueAmount: Number(d.value_amount || 0),
          uploadedBy: d.uploaded_by || "System",
          sourceFile: d.source_file || undefined,
          createdAt: d.created_at,
        }));
        localStorage.setItem(SELLOUT_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch {
      // fallback
    }
  }
  try {
    const raw = localStorage.getItem(SELLOUT_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(SELLOUT_STORAGE_KEY, JSON.stringify(INITIAL_SELLOUT));
  return INITIAL_SELLOUT;
}

export async function addSellOutRecordsBatch(
  records: Omit<SellOutRecord, "id" | "createdAt">[],
  actorName: string
): Promise<SellOutRecord[]> {
  const current = await fetchSellOutRecords();
  const created: SellOutRecord[] = records.map((r, idx) => ({
    ...r,
    id: `SO-${Date.now()}-${idx}`,
    createdAt: new Date().toISOString(),
  }));
  const next = [...created, ...current];
  localStorage.setItem(SELLOUT_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && created.length > 0) {
    void supabase
      .from("sellout_records")
      .insert(
        created.map((r) => ({
          period_key: r.periodKey,
          area: r.area,
          store_name: r.storeName,
          barcode: r.barcode,
          sku_id: r.skuId || null,
          item_name: r.itemName,
          qty: r.qty,
          value_amount: r.valueAmount,
          uploaded_by: r.uploadedBy,
          source_file: r.sourceFile || null,
        }))
      )
      .then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "USER",
    action: "UPLOAD_SELLOUT",
    module: "Data Sell Out",
    detail: `Upload ${created.length} baris data sell out`,
  });
  notifyChange();
  return next;
}

export async function clearSellOutPeriod(periodKey: string, actorName: string): Promise<SellOutRecord[]> {
  const current = await fetchSellOutRecords();
  const next = current.filter((r) => r.periodKey !== periodKey);
  localStorage.setItem(SELLOUT_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("sellout_records")
      .delete()
      .eq("period_key", periodKey)
      .then(() => undefined, () => undefined);
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: "CLEAR_SELLOUT",
    module: "Data Sell Out",
    detail: `Hapus data periode ${periodKey}`,
  });
  notifyChange();
  return next;
}

// =========================================================================
// 5. SAVE ATTENDANCE SETTINGS
// =========================================================================
export async function saveAttendanceSettings(
  settings: AttendanceSettings,
  actorName: string
): Promise<boolean> {
  try {
    localStorage.setItem("fieldforce:attendance_settings", JSON.stringify(settings));
  } catch {
    // ignore
  }
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from("attendance_settings").upsert(
        {
          setting_key: settings.settingKey || "DEFAULT",
          setting_name: settings.settingName,
          work_start_time: settings.workStartTime,
          safe_grace_minutes: settings.safeGraceMinutes,
          alert_threshold_minutes: settings.alertThresholdMinutes,
          warning_threshold_minutes: settings.warningThresholdMinutes,
          description: settings.description || "",
          updated_by: actorName,
          is_active: true,
        },
        { onConflict: "setting_key" }
      );
    } catch {
      // ignore
    }
  }
  logAudit({
    actorName,
    actorRole: "MASTER",
    action: "UPDATE_ATTENDANCE_SETTINGS",
    module: "Settings",
    detail: `Jam masuk ${settings.workStartTime}, Safe <= ${settings.safeGraceMinutes} mnt, Warning > ${settings.warningThresholdMinutes} mnt`,
  });
  notifyChange();
  return true;
}
