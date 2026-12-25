import {
  INITIAL_CITY_TS_MAPPINGS,
  INITIAL_MASTER_SKUS,
} from "../data/masterSkuData";
import { logAudit } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { AttendanceSettings } from "./attendanceService";
import type {
  CarryOverPolicy,
  CityTsMapping,
  HolidayItem,
  SellOutRecord,
  SkuItem,
  WeeklyOffDivision,
  WeeklyOffSchedule,
} from "../types";

const SKU_STORAGE_KEY = "fieldforce:master_skus";
const HOLIDAY_STORAGE_KEY = "fieldforce:holidays";
const CITY_TS_STORAGE_KEY = "fieldforce:city_ts_mappings";
const SELLOUT_STORAGE_KEY = "fieldforce:sellout_records";
const WEEKLY_OFF_STORAGE_KEY = "fieldforce:weekly_off_schedules";
const CARRY_OVER_STORAGE_KEY = "fieldforce:carry_over_policies";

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
    const { error } = await supabase.from("master_skus").upsert(
      {
        id: sku.id,
        barcode: sku.barcode,
        item_name: sku.itemName,
        brand: sku.brand || sku.itemName.split(" ")[0],
        active: sku.active ?? true,
      },
      { onConflict: "id" }
    );
    if (error) {
      console.warn("master_skus upsert error:", error.message);
    }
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
    const { error } = await supabase.from("master_skus").delete().eq("id", skuId);
    if (error) {
      console.warn("master_skus delete error:", error.message);
    }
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
      if (!error && data) {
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
    } catch (err) {
      console.warn("fetchHolidays error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(HOLIDAY_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

export async function saveHoliday(
  holiday: Omit<HolidayItem, "id"> & { id?: string },
  actorName = "Admin"
): Promise<HolidayItem[]> {
  const current = await fetchHolidays();
  const isEditingUuid = Boolean(holiday.id && /^[0-9a-f-]{36}$/i.test(holiday.id));
  const isEditingLocal = Boolean(holiday.id && current.some((h) => h.id === holiday.id));
  let persistedId = holiday.id || `HOL-${Date.now()}`;

  if (isSupabaseConfigured && supabase) {
    if (isEditingUuid && holiday.id) {
      const { error: updErr } = await supabase
        .from("holidays")
        .update({
          holiday_date: holiday.date,
          name: holiday.name,
          scope: holiday.scope,
          area_code: holiday.areaCode || null,
        })
        .eq("id", holiday.id);
      if (updErr) {
        console.warn("holidays update error:", updErr.message);
      }
    } else {
      const { data: inserted, error: insertErr } = await supabase
        .from("holidays")
        .insert({
          holiday_date: holiday.date,
          name: holiday.name,
          scope: holiday.scope,
          area_code: holiday.areaCode || null,
        })
        .select("id")
        .single();
      if (insertErr) {
        console.warn("holidays insert error:", insertErr.message);
      } else if (inserted?.id) {
        persistedId = inserted.id;
      }
    }
  }

  const item: HolidayItem = {
    ...holiday,
    id: persistedId,
  };
  const next = [...current.filter((h) => h.id !== (holiday.id || item.id)), item].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  localStorage.setItem(HOLIDAY_STORAGE_KEY, JSON.stringify(next));

  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: isEditingUuid || isEditingLocal ? "EDIT_HOLIDAY" : "ADD_HOLIDAY",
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

export const REGIONAL_AREAS = ["East Java Bali Nusra", "Nasional"] as const;

/**
 * Daftar standar dropdown Area / Kota dari Master Mapping Kota -> TS + Area Regional
 * (otomatis ikut bertambah saat kota baru ditambahkan di Master Data).
 */
export function getAreaOptions(extraAreas: (string | undefined | null)[] = []): string[] {
  const seen = new Map<string, string>();
  const add = (val?: string | null) => {
    const clean = (val || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  };

  getCachedCityTsMappings().forEach((m) => add(m.city));
  REGIONAL_AREAS.forEach((a) => add(a));
  extraAreas.forEach((a) => add(a));

  const regionalSet = new Set(REGIONAL_AREAS.map((r) => r.toLowerCase()));
  const cities: string[] = [];
  const regionals: string[] = [];

  seen.forEach((label, key) => {
    if (regionalSet.has(key)) regionals.push(label);
    else cities.push(label);
  });

  cities.sort((a, b) => a.localeCompare(b));
  return [...cities, ...regionals];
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
  const isEditingUuid = Boolean(mapping.id && /^[0-9a-f-]{36}$/i.test(mapping.id));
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
    if (isEditingUuid && mapping.id) {
      void supabase
        .from("city_ts_mappings")
        .update({
          city: item.city,
          ts_code: item.tsCode,
          ts_name: item.tsName,
          area_group: item.areaGroup || null,
        })
        .eq("id", mapping.id)
        .then(() => undefined, () => undefined);
    } else {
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
  }
  logAudit({
    actorName,
    actorRole: "MASTER/FC",
    action: mapping.id ? "EDIT_CITY_TS" : "SAVE_CITY_TS",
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
export async function fetchSellOutRecords(): Promise<SellOutRecord[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("sellout_records")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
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
    } catch (err) {
      console.warn("fetchSellOutRecords error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(SELLOUT_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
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
// 5. SAVE ATTENDANCE SETTINGS + HISTORY PERUBAHAN JAM MASUK (PERMANEN)
// =========================================================================
const ATT_SETTINGS_HISTORY_KEY = "fieldforce:attendance_settings_history";
const ATT_HISTORY_PREFIX = "ATT_HISTORY:";

export interface AttendanceSettingHistoryItem {
  id: string;
  changedAt: string;
  changedBy: string;
  prevWorkStartTime: string;
  newWorkStartTime: string;
  prevEarlyCheckInMinutes: number;
  newEarlyCheckInMinutes: number;
  prevSafeGraceMinutes: number;
  newSafeGraceMinutes: number;
  prevAlertThresholdMinutes: number;
  newAlertThresholdMinutes: number;
  prevWarningThresholdMinutes: number;
  newWarningThresholdMinutes: number;
  note?: string;
}

function readLocalSettingsHistory(): AttendanceSettingHistoryItem[] {
  try {
    const raw = localStorage.getItem(ATT_SETTINGS_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveLocalSettingsHistory(list: AttendanceSettingHistoryItem[]) {
  try {
    localStorage.setItem(ATT_SETTINGS_HISTORY_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // ignore
  }
}

export async function fetchAttendanceSettingsHistory(): Promise<AttendanceSettingHistoryItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_settings")
        .select("*")
        .like("setting_key", `${ATT_HISTORY_PREFIX}%`)
        .order("setting_key", { ascending: false })
        .limit(80);

      if (!error && data) {
        const items: AttendanceSettingHistoryItem[] = [];
        data.forEach((row: any) => {
          try {
            const parsed = JSON.parse(row.description || "{}");
            if (parsed && parsed.newWorkStartTime) {
              items.push({
                id: String(row.setting_key || row.id),
                changedAt: parsed.changedAt || row.updated_at || new Date().toISOString(),
                changedBy: parsed.changedBy || row.updated_by || "Administrator",
                prevWorkStartTime: parsed.prevWorkStartTime || "08:00:00",
                newWorkStartTime: parsed.newWorkStartTime || row.work_start_time || "08:00:00",
                prevEarlyCheckInMinutes: Number(parsed.prevEarlyCheckInMinutes ?? 120),
                newEarlyCheckInMinutes: Number(parsed.newEarlyCheckInMinutes ?? 120),
                prevSafeGraceMinutes: Number(parsed.prevSafeGraceMinutes ?? 2),
                newSafeGraceMinutes: Number(parsed.newSafeGraceMinutes ?? row.safe_grace_minutes ?? 2),
                prevAlertThresholdMinutes: Number(parsed.prevAlertThresholdMinutes ?? 2),
                newAlertThresholdMinutes: Number(parsed.newAlertThresholdMinutes ?? row.alert_threshold_minutes ?? 2),
                prevWarningThresholdMinutes: Number(parsed.prevWarningThresholdMinutes ?? 30),
                newWarningThresholdMinutes: Number(parsed.newWarningThresholdMinutes ?? row.warning_threshold_minutes ?? 30),
                note: parsed.note || "",
              });
            }
          } catch {
            // skip malformed row
          }
        });
        items.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
        saveLocalSettingsHistory(items);
        return items;
      }
    } catch {
      // fallback local
    }
  }
  return readLocalSettingsHistory();
}

export async function saveAttendanceSettings(
  settings: AttendanceSettings,
  actorName: string,
  previousSettings?: AttendanceSettings,
  changeNote?: string
): Promise<AttendanceSettingHistoryItem[]> {
  let prev = previousSettings;
  if (!prev) {
    try {
      const raw = localStorage.getItem("fieldforce:attendance_settings");
      if (raw) prev = JSON.parse(raw);
    } catch {
      // ignore
    }
  }

  const normalizedWorkStart =
    settings.workStartTime.length === 5 ? `${settings.workStartTime}:00` : settings.workStartTime;
  const normalizedEarly = Math.max(0, Number(settings.earlyCheckInMinutes ?? 120));
  const normalized: AttendanceSettings = {
    ...settings,
    workStartTime: normalizedWorkStart,
    earlyCheckInMinutes: normalizedEarly,
  };

  try {
    localStorage.setItem("fieldforce:attendance_settings", JSON.stringify(normalized));
  } catch {
    // ignore
  }

  const nowIso = new Date().toISOString();
  const historyKey = `${ATT_HISTORY_PREFIX}${Date.now()}`;
  const historyEntry: AttendanceSettingHistoryItem = {
    id: historyKey,
    changedAt: nowIso,
    changedBy: actorName,
    prevWorkStartTime: prev?.workStartTime || "08:00:00",
    newWorkStartTime: normalizedWorkStart,
    prevEarlyCheckInMinutes: Number(prev?.earlyCheckInMinutes ?? 120),
    newEarlyCheckInMinutes: normalizedEarly,
    prevSafeGraceMinutes: Number(prev?.safeGraceMinutes ?? 2),
    newSafeGraceMinutes: normalized.safeGraceMinutes,
    prevAlertThresholdMinutes: Number(prev?.alertThresholdMinutes ?? 2),
    newAlertThresholdMinutes: normalized.alertThresholdMinutes,
    prevWarningThresholdMinutes: Number(prev?.warningThresholdMinutes ?? 30),
    newWarningThresholdMinutes: normalized.warningThresholdMinutes,
    note: (changeNote || "").trim(),
  };

  const encodedDescription = JSON.stringify({
    earlyCheckInMinutes: normalizedEarly,
    note: normalized.description || "",
  });

  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from("attendance_settings").upsert(
        {
          setting_key: normalized.settingKey || "DEFAULT",
          setting_name: normalized.settingName,
          work_start_time: normalizedWorkStart,
          safe_grace_minutes: normalized.safeGraceMinutes,
          alert_threshold_minutes: normalized.alertThresholdMinutes,
          warning_threshold_minutes: normalized.warningThresholdMinutes,
          description: encodedDescription,
          updated_by: actorName,
          is_active: true,
        },
        { onConflict: "setting_key" }
      );

      // Simpan snapshot riwayat perubahan jam (is_active: false agar tidak tercampur rule aktif)
      await supabase.from("attendance_settings").upsert(
        {
          setting_key: historyKey,
          setting_name: `Riwayat Perubahan Jam (${normalizedWorkStart.slice(0, 5)} WIB)`,
          work_start_time: normalizedWorkStart,
          safe_grace_minutes: normalized.safeGraceMinutes,
          alert_threshold_minutes: normalized.alertThresholdMinutes,
          warning_threshold_minutes: normalized.warningThresholdMinutes,
          description: JSON.stringify(historyEntry),
          updated_by: actorName,
          is_active: false,
        },
        { onConflict: "setting_key" }
      );
    } catch {
      // ignore
    }
  }

  const nextHistory = [historyEntry, ...readLocalSettingsHistory()];
  saveLocalSettingsHistory(nextHistory);

  logAudit({
    actorName,
    actorRole: "MASTER",
    action: "UPDATE_ATTENDANCE_SETTINGS",
    module: "Settings",
    detail: `Jam masuk ${historyEntry.prevWorkStartTime.slice(0, 5)} -> ${normalizedWorkStart.slice(0, 5)} WIB, Buka H-${normalizedEarly} mnt, Safe <= ${normalized.safeGraceMinutes} mnt, Warning > ${normalized.warningThresholdMinutes} mnt${historyEntry.note ? ` (${historyEntry.note})` : ""}`,
  });
  notifyChange();
  return nextHistory;
}

export async function updateAttendanceSettingsHistoryItem(
  id: string,
  updates: {
    newWorkStartTime: string;
    newEarlyCheckInMinutes: number;
    newSafeGraceMinutes: number;
    newAlertThresholdMinutes: number;
    newWarningThresholdMinutes: number;
    note?: string;
  },
  actorName: string,
  applyAsActive = false
): Promise<AttendanceSettingHistoryItem[]> {
  const current = await fetchAttendanceSettingsHistory();
  const normalizedStart =
    updates.newWorkStartTime.length === 5
      ? `${updates.newWorkStartTime}:00`
      : updates.newWorkStartTime;
  const normalizedEarly = Math.max(0, Number(updates.newEarlyCheckInMinutes ?? 120));

  let updatedItem: AttendanceSettingHistoryItem | null = null;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    updatedItem = {
      ...item,
      newWorkStartTime: normalizedStart,
      newEarlyCheckInMinutes: normalizedEarly,
      newSafeGraceMinutes: updates.newSafeGraceMinutes,
      newAlertThresholdMinutes: updates.newAlertThresholdMinutes,
      newWarningThresholdMinutes: updates.newWarningThresholdMinutes,
      note: (updates.note || "").trim(),
    };
    return updatedItem;
  });
  saveLocalSettingsHistory(next);

  if (isSupabaseConfigured && supabase && updatedItem) {
    const saved = updatedItem as AttendanceSettingHistoryItem;
    try {
      await supabase
        .from("attendance_settings")
        .update({
          setting_name: `Riwayat Perubahan Jam (${normalizedStart.slice(0, 5)} WIB)`,
          work_start_time: normalizedStart,
          safe_grace_minutes: saved.newSafeGraceMinutes,
          alert_threshold_minutes: saved.newAlertThresholdMinutes,
          warning_threshold_minutes: saved.newWarningThresholdMinutes,
          description: JSON.stringify(saved),
          updated_by: actorName,
        })
        .eq("setting_key", id);
    } catch {
      // ignore
    }
  }

  if (applyAsActive && updatedItem) {
    const saved = updatedItem as AttendanceSettingHistoryItem;
    const activePayload: AttendanceSettings = {
      settingKey: "DEFAULT",
      settingName: "Master Aturan Jam Masuk & Toleransi Lapangan",
      workStartTime: saved.newWorkStartTime,
      earlyCheckInMinutes: saved.newEarlyCheckInMinutes,
      safeGraceMinutes: saved.newSafeGraceMinutes,
      alertThresholdMinutes: saved.newAlertThresholdMinutes,
      warningThresholdMinutes: saved.newWarningThresholdMinutes,
      description: saved.note || "",
    };
    try {
      localStorage.setItem("fieldforce:attendance_settings", JSON.stringify(activePayload));
    } catch {
      // ignore
    }
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from("attendance_settings").upsert(
          {
            setting_key: "DEFAULT",
            setting_name: activePayload.settingName,
            work_start_time: activePayload.workStartTime,
            safe_grace_minutes: activePayload.safeGraceMinutes,
            alert_threshold_minutes: activePayload.alertThresholdMinutes,
            warning_threshold_minutes: activePayload.warningThresholdMinutes,
            description: JSON.stringify({
              earlyCheckInMinutes: activePayload.earlyCheckInMinutes,
              note: activePayload.description || "",
            }),
            updated_by: actorName,
            is_active: true,
          },
          { onConflict: "setting_key" }
        );
      } catch {
        // ignore
      }
    }
  }

  logAudit({
    actorName,
    actorRole: "MASTER",
    action: "EDIT_ATTENDANCE_SETTINGS_HISTORY",
    module: "Settings",
    detail: `Edit riwayat jam (${id}) -> ${normalizedStart.slice(0, 5)} WIB, Buka H-${normalizedEarly} mnt`,
  });
  notifyChange();
  return next;
}

export async function deleteAttendanceSettingsHistory(
  id: string,
  actorName: string
): Promise<AttendanceSettingHistoryItem[]> {
  const current = await fetchAttendanceSettingsHistory();
  const next = current.filter((item) => item.id !== id);
  saveLocalSettingsHistory(next);

  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from("attendance_settings").delete().eq("setting_key", id);
    } catch {
      // ignore
    }
  }
  logAudit({
    actorName,
    actorRole: "MASTER",
    action: "DELETE_ATTENDANCE_SETTINGS_HISTORY",
    module: "Settings",
    detail: `Hapus riwayat perubahan jam (${id})`,
  });
  notifyChange();
  return next;
}

// =========================================================================
// 6. JADWAL HARI LIBUR MINGGUAN (OFF) PER BULAN & PER ORANG (DIATUR FC / ADMIN)
// =========================================================================
export const WEEKLY_OFF_DIVISIONS: WeeklyOffDivision[] = ["FC", "MD", "MDPS", "Salesman"];

export const DEFAULT_WEEKLY_OFF_DAYS: Record<WeeklyOffDivision, number[]> = {
  FC: [0],       // Minggu
  MD: [0],       // Minggu
  MDPS: [1],     // Senin
  Salesman: [0], // Minggu
};

export interface CalendarWeekDay {
  day: number;
  month: number; // 1..12
  year: number;
  yearMonth: string; // "YYYY-MM"
  shortMonth: string; // "Jan".."Des"
  isCurrentMonth: boolean;
  weekday: number; // 0 = Minggu .. 6 = Sabtu
  shortDay: string;
  fullDay: string;
  iso: string; // "YYYY-MM-DD"
}

export interface CalendarWeekBlock {
  weekNumber: number;
  startDay: number;
  endDay: number;
  rangeLabel: string;
  days: CalendarWeekDay[];
}

const SHORT_DAY_NAMES = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const FULL_DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

/**
 * Pecah satu bulan (YYYY-MM) menjadi blok minggu penuh Senin–Minggu (7 hari per minggu)
 * dengan standar mayoritas hari (patokan hari Kamis / ISO week rule):
 * - Setiap minggu (Senin s/d Minggu) hanya dimiliki oleh SATU bulan saja (tidak dobel),
 *   yaitu bulan tempat hari Kamis pada minggu tersebut berada (>= 4 hari di bulan itu).
 * - Contoh: Des 2026 Minggu 5 = 28 Des - 3 Jan (Kamis 31 Des -> ikut Des),
 *   maka Jan 2027 Minggu 1 langsung mulai Senin 4 Jan - 10 Jan.
 */
export function buildMonthCalendarWeeks(yearMonth: string): CalendarWeekBlock[] {
  const [yStr, mStr] = yearMonth.split("-");
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();

  const firstDate = new Date(year, month - 1, 1);
  const lastDate = new Date(year, month - 1, daysInMonth);

  // Mundur ke hari Senin pada minggu yang memuat tanggal 1
  const offsetToMonday = (firstDate.getDay() + 6) % 7;
  const startDate = new Date(year, month - 1, 1 - offsetToMonday);

  // Maju ke hari Minggu pada minggu yang memuat akhir bulan
  const offsetToSunday = (7 - lastDate.getDay()) % 7;
  const endDate = new Date(year, month - 1, daysInMonth + offsetToSunday);

  const weeks: CalendarWeekBlock[] = [];
  let currentDays: CalendarWeekDay[] = [];
  let weekNum = 1;

  const cur = new Date(startDate);
  while (cur <= endDate) {
    const cYear = cur.getFullYear();
    const cMonth = cur.getMonth() + 1;
    const cDay = cur.getDate();
    const cYm = `${cYear}-${String(cMonth).padStart(2, "0")}`;
    const weekday = cur.getDay();
    const iso = `${cYm}-${String(cDay).padStart(2, "0")}`;

    currentDays.push({
      day: cDay,
      month: cMonth,
      year: cYear,
      yearMonth: cYm,
      shortMonth: SHORT_MONTH_NAMES[cMonth - 1] || "",
      isCurrentMonth: cYm === yearMonth,
      weekday,
      shortDay: SHORT_DAY_NAMES[weekday],
      fullDay: FULL_DAY_NAMES[weekday],
      iso,
    });

    if (currentDays.length === 7) {
      // Patokan mayoritas hari: hari Kamis (index 3 dalam Sen..Min) menentukan milik bulan mana
      const thursday = currentDays[3];
      if (thursday.yearMonth === yearMonth) {
        const first = currentDays[0];
        const last = currentDays[6];
        const rangeLabel =
          first.yearMonth === last.yearMonth
            ? `${first.day} - ${last.day} ${last.shortMonth}`
            : `${first.day} ${first.shortMonth} - ${last.day} ${last.shortMonth}`;

        weeks.push({
          weekNumber: weekNum,
          startDay: first.day,
          endDay: last.day,
          rangeLabel,
          days: currentDays,
        });
        weekNum += 1;
      }
      currentDays = [];
    }

    cur.setDate(cur.getDate() + 1);
  }

  return weeks;
}

export function normalizeUserOffKey(acc: { code?: string; username?: string; id?: string; name?: string }): string {
  return (acc.code || acc.username || acc.id || acc.name || "").trim().toLowerCase();
}

/**
 * Ambil kumpulan nomor tanggal (1..31) yang menjadi hari OFF untuk 1 karyawan pada bulan tertentu.
 */
export function resolveUserOffDatesForMonth(
  schedule: WeeklyOffSchedule | null,
  acc: { code?: string; username?: string; id?: string; name: string; role: string },
  year: number,
  monthIndex: number,
  daysCount: number
): Set<number> {
  const result = new Set<number>();
  if (!schedule) return result;

  const byUser = schedule.offDatesByUser || {};
  const candidateKeys = [
    acc.code?.trim().toLowerCase(),
    acc.username?.trim().toLowerCase(),
    acc.id?.trim().toLowerCase(),
    acc.name?.trim().toLowerCase(),
  ].filter(Boolean) as string[];

  for (const key of candidateKeys) {
    if (Array.isArray(byUser[key])) {
      byUser[key].forEach((d) => {
        const num = Number(d);
        if (num >= 1 && num <= daysCount) result.add(num);
      });
      return result;
    }
  }

  // Fallback jika jadwal lama masih memakai daysByDivision
  const divDays = schedule.daysByDivision?.[acc.role as WeeklyOffDivision];
  if (Array.isArray(divDays) && divDays.length > 0) {
    for (let d = 1; d <= daysCount; d++) {
      const weekday = new Date(year, monthIndex, d).getDay();
      if (divDays.includes(weekday)) result.add(d);
    }
  }

  return result;
}

function readWeeklyOffMapLocal(): Record<string, WeeklyOffSchedule> {
  try {
    const raw = localStorage.getItem(WEEKLY_OFF_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {};
}

function writeWeeklyOffMapLocal(map: Record<string, WeeklyOffSchedule>) {
  try {
    localStorage.setItem(WEEKLY_OFF_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export async function fetchAllWeeklyOffSchedules(): Promise<Record<string, WeeklyOffSchedule>> {
  const localMap = readWeeklyOffMapLocal();
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_settings")
        .select("setting_key, description, updated_by, updated_at")
        .like("setting_key", "WEEKLY_OFF:%");
      if (!error && data) {
        const remoteMap: Record<string, WeeklyOffSchedule> = {};
        data.forEach((row: any) => {
          const ym = String(row.setting_key || "").replace("WEEKLY_OFF:", "");
          if (!ym) return;
          try {
            const parsed = JSON.parse(row.description || "{}");
            const rawUsers = parsed.offDatesByUser && typeof parsed.offDatesByUser === "object"
              ? parsed.offDatesByUser
              : {};
            const cleanedUsers: Record<string, number[]> = {};
            Object.entries(rawUsers).forEach(([k, v]) => {
              if (Array.isArray(v)) {
                cleanedUsers[k.toLowerCase()] = Array.from(
                  new Set(v.map(Number).filter((n) => n >= 1 && n <= 31))
                ).sort((a, b) => a - b);
              }
            });

            const legacyDivs = parsed.daysByDivision || (parsed.FC || parsed.MD ? parsed : undefined);
            remoteMap[ym] = {
              yearMonth: ym,
              offDatesByUser: cleanedUsers,
              daysByDivision: legacyDivs
                ? {
                    FC: Array.isArray(legacyDivs.FC) ? legacyDivs.FC : [],
                    MD: Array.isArray(legacyDivs.MD) ? legacyDivs.MD : [],
                    MDPS: Array.isArray(legacyDivs.MDPS) ? legacyDivs.MDPS : [],
                    Salesman: Array.isArray(legacyDivs.Salesman) ? legacyDivs.Salesman : [],
                  }
                : undefined,
              updatedBy: row.updated_by || undefined,
              updatedAt: row.updated_at || undefined,
            };
          } catch {
            // ignore malformed json
          }
        });
        writeWeeklyOffMapLocal(remoteMap);
        return remoteMap;
      }
    } catch (err) {
      console.warn("fetchAllWeeklyOffSchedules error:", err);
    }
  }
  return localMap;
}

export async function fetchWeeklyOffSchedule(yearMonth: string): Promise<WeeklyOffSchedule | null> {
  const all = await fetchAllWeeklyOffSchedules();
  return all[yearMonth] || null;
}

export async function saveWeeklyOffSchedule(
  yearMonth: string,
  offDatesByUser: Record<string, number[]>,
  actorName: string
): Promise<WeeklyOffSchedule> {
  const cleanedUsers: Record<string, number[]> = {};
  Object.entries(offDatesByUser).forEach(([k, v]) => {
    const key = k.trim().toLowerCase();
    if (!key) return;
    cleanedUsers[key] = Array.from(
      new Set((v || []).map(Number).filter((n) => n >= 1 && n <= 31))
    ).sort((a, b) => a - b);
  });

  const entry: WeeklyOffSchedule = {
    yearMonth,
    offDatesByUser: cleanedUsers,
    updatedBy: actorName,
    updatedAt: new Date().toISOString(),
  };

  const currentMap = readWeeklyOffMapLocal();
  currentMap[yearMonth] = entry;
  writeWeeklyOffMapLocal(currentMap);

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("attendance_settings").upsert(
      {
        setting_key: `WEEKLY_OFF:${yearMonth}`,
        setting_name: `Jadwal Libur Mingguan Per Orang ${yearMonth}`,
        work_start_time: "08:00:00",
        safe_grace_minutes: 2,
        alert_threshold_minutes: 2,
        warning_threshold_minutes: 30,
        is_active: false,
        description: JSON.stringify({ offDatesByUser: cleanedUsers }),
        updated_by: actorName,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "setting_key" }
    );
    if (error) {
      console.warn("saveWeeklyOffSchedule Supabase error:", error.message);
    }
  }

  logAudit({
    actorName,
    actorRole: "FC/ADMIN",
    action: "SAVE_WEEKLY_OFF",
    module: "Master Data",
    detail: `Atur libur mingguan bulan ${yearMonth} untuk ${Object.keys(cleanedUsers).length} orang`,
  });
  notifyChange();
  return entry;
}

export async function deleteWeeklyOffSchedule(
  yearMonth: string,
  actorName: string
): Promise<Record<string, WeeklyOffSchedule>> {
  const currentMap = readWeeklyOffMapLocal();
  delete currentMap[yearMonth];
  writeWeeklyOffMapLocal(currentMap);

  if (isSupabaseConfigured && supabase) {
    await supabase
      .from("attendance_settings")
      .delete()
      .eq("setting_key", `WEEKLY_OFF:${yearMonth}`);
  }

  logAudit({
    actorName,
    actorRole: "FC/ADMIN",
    action: "DELETE_WEEKLY_OFF",
    module: "Master Data",
    detail: `Hapus jadwal libur mingguan bulan ${yearMonth}`,
  });
  notifyChange();
  return currentMap;
}

// =========================================================================
// 7. ATURAN CARRY-OVER CUTI PER TAHUN (DIATUR ADMINISTRATOR DI SETTINGS)
// =========================================================================
export function defaultCarryOverPolicy(year: number): CarryOverPolicy {
  return {
    year,
    annualQuota: 12,
    maxCarryOverDays: 2,
    validUntilMonth: 3, // default berlaku s/d Maret
    maxDaysPerMonth: 2,
  };
}

export function getCachedCarryOverPolicies(): CarryOverPolicy[] {
  try {
    const raw = localStorage.getItem(CARRY_OVER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

export function getCarryOverPolicyForYear(year: number): CarryOverPolicy {
  const list = getCachedCarryOverPolicies();
  const found = list.find((p) => Number(p.year) === Number(year));
  return found || defaultCarryOverPolicy(year);
}

export async function fetchCarryOverPolicies(): Promise<CarryOverPolicy[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_settings")
        .select("setting_key, description, updated_by, updated_at")
        .like("setting_key", "CARRY_OVER:%")
        .order("setting_key", { ascending: true });
      if (!error && data) {
        const policies: CarryOverPolicy[] = [];
        data.forEach((row: any) => {
          const yr = Number(String(row.setting_key || "").replace("CARRY_OVER:", ""));
          if (!yr || Number.isNaN(yr)) return;
          try {
            const p = JSON.parse(row.description || "{}");
            policies.push({
              year: yr,
              annualQuota: Number(p.annualQuota ?? 12),
              maxCarryOverDays: Number(p.maxCarryOverDays ?? 2),
              validUntilMonth: Number(p.validUntilMonth ?? 3),
              maxDaysPerMonth: Number(p.maxDaysPerMonth ?? 2),
              updatedBy: row.updated_by || undefined,
              updatedAt: row.updated_at || undefined,
            });
          } catch {
            // ignore malformed
          }
        });
        policies.sort((a, b) => a.year - b.year);
        try {
          localStorage.setItem(CARRY_OVER_STORAGE_KEY, JSON.stringify(policies));
        } catch {
          // ignore
        }
        return policies;
      }
    } catch (err) {
      console.warn("fetchCarryOverPolicies error:", err);
    }
  }
  return getCachedCarryOverPolicies();
}

export async function saveCarryOverPolicy(
  policy: CarryOverPolicy,
  actorName: string
): Promise<CarryOverPolicy[]> {
  const clean: CarryOverPolicy = {
    year: Math.max(2020, Math.min(2100, Number(policy.year) || new Date().getFullYear())),
    annualQuota: Math.max(0, Number(policy.annualQuota) || 0),
    maxCarryOverDays: Math.max(0, Number(policy.maxCarryOverDays) || 0),
    validUntilMonth: Math.max(0, Math.min(12, Number(policy.validUntilMonth) || 0)),
    maxDaysPerMonth: Math.max(1, Number(policy.maxDaysPerMonth) || 2),
    updatedBy: actorName,
    updatedAt: new Date().toISOString(),
  };

  const current = await fetchCarryOverPolicies();
  const next = [...current.filter((p) => p.year !== clean.year), clean].sort(
    (a, b) => a.year - b.year
  );
  try {
    localStorage.setItem(CARRY_OVER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("attendance_settings").upsert(
      {
        setting_key: `CARRY_OVER:${clean.year}`,
        setting_name: `Aturan Carry-Over Cuti Tahun ${clean.year}`,
        work_start_time: "08:00:00",
        safe_grace_minutes: 2,
        alert_threshold_minutes: 2,
        warning_threshold_minutes: 30,
        is_active: false,
        description: JSON.stringify({
          annualQuota: clean.annualQuota,
          maxCarryOverDays: clean.maxCarryOverDays,
          validUntilMonth: clean.validUntilMonth,
          maxDaysPerMonth: clean.maxDaysPerMonth,
        }),
        updated_by: actorName,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "setting_key" }
    );
    if (error) {
      console.warn("saveCarryOverPolicy Supabase error:", error.message);
    }
  }

  logAudit({
    actorName,
    actorRole: "ADMINISTRATOR",
    action: "SAVE_CARRY_OVER",
    module: "Settings",
    detail: `Tahun ${clean.year}: carry-over ${clean.maxCarryOverDays} hr berlaku s/d bulan ${clean.validUntilMonth}, jatah ${clean.annualQuota} hr/thn`,
  });
  notifyChange();
  return next;
}

export async function deleteCarryOverPolicy(
  year: number,
  actorName: string
): Promise<CarryOverPolicy[]> {
  const current = await fetchCarryOverPolicies();
  const next = current.filter((p) => p.year !== year);
  try {
    localStorage.setItem(CARRY_OVER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }

  if (isSupabaseConfigured && supabase) {
    await supabase
      .from("attendance_settings")
      .delete()
      .eq("setting_key", `CARRY_OVER:${year}`);
  }

  logAudit({
    actorName,
    actorRole: "ADMINISTRATOR",
    action: "DELETE_CARRY_OVER",
    module: "Settings",
    detail: `Hapus aturan carry-over tahun ${year} (kembali ke default)`,
  });
  notifyChange();
  return next;
}

// =========================================================================
// 8. HELPER TERPUSAT: DETEKSI HARI LIBUR NASIONAL/AREA & LIBUR MINGGUAN (OFF)
// =========================================================================
export function getCachedHolidays(): HolidayItem[] {
  try {
    const raw = localStorage.getItem(HOLIDAY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

export function getCachedWeeklyOffSchedules(): Record<string, WeeklyOffSchedule> {
  return readWeeklyOffMapLocal();
}

export function enumerateIsoDates(startDate?: string, endDate?: string): string[] {
  if (!startDate) return [];
  const cleanStart = startDate.slice(0, 10);
  const cleanEnd = endDate && endDate.slice(0, 10) >= cleanStart ? endDate.slice(0, 10) : cleanStart;
  const start = new Date(`${cleanStart}T00:00:00`);
  const end = new Date(`${cleanEnd}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [cleanStart];

  const dates: string[] = [];
  const cur = new Date(start);
  while (cur <= end && dates.length < 366) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    dates.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

/**
 * Cek apakah tanggal YYYY-MM-DD termasuk tanggal merah / libur (Nasional atau sesuai Area).
 */
export function getHolidayForDate(
  dateIso: string | undefined,
  area?: string,
  holidays?: HolidayItem[]
): HolidayItem | null {
  if (!dateIso) return null;
  const clean = dateIso.slice(0, 10);
  const list = holidays ?? getCachedHolidays();
  const areaLower = (area || "").trim().toLowerCase();

  for (const h of list) {
    if (h.date.slice(0, 10) !== clean) continue;
    if (h.scope === "Nasional") return h;
    const hArea = (h.areaCode || "").trim().toLowerCase();
    if (!hArea || hArea === "all" || hArea === "nasional" || (areaLower && hArea === areaLower)) {
      return h;
    }
  }
  return null;
}

export interface NonWorkingDateReason {
  kind: "holiday" | "off";
  label: string;
  name?: string;
}

/**
 * Cek apakah suatu tanggal adalah hari libur (tanggal merah Nasional/Area atau jadwal OFF mingguan user).
 */
export function getNonWorkingReasonForDate(
  dateIso: string | undefined,
  acc: { code?: string; username?: string; id?: string; name: string; role: string; area?: string },
  holidays?: HolidayItem[],
  schedulesMap?: Record<string, WeeklyOffSchedule>
): NonWorkingDateReason | null {
  if (!dateIso) return null;
  const clean = dateIso.slice(0, 10);

  const holiday = getHolidayForDate(clean, acc.area, holidays);
  if (holiday) {
    const scopeLabel = holiday.scope === "Area" && holiday.areaCode
      ? `Libur Area (${holiday.areaCode})`
      : "Libur Nasional";
    return {
      kind: "holiday",
      label: `${scopeLabel}: ${holiday.name}`,
      name: holiday.name,
    };
  }

  const ym = clean.slice(0, 7);
  const dayNum = Number(clean.slice(8, 10));
  const yearNum = Number(clean.slice(0, 4));
  const monthIdx = Number(clean.slice(5, 7)) - 1;
  if (!ym || Number.isNaN(dayNum) || Number.isNaN(yearNum) || Number.isNaN(monthIdx)) {
    return null;
  }

  const map = schedulesMap ?? getCachedWeeklyOffSchedules();
  const schedule = map[ym] || null;
  if (!schedule) return null;

  const daysCount = new Date(yearNum, monthIdx + 1, 0).getDate();
  const offSet = resolveUserOffDatesForMonth(schedule, acc, yearNum, monthIdx, daysCount);
  if (offSet.has(dayNum)) {
    return {
      kind: "off",
      label: "Jadwal Libur Mingguan (OFF)",
      name: "OFF",
    };
  }
  return null;
}

export interface EffectiveLeaveCalculation {
  totalCalendarDays: number;
  effectiveDays: number;
  effectiveDates: string[];
  excludedDates: { iso: string; kind: "holiday" | "off"; label: string }[];
}

/**
 * Hitung jumlah hari efektif dalam rentang startDate..endDate dengan mengecualikan
 * hari libur nasional/area (tanggal merah) dan jadwal OFF mingguan milik user.
 */
export function calculateEffectiveLeaveDays(
  startDate: string | undefined,
  endDate: string | undefined,
  acc: { code?: string; username?: string; id?: string; name: string; role: string; area?: string },
  holidays?: HolidayItem[],
  schedulesMap?: Record<string, WeeklyOffSchedule>,
  options?: { excludeWeeklyOff?: boolean }
): EffectiveLeaveCalculation {
  const allDates = enumerateIsoDates(startDate, endDate);
  if (allDates.length === 0) {
    return {
      totalCalendarDays: 0,
      effectiveDays: 0,
      effectiveDates: [],
      excludedDates: [],
    };
  }

  const excludeWeeklyOff = options?.excludeWeeklyOff !== false;
  const holList = holidays ?? getCachedHolidays();
  const offMap = schedulesMap ?? getCachedWeeklyOffSchedules();

  const effectiveDates: string[] = [];
  const excludedDates: { iso: string; kind: "holiday" | "off"; label: string }[] = [];

  for (const iso of allDates) {
    const hol = getHolidayForDate(iso, acc.area, holList);
    if (hol) {
      const scopeLabel = hol.scope === "Area" && hol.areaCode
        ? `Libur Area (${hol.areaCode})`
        : "Libur Nasional";
      excludedDates.push({ iso, kind: "holiday", label: `${scopeLabel}: ${hol.name}` });
      continue;
    }

    if (excludeWeeklyOff) {
      const reason = getNonWorkingReasonForDate(iso, acc, holList, offMap);
      if (reason && reason.kind === "off") {
        excludedDates.push({ iso, kind: "off", label: reason.label });
        continue;
      }
    }

    effectiveDates.push(iso);
  }

  return {
    totalCalendarDays: allDates.length,
    effectiveDays: effectiveDates.length,
    effectiveDates,
    excludedDates,
  };
}
