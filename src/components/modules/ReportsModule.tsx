import { Archive, Download, FileSpreadsheet, User } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { initialMonthlyAttendance, rawManpowerMaster } from "../../data/mockData";
import { canReviewOperational } from "../../lib/access";
import { fetchTodayAttendance, type LiveAttendanceItem } from "../../lib/attendanceService";
import { fetchExpenses, getCashAdvance } from "../../lib/expenseService";
import {
  downloadDocumentsZip,
  downloadExpensesFcZip,
  downloadSkpZip,
  exportExpensesExcel,
  exportMonthlyAttendanceExcel,
  exportMonthlyAttendancePdf,
  exportPersonalReportExcel,
  exportPersonalReportPdf,
} from "../../lib/exportService";
import { computeLeaveBalance, fetchLeaveRequests } from "../../lib/leaveService";
import { fetchSkpDocuments } from "../../lib/skpService";
import { fetchViolations } from "../../lib/violationService";
import type {
  DemoAccount,
  ExpenseClaim,
  LeaveRequest,
  SkpDocument,
  ViolationRecord,
} from "../../types";
import { StatusBadge } from "../StatusBadge";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function ReportsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const canInspectOthers =
    canReviewOperational(account) || account.role === "TS" || account.role === "KAM";

  const [tab, setTab] = useState<"personal" | "exports">("personal");
  const [selectedUserCode, setSelectedUserCode] = useState<string>(
    account.code || account.username || "field.coordinator"
  );

  const [attendance, setAttendance] = useState<LiveAttendanceItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [skps, setSkps] = useState<SkpDocument[]>([]);
  const [expenses, setExpenses] = useState<ExpenseClaim[]>([]);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);

  const loadData = useCallback(async () => {
    const [att, lv, sk, ex, vi] = await Promise.all([
      fetchTodayAttendance(),
      fetchLeaveRequests(),
      fetchSkpDocuments(),
      fetchExpenses(),
      fetchViolations(),
    ]);
    setAttendance(att);
    setLeaves(lv);
    setSkps(sk);
    setExpenses(ex);
    setViolations(vi);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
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
    const found = rawManpowerMaster.find((m) => m.userCode === selectedUserCode);
    if (found) {
      return {
        fullName: found.fullName,
        userCode: found.userCode,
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
  }, [canInspectOthers, selectedUserCode, account]);

  const personalData = useMemo(() => {
    const nameLower = targetPerson.fullName.toLowerCase();
    const codeLower = targetPerson.userCode.toLowerCase();

    const myAttendance = attendance.filter(
      (a) => a.name.toLowerCase() === nameLower || (a.userCode && a.userCode.toLowerCase() === codeLower)
    );
    const rekapRow = initialMonthlyAttendance.find((r) => r.name.toLowerCase() === nameLower);
    const hkTotal = rekapRow ? rekapRow.hk : 25;

    const myLeaves = leaves.filter(
      (l) => l.employee.toLowerCase() === nameLower || (l.userCode && l.userCode.toLowerCase() === codeLower)
    );
    const leaveBal = computeLeaveBalance(targetPerson.fullName, targetPerson.userCode, leaves);

    const mySkps = skps.filter(
      (s) =>
        s.salesman.toLowerCase() === nameLower ||
        (s.salesmanCode && s.salesmanCode.toLowerCase() === codeLower) ||
        (s.tsCode && s.tsCode.toLowerCase() === codeLower)
    );

    const myExpenses = expenses.filter(
      (e) => e.employee.toLowerCase() === nameLower || (e.userCode && e.userCode.toLowerCase() === codeLower)
    );

    const myViolations = violations.filter(
      (v) => v.employee.toLowerCase() === nameLower || (v.userCode && v.userCode.toLowerCase() === codeLower)
    );

    return {
      myAttendance,
      hkTotal,
      myLeaves,
      leaveBal,
      mySkps,
      myExpenses,
      myViolations,
    };
  }, [targetPerson, attendance, leaves, skps, expenses, violations]);

  const exportPayload = {
    employeeName: targetPerson.fullName,
    userCode: targetPerson.userCode,
    role: targetPerson.role,
    area: targetPerson.area,
    periodLabel: "September–Oktober 2026",
    attendanceCount: personalData.myAttendance.length,
    hkTotal: personalData.hkTotal,
    leaveRemaining: personalData.leaveBal.remaining,
    leaveUsed: personalData.leaveBal.usedThisYear,
    leaves: personalData.myLeaves,
    skps: personalData.mySkps,
    expenses: personalData.myExpenses,
    violations: personalData.myViolations,
  };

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
                <select
                  className="select-pill-compact"
                  value={selectedUserCode}
                  onChange={(e) => setSelectedUserCode(e.target.value)}
                >
                  {rawManpowerMaster.map((m) => (
                    <option key={m.userCode} value={m.userCode}>
                      {m.fullName} ({m.role} • {m.area})
                    </option>
                  ))}
                </select>
              ) : (
                <span>
                  {targetPerson.fullName} ({targetPerson.role} • {targetPerson.area})
                </span>
              )}
            </div>

            <div style={{ display: "flex", gap: "8px" }}>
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
              <strong>{personalData.hkTotal} HK</strong>
              <span>Hari Kerja Bulanan ({personalData.myAttendance.length} Check-in Live)</span>
            </div>
            <div>
              <strong>{personalData.leaveBal.remaining} Hari</strong>
              <span>Sisa Saldo Cuti (Terpakai: {personalData.leaveBal.usedThisYear} hr)</span>
            </div>
            <div>
              <strong>{personalData.mySkps.length} SKP</strong>
              <span>Program SKP Terkait</span>
            </div>
            <div>
              <strong>
                {currency.format(personalData.myExpenses.reduce((s, e) => s + e.amount, 0))}
              </strong>
              <span>Total Klaim Expenses ({personalData.myViolations.length} Pelanggaran)</span>
            </div>
          </section>

          <div className="dashboard-bottom-dual-grid">
            <article className="panel">
              <div className="panel-top-row">
                <h2 className="panel-title">Riwayat Cuti, SKD, Tukar Off & Adjustment</h2>
                <span className="count-pill">{personalData.myLeaves.length}</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Jenis</th>
                      <th>Tanggal</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personalData.myLeaves.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="muted-text">Belum ada pengajuan izin/cuti.</td>
                      </tr>
                    ) : (
                      personalData.myLeaves.map((l) => (
                        <tr key={l.id}>
                          <td><strong>{l.id}</strong></td>
                          <td>{l.typeLabel}</td>
                          <td>{l.dates}</td>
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
                <h2 className="panel-title">Klaim Expenses & Program SKP</h2>
                <span className="count-pill">
                  {personalData.myExpenses.length + personalData.mySkps.length}
                </span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Detail</th>
                      <th>Nominal</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personalData.myExpenses.map((e) => (
                      <tr key={e.id}>
                        <td><strong>Klaim {e.type}</strong></td>
                        <td>{e.date}</td>
                        <td>{currency.format(e.amount)}</td>
                        <td><StatusBadge status={e.status} /></td>
                      </tr>
                    ))}
                    {personalData.mySkps.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.skpNumber}</strong></td>
                        <td>{s.store} ({s.program})</td>
                        <td>{currency.format(s.budgetAmount)}</td>
                        <td><StatusBadge status={s.status} /></td>
                      </tr>
                    ))}
                    {personalData.myExpenses.length === 0 && personalData.mySkps.length === 0 && (
                      <tr>
                        <td colSpan={4} className="muted-text">Belum ada klaim atau SKP.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </>
      ) : (
        <div className="program-cards-grid">
          <article className="panel program-store-card">
            <h3>1. Monthly Attendance Report</h3>
            <p className="muted-text">
              Excel 2 Sheet (MD+MDPS+FC digabung, Salesman terpisah) kode 1 / OFF / C / SKD / i, serta rekap PDF.
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="btn-primary-action"
                onClick={() => {
                  exportMonthlyAttendanceExcel(initialMonthlyAttendance, "September", 2026);
                  onToast("Attendance Excel berhasil didownload!");
                }}
              >
                <FileSpreadsheet size={14} /> Excel Absensi
              </button>
              <button
                className="btn-soft-action"
                onClick={() => {
                  exportMonthlyAttendancePdf(initialMonthlyAttendance, "September", 2026);
                  onToast("Attendance PDF berhasil didownload!");
                }}
              >
                <Download size={14} /> PDF Absensi
              </button>
            </div>
          </article>

          <article className="panel program-store-card">
            <h3>2. Export Dokumen Cuti & SKD (ZIP)</h3>
            <p className="muted-text">
              Kumpulan seluruh surat cuti, SKD, tukar off, dan adjustment format PDF dalam 1 arsip ZIP.
            </p>
            <button
              className="btn-primary-action"
              onClick={async () => {
                await downloadDocumentsZip(leaves);
                onToast(`ZIP ${leaves.length} dokumen Cuti/SKD berhasil didownload!`);
              }}
            >
              <Archive size={14} /> Download ZIP Cuti & SKD
            </button>
          </article>

          <article className="panel program-store-card">
            <h3>3. Kumpulan PDF SKP Otomatis (ZIP)</h3>
            <p className="muted-text">
              Bundle seluruh surat SKP per toko (lengkap dengan daftar SKU dan TTD TS) dalam 1 file ZIP.
            </p>
            <button
              className="btn-primary-action"
              onClick={async () => {
                await downloadSkpZip(skps);
                onToast(`ZIP ${skps.length} dokumen SKP berhasil didownload!`);
              }}
            >
              <Archive size={14} /> Download ZIP SKP
            </button>
          </article>

          <article className="panel program-store-card">
            <h3>4. Rekap Expenses GFF Blesscom</h3>
            <p className="muted-text">
              Excel format resmi Cash Advance + Balance, serta ZIP berisi Excel + PDF kompilasi nota per orang.
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="btn-primary-action"
                onClick={() => {
                  exportExpensesExcel(expenses, getCashAdvance(), "Sep-26");
                  onToast("Excel Expenses GFF Blesscom didownload!");
                }}
              >
                <FileSpreadsheet size={14} /> Excel GFF
              </button>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  await downloadExpensesFcZip(expenses, getCashAdvance(), "Sep-26");
                  onToast("ZIP Rekap Expenses FC didownload!");
                }}
              >
                <Archive size={14} /> ZIP Lengkap
              </button>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
