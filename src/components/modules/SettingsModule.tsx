import { Check, Clock, Save, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  fetchAttendanceSettings,
  type AttendanceSettings,
} from "../../lib/attendanceService";
import { saveAttendanceSettings } from "../../lib/masterDataService";
import { getAuditLogs } from "../../lib/notificationService";
import type { AuditLogEntry, DemoAccount } from "../../types";

const PERMISSION_MATRIX = [
  { role: "Master Admin", absensi: "Penuh", cuti: "Approve Semua", skp: "Penuh", expenses: "Approve & Cair", users: "Buat Admin & User" },
  { role: "FC", absensi: "Check-in & Monitor", cuti: "Approve MD/MDPS & Cuti Sendiri", skp: "Generate, Review, Verifikasi", expenses: "Parkir+ATK & Approve/TF", users: "Admin Divisi" },
  { role: "MD", absensi: "Check-in Selfie+GPS", cuti: "Ajukan (via FC → HO)", skp: "—", expenses: "ATK Saja", users: "—" },
  { role: "MDPS", absensi: "Check-in Selfie+GPS", cuti: "Ajukan (via FC → HO)", skp: "—", expenses: "Parkir + ATK", users: "—" },
  { role: "Salesman", absensi: "Check-in Selfie+GPS", cuti: "Ajukan (Bypass FC → HO)", skp: "Lapor Jalan/Tidak, Klaim, Tambah Toko", expenses: "ATK Saja", users: "—" },
  { role: "TS", absensi: "—", cuti: "—", skp: "TTD Digital SKP & Monitor Klaim", expenses: "—", users: "—" },
  { role: "KAM / NAM", absensi: "—", cuti: "—", skp: "Monitoring Rekap & Klaim", expenses: "Approval Akhir GFF", users: "—" },
];

export function SettingsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);

  const loadData = useCallback(async () => {
    const s = await fetchAttendanceSettings();
    setSettings(s);
    setLogs(getAuditLogs());
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => setLogs(getAuditLogs());
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveAttendanceSettings(settings, account.name);
    onToast("Parameter jam masuk & toleransi absensi berhasil diperbarui!");
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • SETTINGS & AUDIT</span>
          <h1 className="module-title">Settings, Matrix Akses & Audit Trail</h1>
          <p className="module-desc">
            Konfigurasi threshold status kehadiran (Great/Safe/Alert/Warning), matriks hak akses role, dan log aktivitas sistem.
          </p>
        </div>
      </div>

      <div className="dashboard-bottom-dual-grid">
        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">
              <Clock size={16} /> Aturan Jam Masuk & Toleransi Absensi
            </h2>
          </div>
          <form onSubmit={handleSaveSettings}>
            <div className="input-row-dual">
              <div className="input-group">
                <label>Jam Masuk Baku (WIB):</label>
                <input
                  type="time"
                  step="1"
                  value={settings.workStartTime.slice(0, 8)}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, workStartTime: e.target.value }))
                  }
                />
              </div>
              <div className="input-group">
                <label>Batas Aman / Safe (menit):</label>
                <input
                  type="number"
                  min={0}
                  value={settings.safeGraceMinutes}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, safeGraceMinutes: Number(e.target.value) }))
                  }
                />
              </div>
            </div>

            <div className="input-row-dual">
              <div className="input-group">
                <label>Batas Alert Terlambat (menit):</label>
                <input
                  type="number"
                  min={1}
                  value={settings.alertThresholdMinutes}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, alertThresholdMinutes: Number(e.target.value) }))
                  }
                />
              </div>
              <div className="input-group">
                <label>Batas Warning Sangat Terlambat (menit):</label>
                <input
                  type="number"
                  min={5}
                  value={settings.warningThresholdMinutes}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, warningThresholdMinutes: Number(e.target.value) }))
                  }
                />
              </div>
            </div>

            <button type="submit" className="btn-primary-action">
              <Save size={14} /> Simpan Aturan Absensi
            </button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">
              <ShieldCheck size={16} /> Matrix Hak Akses Operasional
            </h2>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Absensi</th>
                  <th>Cuti & Izin</th>
                  <th>SKP</th>
                  <th>Expenses</th>
                </tr>
              </thead>
              <tbody>
                {PERMISSION_MATRIX.map((row) => (
                  <tr key={row.role}>
                    <td><strong>{row.role}</strong></td>
                    <td>{row.absensi}</td>
                    <td>{row.cuti}</td>
                    <td>{row.skp}</td>
                    <td>{row.expenses}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </div>

      <article className="panel" style={{ marginTop: 18 }}>
        <div className="panel-top-row">
          <h2 className="panel-title">Audit Trail Aktivitas Sistem</h2>
          <span className="count-pill">{logs.length} Log</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Aktor</th>
                <th>Role</th>
                <th>Modul</th>
                <th>Aksi</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {logs.slice(0, 30).map((log) => (
                <tr key={log.id}>
                  <td className="muted-text" style={{ fontSize: 12 }}>
                    {new Date(log.createdAt).toLocaleString("id-ID")}
                  </td>
                  <td><strong>{log.actorName}</strong></td>
                  <td>{log.actorRole}</td>
                  <td>{log.module}</td>
                  <td>
                    <span className="leave-type-chip">
                      <Check size={11} /> {log.action}
                    </span>
                  </td>
                  <td>{log.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
