import { Download, FileDown, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { initialMonthlyAttendance, rawManpowerMaster } from "../../data/mockData";
import { fetchTodayAttendance } from "../../lib/attendanceService";
import {
  exportMonthlyAttendanceExcel,
  exportMonthlyAttendancePdf,
} from "../../lib/exportService";
import { fetchLeaveRequests } from "../../lib/leaveService";
import { fetchHolidays } from "../../lib/masterDataService";
import type { HolidayItem, LeaveRequest, MonthlyAttendanceRecord } from "../../types";

export function AttendanceRekapPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [roleFilter, setRoleFilter] = useState<"ALL" | "MD_MDPS_FC" | "Salesman">("ALL");
  const [search, setSearch] = useState("");
  const [periodMonth, setPeriodMonth] = useState<"2026-09" | "2026-10" | "2026-11">("2026-09");
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [todayCheckins, setTodayCheckins] = useState<Set<string>>(new Set());

  const loadDeps = useCallback(async () => {
    const [lv, hol, att] = await Promise.all([
      fetchLeaveRequests(),
      fetchHolidays(),
      fetchTodayAttendance(),
    ]);
    setLeaves(lv);
    setHolidays(hol);
    setTodayCheckins(new Set(att.map((a) => (a.userCode || a.name).toLowerCase())));
  }, []);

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
    if (periodMonth === "2026-10") return { label: "Oktober", year: 2026, daysCount: 31 };
    if (periodMonth === "2026-11") return { label: "November", year: 2026, daysCount: 30 };
    return { label: "September", year: 2026, daysCount: 30 };
  }, [periodMonth]);

  // Gabungkan matrix referensi September + Salesman + overlay pengajuan Cuti/SKD/Tukar Off & Holiday
  const records = useMemo<MonthlyAttendanceRecord[]>(() => {
    const salesmanRows: MonthlyAttendanceRecord[] = rawManpowerMaster
      .filter((m) => m.role === "Salesman")
      .map((s, idx) => {
        const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i"> = {};
        let hk = 0;
        let off = 0;
        for (let d = 1; d <= monthConfig.daysCount; d++) {
          const isSunday = d % 7 === 6;
          if (isSunday) {
            days[d] = "OFF";
            off += 1;
          } else {
            days[d] = "1";
            hk += 1;
          }
        }
        return {
          no: 30 + idx,
          name: s.fullName.toUpperCase(),
          masterHff: s.fullName,
          area: s.area.toUpperCase(),
          role: "Salesman",
          email: s.email || "",
          days,
          hk,
          drc: hk,
          cuti: 0,
          off,
          s: 0,
          total: monthConfig.daysCount,
        };
      });

    const baseList: MonthlyAttendanceRecord[] =
      periodMonth === "2026-09"
        ? [...initialMonthlyAttendance, ...salesmanRows]
        : rawManpowerMaster
            .filter((m) => ["FC", "MD", "MDPS", "Salesman"].includes(m.role))
            .map((m, idx) => {
              const days: Record<number, "1" | "OFF" | "C" | "SKD" | "i"> = {};
              const isMdps = m.role === "MDPS";
              for (let d = 1; d <= monthConfig.daysCount; d++) {
                const isOff = isMdps ? d % 7 === 1 : d % 7 === 6;
                days[d] = isOff ? "OFF" : "1";
              }
              const vals = Object.values(days);
              const hk = vals.filter((v) => v === "1").length;
              const off = vals.filter((v) => v === "OFF").length;
              return {
                no: idx + 1,
                name: m.fullName.toUpperCase(),
                masterHff: m.fullName,
                area: m.area.toUpperCase(),
                role: m.role,
                email: m.email || "",
                days,
                hk,
                drc: hk,
                cuti: 0,
                off,
                s: 0,
                total: monthConfig.daysCount,
              };
            });

    // Overlay approved leave / SKD / Tukar Off ke dalam kalender bulan aktif
    return baseList.map((row) => {
      const daysCopy = { ...row.days };
      const empLeaves = leaves.filter(
        (l) =>
          (l.status === "Final Approved" || l.status === "Approved") &&
          l.employee.toLowerCase() === row.name.toLowerCase()
      );

      empLeaves.forEach((l) => {
        if (l.startDate?.startsWith(periodMonth)) {
          const startDay = Number(l.startDate.split("-")[2]);
          const endDay = l.endDate?.startsWith(periodMonth)
            ? Number(l.endDate.split("-")[2])
            : startDay;
          for (let d = startDay; d <= Math.min(endDay, monthConfig.daysCount); d++) {
            if (l.type === "annual_leave") daysCopy[d] = "C";
            else if (l.type === "sick") daysCopy[d] = "SKD";
          }
        }
        if (l.type === "off_swap" && l.swapOriginalDate?.startsWith(periodMonth)) {
          const origD = Number(l.swapOriginalDate.split("-")[2]);
          const targetD = l.swapTargetDate?.startsWith(periodMonth)
            ? Number(l.swapTargetDate.split("-")[2])
            : null;
          if (origD >= 1 && origD <= monthConfig.daysCount) daysCopy[origD] = "1";
          if (targetD && targetD >= 1 && targetD <= monthConfig.daysCount) daysCopy[targetD] = "OFF";
        }
      });

      const allVals = Array.from({ length: monthConfig.daysCount }, (_, i) => daysCopy[i + 1] || "1");
      const hk = allVals.filter((v) => v === "1").length;
      const cuti = allVals.filter((v) => v === "C").length;
      const off = allVals.filter((v) => v === "OFF").length;
      const s = allVals.filter((v) => v === "SKD").length;

      return {
        ...row,
        days: daysCopy,
        hk,
        drc: hk,
        cuti,
        off,
        s,
        total: monthConfig.daysCount,
      };
    });
  }, [periodMonth, monthConfig.daysCount, leaves]);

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
          <select
            className="select-pill-compact"
            value={periodMonth}
            onChange={(e) => setPeriodMonth(e.target.value as any)}
          >
            <option value="2026-09">September 2026</option>
            <option value="2026-10">Oktober 2026</option>
            <option value="2026-11">November 2026</option>
          </select>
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
            👉 Geser horizontal untuk melihat tanggal 1 s/d {monthConfig.daysCount} •{" "}
            {todayCheckins.size} manpower tercatat check-in live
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
              {filteredRecords.map((row, idx) => (
                <tr key={`${row.name}-${idx}`}>
                  <td className="sticky-col col-no">{idx + 1}</td>
                  <td className="sticky-col col-name">
                    <strong>{row.name}</strong>
                    <span className="role-badge-sub">{row.role}</span>
                  </td>
                  <td className="sticky-col col-area">{row.area}</td>
                  {Array.from({ length: monthConfig.daysCount }, (_, i) => i + 1).map((day) => {
                    const val = row.days[day] || "1";
                    const cellClass =
                      val === "C"
                        ? "cell-cuti"
                        : val === "SKD"
                        ? "cell-skd"
                        : val === "OFF"
                        ? "cell-off"
                        : val === "i"
                        ? "cell-ijin"
                        : "cell-masuk";
                    return (
                      <td key={day} className={`cell-matrix ${cellClass}`}>
                        {val}
                      </td>
                    );
                  })}
                  <td className="col-calc text-bold">{row.hk}</td>
                  <td className="col-calc text-bold text-green">{row.drc}</td>
                  <td className="col-calc text-blue">{row.cuti || "-"}</td>
                  <td className="col-calc">{row.off}</td>
                  <td className="col-calc text-yellow">{row.s || "-"}</td>
                  <td className="col-calc text-bold">{row.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </>
  );
}
