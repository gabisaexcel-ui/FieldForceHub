import { appAlert, appConfirm } from "./AppDialog";
import {
  Camera,
  Edit2,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  MapPin,
  RefreshCw,
  Search,
  Trash2,
  UserPen,
  UserPlus,
  X,
} from "lucide-react";
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAdministrator, roleBadgeLabel } from "../lib/access";
import {
  fetchTodayAttendance,
  checkUserCheckedInToday,
  type LiveAttendanceItem,
} from "../lib/attendanceService";
import {
  fetchAllAccounts,
  registerNewAccount,
  updateAccountCredentials,
  deleteAccount,
  operationalDivisions,
  divisionMeta,
} from "../lib/authService";
import { getAreaOptions } from "../lib/masterDataService";
import type {
  DemoAccount,
  ModuleKey,
  OperationalRole,
} from "../types";
import { ProfileModal } from "./ProfileModal";
import { SearchableSelect } from "./SearchableSelect";

// Loader per modul agar bisa di-preload saat hover/focus menu (0ms jeda saat klik!)
const moduleLoaders: Partial<Record<ModuleKey, () => Promise<unknown>>> = {
  dashboard: () => import("./modules/DashboardModule"),
  attendance: () =>
    Promise.all([
      import("./modules/AttendanceRekapPanel"),
      import("./AttendanceCheckinSection"),
    ]),
  leave: () => import("./modules/LeaveModule"),
  skp: () => import("./modules/SkpModule"),
  programs: () => import("./modules/ProgramsModule"),
  expenses: () => import("./modules/ExpensesModule"),
  violations: () => import("./modules/ViolationsModule"),
  reports: () => import("./modules/ReportsModule"),
  "master-data": () => import("./modules/MasterDataModule"),
  settings: () => import("./modules/SettingsModule"),
};

const preloadedModules = new Set<ModuleKey>();

export function preloadModuleChunk(key: ModuleKey) {
  if (preloadedModules.has(key)) return;
  const loader = moduleLoaders[key];
  if (!loader) return;
  preloadedModules.add(key);
  void loader();
}

// Code-splitting per modul agar initial load & navigasi jauh lebih ringan di desktop maupun HP
const AttendanceCheckinSection = lazy(() =>
  import("./AttendanceCheckinSection").then((m) => ({ default: m.AttendanceCheckinSection }))
);
const AttendanceRekapPanel = lazy(() =>
  import("./modules/AttendanceRekapPanel").then((m) => ({ default: m.AttendanceRekapPanel }))
);
const DashboardModule = lazy(() =>
  import("./modules/DashboardModule").then((m) => ({ default: m.DashboardModule }))
);
const ExpensesModule = lazy(() =>
  import("./modules/ExpensesModule").then((m) => ({ default: m.ExpensesModule }))
);
const LeaveModule = lazy(() =>
  import("./modules/LeaveModule").then((m) => ({ default: m.LeaveModule }))
);
const MasterDataModule = lazy(() =>
  import("./modules/MasterDataModule").then((m) => ({ default: m.MasterDataModule }))
);
const ProgramsModule = lazy(() =>
  import("./modules/ProgramsModule").then((m) => ({ default: m.ProgramsModule }))
);
const ReportsModule = lazy(() =>
  import("./modules/ReportsModule").then((m) => ({ default: m.ReportsModule }))
);
const SettingsModule = lazy(() =>
  import("./modules/SettingsModule").then((m) => ({ default: m.SettingsModule }))
);
const SkpModule = lazy(() =>
  import("./modules/SkpModule").then((m) => ({ default: m.SkpModule }))
);
const ViolationsModule = lazy(() =>
  import("./modules/ViolationsModule").then((m) => ({ default: m.ViolationsModule }))
);

function ModuleLoadingFallback() {
  return (
    <div className="module-lazy-fallback" role="status" aria-live="polite">
      <div className="module-lazy-spinner" />
      <span>Memuat modul...</span>
    </div>
  );
}

interface PageContentProps {
  active: ModuleKey;
  account: DemoAccount;
  onToast: (message: string) => void;
  onNavigate?: (key: ModuleKey) => void;
  onAccountChange?: (account: DemoAccount) => void;
}

/* =========================================================================
   MODUL ABSENSI & FORMAT REKAP ABSEN BULANAN
   ========================================================================= */
function AttendanceModule({
  account,
  onToast,
  onAccountChange,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
  onAccountChange?: (account: DemoAccount) => void;
}) {
  const [tab, setTab] = useState<"rekap" | "checkin">("rekap");
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [liveAttendanceList, setLiveAttendanceList] = useState<LiveAttendanceItem[]>([]);

  const loadAttendance = useCallback(async () => {
    try {
      const list = await fetchTodayAttendance();
      setLiveAttendanceList(list);
      await checkUserCheckedInToday(account);
    } catch (err) {
      console.warn("Gagal refresh presensi:", err);
    }
  }, [account]);

  useEffect(() => {
    void loadAttendance();
  }, [loadAttendance]);

  useEffect(() => {
    const handleSync = () => {
      void loadAttendance();
    };
    window.addEventListener("fieldforce:attendance-updated", handleSync);
    window.addEventListener("fieldforce:data-changed", handleSync);
    return () => {
      window.removeEventListener("fieldforce:attendance-updated", handleSync);
      window.removeEventListener("fieldforce:data-changed", handleSync);
    };
  }, [loadAttendance]);

  return (
    <div className="module-container">
      <article className="panel user-profile-identity-card">
        <div className="identity-card-left">
          <div className={`avatar-circle large level-${account.level}`}>
            {account.initials}
          </div>
          <div className="identity-info-block">
            <div className="identity-name-row">
              <h2>{account.name}</h2>
              <span className={`role-tag-pill ${account.level === "master" ? "fc" : account.role.toLowerCase()}`}>
                {roleBadgeLabel(account)}
              </span>
              <span className="gender-badge-pill">
                {account.gender || "Laki-laki"}
              </span>
            </div>
            <div className="identity-tags-row">
              <span><strong>Posisi:</strong> {account.position || roleBadgeLabel(account)}</span>
              <span><strong>Area:</strong> {account.area}</span>
              <span><strong>Kode:</strong> {account.code || account.id}</span>
              <span><strong>WA:</strong> {account.phone || "—"}</span>
            </div>
            <div className="identity-address-row">
              <MapPin size={14} className="text-blue" />
              <span>{account.address || "Alamat domisili belum diatur"}</span>
              {account.mapsUrl && (
                <a
                  href={account.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link-maps-pill"
                >
                  <ExternalLink size={12} /> Buka Titik Maps
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="identity-card-right">
          <button
            className="btn-edit-profile-action"
            onClick={() => setProfileModalOpen(true)}
          >
            <UserPen size={15} /> Edit Data Diri Saya
          </button>
        </div>
      </article>

      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">WORKFORCE MANAGEMENT</span>
          <h1 className="module-title">Absensi & Format Rekap Absen</h1>
          <p className="module-desc">
            Monitoring kehadiran bulanan, selfie check-in, GPS latitude-longitude, Holiday Setting, dan Format Rekap Absen Excel/PDF.
          </p>
        </div>

        <div className="header-action-group">
          <button
            className={`pill-tab-toggle ${tab === "rekap" ? "active" : ""}`}
            onClick={() => setTab("rekap")}
          >
            <FileSpreadsheet size={15} /> Format Rekap Excel
          </button>
          <button
            className={`pill-tab-toggle ${tab === "checkin" ? "active" : ""}`}
            onClick={() => setTab("checkin")}
          >
            <Camera size={15} /> Presensi Harian & GPS
          </button>
        </div>
      </div>

      <Suspense fallback={<ModuleLoadingFallback />}>
        {tab === "rekap" ? (
          <AttendanceRekapPanel account={account} onToast={onToast} />
        ) : (
          <AttendanceCheckinSection
            account={account}
            liveList={liveAttendanceList}
            onToast={onToast}
            onRefresh={loadAttendance}
          />
        )}
      </Suspense>

      <ProfileModal
        account={account}
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        onSave={(updated) => onAccountChange?.(updated)}
        onToast={onToast}
      />
    </div>
  );
}

/* =========================================================================
   MODUL KELOLA AKUN & ROLE (FULL DI ADMINISTRATOR)
   ========================================================================= */
function UsersModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
}) {
  const isAdmin = isAdministrator(account);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [accountsList, setAccountsList] = useState<DemoAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [showPasswords, setShowPasswords] = useState<Record<string, boolean>>({});

  // State Modal Buat Akun Baru
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("123");
  const [newFullName, setNewFullName] = useState("");
  const [newRole, setNewRole] = useState<OperationalRole>("FC");
  const [newArea, setNewArea] = useState("Surabaya");
  const [newPhone, setNewPhone] = useState("");
  const [submittingCreate, setSubmittingCreate] = useState(false);

  // State Modal Edit Akun
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [targetAccount, setTargetAccount] = useState<DemoAccount | null>(null);
  const [editPassword, setEditPassword] = useState("");
  const [editRole, setEditRole] = useState<OperationalRole>("FC");
  const [submittingEdit, setSubmittingEdit] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAllAccounts();
      setAccountsList(data);
    } catch (err) {
      console.warn("Gagal memuat daftar akun:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const togglePasswordVisibility = (code: string) => {
    setShowPasswords((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const handleOpenCreateModal = () => {
    setNewRole("FC");
    setNewPassword("123");
    setCreateModalOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingCreate(true);
    try {
      await registerNewAccount({
        username: newUsername,
        password: newPassword,
        fullName: newFullName,
        division: newRole,
        level: newRole === "ALL" ? "master" : "user",
        area: newRole === "ALL" ? "Nasional" : newArea,
        phone: newPhone,
        creatorAccount: account,
      });

      onToast(`Akun @${newUsername} berhasil didaftarkan!`);
      setCreateModalOpen(false);
      setNewUsername("");
      setNewPassword("123");
      setNewFullName("");
      setNewPhone("");
      await loadAccounts();
    } catch (err: any) {
      await appAlert({
        tone: "error",
        title: "Gagal Membuat Akun",
        message: err?.message || "Gagal membuat akun baru.",
      });
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleOpenEdit = (acc: DemoAccount) => {
    setTargetAccount(acc);
    setEditPassword("");
    setEditRole(acc.level === "master" ? "ALL" : acc.role);
    setEditModalOpen(true);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetAccount) return;
    setSubmittingEdit(true);

    try {
      const success = await updateAccountCredentials(
        targetAccount.id,
        targetAccount.code || targetAccount.username || targetAccount.id,
        editPassword,
        editRole,
        editRole === "ALL" ? "master" : "user"
      );

      if (success) {
        onToast(`Akun @${targetAccount.username || targetAccount.code} berhasil diperbarui!`);
        setEditModalOpen(false);
        await loadAccounts();
      } else {
        await appAlert({
          tone: "error",
          title: "Gagal Memperbarui Akun",
          message: "Gagal memperbarui akun di Supabase.",
        });
      }
    } catch (err: any) {
      await appAlert({
        tone: "error",
        title: "Gagal Memperbarui Akun",
        message: err?.message || "Terjadi kesalahan saat update akun.",
      });
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleDelete = async (acc: DemoAccount) => {
    const confirmDelete = await appConfirm({
      tone: "danger",
      title: `Hapus Akun @${acc.username || acc.code}?`,
      message: `Yakin ingin menghapus akun "${acc.name}" (${acc.role}) secara permanen dari Supabase?`,
      confirmLabel: "Ya, Hapus Akun",
    });
    if (!confirmDelete) return;

    const success = await deleteAccount(acc.code || acc.username || acc.id);
    if (success) {
      onToast(`Akun @${acc.username || acc.code} berhasil dihapus dari Supabase.`);
      await loadAccounts();
    } else {
      await appAlert({
        tone: "error",
        title: "Gagal Menghapus Akun",
        message: "Gagal menghapus akun di Supabase.",
      });
    }
  };

  const areaOptions = useMemo(
    () => getAreaOptions([newArea, ...accountsList.map((a) => a.area)]),
    [newArea, accountsList]
  );

  const filtered = useMemo(() => {
    return accountsList.filter((m) => {
      const matchRole =
        roleFilter === "ALL"
          ? true
          : roleFilter === "ADMIN"
          ? m.level === "master"
          : m.level !== "master" && m.role === roleFilter;
      const matchSearch =
        search === "" ||
        m.name.toLowerCase().includes(search.toLowerCase()) ||
        (m.username && m.username.toLowerCase().includes(search.toLowerCase())) ||
        (m.code && m.code.toLowerCase().includes(search.toLowerCase())) ||
        m.area.toLowerCase().includes(search.toLowerCase());
      return matchRole && matchSearch;
    });
  }, [accountsList, roleFilter, search]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRATOR • KELOLA AKUN</span>
          <h1 className="module-title">Daftar Akun & Role Sistem</h1>
          <p className="module-desc">
            Seluruh pendaftaran, perubahan role, ganti password, dan penghapusan akun dikelola terpusat oleh Administrator.
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <button
            className="btn-soft-action"
            onClick={() => void loadAccounts()}
            title="Muat Ulang Data Akun dari Supabase"
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh Data
          </button>
          {isAdmin && (
            <button
              className="btn-primary-action"
              onClick={handleOpenCreateModal}
            >
              <UserPlus size={15} /> Buat Akun Baru
            </button>
          )}
        </div>
      </div>

      {/* Info Banner */}
      <div className="account-info-banner">
        <div className="account-info-icon">
          <KeyRound size={20} />
        </div>
        <div className="account-info-content">
          <strong>Struktur Role Langsung (Terpusat di Administrator)</strong>
          <p>
            Tidak ada pembagian admin/user per divisi. Pengelolaan akun & pengaturan sistem sepenuhnya berada di <strong>Administrator</strong>, sedangkan role operasional langsung memakai <strong>FC, MD, MDPS, Salesman, TS,</strong> dan <strong>KAM</strong>.
          </p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="table-controls-bar">
        <div className="search-field-rounded">
          <Search size={15} />
          <input
            placeholder="Cari username (@), nama lengkap, kota, nomor WA..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="role-tabs-segmented">
          {[
            { key: "ALL", label: "Semua" },
            { key: "ADMIN", label: "Administrator" },
            { key: "FC", label: "FC" },
            { key: "MD", label: "MD" },
            { key: "MDPS", label: "MDPS" },
            { key: "Salesman", label: "Salesman" },
            { key: "TS", label: "TS" },
            { key: "KAM", label: "KAM" },
          ].map((r) => (
            <button
              key={r.key}
              className={roleFilter === r.key ? "active" : ""}
              onClick={() => setRoleFilter(r.key)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Accounts Table */}
      <article className="panel">
        <div className="panel-top-row">
          <h2 className="panel-title">Daftar Akun Terdaftar</h2>
          <span className="count-pill">{filtered.length} Akun Aktif</span>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th>Username Akun</th>
                <th>Password</th>
                <th>Nama Lengkap</th>
                <th>Area Penugasan</th>
                <th>Jabatan / Posisi</th>
                <th>WhatsApp</th>
                {isAdmin && <th style={{ textAlign: "right" }}>Aksi Akun</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} style={{ textAlign: "center", padding: "32px", color: "var(--color-muted)" }}>
                    <RefreshCw size={20} className="spin" style={{ margin: "0 auto 8px" }} />
                    <div>Memuat akun dari Supabase database...</div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} style={{ textAlign: "center", padding: "32px", color: "var(--color-muted)" }}>
                    Tidak ada akun yang sesuai dengan filter pencarian.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const accCode = item.code || item.username || item.id;
                  const isPassVisible = Boolean(showPasswords[accCode]);
                  const passVal = item.password || "••••••••";

                  return (
                    <tr key={accCode}>
                      <td>
                        <span className={`role-tag-pill ${item.level === "master" ? "fc" : item.role.toLowerCase()}`}>
                          {roleBadgeLabel(item)}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <KeyRound size={13} className="text-muted" />
                          <strong style={{ color: "var(--color-primary-link)" }}>
                            @{item.username || item.code}
                          </strong>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <code
                            title={isPassVisible ? passVal : undefined}
                            style={{
                              display: "inline-block",
                              background: "rgba(0,0,0,0.05)",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              maxWidth: "120px",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              verticalAlign: "middle",
                            }}
                          >
                            {isPassVisible ? passVal : "••••••"}
                          </code>
                          <button
                            type="button"
                            className="btn-icon-tiny"
                            onClick={() => togglePasswordVisibility(accCode)}
                            title={isPassVisible ? "Sembunyikan password" : "Lihat hash/password"}
                          >
                            {isPassVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <div className="avatar-chip small">{item.initials}</div>
                          <strong>{item.name}</strong>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                          <MapPin size={13} className="text-muted" />
                          <span>{item.area}</span>
                        </div>
                      </td>
                      <td>{item.position || "—"}</td>
                      <td>{item.phone || "—"}</td>
                      {isAdmin && (
                        <td style={{ textAlign: "right" }}>
                          <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                            <button
                              className="btn-table-action"
                              onClick={() => handleOpenEdit(item)}
                              title="Ubah Role atau Password"
                            >
                              <Edit2 size={13} /> Edit
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={() => void handleDelete(item)}
                              title="Hapus Akun Ini"
                            >
                              <Trash2 size={13} /> Hapus
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* ================= MODAL BUAT AKUN BARU ================= */}
      {createModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: "560px" }}>
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <UserPlus size={18} className="text-primary-link" />
                <h3>Buat Akun Baru</h3>
              </div>
              <button className="close-btn" onClick={() => setCreateModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} style={{ padding: "16px 20px" }}>
              <div className="login-inputs-grid">
                <div className="login-input-group">
                  <label>Username Baru:</label>
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="Contoh: rudi_md / budi_fc"
                    required
                    autoFocus
                  />
                </div>

                <div className="login-input-group">
                  <label>Password:</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Password akun (default: 123)"
                    required
                  />
                </div>

                <div className="login-input-group full-width">
                  <label>Nama Lengkap:</label>
                  <input
                    type="text"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Nama personil manpower"
                    required
                  />
                </div>

                <div className="login-input-group full-width">
                  <label>Role Akun:</label>
                  <SearchableSelect
                    value={newRole}
                    onChange={(v) => setNewRole(v as OperationalRole)}
                    placeholder="Cari role akun..."
                    options={[
                      { value: "ALL", label: "Administrator - Kendali Penuh Sistem", badge: "ADMIN" },
                      ...operationalDivisions.map((d) => ({
                        value: d,
                        label: `${d} - ${divisionMeta[d]?.name || d}`,
                        badge: d,
                      })),
                    ]}
                  />
                </div>

                <div className="login-input-group">
                  <label>Kota / Area Wilayah:</label>
                  <SearchableSelect
                    icon={<MapPin size={14} />}
                    value={newRole === "ALL" ? "Nasional" : newArea}
                    onChange={setNewArea}
                    disabled={newRole === "ALL"}
                    placeholder="Cari kota / area..."
                    options={areaOptions.map((a) => ({ value: a, label: a }))}
                  />
                </div>

                <div className="login-input-group">
                  <label>Nomor Telepon / WhatsApp:</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                  />
                </div>
              </div>

              <div className="modal-foot" style={{ marginTop: "20px" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setCreateModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action"
                  disabled={submittingCreate}
                >
                  {submittingCreate ? "Menyimpan ke Supabase..." : "Daftarkan Akun"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL EDIT ROLE / GANTI PASSWORD ================= */}
      {editModalOpen && targetAccount && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: "480px" }}>
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <KeyRound size={18} className="text-primary-link" />
                <h3>Edit Akun & Role</h3>
              </div>
              <button className="close-btn" onClick={() => setEditModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} style={{ padding: "16px 20px" }}>
              <div style={{ background: "rgba(0,0,0,0.03)", padding: "12px", borderRadius: "8px", marginBottom: "16px" }}>
                <div style={{ fontSize: "13px" }}>
                  Akun: <strong>@{targetAccount.username || targetAccount.code}</strong>
                </div>
                <div style={{ fontSize: "13px", color: "var(--color-muted)" }}>
                  Nama: <strong>{targetAccount.name}</strong> ({roleBadgeLabel(targetAccount)})
                </div>
              </div>

              <div className="login-inputs-grid">
                <div className="login-input-group full-width">
                  <label>Password Baru (kosongkan jika tidak diubah):</label>
                  <input
                    type="text"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Kosongkan jika tetap memakai password lama"
                  />
                </div>

                <div className="login-input-group full-width">
                  <label>Role Akun:</label>
                  <SearchableSelect
                    value={editRole}
                    onChange={(v) => setEditRole(v as OperationalRole)}
                    placeholder="Cari role akun..."
                    options={[
                      { value: "ALL", label: "Administrator - Kendali Penuh Sistem", badge: "ADMIN" },
                      ...operationalDivisions.map((d) => ({
                        value: d,
                        label: `${d} - ${divisionMeta[d]?.name || d}`,
                        badge: d,
                      })),
                    ]}
                  />
                </div>
              </div>

              <div className="modal-foot" style={{ marginTop: "20px" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action"
                  disabled={submittingEdit}
                >
                  {submittingEdit ? "Menyimpan Perubahan..." : "Simpan Perubahan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* =========================================================================
   ROUTER SWITCHER KONTEN UTAMA (MEMOIZED + LAZY SUSPENSE + 4-TAB LRU KEEP-ALIVE)
   Menjaga 4 modul terakhir tetap hidup (display: none saat tidak aktif) sehingga
   perpindahan menu berlangsung instan (<4ms) tanpa unmount/remount WebGL & DOM!
   ========================================================================= */
const MAX_KEEP_ALIVE_TABS = 4;

export const PageContent = memo(function PageContent({
  active,
  account,
  onToast,
  onNavigate,
  onAccountChange,
}: PageContentProps) {
  const [visitedOrder, setVisitedOrder] = useState<ModuleKey[]>([active]);
  const prevAccountIdRef = useRef(account.id);

  useEffect(() => {
    if (prevAccountIdRef.current !== account.id) {
      prevAccountIdRef.current = account.id;
      setVisitedOrder([active]);
      return;
    }
    setVisitedOrder((prev) => {
      if (prev[prev.length - 1] === active) return prev;
      const next = [...prev.filter((k) => k !== active), active];
      return next.length > MAX_KEEP_ALIVE_TABS
        ? next.slice(next.length - MAX_KEEP_ALIVE_TABS)
        : next;
    });
  }, [active, account.id]);

  // Reset scroll ke atas secara ringan saat berpindah menu
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [active]);

  const renderModule = (key: ModuleKey) => {
    if (key === "dashboard") {
      return <DashboardModule account={account} onToast={onToast} onNavigate={onNavigate} />;
    }
    if (key === "attendance") {
      return (
        <AttendanceModule
          account={account}
          onToast={onToast}
          onAccountChange={onAccountChange}
        />
      );
    }
    if (key === "leave") {
      return <LeaveModule account={account} onToast={onToast} />;
    }
    if (key === "skp") {
      return <SkpModule account={account} onToast={onToast} />;
    }
    if (key === "programs") {
      return <ProgramsModule account={account} onToast={onToast} />;
    }
    if (key === "expenses") {
      return <ExpensesModule account={account} onToast={onToast} />;
    }
    if (key === "violations") {
      return <ViolationsModule account={account} onToast={onToast} />;
    }
    if (key === "reports") {
      return <ReportsModule account={account} onToast={onToast} />;
    }
    if (key === "users") {
      return <UsersModule account={account} onToast={onToast} />;
    }
    if (key === "master-data") {
      return <MasterDataModule account={account} onToast={onToast} />;
    }
    if (key === "settings") {
      return <SettingsModule account={account} onToast={onToast} />;
    }
    return <DashboardModule account={account} onToast={onToast} onNavigate={onNavigate} />;
  };

  const tabsToRender = visitedOrder.includes(active)
    ? visitedOrder
    : [...visitedOrder, active];

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      {tabsToRender.map((tabKey) => {
        const isCurrent = tabKey === active;
        return (
          <div
            key={`${account.id}-${tabKey}`}
            style={{ display: isCurrent ? "block" : "none" }}
            aria-hidden={!isCurrent}
          >
            {renderModule(tabKey)}
          </div>
        );
      })}
    </Suspense>
  );
});
