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
import { useCallback, useEffect, useMemo, useState } from "react";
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
import type {
  AccountLevel,
  DemoAccount,
  ModuleKey,
  OperationalRole,
} from "../types";
import { ProfileModal } from "./ProfileModal";
import { AttendanceCheckinSection } from "./AttendanceCheckinSection";
import { AttendanceRekapPanel } from "./modules/AttendanceRekapPanel";
import { DashboardModule } from "./modules/DashboardModule";
import { ExpensesModule } from "./modules/ExpensesModule";
import { LeaveModule } from "./modules/LeaveModule";
import { MasterDataModule } from "./modules/MasterDataModule";
import { ProgramsModule } from "./modules/ProgramsModule";
import { ReportsModule } from "./modules/ReportsModule";
import { SellOutModule } from "./modules/SellOutModule";
import { SettingsModule } from "./modules/SettingsModule";
import { SkpModule } from "./modules/SkpModule";
import { ViolationsModule } from "./modules/ViolationsModule";

interface PageContentProps {
  active: ModuleKey;
  account: DemoAccount;
  onToast: (message: string) => void;
  onNavigate?: (key: ModuleKey) => void;
  onAccountChange?: (account: DemoAccount) => void;
}

/* =========================================================================
   2. MODUL ABSENSI & FORMAT REKAP ABSEN BULANAN (SESUAI GAMBAR 3)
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

  // Muat data presensi hari ini dan periksa status check-in user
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

  // Sinkronisasi otomatis saat ada event broadcast data_changed atau attendance-updated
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
      {/* Kartu Profil & Identitas Manpower Presensi (Sesuai CSV: Role & Data Master) */}
      <article className="panel user-profile-identity-card">
        <div className="identity-card-left">
          <div className={`avatar-circle large level-${account.level}`}>
            {account.initials}
          </div>
          <div className="identity-info-block">
            <div className="identity-name-row">
              <h2>{account.name}</h2>
              <span className={`role-tag-pill ${account.role.toLowerCase()}`}>
                {account.role} • {account.level.toUpperCase()}
              </span>
              <span className="gender-badge-pill">
                {account.gender || "Laki-laki"}
              </span>
            </div>
            <div className="identity-tags-row">
              <span><strong>Posisi:</strong> {account.position || account.role}</span>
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
            Monitoring kehadiran 30/31 hari, selfie check-in, GPS latitude-longitude, Holiday Setting, dan Format Rekap Absen Excel/PDF.
          </p>
        </div>

        <div className="header-action-group">
          <button
            className={`pill-tab-toggle ${tab === "rekap" ? "active" : ""}`}
            onClick={() => setTab("rekap")}
          >
            <FileSpreadsheet size={15} /> Format Rekap Excel (30 Hari)
          </button>
          <button
            className={`pill-tab-toggle ${tab === "checkin" ? "active" : ""}`}
            onClick={() => setTab("checkin")}
          >
            <Camera size={15} /> Presensi Harian & GPS
          </button>
        </div>
      </div>

      {tab === "rekap" ? (
        <AttendanceRekapPanel onToast={onToast} />
      ) : (
        /* Presensi Check-In Harian GPS & Foto Selfie (Supabase Live & Local R2 Storage) */
        <AttendanceCheckinSection
          account={account}
          liveList={liveAttendanceList}
          onToast={onToast}
          onRefresh={loadAttendance}
        />
      )}

      {/* Profile Modal for Self Editing */}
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
   MODUL KELOLA AKUN & MANPOWER (SUPABASE USERNAMES & PASSWORDS CRUD)
   ========================================================================= */
function UsersModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
}) {
  const isMaster = account.level === "master";
  const isAdmin = account.level === "admin";
  const isUser = account.level === "user";
  const canCreate = isMaster || isAdmin;

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [levelFilter, setLevelFilter] = useState<string>("ALL");
  const [accountsList, setAccountsList] = useState<DemoAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [showPasswords, setShowPasswords] = useState<Record<string, boolean>>({});

  // State Modal Buat Akun Baru (Hierarki)
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("123");
  const [newFullName, setNewFullName] = useState("");
  const [newDivision, setNewDivision] = useState<OperationalRole>(
    isAdmin ? (account.role as OperationalRole) : "FC"
  );
  const [newLevel, setNewLevel] = useState<AccountLevel>("user");
  const [newArea, setNewArea] = useState(account.area || "Surabaya");
  const [newPhone, setNewPhone] = useState("");
  const [submittingCreate, setSubmittingCreate] = useState(false);

  // State Modal Edit / Ganti Password
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [targetAccount, setTargetAccount] = useState<DemoAccount | null>(null);
  const [editPassword, setEditPassword] = useState("");
  const [editDivision, setEditDivision] = useState<OperationalRole>("FC");
  const [editLevel, setEditLevel] = useState<AccountLevel>("user");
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
    if (isAdmin) {
      setNewDivision((account.role as OperationalRole) || "FC");
      setNewLevel("user");
    } else if (isMaster) {
      setNewDivision("FC");
      setNewLevel("user");
    }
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
        division: isAdmin ? (account.role as OperationalRole) : newDivision,
        level: isAdmin ? "user" : newLevel,
        area: newArea,
        phone: newPhone,
        creatorAccount: account,
      });

      onToast(`Akun @${newUsername} berhasil didaftarkan sesuai hierarki!`);
      setCreateModalOpen(false);
      setNewUsername("");
      setNewPassword("123");
      setNewFullName("");
      setNewPhone("");
      await loadAccounts();
    } catch (err: any) {
      alert(err?.message || "Gagal membuat akun.");
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleOpenEdit = (acc: DemoAccount) => {
    setTargetAccount(acc);
    setEditPassword(acc.password || "123");
    setEditDivision((acc.role as OperationalRole) || "FC");
    setEditLevel(acc.level || "user");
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
        isMaster ? editDivision : undefined,
        isMaster ? editLevel : undefined
      );

      if (success) {
        onToast(`Kredensial akun @${targetAccount.username || targetAccount.code} berhasil diperbarui!`);
        setEditModalOpen(false);
        await loadAccounts();
      } else {
        alert("Gagal memperbarui akun di Supabase.");
      }
    } catch (err: any) {
      alert(err?.message || "Terjadi kesalahan saat update akun.");
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleDelete = async (acc: DemoAccount) => {
    const confirmDelete = window.confirm(
      `Yakin ingin menghapus akun @${acc.username || acc.code} (${acc.name}) dari Supabase?`
    );
    if (!confirmDelete) return;

    const success = await deleteAccount(acc.code || acc.username || acc.id);
    if (success) {
      onToast(`Akun @${acc.username || acc.code} berhasil dihapus dari Supabase.`);
      await loadAccounts();
    } else {
      alert("Gagal menghapus akun di Supabase.");
    }
  };

  // Cek apakah user saat ini boleh mengedit/menghapus akun tertentu
  const canManageTarget = (target: DemoAccount) => {
    if (isMaster) return true;
    if (isAdmin) {
      // Admin hanya bisa mengelola User dari divisinya sendiri
      return target.role === account.role && target.level === "user";
    }
    return false;
  };

  const filtered = useMemo(() => {
    return accountsList.filter((m) => {
      const matchRole = roleFilter === "ALL" || m.role === roleFilter;
      const matchLevel = levelFilter === "ALL" || m.level === levelFilter;
      const matchSearch =
        search === "" ||
        m.name.toLowerCase().includes(search.toLowerCase()) ||
        (m.username && m.username.toLowerCase().includes(search.toLowerCase())) ||
        (m.code && m.code.toLowerCase().includes(search.toLowerCase())) ||
        m.area.toLowerCase().includes(search.toLowerCase());
      return matchRole && matchLevel && matchSearch;
    });
  }, [accountsList, roleFilter, levelFilter, search]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • HIERARKI AKUN</span>
          <h1 className="module-title">Daftar Akun Resmi & Hak Akses</h1>
          <p className="module-desc">
            {isMaster
              ? "Akses Master: Anda dapat mendaftarkan Admin dan User untuk seluruh divisi operasional."
              : isAdmin
              ? `Akses Admin Divisi ${account.role}: Anda dapat mendaftarkan User Lapangan untuk divisi ${account.role}.`
              : `Akses User Lapangan ${account.role}: Anda dapat melihat daftar akun resmi yang terdaftar.`}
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
          {canCreate && (
            <button
              className="btn-primary-action"
              onClick={handleOpenCreateModal}
            >
              <UserPlus size={15} /> Buat Akun Baru
            </button>
          )}
        </div>
      </div>

      {/* Info Banner Hierarki Akun */}
      <div className="account-info-banner">
        <div className="account-info-icon">
          <KeyRound size={20} />
        </div>
        <div className="account-info-content">
          <strong>Aturan Hierarki Akun (1 Akun = 1 Role & Status Tetap)</strong>
          <p>
            {isMaster ? (
              <>👑 <strong>Akses Master:</strong> Anda memiliki wewenang penuh untuk mendaftarkan akun Admin Divisi maupun User Lapangan ke seluruh divisi.</>
            ) : isAdmin ? (
              <>🛡️ <strong>Akses Admin Divisi ({account.role}):</strong> Anda berwenang mendaftarkan akun User Lapangan untuk divisi <strong>{account.role}</strong>. Akun Admin diregistrasikan oleh Master.</>
            ) : (
              <>👤 <strong>Akses User Lapangan ({account.role}):</strong> Setiap akun terikat dengan 1 role dan status tetap. Pembuatan akun dilakukan oleh Admin atau Master.</>
            )}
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
          {["ALL", "FC", "MD", "MDPS", "Salesman", "TS", "KAM"].map((r) => (
            <button
              key={r}
              className={roleFilter === r ? "active" : ""}
              onClick={() => setRoleFilter(r)}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="role-tabs-segmented" style={{ marginLeft: "auto" }}>
          <button
            className={levelFilter === "ALL" ? "active" : ""}
            onClick={() => setLevelFilter("ALL")}
          >
            Semua
          </button>
          <button
            className={levelFilter === "admin" ? "active" : ""}
            onClick={() => setLevelFilter("admin")}
          >
            Admin
          </button>
          <button
            className={levelFilter === "user" ? "active" : ""}
            onClick={() => setLevelFilter("user")}
          >
            User
          </button>
        </div>
      </div>

      {/* Accounts Table */}
      <article className="panel">
        <div className="panel-top-row">
          <h2 className="panel-title">Daftar Akun Personil Terdaftar</h2>
          <span className="count-pill">{filtered.length} Akun Aktif</span>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Divisi & Role</th>
                <th>Username Akun</th>
                <th>Password</th>
                <th>Nama Lengkap</th>
                <th>Area Penugasan</th>
                <th>Jabatan / Posisi</th>
                <th>WhatsApp</th>
                {canCreate && <th style={{ textAlign: "right" }}>Aksi Akun</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={canCreate ? 8 : 7} style={{ textAlign: "center", padding: "32px", color: "var(--color-muted)" }}>
                    <RefreshCw size={20} className="spin" style={{ margin: "0 auto 8px" }} />
                    <div>Memuat akun dari Supabase database...</div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={canCreate ? 8 : 7} style={{ textAlign: "center", padding: "32px", color: "var(--color-muted)" }}>
                    Tidak ada akun yang sesuai dengan filter pencarian.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const accCode = item.code || item.username || item.id;
                  const isPassVisible = Boolean(showPasswords[accCode]);
                  const passVal = item.password || "123";
                  const canEditThisRow = canManageTarget(item);

                  return (
                    <tr key={accCode}>
                      <td>
                        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                          <span className={`role-tag-pill ${item.role.toLowerCase()}`}>{item.role}</span>
                          <span className={`badge-level-chip ${item.level}`} style={{ fontSize: "10px", padding: "2px 6px" }}>
                            {item.level.toUpperCase()}
                          </span>
                        </div>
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
                          <code style={{ background: "rgba(0,0,0,0.05)", padding: "2px 6px", borderRadius: "4px" }}>
                            {isPassVisible ? passVal : "••••••"}
                          </code>
                          <button
                            type="button"
                            className="btn-icon-tiny"
                            onClick={() => togglePasswordVisibility(accCode)}
                            title={isPassVisible ? "Sembunyikan password" : "Lihat password"}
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
                      {canCreate && (
                        <td style={{ textAlign: "right" }}>
                          {canEditThisRow ? (
                            <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                              <button
                                className="btn-table-action"
                                onClick={() => handleOpenEdit(item)}
                                title="Ubah Password atau Data"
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
                          ) : (
                            <span style={{ fontSize: "11px", color: "var(--color-muted)" }}>
                              Terkunci
                            </span>
                          )}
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

      {/* ================= MODAL BUAT AKUN BARU SESUAI HIERARKI ================= */}
      {createModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: "560px" }}>
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <UserPlus size={18} className="text-primary-link" />
                <h3>Buat Akun Baru ({isAdmin ? `User Divisi ${account.role}` : "Hierarki"})</h3>
              </div>
              <button className="close-btn" onClick={() => setCreateModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} style={{ padding: "16px 20px" }}>
              <div
                style={{
                  background: isAdmin ? "#eff6ff" : "#f0fdf4",
                  border: `1px solid ${isAdmin ? "#bfdbfe" : "#bbf7d0"}`,
                  borderRadius: "8px",
                  padding: "10px 14px",
                  marginBottom: "16px",
                  fontSize: "12px",
                  color: isAdmin ? "#1e40af" : "#166534",
                }}
              >
                {isAdmin ? (
                  <>📌 <strong>Hak Akses Admin {account.role}:</strong> Akun yang didaftarkan otomatis berstatus <strong>User Lapangan</strong> untuk divisi <strong>{account.role}</strong>.</>
                ) : (
                  <>👑 <strong>Hak Akses Master:</strong> Anda dapat mendaftarkan akun untuk divisi dan level mana saja.</>
                )}
              </div>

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

                <div className="login-input-group">
                  <label>Divisi Kerja:</label>
                  {isAdmin ? (
                    <input
                      type="text"
                      value={`${account.role} (${divisionMeta[account.role]?.name || account.role})`}
                      disabled
                      className="readonly-input"
                    />
                  ) : (
                    <select
                      value={newDivision}
                      onChange={(e) => setNewDivision(e.target.value as OperationalRole)}
                    >
                      {operationalDivisions.map((d) => (
                        <option key={d} value={d}>
                          {d} — {divisionMeta[d]?.name || d}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="login-input-group">
                  <label>Level Akses:</label>
                  {isAdmin ? (
                    <input
                      type="text"
                      value="User Lapangan"
                      disabled
                      className="readonly-input"
                    />
                  ) : (
                    <select
                      value={newLevel}
                      onChange={(e) => setNewLevel(e.target.value as AccountLevel)}
                    >
                      <option value="user">User Lapangan</option>
                      <option value="admin">Admin Divisi</option>
                    </select>
                  )}
                </div>

                <div className="login-input-group">
                  <label>Kota / Area Wilayah:</label>
                  <input
                    type="text"
                    value={newArea}
                    onChange={(e) => setNewArea(e.target.value)}
                    placeholder="Contoh: Surabaya / Malang"
                    required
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

      {/* ================= MODAL EDIT / GANTI PASSWORD ================= */}
      {editModalOpen && targetAccount && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: "480px" }}>
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <KeyRound size={18} className="text-primary-link" />
                <h3>Ubah Password Akun</h3>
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
                  Nama: <strong>{targetAccount.name}</strong> ({targetAccount.role} • {targetAccount.level.toUpperCase()})
                </div>
              </div>

              <div className="login-inputs-grid">
                <div className="login-input-group full-width">
                  <label>Password Baru:</label>
                  <input
                    type="text"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Masukkan password baru"
                    required
                  />
                </div>

                {isMaster && (
                  <>
                    <div className="login-input-group">
                      <label>Ubah Divisi:</label>
                      <select
                        value={editDivision}
                        onChange={(e) => setEditDivision(e.target.value as OperationalRole)}
                      >
                        {operationalDivisions.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="login-input-group">
                      <label>Ubah Level:</label>
                      <select
                        value={editLevel}
                        onChange={(e) => setEditLevel(e.target.value as AccountLevel)}
                      >
                        <option value="user">User Lapangan</option>
                        <option value="admin">Admin Divisi</option>
                      </select>
                    </div>
                  </>
                )}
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
                  {submittingEdit ? "Menyimpan Perubahan..." : "Simpan Password Baru"}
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
   ROUTER SWITCHER KONTEN UTAMA
   ========================================================================= */
export function PageContent({ active, account, onToast, onNavigate, onAccountChange }: PageContentProps) {
  if (active === "dashboard") {
    return <DashboardModule account={account} onToast={onToast} onNavigate={onNavigate} />;
  }
  if (active === "attendance") {
    return (
      <AttendanceModule
        account={account}
        onToast={onToast}
        onAccountChange={onAccountChange}
      />
    );
  }
  if (active === "leave") {
    return <LeaveModule account={account} onToast={onToast} />;
  }
  if (active === "skp") {
    return <SkpModule account={account} onToast={onToast} />;
  }
  if (active === "programs") {
    return <ProgramsModule account={account} onToast={onToast} />;
  }
  if (active === "sellout") {
    return <SellOutModule account={account} onToast={onToast} />;
  }
  if (active === "expenses") {
    return <ExpensesModule account={account} onToast={onToast} />;
  }
  if (active === "violations") {
    return <ViolationsModule account={account} onToast={onToast} />;
  }
  if (active === "reports") {
    return <ReportsModule account={account} onToast={onToast} />;
  }
  if (active === "users") {
    return <UsersModule account={account} onToast={onToast} />;
  }
  if (active === "master-data") {
    return <MasterDataModule account={account} onToast={onToast} />;
  }
  if (active === "settings") {
    return <SettingsModule account={account} onToast={onToast} />;
  }

  return <DashboardModule account={account} onToast={onToast} onNavigate={onNavigate} />;
}
