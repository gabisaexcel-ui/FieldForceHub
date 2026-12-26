import {
  ArrowLeftRight,
  CalendarCheck2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Eye,
  FileEdit,
  FileText,
  Filter,
  MapPin,
  RotateCcw,
  Search,
  Stethoscope,
  Users,
  X,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { scopeLabel } from "../../lib/access";
import {
  compareAttendanceDesc,
  fetchAttendanceByDateRange,
  fetchTodayAttendance,
  isSupersededByAdjustment,
  type LiveAttendanceItem,
} from "../../lib/attendanceService";
import { fetchAllAccounts } from "../../lib/authService";
import {
  calculateEffectiveLeaveWithSkd,
  computeLeaveBalance,
  enumerateDateRange,
  fetchLeaveRequests,
  getUserActiveLeaveBlockingAttendance,
  isOriginalOffSwappedOut,
} from "../../lib/leaveService";
import {
  fetchAllWeeklyOffSchedules,
  fetchCarryOverPolicies,
  fetchHolidays,
  getHolidayForDate,
  resolveUserOffDatesForMonth,
} from "../../lib/masterDataService";
import { fetchViolations } from "../../lib/violationService";
import { getMediaLocally, getR2MediaUrl } from "../../lib/mediaStorageService";
import type {
  DemoAccount,
  HolidayItem,
  LeaveRequest,
  ModuleKey,
  ViolationRecord,
  WeeklyOffSchedule,
} from "../../types";
import { StatusBadge } from "../StatusBadge";
import { SearchableSelect } from "../SearchableSelect";

const ManpowerMapDashboard = lazy(() =>
  import("../ManpowerMapDashboard").then((m) => ({ default: m.ManpowerMapDashboard }))
);

type PeriodMode = "date" | "range" | "month" | "year";
type DrilldownKind = "attendance" | "annual_leave" | "sick" | "off_swap" | "adjustment";
type PersonDetailTab =
  | "all_att"
  | "great"
  | "safe"
  | "alert"
  | "warning"
  | "annual_leave"
  | "sick"
  | "off_swap"
  | "adjustment";

const PAGE_SIZE = 10;

const MONTH_LABELS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const ATTENDANCE_FIELD_ROLES = new Set(["FC", "MD", "MDPS", "Salesman"]);

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function getYesterdayIso(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getTodayIso(): string {
  return getLocalTodayIso();
}

function getCurrentMonthIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function formatDateShort(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTH_LABELS[m - 1]?.slice(0, 3) || m} ${y}`;
}

function dateRangeOverlaps(
  itemStart: string | undefined,
  itemEnd: string | undefined,
  filterStart: string,
  filterEnd: string
): boolean {
  if (!itemStart) return false;
  const s = itemStart.slice(0, 10);
  const e = itemEnd && itemEnd.slice(0, 10) >= s ? itemEnd.slice(0, 10) : s;
  return s <= filterEnd && e >= filterStart;
}

function countEffectiveOverlapDays(
  lv: LeaveRequest,
  filterStart: string,
  filterEnd: string,
  allLeaves: LeaveRequest[],
  holidays: HolidayItem[],
  weeklyOffMap: Record<string, WeeklyOffSchedule>
): number {
  if (!lv.startDate) return 0;
  const eff = calculateEffectiveLeaveWithSkd(
    lv.type,
    lv.startDate,
    lv.endDate,
    { code: lv.userCode, name: lv.employee, role: lv.role, area: lv.area },
    allLeaves,
    holidays,
    weeklyOffMap
  );
  return eff.effectiveDates.filter((d) => d >= filterStart && d <= filterEnd).length;
}

function getAttendanceStatusKey(item: LiveAttendanceItem): "great" | "safe" | "alert" | "warning" {
  const raw = (item.rawStatus || item.status || "").toLowerCase();
  if (raw.includes("warning")) return "warning";
  if (raw.includes("alert")) return "alert";
  if (raw.includes("safe")) return "safe";
  return "great";
}

function PaginationBar({
  page,
  totalItems,
  pageSize = PAGE_SIZE,
  onPageChange,
}: {
  page: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  const pageNumbers: number[] = [];
  const winStart = Math.max(1, safePage - 2);
  const winEnd = Math.min(totalPages, winStart + 4);
  for (let p = Math.max(1, winEnd - 4); p <= winEnd; p++) {
    pageNumbers.push(p);
  }

  return (
    <div className="dash-pagination-bar">
      <span className="dash-pagination-info">
        Menampilkan <strong>{startIdx}-{endIdx}</strong> dari <strong>{totalItems}</strong> data
        (maks {pageSize}/halaman)
      </span>
      {totalPages > 1 && (
        <div className="dash-pagination-controls">
          <button
            type="button"
            className="dash-page-btn"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Halaman sebelumnya"
          >
            <ChevronLeft size={14} /> Prev
          </button>
          {pageNumbers.map((p) => (
            <button
              key={p}
              type="button"
              className={`dash-page-btn num ${p === safePage ? "active" : ""}`}
              onClick={() => onPageChange(p)}
            >
              {p}
            </button>
          ))}
          <button
            type="button"
            className="dash-page-btn"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Halaman berikutnya"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

const DRILLDOWN_TITLES: Record<DrilldownKind, string> = {
  attendance: "Detail Data Attendance (Presensi)",
  annual_leave: "Detail Data Cuti Tahunan",
  sick: "Detail Data Izin Sakit (SKD)",
  off_swap: "Detail Data Pengajuan Tukar Off",
  adjustment: "Detail Data Adjustment Absensi",
};

export function DashboardModule({
  account,
  onToast,
  onNavigate,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
  onNavigate?: (key: ModuleKey) => void;
}) {
  const canViewAllManpower = account.level === "master" || account.role === "FC";
  const todayIso = useMemo(() => getTodayIso(), []);
  const currentMonth = useMemo(() => getCurrentMonthIso(), []);
  const currentYear = useMemo(() => new Date().getFullYear(), []);

  // Filter Dashboard FC: tanggal, range, bulanan, tahunan, area, posisi, gender
  const [periodMode, setPeriodMode] = useState<PeriodMode>("month");
  const [singleDate, setSingleDate] = useState<string>(todayIso);
  const [rangeStart, setRangeStart] = useState<string>(`${currentMonth}-01`);
  const [rangeEnd, setRangeEnd] = useState<string>(todayIso);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [areaFilter, setAreaFilter] = useState<string>("ALL");
  const [positionFilter, setPositionFilter] = useState<string>("ALL");
  const [genderFilter, setGenderFilter] = useState<string>("ALL");

  // Search & Pagination untuk Tabel Statistik Manpower
  const [manpowerSearch, setManpowerSearch] = useState<string>("");
  const [manpowerPage, setManpowerPage] = useState<number>(1);

  // State Modal Drilldown Kartu KPI & Bar Status Kehadiran
  const [drilldownModal, setDrilldownModal] = useState<{
    kind: DrilldownKind;
    initialStatus?: string;
  } | null>(null);
  const [modalSearch, setModalSearch] = useState("");
  const [modalRoleFilter, setModalRoleFilter] = useState("ALL");
  const [modalAreaFilter, setModalAreaFilter] = useState("ALL");
  const [modalStatusFilter, setModalStatusFilter] = useState("ALL");
  const [modalPage, setModalPage] = useState(1);

  // State Modal Detail Per Manpower (dari tombol Detail di tiap baris nama)
  const [personDetailTarget, setPersonDetailTarget] = useState<DemoAccount | null>(null);
  const [personDetailTab, setPersonDetailTab] = useState<PersonDetailTab>("all_att");
  const [personDetailSearch, setPersonDetailSearch] = useState("");
  const [personDetailPage, setPersonDetailPage] = useState(1);

  // State Modal Preview Bukti (foto selfie / lampiran SKD / bukti Adjustment / surat TTD)
  const [proofPreview, setProofPreview] = useState<{
    title: string;
    subtitle: string;
    url: string;
    isPdf: boolean;
  } | null>(null);

  const [manpowerList, setManpowerList] = useState<DemoAccount[]>([]);
  const [todayAttendance, setTodayAttendance] = useState<LiveAttendanceItem[]>([]);
  const [rangeAttendance, setRangeAttendance] = useState<LiveAttendanceItem[]>([]);
  const [loadingRange, setLoadingRange] = useState(false);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [weeklyOffMap, setWeeklyOffMap] = useState<Record<string, WeeklyOffSchedule>>({});
  const [policyVersion, setPolicyVersion] = useState(0);

  // Hitung rentang tanggal aktif berdasarkan mode filter
  const { activeStart, activeEnd, periodDisplayLabel } = useMemo(() => {
    if (periodMode === "date") {
      const d = singleDate || todayIso;
      return {
        activeStart: d,
        activeEnd: d,
        periodDisplayLabel: formatDateShort(d),
      };
    }
    if (periodMode === "range") {
      const s = rangeStart || todayIso;
      const e = rangeEnd && rangeEnd >= s ? rangeEnd : s;
      return {
        activeStart: s,
        activeEnd: e,
        periodDisplayLabel: `${formatDateShort(s)} - ${formatDateShort(e)}`,
      };
    }
    if (periodMode === "year") {
      const y = selectedYear || currentYear;
      return {
        activeStart: `${y}-01-01`,
        activeEnd: `${y}-12-31`,
        periodDisplayLabel: `Tahun ${y}`,
      };
    }
    const [yStr, mStr] = (selectedMonth || currentMonth).split("-");
    const y = Number(yStr) || currentYear;
    const m = Number(mStr) || 1;
    const lastDay = new Date(y, m, 0).getDate();
    return {
      activeStart: `${y}-${String(m).padStart(2, "0")}-01`,
      activeEnd: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
      periodDisplayLabel: `${MONTH_LABELS[m - 1] || m} ${y}`,
    };
  }, [
    periodMode,
    singleDate,
    rangeStart,
    rangeEnd,
    selectedMonth,
    selectedYear,
    todayIso,
    currentMonth,
    currentYear,
  ]);

  const loadAll = useCallback(async () => {
    const [accs, todayAtt, lv, vi, hols, wOff] = await Promise.all([
      fetchAllAccounts(),
      fetchTodayAttendance(),
      fetchLeaveRequests(),
      fetchViolations(),
      fetchHolidays(),
      fetchAllWeeklyOffSchedules(),
      fetchCarryOverPolicies(),
    ]);
    setManpowerList(accs);
    setTodayAttendance(todayAtt);
    setLeaves(lv);
    setViolations(vi);
    setHolidays(hols);
    setWeeklyOffMap(wOff);
    setPolicyVersion((v) => v + 1);
  }, []);

  const loadRangeAttendance = useCallback(async () => {
    setLoadingRange(true);
    try {
      const list = await fetchAttendanceByDateRange(activeStart, activeEnd);
      setRangeAttendance(list);
    } finally {
      setLoadingRange(false);
    }
  }, [activeStart, activeEnd]);

  useEffect(() => {
    void loadAll();
    const onSync = () => {
      void loadAll();
      void loadRangeAttendance();
    };
    window.addEventListener("fieldforce:data-changed", onSync);
    window.addEventListener("fieldforce:attendance-updated", onSync);
    return () => {
      window.removeEventListener("fieldforce:data-changed", onSync);
      window.removeEventListener("fieldforce:attendance-updated", onSync);
    };
  }, [loadAll, loadRangeAttendance]);

  useEffect(() => {
    void loadRangeAttendance();
  }, [loadRangeAttendance]);

  const isSamePerson = useCallback(
    (
      person: { code?: string; username?: string; name: string },
      target: { userCode?: string; name?: string }
    ) => {
      const pCode = (person.code || "").trim().toLowerCase();
      const pUser = (person.username || "").trim().toLowerCase();
      const pName = (person.name || "").trim().toLowerCase();
      const tCode = (target.userCode || "").trim().toLowerCase();
      const tName = (target.name || "").trim().toLowerCase();

      if (tCode && (tCode === pCode || tCode === pUser)) return true;
      if (tName && pName && tName === pName) return true;
      return false;
    },
    []
  );

  // Daftar manpower operasional (tidak termasuk akun master Administrator)
  const operationalManpower = useMemo(
    () => manpowerList.filter((m) => m.level !== "master"),
    [manpowerList]
  );

  const areasList = useMemo(
    () => Array.from(new Set(operationalManpower.map((m) => m.area).filter(Boolean))).sort(),
    [operationalManpower]
  );

  const positionsList = useMemo(() => {
    const roles = operationalManpower.map((m) => m.role).filter(Boolean);
    return Array.from(new Set(roles)).sort();
  }, [operationalManpower]);

  // Manpower terfilter berdasarkan Area, Posisi, dan Gender (untuk FC / Admin)
  const filteredManpower = useMemo(() => {
    if (!canViewAllManpower) {
      return [account];
    }
    return operationalManpower.filter((m) => {
      const okArea =
        areaFilter === "ALL" ||
        (m.area || "").toLowerCase() === areaFilter.toLowerCase();
      const okPos =
        positionFilter === "ALL" ||
        m.role === positionFilter ||
        (m.position || "").toLowerCase() === positionFilter.toLowerCase();
      const okGender =
        genderFilter === "ALL" ||
        (m.gender || "Laki-laki").toLowerCase() === genderFilter.toLowerCase();
      return okArea && okPos && okGender;
    });
  }, [canViewAllManpower, operationalManpower, areaFilter, positionFilter, genderFilter, account]);

  // Filter attendance sesuai periode & manpower terfilter (mengecualikan riwayat asli yang sudah dikoreksi Adjustment agar KPI akurat)
  const filteredAttendance = useMemo(() => {
    const scoped = rangeAttendance.filter((att) => {
      if (!canViewAllManpower) {
        return isSamePerson(account, { userCode: att.userCode, name: att.name });
      }
      return filteredManpower.some((m) =>
        isSamePerson(m, { userCode: att.userCode, name: att.name })
      );
    });
    return scoped
      .filter((att) => !isSupersededByAdjustment(att, scoped))
      .sort(compareAttendanceDesc);
  }, [rangeAttendance, canViewAllManpower, account, filteredManpower, isSamePerson]);

  // Filter pengajuan cuti/SKD/tukar off/adjustment sesuai periode & manpower terfilter
  const filteredLeaves = useMemo(() => {
    return leaves.filter((lv) => {
      if (lv.status === "Rejected" || lv.status === "Cancelled") return false;
      const inPeriod =
        lv.type === "off_swap"
          ? dateRangeOverlaps(lv.swapOriginalDate || lv.startDate, lv.swapOriginalDate || lv.startDate, activeStart, activeEnd) ||
            dateRangeOverlaps(lv.swapTargetDate, lv.swapTargetDate, activeStart, activeEnd)
          : dateRangeOverlaps(lv.startDate, lv.endDate, activeStart, activeEnd);
      if (!inPeriod) return false;

      if (!canViewAllManpower) {
        return isSamePerson(account, { userCode: lv.userCode, name: lv.employee });
      }
      return filteredManpower.some((m) =>
        isSamePerson(m, { userCode: lv.userCode, name: lv.employee })
      );
    });
  }, [leaves, activeStart, activeEnd, canViewAllManpower, account, filteredManpower, isSamePerson]);

  // Filter pelanggaran sesuai periode aktif & manpower terfilter untuk Interactive Map Dashboard FC
  const filteredViolations = useMemo(() => {
    return violations.filter((v) => {
      const vDate = (v.date || "").slice(0, 10);
      const inPeriod = !vDate || (vDate >= activeStart && vDate <= activeEnd);
      if (!inPeriod) return false;
      if (!canViewAllManpower) {
        return isSamePerson(account, { userCode: v.userCode, name: v.employee });
      }
      return (
        filteredManpower.some((m) =>
          isSamePerson(m, { userCode: v.userCode, name: v.employee })
        ) ||
        (areaFilter === "ALL" &&
          positionFilter === "ALL" &&
          genderFilter === "ALL")
      );
    });
  }, [
    violations,
    activeStart,
    activeEnd,
    canViewAllManpower,
    account,
    filteredManpower,
    areaFilter,
    positionFilter,
    genderFilter,
    isSamePerson,
  ]);

  // Manpower wajib absensi lapangan (default: FC, MD, MDPS, Salesman; kecuali jika filter posisi khusus TS/KAM)
  const attendanceTargetManpower = useMemo(() => {
    if (!canViewAllManpower) return [account];
    if (positionFilter !== "ALL") return filteredManpower;
    return filteredManpower.filter((m) => ATTENDANCE_FIELD_ROLES.has(m.role));
  }, [canViewAllManpower, account, positionFilter, filteredManpower]);

  // Statistik Attendance (Great / Safe / Alert / Warning) + Realisasi vs Target Wajib Hadir
  // Aturan: Hari Libur, OFF Mingguan, Cuti Tahunan aktif, dan SKD/Izin aktif TIDAK dihitung ke attendance
  const attendanceStats = useMemo(() => {
    let great = 0;
    let safe = 0;
    let alert = 0;
    let warning = 0;
    filteredAttendance.forEach((a) => {
      const k = getAttendanceStatusKey(a);
      if (k === "great") great += 1;
      else if (k === "safe") safe += 1;
      else if (k === "alert") alert += 1;
      else warning += 1;
    });
    const uniquePeople = new Set(
      filteredAttendance.map((a) => (a.userCode || a.name).toLowerCase())
    ).size;

    const isSingleDayMode = activeStart === activeEnd;
    const todayIso = getLocalTodayIso();
    const yesterdayIso = getYesterdayIso();

    // Kumpulkan tanggal yang dihitung hadir per person (dari check-in/adjustment + tukar off masuk yang approved)
    let actualHk = 0;
    let expectedHk = 0;
    let excludedCount = 0;

    // Untuk rentang/bulanan/tahunan, target berjalan berhenti di kemarin (hari ini & mendatang belum dihitung alpa)
    const targetLoopEnd = isSingleDayMode
      ? activeStart
      : activeEnd < yesterdayIso
      ? activeEnd
      : yesterdayIso;
    const targetDates =
      activeStart <= targetLoopEnd ? enumerateDateRange(activeStart, targetLoopEnd) : [];
    const includeTodayIfPresent =
      !isSingleDayMode && todayIso >= activeStart && todayIso <= activeEnd;

    attendanceTargetManpower.forEach((person) => {
      const attDateSet = new Set<string>();
      filteredAttendance.forEach((a) => {
        if (!a.workDate) return;
        if (isSamePerson(person, { userCode: a.userCode, name: a.name })) {
          attDateSet.add(a.workDate);
        }
      });

      // Tukar Off yang disetujui: tanggal off asli menjadi masuk (HK)
      leaves.forEach((lv) => {
        if (
          lv.type === "off_swap" &&
          (lv.status === "Approved" || lv.status === "Final Approved") &&
          lv.swapOriginalDate &&
          lv.swapOriginalDate >= activeStart &&
          lv.swapOriginalDate <= activeEnd &&
          isSamePerson(person, { userCode: lv.userCode, name: lv.employee })
        ) {
          attDateSet.add(lv.swapOriginalDate);
        }
      });

      const monthOffCache: Record<string, Set<number>> = {};
      const isExcludedDate = (iso: string): boolean => {
        // 1. Hari Libur Nasional / Area
        if (getHolidayForDate(iso, person.area, holidays)) return true;

        // 2. Jadwal OFF Mingguan (kecuali jika ditukar masuk via Tukar Off Approved)
        const ym = iso.slice(0, 7);
        if (!monthOffCache[ym]) {
          const [yStr, mStr] = ym.split("-");
          const yNum = Number(yStr);
          const mNum = Number(mStr);
          const daysInM = new Date(yNum, mNum, 0).getDate();
          monthOffCache[ym] = resolveUserOffDatesForMonth(
            weeklyOffMap[ym] || null,
            person,
            yNum,
            mNum - 1,
            daysInM
          );
        }
        const dayNum = Number(iso.slice(8, 10));
        if (monthOffCache[ym].has(dayNum) && !isOriginalOffSwappedOut(iso, person, leaves)) {
          return true;
        }

        // 3. Cuti Tahunan aktif, SKD/Izin Sakit aktif, atau tanggal OFF pengganti Tukar Off
        if (getUserActiveLeaveBlockingAttendance(iso, person, leaves)) return true;

        return false;
      };

      targetDates.forEach((iso) => {
        if (isExcludedDate(iso)) {
          excludedCount += 1;
          return;
        }
        expectedHk += 1;
        if (attDateSet.has(iso)) {
          actualHk += 1;
        }
      });

      // Jika mode multi-hari mencakup hari ini dan person sudah absen hari ini (bukan cuti/SKD/libur), ikut terhitung
      if (includeTodayIfPresent && !isExcludedDate(todayIso) && attDateSet.has(todayIso)) {
        expectedHk += 1;
        actualHk += 1;
      }
    });

    const missingCount = Math.max(0, expectedHk - actualHk);

    return {
      totalCheckins: filteredAttendance.length,
      uniquePeople,
      isSingleDayMode,
      actualHk,
      expectedHk,
      missingCount,
      excludedCount,
      great,
      safe,
      alert,
      warning,
    };
  }, [
    filteredAttendance,
    attendanceTargetManpower,
    activeStart,
    activeEnd,
    holidays,
    weeklyOffMap,
    leaves,
    isSamePerson,
  ]);

  // Statistik Cuti, SKD, Tukar Off, Adjustment (jumlah pengajuan, jumlah orang unik, & total hari efektif)
  const leaveStats = useMemo(() => {
    const cutiItems = filteredLeaves.filter((l) => l.type === "annual_leave");
    const skdItems = filteredLeaves.filter((l) => l.type === "sick");
    const swapItems = filteredLeaves.filter((l) => l.type === "off_swap");
    const adjItems = filteredLeaves.filter((l) => l.type === "adjustment");

    const countPeople = (items: LeaveRequest[]) =>
      new Set(items.map((l) => (l.userCode || l.employee).trim().toLowerCase())).size;

    const cutiDays = cutiItems.reduce(
      (sum, l) => sum + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap),
      0
    );
    const skdDays = skdItems.reduce(
      (sum, l) => sum + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap),
      0
    );
    const adjDays = adjItems.reduce(
      (sum, l) => sum + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap),
      0
    );

    return {
      cutiCount: cutiItems.length,
      cutiPeople: countPeople(cutiItems),
      cutiDays,
      skdCount: skdItems.length,
      skdPeople: countPeople(skdItems),
      skdDays,
      swapCount: swapItems.length,
      swapPeople: countPeople(swapItems),
      adjCount: adjItems.length,
      adjPeople: countPeople(adjItems),
      adjDays,
    };
  }, [filteredLeaves, leaves, activeStart, activeEnd, holidays, weeklyOffMap]);

  // Breakdown statistik per masing-masing manpower (khusus FC / Admin)
  const allManpowerSummary = useMemo(() => {
    if (!canViewAllManpower) return [];
    return filteredManpower.map((m) => {
      const personAtt = filteredAttendance.filter((a) =>
        isSamePerson(m, { userCode: a.userCode, name: a.name })
      );
      const distinctDays = new Set(personAtt.map((a) => a.workDate).filter(Boolean)).size;
      const personLeaves = filteredLeaves.filter((l) =>
        isSamePerson(m, { userCode: l.userCode, name: l.employee })
      );
      let great = 0;
      let safe = 0;
      let alert = 0;
      let warning = 0;
      personAtt.forEach((a) => {
        const k = getAttendanceStatusKey(a);
        if (k === "great") great += 1;
        else if (k === "safe") safe += 1;
        else if (k === "alert") alert += 1;
        else warning += 1;
      });

      const cutiDays = personLeaves
        .filter((l) => l.type === "annual_leave")
        .reduce((s, l) => s + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap), 0);
      const skdDays = personLeaves
        .filter((l) => l.type === "sick")
        .reduce((s, l) => s + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap), 0);
      const swapCount = personLeaves.filter((l) => l.type === "off_swap").length;
      const adjDays = personLeaves
        .filter((l) => l.type === "adjustment")
        .reduce((s, l) => s + countEffectiveOverlapDays(l, activeStart, activeEnd, leaves, holidays, weeklyOffMap), 0);

      return {
        person: m,
        checkins: personAtt.length,
        hadirDays: distinctDays,
        great,
        safe,
        alert,
        warning,
        cutiDays,
        skdDays,
        swapCount,
        adjDays,
      };
    });
  }, [
    canViewAllManpower,
    filteredManpower,
    filteredAttendance,
    filteredLeaves,
    leaves,
    isSamePerson,
    activeStart,
    activeEnd,
    holidays,
    weeklyOffMap,
  ]);

  const perManpowerSummary = useMemo(() => {
    const q = manpowerSearch.trim().toLowerCase();
    if (!q) return allManpowerSummary;
    return allManpowerSummary.filter(({ person: m }) => {
      return (
        m.name.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q) ||
        (m.area || "").toLowerCase().includes(q) ||
        (m.gender || "").toLowerCase().includes(q)
      );
    });
  }, [allManpowerSummary, manpowerSearch]);

  useEffect(() => {
    setManpowerPage(1);
  }, [manpowerSearch, areaFilter, positionFilter, genderFilter, periodMode, activeStart, activeEnd]);

  const paginatedManpower = useMemo(() => {
    const start = (manpowerPage - 1) * PAGE_SIZE;
    return perManpowerSummary.slice(start, start + PAGE_SIZE);
  }, [perManpowerSummary, manpowerPage]);

  // =========================================================================
  // OPEN & FILTER DATA FOR CARD / STATUS DRILLDOWN MODAL
  // =========================================================================
  const openDrilldownModal = (kind: DrilldownKind, initialStatus = "ALL") => {
    setDrilldownModal({ kind, initialStatus });
    setModalSearch("");
    setModalRoleFilter("ALL");
    setModalAreaFilter("ALL");
    setModalStatusFilter(initialStatus);
    setModalPage(1);
  };

  useEffect(() => {
    setModalPage(1);
  }, [modalSearch, modalRoleFilter, modalAreaFilter, modalStatusFilter]);

  const drilldownAttendanceRows = useMemo(() => {
    if (!drilldownModal || drilldownModal.kind !== "attendance") return [];
    const q = modalSearch.trim().toLowerCase();
    return filteredAttendance.filter((att) => {
      const k = getAttendanceStatusKey(att);
      const okStatus = modalStatusFilter === "ALL" || k === modalStatusFilter;
      const okRole = modalRoleFilter === "ALL" || att.role === modalRoleFilter;
      const okArea =
        modalAreaFilter === "ALL" ||
        (att.area || "").toLowerCase() === modalAreaFilter.toLowerCase();
      const okSearch =
        !q ||
        att.name.toLowerCase().includes(q) ||
        (att.area || "").toLowerCase().includes(q) ||
        (att.role || "").toLowerCase().includes(q) ||
        (att.note || "").toLowerCase().includes(q) ||
        (att.workDate || "").includes(q) ||
        (att.checkInFull || att.checkIn || "").includes(q);
      return okStatus && okRole && okArea && okSearch;
    });
  }, [drilldownModal, filteredAttendance, modalSearch, modalRoleFilter, modalAreaFilter, modalStatusFilter]);

  const drilldownLeaveRows = useMemo(() => {
    if (!drilldownModal || drilldownModal.kind === "attendance") return [];
    const q = modalSearch.trim().toLowerCase();
    return filteredLeaves.filter((lv) => {
      if (lv.type !== drilldownModal.kind) return false;
      const okStatus = modalStatusFilter === "ALL" || lv.status === modalStatusFilter;
      const okRole = modalRoleFilter === "ALL" || lv.role === modalRoleFilter;
      const okArea =
        modalAreaFilter === "ALL" ||
        (lv.area || "").toLowerCase() === modalAreaFilter.toLowerCase();
      const okSearch =
        !q ||
        lv.employee.toLowerCase().includes(q) ||
        lv.id.toLowerCase().includes(q) ||
        (lv.area || "").toLowerCase().includes(q) ||
        (lv.dates || "").toLowerCase().includes(q) ||
        (lv.reason || "").toLowerCase().includes(q);
      return okStatus && okRole && okArea && okSearch;
    });
  }, [drilldownModal, filteredLeaves, modalSearch, modalRoleFilter, modalAreaFilter, modalStatusFilter]);

  const drilldownTotalCount =
    drilldownModal?.kind === "attendance"
      ? drilldownAttendanceRows.length
      : drilldownLeaveRows.length;

  const drilldownPagedAttendance = useMemo(() => {
    const start = (modalPage - 1) * PAGE_SIZE;
    return drilldownAttendanceRows.slice(start, start + PAGE_SIZE);
  }, [drilldownAttendanceRows, modalPage]);

  const drilldownPagedLeaves = useMemo(() => {
    const start = (modalPage - 1) * PAGE_SIZE;
    return drilldownLeaveRows.slice(start, start + PAGE_SIZE);
  }, [drilldownLeaveRows, modalPage]);

  // =========================================================================
  // PERSON DETAIL MODAL (TOMBOL "DETAIL" PER NAMA)
  // =========================================================================
  const openPersonDetail = (person: DemoAccount, initialTab: PersonDetailTab = "all_att") => {
    setPersonDetailTarget(person);
    setPersonDetailTab(initialTab);
    setPersonDetailSearch("");
    setPersonDetailPage(1);
  };

  useEffect(() => {
    setPersonDetailPage(1);
  }, [personDetailTab, personDetailSearch]);

  const personDetailData = useMemo(() => {
    if (!personDetailTarget) return null;
    const pAtt = filteredAttendance.filter((a) =>
      isSamePerson(personDetailTarget, { userCode: a.userCode, name: a.name })
    );
    const pLeaves = filteredLeaves.filter((l) =>
      isSamePerson(personDetailTarget, { userCode: l.userCode, name: l.employee })
    );

    const counts = {
      all_att: pAtt.length,
      hadirDays: new Set(pAtt.map((a) => a.workDate).filter(Boolean)).size,
      great: pAtt.filter((a) => getAttendanceStatusKey(a) === "great").length,
      safe: pAtt.filter((a) => getAttendanceStatusKey(a) === "safe").length,
      alert: pAtt.filter((a) => getAttendanceStatusKey(a) === "alert").length,
      warning: pAtt.filter((a) => getAttendanceStatusKey(a) === "warning").length,
      annual_leave: pLeaves.filter((l) => l.type === "annual_leave").length,
      sick: pLeaves.filter((l) => l.type === "sick").length,
      off_swap: pLeaves.filter((l) => l.type === "off_swap").length,
      adjustment: pLeaves.filter((l) => l.type === "adjustment").length,
    };

    const q = personDetailSearch.trim().toLowerCase();
    const isAttTab = ["all_att", "great", "safe", "alert", "warning"].includes(personDetailTab);

    const filteredAtt = isAttTab
      ? pAtt.filter((a) => {
          const okStatus =
            personDetailTab === "all_att" || getAttendanceStatusKey(a) === personDetailTab;
          const okQ =
            !q ||
            (a.workDate || "").includes(q) ||
            (a.checkInFull || a.checkIn || "").includes(q) ||
            (a.area || "").toLowerCase().includes(q) ||
            (a.note || "").toLowerCase().includes(q) ||
            (a.status || "").toLowerCase().includes(q);
          return okStatus && okQ;
        })
      : [];

    const filteredLv = !isAttTab
      ? pLeaves.filter((l) => {
          if (l.type !== personDetailTab) return false;
          return (
            !q ||
            l.id.toLowerCase().includes(q) ||
            (l.dates || "").toLowerCase().includes(q) ||
            (l.reason || "").toLowerCase().includes(q) ||
            l.status.toLowerCase().includes(q)
          );
        })
      : [];

    return {
      counts,
      isAttTab,
      filteredAtt,
      filteredLv,
    };
  }, [personDetailTarget, filteredAttendance, filteredLeaves, isSamePerson, personDetailTab, personDetailSearch]);

  const myBalance = useMemo(
    () => computeLeaveBalance(account.name, account.code || account.username, leaves),
    [account.name, account.code, account.username, leaves, policyVersion]
  );

  const myTodayCheckin = useMemo(
    () =>
      todayAttendance.find((a) =>
        isSamePerson(account, { userCode: a.userCode, name: a.name })
      ),
    [todayAttendance, account, isSamePerson]
  );

  const myViolationsCount = useMemo(
    () =>
      violations.filter((v) =>
        isSamePerson(account, { userCode: v.userCode, name: v.employee })
      ).length,
    [violations, account, isSamePerson]
  );

  // Helper cek & buka bukti file terupload pada presensi (selfie / bukti adjustment terkait) atau pengajuan cuti/SKD/adjustment
  const getAttendanceProofSource = useCallback(
    (att: LiveAttendanceItem): { rawKey?: string; fallbackUrl?: string; title: string; subtitle: string } | null => {
      const adjMatch = (att.note || "").match(/\b(ADJ-[A-Z0-9-]+)\b/i);
      if (adjMatch) {
        const adjId = adjMatch[1].toUpperCase();
        const linked = leaves.find((l) => l.id.toUpperCase() === adjId);
        const linkedKey = linked?.evidenceKey || linked?.hoSignedFileKey;
        const linkedUrl = linked?.evidenceDataUrl || linked?.evidenceUrl || linked?.hoSignedFileDataUrl;
        if (linkedKey || linkedUrl) {
          return {
            rawKey: linkedKey,
            fallbackUrl: linkedUrl,
            title: `Bukti ${adjId} — ${att.name}`,
            subtitle: `${att.workDate || "-"} • ${att.checkInFull || att.checkIn} WIB`,
          };
        }
      }
      if (att.selfiePath && att.selfiePath.trim() && att.selfiePath !== "-") {
        return {
          rawKey: att.selfiePath,
          fallbackUrl: att.selfiePath.startsWith("http") || att.selfiePath.startsWith("data:") ? att.selfiePath : undefined,
          title: `Bukti Presensi — ${att.name}`,
          subtitle: `${att.workDate || "-"} • ${att.checkInFull || att.checkIn} WIB (${att.area})`,
        };
      }
      return null;
    },
    [leaves]
  );

  const getLeaveProofSource = useCallback(
    (lv: LeaveRequest): { rawKey?: string; fallbackUrl?: string; title: string; subtitle: string } | null => {
      const rawKey = lv.evidenceKey || lv.hoSignedFileKey;
      const fallbackUrl = lv.evidenceDataUrl || lv.evidenceUrl || lv.hoSignedFileDataUrl;
      if (!rawKey && !fallbackUrl) return null;
      return {
        rawKey,
        fallbackUrl,
        title: `Bukti ${lv.id} (${lv.typeLabel}) — ${lv.employee}`,
        subtitle: `${lv.dates} • ${lv.status}`,
      };
    },
    []
  );

  const openProofModal = useCallback(
    async (src: { rawKey?: string; fallbackUrl?: string; title: string; subtitle: string }) => {
      let resolvedUrl: string | null = null;
      if (src.rawKey) {
        resolvedUrl = await getMediaLocally(src.rawKey);
        if (!resolvedUrl) {
          resolvedUrl = getR2MediaUrl(src.rawKey);
        }
      }
      if (!resolvedUrl && src.fallbackUrl) {
        resolvedUrl =
          src.fallbackUrl.startsWith("data:") || src.fallbackUrl.startsWith("http") || src.fallbackUrl.startsWith("/api/")
            ? src.fallbackUrl
            : getR2MediaUrl(src.fallbackUrl);
      }
      if (!resolvedUrl) {
        onToast("File bukti tidak ditemukan atau belum tersedia.");
        return;
      }
      const lower = `${resolvedUrl} ${src.rawKey || ""}`.toLowerCase();
      const isPdf = lower.includes("application/pdf") || lower.includes(".pdf");
      setProofPreview({
        title: src.title,
        subtitle: src.subtitle,
        url: resolvedUrl,
        isPdf,
      });
    },
    [onToast]
  );

  const handleResetFilters = () => {
    setPeriodMode("month");
    setSingleDate(todayIso);
    setRangeStart(`${currentMonth}-01`);
    setRangeEnd(todayIso);
    setSelectedMonth(currentMonth);
    setSelectedYear(currentYear);
    setAreaFilter("ALL");
    setPositionFilter("ALL");
    setGenderFilter("ALL");
    setManpowerSearch("");
    onToast("Filter Dashboard FC dikembalikan ke default bulan berjalan.");
  };

  const maxStatusBar = Math.max(
    1,
    attendanceStats.great,
    attendanceStats.safe,
    attendanceStats.alert,
    attendanceStats.warning
  );

  const maxLeaveBar = Math.max(
    1,
    leaveStats.cutiCount,
    leaveStats.skdCount,
    leaveStats.swapCount,
    leaveStats.adjCount
  );

  const yearOptions = useMemo(() => {
    const base = new Date().getFullYear();
    return [base - 1, base, base + 1];
  }, []);

  return (
    <div className="dashboard-view-container">
      {/* Header */}
      <div className="dashboard-header-row">
        <div>
          <h1 className="dashboard-title">
            {canViewAllManpower ? "Dashboard FC - Rekap & Monitoring Absensi" : "Dashboard Kehadiran Saya"}
          </h1>
          <p className="dashboard-subtitle">
            {scopeLabel(account)} • Periode aktif: <strong>{periodDisplayLabel}</strong>
          </p>
        </div>

        {canViewAllManpower && (
          <button
            type="button"
            className="btn-soft-action"
            onClick={handleResetFilters}
          >
            <RotateCcw size={14} /> Reset Filter
          </button>
        )}
      </div>

      {/* Personal Quick Status Strip for All Roles */}
      <article className="panel personal-quick-strip">
        <div className="personal-strip-item">
          <small>Status Check-in Hari Ini ({account.name})</small>
          <strong>
            {myTodayCheckin
              ? `${myTodayCheckin.status} (${myTodayCheckin.checkInFull || myTodayCheckin.checkIn} WIB)`
              : "Belum Check-in Hari Ini"}
          </strong>
        </div>
        <div className="personal-strip-item">
          <small>Sisa Saldo Cuti Tahunan</small>
          <strong>
            {myBalance.remaining} Hari (Max {myBalance.maxDaysPerMonth} hr/bln)
          </strong>
        </div>
        <div className="personal-strip-item">
          <small>Catatan Pelanggaran Personal</small>
          <strong>{myViolationsCount} Catatan</strong>
        </div>
        <div className="personal-strip-actions">
          <button className="btn-soft-action" onClick={() => onNavigate?.("attendance")}>
            <CalendarDays size={14} /> Presensi
          </button>
          <button className="btn-primary-action" onClick={() => onNavigate?.("reports")}>
            <FileText size={14} /> Report Per Orang
          </button>
        </div>
      </article>

      {/* PANEL FILTER LENGKAP KHUSUS FC & ADMINISTRATOR */}
      {canViewAllManpower && (
        <article className="panel fc-filter-panel">
          <div className="fc-filter-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Filter size={15} className="text-blue" />
              <strong>Filter Monitoring Manpower</strong>
            </div>
            <div className="role-tabs-segmented" style={{ margin: 0 }}>
              {(
                [
                  { key: "date", label: "Tanggal" },
                  { key: "range", label: "Rentang" },
                  { key: "month", label: "Bulanan" },
                  { key: "year", label: "Tahunan" },
                ] as { key: PeriodMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={periodMode === m.key ? "active" : ""}
                  onClick={() => setPeriodMode(m.key)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="fc-filter-controls-grid">
            {periodMode === "date" && (
              <div className="fc-filter-field">
                <label>Pilih Tanggal</label>
                <input
                  type="date"
                  className="select-pill-compact"
                  value={singleDate}
                  onChange={(e) => setSingleDate(e.target.value)}
                />
              </div>
            )}

            {periodMode === "range" && (
              <>
                <div className="fc-filter-field">
                  <label>Dari Tanggal</label>
                  <input
                    type="date"
                    className="select-pill-compact"
                    value={rangeStart}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRangeStart(next);
                      if (rangeEnd < next) setRangeEnd(next);
                    }}
                  />
                </div>
                <div className="fc-filter-field">
                  <label>Sampai Tanggal</label>
                  <input
                    type="date"
                    className="select-pill-compact"
                    value={rangeEnd}
                    min={rangeStart}
                    onChange={(e) => setRangeEnd(e.target.value)}
                  />
                </div>
              </>
            )}

            {periodMode === "month" && (
              <div className="fc-filter-field">
                <label>Pilih Bulan</label>
                <input
                  type="month"
                  className="select-pill-compact"
                  value={selectedMonth}
                  onChange={(e) => {
                    if (e.target.value) setSelectedMonth(e.target.value);
                  }}
                />
              </div>
            )}

            {periodMode === "year" && (
              <div className="fc-filter-field">
                <label>Pilih Tahun</label>
                <SearchableSelect
                  value={String(selectedYear)}
                  onChange={(v) => setSelectedYear(Number(v))}
                  options={yearOptions.map((y) => ({ value: String(y), label: `Tahun ${y}` }))}
                  placeholder="Cari tahun..."
                />
              </div>
            )}

            <div className="fc-filter-field">
              <label>Area</label>
              <SearchableSelect
                value={areaFilter}
                onChange={setAreaFilter}
                clearable
                options={[
                  { value: "ALL", label: "Semua Area" },
                  ...areasList.map((a) => ({ value: a, label: a })),
                ]}
                placeholder="Cari area..."
              />
            </div>

            <div className="fc-filter-field">
              <label>Posisi / Role</label>
              <SearchableSelect
                value={positionFilter}
                onChange={setPositionFilter}
                clearable
                options={[
                  { value: "ALL", label: "Semua Posisi" },
                  ...positionsList.map((p) => ({ value: p, label: p, badge: p })),
                ]}
                placeholder="Cari posisi..."
              />
            </div>

            <div className="fc-filter-field">
              <label>Gender</label>
              <SearchableSelect
                value={genderFilter}
                onChange={setGenderFilter}
                clearable
                options={[
                  { value: "ALL", label: "Semua Gender" },
                  { value: "Laki-laki", label: "Laki-laki" },
                  { value: "Perempuan", label: "Perempuan" },
                ]}
                placeholder="Cari gender..."
              />
            </div>
          </div>

          <div className="fc-filter-summary-meta">
            <span>
              Menampilkan <strong>{filteredManpower.length}</strong> manpower operasional
              {loadingRange ? " • Memuat data presensi..." : ""}
            </span>
            <span>
              Rentang data: <strong>{activeStart}</strong> s/d <strong>{activeEnd}</strong> • Klik kartu/status untuk melihat detail tabel
            </span>
          </div>
        </article>
      )}

      {/* 5 KARTU KPI MONITORING (SEMUA BISA DIKLIK -> BUKA MODAL TABEL + PAGINATION 10 + FILTER) */}
      <section
        className="fc-stats-quintet"
        aria-label={canViewAllManpower ? "Statistik Manpower" : "Statistik Kehadiran Pribadi"}
      >
        <article
          className="fc-kpi-card blue"
          role="button"
          tabIndex={0}
          onClick={() => openDrilldownModal("attendance", "ALL")}
          onKeyDown={(e) => e.key === "Enter" && openDrilldownModal("attendance", "ALL")}
          title="Klik untuk melihat detail daftar Attendance (tidak termasuk Libur, OFF, Cuti & SKD)"
        >
          <div className="fc-kpi-icon blue">
            <CalendarCheck2 size={18} />
          </div>
          <div className="fc-kpi-body">
            <span className="fc-kpi-label">Attendance</span>
            {attendanceStats.isSingleDayMode ? (
              <>
                <strong className="fc-kpi-value">
                  {attendanceStats.actualHk}
                  <span className="fc-kpi-unit">/ {attendanceStats.expectedHk} Org</span>
                </strong>
                <small className="fc-kpi-sub">
                  {attendanceStats.expectedHk === 0
                    ? "Libur / OFF / Cuti / SKD"
                    : attendanceStats.missingCount === 0
                    ? "Semua wajib hadir sudah absen"
                    : `${attendanceStats.missingCount} belum absen${
                        attendanceStats.excludedCount > 0
                          ? ` • ${attendanceStats.excludedCount} off/cuti/SKD`
                          : ""
                      }`}
                </small>
              </>
            ) : (
              <>
                <strong className="fc-kpi-value">
                  {attendanceStats.actualHk}
                  <span className="fc-kpi-unit">/ {attendanceStats.expectedHk} HK</span>
                </strong>
                <small className="fc-kpi-sub">
                  {canViewAllManpower
                    ? `${attendanceStats.uniquePeople}/${attendanceTargetManpower.length} orang hadir • ${attendanceStats.totalCheckins} log`
                    : `Target s/d kemarin • Cuti & SKD dikecualikan`}
                </small>
              </>
            )}
          </div>
          <span className="fc-kpi-chevron" aria-hidden="true">
            <ChevronRight size={15} />
          </span>
        </article>

        <article
          className="fc-kpi-card sky"
          role="button"
          tabIndex={0}
          onClick={() => openDrilldownModal("annual_leave", "ALL")}
          onKeyDown={(e) => e.key === "Enter" && openDrilldownModal("annual_leave", "ALL")}
          title="Klik untuk melihat detail daftar Cuti Tahunan"
        >
          <div className="fc-kpi-icon sky">
            <ClipboardCheck size={18} />
          </div>
          <div className="fc-kpi-body">
            <span className="fc-kpi-label">Cuti Tahunan</span>
            <strong className="fc-kpi-value">
              {leaveStats.cutiCount}
              <span className="fc-kpi-unit">Pengajuan</span>
            </strong>
            <small className="fc-kpi-sub">
              {leaveStats.cutiPeople} orang • total {leaveStats.cutiDays} hr
            </small>
          </div>
          <span className="fc-kpi-chevron" aria-hidden="true">
            <ChevronRight size={15} />
          </span>
        </article>

        <article
          className="fc-kpi-card amber"
          role="button"
          tabIndex={0}
          onClick={() => openDrilldownModal("sick", "ALL")}
          onKeyDown={(e) => e.key === "Enter" && openDrilldownModal("sick", "ALL")}
          title="Klik untuk melihat detail daftar SKD (Sakit)"
        >
          <div className="fc-kpi-icon amber">
            <Stethoscope size={18} />
          </div>
          <div className="fc-kpi-body">
            <span className="fc-kpi-label">SKD (Sakit)</span>
            <strong className="fc-kpi-value">
              {leaveStats.skdCount}
              <span className="fc-kpi-unit">Pengajuan</span>
            </strong>
            <small className="fc-kpi-sub">
              {leaveStats.skdPeople} orang • total {leaveStats.skdDays} hr
            </small>
          </div>
          <span className="fc-kpi-chevron" aria-hidden="true">
            <ChevronRight size={15} />
          </span>
        </article>

        <article
          className="fc-kpi-card purple"
          role="button"
          tabIndex={0}
          onClick={() => openDrilldownModal("off_swap", "ALL")}
          onKeyDown={(e) => e.key === "Enter" && openDrilldownModal("off_swap", "ALL")}
          title="Klik untuk melihat detail daftar Tukar Off"
        >
          <div className="fc-kpi-icon purple">
            <ArrowLeftRight size={18} />
          </div>
          <div className="fc-kpi-body">
            <span className="fc-kpi-label">Tukar Off</span>
            <strong className="fc-kpi-value">
              {leaveStats.swapCount}
              <span className="fc-kpi-unit">Pengajuan</span>
            </strong>
            <small className="fc-kpi-sub">{leaveStats.swapPeople} orang</small>
          </div>
          <span className="fc-kpi-chevron" aria-hidden="true">
            <ChevronRight size={15} />
          </span>
        </article>

        <article
          className="fc-kpi-card green"
          role="button"
          tabIndex={0}
          onClick={() => openDrilldownModal("adjustment", "ALL")}
          onKeyDown={(e) => e.key === "Enter" && openDrilldownModal("adjustment", "ALL")}
          title="Klik untuk melihat detail daftar Adjustment"
        >
          <div className="fc-kpi-icon green">
            <FileEdit size={18} />
          </div>
          <div className="fc-kpi-body">
            <span className="fc-kpi-label">Adjustment</span>
            <strong className="fc-kpi-value">
              {leaveStats.adjCount}
              <span className="fc-kpi-unit">Pengajuan</span>
            </strong>
            <small className="fc-kpi-sub">
              {leaveStats.adjPeople} orang • total {leaveStats.adjDays} hr
            </small>
          </div>
          <span className="fc-kpi-chevron" aria-hidden="true">
            <ChevronRight size={15} />
          </span>
        </article>
      </section>

      {/* INTERACTIVE MAP DASHBOARD — SEBARAN AREA MANPOWER (KHUSUS FC & ADMINISTRATOR) */}
      {canViewAllManpower && (
        <Suspense
          fallback={
            <article className="panel mp-map-card" style={{ padding: 28, textAlign: "center" }}>
              <div className="module-lazy-fallback">
                <div className="module-lazy-spinner" />
                <span>Memuat peta interaktif sebaran manpower...</span>
              </div>
            </article>
          }
        >
          <ManpowerMapDashboard
            rows={allManpowerSummary}
            violations={filteredViolations}
            periodDisplayLabel={periodDisplayLabel}
            onOpenPersonDetail={(person) => openPersonDetail(person, "all_att")}
          />
        </Suspense>
      )}

      {/* VISUALISASI DISTRIBUSI STATUS KEHADIRAN & IZIN (INTERAKTIF - KLIK BAR UNTUK LIHAT NAMA-NAMANYA) */}
      <section className="dashboard-bottom-dual-grid">
        <article className="panel">
          <div className="panel-top-row">
            <div>
              <h2 className="panel-title">Status Kehadiran (Great / Safe / Alert / Warning)</h2>
              <small className="panel-subtext">
                Klik salah satu status di bawah untuk melihat daftar nama &amp; detail check-in
              </small>
            </div>
            <button
              type="button"
              className="count-pill clickable-pill"
              onClick={() => openDrilldownModal("attendance", "ALL")}
            >
              {attendanceStats.totalCheckins} Check-in
            </button>
          </div>

          <div className="fc-bar-list">
            {(
              [
                { key: "great", label: "Great (Tepat Waktu)", value: attendanceStats.great, tone: "great" },
                { key: "safe", label: "Safe (Toleransi)", value: attendanceStats.safe, tone: "safe" },
                { key: "alert", label: "Alert (Terlambat)", value: attendanceStats.alert, tone: "alert" },
                { key: "warning", label: "Warning (Sangat Terlambat)", value: attendanceStats.warning, tone: "warning" },
              ] as const
            ).map((row) => (
              <button
                type="button"
                className="fc-bar-row clickable-bar-row"
                key={row.tone}
                onClick={() => openDrilldownModal("attendance", row.key)}
                title={`Klik untuk melihat daftar nama dengan status ${row.label}`}
              >
                <div className="fc-bar-label-line">
                  <span>{row.label}</span>
                  <span className="fc-bar-value-action">
                    <strong>{row.value}</strong>
                    <ChevronRight size={13} />
                  </span>
                </div>
                <div className="fc-bar-track">
                  <div
                    className={`fc-bar-fill ${row.tone}`}
                    style={{
                      width: `${row.value > 0 ? Math.max(6, Math.round((row.value / maxStatusBar) * 100)) : 0}%`,
                    }}
                  />
                </div>
              </button>
            ))}
          </div>
        </article>

        <article className="panel">
          <div className="panel-top-row">
            <div>
              <h2 className="panel-title">Ringkasan Cuti, SKD, Tukar Off &amp; Adjustment</h2>
              <small className="panel-subtext">
                Periode {periodDisplayLabel} • Klik baris untuk melihat daftar pengajuan
              </small>
            </div>
            <span className="count-pill">{filteredLeaves.length} Pengajuan</span>
          </div>

          <div className="fc-bar-list">
            {(
              [
                { kind: "annual_leave", label: "Cuti Tahunan", value: leaveStats.cutiCount, days: `${leaveStats.cutiDays} hr`, tone: "safe" },
                { kind: "sick", label: "SKD / Sakit", value: leaveStats.skdCount, days: `${leaveStats.skdDays} hr`, tone: "alert" },
                { kind: "off_swap", label: "Tukar Off", value: leaveStats.swapCount, days: `${leaveStats.swapCount}x`, tone: "purple" },
                { kind: "adjustment", label: "Adjustment Absensi", value: leaveStats.adjCount, days: `${leaveStats.adjDays} hr`, tone: "great" },
              ] as { kind: DrilldownKind; label: string; value: number; days: string; tone: string }[]
            ).map((row) => (
              <button
                type="button"
                className="fc-bar-row clickable-bar-row"
                key={row.kind}
                onClick={() => openDrilldownModal(row.kind, "ALL")}
                title={`Klik untuk melihat daftar ${row.label}`}
              >
                <div className="fc-bar-label-line">
                  <span>{row.label}</span>
                  <span className="fc-bar-value-action">
                    <strong>
                      {row.value} pengajuan ({row.days})
                    </strong>
                    <ChevronRight size={13} />
                  </span>
                </div>
                <div className="fc-bar-track">
                  <div
                    className={`fc-bar-fill ${row.tone}`}
                    style={{
                      width: `${row.value > 0 ? Math.max(6, Math.round((row.value / maxLeaveBar) * 100)) : 0}%`,
                    }}
                  />
                </div>
              </button>
            ))}
          </div>
        </article>
      </section>

      {/* TABEL STATISTIK PER MANPOWER (KHUSUS FC & ADMINISTRATOR) + TOMBOL DETAIL PER NAMA + PAGINATION 10 */}
      {canViewAllManpower && (
        <article className="panel">
          <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2 className="panel-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Users size={17} className="text-blue" /> Statistik Manpower ({periodDisplayLabel})
              </h2>
              <small className="panel-subtext">
                Klik tombol <strong>Detail</strong> di masing-masing nama untuk melihat rekapan lengkap per status (Great, Safe, Alert, Warning, Cuti, SKD, Tukar Off, Adjustment).
              </small>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div className="search-field-rounded" style={{ minWidth: 220 }}>
                <Search size={14} />
                <input
                  placeholder="Cari nama, posisi, atau area..."
                  value={manpowerSearch}
                  onChange={(e) => setManpowerSearch(e.target.value)}
                />
              </div>
              <button className="text-link-btn" onClick={() => onNavigate?.("attendance")}>
                Buka Absensi Lengkap <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Nama Manpower</th>
                  <th>Posisi</th>
                  <th>Area</th>
                  <th>Gender</th>
                  <th>Hadir</th>
                  <th style={{ textAlign: "center" }}>Great</th>
                  <th style={{ textAlign: "center" }}>Safe</th>
                  <th style={{ textAlign: "center" }}>Alert</th>
                  <th style={{ textAlign: "center" }}>Warn</th>
                  <th style={{ textAlign: "center" }}>Cuti</th>
                  <th style={{ textAlign: "center" }}>SKD</th>
                  <th style={{ textAlign: "center" }}>Off</th>
                  <th style={{ textAlign: "center" }}>Adj</th>
                  <th style={{ textAlign: "center" }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedManpower.length === 0 ? (
                  <tr>
                    <td colSpan={15} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                      Tidak ada manpower yang cocok dengan filter / pencarian ini.
                    </td>
                  </tr>
                ) : (
                  paginatedManpower.map((row, idx) => (
                    <tr key={row.person.code || row.person.username || row.person.id}>
                      <td className="muted-text">{(manpowerPage - 1) * PAGE_SIZE + idx + 1}</td>
                      <td>
                        <strong>{row.person.name}</strong>
                      </td>
                      <td>
                        <span className={`role-tag-pill ${row.person.role.toLowerCase()}`}>
                          {row.person.role}
                        </span>
                      </td>
                      <td>{row.person.area}</td>
                      <td>{row.person.gender || "Laki-laki"}</td>
                      <td>
                        <strong>{row.hadirDays} hr</strong>{" "}
                        <small className="muted-text">({row.checkins}x)</small>
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.great > 0 ? (
                          <button
                            type="button"
                            className="status-badge-custom great clickable-count-badge"
                            onClick={() => openPersonDetail(row.person, "great")}
                            title="Klik untuk lihat rincian Great"
                          >
                            {row.great}
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.safe > 0 ? (
                          <button
                            type="button"
                            className="status-badge-custom safe clickable-count-badge"
                            onClick={() => openPersonDetail(row.person, "safe")}
                            title="Klik untuk lihat rincian Safe"
                          >
                            {row.safe}
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.alert > 0 ? (
                          <button
                            type="button"
                            className="status-badge-custom alert clickable-count-badge"
                            onClick={() => openPersonDetail(row.person, "alert")}
                            title="Klik untuk lihat rincian Alert"
                          >
                            {row.alert}
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.warning > 0 ? (
                          <button
                            type="button"
                            className="status-badge-custom warning clickable-count-badge"
                            onClick={() => openPersonDetail(row.person, "warning")}
                            title="Klik untuk lihat rincian Warning"
                          >
                            {row.warning}
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.cutiDays > 0 ? (
                          <button
                            type="button"
                            className="mini-stat-link"
                            onClick={() => openPersonDetail(row.person, "annual_leave")}
                          >
                            {row.cutiDays} hr
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.skdDays > 0 ? (
                          <button
                            type="button"
                            className="mini-stat-link"
                            onClick={() => openPersonDetail(row.person, "sick")}
                          >
                            {row.skdDays} hr
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.swapCount > 0 ? (
                          <button
                            type="button"
                            className="mini-stat-link"
                            onClick={() => openPersonDetail(row.person, "off_swap")}
                          >
                            {row.swapCount}
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.adjDays > 0 ? (
                          <button
                            type="button"
                            className="mini-stat-link"
                            onClick={() => openPersonDetail(row.person, "adjustment")}
                          >
                            {row.adjDays} hr
                          </button>
                        ) : (
                          <span className="muted-zero">0</span>
                        )}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        <button
                          type="button"
                          className="btn-table-action outline"
                          onClick={() => openPersonDetail(row.person, "all_att")}
                        >
                          <Eye size={12} /> Detail
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <PaginationBar
            page={manpowerPage}
            totalItems={perManpowerSummary.length}
            pageSize={PAGE_SIZE}
            onPageChange={setManpowerPage}
          />
        </article>
      )}

      {/* =====================================================================
          MODAL 1: DRILLDOWN KARTU KPI & STATUS KEHADIRAN (SEARCH, FILTER, PAGINATION 10)
         ===================================================================== */}
      {drilldownModal && (
        <div className="modal-backdrop" onClick={() => setDrilldownModal(null)}>
          <div
            className="modal-card dash-drilldown-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>{DRILLDOWN_TITLES[drilldownModal.kind]}</h3>
                <small className="muted-text">
                  Periode: <strong>{periodDisplayLabel}</strong> ({activeStart} s/d {activeEnd})
                </small>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setDrilldownModal(null)}
                aria-label="Tutup modal"
              >
                <X size={18} />
              </button>
            </div>

            {/* Search & Filter Toolbar di dalam Modal */}
            <div className="dash-modal-filters">
              <div className="search-field-rounded" style={{ flex: "1 1 220px", minWidth: 200 }}>
                <Search size={14} />
                <input
                  placeholder={
                    drilldownModal.kind === "attendance"
                      ? "Cari nama, area, tanggal, catatan..."
                      : "Cari ID, nama, tanggal, alasan..."
                  }
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                />
              </div>

              {canViewAllManpower && (
                <>
                  <div style={{ minWidth: 155 }}>
                    <SearchableSelect
                      compact
                      clearable
                      value={modalRoleFilter}
                      onChange={setModalRoleFilter}
                      ariaLabel="Filter posisi"
                      placeholder="Cari posisi..."
                      options={[
                        { value: "ALL", label: "Semua Posisi" },
                        ...positionsList.map((p) => ({ value: p, label: p, badge: p })),
                      ]}
                    />
                  </div>

                  <div style={{ minWidth: 165 }}>
                    <SearchableSelect
                      compact
                      clearable
                      value={modalAreaFilter}
                      onChange={setModalAreaFilter}
                      ariaLabel="Filter area"
                      placeholder="Cari area..."
                      options={[
                        { value: "ALL", label: "Semua Area" },
                        ...areasList.map((a) => ({ value: a, label: a })),
                      ]}
                    />
                  </div>
                </>
              )}

              <div style={{ minWidth: 175 }}>
                <SearchableSelect
                  compact
                  clearable
                  value={modalStatusFilter}
                  onChange={setModalStatusFilter}
                  ariaLabel="Filter status"
                  placeholder="Cari status..."
                  options={
                    drilldownModal.kind === "attendance"
                      ? [
                          { value: "ALL", label: "Semua Status" },
                          { value: "great", label: "Great (Tepat Waktu)" },
                          { value: "safe", label: "Safe (Toleransi)" },
                          { value: "alert", label: "Alert (Terlambat)" },
                          { value: "warning", label: "Warning (Sangat Terlambat)" },
                        ]
                      : [
                          { value: "ALL", label: "Semua Status" },
                          { value: "FC Review", label: "FC Review" },
                          { value: "Menunggu HO TTD", label: "Menunggu HO TTD" },
                          { value: "Approved", label: "Approved" },
                          { value: "Final Approved", label: "Final Approved" },
                        ]
                  }
                />
              </div>

              {(modalSearch ||
                modalRoleFilter !== "ALL" ||
                modalAreaFilter !== "ALL" ||
                modalStatusFilter !== "ALL") && (
                <button
                  type="button"
                  className="quick-off-pill reset"
                  onClick={() => {
                    setModalSearch("");
                    setModalRoleFilter("ALL");
                    setModalAreaFilter("ALL");
                    setModalStatusFilter("ALL");
                  }}
                >
                  Reset
                </button>
              )}
            </div>

            {/* Tabel Scrollable di dalam Modal */}
            <div className="table-scroll dash-modal-table-wrap">
              {drilldownModal.kind === "attendance" ? (
                <table>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>Nama Manpower</th>
                      <th>Posisi</th>
                      <th>Area</th>
                      <th>Tanggal</th>
                      <th>Jam Check-In</th>
                      <th>Status</th>
                      <th>GPS</th>
                      <th style={{ minWidth: 280 }}>Catatan</th>
                      <th style={{ textAlign: "center" }}>Bukti</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drilldownPagedAttendance.length === 0 ? (
                      <tr>
                        <td colSpan={10} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                          Tidak ada data presensi yang cocok dengan filter ini.
                        </td>
                      </tr>
                    ) : (
                      drilldownPagedAttendance.map((att, idx) => {
                        const proof = getAttendanceProofSource(att);
                        return (
                          <tr key={att.id || `${att.name}-${att.checkInAt}-${idx}`}>
                            <td className="muted-text">{(modalPage - 1) * PAGE_SIZE + idx + 1}</td>
                            <td style={{ whiteSpace: "nowrap" }}><strong>{att.name}</strong></td>
                            <td>
                              <span className={`role-tag-pill ${att.role.toLowerCase()}`}>
                                {att.role}
                              </span>
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>{att.area}</td>
                            <td style={{ whiteSpace: "nowrap" }}>{att.workDate || "-"}</td>
                            <td style={{ whiteSpace: "nowrap" }}><strong>{att.checkInFull || att.checkIn} WIB</strong></td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <span className={`status-badge-custom ${getAttendanceStatusKey(att)}`}>
                                {att.status}
                              </span>
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              {att.latitude != null && att.longitude != null ? (
                                <a
                                  href={`https://www.google.com/maps?q=${att.latitude},${att.longitude}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="gps-table-link"
                                >
                                  <MapPin size={12} />
                                  <span>
                                    {att.latitude.toFixed(4)}, {att.longitude.toFixed(4)}
                                  </span>
                                  <ExternalLink size={10} />
                                </a>
                              ) : (
                                <span className="muted-text">-</span>
                              )}
                            </td>
                            <td style={{ minWidth: 280, maxWidth: 440 }}>
                              <div className="cell-text-wrap" style={{ lineHeight: 1.45 }}>{att.note || "-"}</div>
                            </td>
                            <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                              {proof ? (
                                <button
                                  type="button"
                                  className="btn-soft-action"
                                  style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                                  onClick={() => void openProofModal(proof)}
                                  title="Lihat bukti file terupload"
                                >
                                  <Eye size={13} /> Lihat
                                </button>
                              ) : (
                                <span className="muted-text">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>ID</th>
                      <th>Nama Manpower</th>
                      <th>Posisi</th>
                      <th>Area</th>
                      <th>Tanggal / Periode</th>
                      <th>Hari Efektif</th>
                      <th>Status</th>
                      <th style={{ minWidth: 260 }}>Alasan</th>
                      <th style={{ textAlign: "center" }}>Bukti</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drilldownPagedLeaves.length === 0 ? (
                      <tr>
                        <td colSpan={10} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                          Belum ada data {DRILLDOWN_TITLES[drilldownModal.kind].replace("Detail Data ", "")} yang cocok.
                        </td>
                      </tr>
                    ) : (
                      drilldownPagedLeaves.map((lv, idx) => {
                        const proof = getLeaveProofSource(lv);
                        return (
                          <tr key={lv.id}>
                            <td className="muted-text">{(modalPage - 1) * PAGE_SIZE + idx + 1}</td>
                            <td style={{ whiteSpace: "nowrap" }}><strong>{lv.id}</strong></td>
                            <td style={{ whiteSpace: "nowrap" }}><strong>{lv.employee}</strong></td>
                            <td>
                              <span className={`role-tag-pill ${lv.role.toLowerCase()}`}>
                                {lv.role}
                              </span>
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>{lv.area}</td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <div>{lv.dates}</div>
                              {lv.type === "adjustment" && lv.adjustmentTime && (
                                <small style={{ color: "#1d4ed8", fontWeight: 600 }}>
                                  Jam {lv.adjustmentTime} WIB
                                </small>
                              )}
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}><strong>{lv.days} hr</strong></td>
                            <td style={{ whiteSpace: "nowrap" }}><StatusBadge status={lv.status} /></td>
                            <td style={{ minWidth: 260, maxWidth: 420 }}>
                              <div className="cell-text-wrap" style={{ lineHeight: 1.45 }}>{lv.reason || "-"}</div>
                            </td>
                            <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                              {proof ? (
                                <button
                                  type="button"
                                  className="btn-soft-action"
                                  style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                                  onClick={() => void openProofModal(proof)}
                                  title="Lihat bukti file terupload"
                                >
                                  <Eye size={13} /> Lihat
                                </button>
                              ) : (
                                <span className="muted-text">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            <PaginationBar
              page={modalPage}
              totalItems={drilldownTotalCount}
              pageSize={PAGE_SIZE}
              onPageChange={setModalPage}
            />

            <div className="modal-foot" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDrilldownModal(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 2: DETAIL REKAP PER MANPOWER (PER MASING-MASING STATUS + PAGINATION 10)
         ===================================================================== */}
      {personDetailTarget && personDetailData && (
        <div className="modal-backdrop" onClick={() => setPersonDetailTarget(null)}>
          <div
            className="modal-card dash-drilldown-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="avatar-chip small">{personDetailTarget.initials}</div>
                <div>
                  <h3 style={{ margin: 0 }}>{personDetailTarget.name}</h3>
                  <small className="muted-text">
                    {personDetailTarget.role} • {personDetailTarget.area} • {personDetailTarget.gender || "Laki-laki"} •{" "}
                    Periode <strong>{periodDisplayLabel}</strong>
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setPersonDetailTarget(null)}
                aria-label="Tutup detail manpower"
              >
                <X size={18} />
              </button>
            </div>

            {/* Strip Tab Rekapan per Masing-Masing Status */}
            <div className="person-status-tabs">
              {(
                [
                  { key: "all_att", label: "Semua Presensi", count: personDetailData.counts.all_att, tone: "blue" },
                  { key: "great", label: "Great", count: personDetailData.counts.great, tone: "great" },
                  { key: "safe", label: "Safe", count: personDetailData.counts.safe, tone: "safe" },
                  { key: "alert", label: "Alert", count: personDetailData.counts.alert, tone: "alert" },
                  { key: "warning", label: "Warning", count: personDetailData.counts.warning, tone: "warning" },
                  { key: "annual_leave", label: "Cuti", count: personDetailData.counts.annual_leave, tone: "sky" },
                  { key: "sick", label: "SKD", count: personDetailData.counts.sick, tone: "amber" },
                  { key: "off_swap", label: "Tukar Off", count: personDetailData.counts.off_swap, tone: "purple" },
                  { key: "adjustment", label: "Adjustment", count: personDetailData.counts.adjustment, tone: "green" },
                ] as { key: PersonDetailTab; label: string; count: number; tone: string }[]
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`person-status-tab-btn ${t.tone} ${personDetailTab === t.key ? "active" : ""}`}
                  onClick={() => setPersonDetailTab(t.key)}
                >
                  <span>{t.label}</span>
                  <strong>{t.count}</strong>
                </button>
              ))}
            </div>

            {/* Search di dalam Modal Detail Personil */}
            <div className="dash-modal-filters">
              <div className="search-field-rounded" style={{ flex: "1 1 260px" }}>
                <Search size={14} />
                <input
                  placeholder="Cari tanggal, jam, catatan, atau alasan..."
                  value={personDetailSearch}
                  onChange={(e) => setPersonDetailSearch(e.target.value)}
                />
              </div>
              <span className="count-pill">
                Hadir: {personDetailData.counts.hadirDays} hari ({personDetailData.counts.all_att}x check-in)
              </span>
            </div>

            {/* Tabel Scrollable Detail Personil */}
            <div className="table-scroll dash-modal-table-wrap">
              {personDetailData.isAttTab ? (
                <table>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>Tanggal</th>
                      <th>Jam Check-In</th>
                      <th>Status</th>
                      <th>Area</th>
                      <th>GPS</th>
                      <th style={{ minWidth: 280 }}>Catatan</th>
                      <th style={{ textAlign: "center" }}>Bukti</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personDetailData.filteredAtt.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: 26 }} className="muted-text">
                          Tidak ada data presensi pada kategori status ini.
                        </td>
                      </tr>
                    ) : (
                      personDetailData.filteredAtt
                        .slice((personDetailPage - 1) * PAGE_SIZE, personDetailPage * PAGE_SIZE)
                        .map((att, idx) => {
                          const proof = getAttendanceProofSource(att);
                          return (
                            <tr key={att.id || `${att.workDate}-${att.checkInAt}-${idx}`}>
                              <td className="muted-text">{(personDetailPage - 1) * PAGE_SIZE + idx + 1}</td>
                              <td style={{ whiteSpace: "nowrap" }}><strong>{att.workDate || "-"}</strong></td>
                              <td style={{ whiteSpace: "nowrap" }}><strong>{att.checkInFull || att.checkIn} WIB</strong></td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                <span className={`status-badge-custom ${getAttendanceStatusKey(att)}`}>
                                  {att.status}
                                </span>
                              </td>
                              <td style={{ whiteSpace: "nowrap" }}>{att.area}</td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                {att.latitude != null && att.longitude != null ? (
                                  <a
                                    href={`https://www.google.com/maps?q=${att.latitude},${att.longitude}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="gps-table-link"
                                  >
                                    <MapPin size={12} />
                                    <span>
                                      {att.latitude.toFixed(4)}, {att.longitude.toFixed(4)}
                                    </span>
                                    <ExternalLink size={10} />
                                  </a>
                                ) : (
                                  <span className="muted-text">-</span>
                                )}
                              </td>
                              <td style={{ minWidth: 280, maxWidth: 440 }}>
                                <div className="cell-text-wrap" style={{ lineHeight: 1.45 }}>{att.note || "-"}</div>
                              </td>
                              <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                {proof ? (
                                  <button
                                    type="button"
                                    className="btn-soft-action"
                                    style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                                    onClick={() => void openProofModal(proof)}
                                    title="Lihat bukti file terupload"
                                  >
                                    <Eye size={13} /> Lihat
                                  </button>
                                ) : (
                                  <span className="muted-text">-</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>ID</th>
                      <th>Jenis</th>
                      <th>Tanggal / Periode</th>
                      <th>Hari Efektif</th>
                      <th>Status</th>
                      <th style={{ minWidth: 260 }}>Alasan</th>
                      <th style={{ textAlign: "center" }}>Bukti</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personDetailData.filteredLv.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: 26 }} className="muted-text">
                          Tidak ada pengajuan pada kategori ini di periode {periodDisplayLabel}.
                        </td>
                      </tr>
                    ) : (
                      personDetailData.filteredLv
                        .slice((personDetailPage - 1) * PAGE_SIZE, personDetailPage * PAGE_SIZE)
                        .map((lv, idx) => {
                          const proof = getLeaveProofSource(lv);
                          return (
                            <tr key={lv.id}>
                              <td className="muted-text">{(personDetailPage - 1) * PAGE_SIZE + idx + 1}</td>
                              <td style={{ whiteSpace: "nowrap" }}><strong>{lv.id}</strong></td>
                              <td style={{ whiteSpace: "nowrap" }}><span className="leave-type-chip">{lv.typeLabel}</span></td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                <div>{lv.dates}</div>
                                {lv.type === "adjustment" && lv.adjustmentTime && (
                                  <small style={{ color: "#1d4ed8", fontWeight: 600 }}>
                                    Jam {lv.adjustmentTime} WIB
                                  </small>
                                )}
                              </td>
                              <td style={{ whiteSpace: "nowrap" }}><strong>{lv.days} hr</strong></td>
                              <td style={{ whiteSpace: "nowrap" }}><StatusBadge status={lv.status} /></td>
                              <td style={{ minWidth: 260, maxWidth: 420 }}>
                                <div className="cell-text-wrap" style={{ lineHeight: 1.45 }}>{lv.reason || "-"}</div>
                              </td>
                              <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                {proof ? (
                                  <button
                                    type="button"
                                    className="btn-soft-action"
                                    style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                                    onClick={() => void openProofModal(proof)}
                                    title="Lihat bukti file terupload"
                                  >
                                    <Eye size={13} /> Lihat
                                  </button>
                                ) : (
                                  <span className="muted-text">-</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            <PaginationBar
              page={personDetailPage}
              totalItems={
                personDetailData.isAttTab
                  ? personDetailData.filteredAtt.length
                  : personDetailData.filteredLv.length
              }
              pageSize={PAGE_SIZE}
              onPageChange={setPersonDetailPage}
            />

            <div className="modal-foot" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPersonDetailTarget(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 3: PREVIEW BUKTI FILE (FOTO SELFIE / LAMPIRAN ADJUSTMENT / SKD)
         ===================================================================== */}
      {proofPreview && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1300 }}
          onClick={() => setProofPreview(null)}
        >
          <div
            className="modal-card"
            style={{ width: "min(760px, 94vw)", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>{proofPreview.title}</h3>
                <small className="muted-text">{proofPreview.subtitle}</small>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setProofPreview(null)}
                aria-label="Tutup preview bukti"
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                flex: 1,
                overflow: "auto",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                background: "#f8fafc",
                borderRadius: 12,
                border: "1px solid #e2e8f0",
                padding: 12,
                minHeight: 240,
              }}
            >
              {proofPreview.isPdf ? (
                <iframe
                  src={proofPreview.url}
                  title={proofPreview.title}
                  style={{ width: "100%", height: "64vh", border: "none", borderRadius: 8 }}
                />
              ) : (
                <img
                  src={proofPreview.url}
                  alt={proofPreview.title}
                  style={{
                    maxWidth: "100%",
                    maxHeight: "66vh",
                    width: "auto",
                    height: "auto",
                    objectFit: "contain",
                    borderRadius: 8,
                    display: "block",
                  }}
                />
              )}
            </div>

            <div className="modal-foot" style={{ marginTop: 12, justifyContent: "space-between" }}>
              <a
                href={proofPreview.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-soft-action"
                style={{ textDecoration: "none" }}
              >
                <ExternalLink size={14} /> Buka di Tab Baru
              </a>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setProofPreview(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
