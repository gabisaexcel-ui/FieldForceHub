import { supabase, isSupabaseConfigured } from "./supabase";
import type { DemoAccount } from "../types";

export interface LiveAttendanceItem {
  id?: string;
  userId?: string;
  name: string;
  role: string;
  area: string;
  checkIn: string;
  checkInFull?: string;
  checkInAt?: string;
  status: string;
  rawStatus?: string;
  note: string;
  userCode?: string;
  selfiePath?: string;
  latitude?: number;
  longitude?: number;
  workDate?: string;
  divisionCode?: string;
}

export interface AttendanceSubmitPayload {
  workDate?: string;
  checkInTime?: string;
  checkInTimestamp?: string;
  latitude?: number;
  longitude?: number;
  area?: string;
  division?: string;
  status?: string;
  note?: string;
  selfiePath?: string;
  userCode?: string;
  userName?: string;
  userRole?: string;
}

export interface AttendanceSettings {
  id?: string;
  settingKey: string;
  settingName: string;
  workStartTime: string;
  earlyCheckInMinutes: number; // H-menit sebelum jam masuk (misal 120 = H-2 jam, 0 = tanpa batas)
  safeGraceMinutes: number;
  alertThresholdMinutes: number;
  warningThresholdMinutes: number;
  description?: string;
}

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  settingKey: "DEFAULT",
  settingName: "Master Aturan Jam Masuk & Toleransi Lapangan",
  workStartTime: "08:00:00",
  earlyCheckInMinutes: 120, // Default H-2 jam (buka mulai 06:00 WIB untuk jam masuk 08:00 WIB)
  safeGraceMinutes: 2,
  alertThresholdMinutes: 2,
  warningThresholdMinutes: 30,
  description: "Great (<= 08:00 WIB), Safe (<= 2 mnt), Alert (> 2 mnt), Warning (> 30 mnt)",
};

function parseEarlyMinutesFromDescription(desc?: string | null): {
  earlyCheckInMinutes: number;
  cleanDescription: string;
} {
  if (!desc) {
    return {
      earlyCheckInMinutes: DEFAULT_ATTENDANCE_SETTINGS.earlyCheckInMinutes,
      cleanDescription: DEFAULT_ATTENDANCE_SETTINGS.description || "",
    };
  }
  const trimmed = desc.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && "earlyCheckInMinutes" in parsed) {
        const mins = Number(parsed.earlyCheckInMinutes);
        return {
          earlyCheckInMinutes: Number.isFinite(mins) && mins >= 0 ? mins : DEFAULT_ATTENDANCE_SETTINGS.earlyCheckInMinutes,
          cleanDescription: typeof parsed.note === "string" ? parsed.note : "",
        };
      }
    } catch {
      // ignore non-JSON
    }
  }
  return {
    earlyCheckInMinutes: DEFAULT_ATTENDANCE_SETTINGS.earlyCheckInMinutes,
    cleanDescription: desc,
  };
}

export function formatMinutesAsTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatEarlyWindowLabel(earlyMinutes: number): string {
  if (!earlyMinutes || earlyMinutes <= 0) return "Tanpa batas (bebas)";
  if (earlyMinutes % 60 === 0) {
    return `H-${earlyMinutes / 60} jam (${earlyMinutes} mnt)`;
  }
  const hrs = Math.floor(earlyMinutes / 60);
  const mins = earlyMinutes % 60;
  return hrs > 0 ? `H-${hrs} jam ${mins} mnt` : `H-${mins} mnt`;
}

function parseTimeToMinutes(timeStr?: string, fallbackMinutes = 8 * 60): number {
  if (!timeStr) return fallbackMinutes;
  const parts = timeStr.trim().split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (!Number.isFinite(h) || Number.isNaN(h)) return fallbackMinutes;
  const safeH = Math.max(0, Math.min(23, Math.floor(h)));
  const safeM =
    Number.isFinite(m) && !Number.isNaN(m) ? Math.max(0, Math.min(59, Math.floor(m))) : 0;
  return safeH * 60 + safeM;
}

export function addIsoDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
    dt.getDate()
  ).padStart(2, "0")}`;
}

export function getEarlyCheckInWindowInfo(
  timeStr: string,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
  options?: { workDate?: string; todayIso?: string }
): {
  isTooEarly: boolean;
  openTimeStr: string;
  openDisplayLabel: string;
  crossesMidnight: boolean;
  isInNextDayWindow: boolean;
  suggestedWorkDate: string | null;
  earlyCheckInMinutes: number;
  minutesUntilOpen: number;
} {
  const earlyMins = Number(settings.earlyCheckInMinutes ?? DEFAULT_ATTENDANCE_SETTINGS.earlyCheckInMinutes);
  const startMinutes = parseTimeToMinutes(settings.workStartTime, 8 * 60);
  const todayIso = options?.todayIso;
  const targetWorkDate = options?.workDate || todayIso;

  if (!Number.isFinite(earlyMins) || earlyMins <= 0) {
    return {
      isTooEarly: false,
      openTimeStr: "00:00",
      openDisplayLabel: "00:00 WIB",
      crossesMidnight: false,
      isInNextDayWindow: false,
      suggestedWorkDate: todayIso || null,
      earlyCheckInMinutes: 0,
      minutesUntilOpen: 0,
    };
  }

  const rawOpen = startMinutes - earlyMins;
  const crossesMidnight = rawOpen < 0;
  const openMinutes = ((rawOpen % 1440) + 1440) % 1440;
  const openTimeStr = formatMinutesAsTime(openMinutes);
  const openDisplayLabel = crossesMidnight ? `${openTimeStr} WIB (H-1)` : `${openTimeStr} WIB`;

  const checkInMinutes = parseTimeToMinutes(timeStr, 0);

  if (crossesMidnight) {
    const isInNextDayWindow = checkInMinutes >= openMinutes;
    const tomorrowIso = todayIso ? addIsoDays(todayIso, 1) : null;
    const suggestedWorkDate = isInNextDayWindow ? tomorrowIso : todayIso || null;

    // Jika user memilih tanggal besok (H+1) padahal jam sekarang belum masuk jendela H-1 (misal < 23:00)
    if (todayIso && tomorrowIso && targetWorkDate === tomorrowIso && !isInNextDayWindow) {
      return {
        isTooEarly: true,
        openTimeStr,
        openDisplayLabel,
        crossesMidnight: true,
        isInNextDayWindow: false,
        suggestedWorkDate,
        earlyCheckInMinutes: earlyMins,
        minutesUntilOpen: openMinutes - checkInMinutes,
      };
    }

    return {
      isTooEarly: false,
      openTimeStr,
      openDisplayLabel,
      crossesMidnight: true,
      isInNextDayWindow,
      suggestedWorkDate,
      earlyCheckInMinutes: earlyMins,
      minutesUntilOpen: 0,
    };
  }

  if (checkInMinutes < openMinutes) {
    return {
      isTooEarly: true,
      openTimeStr,
      openDisplayLabel,
      crossesMidnight: false,
      isInNextDayWindow: false,
      suggestedWorkDate: todayIso || null,
      earlyCheckInMinutes: earlyMins,
      minutesUntilOpen: openMinutes - checkInMinutes,
    };
  }

  return {
    isTooEarly: false,
    openTimeStr,
    openDisplayLabel,
    crossesMidnight: false,
    isInNextDayWindow: false,
    suggestedWorkDate: todayIso || null,
    earlyCheckInMinutes: earlyMins,
    minutesUntilOpen: 0,
  };
}

export async function fetchAttendanceSettings(division?: string): Promise<AttendanceSettings> {
  if (!isSupabaseConfigured || !supabase) {
    return getLocalSettings() || DEFAULT_ATTENDANCE_SETTINGS;
  }
  try {
    const { data, error } = await supabase
      .from("attendance_settings")
      .select("*")
      .in("setting_key", division ? [division, "DEFAULT"] : ["DEFAULT"])
      .eq("is_active", true)
      .order("setting_key", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      const parsedDesc = parseEarlyMinutesFromDescription(data.description);
      const s: AttendanceSettings = {
        id: data.id,
        settingKey: data.setting_key,
        settingName: data.setting_name || DEFAULT_ATTENDANCE_SETTINGS.settingName,
        workStartTime: data.work_start_time || "08:00:00",
        earlyCheckInMinutes: parsedDesc.earlyCheckInMinutes,
        safeGraceMinutes: Number(data.safe_grace_minutes ?? 2),
        alertThresholdMinutes: Number(data.alert_threshold_minutes ?? 2),
        warningThresholdMinutes: Number(data.warning_threshold_minutes ?? 30),
        description: parsedDesc.cleanDescription,
      };
      saveLocalSettings(s);
      return s;
    }
  } catch (err) {
    console.warn("fetchAttendanceSettings error:", err);
  }
  return getLocalSettings() || DEFAULT_ATTENDANCE_SETTINGS;
}

function getLocalSettings(): AttendanceSettings | null {
  try {
    const raw = localStorage.getItem("fieldforce:attendance_settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_ATTENDANCE_SETTINGS,
        ...parsed,
        earlyCheckInMinutes: Number(
          parsed?.earlyCheckInMinutes ?? DEFAULT_ATTENDANCE_SETTINGS.earlyCheckInMinutes
        ),
      };
    }
  } catch (_) {}
  return null;
}

function saveLocalSettings(settings: AttendanceSettings) {
  try {
    localStorage.setItem("fieldforce:attendance_settings", JSON.stringify(settings));
  } catch (_) {}
}

export function computeAttendanceStatus(
  timeStr: string,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
  options?: { workDate?: string; todayIso?: string }
): {
  statusKey: "great" | "safe" | "alert" | "warning";
  label: string;
  diffMinutes: number;
  description: string;
} {
  const checkInMinutes = parseTimeToMinutes(timeStr, 0);
  const startMinutes = parseTimeToMinutes(settings.workStartTime, 8 * 60);

  // Jika check-in pada malam H-1 untuk shift lintas tengah malam hari berikutnya (workDate > todayIso)
  const isCrossMidnightEarly = Boolean(
    options?.workDate && options?.todayIso && options.workDate > options.todayIso
  );
  const diffMinutes = isCrossMidnightEarly
    ? checkInMinutes - 1440 - startMinutes
    : checkInMinutes - startMinutes;

  // 1. Tepat Waktu (<= Jam Masuk) -> Great
  if (diffMinutes <= 0) {
    return {
      statusKey: "great",
      label: "Great • Tepat Waktu",
      diffMinutes,
      description: isCrossMidnightEarly
        ? `Tepat waktu (hadir lebih awal H-1 pukul ${timeStr.slice(0, 5)} WIB untuk shift ${options?.workDate} pukul ${settings.workStartTime.slice(0, 5)} WIB).`
        : `Tepat waktu (hadir sebelum atau pukul ${settings.workStartTime.slice(0, 5)} WIB).`,
    };
  }

  // 2. Dalam toleransi (<= safeGraceMinutes, misal <= 2 menit) -> Safe
  if (diffMinutes <= settings.safeGraceMinutes) {
    return {
      statusKey: "safe",
      label: "Safe • Toleransi",
      diffMinutes,
      description: `Toleransi aman (+${diffMinutes} menit dari jam ${settings.workStartTime.slice(0, 5)} WIB, maks ${settings.safeGraceMinutes} mnt).`,
    };
  }

  // 3. Melebihi batas alert tapi belum lewat warning (misal > 2 mnt s/d 30 mnt) -> Alert
  if (diffMinutes <= settings.warningThresholdMinutes) {
    return {
      statusKey: "alert",
      label: "Alert • Terlambat",
      diffMinutes,
      description: `Terlambat +${diffMinutes} menit (> ${settings.alertThresholdMinutes} menit dari jam kerja).`,
    };
  }

  // 4. Melebihi warningThresholdMinutes (misal > 30 menit / setengah jam) -> Warning
  return {
    statusKey: "warning",
    label: "Warning • Sangat Terlambat",
    diffMinutes,
    description: `Sangat terlambat +${diffMinutes} menit (> ${settings.warningThresholdMinutes} menit / setengah jam).`,
  };
}

const statusMap: Record<string, string> = {
  great: "Great",
  safe: "Safe",
  alert: "Alert",
  warning: "Warning",
  off: "OFF",
  leave: "Cuti",
  sick: "Sakit",
};

function formatTimeParts(iso?: string | null): { hhmm: string; hhmmss: string } {
  if (!iso) return { hhmm: "—", hhmmss: "—" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { hhmm: "—", hhmmss: "—" };
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return { hhmm: `${hh}:${mm}`, hhmmss: `${hh}:${mm}:${ss}` };
}

function mapAttendanceDbRow(item: any): LiveAttendanceItem {
  const isoTs = item.check_in_at || item.created_at || undefined;
  const { hhmm, hhmmss } = formatTimeParts(isoTs);
  return {
    id: item.id,
    userId: item.user_id,
    name: item.user_name || "Manpower",
    role: item.user_role || "MD",
    area: item.area_code || "Surabaya",
    checkIn: hhmm,
    checkInFull: hhmmss,
    checkInAt: isoTs,
    status: statusMap[item.status?.toLowerCase()] || item.status || "Great",
    rawStatus: item.status?.toLowerCase() || "great",
    note: item.notes || "Presensi GPS",
    userCode: item.user_code,
    selfiePath: item.selfie_path,
    latitude: item.latitude != null ? Number(item.latitude) : undefined,
    longitude: item.longitude != null ? Number(item.longitude) : undefined,
    workDate: item.work_date,
    divisionCode: item.division_code,
  };
}

/**
 * Bandingkan 2 record presensi dari TERBARU/TERBESAR ke TERLAMA/TERKECIL
 * secara presisi sampai ke detik dan milidetik (checkInAt).
 */
export function compareAttendanceDesc(a: LiveAttendanceItem, b: LiveAttendanceItem): number {
  const dateDiff = (b.workDate || "").localeCompare(a.workDate || "");
  if (dateDiff !== 0) return dateDiff;

  const tsA = a.checkInAt ? new Date(a.checkInAt).getTime() : NaN;
  const tsB = b.checkInAt ? new Date(b.checkInAt).getTime() : NaN;
  if (!Number.isNaN(tsA) && !Number.isNaN(tsB) && tsA !== tsB) {
    return tsB - tsA;
  }

  const timeA = (a.checkInFull || a.checkIn || "").replace(/\./g, ":");
  const timeB = (b.checkInFull || b.checkIn || "").replace(/\./g, ":");
  return timeB.localeCompare(timeA);
}

/**
 * Cek apakah baris presensi ini merupakan hasil Adjustment Absensi yang disetujui FC.
 */
export function isAdjustmentAttendanceRecord(item: LiveAttendanceItem): boolean {
  return /^\[(Koreksi\s+)?Adjustment\s+/i.test((item.note || "").trim());
}

/**
 * Cek apakah baris check-in asli ini sudah dikoreksi oleh Adjustment Absensi di tanggal & orang yang sama.
 * History asli tetap dipertahankan untuk audit trail, tetapi tidak dihitung dobel di status efektif Dashboard.
 */
export function isSupersededByAdjustment(
  item: LiveAttendanceItem,
  allRecords: LiveAttendanceItem[]
): boolean {
  if (isAdjustmentAttendanceRecord(item)) return false;
  if (!item.workDate) return false;

  const iCode = (item.userCode || "").trim().toLowerCase();
  const iName = (item.name || "").trim().toLowerCase();

  return allRecords.some((other) => {
    if (other === item || other.workDate !== item.workDate) return false;
    if (!isAdjustmentAttendanceRecord(other)) return false;
    const oCode = (other.userCode || "").trim().toLowerCase();
    const oName = (other.name || "").trim().toLowerCase();
    return (iCode && oCode && iCode === oCode) || (iName && oName && iName === oName);
  });
}

/**
 * READ (R) - Mengambil data presensi hari ini murni dari database Supabase
 */
export async function fetchTodayAttendance(targetDate?: string): Promise<LiveAttendanceItem[]> {
  const queryDate = targetDate || new Date().toISOString().split("T")[0];

  if (!isSupabaseConfigured || !supabase) {
    // Fallback ambil dari cache lokal jika supabase belum ada
    return getLocalAttendanceRecords(queryDate).sort(compareAttendanceDesc);
  }

  try {
    const { data, error } = await supabase
      .from("attendance_records")
      .select("*")
      .eq("work_date", queryDate)
      .order("check_in_at", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("fetchTodayAttendance Supabase query error:", error.message);
      return getLocalAttendanceRecords(queryDate).sort(compareAttendanceDesc);
    }

    // Jika Supabase berhasil query (walau data kosong []), gunakan data Supabase sebagai sumber kebenaran utama
    const mapped: LiveAttendanceItem[] = (data || []).map(mapAttendanceDbRow).sort(compareAttendanceDesc);

    // Sinkronkan cache lokal dengan data Supabase
    try {
      localStorage.setItem(`fieldforce:attendance_records:${queryDate}`, JSON.stringify(mapped));
    } catch (_) {}

    return mapped;
  } catch (err) {
    console.warn("fetchTodayAttendance exception:", err);
    return getLocalAttendanceRecords(queryDate).sort(compareAttendanceDesc);
  }
}

/**
 * Helper fallback cache lokal jika offline
 */
function getLocalAttendanceRecords(workDate: string): LiveAttendanceItem[] {
  try {
    const raw = localStorage.getItem(`fieldforce:attendance_records:${workDate}`);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return [];
}

/**
 * READ (R) - Mengambil seluruh data presensi untuk satu bulan (YYYY-MM) dari Supabase
 */
export async function fetchMonthlyAttendance(yearMonth: string): Promise<LiveAttendanceItem[]> {
  const [yearStr, monthStr] = yearMonth.split("-");
  const year = Number(yearStr) || new Date().getFullYear();
  const month = Number(monthStr) || new Date().getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .gte("work_date", startDate)
        .lte("work_date", endDate)
        .order("work_date", { ascending: false })
        .order("check_in_at", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        return data.map(mapAttendanceDbRow).sort(compareAttendanceDesc);
      }
    } catch (err) {
      console.warn("fetchMonthlyAttendance exception:", err);
    }
  }

  // Fallback kumpulkan dari localStorage untuk bulan tsb
  const localItems: LiveAttendanceItem[] = [];
  for (let d = 1; d <= lastDay; d++) {
    const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    localItems.push(...getLocalAttendanceRecords(dateKey));
  }
  return localItems.sort(compareAttendanceDesc);
}

/**
 * READ (R) - Mengambil data presensi berdasarkan rentang tanggal (startDate s/d endDate, format YYYY-MM-DD)
 */
export async function fetchAttendanceByDateRange(
  startDate: string,
  endDate: string
): Promise<LiveAttendanceItem[]> {
  const safeStart = startDate || new Date().toISOString().split("T")[0];
  const safeEnd = endDate && endDate >= safeStart ? endDate : safeStart;

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .gte("work_date", safeStart)
        .lte("work_date", safeEnd)
        .order("work_date", { ascending: false })
        .order("check_in_at", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        return data.map(mapAttendanceDbRow).sort(compareAttendanceDesc);
      }
    } catch (err) {
      console.warn("fetchAttendanceByDateRange exception:", err);
    }
  }

  // Fallback kumpulkan dari cache localStorage untuk rentang tanggal
  const localItems: LiveAttendanceItem[] = [];
  const start = new Date(`${safeStart}T00:00:00`);
  const end = new Date(`${safeEnd}T00:00:00`);
  const cur = new Date(start);
  let guard = 0;
  while (cur <= end && guard < 400) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    localItems.push(...getLocalAttendanceRecords(`${y}-${m}-${d}`));
    cur.setDate(cur.getDate() + 1);
    guard += 1;
  }
  return localItems.sort(compareAttendanceDesc);
}

/**
 * READ (R) - Memeriksa status presensi user hari ini dari Supabase
 */
export async function checkUserCheckedInToday(
  account: DemoAccount,
  targetDate?: string
): Promise<{
  checkedIn: boolean;
  id?: string;
  time?: string;
  note?: string;
  status?: string;
  selfiePath?: string;
  record?: LiveAttendanceItem;
}> {
  const queryDate = targetDate || new Date().toISOString().split("T")[0];
  const userCode = account.code || account.id;

  // Cek langsung ke database Supabase
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("work_date", queryDate)
        .eq("user_code", userCode)
        .order("check_in_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        const timeStr = data.check_in_at
          ? new Date(data.check_in_at).toLocaleTimeString("id-ID", {
              hour: "2-digit",
              minute: "2-digit",
            })
          : "08:00";

        const rec: LiveAttendanceItem = {
          id: data.id,
          userId: data.user_id,
          name: data.user_name || account.name,
          role: data.user_role || account.role,
          area: data.area_code || account.area,
          checkIn: timeStr,
          status: statusMap[data.status?.toLowerCase()] || data.status || "Great",
          rawStatus: data.status?.toLowerCase() || "great",
          note: data.notes || "",
          userCode: data.user_code,
          selfiePath: data.selfie_path,
          latitude: data.latitude != null ? Number(data.latitude) : undefined,
          longitude: data.longitude != null ? Number(data.longitude) : undefined,
          workDate: data.work_date,
          divisionCode: data.division_code,
        };

        return {
          checkedIn: true,
          id: data.id,
          time: timeStr,
          note: data.notes,
          status: data.status,
          selfiePath: data.selfie_path,
          record: rec,
        };
      }
    } catch (_) {}
  }

  // Fallback cache lokal jika offline
  const localKey = `fieldforce:checkin:${userCode}:${queryDate}`;
  const localVal = localStorage.getItem(localKey);
  if (localVal) {
    try {
      const parsed = JSON.parse(localVal);
      return {
        checkedIn: true,
        id: parsed.id,
        time: parsed.time,
        note: parsed.note,
        status: parsed.status,
        selfiePath: parsed.selfiePath,
      };
    } catch (_) {}
  }

  return { checkedIn: false };
}

/**
 * CREATE (C) - Mengirim data presensi baru ke database Supabase
 */
export async function submitAttendance(
  account: DemoAccount,
  options?: AttendanceSubmitPayload
): Promise<{ success: boolean; record: LiveAttendanceItem; error?: string; isOffline?: boolean }> {
  const now = new Date();
  const workDate = options?.workDate || now.toISOString().split("T")[0];

  let checkInAtIso = options?.checkInTimestamp;
  if (!checkInAtIso) {
    if (options?.checkInTime) {
      // Buat timestamp dari workDate + checkInTime
      const [h, m] = options.checkInTime.split(":");
      const parsedH = Number(h);
      const parsedM = Number(m);
      const d = new Date(workDate);
      d.setHours(
        Number.isFinite(parsedH) ? parsedH : 8,
        Number.isFinite(parsedM) ? parsedM : 0,
        0,
        0
      );
      checkInAtIso = d.toISOString();
    } else {
      checkInAtIso = now.toISOString();
    }
  }

  const { hhmm: timeStr, hhmmss: timeFullStr } = formatTimeParts(checkInAtIso);

  const userCode = options?.userCode || account.code || account.id;
  const userName = options?.userName || account.name;
  const userRole = options?.userRole || account.role;
  const areaCode = options?.area || account.area || "Surabaya";
  const divisionCode = options?.division || account.division || "FC";
  const statusRaw = (options?.status || "great").toLowerCase();
  const notesText = options?.note || "Presensi GPS & Selfie tepat waktu";
  const latVal = options?.latitude ?? -7.2575;
  const lngVal = options?.longitude ?? 112.7521;
  const selfiePathVal = options?.selfiePath || null;

  let insertedId: string | undefined = undefined;
  let resolvedUserId: string | undefined = undefined;

  // Simpan langsung ke database Supabase
  if (isSupabaseConfigured && supabase) {
    try {
      // 1. Dapatkan UUID user_id valid dari tabel profiles atau Supabase Auth
      const isUuid = (val?: string) =>
        Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));

      if (isUuid(account.id)) {
        resolvedUserId = account.id;
      } else {
        // Cari profil berdasarkan user_code atau nama lengkap
        try {
          const { data: prof } = await supabase
            .from("profiles")
            .select("id")
            .or(`user_code.eq.${userCode},full_name.eq.${userName}`)
            .limit(1)
            .maybeSingle();
          if (prof?.id && isUuid(prof.id)) {
            resolvedUserId = prof.id;
          }
        } catch (_) {}
      }

      // Jika belum ditemukan, coba ambil user ID dari session Supabase Auth
      if (!resolvedUserId) {
        try {
          const { data: authData } = await supabase.auth.getUser();
          if (authData?.user?.id && isUuid(authData.user.id)) {
            resolvedUserId = authData.user.id;
          }
        } catch (_) {}
      }

      const payload: Record<string, any> = {
        work_date: workDate,
        check_in_at: checkInAtIso,
        latitude: latVal,
        longitude: lngVal,
        status: statusRaw,
        notes: notesText,
        area_code: areaCode,
        division_code: divisionCode,
        user_code: userCode,
        user_name: userName,
        user_role: userRole,
      };

      if (resolvedUserId) {
        payload.user_id = resolvedUserId;
      }

      if (selfiePathVal) {
        payload.selfie_path = selfiePathVal;
      }

      // Selalu lakukan INSERT record baru (bisa berkali-kali check-in per hari)
      let { data: inserted, error: insertErr } = await supabase
        .from("attendance_records")
        .insert(payload)
        .select("id, user_id")
        .single();

      // Jika error foreign key 23503 atau unique constraint 23505 (karena migrasi drop unique key belum dijalankan di Supabase)
      if (insertErr && (insertErr.code === "23503" || insertErr.code === "23505")) {
        const fallbackPayload = { ...payload };
        if (insertErr.code === "23503") {
          delete fallbackPayload.area_code;
          delete fallbackPayload.division_code;
        } else if (insertErr.code === "23505") {
          // Unique constraint pada (user_id, work_date): hapus user_id agar check-in berkali-kali tetap tembus
          delete fallbackPayload.user_id;
        }

        let retryRes = await supabase
          .from("attendance_records")
          .insert(fallbackPayload)
          .select("id, user_id")
          .single();

        // Jika masih error (kombinasi FK dan unique constraint)
        if (retryRes.error && (retryRes.error.code === "23503" || retryRes.error.code === "23505")) {
          delete fallbackPayload.area_code;
          delete fallbackPayload.division_code;
          delete fallbackPayload.user_id;
          retryRes = await supabase
            .from("attendance_records")
            .insert(fallbackPayload)
            .select("id, user_id")
            .single();
        }

        inserted = retryRes.data;
        insertErr = retryRes.error;
      }

      if (insertErr) {
        throw new Error(insertErr.message || "Gagal menyimpan presensi ke Supabase");
      }

      if (inserted?.id) {
        insertedId = inserted.id;
        if (inserted.user_id) {
          resolvedUserId = inserted.user_id;
        }
      }

      // Broadcast update realtime ke channel
      void supabase.channel("scope:all").send({
        type: "broadcast",
        event: "data_changed",
        payload: { action: "attendance_inserted", userCode, workDate, id: insertedId },
      });
    } catch (err: any) {
      console.error("attendance submit error:", err);
      const isNetworkError =
        err?.message?.includes("Failed to fetch") ||
        err?.message?.includes("NetworkError") ||
        err?.name === "TypeError";

      if (isNetworkError) {
        console.warn("Supabase unreachable (server down/paused/invalid host), saving to offline storage...", err);
      } else {
        return {
          success: false,
          record: {} as any,
          error: err?.message || "Gagal menyimpan presensi ke Supabase",
        };
      }
    }
  }

  const record: LiveAttendanceItem = {
    id: insertedId || `local-${Date.now()}`,
    userId: resolvedUserId || undefined,
    name: userName,
    role: userRole,
    area: areaCode,
    checkIn: timeStr,
    checkInFull: timeFullStr,
    checkInAt: checkInAtIso,
    status: statusMap[statusRaw] || "Great",
    rawStatus: statusRaw,
    note: notesText,
    userCode,
    selfiePath: selfiePathVal || undefined,
    latitude: latVal,
    longitude: lngVal,
    workDate,
    divisionCode,
  };

  // Simpan ke localStorage sebagai fast cache (menambahkan ke daftar, tidak menghapus yang sebelumnya)
  try {
    const existingList = getLocalAttendanceRecords(workDate);
    const updatedList = [
      record,
      ...existingList.filter((item) => item.id !== record.id),
    ];
    localStorage.setItem(`fieldforce:attendance_records:${workDate}`, JSON.stringify(updatedList));
  } catch (_) {}

  // Picu event UI
  window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated", { detail: record }));
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));

  return { success: true, record, isOffline: !insertedId };
}

/**
 * UPDATE (U) - Memperbarui catatan atau status presensi di database Supabase
 */
export async function updateAttendanceRecord(
  id: string,
  updates: {
    note?: string;
    status?: string;
    latitude?: number;
    longitude?: number;
    selfiePath?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: false, error: "Supabase belum terhubung" };
  }

  try {
    const payload: Record<string, any> = {};
    if (updates.note !== undefined) payload.notes = updates.note;
    if (updates.status !== undefined) payload.status = updates.status.toLowerCase();
    if (updates.latitude !== undefined) payload.latitude = updates.latitude;
    if (updates.longitude !== undefined) payload.longitude = updates.longitude;
    if (updates.selfiePath !== undefined) payload.selfie_path = updates.selfiePath;

    const { error } = await supabase.from("attendance_records").update(payload).eq("id", id);

    if (error) throw error;

    // Broadcast ke realtime
    void supabase.channel("scope:all").send({
      type: "broadcast",
      event: "data_changed",
      payload: { action: "attendance_updated", id },
    });

    window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
    window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal memperbarui presensi" };
  }
}

/**
 * DELETE (D) - Menghapus data presensi dari database Supabase
 */
export async function deleteAttendanceRecord(
  id?: string,
  userCode?: string,
  targetDate?: string
): Promise<{ success: boolean; error?: string }> {
  const queryDate = targetDate || new Date().toISOString().split("T")[0];

  // 1. Hapus dari database Supabase jika ID adalah UUID valid atau berdasarkan userCode
  if (isSupabaseConfigured && supabase) {
    try {
      const isUuid = id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      if (isUuid) {
        const { error } = await supabase.from("attendance_records").delete().eq("id", id);
        if (error) {
          console.warn("Gagal hapus record di Supabase:", error);
        }
      } else if (userCode && !id) {
        const { error } = await supabase
          .from("attendance_records")
          .delete()
          .eq("user_code", userCode)
          .eq("work_date", queryDate);
        if (error) {
          console.warn("Gagal hapus record by userCode di Supabase:", error);
        }
      }
    } catch (err: any) {
      console.warn("Exception hapus di Supabase:", err);
    }
  }

  // 2. Hapus juga dari cache localStorage secara bersih
  try {
    const localKey = `fieldforce:attendance_records:${queryDate}`;
    const list = getLocalAttendanceRecords(queryDate);
    const updated = list.filter((item) => {
      if (id) return item.id !== id;
      if (userCode) return item.userCode !== userCode;
      return true;
    });
    localStorage.setItem(localKey, JSON.stringify(updated));
    if (userCode) {
      localStorage.removeItem(`fieldforce:checkin:${userCode}:${queryDate}`);
    }
  } catch (_) {}

  // Broadcast update realtime
  if (isSupabaseConfigured && supabase) {
    void supabase.channel("scope:all").send({
      type: "broadcast",
      event: "data_changed",
      payload: { action: "attendance_deleted", id, userCode },
    });
  }

  window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
  return { success: true };
}
