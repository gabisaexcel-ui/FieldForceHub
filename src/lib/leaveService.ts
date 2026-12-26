import {
  computeAttendanceStatus,
  fetchAttendanceByDateRange,
  fetchAttendanceSettings,
} from "./attendanceService";
import {
  calculateEffectiveLeaveDays,
  fetchAllWeeklyOffSchedules,
  fetchHolidays,
  getCarryOverPolicyForYear,
  getHolidayForDate,
  getNonWorkingReasonForDate,
} from "./masterDataService";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, LeaveRequest, LeaveType, OperationalRole, RequestStatus } from "../types";

const LEAVE_STORAGE_KEY = "fieldforce:leave_requests";

const TYPE_LABELS: Record<LeaveType, string> = {
  annual_leave: "Cuti Tahunan",
  sick: "Izin Sakit (SKD)",
  off_swap: "Tukar Off Day",
  adjustment: "Adjustment Absensi",
  cancellation: "Pembatalan Cuti",
};

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

/**
 * Menghasilkan daftar tanggal YYYY-MM-DD secara inklusif dari startDate s/d endDate.
 * Contoh: 2026-12-25 s/d 2026-12-26 -> ["2026-12-25", "2026-12-26"] (2 hari).
 */
export function enumerateDateRange(startDate?: string, endDate?: string): string[] {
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
 * Hitung jumlah hari inklusif dari tanggal mulai sampai tanggal selesai.
 * Contoh: mulai tgl 25, selesai tgl 26 => 2 hari.
 */
export function countInclusiveDays(startDate?: string, endDate?: string): number {
  if (!startDate) return 1;
  const cleanStart = startDate.slice(0, 10);
  const cleanEnd = endDate && endDate.slice(0, 10) >= cleanStart ? endDate.slice(0, 10) : cleanStart;
  const [sy, sm, sd] = cleanStart.split("-").map(Number);
  const [ey, em, ed] = cleanEnd.split("-").map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return 1;
  const utcStart = Date.UTC(sy, sm - 1, sd);
  const utcEnd = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.round((utcEnd - utcStart) / 86400000);
  return Math.max(1, diffDays + 1);
}

/**
 * Ambil kumpulan tanggal YYYY-MM-DD cuti yang sudah disetujui pembatalannya untuk user tertentu.
 */
export function getCancelledLeaveDatesForUser(
  employeeName: string,
  userCode: string | undefined,
  requests: LeaveRequest[]
): Set<string> {
  const cancelled = new Set<string>();
  const nameLower = (employeeName || "").toLowerCase();
  const codeLower = (userCode || "").toLowerCase();

  requests.forEach((r) => {
    if (r.type !== "cancellation") return;
    // Pembatalan yang sudah disetujui FC (Approved / Final Approved / legacy Cancelled)
    const isApprovedCancel =
      r.status === "Approved" || r.status === "Final Approved" || r.status === "Cancelled";
    if (!isApprovedCancel) return;

    const matchUser =
      (codeLower && r.userCode && r.userCode.toLowerCase() === codeLower) ||
      (nameLower && r.employee.toLowerCase() === nameLower);
    if (!matchUser) return;

    enumerateDateRange(r.startDate, r.endDate).forEach((d) => cancelled.add(d));
  });

  return cancelled;
}

/**
 * Ambil peta tanggal YYYY-MM-DD -> LeaveRequest untuk semua SKD aktif/disetujui milik user.
 * Tanggal SKD tidak boleh dihitung sebagai hari Cuti Tahunan maupun Adjustment.
 */
export function getUserSkdDatesMap(
  employeeName: string,
  userCode: string | undefined,
  requests: LeaveRequest[]
): Map<string, LeaveRequest> {
  const map = new Map<string, LeaveRequest>();
  const nameLower = (employeeName || "").trim().toLowerCase();
  const codeLower = (userCode || "").trim().toLowerCase();

  requests.forEach((r) => {
    if (r.type !== "sick") return;
    if (r.status === "Rejected" || r.status === "Cancelled" || r.status === "Draft") return;
    const matchUser =
      (codeLower && r.userCode && r.userCode.trim().toLowerCase() === codeLower) ||
      (nameLower && r.employee.trim().toLowerCase() === nameLower);
    if (!matchUser) return;

    enumerateDateRange(r.startDate, r.endDate).forEach((d) => {
      if (!map.has(d)) map.set(d, r);
    });
  });

  return map;
}

/**
 * Ambil peta tanggal YYYY-MM-DD -> LeaveRequest untuk semua Cuti Tahunan aktif/disetujui
 * milik user (yang belum dibatalkan lewat Pembatalan Cuti).
 */
export function getUserActiveAnnualLeaveDatesMap(
  employeeName: string,
  userCode: string | undefined,
  requests: LeaveRequest[]
): Map<string, LeaveRequest> {
  const map = new Map<string, LeaveRequest>();
  const nameLower = (employeeName || "").trim().toLowerCase();
  const codeLower = (userCode || "").trim().toLowerCase();
  const cancelled = getCancelledLeaveDatesForUser(employeeName, userCode, requests);

  requests.forEach((r) => {
    if (r.type !== "annual_leave") return;
    if (r.status === "Rejected" || r.status === "Cancelled" || r.status === "Draft") return;
    const matchUser =
      (codeLower && r.userCode && r.userCode.trim().toLowerCase() === codeLower) ||
      (nameLower && r.employee.trim().toLowerCase() === nameLower);
    if (!matchUser) return;

    enumerateDateRange(r.startDate, r.endDate).forEach((d) => {
      if (cancelled.has(d)) return;
      if (!map.has(d)) map.set(d, r);
    });
  });

  return map;
}

export interface AttendanceLeaveBlock {
  kind: "skd" | "cuti" | "off_swap";
  request: LeaveRequest;
  label: string;
}

/**
 * Cek apakah user sedang tercatat SKD (aktif/disetujui), Cuti Tahunan (aktif/disetujui & belum dibatalkan),
 * atau Tanggal Off Pengganti (Tukar Off disetujui) pada tanggal tertentu -> memblokir absen.
 */
export function getUserActiveLeaveBlockingAttendance(
  dateIso: string | undefined,
  acc: { code?: string; username?: string; id?: string; name: string; role: string; area?: string },
  requests: LeaveRequest[]
): AttendanceLeaveBlock | null {
  if (!dateIso) return null;
  const clean = dateIso.slice(0, 10);
  const nameLower = (acc.name || "").trim().toLowerCase();
  const codeCandidates = [acc.code, acc.username, acc.id]
    .filter(Boolean)
    .map((x) => String(x).trim().toLowerCase());

  const isSame = (r: LeaveRequest) => {
    const rCode = (r.userCode || "").trim().toLowerCase();
    const rName = (r.employee || "").trim().toLowerCase();
    return (rCode && codeCandidates.includes(rCode)) || (nameLower && rName === nameLower);
  };

  // 1. Cek SKD aktif (baik FC Review maupun Approved/Final Approved, selama bukan Rejected/Cancelled/Draft)
  const skdMatch = requests.find(
    (r) =>
      r.type === "sick" &&
      r.status !== "Rejected" &&
      r.status !== "Cancelled" &&
      r.status !== "Draft" &&
      isSame(r) &&
      enumerateDateRange(r.startDate, r.endDate).includes(clean)
  );
  if (skdMatch) {
    return {
      kind: "skd",
      request: skdMatch,
      label: `Izin Sakit / SKD (${skdMatch.id})`,
    };
  }

  // 2. Cek Cuti Tahunan aktif/disetujui & belum dibatalkan
  const cancelledDates = getCancelledLeaveDatesForUser(acc.name, acc.code || acc.username, requests);
  if (!cancelledDates.has(clean)) {
    const cutiMatch = requests.find(
      (r) =>
        r.type === "annual_leave" &&
        r.status !== "Rejected" &&
        r.status !== "Cancelled" &&
        r.status !== "Draft" &&
        isSame(r) &&
        enumerateDateRange(r.startDate, r.endDate).includes(clean)
    );
    if (cutiMatch) {
      return {
        kind: "cuti",
        request: cutiMatch,
        label: `Cuti Tahunan (${cutiMatch.id})`,
      };
    }
  }

  // 3. Cek Tukar Off yang disetujui pada tanggal off pengganti (swapTargetDate -> hari OFF baru)
  const swapTargetMatch = requests.find(
    (r) =>
      r.type === "off_swap" &&
      (r.status === "Approved" || r.status === "Final Approved") &&
      isSame(r) &&
      r.swapTargetDate?.slice(0, 10) === clean
  );
  if (swapTargetMatch) {
    return {
      kind: "off_swap",
      request: swapTargetMatch,
      label: `Libur Pengganti Tukar Off (${swapTargetMatch.id})`,
    };
  }

  return null;
}

/**
 * Cek apakah tanggal OFF mingguan user sudah ditukar ke hari lain (Tukar Off Approved)
 * sehingga pada tanggal off asli (swapOriginalDate) user wajib masuk dan boleh absen.
 */
export function isOriginalOffSwappedOut(
  dateIso: string | undefined,
  acc: { code?: string; username?: string; id?: string; name: string },
  requests: LeaveRequest[]
): boolean {
  if (!dateIso) return false;
  const clean = dateIso.slice(0, 10);
  const nameLower = (acc.name || "").trim().toLowerCase();
  const codeCandidates = [acc.code, acc.username, acc.id]
    .filter(Boolean)
    .map((x) => String(x).trim().toLowerCase());

  return requests.some((r) => {
    if (r.type !== "off_swap") return false;
    if (r.status !== "Approved" && r.status !== "Final Approved") return false;
    const rCode = (r.userCode || "").trim().toLowerCase();
    const rName = (r.employee || "").trim().toLowerCase();
    const same = (rCode && codeCandidates.includes(rCode)) || (nameLower && rName === nameLower);
    return same && r.swapOriginalDate?.slice(0, 10) === clean;
  });
}

export interface ExtendedEffectiveLeaveCalc {
  totalCalendarDays: number;
  effectiveDays: number;
  effectiveDates: string[];
  excludedDates: { iso: string; kind: "holiday" | "off" | "skd"; label: string }[];
}

/**
 * Hitung hari efektif pengajuan dengan mengecualikan:
 * - Hari Libur Nasional / Area
 * - Jadwal Libur Mingguan (OFF) milik user
 * - Khusus Cuti Tahunan & Adjustment: juga mengecualikan tanggal yang sudah tercatat SKD aktif/approved!
 */
export function calculateEffectiveLeaveWithSkd(
  leaveType: LeaveType,
  startDate: string | undefined,
  endDate: string | undefined,
  acc: { code?: string; username?: string; id?: string; name: string; role: string; area?: string },
  requests: LeaveRequest[],
  holidays?: import("../types").HolidayItem[],
  weeklyOffMap?: Record<string, import("../types").WeeklyOffSchedule>
): ExtendedEffectiveLeaveCalc {
  const base = calculateEffectiveLeaveDays(startDate, endDate, acc, holidays, weeklyOffMap);
  if (leaveType !== "annual_leave" && leaveType !== "adjustment") {
    return {
      ...base,
      excludedDates: base.excludedDates.map((e) => ({ ...e })),
    };
  }

  const skdMap = getUserSkdDatesMap(acc.name, acc.code || acc.username, requests);
  const effectiveDates: string[] = [];
  const excludedDates: ExtendedEffectiveLeaveCalc["excludedDates"] = [
    ...base.excludedDates.map((e) => ({ ...e })),
  ];

  base.effectiveDates.forEach((iso) => {
    const skdReq = skdMap.get(iso);
    if (skdReq) {
      excludedDates.push({
        iso,
        kind: "skd",
        label: `Sudah tercatat SKD / Sakit (${skdReq.id}) - tidak dihitung ${
          leaveType === "annual_leave" ? "cuti" : "adjustment"
        }`,
      });
    } else {
      effectiveDates.push(iso);
    }
  });

  excludedDates.sort((a, b) => a.iso.localeCompare(b.iso));

  return {
    totalCalendarDays: base.totalCalendarDays,
    effectiveDays: effectiveDates.length,
    effectiveDates,
    excludedDates,
  };
}

function parseStoredAttachment(raw?: string | null): {
  name?: string;
  key?: string;
  dataUrl?: string;
} {
  if (!raw) return {};
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      return {
        name: parsed.name || undefined,
        key: parsed.key || undefined,
        dataUrl: parsed.dataUrl || undefined,
      };
    } catch {
      // fall through
    }
  }
  if (raw.startsWith("data:")) {
    return { name: "Lampiran", key: raw, dataUrl: raw };
  }
  const cleanName = raw.includes("/") ? raw.split("/").pop() : raw;
  return { name: cleanName || raw, key: raw };
}

function encodeStoredAttachment(
  name?: string,
  key?: string,
  dataUrl?: string
): string | null {
  if (!name && !key && !dataUrl) return null;
  if (dataUrl && dataUrl.length <= 4_500_000) {
    return JSON.stringify({ name: name || "lampiran", key: key || "", dataUrl });
  }
  return key || name || null;
}

function extractAdjustmentTime(reason?: string | null): string | undefined {
  if (!reason) return undefined;
  const m = String(reason).match(/\[Jam\s+(\d{2}:\d{2})\s*WIB\]/i);
  return m ? m[1] : undefined;
}

function stripAdjustmentTimeTag(reason?: string | null): string {
  return String(reason || "")
    .replace(/\[Jam\s+\d{2}:\d{2}\s*WIB\]\s*/i, "")
    .trim();
}

function formatIsoTimeHHmm(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export async function fetchLeaveRequests(): Promise<LeaveRequest[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("leave_requests")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: LeaveRequest[] = data.map((d: any) => {
          const rType = (d.request_type as LeaveType) || "annual_leave";
          const datesLabel =
            rType === "off_swap" && d.start_date && d.swap_target_date
              ? `Off ${d.start_date} → ${d.swap_target_date}`
              : d.start_date && d.end_date
              ? d.start_date === d.end_date
                ? d.start_date
                : `${d.start_date} s/d ${d.end_date}`
              : d.start_date || "-";

          const ev = parseStoredAttachment(d.evidence_path);
          const hoDataUrl =
            typeof d.final_document_path === "string" && d.final_document_path.startsWith("data:")
              ? d.final_document_path
              : undefined;
          const hoKey = d.ho_signed_document_path || undefined;
          const hoName =
            d.exported_document_path ||
            (hoKey ? hoKey.split("/").pop() : undefined) ||
            (hoDataUrl ? `Hasil_HO_${d.request_number || "cuti"}.pdf` : undefined);

          const personRef = {
            code: d.user_code || undefined,
            name: d.employee_name || d.user_code || "Manpower",
            role: (d.user_role as OperationalRole) || "MD",
            area: d.area_code || "Surabaya",
          };
          const computedDays =
            rType === "off_swap"
              ? getHolidayForDate(d.start_date, personRef.area) ||
                getHolidayForDate(d.swap_target_date, personRef.area)
                ? 0
                : 1
              : d.start_date
              ? calculateEffectiveLeaveDays(
                  d.start_date,
                  d.end_date || d.start_date,
                  personRef
                ).effectiveDays
              : Number(d.days || 1);

          return {
            id: d.request_number || d.id,
            employee: personRef.name,
            userCode: personRef.code,
            role: personRef.role,
            area: personRef.area,
            type: rType,
            typeLabel: TYPE_LABELS[rType] || "Cuti",
            dates: datesLabel,
            startDate: d.start_date || undefined,
            endDate: d.end_date || undefined,
            swapOriginalDate: rType === "off_swap" ? d.start_date || undefined : undefined,
            swapTargetDate: d.swap_target_date || undefined,
            adjustmentTime: rType === "adjustment" ? extractAdjustmentTime(d.reason) : undefined,
            days: computedDays,
            reason: d.reason || "",
            status: (d.status_label as RequestStatus) || mapDbStatus(d.status),
            updatedAt: d.updated_at ? new Date(d.updated_at).toLocaleString("id-ID") : "Baru saja",
            evidenceUrl: ev.name,
            evidenceKey: ev.dataUrl || ev.key,
            evidenceDataUrl: ev.dataUrl,
            fcSignature: d.fc_signature_path || undefined,
            hoSignatureUploaded: Boolean(hoDataUrl || hoKey),
            hoSignedFileKey: hoDataUrl || hoKey,
            hoSignedFileName: hoName,
            hoSignedFileDataUrl: hoDataUrl,
            balanceDeducted: Boolean(d.leave_balance_deducted),
          };
        });
        try {
          // Simpan versi ringan ke localStorage tanpa meledakkan quota
          const lite = mapped.map(({ hoSignedFileDataUrl: _a, evidenceDataUrl: _b, ...rest }) => rest);
          localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(lite));
        } catch {
          // ignore quota error
        }
        return mapped;
      }
    } catch (err) {
      console.warn("fetchLeaveRequests error:", err);
    }
  }

  try {
    const raw = localStorage.getItem(LEAVE_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

function mapDbStatus(dbStatus: string): RequestStatus {
  switch (dbStatus) {
    case "draft":
      return "Draft";
    case "fc_review":
      return "FC Review";
    case "fc_approved":
      return "Approved";
    case "awaiting_ho_signature":
      return "Menunggu HO TTD";
    case "final_approved":
      return "Final Approved";
    case "rejected":
      return "Rejected";
    case "cancelled":
      return "Cancelled";
    default:
      return "Pending";
  }
}

function toDbStatus(status: RequestStatus): string {
  switch (status) {
    case "Draft":
      return "draft";
    case "FC Review":
      return "fc_review";
    case "Approved":
      return "fc_approved";
    case "Menunggu HO TTD":
      return "awaiting_ho_signature";
    case "Final Approved":
      return "final_approved";
    case "Rejected":
      return "rejected";
    case "Cancelled":
      return "cancelled";
    default:
      return "submitted";
  }
}

export function computeLeaveBalance(
  employeeName: string,
  userCode: string | undefined,
  requests: LeaveRequest[],
  refYear = new Date().getFullYear(),
  refMonth = new Date().getMonth() + 1
) {
  const policy = getCarryOverPolicyForYear(refYear);
  const annualQuota = policy.annualQuota;
  const carryOver =
    policy.validUntilMonth > 0 && refMonth <= policy.validUntilMonth
      ? policy.maxCarryOverDays
      : 0;
  const maxDaysPerMonth = policy.maxDaysPerMonth;

  const matchUser = (r: LeaveRequest) =>
    (userCode && r.userCode && r.userCode.toLowerCase() === userCode.toLowerCase()) ||
    r.employee.toLowerCase() === employeeName.toLowerCase();

  const cancelledDates = getCancelledLeaveDatesForUser(employeeName, userCode, requests);
  const yearPrefix = `${refYear}-`;
  const monthPrefix = `${refYear}-${String(refMonth).padStart(2, "0")}-`;

  const activeAnnualDatesYear = new Set<string>();
  const activeAnnualDatesMonth = new Set<string>();

  const skdDates = getUserSkdDatesMap(employeeName, userCode, requests);

  requests
    .filter(
      (r) =>
        matchUser(r) &&
        r.type === "annual_leave" &&
        (r.status === "Final Approved" || r.status === "Approved")
    )
    .forEach((r) => {
      const personRef = {
        code: r.userCode || userCode,
        name: r.employee || employeeName,
        role: r.role,
        area: r.area,
      };
      const effDates = calculateEffectiveLeaveDays(
        r.startDate,
        r.endDate,
        personRef
      ).effectiveDates;
      effDates.forEach((d) => {
        if (cancelledDates.has(d)) return;
        if (skdDates.has(d)) return; // Tanggal SKD tidak memotong saldo cuti
        if (d.startsWith(yearPrefix)) activeAnnualDatesYear.add(d);
        if (d.startsWith(monthPrefix)) activeAnnualDatesMonth.add(d);
      });
    });

  const usedThisYear = activeAnnualDatesYear.size;
  const usedThisMonth = activeAnnualDatesMonth.size;

  return {
    annualQuota,
    carryOver,
    validUntilMonth: policy.validUntilMonth,
    maxDaysPerMonth,
    totalEntitlement: annualQuota + carryOver,
    usedThisYear,
    usedThisMonth,
    remaining: Math.max(0, annualQuota + carryOver - usedThisYear),
  };
}

export interface CreateLeavePayload {
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  targetLeaveId?: string;
  swapOriginalDate?: string;
  swapTargetDate?: string;
  adjustmentTime?: string;
  evidenceUrl?: string;
  evidenceKey?: string;
  evidenceDataUrl?: string;
  fcSignature?: string;
}

function formatDateIdShort(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  if (!y || !m || !d) return iso;
  return `${d} ${months[m - 1] || m} ${y}`;
}

export async function createLeaveRequest(
  account: DemoAccount,
  payload: CreateLeavePayload
): Promise<{ success: boolean; requests?: LeaveRequest[]; error?: string }> {
  const current = await fetchLeaveRequests();
  const [holidays, weeklyOffMap] = await Promise.all([
    fetchHolidays(),
    fetchAllWeeklyOffSchedules(),
  ]);
  const role: OperationalRole = account.role === "ALL" ? "FC" : account.role;
  const userCode = account.code || account.username || account.id;
  const personRef = {
    code: userCode,
    username: account.username,
    id: account.id,
    name: account.name,
    role,
    area: account.area,
  };

  // Validasi per aturan blueprint
  if (!payload.reason.trim()) {
    return { success: false, error: "Alasan wajib diisi!" };
  }
  if (payload.type === "sick" && !payload.evidenceUrl && !payload.evidenceKey) {
    return { success: false, error: "Izin Sakit (SKD) wajib melampirkan dokumen SKD!" };
  }
  if (payload.type === "adjustment" && !payload.evidenceUrl && !payload.evidenceKey) {
    return { success: false, error: "Adjustment absensi wajib melampirkan bukti!" };
  }
  const normalizedAdjTime =
    payload.type === "adjustment"
      ? /^\d{2}:\d{2}$/.test((payload.adjustmentTime || "").trim())
        ? (payload.adjustmentTime || "").trim()
        : "08:00"
      : undefined;
  if (payload.type === "off_swap" && (!payload.swapOriginalDate || !payload.swapTargetDate)) {
    return { success: false, error: "Tukar Off wajib mengisi tanggal off asli dan tanggal pengganti!" };
  }
  if (payload.type === "off_swap") {
    if (payload.swapOriginalDate === payload.swapTargetDate) {
      return {
        success: false,
        error: "Tanggal Off Pengganti harus berbeda dengan Tanggal Off Asli!",
      };
    }
    const origHol = getHolidayForDate(payload.swapOriginalDate, account.area, holidays);
    if (origHol) {
      return {
        success: false,
        error: `Tanggal off asli (${formatDateIdShort(payload.swapOriginalDate!)}) adalah Hari Libur (${origHol.name}). Tukar Off tidak dapat dilakukan pada hari libur.`,
      };
    }
    const targetHol = getHolidayForDate(payload.swapTargetDate, account.area, holidays);
    if (targetHol) {
      return {
        success: false,
        error: `Tanggal off pengganti (${formatDateIdShort(payload.swapTargetDate!)}) adalah Hari Libur (${targetHol.name}). Tukar Off tidak dapat dilakukan pada hari libur.`,
      };
    }
    const targetNonWork = getNonWorkingReasonForDate(
      payload.swapTargetDate,
      personRef,
      holidays,
      weeklyOffMap
    );
    if (targetNonWork && targetNonWork.kind === "off") {
      return {
        success: false,
        error: `Tanggal off pengganti (${formatDateIdShort(payload.swapTargetDate!)}) sudah merupakan hari OFF mingguan Anda. Pilih hari kerja lain sebagai pengganti.`,
      };
    }
    const targetSkd = getUserSkdDatesMap(account.name, userCode, current).get(
      payload.swapTargetDate!.slice(0, 10)
    );
    if (targetSkd) {
      return {
        success: false,
        error: `Tanggal off pengganti (${formatDateIdShort(payload.swapTargetDate!)}) sudah tercatat SKD (${targetSkd.id}). Pilih tanggal lain.`,
      };
    }

    // Cek apakah tanggal off pengganti sudah tercatat Cuti Tahunan aktif
    const targetCuti = current.find(
      (r) =>
        r.type === "annual_leave" &&
        r.status !== "Rejected" &&
        r.status !== "Cancelled" &&
        ((userCode && r.userCode && r.userCode.toLowerCase() === userCode.toLowerCase()) ||
          r.employee.toLowerCase() === account.name.toLowerCase()) &&
        enumerateDateRange(r.startDate, r.endDate).includes(payload.swapTargetDate!.slice(0, 10)) &&
        !getCancelledLeaveDatesForUser(account.name, userCode, current).has(
          payload.swapTargetDate!.slice(0, 10)
        )
    );
    if (targetCuti) {
      return {
        success: false,
        error: `Tanggal off pengganti (${formatDateIdShort(payload.swapTargetDate!)}) sudah tercatat Cuti Tahunan (${targetCuti.id}). Pilih tanggal lain.`,
      };
    }

    // Cek apakah user SUDAH absen / check-in pada tanggal off pengganti
    const targetIso = payload.swapTargetDate!.slice(0, 10);
    const targetAttList = await fetchAttendanceByDateRange(targetIso, targetIso);
    const codeCandidates = [account.code, account.username, account.id]
      .filter(Boolean)
      .map((x) => String(x).trim().toLowerCase());
    const nameLower = account.name.trim().toLowerCase();
    const existingCheckin = targetAttList.find((att) => {
      const aCode = (att.userCode || "").trim().toLowerCase();
      const aName = (att.name || "").trim().toLowerCase();
      return (aCode && codeCandidates.includes(aCode)) || (nameLower && aName === nameLower);
    });
    if (existingCheckin) {
      return {
        success: false,
        error: `Tanggal off pengganti (${formatDateIdShort(targetIso)}) sudah tercatat presensi check-in (${
          existingCheckin.checkInFull || existingCheckin.checkIn
        } WIB). Tidak dapat mengajukan Tukar Off ke tanggal yang sudah absen.`,
      };
    }

    // Cek apakah tanggal off asli sudah pernah ditukar sebelumnya
    const alreadySwappedOrig = current.find(
      (r) =>
        r.type === "off_swap" &&
        r.status !== "Rejected" &&
        r.status !== "Cancelled" &&
        r.swapOriginalDate === payload.swapOriginalDate &&
        ((userCode && r.userCode && r.userCode.toLowerCase() === userCode.toLowerCase()) ||
          r.employee.toLowerCase() === account.name.toLowerCase())
    );
    if (alreadySwappedOrig) {
      return {
        success: false,
        error: `Tanggal off asli (${formatDateIdShort(payload.swapOriginalDate!)}) sudah pernah diajukan Tukar Off (${alreadySwappedOrig.id}).`,
      };
    }
  }
  const todayIso = new Date().toISOString().split("T")[0];
  let safeStartDate =
    payload.type === "off_swap"
      ? payload.swapOriginalDate || todayIso
      : payload.startDate || todayIso;
  let rawEndDate =
    payload.type === "off_swap"
      ? payload.swapOriginalDate || todayIso
      : payload.endDate || safeStartDate;
  let safeEndDate = rawEndDate < safeStartDate ? safeStartDate : rawEndDate;

  const isSameUser = (r: LeaveRequest) =>
    (userCode && r.userCode && r.userCode.toLowerCase() === userCode.toLowerCase()) ||
    r.employee.toLowerCase() === account.name.toLowerCase();

  const alreadyCancelledDates = getCancelledLeaveDatesForUser(account.name, userCode, current);

  // Khusus Pembatalan Cuti: wajib mengacu pada kode cuti tahunan aktif & tanggal terkunci otomatis mengikuti kode cuti tersebut
  let cancelReasonText = payload.reason.trim();
  if (payload.type === "cancellation") {
    const targetLeave = current.find(
      (r) =>
        isSameUser(r) &&
        r.type === "annual_leave" &&
        r.status !== "Cancelled" &&
        r.status !== "Rejected" &&
        (payload.targetLeaveId ? r.id === payload.targetLeaveId : r.startDate === safeStartDate)
    );
    if (!targetLeave || !targetLeave.startDate) {
      return {
        success: false,
        error: "Pilih kode cuti tahunan aktif yang akan dibatalkan terlebih dahulu!",
      };
    }

    safeStartDate = targetLeave.startDate;
    safeEndDate =
      targetLeave.endDate && targetLeave.endDate >= targetLeave.startDate
        ? targetLeave.endDate
        : targetLeave.startDate;

    const hasPendingOrApprovedCancel = current.some(
      (r) =>
        isSameUser(r) &&
        r.type === "cancellation" &&
        r.status !== "Rejected" &&
        r.startDate === safeStartDate &&
        (r.endDate || r.startDate) === safeEndDate
    );
    if (hasPendingOrApprovedCancel) {
      return {
        success: false,
        error: `Pembatalan untuk kode cuti ${targetLeave.id} (${safeStartDate}${
          safeEndDate !== safeStartDate ? ` s/d ${safeEndDate}` : ""
        }) sudah pernah diajukan!`,
      };
    }

    if (!cancelReasonText.includes(targetLeave.id)) {
      cancelReasonText = `[Batal ${targetLeave.id}] ${cancelReasonText}`;
    }
  }

  // Hitung hari efektif (mengecualikan hari libur nasional/area, jadwal OFF mingguan, & tanggal SKD utk cuti/adjustment)
  const effectiveCalc = calculateEffectiveLeaveWithSkd(
    payload.type,
    safeStartDate,
    safeEndDate,
    personRef,
    current,
    holidays,
    weeklyOffMap
  );
  if (
    payload.type !== "off_swap" &&
    payload.type !== "cancellation" &&
    effectiveCalc.effectiveDays === 0
  ) {
    const reasons = effectiveCalc.excludedDates
      .map((e) => `${formatDateIdShort(e.iso)} (${e.label})`)
      .join(", ");
    return {
      success: false,
      error: `Seluruh tanggal yang dipilih tidak dapat dihitung (${reasons}). Tidak ada hari kerja efektif yang tersisa.`,
    };
  }

  const calculatedDays =
    payload.type === "off_swap" ? 1 : effectiveCalc.effectiveDays;

  if (payload.type === "sick") {
    // Cek bentrok tanggal SKD yang sudah diajukan sebelumnya
    const existingSkdMap = getUserSkdDatesMap(account.name, userCode, current);
    const conflictSkd = effectiveCalc.effectiveDates.filter((d) => existingSkdMap.has(d));
    if (conflictSkd.length > 0) {
      const labels = conflictSkd.map(formatDateIdShort).join(", ");
      return {
        success: false,
        error: `Tanggal ${labels} sudah pernah diajukan / tercatat SKD! Pilih tanggal lain yang tidak bentrok.`,
      };
    }
  }

  if (payload.type === "annual_leave") {
    // Cek bentrok tanggal: tidak boleh mengajukan cuti di tanggal kerja yang sudah pernah cuti (aktif / approved / final approved)
    const existingAnnualDates = new Set<string>();
    current
      .filter(
        (r) =>
          isSameUser(r) &&
          r.type === "annual_leave" &&
          r.status !== "Rejected" &&
          r.status !== "Cancelled"
      )
      .forEach((r) => {
        calculateEffectiveLeaveWithSkd(
          "annual_leave",
          r.startDate,
          r.endDate,
          personRef,
          current,
          holidays,
          weeklyOffMap
        ).effectiveDates.forEach((d) => {
          if (!alreadyCancelledDates.has(d)) {
            existingAnnualDates.add(d);
          }
        });
      });

    const requestedDates = effectiveCalc.effectiveDates;
    const conflictDates = requestedDates.filter((d) => existingAnnualDates.has(d));
    if (conflictDates.length > 0) {
      const labels = conflictDates.map(formatDateIdShort).join(", ");
      return {
        success: false,
        error: `Tanggal ${labels} sudah pernah diajukan/tercatat cuti! Tidak boleh mengajukan 2 kali cuti di hari yang sama.`,
      };
    }

    // Cek juga apakah user sudah melakukan presensi check-in di tanggal cuti tersebut
    const attInRange = await fetchAttendanceByDateRange(safeStartDate, safeEndDate);
    const codeCandidates = [account.code, account.username, account.id]
      .filter(Boolean)
      .map((x) => String(x).trim().toLowerCase());
    const nameLower = account.name.trim().toLowerCase();
    const checkedInDates = new Set(
      attInRange
        .filter((att) => {
          const aCode = (att.userCode || "").trim().toLowerCase();
          const aName = (att.name || "").trim().toLowerCase();
          return (aCode && codeCandidates.includes(aCode)) || (nameLower && aName === nameLower);
        })
        .map((att) => att.workDate)
        .filter(Boolean) as string[]
    );
    const checkedInConflict = requestedDates.filter((d) => checkedInDates.has(d));
    if (checkedInConflict.length > 0) {
      const labels = checkedInConflict.map(formatDateIdShort).join(", ");
      return {
        success: false,
        error: `Tanggal ${labels} sudah tercatat presensi/check-in! Tidak dapat mengajukan cuti pada tanggal yang sudah absen.`,
      };
    }

    const startYear = Number(safeStartDate.split("-")[0]) || new Date().getFullYear();
    const startMonth = Number(safeStartDate.split("-")[1]) || new Date().getMonth() + 1;
    const bal = computeLeaveBalance(account.name, userCode, current, startYear, startMonth);
    if (calculatedDays > bal.maxDaysPerMonth) {
      return {
        success: false,
        error: `Aturan cuti tahunan maksimal ${bal.maxDaysPerMonth} hari per bulan! (Terhitung ${calculatedDays} hari)`,
      };
    }
    if (bal.usedThisMonth + calculatedDays > bal.maxDaysPerMonth) {
      return {
        success: false,
        error: `Kuota cuti bulan ini tinggal ${Math.max(0, bal.maxDaysPerMonth - bal.usedThisMonth)} hari (max ${bal.maxDaysPerMonth} hari/bulan).`,
      };
    }
    if (bal.remaining < calculatedDays) {
      return {
        success: false,
        error: `Saldo cuti tidak mencukupi (tersisa ${bal.remaining} hari).`,
      };
    }
  }

  // Tentukan status awal sesuai role & jenis pengajuan:
  // - Cuti Tahunan FC: input TTD FC -> langsung Menunggu HO TTD (skip approval FC -> tinggal upload hasil HO)
  // - SKD / Tukar Off / Adjustment / Pembatalan oleh FC sendiri: langsung Approved (tanpa approval FC)
  // - Cuti Tahunan Salesman: langsung Menunggu HO TTD (bypass FC)
  // - Pengajuan MD/MDPS & selain cuti Salesman: FC Review
  let initialStatus: RequestStatus = "FC Review";
  if (role === "FC") {
    initialStatus = payload.type === "annual_leave" ? "Menunggu HO TTD" : "Approved";
  } else if (payload.type === "annual_leave" && role === "Salesman") {
    initialStatus = "Menunggu HO TTD";
  }

  const prefixMap: Record<LeaveType, string> = {
    annual_leave: "CUT",
    sick: "SKD",
    off_swap: "OFF",
    adjustment: "ADJ",
    cancellation: "BTL",
  };
  const newId = `${prefixMap[payload.type]}-${Math.floor(1000 + Math.random() * 9000)}`;
  const dateLabel =
    payload.type === "off_swap"
      ? `Off ${payload.swapOriginalDate} → ${payload.swapTargetDate}`
      : safeStartDate === safeEndDate
      ? safeStartDate
      : `${safeStartDate} s/d ${safeEndDate}`;

  let finalReasonText = cancelReasonText;
  if (payload.type === "adjustment" && normalizedAdjTime) {
    const cleanAdj = stripAdjustmentTimeTag(cancelReasonText);
    finalReasonText = `[Jam ${normalizedAdjTime} WIB] ${cleanAdj}`;
  }

  const newReq: LeaveRequest = {
    id: newId,
    employee: account.name,
    userCode,
    role,
    area: account.area,
    type: payload.type,
    typeLabel: TYPE_LABELS[payload.type],
    dates: dateLabel,
    startDate: safeStartDate,
    endDate: safeEndDate,
    swapOriginalDate: payload.type === "off_swap" ? payload.swapOriginalDate : undefined,
    swapTargetDate: payload.type === "off_swap" ? payload.swapTargetDate : undefined,
    adjustmentTime: normalizedAdjTime,
    days: calculatedDays,
    reason: finalReasonText,
    status: initialStatus,
    updatedAt: "Baru saja",
    evidenceUrl: payload.evidenceUrl,
    evidenceKey: payload.evidenceDataUrl || payload.evidenceKey,
    evidenceDataUrl: payload.evidenceDataUrl,
    fcSignature:
      role === "FC" && payload.type === "annual_leave"
        ? payload.fcSignature || `TTD_FC_${account.name}`
        : undefined,
  };

  let next = [newReq, ...current];
  const autoCancelledAnnualIds: string[] = [];

  // Jika Pembatalan Cuti oleh FC langsung Approved, tandai cuti tahunan target sebagai Cancelled
  if (initialStatus === "Approved" && newReq.type === "cancellation") {
    const cancelSet = new Set(enumerateDateRange(newReq.startDate, newReq.endDate));
    const targetNameLower = newReq.employee.toLowerCase();
    const targetCodeLower = (newReq.userCode || "").toLowerCase();

    next = next.map((item) => {
      if (item.type !== "annual_leave") return item;
      if (item.status === "Cancelled" || item.status === "Rejected") return item;
      const sameUser =
        (targetCodeLower && item.userCode && item.userCode.toLowerCase() === targetCodeLower) ||
        item.employee.toLowerCase() === targetNameLower;
      if (!sameUser) return item;
      const leaveDates = enumerateDateRange(item.startDate, item.endDate);
      const allDatesCancelled = leaveDates.length > 0 && leaveDates.every((d) => cancelSet.has(d));
      if (allDatesCancelled) {
        autoCancelledAnnualIds.push(item.id);
        return {
          ...item,
          status: "Cancelled" as RequestStatus,
          balanceDeducted: false,
          updatedAt: "Dibatalkan",
        };
      }
      return item;
    });
  }

  try {
    const lite = next.map(({ hoSignedFileDataUrl: _a, evidenceDataUrl: _b, ...rest }) => rest);
    localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(lite));
  } catch {
    // ignore quota error
  }

  if (isSupabaseConfigured && supabase) {
    const encodedEvidence = encodeStoredAttachment(
      newReq.evidenceUrl,
      payload.evidenceKey,
      payload.evidenceDataUrl
    );
    const { error: insertErr } = await supabase
      .from("leave_requests")
      .insert({
        request_number: newReq.id,
        user_code: userCode,
        employee_name: newReq.employee,
        user_role: newReq.role,
        request_type: newReq.type,
        start_date: safeStartDate,
        end_date: safeEndDate,
        swap_target_date: newReq.swapTargetDate || null,
        days: newReq.days,
        reason: newReq.reason,
        evidence_path: encodedEvidence,
        status: toDbStatus(newReq.status),
        status_label: newReq.status,
        fc_signature_path: newReq.fcSignature || null,
        division_code: newReq.role,
        area_code: newReq.area,
      });
    if (insertErr) {
      console.warn("Supabase leave insert error:", insertErr.message);
    }

    for (const annId of autoCancelledAnnualIds) {
      await supabase
        .from("leave_requests")
        .update({
          status: "cancelled",
          status_label: "Cancelled",
          leave_balance_deducted: false,
          updated_at: new Date().toISOString(),
        })
        .eq("request_number", annId);
    }
  }

  // Jika Adjustment oleh FC langsung Approved, otomatis terapkan ke catatan absensi
  if (initialStatus === "Approved" && newReq.type === "adjustment") {
    await applyApprovedAdjustmentToAttendance(newReq, account.name);
  }
  if (initialStatus === "Approved" && (newReq.type === "cancellation" || newReq.type === "off_swap" || newReq.type === "sick")) {
    window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
  }

  pushNotification({
    targetRole: initialStatus === "FC Review" ? "FC" : role,
    title: `Pengajuan ${newReq.typeLabel} Baru (${newReq.id})`,
    body: `${newReq.employee} (${newReq.role}) mengajukan ${newReq.typeLabel}: ${newReq.dates}. Status: ${newReq.status}.`,
    moduleKey: "leave",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "SUBMIT_LEAVE",
    module: "Cuti & Izin",
    detail: `${newReq.id} (${newReq.typeLabel}) - ${newReq.dates}`,
  });
  notifyChange();
  return { success: true, requests: next };
}

async function applyApprovedAdjustmentToAttendance(req: LeaveRequest, approverName: string) {
  const [holidays, weeklyOffMap, attSettings] = await Promise.all([
    fetchHolidays(),
    fetchAllWeeklyOffSchedules(),
    fetchAttendanceSettings(req.role),
  ]);
  const allDates = enumerateDateRange(req.startDate, req.endDate);
  const dates = allDates.filter(
    (d) =>
      !getNonWorkingReasonForDate(
        d,
        { code: req.userCode, name: req.employee, role: req.role, area: req.area },
        holidays,
        weeklyOffMap
      )
  );
  if (dates.length === 0) return;

  const adjTime = req.adjustmentTime || extractAdjustmentTime(req.reason) || "08:00";
  const computed = computeAttendanceStatus(adjTime, attSettings);
  const statusShortLabel =
    computed.statusKey === "great"
      ? "Great"
      : computed.statusKey === "safe"
      ? "Safe"
      : computed.statusKey === "alert"
      ? "Alert"
      : "Warning";
  const cleanReason = stripAdjustmentTimeTag(req.reason) || req.reason;
  const divisionCode = req.role === "Salesman" ? "SALES" : req.role;
  const userCodeLower = (req.userCode || "").trim().toLowerCase();
  const employeeLower = (req.employee || "").trim().toLowerCase();

  for (const workDate of dates) {
    const checkInIso = `${workDate}T${adjTime}:00+07:00`;
    let insertedId: string | undefined;
    let origTimeNote = "";
    let existingLat: number | null = null;
    let existingLng: number | null = null;

    if (isSupabaseConfigured && supabase) {
      try {
        // Cek apakah sudah ada record check-in asli di tanggal tersebut (JANGAN ditimpa agar history telat tetap utuh!)
        const { data: dayRows, error: fetchErr } = await supabase
          .from("attendance_records")
          .select("id, check_in_at, user_code, user_name, latitude, longitude, notes")
          .eq("work_date", workDate)
          .order("check_in_at", { ascending: false });

        const matchedOriginals = !fetchErr && Array.isArray(dayRows)
          ? dayRows.filter((row: any) => {
              const rCode = String(row.user_code || "").trim().toLowerCase();
              const rName = String(row.user_name || "").trim().toLowerCase();
              const isAdjRow = /^\[(Koreksi\s+)?Adjustment\s+/i.test(String(row.notes || "").trim());
              if (isAdjRow) return false;
              return (
                (userCodeLower && rCode && rCode === userCodeLower) ||
                (employeeLower && rName && rName === employeeLower)
              );
            })
          : [];

        if (matchedOriginals.length > 0) {
          const origRow = matchedOriginals[0];
          origTimeNote = ` (Koreksi ${formatIsoTimeHHmm(origRow.check_in_at)} -> ${adjTime} WIB)`;
          if (origRow.latitude != null) existingLat = Number(origRow.latitude);
          if (origRow.longitude != null) existingLng = Number(origRow.longitude);
        }

        const finalNoteText = `[Adjustment ${req.id}${
          origTimeNote || ` (${adjTime} WIB)`
        } - Disetujui ${approverName}] ${cleanReason}`;

        // Selalu INSERT record hasil Adjustment baru agar history absen telat asli TIDAK hilang
        const insertPayload: Record<string, any> = {
          work_date: workDate,
          check_in_at: checkInIso,
          status: computed.statusKey,
          notes: finalNoteText,
          area_code: req.area || "Surabaya",
          division_code: divisionCode,
          user_code: req.userCode || req.employee,
          user_name: req.employee,
          user_role: req.role,
          selfie_path: req.evidenceDataUrl || req.evidenceKey || null,
        };
        if (existingLat != null && existingLng != null) {
          insertPayload.latitude = existingLat;
          insertPayload.longitude = existingLng;
        }

        const { data: inserted, error } = await supabase
          .from("attendance_records")
          .insert(insertPayload)
          .select("id")
          .single();

        if (!error && inserted?.id) {
          insertedId = inserted.id;
        } else if (error) {
          console.warn("Insert attendance adjustment error:", error.message);
        }
      } catch (err) {
        console.warn("Apply attendance adjustment exception:", err);
      }
    }

    const finalNoteText = `[Adjustment ${req.id}${
      origTimeNote || ` (${adjTime} WIB)`
    } - Disetujui ${approverName}] ${cleanReason}`;

    // Sinkronkan ke cache localStorage (tambahkan record baru tanpa menghapus history asli)
    try {
      const cacheKey = `fieldforce:attendance_records:${workDate}`;
      const raw = localStorage.getItem(cacheKey);
      const existing: any[] = raw ? JSON.parse(raw) : [];
      const newRecord = {
        id: insertedId || `adj-${req.id}-${workDate}`,
        name: req.employee,
        role: req.role,
        area: req.area,
        checkIn: adjTime,
        checkInFull: `${adjTime}:00`,
        checkInAt: checkInIso,
        status: statusShortLabel,
        rawStatus: computed.statusKey,
        note: finalNoteText,
        userCode: req.userCode,
        selfiePath: req.evidenceDataUrl || req.evidenceKey || undefined,
        latitude: existingLat ?? undefined,
        longitude: existingLng ?? undefined,
        workDate,
        divisionCode,
      };
      localStorage.setItem(cacheKey, JSON.stringify([newRecord, ...existing]));
    } catch {
      // ignore storage errors
    }
  }

  if (isSupabaseConfigured && supabase) {
    void supabase.channel("scope:all").send({
      type: "broadcast",
      event: "data_changed",
      payload: { action: "attendance_adjusted", requestId: req.id },
    });
  }
  window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
}

export async function updateLeaveStatus(
  id: string,
  action:
    | "fc_approve"
    | "fc_reject"
    | "cancel_reject"
    | "upload_ho_signed"
    | "cancel"
    | "withdraw_to_draft"
    | "resubmit_draft",
  actor: DemoAccount,
  extra?: {
    rejectionReason?: string;
    hoSignedFileKey?: string;
    hoSignedFileName?: string;
    hoSignedFileDataUrl?: string;
  }
): Promise<LeaveRequest[]> {
  const current = await fetchLeaveRequests();
  let updatedTarget: LeaveRequest | undefined;

  const next = current.map((item) => {
    if (item.id !== id) return item;
    let nextStatus: RequestStatus = item.status;
    let balanceDeducted = item.balanceDeducted;
    let fcSignature = item.fcSignature;
    let hoSignatureUploaded = item.hoSignatureUploaded;

    if (action === "fc_approve") {
      if (item.type === "annual_leave") {
        nextStatus = "Menunggu HO TTD";
        fcSignature = `TTD_FC_${actor.name}`;
      } else {
        // SKD, Tukar Off, Adjustment, dan Pembatalan Cuti -> Approved
        nextStatus = "Approved";
      }
    } else if (action === "fc_reject") {
      nextStatus = "Rejected";
      balanceDeducted = false;
    } else if (action === "cancel_reject") {
      nextStatus = "FC Review";
      balanceDeducted = false;
    } else if (action === "cancel") {
      nextStatus = "Cancelled";
      balanceDeducted = false;
    } else if (action === "withdraw_to_draft") {
      nextStatus = "Draft";
      balanceDeducted = false;
    } else if (action === "resubmit_draft") {
      if (item.role === "FC") {
        nextStatus = item.type === "annual_leave" ? "Menunggu HO TTD" : "Approved";
      } else if (item.type === "annual_leave" && item.role === "Salesman") {
        nextStatus = "Menunggu HO TTD";
      } else {
        nextStatus = "FC Review";
      }
    } else if (action === "upload_ho_signed") {
      nextStatus = "Final Approved";
      hoSignatureUploaded = true;
      if (item.type === "annual_leave") {
        balanceDeducted = true;
      }
    }

    updatedTarget = {
      ...item,
      status: nextStatus,
      fcSignature,
      hoSignatureUploaded,
      hoSignedFileKey: extra?.hoSignedFileDataUrl || extra?.hoSignedFileKey || item.hoSignedFileKey,
      hoSignedFileName: extra?.hoSignedFileName || item.hoSignedFileName,
      hoSignedFileDataUrl: extra?.hoSignedFileDataUrl || item.hoSignedFileDataUrl,
      rejectionReason:
        action === "cancel_reject"
          ? undefined
          : extra?.rejectionReason || item.rejectionReason,
      balanceDeducted,
      updatedAt: "Baru saja",
    };
    return updatedTarget;
  });

  // Jika Pembatalan Cuti disetujui FC, tandai cuti tahunan yang tanggalnya sepenuhnya dibatalkan menjadi "Cancelled"
  const cancelledAnnualIds: string[] = [];
  let finalList = next;
  if (action === "fc_approve" && updatedTarget && updatedTarget.type === "cancellation") {
    const cancelSet = new Set(enumerateDateRange(updatedTarget.startDate, updatedTarget.endDate));
    const targetNameLower = updatedTarget.employee.toLowerCase();
    const targetCodeLower = (updatedTarget.userCode || "").toLowerCase();

    finalList = next.map((item) => {
      if (item.type !== "annual_leave") return item;
      if (item.status === "Cancelled" || item.status === "Rejected") return item;

      const sameUser =
        (targetCodeLower && item.userCode && item.userCode.toLowerCase() === targetCodeLower) ||
        item.employee.toLowerCase() === targetNameLower;
      if (!sameUser) return item;

      const leaveDates = enumerateDateRange(item.startDate, item.endDate);
      const allDatesCancelled = leaveDates.length > 0 && leaveDates.every((d) => cancelSet.has(d));
      if (allDatesCancelled) {
        cancelledAnnualIds.push(item.id);
        return {
          ...item,
          status: "Cancelled" as RequestStatus,
          balanceDeducted: false,
          updatedAt: "Dibatalkan",
        };
      }
      return item;
    });
  }

  try {
    const lite = finalList.map(({ hoSignedFileDataUrl: _a, evidenceDataUrl: _b, ...rest }) => rest);
    localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(lite));
  } catch {
    // ignore quota error
  }

  if (isSupabaseConfigured && supabase && updatedTarget) {
    const updatePayload: Record<string, any> = {
      status: toDbStatus(updatedTarget.status),
      status_label: updatedTarget.status,
      fc_signature_path: updatedTarget.fcSignature || null,
      leave_balance_deducted: Boolean(updatedTarget.balanceDeducted),
      updated_at: new Date().toISOString(),
    };

    if (action === "upload_ho_signed") {
      updatePayload.ho_signed_document_path = extra?.hoSignedFileKey || updatedTarget.hoSignedFileKey || null;
      updatePayload.exported_document_path = extra?.hoSignedFileName || updatedTarget.hoSignedFileName || null;
      if (extra?.hoSignedFileDataUrl && extra.hoSignedFileDataUrl.length <= 4_500_000) {
        updatePayload.final_document_path = extra.hoSignedFileDataUrl;
      }
    }

    const { error: updErr } = await supabase
      .from("leave_requests")
      .update(updatePayload)
      .eq("request_number", id);
    if (updErr) {
      console.warn("Supabase leave update error:", updErr.message);
    }

    // Sinkronkan dokumen cuti tahunan yang ikut dibatalkan ke Supabase
    for (const annId of cancelledAnnualIds) {
      await supabase
        .from("leave_requests")
        .update({
          status: "cancelled",
          status_label: "Cancelled",
          leave_balance_deducted: false,
          updated_at: new Date().toISOString(),
        })
        .eq("request_number", annId);
    }
  }

  if (updatedTarget) {
    // Jika Adjustment Absensi disetujui FC (atau FC resubmit draft adjustment), otomatis catat kehadiran ke attendance_records
    if (
      (action === "fc_approve" || (action === "resubmit_draft" && updatedTarget.status === "Approved")) &&
      updatedTarget.type === "adjustment"
    ) {
      await applyApprovedAdjustmentToAttendance(updatedTarget, actor.name);
    }

    // Trigger refresh absensi jika batal kirim / cancel / pembatalan
    if (
      (action === "fc_approve" && updatedTarget.type === "cancellation") ||
      action === "cancel" ||
      action === "withdraw_to_draft" ||
      action === "resubmit_draft"
    ) {
      window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
    }

    pushNotification({
      targetRole: updatedTarget.role,
      targetUserCode: updatedTarget.userCode,
      title: `Update ${updatedTarget.typeLabel} (${updatedTarget.id})`,
      body: `Status pengajuan ${updatedTarget.employee} berubah menjadi: ${updatedTarget.status}${
        updatedTarget.type === "adjustment" && updatedTarget.status === "Approved"
          ? " (Otomatis terhitung hadir di Absensi & Rekap)"
          : updatedTarget.type === "cancellation" && updatedTarget.status === "Approved"
          ? " (Kode C dihapus dari Rekap Absensi & saldo cuti dikembalikan)"
          : updatedTarget.balanceDeducted
          ? ` (Saldo cuti otomatis berkurang ${updatedTarget.days} hari)`
          : ""
      }.`,
      moduleKey: "leave",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: action.toUpperCase(),
      module: "Cuti & Izin",
      detail: `${id} -> ${updatedTarget.status}`,
    });
  }

  notifyChange();
  return finalList;
}

export async function updateLeaveRequest(
  id: string,
  updates: {
    startDate?: string;
    endDate?: string;
    swapOriginalDate?: string;
    swapTargetDate?: string;
    adjustmentTime?: string;
    fcSignature?: string;
    status?: RequestStatus;
    evidenceUrl?: string;
    evidenceKey?: string;
    evidenceDataUrl?: string;
    days: number;
    dates: string;
    reason: string;
  },
  actor: DemoAccount
): Promise<LeaveRequest[]> {
  const current = await fetchLeaveRequests();
  let updatedTarget: LeaveRequest | null = null;

  const finalList = current.map((item) => {
    if (item.id !== id) return item;
    const nextStatus = updates.status ?? item.status;
    const nextBalanceDeducted =
      item.type === "annual_leave"
        ? nextStatus === "Final Approved" || nextStatus === "Approved"
        : item.balanceDeducted;
    updatedTarget = {
      ...item,
      startDate: updates.startDate ?? item.startDate,
      endDate: updates.endDate ?? item.endDate,
      swapOriginalDate: updates.swapOriginalDate ?? item.swapOriginalDate,
      swapTargetDate: updates.swapTargetDate ?? item.swapTargetDate,
      adjustmentTime: updates.adjustmentTime ?? item.adjustmentTime,
      fcSignature: updates.fcSignature !== undefined ? updates.fcSignature : item.fcSignature,
      status: nextStatus,
      balanceDeducted: nextBalanceDeducted,
      evidenceUrl: updates.evidenceUrl !== undefined ? updates.evidenceUrl : item.evidenceUrl,
      evidenceKey: updates.evidenceKey !== undefined ? updates.evidenceKey : item.evidenceKey,
      evidenceDataUrl:
        updates.evidenceDataUrl !== undefined ? updates.evidenceDataUrl : item.evidenceDataUrl,
      days: updates.days,
      dates: updates.dates,
      reason: updates.reason,
      updatedAt: "Baru saja diubah",
    };
    return updatedTarget;
  });

  try {
    const lite = finalList.map(({ hoSignedFileDataUrl: _a, evidenceDataUrl: _b, ...rest }) => rest);
    localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(lite));
  } catch {
    // ignore quota error
  }

  if (isSupabaseConfigured && supabase && updatedTarget) {
    const target = updatedTarget as LeaveRequest;
    const dbReason =
      target.type === "adjustment" && target.adjustmentTime
        ? `[Jam ${target.adjustmentTime} WIB] ${target.reason.replace(/^\[Jam\s+\d{2}:\d{2}\s+WIB\]\s*/i, "")}`
        : target.reason;

    const payload: Record<string, any> = {
      start_date: target.startDate || null,
      end_date: target.endDate || null,
      swap_original_date: target.swapOriginalDate || null,
      swap_target_date: target.swapTargetDate || null,
      total_days: target.days,
      reason: dbReason,
      status: toDbStatus(target.status),
      status_label: target.status,
      fc_signature_path: target.fcSignature || null,
      leave_balance_deducted: Boolean(target.balanceDeducted),
      updated_at: new Date().toISOString(),
    };

    if (updates.evidenceUrl !== undefined) {
      payload.evidence_file_path = updates.evidenceUrl || null;
    }

    const { error } = await supabase
      .from("leave_requests")
      .update(payload)
      .eq("request_number", id);

    if (error) {
      console.warn("Supabase updateLeaveRequest error:", error.message);
    }
  }

  if (updatedTarget) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "EDIT_LEAVE_REQUEST",
      module: "Cuti & Izin",
      detail: `Edit ${id} (${updates.dates}, ${updates.days} hr, status: ${(updatedTarget as LeaveRequest).status})`,
    });
    window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
  }

  notifyChange();
  return finalList;
}

export async function deleteLeaveRequest(
  id: string,
  actor: DemoAccount
): Promise<LeaveRequest[]> {
  const current = await fetchLeaveRequests();
  const target = current.find((item) => item.id === id) || null;
  const finalList = current.filter((item) => item.id !== id);

  try {
    const lite = finalList.map(({ hoSignedFileDataUrl: _a, evidenceDataUrl: _b, ...rest }) => rest);
    localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(lite));
  } catch {
    // ignore quota error
  }

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from("leave_requests")
      .delete()
      .eq("request_number", id);
    if (error) {
      console.warn("Supabase deleteLeaveRequest error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "DELETE_LEAVE_REQUEST",
      module: "Cuti & Izin",
      detail: `Hapus ${id} (${target.typeLabel} - ${target.employee})`,
    });
    window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
  }

  notifyChange();
  return finalList;
}
