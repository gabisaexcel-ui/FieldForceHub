import {
  Building2,
  CalendarRange,
  Check,
  Clock,
  Edit2,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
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
import {
  DEFAULT_APP_BRANDING,
  fetchAppBranding,
  fetchLetterheadConfig,
  getBrandInitials,
  saveAppBranding,
  uploadAppBrandLogo,
  type AppBrandingConfig,
} from "../../lib/orgConfigService";
import { resetAllOperationalData } from "../../lib/resetDataService";
import type { AuditLogEntry, CarryOverPolicy, DemoAccount } from "../../types";
import { appAlert, appConfirm } from "../AppDialog";
import { NumberInput } from "../NumericInput";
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

  // Branding Aplikasi & Perusahaan (Khusus Administrator)
  const [branding, setBranding] = useState<AppBrandingConfig>(DEFAULT_APP_BRANDING);
  const [uploadingBrandLogo, setUploadingBrandLogo] = useState(false);
  const [savingBranding, setSavingBranding] = useState(false);

  // Carry-Over per Tahun state
  const [carryOverList, setCarryOverList] = useState<CarryOverPolicy[]>([]);
  const [coYear, setCoYear] = useState<number>(() => new Date().getFullYear());
  const [coValidUntilMonth, setCoValidUntilMonth] = useState<number>(3);
  const [coMaxDays, setCoMaxDays] = useState<number>(2);
  const [coAnnualQuota, setCoAnnualQuota] = useState<number>(12);
  const [coMaxPerMonth, setCoMaxPerMonth] = useState<number>(2);
  const [savingCarryOver, setSavingCarryOver] = useState(false);

  const loadData = useCallback(async () => {
    const [s, policies, history, brand] = await Promise.all([
      fetchAttendanceSettings(),
      fetchCarryOverPolicies(),
      fetchAttendanceSettingsHistory(),
      fetchAppBranding(),
    ]);
    setSettings(s);
    setSavedSettingsSnapshot(s);
    setCarryOverList(policies);
    setSettingsHistory(history);
    setBranding(brand);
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
        "Data yang dihapus: Absensi, Cuti/Izin, SKP, Program Tracker, Expenses, Pelanggaran, Holiday, Notifikasi, & Audit Log.",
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

  const handleBrandLogoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBrandLogo(true);
    try {
      const uploaded = await uploadAppBrandLogo(file);
      const nextCfg: AppBrandingConfig = {
        ...branding,
        logoKey: uploaded.logoKey,
        logoName: uploaded.logoName,
        logoDataUrl: uploaded.logoDataUrl,
      };
      setBranding(nextCfg);
      const saved = await saveAppBranding(nextCfg, account.name);
      setBranding(saved);
      onToast(`Logo aplikasi "${file.name}" berhasil diperbarui!`);
    } catch (err: any) {
      await appAlert({
        tone: "danger",
        title: "Gagal Upload Logo",
        message: err?.message || "Gagal memproses file logo.",
      });
    } finally {
      setUploadingBrandLogo(false);
      e.target.value = "";
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranding(true);
    try {
      const saved = await saveAppBranding(branding, account.name);
      setBranding(saved);
      onToast(`Branding sistem "${saved.brandName} - ${saved.systemName}" berhasil disimpan!`);
    } finally {
      setSavingBranding(false);
    }
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • SETTING SISTEM</span>
          <h1 className="module-title">Setting Sistem &amp; Audit Trail</h1>
          <p className="module-desc">
            Kelola identitas branding perusahaan &amp; sistem, carry-over cuti per tahun, jam masuk &amp; toleransi kehadiran, matriks hak akses, dan log aktivitas.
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

      {/* PENGATURAN BRANDING PERUSAHAAN, LOGO & NAMA SISTEM (KHUSUS ADMINISTRATOR) */}
      <article className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-top-row">
          <div>
            <h2 className="panel-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Building2 size={17} className="text-blue" />
              Branding Perusahaan, Logo &amp; Nama Sistem
            </h2>
            <p className="muted-text" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Mengatur nama perusahaan, nama sistem, dan logo yang tampil di Sidebar, Topbar Mobile, Halaman Login, serta judul tab browser.
            </p>
          </div>
          <span className="count-pill">Administrator</span>
        </div>

        <div className="dual-col-panel-grid" style={{ marginTop: 12 }}>
          <form onSubmit={(e) => void handleSaveBranding(e)}>
            <div className="input-row-dual">
              <div className="input-group">
                <label>Nama Perusahaan:</label>
                <input
                  placeholder="Contoh: GFF BLESSCOM"
                  value={branding.brandName}
                  onChange={(e) => setBranding((p) => ({ ...p, brandName: e.target.value }))}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nama Sistem / Aplikasi:</label>
                <input
                  placeholder="Contoh: FieldForce Hub"
                  value={branding.systemName}
                  onChange={(e) => setBranding((p) => ({ ...p, systemName: e.target.value }))}
                  required
                />
              </div>
            </div>

            <div className="input-group">
              <label>Logo Aplikasi / Sidebar (PNG / JPG / SVG):</label>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <label
                  className="btn-soft-action"
                  style={{ cursor: uploadingBrandLogo ? "wait" : "pointer", margin: 0 }}
                >
                  <Upload size={14} />{" "}
                  {uploadingBrandLogo
                    ? "Mengupload..."
                    : branding.logoDataUrl
                    ? "Ganti Logo"
                    : "Upload Logo"}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingBrandLogo}
                    style={{ display: "none" }}
                    onChange={(e) => void handleBrandLogoPick(e)}
                  />
                </label>

                <button
                  type="button"
                  className="btn-soft-action"
                  onClick={async () => {
                    const lh = await fetchLetterheadConfig();
                    if (!lh.logoDataUrl) {
                      await appAlert({
                        tone: "info",
                        title: "Logo Kop Surat Belum Ada",
                        message: "Upload logo terlebih dahulu di menu Setting -> Kop Surat.",
                      });
                      return;
                    }
                    const nextCfg: AppBrandingConfig = {
                      ...branding,
                      logoKey: lh.logoKey,
                      logoName: lh.logoName || "logo-kop-surat.png",
                      logoDataUrl: lh.logoDataUrl,
                    };
                    setBranding(nextCfg);
                    const saved = await saveAppBranding(nextCfg, account.name);
                    setBranding(saved);
                    onToast("Logo Kop Surat berhasil diterapkan ke Sidebar & Login!");
                  }}
                >
                  Pakai Logo Kop Surat
                </button>

                {branding.logoDataUrl && (
                  <button
                    type="button"
                    className="btn-table-action danger"
                    onClick={async () => {
                      const nextCfg: AppBrandingConfig = {
                        ...branding,
                        logoKey: undefined,
                        logoName: undefined,
                        logoDataUrl: undefined,
                      };
                      setBranding(nextCfg);
                      const saved = await saveAppBranding(nextCfg, account.name);
                      setBranding(saved);
                      onToast("Logo aplikasi dihapus (kembali ke monogram inisial).");
                    }}
                  >
                    <Trash2 size={12} /> Hapus Logo
                  </button>
                )}
              </div>
            </div>

            <button type="submit" className="btn-primary-action" disabled={savingBranding}>
              <Save size={14} /> {savingBranding ? "Menyimpan..." : "Simpan Branding Sistem"}
            </button>
          </form>

          {/* Live Preview Sidebar Branding */}
          <div className="admin-brand-preview-card">
            <span className="admin-brand-preview-label">Live Preview Header Sidebar</span>
            <div className="admin-brand-preview-sidebar">
              <div className={`brand-mark-circle ${branding.logoDataUrl ? "has-logo" : ""}`}>
                {branding.logoDataUrl ? (
                  <img src={branding.logoDataUrl} alt={branding.brandName} />
                ) : (
                  <span className="brand-monogram">{getBrandInitials(branding.brandName)}</span>
                )}
              </div>
              <div className="brand-text">
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <strong>{branding.brandName || "NAMA PERUSAHAAN"}</strong>
                  <span className="badge-level-chip master" style={{ fontSize: 9, padding: "1px 5px" }}>
                    ADMIN
                  </span>
                </div>
                <small>{branding.systemName || "Nama Sistem"}</small>
              </div>
            </div>
            <small className="muted-text" style={{ display: "block", marginTop: 10 }}>
              Perubahan nama &amp; logo langsung aktif di seluruh akun (FC, MD, MDPS, Salesman, TS, KAM) secara realtime.
            </small>
          </div>
        </div>
      </article>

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
                <NumberInput
                  min={2024}
                  max={2050}
                  value={coYear}
                  onChange={setCoYear}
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
                <label>Maks. Hari Carry-Over:</label>
                <NumberInput
                  min={0}
                  max={12}
                  suffix="hari"
                  value={coMaxDays}
                  onChange={setCoMaxDays}
                  required
                />
              </div>

              <div className="input-group">
                <label>Jatah Cuti Tahunan:</label>
                <NumberInput
                  min={0}
                  max={30}
                  suffix="hari/thn"
                  value={coAnnualQuota}
                  onChange={setCoAnnualQuota}
                  required
                />
              </div>
            </div>

            <div className="input-group">
              <label>Maksimal Pengambilan Cuti per Bulan:</label>
              <NumberInput
                min={1}
                max={12}
                suffix="hari/bln"
                value={coMaxPerMonth}
                onChange={setCoMaxPerMonth}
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
                <label>Batas Aman / Safe:</label>
                <NumberInput
                  min={0}
                  suffix="menit"
                  value={settings.safeGraceMinutes}
                  onChange={(val) => setSettings((s) => ({ ...s, safeGraceMinutes: val }))}
                />
              </div>
            </div>

            <div className="input-row-dual">
              <div className="input-group">
                <label>Batas Alert Terlambat:</label>
                <NumberInput
                  min={1}
                  suffix="menit"
                  value={settings.alertThresholdMinutes}
                  onChange={(val) => setSettings((s) => ({ ...s, alertThresholdMinutes: val }))}
                />
              </div>
              <div className="input-group">
                <label>Batas Warning Sangat Terlambat:</label>
                <NumberInput
                  min={5}
                  suffix="menit"
                  value={settings.warningThresholdMinutes}
                  onChange={(val) => setSettings((s) => ({ ...s, warningThresholdMinutes: val }))}
                />
              </div>
            </div>

            <div className="input-group">
              <label>Buka Absensi Sebelum Jam Masuk (0 = tanpa batas):</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <NumberInput
                  min={0}
                  max={720}
                  suffix="mnt"
                  style={{ width: 135 }}
                  value={settings.earlyCheckInMinutes}
                  onChange={(val) =>
                    setSettings((s) => ({
                      ...s,
                      earlyCheckInMinutes: Math.max(0, val),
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
                    Presensi dibuka mulai <strong>{earlyPreview.openDisplayLabel}</strong> (
                    {formatEarlyWindowLabel(settings.earlyCheckInMinutes)} sebelum jam masuk{" "}
                    <strong>{settings.workStartTime.slice(0, 5)} WIB</strong>).{" "}
                    {earlyPreview.crossesMidnight
                      ? "Karena melewati tengah malam, absen sejak jam buka H-1 malam sebelumnya otomatis tercatat pada Tanggal Kerja hari berikutnya."
                      : "Sebelum jam tersebut tombol absen terkunci otomatis."}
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
                                ? `${prevOpen.openDisplayLabel} (${formatEarlyWindowLabel(h.prevEarlyCheckInMinutes)})`
                                : "Bebas"}
                            </span>
                            {" → "}
                            <strong>
                              {h.newEarlyCheckInMinutes > 0
                                ? `${newOpen.openDisplayLabel} (${formatEarlyWindowLabel(h.newEarlyCheckInMinutes)})`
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
                  <label>Buka Absensi (0 = Bebas):</label>
                  <NumberInput
                    min={0}
                    max={720}
                    suffix="mnt"
                    value={editHistEarly}
                    onChange={(val) => setEditHistEarly(Math.max(0, val))}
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
                  <label>Batas Aman / Safe:</label>
                  <NumberInput
                    min={0}
                    suffix="menit"
                    value={editHistSafe}
                    onChange={setEditHistSafe}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Batas Alert:</label>
                  <NumberInput
                    min={1}
                    suffix="menit"
                    value={editHistAlert}
                    onChange={setEditHistAlert}
                    required
                  />
                </div>
              </div>

              <div className="input-group">
                <label>Batas Warning Sangat Terlambat:</label>
                <NumberInput
                  min={5}
                  suffix="menit"
                  value={editHistWarn}
                  onChange={setEditHistWarn}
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
