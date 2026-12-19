import { Download, FileDown, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchMonthlyAttendance,
  fetchTodayAttendance,
  type LiveAttendanceItem,
} from "../../lib/attendanceService";
import { fetchAllAccounts } from "../../lib/authService";
import {
  exportMonthlyAttendanceExcel,
  exportMonthlyAttendancePdf,
} from "../../lib/exportService";
import { fetchLeaveRequests } from "../../lib/leaveService";
import { fetchHolidays } from "../../lib/masterDataService";
import type {
  DemoAccount,
  HolidayItem,
  LeaveRequest,
  MonthlyAttendanceRecord,
} from "../../types";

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

export function AttendanceRekapPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [roleFilter, setRoleFilter] = useState<"ALL" | "MD_MDPS_FC" | "Salesman">("ALL");
  const [search, setSearch] = useState("");
  const [periodMonth, setPeriodMonth] = useState<string>(() => getCurrentYearMonth());
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [monthlyLogs, setMonthlyLogs] = useState<LiveAttendanceItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [todayCheckins, setTodayCheckins] = useState<Set<string>>(new Set());

  const loadDeps = useCallback(async () => {
    const [accs, mLogs, lv, hol, att] = await Promise.all([
      fetchAllAccounts(),
      fetchMonthlyAttendance(periodMonth),
      fetchLeaveRequests(),
      fetchHolidays(),
      fetchTodayAttendance(),
    ]);
    setAccounts(accs);
    setMonthlyLogs(mLogs);
    setLeaves(lv);
    setHolidays(hol);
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
      daysCount,
    };
  }, [periodMonth]);

  // Bangun matrix murni dari akun terdaftar + presensi real Supabase + Cuti/SKD/Tukar Off approved
  const records = useMemo<MonthlyAttendanceRecord[]>(() => {
    const operationalAccounts = accounts.filter(
      (a) =>
        a.level !== "master" &&
        ["FC", "MD", "MDPS", "Salesman"].includes(a.role)
    );

    return operationalAccounts.map((acc, idx) => {
      const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i" | "-"> = {};
      for (let d = 1; d <= monthConfig.daysCount; d++) {
        days[d] = "-";
      }

      const accCode = (acc.code || acc.username || acc.id).toLowerCase();
      const accName = acc.name.toLowerCase();

      // 1. Overlay data check-in real dari attendance_records bulan aktif
      const personLogs = monthlyLogs.filter((log) => {
        const logCode = (log.userCode || "").toLowerCase();
        const logName = (log.name || "").toLowerCase();
        return (logCode && logCode === accCode) || (logName && logName === accName);
      });

      personLogs.forEach((log) => {
        if (!log.workDate?.startsWith(periodMonth)) return;
        const dayNum = Number(log.workDate.split("-")[2]);
        if (dayNum < 1 || dayNum > monthConfig.daysCount) return;
        const raw = (log.rawStatus || log.status || "").toLowerCase();
        if (raw === "off") days[dayNum] = "OFF";
        else if (raw === "leave" || raw === "cuti") days[dayNum] = "C";
        else if (raw === "sick" || raw === "sakit" || raw === "skd") days[dayNum] = "SKD";
        else days[dayNum] = "1";
      });

      // 2. Overlay Cuti / SKD / Tukar Off yang sudah disetujui
      const empLeaves = leaves.filter((l) => {
        const isApproved = l.status === "Final Approved" || l.status === "Approved";
        if (!isApproved) return false;
        const lCode = (l.userCode || "").toLowerCase();
        const lName = (l.employee || "").toLowerCase();
        return (lCode && lCode === accCode) || (lName && lName === accName);
      });

      empLeaves.forEach((l) => {
        if (l.startDate?.startsWith(periodMonth)) {
          const startDay = Number(l.startDate.split("-")[2]);
          const endDay = l.endDate?.startsWith(periodMonth)
            ? Number(l.endDate.split("-")[2])
            : startDay;
          for (let d = startDay; d <= Math.min(endDay, monthConfig.daysCount); d++) {
            if (l.type === "annual_leave") days[d] = "C";
            else if (l.type === "sick") days[d] = "SKD";
          }
        }
        if (l.type === "off_swap" && l.swapOriginalDate?.startsWith(periodMonth)) {
          const origD = Number(l.swapOriginalDate.split("-")[2]);
          const targetD = l.swapTargetDate?.startsWith(periodMonth)
            ? Number(l.swapTargetDate.split("-")[2])
            : null;
          if (origD >= 1 && origD <= monthConfig.daysCount) days[origD] = "1";
          if (targetD && targetD >= 1 && targetD <= monthConfig.daysCount) days[targetD] = "OFF";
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
  }, [accounts, monthlyLogs, leaves, periodMonth, monthConfig.daysCount]);

  const holidayDaySet = useMemo(() => {
    const set = new Set<number>();
    holidays.forEach((h) => {
      if (h.date.startsWith(periodMonth)) {
        set.add(Number(h.date.split("-")[2]));
      }
    });
    return set;
  }, [holidays, periodMonth]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const matchRole =
        roleFilter === "ALL"
          ? true
          : roleFilter === "MD_MDPS_FC"
          ? r.role === "MD" || r.role === "MDPS" || r.role === "FC"
          : r.role === "Salesman";
      const matchSearch =
        search === "" ||
        r.name.toLowerCase().includes(search.toLowerCase()) ||
        r.area.toLowerCase().includes(search.toLowerCase());
      return matchRole && matchSearch;
    });
  }, [records, roleFilter, search]);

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
              <strong className="box-code red">★</strong> Libur Nasional/Area ({holidayDaySet.size} hr)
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
              exportMonthlyAttendanceExcel(filteredRecords, monthConfig.label, monthConfig.year);
              onToast(
                `Excel Rekap ${monthConfig.label} ${monthConfig.year} (Sheet MD+MDPS+FC & Salesman terpisah) berhasil didownload!`
              );
            }}
          >
            <FileDown size={15} /> Download Excel Rekap
          </button>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportMonthlyAttendancePdf(filteredRecords, monthConfig.label, monthConfig.year);
              onToast(`PDF Rekap Absensi ${monthConfig.label} ${monthConfig.year} berhasil didownload!`);
            }}
          >
            <Download size={15} /> Export PDF
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="table-controls-bar">
        <div className="search-field-rounded">
          <Search size={15} />
          <input
            placeholder="Cari nama manpower atau area..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="role-tabs-segmented">
          <button
            className={roleFilter === "ALL" ? "active" : ""}
            onClick={() => setRoleFilter("ALL")}
          >
            Semua ({records.length})
          </button>
          <button
            className={roleFilter === "MD_MDPS_FC" ? "active" : ""}
            onClick={() => setRoleFilter("MD_MDPS_FC")}
          >
            MD + MDPS + FC (Digabung)
          </button>
          <button
            className={roleFilter === "Salesman" ? "active" : ""}
            onClick={() => setRoleFilter("Salesman")}
          >
            Salesman (Terpisah)
          </button>
        </div>
      </div>

      {/* Matrix Table */}
      <article className="panel matrix-table-panel">
        <div className="mobile-table-scroll-hint">
          <span>
            👉 Data rekap real {monthConfig.label} {monthConfig.year} (1 s/d {monthConfig.daysCount}) •{" "}
            {todayCheckins.size} manpower tercatat check-in hari ini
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
                    title={holidayDaySet.has(day) ? "Hari Libur (Holiday Setting)" : undefined}
                  >
                    <span className="day-num">
                      {day}
                      {holidayDaySet.has(day) ? "★" : ""}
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
                          : "";
                      return (
                        <td
                          key={day}
                          className={`cell-matrix ${cellClass}`}
                          style={val === "-" ? { color: "#cbd5e1", fontWeight: 400 } : undefined}
                        >
                          {val}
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
    </>
  );
}
