import {
  Calendar,
  Camera,
  Clock,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  MapPin,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  compareAttendanceDesc,
  fetchMonthlyAttendance,
  fetchTodayAttendance,
  isAdjustmentAttendanceRecord,
  isSupersededByAdjustment,
  type LiveAttendanceItem,
} from "../../lib/attendanceService";
import { fetchAllAccounts } from "../../lib/authService";
import {
  downloadDataUrlFile,
  exportMonthlyAttendanceExcel,
  exportMonthlyAttendancePdf,
} from "../../lib/exportService";
import {
  enumerateDateRange,
  fetchLeaveRequests,
  getCancelledLeaveDatesForUser,
  getUserSkdDatesMap,
} from "../../lib/leaveService";
import {
  fetchHolidays,
  fetchWeeklyOffSchedule,
  getAreaOptions,
  getHolidayForDate,
  resolveUserOffDatesForMonth,
} from "../../lib/masterDataService";
import { getMediaLocally } from "../../lib/mediaStorageService";
import { getSelfieLocally } from "../../lib/selfieStorageService";
import type {
  DemoAccount,
  HolidayItem,
  LeaveRequest,
  MonthlyAttendanceRecord,
  OperationalRole,
  WeeklyOffSchedule,
} from "../../types";
import { SearchableEmployeeSelect, type EmployeeOption } from "../SearchableEmployeeSelect";
import { SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";

const DAY_NAMES_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

interface CellDetailModalData {
  personName: string;
  role: OperationalRole;
  area: string;
  day: number;
  isoDate: string;
  formattedDate: string;
  code: "1" | "OFF" | "C" | "SKD" | "i" | "L" | "-";
  codeLabel: string;
  holiday: HolidayItem | null;
  isScheduledOff: boolean;
  isCancelledLeave: boolean;
  attendanceLogs: LiveAttendanceItem[];
  matchingLeaves: LeaveRequest[];
}

function getCodeMeta(code: CellDetailModalData["code"]): { label: string; tone: string } {
  switch (code) {
    case "1":
      return { label: "Masuk / Hadir", tone: "green" };
    case "OFF":
      return { label: "Libur Mingguan (OFF)", tone: "gray" };
    case "C":
      return { label: "Cuti Tahunan", tone: "blue" };
    case "SKD":
      return { label: "Izin Sakit (SKD)", tone: "yellow" };
    case "i":
      return { label: "Ijin", tone: "purple" };
    case "L":
      return { label: "Hari Libur Nasional / Area", tone: "red" };
    default:
      return { label: "Belum Ada Data", tone: "muted" };
  }
}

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

function getCurrentYearMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function AttendanceRekapPanel({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (msg: string) => void;
}) {
  const isFcOrAdmin = account.level === "master" || account.role === "FC";
  const allManagedDivisions: OperationalRole[] = useMemo(
    () =>
      account.level === "master"
        ? ["FC", "MD", "MDPS", "Salesman", "TS", "KAM"]
        : ["FC", "MD", "MDPS", "Salesman"],
    [account.level]
  );

  // Multiple division filter:
  // - FC: default divisi dia sendiri ["FC"], bisa klik tambah MD / MDPS / Salesman
  // - Administrator: default semua divisi operasional
  // - Role lain (MD, MDPS, Salesman, TS, KAM): terkunci hanya divisinya sendiri
  const [selectedDivisions, setSelectedDivisions] = useState<OperationalRole[]>(() => {
    if (account.level === "master") return ["FC", "MD", "MDPS", "Salesman"];
    if (account.role === "FC") return ["FC"];
    return [account.role];
  });
  const [selectedEmployee, setSelectedEmployee] = useState<string>("ALL");
  const [areaFilter, setAreaFilter] = useState<string>("ALL");

  useEffect(() => {
    if (account.level === "master") {
      setSelectedDivisions(["FC", "MD", "MDPS", "Salesman"]);
    } else if (account.role === "FC") {
      setSelectedDivisions(["FC"]);
    } else {
      setSelectedDivisions([account.role]);
    }
    setSelectedEmployee("ALL");
    setAreaFilter("ALL");
  }, [account.level, account.role]);

  const toggleDivision = (div: OperationalRole) => {
    if (!isFcOrAdmin) return;
    setSelectedDivisions((prev) => {
      if (prev.includes(div)) {
        if (prev.length === 1) return prev; // minimal 1 divisi aktif
        return prev.filter((d) => d !== div);
      }
      return [...prev, div];
    });
    setSelectedEmployee("ALL");
  };

  const selectAllDivisions = () => {
    if (!isFcOrAdmin) return;
    setSelectedDivisions(["FC", "MD", "MDPS", "Salesman"]);
    setSelectedEmployee("ALL");
  };

  const activeDivisions = useMemo<OperationalRole[]>(() => {
    if (!isFcOrAdmin) return [account.role];
    return selectedDivisions.length > 0 ? selectedDivisions : ["FC"];
  }, [isFcOrAdmin, account.role, selectedDivisions]);

  const [periodMonth, setPeriodMonth] = useState<string>(() => getCurrentYearMonth());
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [monthlyLogs, setMonthlyLogs] = useState<LiveAttendanceItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [weeklyOff, setWeeklyOff] = useState<WeeklyOffSchedule | null>(null);
  const [todayCheckins, setTodayCheckins] = useState<Set<string>>(new Set());
  const [cellDetail, setCellDetail] = useState<CellDetailModalData | null>(null);
  const [detailPhotos, setDetailPhotos] = useState<Record<string, string>>({});

  const loadDeps = useCallback(async () => {
    const [accs, mLogs, lv, hol, wOff, att] = await Promise.all([
      fetchAllAccounts(),
      fetchMonthlyAttendance(periodMonth),
      fetchLeaveRequests(),
      fetchHolidays(),
      fetchWeeklyOffSchedule(periodMonth),
      fetchTodayAttendance(),
    ]);
    setAccounts(accs);
    setMonthlyLogs(mLogs);
    setLeaves(lv);
    setHolidays(hol);
    setWeeklyOff(wOff);
    setTodayCheckins(new Set(att.map((a) => (a.userCode || a.name).toLowerCase())));
  }, [periodMonth]);

  useEffect(() => {
    void loadDeps();
    const sync = () => void loadDeps();
    window.addEventListener("fieldforce:data-changed", sync);
    window.addEventListener("fieldforce:attendance-updated", sync);
    return () => {
      window.removeEventListener("fieldforce:data-changed", sync);
      window.removeEventListener("fieldforce:attendance-updated", sync);
    };
  }, [loadDeps]);

  const monthConfig = useMemo(() => {
    const [yearStr, monthStr] = periodMonth.split("-");
    const year = Number(yearStr) || new Date().getFullYear();
    const monthIndex = Math.max(0, Math.min(11, (Number(monthStr) || 1) - 1));
    const daysCount = new Date(year, monthIndex + 1, 0).getDate();
    return {
      label: MONTH_NAMES_ID[monthIndex],
      year,
      monthIndex,
      daysCount,
    };
  }, [periodMonth]);

  // Bangun matrix berdasarkan divisi yang diizinkan:
  // - MD melihat semua MD, MDPS melihat semua MDPS, Salesman melihat semua Salesman, dst.
  // - FC melihat FC + MD + MDPS + Salesman (filter multiple, default FC)
  // - Administrator melihat seluruh divisi operasional
  const allVisibleDivisionRecords = useMemo<MonthlyAttendanceRecord[]>(() => {
    const allowedRoles = isFcOrAdmin
      ? allManagedDivisions
      : ([account.role] as OperationalRole[]);

    const baseAccounts = accounts.filter(
      (a) => a.level !== "master" && allowedRoles.includes(a.role)
    );

    const operationalAccounts = baseAccounts.length > 0 ? baseAccounts : [account];
    const monthPrefix = `${periodMonth}-`;

    return operationalAccounts.map((acc, idx) => {
      const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i" | "-"> = {};
      const userOffDates = resolveUserOffDatesForMonth(
        weeklyOff,
        acc,
        monthConfig.year,
        monthConfig.monthIndex,
        monthConfig.daysCount
      );

      for (let d = 1; d <= monthConfig.daysCount; d++) {
        const dayIso = `${periodMonth}-${String(d).padStart(2, "0")}`;
        const isHol = Boolean(getHolidayForDate(dayIso, acc.area, holidays));
        days[d] = !isHol && userOffDates.has(d) ? "OFF" : "-";
      }

      const accCode = (acc.code || acc.username || acc.id).toLowerCase();
      const accName = acc.name.toLowerCase();
      const cancelledDates = getCancelledLeaveDatesForUser(acc.name, acc.code || acc.username, leaves);
      const skdDatesMap = getUserSkdDatesMap(acc.name, acc.code || acc.username, leaves);

      // 1. Overlay data check-in real dari attendance_records bulan aktif
      const personLogs = monthlyLogs.filter((log) => {
        const logCode = (log.userCode || "").toLowerCase();
        const logName = (log.name || "").toLowerCase();
        return (logCode && logCode === accCode) || (logName && logName === accName);
      });

      personLogs.forEach((log) => {
        if (!log.workDate?.startsWith(monthPrefix)) return;
        const dayNum = Number(log.workDate.split("-")[2]);
        if (dayNum < 1 || dayNum > monthConfig.daysCount) return;
        const raw = (log.rawStatus || log.status || "").toLowerCase();
        if (raw === "off") days[dayNum] = "OFF";
        else if (raw === "leave" || raw === "cuti") days[dayNum] = "C";
        else if (raw === "sick" || raw === "sakit" || raw === "skd") days[dayNum] = "SKD";
        else days[dayNum] = "1";
      });

      // 2. Overlay Cuti / SKD / Adjustment / Tukar Off yang sudah disetujui
      // (Tanggal merah / libur & hari OFF mingguan TIDAK dihitung hari)
      const empLeaves = leaves.filter((l) => {
        const isApproved = l.status === "Final Approved" || l.status === "Approved";
        if (!isApproved) return false;
        const lCode = (l.userCode || "").toLowerCase();
        const lName = (l.employee || "").toLowerCase();
        return (lCode && lCode === accCode) || (lName && lName === accName);
      });

      empLeaves.forEach((l) => {
        if (l.type === "annual_leave") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix)) return;
            if (cancelledDates.has(iso)) return; // C hilang jika pembatalan cuti sudah di-approve
            if (skdDatesMap.has(iso)) return; // Tanggal SKD tidak dihitung cuti
            if (getHolidayForDate(iso, acc.area, holidays)) return; // Tanggal merah tidak dihitung cuti
            const d = Number(iso.split("-")[2]);
            if (userOffDates.has(d)) return; // Hari OFF tidak dihitung cuti
            if (d >= 1 && d <= monthConfig.daysCount) days[d] = "C";
          });
        } else if (l.type === "sick") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix)) return;
            if (getHolidayForDate(iso, acc.area, holidays)) return; // Tanggal merah tidak dihitung SKD
            const d = Number(iso.split("-")[2]);
            if (userOffDates.has(d)) return; // Hari OFF tidak dihitung SKD
            if (d >= 1 && d <= monthConfig.daysCount) days[d] = "SKD";
          });
        } else if (l.type === "adjustment") {
          enumerateDateRange(l.startDate, l.endDate).forEach((iso) => {
            if (!iso.startsWith(monthPrefix)) return;
            if (getHolidayForDate(iso, acc.area, holidays)) return; // Tanggal merah tidak dihitung adjustment
            const d = Number(iso.split("-")[2]);
            if (userOffDates.has(d)) return; // Hari OFF tidak dihitung adjustment
            if (d >= 1 && d <= monthConfig.daysCount) days[d] = "1";
          });
        } else if (l.type === "off_swap") {
          if (
            l.swapOriginalDate?.startsWith(monthPrefix) &&
            !getHolidayForDate(l.swapOriginalDate, acc.area, holidays)
          ) {
            const origD = Number(l.swapOriginalDate.split("-")[2]);
            if (origD >= 1 && origD <= monthConfig.daysCount) days[origD] = "1";
          }
          if (
            l.swapTargetDate?.startsWith(monthPrefix) &&
            !getHolidayForDate(l.swapTargetDate, acc.area, holidays)
          ) {
            const targetD = Number(l.swapTargetDate.split("-")[2]);
            if (targetD >= 1 && targetD <= monthConfig.daysCount) days[targetD] = "OFF";
          }
        }
      });

      const allVals = Array.from({ length: monthConfig.daysCount }, (_, i) => days[i + 1] || "-");
      const hk = allVals.filter((v) => v === "1").length;
      const cuti = allVals.filter((v) => v === "C").length;
      const off = allVals.filter((v) => v === "OFF").length;
      const s = allVals.filter((v) => v === "SKD").length;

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
  }, [account, isFcOrAdmin, allManagedDivisions, accounts, monthlyLogs, leaves, holidays, weeklyOff, periodMonth, monthConfig]);

  const divisionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    allVisibleDivisionRecords.forEach((r) => {
      counts[r.role] = (counts[r.role] || 0) + 1;
    });
    return counts;
  }, [allVisibleDivisionRecords]);

  const recordsByDivision = useMemo(() => {
    return allVisibleDivisionRecords.filter((r) => activeDivisions.includes(r.role));
  }, [allVisibleDivisionRecords, activeDivisions]);

  const areaOptions = useMemo(() => {
    const activeAreas = recordsByDivision.map((r) => r.area);
    return getAreaOptions(activeAreas);
  }, [recordsByDivision]);

  const recordsByDivisionAndArea = useMemo(() => {
    if (areaFilter === "ALL") return recordsByDivision;
    const target = areaFilter.trim().toLowerCase();
    return recordsByDivision.filter((r) => (r.area || "").trim().toLowerCase() === target);
  }, [recordsByDivision, areaFilter]);

  const employeeOptions = useMemo<EmployeeOption[]>(() => {
    return recordsByDivisionAndArea
      .map((r) => ({
        value: r.name,
        label: r.name,
        sublabel: r.area,
        role: r.role,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [recordsByDivisionAndArea]);

  const filteredRecords = useMemo(() => {
    if (selectedEmployee === "ALL") return recordsByDivisionAndArea;
    return recordsByDivisionAndArea.filter(
      (r) => r.name.toLowerCase() === selectedEmployee.toLowerCase()
    );
  }, [recordsByDivisionAndArea, selectedEmployee]);

  // Tanda bintang (★) di header tanggal HANYA muncul untuk Libur Nasional atau Libur Area
  // yang benar-benar berlaku pada baris karyawan yang sedang tampil (sesuai filter divisi/nama)
  const { holidayDaySet, holidayDayTitleMap } = useMemo(() => {
    const set = new Set<number>();
    const titleMap: Record<number, string[]> = {};
    holidays.forEach((h) => {
      if (!h.date.startsWith(periodMonth)) return;
      const dayNum = Number(h.date.split("-")[2]);
      const appliesToVisibleRow =
        h.scope === "Nasional" ||
        filteredRecords.some((r) => Boolean(getHolidayForDate(h.date, r.area, [h])));
      if (!appliesToVisibleRow) return;

      set.add(dayNum);
      if (!titleMap[dayNum]) titleMap[dayNum] = [];
      titleMap[dayNum].push(
        `${h.name} (${h.scope}${h.areaCode ? `: ${h.areaCode}` : ""})`
      );
    });
    return { holidayDaySet: set, holidayDayTitleMap: titleMap };
  }, [holidays, periodMonth, filteredRecords]);

  const handleOpenCellDetail = useCallback(
    (row: MonthlyAttendanceRecord, day: number) => {
      const isoDate = `${periodMonth}-${String(day).padStart(2, "0")}`;
      const rawVal = row.days[day] || "-";
      const rowHoliday = getHolidayForDate(isoDate, row.area, holidays);
      const displayCode: CellDetailModalData["code"] =
        rawVal === "-" && rowHoliday ? "L" : rawVal;

      const personName = row.masterHff || row.name;
      const matchedAcc = accounts.find(
        (a) => a.name.toLowerCase() === personName.toLowerCase()
      );
      const accCode = (matchedAcc?.code || matchedAcc?.username || matchedAcc?.id || "").toLowerCase();
      const accName = personName.toLowerCase();

      const rawLogs = monthlyLogs
        .filter((log) => {
          if (log.workDate !== isoDate) return false;
          const lCode = (log.userCode || "").toLowerCase();
          const lName = (log.name || "").toLowerCase();
          return (accCode && lCode === accCode) || lName === accName;
        });

      // Urutkan: record aktif / hasil Adjustment di atas, history asli yang terkoreksi di bawah, sisanya terbaru s/d detik
      const attendanceLogs = [...rawLogs].sort((a, b) => {
        const supA = isSupersededByAdjustment(a, rawLogs) ? 1 : 0;
        const supB = isSupersededByAdjustment(b, rawLogs) ? 1 : 0;
        if (supA !== supB) return supA - supB;
        return compareAttendanceDesc(a, b);
      });

      const matchingLeaves = leaves.filter((l) => {
        const lCode = (l.userCode || "").toLowerCase();
        const lName = (l.employee || "").toLowerCase();
        const samePerson = (accCode && lCode === accCode) || lName === accName;
        if (!samePerson) return false;
        if (l.type === "off_swap") {
          return l.swapOriginalDate === isoDate || l.swapTargetDate === isoDate;
        }
        return enumerateDateRange(l.startDate, l.endDate).includes(isoDate);
      });

      const userOffDates = resolveUserOffDatesForMonth(
        weeklyOff,
        matchedAcc || { name: personName, role: row.role },
        monthConfig.year,
        monthConfig.monthIndex,
        monthConfig.daysCount
      );
      const cancelledDates = getCancelledLeaveDatesForUser(
        personName,
        matchedAcc?.code || matchedAcc?.username,
        leaves
      );

      const dateObj = new Date(`${isoDate}T00:00:00`);
      const dayName = Number.isNaN(dateObj.getTime()) ? "" : DAY_NAMES_ID[dateObj.getDay()];
      const formattedDate = `${dayName ? `${dayName}, ` : ""}${day} ${monthConfig.label} ${monthConfig.year}`;

      setDetailPhotos({});
      setCellDetail({
        personName,
        role: row.role,
        area: row.area,
        day,
        isoDate,
        formattedDate,
        code: displayCode,
        codeLabel: getCodeMeta(displayCode).label,
        holiday: rowHoliday,
        isScheduledOff: userOffDates.has(day),
        isCancelledLeave: cancelledDates.has(isoDate),
        attendanceLogs,
        matchingLeaves,
      });

      // Muat foto selfie / lampiran PDF (cek IndexedDB selfie maupun media) untuk log presensi tanggal tersebut
      attendanceLogs.forEach((log) => {
        if (!log.selfiePath) return;
        const path = log.selfiePath;
        if (path.startsWith("data:") || path.startsWith("http") || path.startsWith("blob:")) {
          setDetailPhotos((prev) => ({ ...prev, [path]: path }));
          return;
        }
        void Promise.all([getSelfieLocally(path), getMediaLocally(path)]).then(([sUrl, mUrl]) => {
          const resolved = sUrl || mUrl;
          if (resolved) {
            setDetailPhotos((prev) => ({ ...prev, [path]: resolved }));
          }
        });
      });
    },
    [periodMonth, holidays, accounts, monthlyLogs, leaves, weeklyOff, monthConfig]
  );

  return (
    <>
      {/* Legend and Summary Banner */}
      <div className="rekap-legend-banner">
        <div className="legend-items-row">
          <span className="legend-pill">
            <strong className="box-code green">1</strong> Masuk / Hadir
          </span>
          <span className="legend-pill">
            <strong className="box-code gray">OFF</strong> Libur Mingguan
          </span>
          <span className="legend-pill">
            <strong className="box-code blue">C</strong> Cuti (Latar Biru)
          </span>
          <span className="legend-pill">
            <strong className="box-code yellow">SKD</strong> Izin Sakit (Surat Dokter)
          </span>
          <span className="legend-pill">
            <strong className="box-code purple">i</strong> Ijin
          </span>
          {holidayDaySet.size > 0 && (
            <span className="legend-pill">
              <strong className="box-code red">L</strong> Libur Nasional/Area ({holidayDaySet.size} hr)
            </span>
          )}
        </div>

        <div className="rekap-export-actions">
          <input
            type="month"
            className="select-pill-compact"
            value={periodMonth}
            onChange={(e) => {
              if (e.target.value) setPeriodMonth(e.target.value);
            }}
            aria-label="Pilih bulan rekap"
          />
          <button
            className="btn-soft-action"
            onClick={() => {
              exportMonthlyAttendanceExcel(filteredRecords, monthConfig.label, monthConfig.year, areaFilter);
              onToast(
                `Excel Rekap ${monthConfig.label} ${monthConfig.year} (${areaFilter === "ALL" ? "Semua Area" : `Area ${areaFilter}`}) berhasil didownload!`
              );
            }}
          >
            <FileDown size={15} /> Download Excel Rekap
          </button>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportMonthlyAttendancePdf(
                filteredRecords,
                monthConfig.label,
                monthConfig.year,
                areaFilter,
                {
                  periodMonth,
                  daysCount: monthConfig.daysCount,
                  holidays,
                  attendanceLogs: monthlyLogs,
                  leaves,
                }
              );
              onToast(
                `PDF Rekap Absensi ${monthConfig.label} ${monthConfig.year} (${areaFilter === "ALL" ? "Semua Area" : `Area ${areaFilter}`}) berhasil didownload!`
              );
            }}
          >
            <Download size={15} /> Export PDF
          </button>
        </div>
      </div>

      {/* Filter Bar: Dropdown search nama karyawan + Filter Area + multiple filter divisi (FC & Admin) */}
      <div className="table-controls-bar" style={{ flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: "1 1 360px" }}>
          <div style={{ minWidth: 230, flex: "1 1 240px", maxWidth: 290 }}>
            <SearchableEmployeeSelect
              options={employeeOptions}
              value={selectedEmployee}
              onChange={setSelectedEmployee}
              placeholder="Cari nama / area karyawan..."
              allLabel={
                isFcOrAdmin
                  ? `Semua (${activeDivisions.join(", ")})`
                  : `Semua Divisi ${account.role}`
              }
            />
          </div>

          <div style={{ minWidth: 185, flex: "0 1 210px" }}>
            <SearchableSelect
              compact
              clearable
              icon={<MapPin size={13} />}
              value={areaFilter}
              onChange={(val) => {
                setAreaFilter(val);
                setSelectedEmployee("ALL");
              }}
              ariaLabel="Filter area rekap absensi"
              placeholder="Cari area..."
              options={[
                { value: "ALL", label: "Semua Area" },
                ...areaOptions.map((a) => ({ value: a, label: a })),
              ]}
            />
          </div>

          {areaFilter !== "ALL" && (
            <button
              type="button"
              className="quick-off-pill reset"
              onClick={() => {
                setAreaFilter("ALL");
                setSelectedEmployee("ALL");
              }}
            >
              Reset Area
            </button>
          )}
        </div>

        {isFcOrAdmin ? (
          <div className="multi-div-filter-wrap">
            <span className="multi-div-label">Divisi (bisa pilih lebih dari 1):</span>
            {(["FC", "MD", "MDPS", "Salesman"] as OperationalRole[]).map((div) => {
              const active = selectedDivisions.includes(div);
              return (
                <button
                  key={div}
                  type="button"
                  className={`multi-div-chip ${active ? "active" : ""}`}
                  onClick={() => toggleDivision(div)}
                  aria-pressed={active}
                >
                  <span className="multi-div-check">{active ? "✓" : "+"}</span>
                  <span>{div}</span>
                  <small>{divisionCounts[div] || 0}</small>
                </button>
              );
            })}
            <button
              type="button"
              className="multi-div-chip all-btn"
              onClick={selectAllDivisions}
            >
              Pilih Semua
            </button>
          </div>
        ) : (
          <span className="multi-div-locked-badge">
            Divisi Anda: <strong>{account.role}</strong> ({recordsByDivision.length} personil)
          </span>
        )}
      </div>

      {/* Matrix Table */}
      <article className="panel matrix-table-panel">
        <div className="mobile-table-scroll-hint">
          <span>
            Data rekap real {monthConfig.label} {monthConfig.year} (1 s/d {monthConfig.daysCount}) •
            Divisi tampil: <strong>{activeDivisions.join(", ")}</strong> • {todayCheckins.size} check-in hari ini •{" "}
            <strong style={{ color: "#1d4ed8" }}>Klik sel tanggal (1, OFF, C, SKD, L, -) untuk melihat detail</strong>
          </span>
        </div>
        <div className="matrix-table-scroll-wrapper">
          <table className="excel-matrix-table">
            <thead>
              <tr>
                <th className="sticky-col col-no">No</th>
                <th className="sticky-col col-name">Nama Manpower</th>
                <th className="sticky-col col-area">Area</th>
                {Array.from({ length: monthConfig.daysCount }, (_, i) => i + 1).map((day) => (
                  <th
                    key={day}
                    className={`col-day ${holidayDaySet.has(day) ? "col-holiday-mark" : ""}`}
                    title={
                      holidayDaySet.has(day)
                        ? `Hari Libur: ${(holidayDayTitleMap[day] || []).join(", ")}`
                        : undefined
                    }
                  >
                    <span className="day-num">
                      {day}
                      {holidayDaySet.has(day) ? <span className="day-holiday-dot" /> : null}
                    </span>
                  </th>
                ))}
                <th className="col-calc">HK</th>
                <th className="col-calc">DRC</th>
                <th className="col-calc">CUTI</th>
                <th className="col-calc">OFF</th>
                <th className="col-calc">S</th>
                <th className="col-calc">Total</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={monthConfig.daysCount + 9} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                    Belum ada data manpower operasional yang cocok.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((row, idx) => (
                  <tr key={`${row.name}-${idx}`}>
                    <td className="sticky-col col-no">{idx + 1}</td>
                    <td className="sticky-col col-name">
                      <strong>{row.name}</strong>
                      <span className="role-badge-sub">{row.role}</span>
                    </td>
                    <td className="sticky-col col-area">{row.area}</td>
                    {Array.from({ length: monthConfig.daysCount }, (_, i) => i + 1).map((day) => {
                      const val = row.days[day] || "-";
                      const dayIso = `${periodMonth}-${String(day).padStart(2, "0")}`;
                      const rowHoliday = getHolidayForDate(dayIso, row.area, holidays);
                      const cellClass =
                        val === "C"
                          ? "cell-cuti"
                          : val === "SKD"
                          ? "cell-skd"
                          : val === "OFF"
                          ? "cell-off"
                          : val === "i"
                          ? "cell-ijin"
                          : val === "1"
                          ? "cell-masuk"
                          : rowHoliday
                          ? "cell-holiday"
                          : "";
                      const displayVal = val === "-" && rowHoliday ? "L" : val;
                      return (
                        <td
                          key={day}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleOpenCellDetail(row, day)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleOpenCellDetail(row, day);
                            }
                          }}
                          className={`cell-matrix clickable-cell ${cellClass}`}
                          title={`Klik untuk lihat detail ${row.masterHff} tgl ${day} ${monthConfig.label}${
                            rowHoliday ? ` (Hari Libur: ${rowHoliday.name})` : ""
                          }`}
                          style={val === "-" && !rowHoliday ? { color: "#cbd5e1", fontWeight: 400 } : undefined}
                        >
                          {displayVal}
                        </td>
                      );
                    })}
                    <td className="col-calc text-bold">{row.hk}</td>
                    <td className="col-calc text-bold text-green">{row.drc}</td>
                    <td className="col-calc text-blue">{row.cuti || "-"}</td>
                    <td className="col-calc">{row.off || "-"}</td>
                    <td className="col-calc text-yellow">{row.s || "-"}</td>
                    <td className="col-calc text-bold">{row.total}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* MODAL DETAIL SEL TANGGAL REKAP ABSENSI */}
      {cellDetail && (
        <div className="modal-backdrop" onClick={() => setCellDetail(null)}>
          <div
            className="modal-card rekap-cell-detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>{cellDetail.personName}</h3>
                <small className="muted-text">
                  {cellDetail.role} • {cellDetail.area}
                </small>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setCellDetail(null)}
                aria-label="Tutup detail"
              >
                <X size={18} />
              </button>
            </div>

            {/* Banner Tanggal & Status Kode */}
            <div className="rcd-summary-strip">
              <div className="rcd-date-block">
                <Calendar size={15} className="text-blue" />
                <div>
                  <strong>{cellDetail.formattedDate}</strong>
                  <small>{cellDetail.isoDate}</small>
                </div>
              </div>
              <span className={`rcd-code-badge ${getCodeMeta(cellDetail.code).tone}`}>
                <strong>{cellDetail.code}</strong>
                <span>{cellDetail.codeLabel}</span>
              </span>
            </div>

            <div className="rcd-sections-stack">
              {/* 1. Info Hari Libur Nasional / Area */}
              {cellDetail.holiday && (
                <div className="rcd-section-card holiday">
                  <div className="rcd-section-title">
                    <strong>Hari Libur ({cellDetail.holiday.scope})</strong>
                  </div>
                  <p style={{ margin: "4px 0 0", fontSize: 13 }}>
                    <strong>{cellDetail.holiday.name}</strong>
                    {cellDetail.holiday.areaCode ? ` • Area: ${cellDetail.holiday.areaCode}` : " • Berlaku Nasional"}
                  </p>
                  <small className="muted-text">
                    Tanggal merah tidak dihitung sebagai hari Cuti, SKD, Tukar Off, maupun Adjustment.
                  </small>
                </div>
              )}

              {/* 2. Info Jadwal Libur Mingguan (OFF) */}
              {(cellDetail.code === "OFF" || cellDetail.isScheduledOff) && (
                <div className="rcd-section-card off">
                  <div className="rcd-section-title">
                    <strong>Jadwal Libur Mingguan (OFF)</strong>
                  </div>
                  <p style={{ margin: "4px 0 0", fontSize: 12.5 }}>
                    {cellDetail.isScheduledOff
                      ? "Tanggal ini terdaftar sebagai hari libur mingguan (OFF) di Setting -> Jadwal Libur & Holiday."
                      : "Tanggal ini menjadi hari OFF hasil persetujuan pengajuan Tukar Off."}
                  </p>
                </div>
              )}

              {/* 3. Info Pembatalan Cuti jika pernah dibatalkan */}
              {cellDetail.isCancelledLeave && (
                <div className="rcd-section-card info">
                  <div className="rcd-section-title">
                    <strong>Riwayat Pembatalan Cuti</strong>
                  </div>
                  <p style={{ margin: "4px 0 0", fontSize: 12.5 }}>
                    Pengajuan cuti pada tanggal ini telah <strong>dibatalkan</strong> (Pembatalan Cuti disetujui FC), sehingga status kode <strong>C</strong> sudah dihapus dari rekap.
                  </p>
                </div>
              )}

              {/* 4. Data Check-In Kehadiran (Supabase) */}
              {cellDetail.attendanceLogs.length > 0 && (
                <div className="rcd-section-card">
                  <div className="rcd-section-title">
                    <Clock size={14} className="text-blue" />
                    <strong>Detail Presensi Check-In ({cellDetail.attendanceLogs.length}x)</strong>
                  </div>

                  <div className="rcd-checkin-list">
                    {cellDetail.attendanceLogs.map((log, i) => {
                      const photoUrl = log.selfiePath ? detailPhotos[log.selfiePath] : null;
                      const isPdfAttachment = Boolean(
                        photoUrl && photoUrl.startsWith("data:application/pdf")
                      );
                      const isAdj = isAdjustmentAttendanceRecord(log);
                      const isSuperseded = isSupersededByAdjustment(log, cellDetail.attendanceLogs);

                      return (
                        <div
                          key={log.id || `${log.checkIn}-${i}`}
                          className={`rcd-checkin-item ${isSuperseded ? "superseded" : ""}`}
                        >
                          <div className="rcd-checkin-top">
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <strong>{log.checkInFull || log.checkIn} WIB</strong>
                              <span className={`status-badge-custom ${log.rawStatus || "great"}`}>
                                {log.status}
                              </span>
                              {isAdj && (
                                <span className="adj-badge-pill active">
                                  Hasil Adjustment • Aktif
                                </span>
                              )}
                              {isSuperseded && (
                                <span className="adj-badge-pill superseded">
                                  Riwayat Asli • Terkoreksi
                                </span>
                              )}
                            </div>
                            {log.latitude != null && log.longitude != null && (
                              <a
                                href={`https://www.google.com/maps?q=${log.latitude},${log.longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gps-table-link"
                              >
                                <MapPin size={12} />
                                <span>
                                  {log.latitude.toFixed(4)}, {log.longitude.toFixed(4)}
                                </span>
                                <ExternalLink size={10} />
                              </a>
                            )}
                          </div>

                          <div className="rcd-checkin-meta">
                            <span>Area: <strong>{log.area || cellDetail.area}</strong></span>
                            {log.note && <span>Catatan: <strong>{log.note}</strong></span>}
                          </div>

                          {photoUrl && isPdfAttachment ? (
                            <div style={{ marginTop: 4 }}>
                              <button
                                type="button"
                                className="rcd-pdf-pill"
                                onClick={() =>
                                  downloadDataUrlFile(
                                    photoUrl,
                                    `Lampiran_${cellDetail.personName.replace(/\s+/g, "_")}_${cellDetail.isoDate}.pdf`
                                  )
                                }
                              >
                                <FileText size={13} /> Unduh Dokumen Bukti PDF
                              </button>
                            </div>
                          ) : photoUrl ? (
                            <div className="rcd-selfie-preview">
                              <img src={photoUrl} alt={`Selfie ${cellDetail.personName}`} />
                            </div>
                          ) : log.selfiePath ? (
                            <small className="muted-text" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <Camera size={12} /> Foto / lampiran tersimpan di perangkat pengirim ({log.selfiePath})
                            </small>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 5. Data Pengajuan Cuti / SKD / Tukar Off / Adjustment / Pembatalan */}
              {cellDetail.matchingLeaves.length > 0 && (
                <div className="rcd-section-card">
                  <div className="rcd-section-title">
                    <FileText size={14} className="text-blue" />
                    <strong>Detail Pengajuan Cuti / Izin ({cellDetail.matchingLeaves.length})</strong>
                  </div>

                  <div className="rcd-leave-list">
                    {cellDetail.matchingLeaves.map((lv) => (
                      <div key={lv.id} className="rcd-leave-item">
                        <div className="rcd-leave-top">
                          <div>
                            <strong>{lv.id}</strong> •{" "}
                            <span className="leave-type-chip">{lv.typeLabel}</span>
                          </div>
                          <StatusBadge status={lv.status} />
                        </div>
                        <div className="rcd-leave-meta">
                          <span>Periode: <strong>{lv.dates}</strong> ({lv.days} hari efektif)</span>
                          {lv.reason && <span>Alasan: {lv.reason}</span>}
                          {lv.rejectionReason && (
                            <span style={{ color: "#b91c1c" }}>Alasan Tolak: {lv.rejectionReason}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 6. Empty State jika benar-benar kosong */}
              {!cellDetail.holiday &&
                !cellDetail.isScheduledOff &&
                cellDetail.code === "-" &&
                cellDetail.attendanceLogs.length === 0 &&
                cellDetail.matchingLeaves.length === 0 && (
                  <div className="rcd-empty-box">
                    <p>Belum ada catatan presensi, jadwal OFF, hari libur, maupun pengajuan cuti/izin pada tanggal ini.</p>
                  </div>
                )}
            </div>

            <div className="modal-foot" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setCellDetail(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
