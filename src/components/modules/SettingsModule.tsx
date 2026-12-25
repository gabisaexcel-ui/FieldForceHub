import { CalendarRange, Check, Clock, Edit2, Save, ShieldCheck, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  fetchAttendanceSettings,
  formatEarlyWindowLabel,
  getEarlyCheckInWindowInfo,
  type AttendanceSettings,
} from "../../lib/attendanceService";
import {
  deleteAttendanceSettingsHistory,
  deleteCarryOverPolicy,
  fetchAttendanceSettingsHistory,
  fetchCarryOverPolicies,
  saveAttendanceSettings,
  saveCarryOverPolicy,
  updateAttendanceSettingsHistoryItem,
  type AttendanceSettingHistoryItem,
} from "../../lib/masterDataService";
import { getAuditLogs } from "../../lib/notificationService";
import { resetAllOperationalData } from "../../lib/resetDataService";
import type { AuditLogEntry, CarryOverPolicy, DemoAccount } from "../../types";
import { appConfirm } from "../AppDialog";
import { SearchableSelect } from "../SearchableSelect";

const MONTH_OPTIONS = [
  { value: 0, label: "Nonaktif (Tidak Ada Carry-Over)" },
  { value: 1, label: "Januari (Batas akhir 31 Jan)" },
  { value: 2, label: "Februari (Batas akhir 28/29 Feb)" },
  { value: 3, label: "Maret (Batas akhir 31 Mar)" },
  { value: 4, label: "April (Batas akhir 30 Apr)" },
  { value: 5, label: "Mei (Batas akhir 31 Mei)" },
  { value: 6, label: "Juni (Batas akhir 30 Jun)" },
  { value: 7, label: "Juli (Batas akhir 31 Jul)" },
  { value: 8, label: "Agustus (Batas akhir 31 Agu)" },
  { value: 9, label: "September (Batas akhir 30 Sep)" },
  { value: 10, label: "Oktober (Batas akhir 31 Okt)" },
  { value: 11, label: "November (Batas akhir 30 Nov)" },
  { value: 12, label: "Desember (Berlaku sepanjang tahun)" },
];

const MONTH_SHORT_NAMES = [
  "Nonaktif",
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

const PERMISSION_MATRIX = [
  { role: "Administrator", absensi: "Penuh", cuti: "Approve Semua", skp: "Penuh", expenses: "Approve & Cair", users: "Kelola Semua Akun & Settings" },
  { role: "FC", absensi: "Check-in & Monitor", cuti: "Approve MD/MDPS & Cuti Sendiri", skp: "Generate, Review, Verifikasi", expenses: "Parkir+ATK & Approve/TF", users: "—" },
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
  const [savedSettingsSnapshot, setSavedSettingsSnapshot] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS);
  const [settingsChangeNote, setSettingsChangeNote] = useState("");
  const [settingsHistory, setSettingsHistory] = useState<AttendanceSettingHistoryItem[]>([]);
  const [editingHistory, setEditingHistory] = useState<AttendanceSettingHistoryItem | null>(null);
  const [editHistStart, setEditHistStart] = useState("08:00:00");
  const [editHistEarly, setEditHistEarly] = useState(120);
  const [editHistSafe, setEditHistSafe] = useState(2);
  const [editHistAlert, setEditHistAlert] = useState(2);
  const [editHistWarn, setEditHistWarn] = useState(30);
  const [editHistNote, setEditHistNote] = useState("");
  const [editHistApplyActive, setEditHistApplyActive] = useState(false);
  const [savingHistEdit, setSavingHistEdit] = useState(false);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [resetting, setResetting] = useState(false);

  // Carry-Over per Tahun state
  const [carryOverList, setCarryOverList] = useState<CarryOverPolicy[]>([]);
  const [coYear, setCoYear] = useState<number>(() => new Date().getFullYear());
  const [coValidUntilMonth, setCoValidUntilMonth] = useState<number>(3);
  const [coMaxDays, setCoMaxDays] = useState<number>(2);
  const [coAnnualQuota, setCoAnnualQuota] = useState<number>(12);
  const [coMaxPerMonth, setCoMaxPerMonth] = useState<number>(2);
  const [savingCarryOver, setSavingCarryOver] = useState(false);

  const loadData = useCallback(async () => {
    const [s, policies, history] = await Promise.all([
      fetchAttendanceSettings(),
      fetchCarryOverPolicies(),
      fetchAttendanceSettingsHistory(),
    ]);
    setSettings(s);
    setSavedSettingsSnapshot(s);
    setCarryOverList(policies);
    setSettingsHistory(history);
    setLogs(getAuditLogs());
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => {
      setLogs(getAuditLogs());
      void fetchCarryOverPolicies().then(setCarryOverList);
      void fetchAttendanceSettingsHistory().then(setSettingsHistory);
    };
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextHistory = await saveAttendanceSettings(
      settings,
      account.name,
      savedSettingsSnapshot,
      settingsChangeNote
    );
    setSavedSettingsSnapshot(settings);
    setSettingsHistory(nextHistory);
    setSettingsChangeNote("");
    onToast("Parameter jam masuk & batas buka absensi diperbarui (riwayat perubahan tersimpan)!");
  };

  const earlyPreview = getEarlyCheckInWindowInfo(settings.workStartTime.slice(0, 5), settings);

  const handleSaveCarryOver = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCarryOver(true);
    try {
      const next = await saveCarryOverPolicy(
        {
          year: coYear,
          annualQuota: coAnnualQuota,
          maxCarryOverDays: coMaxDays,
          validUntilMonth: coValidUntilMonth,
          maxDaysPerMonth: coMaxPerMonth,
        },
        account.name
      );
      setCarryOverList(next);
      onToast(
        `Aturan Carry-Over tahun ${coYear} (berlaku s/d ${MONTH_SHORT_NAMES[coValidUntilMonth]}) berhasil disimpan!`
      );
    } finally {
      setSavingCarryOver(false);
    }
  };

  const handleEditCarryOver = (p: CarryOverPolicy) => {
    setCoYear(p.year);
    setCoValidUntilMonth(p.validUntilMonth);
    setCoMaxDays(p.maxCarryOverDays);
    setCoAnnualQuota(p.annualQuota);
    setCoMaxPerMonth(p.maxDaysPerMonth);
  };

  const handleResetAllData = async () => {
    const ok = await appConfirm({
      tone: "danger",
      title: "Hapus Semua Data Operasional?",
      message:
        "Seluruh data operasional di Supabase & browser akan dikosongkan agar sistem bisa dicoba dari awal.",
      details: [
        "Data yang dihapus: Absensi, Cuti/Izin, SKP, Program Tracker, Sell Out, Expenses, Pelanggaran, Holiday, Notifikasi, & Audit Log.",
        "Akun login (profiles), Master SKU, dan Pengaturan Carry-Over tetap aman.",
      ],
      confirmLabel: "Ya, Hapus Semua",
      cancelLabel: "Batal",
    });
    if (!ok) return;
    setResetting(true);
    try {
      const res = await resetAllOperationalData();
      setLogs([]);
      if (res.success) {
        onToast("Semua data operasional berhasil dikosongkan! Sistem siap dicoba dari awal.");
      } else {
        onToast(`Reset selesai dengan catatan: ${res.errors.join(", ")}`);
      }
    } finally {
      setResetting(false);
    }
  };

  const openEditHistoryModal = (h: AttendanceSettingHistoryItem, isLatestRow: boolean) => {
    setEditingHistory(h);
    setEditHistStart(h.newWorkStartTime.slice(0, 8));
    setEditHistEarly(h.newEarlyCheckInMinutes);
    setEditHistSafe(h.newSafeGraceMinutes);
    setEditHistAlert(h.newAlertThresholdMinutes);
    setEditHistWarn(h.newWarningThresholdMinutes);
    setEditHistNote(h.note || "");
    // Jika mengedit baris riwayat terbaru (paling atas), otomatis centang terapkan sebagai aturan aktif
    setEditHistApplyActive(isLatestRow);
  };

  const handleSaveEditHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHistory) return;
    setSavingHistEdit(true);
    try {
      const next = await updateAttendanceSettingsHistoryItem(
        editingHistory.id,
        {
          newWorkStartTime: editHistStart,
          newEarlyCheckInMinutes: editHistEarly,
          newSafeGraceMinutes: editHistSafe,
          newAlertThresholdMinutes: editHistAlert,
          newWarningThresholdMinutes: editHistWarn,
          note: editHistNote,
        },
        account.name,
        editHistApplyActive
      );
      setSettingsHistory(next);
      if (editHistApplyActive) {
        const refreshed = await fetchAttendanceSettings();
        setSettings(refreshed);
        setSavedSettingsSnapshot(refreshed);
      }
      setEditingHistory(null);
      onToast(
        editHistApplyActive
          ? "Riwayat diperbarui & langsung diterapkan sebagai aturan jam aktif!"
          : "Data riwayat perubahan jam berhasil diperbarui!"
      );
    } finally {
      setSavingHistEdit(false);
    }
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • SETTINGS &amp; AUDIT</span>
          <h1 className="module-title">Settings, Carry-Over Cuti &amp; Audit Trail</h1>
          <p className="module-desc">
            Konfigurasi aturan carry-over cuti per tahun, jam masuk &amp; toleransi kehadiran, matriks hak akses, dan log aktivitas sistem.
          </p>
        </div>

        <button
          type="button"
          className="btn-primary-action danger"
          disabled={resetting}
          onClick={() => void handleResetAllData()}
        >
          <Trash2 size={15} /> {resetting ? "Menghapus Data..." : "Hapus Semua Data Operasional"}
        </button>
      </div>

      {/* PENGATURAN CARRY-OVER CUTI PER TAHUN (KHUSUS ADMINISTRATOR) */}
      <article className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-top-row">
          <div>
            <h2 className="panel-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <CalendarRange size={17} className="text-blue" />
              Pengaturan Carry-Over &amp; Kuota Cuti per Tahun
            </h2>
            <p className="muted-text" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Atur sampai bulan berapa sisa cuti tahun lalu (carry-over) masih berlaku untuk masing-masing tahun. Tahun yang belum diatur otomatis memakai default (12 hr/thn, carry-over 2 hr s/d Maret, max 2 hr/bln).
            </p>
          </div>
          <span className="count-pill">{carryOverList.length} Tahun Diatur</span>
        </div>

        <div className="dashboard-bottom-dual-grid" style={{ marginTop: 14 }}>
          <form onSubmit={handleSaveCarryOver}>
            <div className="input-row-dual">
              <div className="input-group">
                <label>Tahun Berlaku:</label>
                <input
                  type="number"
                  min={2024}
                  max={2050}
                  value={coYear}
                  onChange={(e) => setCoYear(Number(e.target.value))}
                  required
                />
              </div>

              <div className="input-group">
                <label>Carry-Over Berlaku Sampai Bulan:</label>
                <SearchableSelect
                  value={String(coValidUntilMonth)}
                  onChange={(v) => setCoValidUntilMonth(Number(v))}
                  placeholder="Cari bulan batas carry-over..."
                  options={MONTH_OPTIONS.map((m) => ({
                    value: String(m.value),
                    label: m.label,
                  }))}
                />
              </div>
            </div>

            <div className="input-row-dual">
              <div className="input-group">
                <label>Maks. Hari Carry-Over (hari):</label>
                <input
                  type="number"
                  min={0}
                  max={12}
                  value={coMaxDays}
                  onChange={(e) => setCoMaxDays(Number(e.target.value))}
                  required
                />
              </div>

              <div className="input-group">
                <label>Jatah Cuti Tahunan (hari/thn):</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={coAnnualQuota}
                  onChange={(e) => setCoAnnualQuota(Number(e.target.value))}
                  required
                />
              </div>
            </div>

            <div className="input-group">
              <label>Maksimal Pengambilan Cuti per Bulan (hari/bln):</label>
              <input
                type="number"
                min={1}
                max={12}
                value={coMaxPerMonth}
                onChange={(e) => setCoMaxPerMonth(Number(e.target.value))}
                required
              />
            </div>

            <button type="submit" className="btn-primary-action" disabled={savingCarryOver}>
              <Save size={14} /> {savingCarryOver ? "Menyimpan..." : `Simpan Aturan Tahun ${coYear}`}
            </button>
          </form>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Tahun</th>
                  <th>Carry-Over s/d</th>
                  <th>Maks. Carry-Over</th>
                  <th>Jatah / Thn</th>
                  <th>Max / Bln</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {carryOverList.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                      Belum ada aturan khusus per tahun. Semua tahun saat ini memakai default: <strong>12 hr/thn, carry-over 2 hr s/d Maret, max 2 hr/bln</strong>.
                    </td>
                  </tr>
                ) : (
                  carryOverList.map((p) => (
                    <tr key={p.year}>
                      <td><strong>{p.year}</strong></td>
                      <td>
                        <span className="leave-type-chip">
                          {p.validUntilMonth === 0
                            ? "Nonaktif"
                            : `s/d ${MONTH_SHORT_NAMES[p.validUntilMonth]}`}
                        </span>
                      </td>
                      <td><strong>{p.maxCarryOverDays} hari</strong></td>
                      <td>{p.annualQuota} hari</td>
                      <td>{p.maxDaysPerMonth} hari</td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => handleEditCarryOver(p)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn-table-action danger"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "danger",
                                title: `Hapus Aturan Carry-Over ${p.year}?`,
                                message: `Aturan khusus tahun ${p.year} akan dihapus dan otomatis kembali menggunakan aturan default (12 hr/thn, carry-over 2 hr s/d Maret).`,
                                confirmLabel: "Ya, Hapus",
                              });
                              if (!ok) return;
                              const next = await deleteCarryOverPolicy(p.year, account.name);
                              setCarryOverList(next);
                              onToast(`Aturan tahun ${p.year} dihapus (kembali ke default).`);
                            }}
                          >
                            <Trash2 size={12} /> Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </article>

      <div className="dashboard-bottom-dual-grid">
        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">
              <Clock size={16} /> Aturan Jam Masuk &amp; Toleransi Absensi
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

            <div className="input-group">
              <label>Buka Absensi Sebelum Jam Masuk (H-Menit; 0 = tanpa batas):</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="number"
                  min={0}
                  max={720}
                  step={15}
                  style={{ width: 110 }}
                  value={settings.earlyCheckInMinutes}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      earlyCheckInMinutes: Math.max(0, Number(e.target.value)),
                    }))
                  }
                />
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[
                    { label: "H-1 Jam", val: 60 },
                    { label: "H-2 Jam", val: 120 },
                    { label: "H-3 Jam", val: 180 },
                    { label: "Bebas", val: 0 },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      className={`personal-range-btn ${
                        settings.earlyCheckInMinutes === preset.val ? "active" : ""
                      }`}
                      onClick={() =>
                        setSettings((s) => ({ ...s, earlyCheckInMinutes: preset.val }))
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <small
                style={{
                  display: "block",
                  marginTop: 6,
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  color: "#1e40af",
                  fontSize: 11.5,
                }}
              >
                {settings.earlyCheckInMinutes > 0 ? (
                  <>
                    Presensi dibuka mulai <strong>{earlyPreview.openTimeStr} WIB</strong> (
                    {formatEarlyWindowLabel(settings.earlyCheckInMinutes)} sebelum jam masuk{" "}
                    <strong>{settings.workStartTime.slice(0, 5)} WIB</strong>). Sebelum jam tersebut
                    tombol absen terkunci otomatis.
                  </>
                ) : (
                  <>
                    Mode <strong>Tanpa Batas</strong>: presensi bisa dilakukan kapan saja sebelum jam
                    masuk <strong>{settings.workStartTime.slice(0, 5)} WIB</strong>.
                  </>
                )}
              </small>
            </div>

            <div className="input-group">
              <label>Catatan / Alasan Perubahan (opsional, tercatat di History):</label>
              <input
                type="text"
                value={settingsChangeNote}
                onChange={(e) => setSettingsChangeNote(e.target.value)}
                placeholder="Contoh: Penyesuaian jam masuk Ramadhan / event lapangan..."
              />
            </div>

            <button type="submit" className="btn-primary-action">
              <Save size={14} /> Simpan Aturan Absensi
            </button>
            <p className="muted-text" style={{ margin: "8px 0 0", fontSize: 11.5 }}>
              Data presensi lama tetap tersimpan utuh sesuai jam check-in aslinya; perubahan hanya berlaku untuk presensi berikutnya.
            </p>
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
                  <th>Cuti &amp; Izin</th>
                  <th>SKP</th>
                  <th>Expenses</th>
                  <th>Kelola Akun</th>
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
                    <td>{row.users}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </div>

      {/* RIWAYAT PERUBAHAN JAM MASUK & ATURAN ABSENSI */}
      <article className="panel" style={{ marginTop: 18 }}>
        <div className="panel-top-row">
          <div>
            <h2 className="panel-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Clock size={16} className="text-blue" />
              Riwayat Perubahan Jam Masuk &amp; Aturan Absensi
            </h2>
            <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
              Mencatat setiap perubahan jam masuk baku, batas jam buka absensi (H-jam), dan toleransi. Data presensi lama tetap tersimpan utuh sesuai jam check-in aslinya.
            </p>
          </div>
          <span className="count-pill">{settingsHistory.length} Riwayat</span>
        </div>
        <div className="table-scroll">
          <table>
              <thead>
                <tr>
                  <th>Waktu Perubahan</th>
                  <th>Diubah Oleh</th>
                  <th>Jam Masuk (Lama &rarr; Baru)</th>
                  <th>Jam Buka Absensi</th>
                  <th>Toleransi (Safe / Alert / Warning)</th>
                  <th>Catatan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {settingsHistory.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 22 }} className="muted-text">
                      Belum ada riwayat perubahan jam masuk. Setiap kali tombol <strong>Simpan Aturan Absensi</strong> diklik, perubahannya otomatis tercatat di sini.
                    </td>
                  </tr>
                ) : (
                  settingsHistory.map((h, hIdx) => {
                    const isLatestRow = hIdx === 0;
                    const prevOpen = getEarlyCheckInWindowInfo(h.prevWorkStartTime.slice(0, 5), {
                      ...DEFAULT_ATTENDANCE_SETTINGS,
                      workStartTime: h.prevWorkStartTime,
                      earlyCheckInMinutes: h.prevEarlyCheckInMinutes,
                    });
                    const newOpen = getEarlyCheckInWindowInfo(h.newWorkStartTime.slice(0, 5), {
                      ...DEFAULT_ATTENDANCE_SETTINGS,
                      workStartTime: h.newWorkStartTime,
                      earlyCheckInMinutes: h.newEarlyCheckInMinutes,
                    });
                    return (
                      <tr key={h.id}>
                        <td className="muted-text" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                          {new Date(h.changedAt).toLocaleString("id-ID", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          WIB
                        </td>
                        <td>
                          <strong>{h.changedBy}</strong>
                          {isLatestRow && (
                            <span
                              style={{
                                display: "inline-block",
                                marginLeft: 6,
                                fontSize: 10,
                                fontWeight: 700,
                                padding: "1px 6px",
                                borderRadius: 999,
                                background: "#dbeafe",
                                color: "#1d4ed8",
                              }}
                            >
                              Terbaru
                            </span>
                          )}
                        </td>
                        <td>
                          <span className="muted-text">{h.prevWorkStartTime.slice(0, 5)}</span>
                          {" → "}
                          <strong style={{ color: "#1d4ed8" }}>{h.newWorkStartTime.slice(0, 5)} WIB</strong>
                        </td>
                        <td style={{ fontSize: 12 }}>
                          <div>
                            <span className="muted-text">
                              {h.prevEarlyCheckInMinutes > 0
                                ? `${prevOpen.openTimeStr} (${formatEarlyWindowLabel(h.prevEarlyCheckInMinutes)})`
                                : "Bebas"}
                            </span>
                            {" → "}
                            <strong>
                              {h.newEarlyCheckInMinutes > 0
                                ? `${newOpen.openTimeStr} WIB (${formatEarlyWindowLabel(h.newEarlyCheckInMinutes)})`
                                : "Tanpa Batas"}
                            </strong>
                          </div>
                        </td>
                        <td style={{ fontSize: 12 }}>
                          Safe ≤ {h.newSafeGraceMinutes}m • Alert &gt; {h.newAlertThresholdMinutes}m • Warn &gt;{" "}
                          {h.newWarningThresholdMinutes}m
                        </td>
                        <td className="muted-text">{h.note || "-"}</td>
                        <td>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => openEditHistoryModal(h, isLatestRow)}
                            >
                              <Edit2 size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "danger",
                                  title: "Hapus Riwayat Perubahan Jam?",
                                  message: `Yakin ingin menghapus catatan riwayat perubahan jam masuk (${h.newWorkStartTime.slice(0, 5)} WIB)? Data presensi yang sudah ada tidak terpengaruh.`,
                                  confirmLabel: "Ya, Hapus",
                                });
                                if (!ok) return;
                                const next = await deleteAttendanceSettingsHistory(
                                  h.id,
                                  account.name
                                );
                                setSettingsHistory(next);
                                onToast("Riwayat perubahan jam dihapus.");
                              }}
                            >
                              <Trash2 size={12} /> Hapus
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
          </table>
        </div>
      </article>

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
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                    Belum ada catatan aktivitas di audit trail.
                  </td>
                </tr>
              ) : (
                logs.slice(0, 30).map((log) => (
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </article>
      {/* Modal Edit Riwayat Perubahan Jam Masuk (Full Fields) */}
      {editingHistory && (
        <div className="modal-backdrop" onClick={() => setEditingHistory(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Edit Data Riwayat Perubahan Jam Masuk</h3>
              <button
                type="button"
                className="close-btn"
                onClick={() => setEditingHistory(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveEditHistory(e)}>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Jam Masuk (WIB):</label>
                  <input
                    type="time"
                    step="1"
                    value={editHistStart}
                    onChange={(e) => setEditHistStart(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Buka Absensi (H-Menit; 0 = Bebas):</label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    step={15}
                    value={editHistEarly}
                    onChange={(e) => setEditHistEarly(Math.max(0, Number(e.target.value)))}
                    required
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {[
                  { label: "H-1 Jam (60m)", val: 60 },
                  { label: "H-2 Jam (120m)", val: 120 },
                  { label: "H-3 Jam (180m)", val: 180 },
                  { label: "Bebas (0m)", val: 0 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    className={`personal-range-btn ${editHistEarly === preset.val ? "active" : ""}`}
                    onClick={() => setEditHistEarly(preset.val)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Batas Aman / Safe (menit):</label>
                  <input
                    type="number"
                    min={0}
                    value={editHistSafe}
                    onChange={(e) => setEditHistSafe(Number(e.target.value))}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Batas Alert (menit):</label>
                  <input
                    type="number"
                    min={1}
                    value={editHistAlert}
                    onChange={(e) => setEditHistAlert(Number(e.target.value))}
                    required
                  />
                </div>
              </div>

              <div className="input-group">
                <label>Batas Warning Sangat Terlambat (menit):</label>
                <input
                  type="number"
                  min={5}
                  value={editHistWarn}
                  onChange={(e) => setEditHistWarn(Number(e.target.value))}
                  required
                />
              </div>

              <div className="input-group">
                <label>Catatan / Alasan Perubahan:</label>
                <input
                  type="text"
                  value={editHistNote}
                  onChange={(e) => setEditHistNote(e.target.value)}
                  placeholder="Contoh: Penyesuaian jam kerja shift pagi..."
                />
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12.5,
                  color: "#1e40af",
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  padding: "9px 12px",
                  borderRadius: 10,
                  cursor: "pointer",
                  marginBottom: 12,
                }}
              >
                <input
                  type="checkbox"
                  checked={editHistApplyActive}
                  onChange={(e) => setEditHistApplyActive(e.target.checked)}
                />
                <span>
                  Sekalian terapkan perubahan ini sebagai <strong>Aturan Jam Aktif</strong> sekarang
                </span>
              </label>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditingHistory(null)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action"
                  disabled={savingHistEdit}
                >
                  <Save size={14} /> {savingHistEdit ? "Menyimpan..." : "Simpan Perubahan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
