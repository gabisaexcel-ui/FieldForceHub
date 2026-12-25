import {
  AlertTriangle,
  Archive,
  Calendar,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderTree,
  MapPin,
  Receipt,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import {
  compareAttendanceDesc,
  fetchMonthlyAttendance,
  fetchTodayAttendance,
  isSupersededByAdjustment,
  type LiveAttendanceItem,
} from "../../lib/attendanceService";
import { fetchAllAccounts } from "../../lib/authService";
import { fetchExpenses, getCashAdvance } from "../../lib/expenseService";
import {
  downloadAllMonthlyReportsZip,
  downloadDataUrlFile,
  downloadDocumentsZip,
  downloadExpensesFcZip,
  downloadSkpZip,
  exportExpensesExcel,
  exportMonthlyAttendanceExcel,
  exportMonthlyAttendancePdf,
  exportPersonalReportExcel,
  exportPersonalReportPdf,
  type PersonalDailyCell,
} from "../../lib/exportService";
import {
  computeLeaveBalance,
  enumerateDateRange,
  fetchLeaveRequests,
  getCancelledLeaveDatesForUser,
  getUserSkdDatesMap,
} from "../../lib/leaveService";
import {
  fetchCarryOverPolicies,
  fetchHolidays,
  fetchWeeklyOffSchedule,
  getAreaOptions,
  getHolidayForDate,
  resolveUserOffDatesForMonth,
} from "../../lib/masterDataService";
import { getMediaLocally } from "../../lib/mediaStorageService";
import { getSelfieLocally } from "../../lib/selfieStorageService";
import { fetchSkpDocuments } from "../../lib/skpService";
import { fetchViolations } from "../../lib/violationService";
import type {
  DemoAccount,
  ExpenseClaim,
  HolidayItem,
  LeaveRequest,
  MonthlyAttendanceRecord,
  SkpDocument,
  ViolationRecord,
  WeeklyOffSchedule,
} from "../../types";
import { SearchableMultiSelect, SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const MONTH_NAMES_ID = [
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

const DAY_NAMES_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

interface PersonalDayDetailModalData {
  cell: PersonalDailyCell;
  formattedDate: string;
  holiday: HolidayItem | null;
  logs: LiveAttendanceItem[];
  leaves: LeaveRequest[];
  expenses: ExpenseClaim[];
  violations: ViolationRecord[];
  activeSkps: SkpDocument[];
}

export function ReportsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const canInspectOthers =
    canReviewOperational(account) || account.role === "TS" || account.role === "KAM";
  const isFcOrAdmin = account.level === "master" || account.role === "FC";

  const now = new Date();
  const localTodayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const defaultYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const [selectedPeriod, setSelectedPeriod] = useState<string>(defaultYearMonth);
  const [exportAreas, setExportAreas] = useState<string[]>([]);
  const [exportEmployees, setExportEmployees] = useState<string[]>([]);

  const [selectedYearNum, selectedMonthNum] = useMemo(() => {
    const [yStr, mStr] = selectedPeriod.split("-");
    const y = Number(yStr) || now.getFullYear();
    const m = Number(mStr) || now.getMonth() + 1;
    return [y, m];
  }, [selectedPeriod]);

  const currentYearMonth = selectedPeriod;
  const currentMonthIdx = selectedMonthNum - 1;
  const currentMonthLabel = MONTH_NAMES_ID[currentMonthIdx] || MONTH_NAMES_ID[0];
  const currentYear = selectedYearNum;
  const daysInCurrentMonth = new Date(currentYear, selectedMonthNum, 0).getDate();

  const [tab, setTab] = useState<"personal" | "exports">("personal");
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [selectedUserCode, setSelectedUserCode] = useState<string>(
    account.code || account.username || account.id
  );

  const [attendance, setAttendance] = useState<LiveAttendanceItem[]>([]);
  const [monthlyAttendanceLogs, setMonthlyAttendanceLogs] = useState<LiveAttendanceItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [weeklyOff, setWeeklyOff] = useState<WeeklyOffSchedule | null>(null);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [skps, setSkps] = useState<SkpDocument[]>([]);
  const [expenses, setExpenses] = useState<ExpenseClaim[]>([]);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [policyVersion, setPolicyVersion] = useState(0);
  const [selectedDayDetail, setSelectedDayDetail] = useState<PersonalDayDetailModalData | null>(null);
  const [dayDetailPhotos, setDayDetailPhotos] = useState<Record<string, string>>({});
  const [rangeStartDay, setRangeStartDay] = useState<number | null>(null);
  const [rangeEndDay, setRangeEndDay] = useState<number | null>(null);
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  // Reset filter rentang tanggal saat ganti bulan atau ganti orang
  useEffect(() => {
    setRangeStartDay(null);
    setRangeEndDay(null);
    setHoverDay(null);
  }, [selectedPeriod, selectedUserCode]);

  const loadData = useCallback(async () => {
    const [accs, att, mAtt, hols, wOff, lv, sk, ex, vi] = await Promise.all([
      fetchAllAccounts(),
      fetchTodayAttendance(),
      fetchMonthlyAttendance(currentYearMonth),
      fetchHolidays(),
      fetchWeeklyOffSchedule(currentYearMonth),
      fetchLeaveRequests(),
      fetchSkpDocuments(),
      fetchExpenses(),
      fetchViolations(),
      fetchCarryOverPolicies(),
    ]);
    setAccounts(accs);
    setAttendance(att);
    setMonthlyAttendanceLogs(mAtt);
    setHolidays(hols);
    setWeeklyOff(wOff);
    setLeaves(lv);
    setSkps(sk);
    setExpenses(ex);
    setViolations(vi);
    setPolicyVersion((v) => v + 1);
  }, [currentYearMonth]);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    window.addEventListener("fieldforce:attendance-updated", sync);
    return () => {
      window.removeEventListener("fieldforce:data-changed", sync);
      window.removeEventListener("fieldforce:attendance-updated", sync);
    };
  }, [loadData]);

  const targetPerson = useMemo(() => {
    if (!canInspectOthers) {
      return {
        fullName: account.name,
        userCode: account.code || account.username || account.id,
        role: account.role,
        area: account.area,
      };
    }
    const found = accounts.find(
      (m) => (m.code || m.username || m.id) === selectedUserCode
    );
    if (found) {
      return {
        fullName: found.name,
        userCode: found.code || found.username || found.id,
        role: found.role,
        area: found.area,
      };
    }
    return {
      fullName: account.name,
      userCode: account.code || account.username || account.id,
      role: account.role,
      area: account.area,
    };
  }, [canInspectOthers, accounts, selectedUserCode, account]);

  const liveMonthlyRecords = useMemo<MonthlyAttendanceRecord[]>(() => {
    const monthPrefix = `${currentYearMonth}-`;

    return accounts
      .filter((a) => a.level !== "master" && ["FC", "MD", "MDPS", "Salesman"].includes(a.role))
      .map((acc, idx) => {
        const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i" | "-"> = {};
        const userOffDates = resolveUserOffDatesForMonth(
          weeklyOff,
          acc,
          currentYear,
          currentMonthIdx,
          daysInCurrentMonth
        );
        for (let d = 1; d <= daysInCurrentMonth; d++) {
          const dayIso = `${currentYearMonth}-${String(d).padStart(2, "0")}`;
          const isHol = Boolean(getHolidayForDate(dayIso, acc.area, holidays));
          days[d] = !isHol && userOffDates.has(d) ? "OFF" : "-";
        }
        const accCode = (acc.code || acc.username || acc.id).toLowerCase();
        const accName = acc.name.toLowerCase();
        const cancelledDates = getCancelledLeaveDatesForUser(acc.name, acc.code || acc.username, leaves);
        const skdDatesMap = getUserSkdDatesMap(acc.name, acc.code || acc.username, leaves);

        monthlyAttendanceLogs
          .filter(
            (l) =>
              (l.userCode && l.userCode.toLowerCase() === accCode) ||
              l.name.toLowerCase() === accName
          )
          .forEach((l) => {
            if (!l.workDate?.startsWith(monthPrefix)) return;
            const dNum = Number(l.workDate.split("-")[2]);
            if (dNum >= 1 && dNum <= daysInCurrentMonth) days[dNum] = "1";
          });

        // Overlay Cuti (minus Pembatalan), SKD, Tukar Off, dan Adjustment yang sudah disetujui
        leaves
          .filter((l) => {
            const isApproved = l.status === "Final Approved" || l.status === "Approved";
            if (!isApproved) return false;
            const lCode = (l.userCode || "").toLowerCase();
            const lName = (l.employee || "").toLowerCase();
            return (lCode && lCode === accCode) || (lName && lName === accName);
          })
          .forEach((l) => {
            if (l.type === "annual_leave") {
              enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
                if (!iso.startsWith(monthPrefix) || cancelledDates.has(iso)) return;
                if (skdDatesMap.has(iso)) return;
                if (getHolidayForDate(iso, acc.area, holidays)) return;
                const d = Number(iso.split("-")[2]);
                if (userOffDates.has(d)) return;
                if (d >= 1 && d <= daysInCurrentMonth) days[d] = "C";
              });
            } else if (l.type === "sick") {
              enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
                if (!iso.startsWith(monthPrefix)) return;
                if (getHolidayForDate(iso, acc.area, holidays)) return;
                const d = Number(iso.split("-")[2]);
                if (userOffDates.has(d)) return;
                if (d >= 1 && d <= daysInCurrentMonth) days[d] = "SKD";
              });
            } else if (l.type === "adjustment") {
              enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
                if (!iso.startsWith(monthPrefix)) return;
                if (getHolidayForDate(iso, acc.area, holidays)) return;
                const d = Number(iso.split("-")[2]);
                if (userOffDates.has(d)) return;
                if (d >= 1 && d <= daysInCurrentMonth) days[d] = "1";
              });
            } else if (l.type === "off_swap") {
              if (
                l.swapOriginalDate?.startsWith(monthPrefix) &&
                !getHolidayForDate(l.swapOriginalDate, acc.area, holidays)
              ) {
                const origD = Number(l.swapOriginalDate.split("-")[2]);
                if (origD >= 1 && origD <= daysInCurrentMonth) days[origD] = "1";
              }
              if (
                l.swapTargetDate?.startsWith(monthPrefix) &&
                !getHolidayForDate(l.swapTargetDate, acc.area, holidays)
              ) {
                const targetD = Number(l.swapTargetDate.split("-")[2]);
                if (targetD >= 1 && targetD <= daysInCurrentMonth) days[targetD] = "OFF";
              }
            }
          });

        const vals = Object.values(days);
        const hk = vals.filter((v) => v === "1").length;
        const cuti = vals.filter((v) => v === "C").length;
        const off = vals.filter((v) => v === "OFF").length;
        const s = vals.filter((v) => v === "SKD").length;

        return {
          no: idx + 1,
          name: acc.name.toUpperCase(),
          masterHff: acc.name,
          area: (acc.area || "-").toUpperCase(),
          role: acc.role,
          email: "",
          days,
          hk,
          drc: hk,
          cuti,
          off,
          s,
          total: hk + cuti + off + s,
        };
      });
  }, [accounts, monthlyAttendanceLogs, holidays, weeklyOff, leaves, currentYearMonth, currentYear, daysInCurrentMonth]);

  const personalData = useMemo(() => {
    const nameLower = targetPerson.fullName.toLowerCase();
    const codeLower = targetPerson.userCode.toLowerCase();
    const areaLower = (targetPerson.area || "").trim().toLowerCase();
    const monthPrefix = `${currentYearMonth}-`;

    const myAttendance = attendance.filter(
      (a) =>
        a.name.toLowerCase() === nameLower ||
        (a.userCode && a.userCode.toLowerCase() === codeLower)
    );
    const myMonthlyLogs = monthlyAttendanceLogs.filter(
      (a) =>
        a.workDate?.startsWith(monthPrefix) &&
        (a.name.toLowerCase() === nameLower ||
          (a.userCode && a.userCode.toLowerCase() === codeLower))
    );
    const myLeaves = leaves.filter(
      (l) =>
        l.employee.toLowerCase() === nameLower ||
        (l.userCode && l.userCode.toLowerCase() === codeLower)
    );

    // Bangun breakdown harian tanggal 1 s/d akhir bulan persis seperti Rekap Absensi Bulanan
    const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i" | "L" | "-"> = {};
    const targetAccountObj = accounts.find(
      (a) =>
        (a.code && a.code.toLowerCase() === codeLower) ||
        a.name.toLowerCase() === nameLower
    );
    const targetOffDates = resolveUserOffDatesForMonth(
      weeklyOff,
      targetAccountObj || {
        code: targetPerson.userCode,
        name: targetPerson.fullName,
        role: targetPerson.role,
      },
      currentYear,
      currentMonthIdx,
      daysInCurrentMonth
    );

    for (let d = 1; d <= daysInCurrentMonth; d++) {
      const dayIso = `${currentYearMonth}-${String(d).padStart(2, "0")}`;
      const isHol = Boolean(getHolidayForDate(dayIso, targetPerson.area, holidays));
      if (isHol) {
        days[d] = "L";
      } else if (targetOffDates.has(d)) {
        days[d] = "OFF";
      } else {
        days[d] = "-";
      }
    }

    const cancelledDates = getCancelledLeaveDatesForUser(
      targetPerson.fullName,
      targetPerson.userCode,
      leaves
    );
    const skdDatesMap = getUserSkdDatesMap(
      targetPerson.fullName,
      targetPerson.userCode,
      leaves
    );

    myMonthlyLogs.forEach((l) => {
      const dNum = Number((l.workDate || "").split("-")[2]);
      if (dNum >= 1 && dNum <= daysInCurrentMonth) days[dNum] = "1";
    });

    myLeaves
      .filter((l) => l.status === "Final Approved" || l.status === "Approved")
      .forEach((l) => {
        if (l.type === "annual_leave") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix) || cancelledDates.has(iso)) return;
            if (skdDatesMap.has(iso)) return;
            if (getHolidayForDate(iso, targetPerson.area, holidays)) return;
            const d = Number(iso.split("-")[2]);
            if (targetOffDates.has(d)) return;
            if (d >= 1 && d <= daysInCurrentMonth) days[d] = "C";
          });
        } else if (l.type === "sick") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix)) return;
            if (getHolidayForDate(iso, targetPerson.area, holidays)) return;
            const d = Number(iso.split("-")[2]);
            if (targetOffDates.has(d)) return;
            if (d >= 1 && d <= daysInCurrentMonth) days[d] = "SKD";
          });
        } else if (l.type === "adjustment") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix)) return;
            if (getHolidayForDate(iso, targetPerson.area, holidays)) return;
            const d = Number(iso.split("-")[2]);
            if (targetOffDates.has(d)) return;
            if (d >= 1 && d <= daysInCurrentMonth) days[d] = "1";
          });
        } else if (l.type === "off_swap") {
          if (
            l.swapOriginalDate?.startsWith(monthPrefix) &&
            !getHolidayForDate(l.swapOriginalDate, targetPerson.area, holidays)
          ) {
            const origD = Number(l.swapOriginalDate.split("-")[2]);
            if (origD >= 1 && origD <= daysInCurrentMonth) days[origD] = "1";
          }
          if (
            l.swapTargetDate?.startsWith(monthPrefix) &&
            !getHolidayForDate(l.swapTargetDate, targetPerson.area, holidays)
          ) {
            const targetD = Number(l.swapTargetDate.split("-")[2]);
            if (targetD >= 1 && targetD <= daysInCurrentMonth) days[targetD] = "OFF";
          }
        }
      });

    // Klasifikasi tanggal relatif terhadap HARI INI (hari ini & mendatang BELUM dihitung alpa/belum absen)
    const dailyBreakdown: PersonalDailyCell[] = [];
    let hkTotal = 0;
    let cutiMonthCount = 0;
    let skdMonthCount = 0;
    let offMonthCount = 0;
    let holidayMonthCount = 0;
    let targetWorkdaysMonth = 0;
    let targetWorkdaysElapsed = 0;
    let missingWorkdaysElapsed = 0;
    let remainingWorkdaysMonth = 0;

    for (let d = 1; d <= daysInCurrentMonth; d++) {
      const iso = `${currentYearMonth}-${String(d).padStart(2, "0")}`;
      const code = days[d];
      const timing: PersonalDailyCell["timing"] =
        iso < localTodayIso ? "past" : iso === localTodayIso ? "today" : "future";

      const hol = getHolidayForDate(iso, targetPerson.area, holidays);
      let label = "Hari Kerja";
      if (code === "1") {
        hkTotal += 1;
        label = "Hadir / Masuk (HK)";
      } else if (code === "C") {
        cutiMonthCount += 1;
        label = "Cuti Tahunan";
      } else if (code === "SKD") {
        skdMonthCount += 1;
        label = "Izin Sakit (SKD)";
      } else if (code === "OFF") {
        offMonthCount += 1;
        label = "Libur Mingguan (OFF)";
      } else if (code === "L") {
        holidayMonthCount += 1;
        label = hol ? `Hari Libur: ${hol.name}` : "Hari Libur Nasional/Area";
      } else if (timing === "past") {
        label = "Belum Absen (Sudah Lewat)";
      } else if (timing === "today") {
        label = "Hari Ini (Belum Dihitung)";
      } else {
        label = "Belum Berjalan (Mendatang)";
      }

      const isScheduledWorkday = code !== "L" && code !== "OFF";
      if (isScheduledWorkday) {
        targetWorkdaysMonth += 1;
        if (timing === "past") {
          targetWorkdaysElapsed += 1;
          if (code === "-") {
            missingWorkdaysElapsed += 1;
          }
        } else if (code === "-") {
          remainingWorkdaysMonth += 1;
        }
      }

      dailyBreakdown.push({ day: d, iso, code, timing, label });
    }

    const leaveBal = computeLeaveBalance(targetPerson.fullName, targetPerson.userCode, leaves);

    // SKP terkait sesuai role:
    // - FC / KAM / Admin: semua SKP coverage
    // - Salesman: SKP PIC salesman ybs
    // - TS: SKP PIC TS ybs
    // - MD / MDPS: SKP di area kota penugasan ybs (atau yang terkait langsung)
    const mySkps = skps.filter((s) => {
      if (targetPerson.role === "FC" || targetPerson.role === "KAM" || targetPerson.role === "ALL") {
        return true;
      }
      if (
        s.salesman.toLowerCase() === nameLower ||
        (s.salesmanCode && s.salesmanCode.toLowerCase() === codeLower) ||
        s.ts.toLowerCase() === nameLower ||
        (s.tsCode && s.tsCode.toLowerCase() === codeLower)
      ) {
        return true;
      }
      if (
        (targetPerson.role === "MD" || targetPerson.role === "MDPS") &&
        areaLower &&
        s.city.trim().toLowerCase() === areaLower
      ) {
        return true;
      }
      return false;
    });

    const skpJalanCount = mySkps.filter((s) => s.status === "Program Jalan").length;
    const skpTidakJalanCount = mySkps.filter((s) => s.status === "Program Tidak Jalan").length;
    const skpClaimedCount = mySkps.filter((s) => s.claimStatus === "Sudah").length;

    const myExpenses = expenses.filter(
      (e) =>
        e.employee.toLowerCase() === nameLower ||
        (e.userCode && e.userCode.toLowerCase() === codeLower)
    );

    const myViolations = violations.filter(
      (v) =>
        v.employee.toLowerCase() === nameLower ||
        (v.userCode && v.userCode.toLowerCase() === codeLower)
    );

    const hkProgressPct =
      targetWorkdaysMonth > 0 ? Math.min(100, Math.round((hkTotal / targetWorkdaysMonth) * 100)) : 0;

    return {
      myAttendance,
      myMonthlyLogs,
      dailyBreakdown,
      hkTotal,
      targetWorkdaysMonth,
      targetWorkdaysElapsed,
      missingWorkdaysElapsed,
      remainingWorkdaysMonth,
      hkProgressPct,
      cutiMonthCount,
      skdMonthCount,
      offMonthCount,
      holidayMonthCount,
      myLeaves,
      leaveBal,
      mySkps,
      skpJalanCount,
      skpTidakJalanCount,
      skpClaimedCount,
      myExpenses,
      myViolations,
    };
  }, [
    targetPerson,
    attendance,
    monthlyAttendanceLogs,
    accounts,
    weeklyOff,
    holidays,
    leaves,
    skps,
    expenses,
    violations,
    currentYearMonth,
    currentYear,
    currentMonthIdx,
    daysInCurrentMonth,
    localTodayIso,
    policyVersion,
  ]);

  const handleOpenDayDetail = useCallback(
    (cell: PersonalDailyCell) => {
      const iso = cell.iso;
      const dateObj = new Date(`${iso}T00:00:00`);
      const dayName = Number.isNaN(dateObj.getTime()) ? "" : DAY_NAMES_ID[dateObj.getDay()];
      const formattedDate = `${dayName ? `${dayName}, ` : ""}${cell.day} ${currentMonthLabel} ${currentYear}`;
      const holiday = getHolidayForDate(iso, targetPerson.area, holidays);

      const rawLogs = personalData.myMonthlyLogs.filter((l) => l.workDate === iso);
      const logs = [...rawLogs].sort((a, b) => {
        const supA = isSupersededByAdjustment(a, rawLogs) ? 1 : 0;
        const supB = isSupersededByAdjustment(b, rawLogs) ? 1 : 0;
        if (supA !== supB) return supA - supB;
        return compareAttendanceDesc(a, b);
      });

      const dayLeaves = personalData.myLeaves.filter((l) => {
        if (l.type === "off_swap") {
          return l.swapOriginalDate === iso || l.swapTargetDate === iso;
        }
        return enumerateDateRange(l.startDate, l.endDate).includes(iso);
      });

      const dayExpenses = personalData.myExpenses.filter((e) => e.date === iso);
      const dayViolations = personalData.myViolations.filter((v) => v.date === iso);
      const activeSkps = personalData.mySkps.filter(
        (s) => Boolean(s.periodStart && s.periodEnd && iso >= s.periodStart && iso <= s.periodEnd)
      );

      setDayDetailPhotos({});
      setSelectedDayDetail({
        cell,
        formattedDate,
        holiday,
        logs,
        leaves: dayLeaves,
        expenses: dayExpenses,
        violations: dayViolations,
        activeSkps,
      });

      logs.forEach((log) => {
        if (!log.selfiePath) return;
        const path = log.selfiePath;
        if (path.startsWith("data:") || path.startsWith("http") || path.startsWith("blob:")) {
          setDayDetailPhotos((prev) => ({ ...prev, [path]: path }));
          return;
        }
        void Promise.all([getSelfieLocally(path), getMediaLocally(path)]).then(([sUrl, mUrl]) => {
          const resolved = sUrl || mUrl;
          if (resolved) {
            setDayDetailPhotos((prev) => ({ ...prev, [path]: resolved }));
          }
        });
      });
    },
    [currentMonthLabel, currentYear, targetPerson.area, holidays, personalData]
  );

  const handleDayChipClick = useCallback((day: number) => {
    setRangeStartDay((prevStart) => {
      if (prevStart === null) {
        setRangeEndDay(day);
        return day;
      }
      if (rangeEndDay === prevStart) {
        if (day === prevStart) {
          setRangeEndDay(null);
          return null;
        }
        const minD = Math.min(prevStart, day);
        const maxD = Math.max(prevStart, day);
        setRangeEndDay(maxD);
        return minD;
      }
      // Jika sudah dalam mode rentang multi-hari, klik baru memulai pilihan baru dari tanggal tsb
      setRangeEndDay(day);
      return day;
    });
  }, [rangeEndDay]);

  const handleSelectAllDays = useCallback(() => {
    setRangeStartDay(null);
    setRangeEndDay(null);
  }, []);

  const filteredPersonal = useMemo(() => {
    const hasFilter = rangeStartDay !== null && rangeEndDay !== null;
    const startDay = hasFilter ? Math.min(rangeStartDay, rangeEndDay) : 1;
    const endDay = hasFilter ? Math.max(rangeStartDay, rangeEndDay) : daysInCurrentMonth;
    const startIso = `${currentYearMonth}-${String(startDay).padStart(2, "0")}`;
    const endIso = `${currentYearMonth}-${String(endDay).padStart(2, "0")}`;

    const scopedCells = hasFilter
      ? personalData.dailyBreakdown.filter((c) => c.day >= startDay && c.day <= endDay)
      : personalData.dailyBreakdown;

    let hkTotal = 0;
    let cutiMonthCount = 0;
    let skdMonthCount = 0;
    let offMonthCount = 0;
    let holidayMonthCount = 0;
    let targetWorkdaysMonth = 0;
    let targetWorkdaysElapsed = 0;
    let missingWorkdaysElapsed = 0;
    let remainingWorkdaysMonth = 0;

    scopedCells.forEach((c) => {
      if (c.code === "1") hkTotal += 1;
      else if (c.code === "C") cutiMonthCount += 1;
      else if (c.code === "SKD") skdMonthCount += 1;
      else if (c.code === "OFF") offMonthCount += 1;
      else if (c.code === "L") holidayMonthCount += 1;

      const isScheduledWorkday = c.code !== "L" && c.code !== "OFF";
      if (isScheduledWorkday) {
        targetWorkdaysMonth += 1;
        if (c.timing === "past") {
          targetWorkdaysElapsed += 1;
          if (c.code === "-") missingWorkdaysElapsed += 1;
        } else if (c.code === "-") {
          remainingWorkdaysMonth += 1;
        }
      }
    });

    const hkProgressPct =
      targetWorkdaysMonth > 0 ? Math.min(100, Math.round((hkTotal / targetWorkdaysMonth) * 100)) : 0;

    const logs = (
      hasFilter
        ? personalData.myMonthlyLogs.filter(
            (l) => Boolean(l.workDate && l.workDate >= startIso && l.workDate <= endIso)
          )
        : personalData.myMonthlyLogs
    )
      .slice()
      .sort(compareAttendanceDesc);

    const leavesScoped = hasFilter
      ? personalData.myLeaves.filter((lv) => {
          if (lv.type === "off_swap") {
            return Boolean(
              (lv.swapOriginalDate && lv.swapOriginalDate >= startIso && lv.swapOriginalDate <= endIso) ||
                (lv.swapTargetDate && lv.swapTargetDate >= startIso && lv.swapTargetDate <= endIso)
            );
          }
          const dates = enumerateDateRange(lv.startDate, lv.endDate);
          return dates.some((iso) => iso >= startIso && iso <= endIso);
        })
      : personalData.myLeaves;

    const skpsScoped = hasFilter
      ? personalData.mySkps.filter(
          (s) =>
            Boolean(
              s.periodStart &&
                s.periodEnd &&
                s.periodStart <= endIso &&
                s.periodEnd >= startIso
            )
        )
      : personalData.mySkps;

    const expensesScoped = hasFilter
      ? personalData.myExpenses.filter((e) => e.date >= startIso && e.date <= endIso)
      : personalData.myExpenses;

    const violationsScoped = hasFilter
      ? personalData.myViolations.filter((v) => v.date >= startIso && v.date <= endIso)
      : personalData.myViolations;

    const periodDisplayLabel = !hasFilter
      ? `${currentMonthLabel} ${currentYear}`
      : startDay === endDay
      ? `${startDay} ${currentMonthLabel} ${currentYear}`
      : `${startDay} - ${endDay} ${currentMonthLabel} ${currentYear}`;

    const daySpanCount = endDay - startDay + 1;

    return {
      hasFilter,
      startDay,
      endDay,
      startIso,
      endIso,
      daySpanCount,
      periodDisplayLabel,
      scopedCells,
      hkTotal,
      targetWorkdaysMonth,
      targetWorkdaysElapsed,
      missingWorkdaysElapsed,
      remainingWorkdaysMonth,
      hkProgressPct,
      cutiMonthCount,
      skdMonthCount,
      offMonthCount,
      holidayMonthCount,
      logs,
      leaves: leavesScoped,
      skps: skpsScoped,
      skpJalanCount: skpsScoped.filter((s) => s.status === "Program Jalan").length,
      skpTidakJalanCount: skpsScoped.filter((s) => s.status === "Program Tidak Jalan").length,
      skpClaimedCount: skpsScoped.filter((s) => s.claimStatus === "Sudah").length,
      expenses: expensesScoped,
      violations: violationsScoped,
    };
  }, [
    rangeStartDay,
    rangeEndDay,
    daysInCurrentMonth,
    currentYearMonth,
    currentMonthLabel,
    currentYear,
    personalData,
  ]);

  const exportPayload = {
    employeeName: targetPerson.fullName,
    userCode: targetPerson.userCode,
    role: targetPerson.role,
    area: targetPerson.area,
    periodLabel: filteredPersonal.periodDisplayLabel,
    attendanceCount: personalData.myAttendance.length,
    hkTotal: filteredPersonal.hkTotal,
    targetWorkdaysMonth: filteredPersonal.targetWorkdaysMonth,
    targetWorkdaysElapsed: filteredPersonal.targetWorkdaysElapsed,
    missingWorkdaysElapsed: filteredPersonal.missingWorkdaysElapsed,
    remainingWorkdaysMonth: filteredPersonal.remainingWorkdaysMonth,
    holidayMonthCount: filteredPersonal.holidayMonthCount,
    cutiMonthCount: filteredPersonal.cutiMonthCount,
    skdMonthCount: filteredPersonal.skdMonthCount,
    offMonthCount: filteredPersonal.offMonthCount,
    dailyBreakdown: filteredPersonal.scopedCells,
    monthlyAttendanceLogs: filteredPersonal.logs,
    leaveRemaining: personalData.leaveBal.remaining,
    leaveUsed: personalData.leaveBal.usedThisYear,
    leaves: filteredPersonal.leaves,
    skps: filteredPersonal.skps,
    expenses: filteredPersonal.expenses,
    violations: filteredPersonal.violations,
  };

  const exportAreaOptions = useMemo(() => {
    const activeAreas = accounts
      .filter((a) => a.level !== "master")
      .map((a) => a.area)
      .filter(Boolean);
    return getAreaOptions(activeAreas);
  }, [accounts]);

  const exportEmployeeOptions = useMemo(() => {
    const areaLowerSet = new Set(exportAreas.map((a) => a.trim().toLowerCase()));
    const myKey = account.code || account.username || account.id;
    return accounts
      .filter((a) => a.level !== "master")
      .filter(
        (a) =>
          areaLowerSet.size === 0 ||
          areaLowerSet.has((a.area || "").trim().toLowerCase())
      )
      .sort((a, b) => {
        const aIsMe = (a.code || a.username || a.id) === myKey ? 0 : 1;
        const bIsMe = (b.code || b.username || b.id) === myKey ? 0 : 1;
        if (aIsMe !== bIsMe) return aIsMe - bIsMe;
        return a.name.localeCompare(b.name);
      });
  }, [accounts, exportAreas, account]);

  // Jika daftar area berubah, bersihkan pilihan karyawan yang tidak masuk area terpilih
  useEffect(() => {
    if (exportAreas.length === 0 || exportEmployees.length === 0) return;
    const validKeySet = new Set(
      exportEmployeeOptions.map((m) => m.code || m.username || m.id)
    );
    setExportEmployees((prev) => {
      const next = prev.filter((k) => validKeySet.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [exportAreas, exportEmployeeOptions, exportEmployees.length]);

  // Aturan cakupan Export Bulanan & ZIP:
  // - Non-FC (MD, MDPS, Salesman, TS, KAM): HANYA boleh mendownload data & dokumen milik sendiri
  // - FC & Administrator: bisa pilih Multiple Area & Multiple Karyawan (termasuk nama sendiri)
  const scopedExportData = useMemo(() => {
    const myKey = account.code || account.username || account.id;

    // 1. Non-FC terkunci ke data sendiri, atau FC/Admin memilih 1+ karyawan tertentu
    if (!isFcOrAdmin || exportEmployees.length > 0) {
      const chosenAccounts = !isFcOrAdmin
        ? [account]
        : accounts.filter((a) =>
            exportEmployees.includes(a.code || a.username || a.id)
          );

      const effectiveAccounts = chosenAccounts.length > 0 ? chosenAccounts : [account];
      const nameSet = new Set(effectiveAccounts.map((a) => a.name.toLowerCase()));
      const codeSet = new Set(
        effectiveAccounts.map((a) => (a.code || a.username || a.id).toLowerCase())
      );
      const mdAreaSet = new Set(
        effectiveAccounts
          .filter((a) => a.role === "MD" || a.role === "MDPS")
          .map((a) => (a.area || "").trim().toLowerCase())
          .filter(Boolean)
      );
      const includesFcSelf = effectiveAccounts.some(
        (a) =>
          a.role === "FC" &&
          (a.code || a.username || a.id).toLowerCase() === myKey.toLowerCase()
      );

      const filteredRecords = liveMonthlyRecords.filter(
        (r) =>
          (r.masterHff && nameSet.has(r.masterHff.toLowerCase())) ||
          nameSet.has(r.name.toLowerCase())
      );

      const filteredLogs = monthlyAttendanceLogs.filter(
        (l) =>
          (l.userCode && codeSet.has(l.userCode.toLowerCase())) ||
          nameSet.has(l.name.toLowerCase())
      );

      const filteredLeaves = leaves.filter(
        (lv) =>
          (lv.userCode && codeSet.has(lv.userCode.toLowerCase())) ||
          nameSet.has(lv.employee.toLowerCase())
      );

      const filteredSkps = skps.filter((s) => {
        if (
          nameSet.has(s.salesman.toLowerCase()) ||
          (s.salesmanCode && codeSet.has(s.salesmanCode.toLowerCase())) ||
          nameSet.has(s.ts.toLowerCase()) ||
          (s.tsCode && codeSet.has(s.tsCode.toLowerCase()))
        ) {
          return true;
        }
        if (mdAreaSet.has((s.city || "").trim().toLowerCase())) {
          return true;
        }
        if (includesFcSelf) {
          return true;
        }
        return false;
      });

      const filteredExpenses = expenses.filter(
        (e) =>
          (e.userCode && codeSet.has(e.userCode.toLowerCase())) ||
          nameSet.has(e.employee.toLowerCase())
      );

      const distinctAreas = Array.from(
        new Set(effectiveAccounts.map((a) => a.area).filter(Boolean))
      );
      const areaParam =
        exportAreas.length > 0
          ? exportAreas.join(", ")
          : distinctAreas.length === 1
          ? distinctAreas[0]
          : "ALL";

      const scopeLabel =
        effectiveAccounts.length === 1
          ? `${effectiveAccounts[0].name} (${effectiveAccounts[0].role} • ${effectiveAccounts[0].area})`
          : `${effectiveAccounts.length} Karyawan Dipilih (${effectiveAccounts
              .slice(0, 2)
              .map((a) => a.name)
              .join(", ")}${effectiveAccounts.length > 2 ? `, +${effectiveAccounts.length - 2}` : ""})`;

      return {
        scopeMode: "PERSON" as const,
        areaParam,
        scopeLabel,
        records: filteredRecords,
        attendanceLogs: filteredLogs,
        leaves: filteredLeaves,
        skps: filteredSkps,
        expenses: filteredExpenses,
      };
    }

    // 2. Semua Area & Semua Karyawan (FC/Admin)
    if (exportAreas.length === 0) {
      return {
        scopeMode: "ALL" as const,
        areaParam: "ALL",
        scopeLabel: "Semua Area • Semua Karyawan",
        records: liveMonthlyRecords,
        attendanceLogs: monthlyAttendanceLogs,
        leaves,
        skps,
        expenses,
      };
    }

    // 3. Multiple / Single Area Tertentu (FC/Admin) -> semua karyawan pada area terpilih
    const areaLowerSet = new Set(exportAreas.map((a) => a.trim().toLowerCase()));
    const filteredRecords = liveMonthlyRecords.filter((r) =>
      areaLowerSet.has((r.area || "").trim().toLowerCase())
    );
    const areaNameSet = new Set(
      accounts
        .filter((a) => areaLowerSet.has((a.area || "").trim().toLowerCase()))
        .map((a) => a.name.toLowerCase())
    );
    const filteredLogs = monthlyAttendanceLogs.filter(
      (l) =>
        areaLowerSet.has((l.area || "").trim().toLowerCase()) ||
        areaNameSet.has((l.name || "").toLowerCase())
    );
    const filteredLeaves = leaves.filter(
      (lv) =>
        areaLowerSet.has((lv.area || "").trim().toLowerCase()) ||
        areaNameSet.has((lv.employee || "").toLowerCase())
    );
    const filteredSkps = skps.filter((s) =>
      areaLowerSet.has((s.city || "").trim().toLowerCase())
    );
    const filteredExpenses = expenses.filter(
      (e) =>
        areaLowerSet.has((e.area || "").trim().toLowerCase()) ||
        areaNameSet.has((e.employee || "").toLowerCase())
    );

    const joinedAreas = exportAreas.join(", ");
    return {
      scopeMode: "AREA" as const,
      areaParam: joinedAreas,
      scopeLabel: `Area ${joinedAreas} • Semua Karyawan`,
      records: filteredRecords,
      attendanceLogs: filteredLogs,
      leaves: filteredLeaves,
      skps: filteredSkps,
      expenses: filteredExpenses,
    };
  }, [
    isFcOrAdmin,
    exportAreas,
    exportEmployees,
    account,
    accounts,
    liveMonthlyRecords,
    monthlyAttendanceLogs,
    leaves,
    skps,
    expenses,
  ]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">OPERASIONAL • REPORT PER ORANG & EXPORT</span>
          <h1 className="module-title">Reports & Rekap Terpadu</h1>
          <p className="module-desc">
            Rekap personal lengkap per user (Absensi, Saldo Cuti, SKD, SKP, Klaim, Pelanggaran) serta paket export Excel, PDF, & ZIP.
          </p>
        </div>

        <div className="role-tabs-segmented">
          <button className={tab === "personal" ? "active" : ""} onClick={() => setTab("personal")}>
            Report Per Orang
          </button>
          <button className={tab === "exports" ? "active" : ""} onClick={() => setTab("exports")}>
            Export Bulanan & ZIP
          </button>
        </div>
      </div>

      {tab === "personal" ? (
        <>
          <div className="table-controls-bar">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <User size={16} className="text-blue" />
              <strong>Subjek Laporan:</strong>
              {canInspectOthers ? (
                <div style={{ minWidth: 270, flex: "0 1 320px" }}>
                  <SearchableSelect
                    compact
                    value={selectedUserCode}
                    onChange={setSelectedUserCode}
                    placeholder="Cari nama / area manpower..."
                    options={accounts.map((m) => {
                      const key = m.code || m.username || m.id;
                      return {
                        value: key,
                        label: m.name,
                        sublabel: m.area,
                        badge: m.role,
                      };
                    })}
                  />
                </div>
              ) : (
                <span>
                  {targetPerson.fullName} ({targetPerson.role} • {targetPerson.area})
                </span>
              )}
            </div>

            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="month"
                className="select-pill-compact"
                value={selectedPeriod}
                onChange={(e) => {
                  if (e.target.value) setSelectedPeriod(e.target.value);
                }}
                aria-label="Pilih bulan laporan personal"
              />
              <button
                className="btn-soft-action"
                onClick={() => {
                  exportPersonalReportExcel(exportPayload);
                  onToast(`Excel Report Personal ${targetPerson.fullName} berhasil didownload!`);
                }}
              >
                <FileSpreadsheet size={15} /> Export Excel Personal
              </button>
              <button
                className="btn-primary-action"
                onClick={() => {
                  exportPersonalReportPdf(exportPayload);
                  onToast(`PDF Report Personal ${targetPerson.fullName} berhasil didownload!`);
                }}
              >
                <Download size={15} /> Export PDF Personal
              </button>
            </div>
          </div>

          {/* Personal Summary KPI */}
          <section className="triad-summary-bar">
            <div>
              <strong>
                {filteredPersonal.hkTotal} / {filteredPersonal.targetWorkdaysMonth} HK
              </strong>
              <span>
                Target berjalan s/d kemarin: {filteredPersonal.targetWorkdaysElapsed} HK •{" "}
                {filteredPersonal.hasFilter
                  ? `Filter: ${filteredPersonal.periodDisplayLabel}`
                  : "Hari ini & mendatang belum dihitung"}
              </span>
            </div>
            <div>
              <strong>{personalData.leaveBal.remaining} Hari</strong>
              <span>
                Sisa Saldo Cuti (Terpakai thn ini: {personalData.leaveBal.usedThisYear} hr •{" "}
                {filteredPersonal.hasFilter ? "Rentang" : "Bln ini"}: Cuti {filteredPersonal.cutiMonthCount}, SKD {filteredPersonal.skdMonthCount})
              </span>
            </div>
            <div>
              <strong>{filteredPersonal.skps.length} SKP</strong>
              <span>
                Jalan: {filteredPersonal.skpJalanCount} • Tidak Jalan: {filteredPersonal.skpTidakJalanCount} • Klaim: {filteredPersonal.skpClaimedCount}
              </span>
            </div>
            <div>
              <strong>
                {currency.format(filteredPersonal.expenses.reduce((s, e) => s + e.amount, 0))}
              </strong>
              <span>Total Klaim Expenses ({filteredPersonal.violations.length} Pelanggaran)</span>
            </div>
          </section>

          {/* Rekap Absensi Harian Personal (1 - 31) + Filter Tanggal / Rentang */}
          <article className="panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
              <h2 className="panel-title">
                Rekap Absensi Harian - {filteredPersonal.periodDisplayLabel}
              </h2>
              <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12.5 }}>
                Realisasi <strong>{filteredPersonal.hkTotal} HK</strong> dari target{" "}
                <strong>{filteredPersonal.targetWorkdaysMonth} HK</strong>{" "}
                {filteredPersonal.hasFilter ? "pada rentang terpilih" : "sebulan"} ({filteredPersonal.hkProgressPct}%).{" "}
                Tanggal hari ini &amp; tanggal mendatang belum dihitung sebagai belum absen.
              </p>
              <div className="personal-att-pills">
                <span className="p-att-pill green">Hadir: {filteredPersonal.hkTotal} hr</span>
                <span className="p-att-pill red">
                  Belum Absen (s/d kemarin): {filteredPersonal.missingWorkdaysElapsed} hr
                </span>
                <span className="p-att-pill blue">Cuti: {filteredPersonal.cutiMonthCount} hr</span>
                <span className="p-att-pill amber">SKD: {filteredPersonal.skdMonthCount} hr</span>
                <span className="p-att-pill gray">OFF: {filteredPersonal.offMonthCount} hr</span>
                <span className="p-att-pill rose">Libur: {filteredPersonal.holidayMonthCount} hr</span>
                <span className="p-att-pill slate">
                  Sisa HK: {filteredPersonal.remainingWorkdaysMonth} hr
                </span>
              </div>
            </div>

            <div className="personal-hk-progress-track" aria-label="Progress Realisasi HK">
              <div
                className="personal-hk-progress-fill"
                style={{ width: `${filteredPersonal.hkProgressPct}%` }}
              />
            </div>

            {/* Bar Kontrol Filter Tanggal / Rentang */}
            <div className="personal-range-toolbar">
              <div className="personal-range-status">
                <Calendar size={14} className="text-blue" />
                {!filteredPersonal.hasFilter ? (
                  <span>
                    Filter: <strong>Semua Tanggal (1 - {daysInCurrentMonth} {currentMonthLabel})</strong>{" "}
                    <span className="muted-text">— klik 1 tanggal untuk filter harian, klik tanggal kedua untuk pilih rentang</span>
                  </span>
                ) : filteredPersonal.startDay === filteredPersonal.endDay ? (
                  <span>
                    Filter Aktif: <strong>{filteredPersonal.periodDisplayLabel}</strong>{" "}
                    <span className="muted-text">— klik tanggal lain untuk buat rentang, atau klik lagi untuk reset</span>
                  </span>
                ) : (
                  <span>
                    Rentang Aktif:{" "}
                    <strong>
                      {filteredPersonal.periodDisplayLabel} ({filteredPersonal.daySpanCount} hari)
                    </strong>{" "}
                    <span className="muted-text">— klik tanggal mana saja untuk mulai rentang baru</span>
                  </span>
                )}
              </div>

              <div className="personal-range-actions">
                {filteredPersonal.hasFilter && filteredPersonal.startDay === filteredPersonal.endDay && (
                  <button
                    type="button"
                    className="personal-range-btn detail"
                    onClick={() => {
                      const targetCell = personalData.dailyBreakdown.find(
                        (c) => c.day === filteredPersonal.startDay
                      );
                      if (targetCell) handleOpenDayDetail(targetCell);
                    }}
                  >
                    Lihat Detail &amp; Foto
                  </button>
                )}
                <button
                  type="button"
                  className={`personal-range-btn ${!filteredPersonal.hasFilter ? "active" : ""}`}
                  onClick={handleSelectAllDays}
                >
                  Pilih Semua
                </button>
              </div>
            </div>

            <div
              className="personal-calendar-strip"
              onMouseLeave={() => setHoverDay(null)}
            >
              {personalData.dailyBreakdown.map((cell) => {
                const stateClass =
                  cell.code === "1"
                    ? "st-hadir"
                    : cell.code === "C"
                    ? "st-cuti"
                    : cell.code === "SKD"
                    ? "st-skd"
                    : cell.code === "OFF"
                    ? "st-off"
                    : cell.code === "L"
                    ? "st-libur"
                    : cell.timing === "past"
                    ? "st-missing"
                    : cell.timing === "today"
                    ? "st-today"
                    : "st-future";
                const displayCode =
                  cell.code === "-" && cell.timing === "past" ? "!" : cell.code;

                // Mode preview hover saat baru klik 1 tanggal dan mengarahkan kursor ke tanggal ke-2
                const isPickingSecond =
                  filteredPersonal.hasFilter &&
                  filteredPersonal.startDay === filteredPersonal.endDay &&
                  hoverDay !== null &&
                  hoverDay !== filteredPersonal.startDay;

                const visualStart = isPickingSecond
                  ? Math.min(filteredPersonal.startDay, hoverDay as number)
                  : filteredPersonal.startDay;
                const visualEnd = isPickingSecond
                  ? Math.max(filteredPersonal.startDay, hoverDay as number)
                  : filteredPersonal.endDay;

                const isInVisualRange =
                  filteredPersonal.hasFilter &&
                  cell.day >= visualStart &&
                  cell.day <= visualEnd;
                const isRangeSingle =
                  filteredPersonal.hasFilter && visualStart === visualEnd && cell.day === visualStart;
                const isRangeStart =
                  filteredPersonal.hasFilter && visualStart !== visualEnd && cell.day === visualStart;
                const isRangeEnd =
                  filteredPersonal.hasFilter && visualStart !== visualEnd && cell.day === visualEnd;
                const isRangeMid =
                  filteredPersonal.hasFilter &&
                  visualStart !== visualEnd &&
                  cell.day > visualStart &&
                  cell.day < visualEnd;
                const isOutsideRange = filteredPersonal.hasFilter && !isInVisualRange;

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => handleDayChipClick(cell.day)}
                    onMouseEnter={() => setHoverDay(cell.day)}
                    className={`personal-day-chip clickable ${stateClass} ${
                      cell.timing === "today" ? "is-today" : ""
                    } ${isInVisualRange ? "in-range" : ""} ${
                      isRangeSingle ? "range-single" : ""
                    } ${isRangeStart ? "range-start" : ""} ${
                      isRangeEnd ? "range-end" : ""
                    } ${isRangeMid ? "range-mid" : ""} ${
                      isPickingSecond && isInVisualRange ? "is-preview" : ""
                    } ${isOutsideRange ? "outside-range" : ""}`}
                    title={`${cell.iso} (${cell.label}) — Klik untuk filter tanggal / pilih rentang`}
                  >
                    <span className="p-day-num">{cell.day}</span>
                    <strong className="p-day-code">{displayCode}</strong>
                  </button>
                );
              })}
            </div>

            <div className="personal-calendar-legend">
              <span><strong>1</strong> Hadir (HK)</span>
              <span><strong>!</strong> Belum Absen (s/d kemarin)</span>
              <span><strong>C</strong> Cuti</span>
              <span><strong>SKD</strong> Sakit</span>
              <span><strong>OFF</strong> Libur Mingguan</span>
              <span><strong>L</strong> Hari Libur</span>
              <span><strong>-</strong> Hari ini / Mendatang (belum dihitung)</span>
            </div>

            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f2952", marginBottom: 6 }}>
                Log Presensi Check-In ({filteredPersonal.logs.length} catatan • {filteredPersonal.periodDisplayLabel})
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Tanggal</th>
                      <th>Jam Check-In</th>
                      <th>Status</th>
                      <th>Area</th>
                      <th>Catatan</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPersonal.logs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="muted-text">
                          Tidak ada log presensi check-in pada {filteredPersonal.periodDisplayLabel}.
                        </td>
                      </tr>
                    ) : (
                      filteredPersonal.logs.map((log, i) => {
                        const dayNum = Number((log.workDate || "").split("-")[2]);
                        const dayCell = personalData.dailyBreakdown.find((c) => c.day === dayNum);
                        return (
                          <tr key={`${log.id || log.workDate}-${i}`}>
                            <td><strong>{log.workDate || "-"}</strong></td>
                            <td>{log.checkInFull || log.checkIn} WIB</td>
                            <td><StatusBadge status={log.status} /></td>
                            <td>{log.area}</td>
                            <td className="muted-text">{log.note || "-"}</td>
                            <td>
                              {dayCell ? (
                                <button
                                  type="button"
                                  className="personal-range-btn detail"
                                  onClick={() => handleOpenDayDetail(dayCell)}
                                >
                                  Detail
                                </button>
                              ) : (
                                "-"
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </article>

          {/* Status Program SKP Dedicated Panel */}
          <article className="panel" style={{ marginBottom: 16 }}>
            <div className="panel-top-row">
              <div>
                <h2 className="panel-title">Status Program SKP (Jalan / Tidak Jalan, Alasan &amp; Klaim)</h2>
                <p className="muted-text" style={{ margin: "2px 0 0", fontSize: 12 }}>
                  Monitoring status pelaksanaan program SKP, alasan jika tidak jalan, serta status &amp; nominal klaim
                  {filteredPersonal.hasFilter ? ` (${filteredPersonal.periodDisplayLabel})` : ""}.
                </p>
              </div>
              <span className="count-pill">{filteredPersonal.skps.length}</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>No SKP</th>
                    <th>Toko &amp; Program</th>
                    <th>Periode</th>
                    <th>Status Program</th>
                    <th>Alasan Tidak Jalan</th>
                    <th>Status &amp; Nominal Klaim</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPersonal.skps.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted-text">
                        Belum ada program SKP terkait pada {filteredPersonal.periodDisplayLabel}.
                      </td>
                    </tr>
                  ) : (
                    filteredPersonal.skps.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.skpNumber}</strong></td>
                        <td>
                          <strong>{s.store}</strong>
                          <div className="muted-text" style={{ fontSize: 11.5 }}>
                            {s.city} • {s.program} ({s.programType})
                          </div>
                        </td>
                        <td>{s.periodStart} s/d {s.periodEnd}</td>
                        <td><StatusBadge status={s.status} /></td>
                        <td className="muted-text">{s.notRunningReason || "-"}</td>
                        <td>
                          <StatusBadge status={s.claimStatus === "Sudah" ? "Approved" : "Pending"} />
                          <div style={{ fontSize: 11.5, marginTop: 2, fontWeight: 600 }}>
                            {s.claimStatus === "Sudah"
                              ? currency.format(s.claimAmount || 0)
                              : "Belum diklaim"}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </article>

          <div className="dashboard-bottom-dual-grid">
            <article className="panel">
              <div className="panel-top-row">
                <h2 className="panel-title">Riwayat Cuti, SKD, Tukar Off &amp; Adjustment</h2>
                <span className="count-pill">{filteredPersonal.leaves.length}</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Jenis</th>
                      <th>Tanggal</th>
                      <th>Durasi</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPersonal.leaves.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="muted-text">
                          Tidak ada pengajuan izin/cuti pada {filteredPersonal.periodDisplayLabel}.
                        </td>
                      </tr>
                    ) : (
                      filteredPersonal.leaves.map((l) => (
                        <tr key={l.id}>
                          <td><strong>{l.id}</strong></td>
                          <td>{l.typeLabel}</td>
                          <td>{l.dates}</td>
                          <td>{l.days} hr</td>
                          <td><StatusBadge status={l.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="panel">
              <div className="panel-top-row">
                <h2 className="panel-title">Riwayat Klaim Expenses &amp; Pelanggaran</h2>
                <span className="count-pill">
                  {filteredPersonal.expenses.length + filteredPersonal.violations.length}
                </span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Tanggal / Detail</th>
                      <th>Nominal / Tingkat</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPersonal.expenses.map((e) => (
                      <tr key={e.id}>
                        <td><strong>Klaim {e.type}</strong></td>
                        <td>{e.date}</td>
                        <td>{currency.format(e.amount)}</td>
                        <td><StatusBadge status={e.status} /></td>
                      </tr>
                    ))}
                    {filteredPersonal.violations.map((v) => (
                      <tr key={v.id}>
                        <td><strong>Pelanggaran: {v.category}</strong></td>
                        <td>{v.date} — {v.description}</td>
                        <td>{v.severity}</td>
                        <td><StatusBadge status="Warning" /></td>
                      </tr>
                    ))}
                    {filteredPersonal.expenses.length === 0 && filteredPersonal.violations.length === 0 && (
                      <tr>
                        <td colSpan={4} className="muted-text">
                          Tidak ada klaim expenses atau pelanggaran pada {filteredPersonal.periodDisplayLabel}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Filter Cakupan Export: FC/Admin pilih Multiple Area & Multiple Karyawan; Non-FC terkunci ke data sendiri */}
          <div className="table-controls-bar" style={{ flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flex: "1 1 460px" }}>
              <User size={16} className="text-blue" />
              <strong>Filter Export:</strong>
              {isFcOrAdmin ? (
                <>
                  <div style={{ minWidth: 205, flex: "0 1 240px" }}>
                    <SearchableMultiSelect
                      compact
                      icon={<MapPin size={13} />}
                      values={exportAreas}
                      onChange={setExportAreas}
                      allLabel="Semua Area"
                      pluralNoun="Area"
                      ariaLabel="Filter multiple area export"
                      placeholder="Cari & centang area..."
                      options={exportAreaOptions.map((a) => ({ value: a, label: a }))}
                    />
                  </div>
                  <div style={{ minWidth: 240, flex: "0 1 290px" }}>
                    <SearchableMultiSelect
                      compact
                      values={exportEmployees}
                      onChange={setExportEmployees}
                      allLabel={
                        exportAreas.length === 0
                          ? "Semua Karyawan"
                          : `Semua Karyawan (${exportAreas.length} Area)`
                      }
                      pluralNoun="Karyawan"
                      ariaLabel="Pilih multiple karyawan export"
                      placeholder="Cari & centang karyawan..."
                      options={exportEmployeeOptions.map((m) => {
                        const key = m.code || m.username || m.id;
                        const isMe = key === (account.code || account.username || account.id);
                        return {
                          value: key,
                          label: isMe ? `${m.name} (Saya)` : m.name,
                          sublabel: m.area,
                          badge: m.role,
                        };
                      })}
                    />
                  </div>
                  {(exportAreas.length > 0 || exportEmployees.length > 0) && (
                    <button
                      type="button"
                      className="quick-off-pill reset"
                      onClick={() => {
                        setExportAreas([]);
                        setExportEmployees([]);
                      }}
                    >
                      Reset Filter
                    </button>
                  )}
                </>
              ) : (
                <span className="multi-div-locked-badge">
                  Khusus Dokumen &amp; Data Saya: <strong>{account.name}</strong> ({account.role} • {account.area})
                </span>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="month"
                className="select-pill-compact"
                value={selectedPeriod}
                onChange={(e) => {
                  if (e.target.value) setSelectedPeriod(e.target.value);
                }}
                aria-label="Pilih bulan export bulanan"
              />
            </div>

            {isFcOrAdmin && (exportAreas.length > 0 || exportEmployees.length > 0) && (
              <div className="export-selected-chips-row">
                {exportAreas.map((area) => (
                  <span key={`area-${area}`} className="export-filter-chip area">
                    <MapPin size={11} /> {area}
                    <button
                      type="button"
                      onClick={() => setExportAreas((prev) => prev.filter((a) => a !== area))}
                      aria-label={`Hapus filter area ${area}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {exportEmployees.map((empKey) => {
                  const found = accounts.find((a) => (a.code || a.username || a.id) === empKey);
                  if (!found) return null;
                  return (
                    <span key={`emp-${empKey}`} className="export-filter-chip person">
                      <User size={11} /> {found.name} ({found.role})
                      <button
                        type="button"
                        onClick={() =>
                          setExportEmployees((prev) => prev.filter((k) => k !== empKey))
                        }
                        aria-label={`Hapus filter karyawan ${found.name}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Banner Paket Lengkap Semua Report dalam 1 ZIP Berfolder */}
          <article
            className="panel"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 14,
              background: "linear-gradient(135deg, #f0f6ff 0%, #ffffff 100%)",
              border: "1px solid #bfdbfe",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flex: "1 1 360px" }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  background: "#dbeafe",
                  color: "#1d4ed8",
                  display: "grid",
                  placeItems: "center",
                  flexShrink: 0,
                }}
              >
                <FolderTree size={20} />
              </div>
              <div>
                <h3 style={{ margin: "0 0 4px", fontSize: 15, color: "#0f2952" }}>
                  Paket Lengkap Report Bulanan {currentMonthLabel} {currentYear} — {scopedExportData.scopeLabel}
                </h3>
                <p className="muted-text" style={{ margin: 0, fontSize: 12.5 }}>
                  Otomatis dirapikan ke dalam folder:{" "}
                  <strong>01_Absensi_Bulanan/</strong>,{" "}
                  <strong>02_Dokumen_Cuti_dan_SKD/</strong> ({scopedExportData.leaves.length} dok),{" "}
                  <strong>03_Dokumen_SKP/</strong> ({scopedExportData.skps.length} dok), dan{" "}
                  <strong>04_Report_Expenses/</strong> ({scopedExportData.expenses.length} klaim).
                </p>
              </div>
            </div>
            <button
              className="btn-primary-action"
              onClick={async () => {
                await downloadAllMonthlyReportsZip({
                  records: scopedExportData.records,
                  monthLabel: currentMonthLabel,
                  year: currentYear,
                  areaFilter: scopedExportData.areaParam,
                  attendanceDetails: {
                    periodMonth: currentYearMonth,
                    daysCount: daysInCurrentMonth,
                    holidays,
                    attendanceLogs: scopedExportData.attendanceLogs,
                    leaves: scopedExportData.leaves,
                  },
                  leaves: scopedExportData.leaves,
                  skps: scopedExportData.skps,
                  expenses: scopedExportData.expenses,
                  cashAdvance: getCashAdvance(),
                  periodKey: currentYearMonth,
                });
                onToast(
                  `Paket ZIP Lengkap (${scopedExportData.scopeLabel}) ${currentMonthLabel} ${currentYear} berhasil didownload!`
                );
              }}
            >
              <Archive size={15} /> Download Semua Paket (ZIP)
            </button>
          </article>

          <div className="program-cards-grid">
            <article className="panel program-store-card">
              <h3>1. Monthly Attendance Report</h3>
              <p className="muted-text">
                {scopedExportData.scopeMode === "PERSON"
                  ? `Rekap absensi Excel & PDF khusus ${scopedExportData.scopeLabel} bulan ${currentMonthLabel} ${currentYear}.`
                  : `Excel 2 Sheet & PDF terpisah (Manpower FC+MD+MDPS digabung, Salesman tabel sendiri) — ${scopedExportData.scopeLabel} (${scopedExportData.records.length} personil).`}
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn-primary-action"
                  onClick={() => {
                    exportMonthlyAttendanceExcel(
                      scopedExportData.records,
                      currentMonthLabel,
                      currentYear,
                      scopedExportData.areaParam
                    );
                    onToast(`Attendance Excel (${scopedExportData.scopeLabel}) berhasil didownload!`);
                  }}
                >
                  <FileSpreadsheet size={14} /> Excel Absensi
                </button>
                <button
                  className="btn-soft-action"
                  onClick={() => {
                    exportMonthlyAttendancePdf(
                      scopedExportData.records,
                      currentMonthLabel,
                      currentYear,
                      scopedExportData.areaParam,
                      {
                        periodMonth: currentYearMonth,
                        daysCount: daysInCurrentMonth,
                        holidays,
                        attendanceLogs: scopedExportData.attendanceLogs,
                        leaves: scopedExportData.leaves,
                      }
                    );
                    onToast(`Attendance PDF (${scopedExportData.scopeLabel}) berhasil didownload!`);
                  }}
                >
                  <Download size={14} /> PDF Absensi
                </button>
              </div>
            </article>

            <article className="panel program-store-card">
              <h3>2. Export Dokumen Cuti &amp; SKD (ZIP)</h3>
              <p className="muted-text">
                Terorganisir otomatis per folder kategori (<code>01_Cuti_Tahunan/</code>, <code>02_SKD_Sakit/</code>, <code>03_Tukar_Off/</code>, <code>04_Adjustment/</code>, <code>05_Pembatalan/</code>) → folder per nama + rekap Excel &amp; file HO/lampiran ({scopedExportData.leaves.length} dokumen • {scopedExportData.scopeLabel}).
              </p>
              <button
                className="btn-primary-action"
                onClick={async () => {
                  await downloadDocumentsZip(scopedExportData.leaves);
                  onToast(
                    `ZIP ${scopedExportData.leaves.length} dokumen Cuti/SKD (${scopedExportData.scopeLabel}) berhasil didownload!`
                  );
                }}
              >
                <Archive size={14} /> Download ZIP Cuti &amp; SKD
              </button>
            </article>

            <article className="panel program-store-card">
              <h3>3. Kumpulan PDF SKP Otomatis (ZIP)</h3>
              <p className="muted-text">
                Terorganisir otomatis per folder <code>Area_Kota/Jenis_Program/</code> lengkap dengan daftar SKU, TTD TS, dan <code>00_Rekap_Program_SKP.xlsx</code> ({scopedExportData.skps.length} dokumen • {scopedExportData.scopeLabel}).
              </p>
              <button
                className="btn-primary-action"
                onClick={async () => {
                  await downloadSkpZip(scopedExportData.skps);
                  onToast(
                    `ZIP ${scopedExportData.skps.length} dokumen SKP (${scopedExportData.scopeLabel}) berhasil didownload!`
                  );
                }}
              >
                <Archive size={14} /> Download ZIP SKP
              </button>
            </article>

            <article className="panel program-store-card">
              <h3>4. Rekap Expenses GFF Blesscom</h3>
              <p className="muted-text">
                Excel Cash Advance + Balance, serta ZIP berfolder <code>01_Manpower_FC_MD_MDPS/</code> &amp; <code>02_Salesman/</code> → folder per nama + lampiran nota ({scopedExportData.expenses.length} klaim • {scopedExportData.scopeLabel}).
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn-primary-action"
                  onClick={() => {
                    exportExpensesExcel(scopedExportData.expenses, getCashAdvance(), currentYearMonth);
                    onToast(`Excel Expenses (${scopedExportData.scopeLabel}) didownload!`);
                  }}
                >
                  <FileSpreadsheet size={14} /> Excel GFF
                </button>
                <button
                  className="btn-soft-action"
                  onClick={async () => {
                    await downloadExpensesFcZip(scopedExportData.expenses, getCashAdvance(), currentYearMonth);
                    onToast(`ZIP Rekap Expenses (${scopedExportData.scopeLabel}) berhasil didownload!`);
                  }}
                >
                  <Archive size={14} /> ZIP Lengkap
                </button>
              </div>
            </article>
          </div>
        </div>
      )}

      {/* Modal Rincian Harian Saat Tanggal Diklik */}
      {selectedDayDetail && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 2200 }}
          onClick={() => setSelectedDayDetail(null)}
        >
          <div
            className="modal-card rekap-cell-detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header-row">
              <div>
                <h2 style={{ margin: 0 }}>{targetPerson.fullName}</h2>
                <p className="muted-text" style={{ margin: "2px 0 0", fontSize: 12.5 }}>
                  {targetPerson.role} • {targetPerson.area}
                </p>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setSelectedDayDetail(null)}
                aria-label="Tutup detail tanggal"
              >
                <X size={18} />
              </button>
            </div>

            {/* Banner Tanggal & Status */}
            <div className="rcd-date-banner">
              <div className="rcd-date-left">
                <Calendar size={18} className="text-blue" />
                <div>
                  <strong>{selectedDayDetail.formattedDate}</strong>
                  <span>{selectedDayDetail.cell.iso}</span>
                </div>
              </div>
              <span
                className={`p-att-pill ${
                  selectedDayDetail.cell.code === "1"
                    ? "green"
                    : selectedDayDetail.cell.code === "C"
                    ? "blue"
                    : selectedDayDetail.cell.code === "SKD"
                    ? "amber"
                    : selectedDayDetail.cell.code === "OFF"
                    ? "gray"
                    : selectedDayDetail.cell.code === "L"
                    ? "rose"
                    : selectedDayDetail.cell.timing === "past"
                    ? "red"
                    : "slate"
                }`}
              >
                {selectedDayDetail.cell.label}
              </span>
            </div>

            {/* Info Hari Libur Nasional/Area */}
            {selectedDayDetail.holiday && (
              <div className="rcd-section-card holiday">
                <div className="rcd-section-title">
                  <Sparkles size={14} /> Hari Libur Resmi
                </div>
                <p style={{ margin: 0, fontSize: 13 }}>
                  <strong>{selectedDayDetail.holiday.name}</strong> ({selectedDayDetail.holiday.scope}
                  {selectedDayDetail.holiday.areaCode ? `: ${selectedDayDetail.holiday.areaCode}` : ""})
                </p>
              </div>
            )}

            {/* Detail Log Presensi Check-In */}
            {selectedDayDetail.logs.length > 0 && (
              <div className="rcd-section-card">
                <div className="rcd-section-title">
                  <Clock size={14} /> Detail Presensi Check-In ({selectedDayDetail.logs.length}x)
                </div>
                <div className="rcd-log-list">
                  {selectedDayDetail.logs.map((log, idx) => {
                    const photoUrl = log.selfiePath ? dayDetailPhotos[log.selfiePath] : undefined;
                    const isSuperseded = isSupersededByAdjustment(log, selectedDayDetail.logs);
                    const isAdjResult = (log.note || "").includes("[Koreksi Adjustment");
                    const isPdfAttachment =
                      Boolean(photoUrl && photoUrl.startsWith("data:application/pdf")) ||
                      Boolean(log.selfiePath && log.selfiePath.toLowerCase().endsWith(".pdf"));

                    return (
                      <div
                        key={log.id || `${log.workDate}-${idx}`}
                        className={`rcd-log-item ${isSuperseded ? "is-superseded" : ""}`}
                      >
                        <div className="rcd-log-top">
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <strong className="rcd-time">{log.checkInFull || log.checkIn} WIB</strong>
                            <StatusBadge status={log.status} />
                            {isAdjResult && (
                              <span className="adj-badge-pill active">Hasil Adjustment • Aktif</span>
                            )}
                            {isSuperseded && (
                              <span className="adj-badge-pill superseded">Riwayat Asli • Terkoreksi</span>
                            )}
                          </div>
                          {typeof log.latitude === "number" &&
                            typeof log.longitude === "number" &&
                            (log.latitude !== 0 || log.longitude !== 0) && (
                              <a
                                href={`https://www.google.com/maps?q=${log.latitude},${log.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                className="rcd-gps-link"
                              >
                                <MapPin size={12} /> {log.latitude.toFixed(4)}, {log.longitude.toFixed(4)}{" "}
                                <ExternalLink size={11} />
                              </a>
                            )}
                        </div>
                        <div className="rcd-log-meta">
                          <span>Area: <strong>{log.area}</strong></span>
                          {log.note && <span>Catatan: <strong>{log.note}</strong></span>}
                        </div>
                        {photoUrl && (
                          <div className="rcd-selfie-wrap">
                            {isPdfAttachment ? (
                              <button
                                type="button"
                                className="rcd-pdf-pill"
                                onClick={() =>
                                  downloadDataUrlFile(
                                    photoUrl,
                                    `Lampiran_${targetPerson.fullName.replace(/\s+/g, "_")}_${log.workDate || "absensi"}.pdf`
                                  )
                                }
                              >
                                <FileText size={14} /> Lampiran Bukti PDF (Klik Unduh)
                              </button>
                            ) : (
                              <img
                                src={photoUrl}
                                alt={`Bukti ${targetPerson.fullName}`}
                                className="rcd-selfie-img"
                              />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Pengajuan Cuti / SKD / Tukar Off / Adjustment pada tanggal ini */}
            {selectedDayDetail.leaves.length > 0 && (
              <div className="rcd-section-card">
                <div className="rcd-section-title">
                  <FileText size={14} /> Pengajuan Cuti / SKD / Tukar Off / Adjustment ({selectedDayDetail.leaves.length})
                </div>
                <div className="rcd-log-list">
                  {selectedDayDetail.leaves.map((lv) => (
                    <div key={lv.id} className="rcd-log-item">
                      <div className="rcd-log-top">
                        <div>
                          <strong>{lv.id}</strong> • <span className="type-badge-soft">{lv.typeLabel}</span>
                        </div>
                        <StatusBadge status={lv.status} />
                      </div>
                      <div className="rcd-log-meta">
                        <span>Periode: <strong>{lv.dates}</strong> ({lv.days} hari efektif)</span>
                        {lv.reason && <span>Alasan: <strong>{lv.reason}</strong></span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Klaim Expenses pada tanggal ini */}
            {selectedDayDetail.expenses.length > 0 && (
              <div className="rcd-section-card">
                <div className="rcd-section-title">
                  <Receipt size={14} /> Klaim Expenses ({selectedDayDetail.expenses.length})
                </div>
                <div className="rcd-log-list">
                  {selectedDayDetail.expenses.map((ex) => (
                    <div key={ex.id} className="rcd-log-item">
                      <div className="rcd-log-top">
                        <strong>Klaim {ex.type} — {currency.format(ex.amount)}</strong>
                        <StatusBadge status={ex.status} />
                      </div>
                      {ex.notes && (
                        <div className="rcd-log-meta">
                          <span>Catatan: <strong>{ex.notes}</strong></span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Program SKP yang sedang periode berjalan pada tanggal ini */}
            {selectedDayDetail.activeSkps.length > 0 && (
              <div className="rcd-section-card">
                <div className="rcd-section-title">
                  <FileSpreadsheet size={14} /> Program SKP Aktif di Tanggal Ini ({selectedDayDetail.activeSkps.length})
                </div>
                <div className="rcd-log-list">
                  {selectedDayDetail.activeSkps.map((sk) => (
                    <div key={sk.id} className="rcd-log-item">
                      <div className="rcd-log-top">
                        <strong>{sk.skpNumber} — {sk.store}</strong>
                        <StatusBadge status={sk.status} />
                      </div>
                      <div className="rcd-log-meta">
                        <span>Program: <strong>{sk.program} ({sk.programType})</strong></span>
                        <span>Klaim: <strong>{sk.claimStatus === "Sudah" ? `Sudah (${currency.format(sk.claimAmount || 0)})` : "Belum"}</strong></span>
                        {sk.notRunningReason && <span>Alasan Tidak Jalan: <strong>{sk.notRunningReason}</strong></span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Catatan Pelanggaran pada tanggal ini */}
            {selectedDayDetail.violations.length > 0 && (
              <div className="rcd-section-card holiday">
                <div className="rcd-section-title">
                  <AlertTriangle size={14} /> Catatan Pelanggaran ({selectedDayDetail.violations.length})
                </div>
                <div className="rcd-log-list">
                  {selectedDayDetail.violations.map((v) => (
                    <div key={v.id} className="rcd-log-item">
                      <div className="rcd-log-top">
                        <strong>{v.category} ({v.severity})</strong>
                        <StatusBadge status="Warning" />
                      </div>
                      <div className="rcd-log-meta">
                        <span>{v.description}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Jika tidak ada aktivitas apapun pada tanggal tersebut */}
            {selectedDayDetail.logs.length === 0 &&
              selectedDayDetail.leaves.length === 0 &&
              selectedDayDetail.expenses.length === 0 &&
              selectedDayDetail.violations.length === 0 &&
              !selectedDayDetail.holiday && (
                <div className="rcd-empty-state">
                  {selectedDayDetail.cell.code === "OFF"
                    ? "Tanggal ini adalah jadwal Libur Mingguan (OFF) untuk manpower ini."
                    : selectedDayDetail.cell.timing === "today"
                    ? "Tanggal hari ini masih berjalan dan belum dihitung sebagai belum absen."
                    : selectedDayDetail.cell.timing === "future"
                    ? "Tanggal mendatang — belum berjalan dan belum dihitung."
                    : "Belum ada catatan check-in, cuti, SKD, tukar off, atau adjustment pada hari kerja ini."}
                </div>
              )}

            <div className="modal-actions-end" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn-soft-action"
                onClick={() => setSelectedDayDetail(null)}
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
