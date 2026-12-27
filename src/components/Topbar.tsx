import {
  ArrowRight,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  LogOut,
  Menu,
  Search,
  UserPen,
  Wifi,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { roleBadgeLabel } from "../lib/access";
import { fetchTodayAttendance } from "../lib/attendanceService";
import { fetchAllAccounts } from "../lib/authService";
import { fetchLeaveRequests, getUserActiveLeaveBlockingAttendance } from "../lib/leaveService";
import {
  fetchHolidays,
  fetchWeeklyOffSchedule,
  getHolidayForDate,
  resolveUserOffDatesForMonth,
} from "../lib/masterDataService";
import {
  fetchNotificationsForAccount,
  getNotificationsForAccount,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotificationsRealtime,
} from "../lib/notificationService";
import {
  getAppBrandingSync,
  type AppBrandingConfig,
} from "../lib/orgConfigService";
import type { AppNotification, DemoAccount, ModuleKey } from "../types";
import { appConfirm } from "./AppDialog";
import { ProfileModal } from "./ProfileModal";

interface TopbarProps {
  account: DemoAccount;
  realtimeConnected: boolean;
  onAccountChange: (account: DemoAccount) => void;
  onOpenMenu: () => void;
  onNavigate?: (key: ModuleKey) => void;
  onToast?: (message: string) => void;
  onLogout?: () => void;
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatNotifTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: "Dashboard",
  attendance: "Absensi & Rekap",
  leave: "Cuti & Izin",
  skp: "SKP Otomatis",
  programs: "Program Tracker",
  expenses: "Report Expenses",
  violations: "Pelanggaran",
  reports: "Reports & Rekap",
  "master-data": "Setting",
  users: "Manajemen Akun",
  settings: "Setting Sistem",
};

function extractNotificationDocId(title: string, body: string): string | null {
  const combined = `${title} ${body}`;
  const match = combined.match(
    /\b(?:CUT|SKD|OFF|ADJ|BTL|SKP|EXP|VIO|RAF|PRM|VIS|REB)-[A-Z0-9-]+\b/i
  );
  return match ? match[0].toUpperCase() : null;
}

const NOTIF_MODAL_PAGE_SIZE = 10;

export const Topbar = memo(function Topbar({
  account,
  realtimeConnected,
  onAccountChange,
  onOpenMenu,
  onNavigate,
  onToast,
  onLogout,
}: TopbarProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [allNotifModalOpen, setAllNotifModalOpen] = useState(false);
  const [notifFilterTab, setNotifFilterTab] = useState<"all" | "unread" | "read">("all");
  const [branding, setBranding] = useState<AppBrandingConfig>(() => getAppBrandingSync());

  useEffect(() => {
    const onBrand = () => {
      const next = getAppBrandingSync();
      setBranding((prev) =>
        prev.brandName === next.brandName &&
        prev.systemName === next.systemName &&
        prev.logoDataUrl === next.logoDataUrl
          ? prev
          : next
      );
    };
    window.addEventListener("fieldforce:branding-changed", onBrand);
    window.addEventListener("fieldforce:data-changed", onBrand);
    return () => {
      window.removeEventListener("fieldforce:branding-changed", onBrand);
      window.removeEventListener("fieldforce:data-changed", onBrand);
    };
  }, []);
  const [notifSearch, setNotifSearch] = useState("");
  const [notifPage, setNotifPage] = useState(1);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [reminders, setReminders] = useState<AppNotification[]>([]);
  const profileRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  const loadNotifications = useCallback(async () => {
    setNotifications(getNotificationsForAccount(account));
    const remoteList = await fetchNotificationsForAccount(account);
    setNotifications(remoteList);
  }, [account]);

  const loadCheckinReminders = useCallback(async () => {
    const todayIso = getLocalTodayIso();
    const [yStr, mStr, dStr] = todayIso.split("-");
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const dayNum = Number(dStr);
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const ym = `${yStr}-${mStr}`;

    try {
      const [todayAtt, hols, wOff, leaves, allAccs] = await Promise.all([
        fetchTodayAttendance(),
        fetchHolidays(),
        fetchWeeklyOffSchedule(ym),
        fetchLeaveRequests(),
        account.level === "master" || account.role === "FC"
          ? fetchAllAccounts()
          : Promise.resolve<DemoAccount[]>([]),
      ]);

      const nextReminders: AppNotification[] = [];
      const isOperationalRole = ["FC", "MD", "MDPS", "Salesman"].includes(account.role);

      const hasCheckedIn = (acc: DemoAccount) => {
        const codes = [acc.code, acc.username, acc.id]
          .filter(Boolean)
          .map((c) => String(c).toLowerCase());
        const nameLower = acc.name.toLowerCase();
        return todayAtt.some(
          (a) =>
            (a.workDate || todayIso) === todayIso &&
            ((a.userCode && codes.includes(a.userCode.toLowerCase())) ||
              a.name.toLowerCase() === nameLower)
        );
      };

      const isWorkingDayFor = (acc: DemoAccount) => {
        if (getHolidayForDate(todayIso, acc.area, hols)) return false;
        const offDates = resolveUserOffDatesForMonth(wOff, acc, year, monthIdx, daysInMonth);
        const approvedSwapOut = leaves.some(
          (l) =>
            l.type === "off_swap" &&
            (l.status === "Approved" || l.status === "Final Approved") &&
            l.swapOriginalDate === todayIso &&
            ((l.userCode &&
              [acc.code, acc.username, acc.id]
                .filter(Boolean)
                .map((c) => String(c).toLowerCase())
                .includes(l.userCode.toLowerCase())) ||
              l.employee.toLowerCase() === acc.name.toLowerCase())
        );
        if (offDates.has(dayNum) && !approvedSwapOut) return false;
        if (getUserActiveLeaveBlockingAttendance(todayIso, acc, leaves)) return false;
        return true;
      };

      // 1. Reminder personal belum check-in hari ini
      if (isOperationalRole && account.level !== "master" && isWorkingDayFor(account) && !hasCheckedIn(account)) {
        nextReminders.push({
          id: `REMINDER-SELF-${todayIso}`,
          targetRole: account.role,
          title: "Reminder: Belum Check-In Hari Ini",
          body: `Hari ini (${todayIso}) adalah hari kerja Anda dan belum tercatat presensi check-in. Klik untuk segera absen.`,
          moduleKey: "attendance",
          isRead: false,
          createdAt: new Date().toISOString(),
        });
      }

      // 2. Reminder Monitoring FC / Admin: daftar manpower yang belum check-in hari ini
      if (account.level === "master" || account.role === "FC") {
        const missingPeople = allAccs.filter(
          (m) =>
            m.level !== "master" &&
            ["FC", "MD", "MDPS", "Salesman"].includes(m.role) &&
            isWorkingDayFor(m) &&
            !hasCheckedIn(m)
        );
        if (missingPeople.length > 0) {
          const previewNames = missingPeople
            .slice(0, 3)
            .map((m) => `${m.name} (${m.role})`)
            .join(", ");
          const extra = missingPeople.length > 3 ? `, +${missingPeople.length - 3} lainnya` : "";
          nextReminders.push({
            id: `REMINDER-FC-${todayIso}`,
            targetRole: "FC",
            title: `Reminder Monitoring: ${missingPeople.length} Manpower Belum Check-In`,
            body: `Belum presensi hari ini (${todayIso}): ${previewNames}${extra}.`,
            moduleKey: "attendance",
            isRead: false,
            createdAt: new Date().toISOString(),
          });
        }
      }

      setReminders(nextReminders);
    } catch {
      // ignore reminder fetch error
    }
  }, [account]);

  useEffect(() => {
    void loadNotifications();
    void loadCheckinReminders();
    let syncTimer: number | null = null;
    const syncNotif = () => void loadNotifications();
    const syncAll = () => {
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => {
        syncTimer = null;
        void loadNotifications();
        void loadCheckinReminders();
      }, 320);
    };
    const unsubscribeRealtime = subscribeNotificationsRealtime(syncNotif);
    window.addEventListener("fieldforce:notifications-changed", syncNotif);
    window.addEventListener("fieldforce:data-changed", syncAll);
    window.addEventListener("fieldforce:attendance-updated", syncAll);
    return () => {
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      unsubscribeRealtime();
      window.removeEventListener("fieldforce:notifications-changed", syncNotif);
      window.removeEventListener("fieldforce:data-changed", syncAll);
      window.removeEventListener("fieldforce:attendance-updated", syncAll);
    };
  }, [loadNotifications, loadCheckinReminders]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false);
      if (!notifRef.current?.contains(event.target as Node)) setNotifOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;
  const totalBadgeCount = unreadNotifCount + reminders.length;

  const allCombinedNotifs = useMemo(
    () => [...reminders, ...notifications],
    [reminders, notifications]
  );

  const filteredModalNotifs = useMemo(() => {
    const q = notifSearch.trim().toLowerCase();
    return allCombinedNotifs.filter((n) => {
      if (notifFilterTab === "unread" && n.isRead) return false;
      if (notifFilterTab === "read" && !n.isRead) return false;
      if (!q) return true;
      const modLabel = (MODULE_LABELS[n.moduleKey] || "").toLowerCase();
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        modLabel.includes(q)
      );
    });
  }, [allCombinedNotifs, notifFilterTab, notifSearch]);

  const totalNotifPages = Math.max(
    1,
    Math.ceil(filteredModalNotifs.length / NOTIF_MODAL_PAGE_SIZE)
  );
  const safeNotifPage = Math.min(notifPage, totalNotifPages);
  const pagedModalNotifs = useMemo(() => {
    const start = (safeNotifPage - 1) * NOTIF_MODAL_PAGE_SIZE;
    return filteredModalNotifs.slice(start, start + NOTIF_MODAL_PAGE_SIZE);
  }, [filteredModalNotifs, safeNotifPage]);

  const handleOpenNotification = useCallback(
    (n: AppNotification) => {
      if (!n.id.startsWith("REMINDER-")) {
        markNotificationRead(n.id);
      }
      setNotifOpen(false);
      setAllNotifModalOpen(false);

      const docId = extractNotificationDocId(n.title, n.body);
      if (docId) {
        try {
          sessionStorage.setItem(
            "fieldforce:focus_doc",
            JSON.stringify({ moduleKey: n.moduleKey, docId, ts: Date.now() })
          );
        } catch {
          // ignore
        }
      }

      onNavigate?.(n.moduleKey);

      if (docId) {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent("fieldforce:focus-doc", {
              detail: { moduleKey: n.moduleKey, docId },
            })
          );
        }, 60);
      }
    },
    [onNavigate]
  );

  const handleToast = (msg: string) => {
    if (onToast) onToast(msg);
  };

  return (
    <>
      <header className="topbar">
        <button className="mobile-menu" onClick={onOpenMenu} aria-label="Buka navigasi">
          <Menu size={20} />
        </button>

        {/* Brand & Page Context Header for Mobile Devices */}
        <div className="mobile-topbar-title">
          <div className="mobile-brand-heading">
            {branding.logoDataUrl ? (
              <img
                src={branding.logoDataUrl}
                alt={branding.brandName}
                className="mobile-brand-logo-img"
              />
            ) : (
              <span className="mobile-brand-dot" />
            )}
            <strong>{branding.brandName}</strong>
          </div>
          <small>
            {branding.systemName} • {roleBadgeLabel(account)}
          </small>
        </div>

        {/* Modern pill search bar matching mockup */}
        <div className="search-pill-container">
          <Search size={18} className="search-icon" />
          <input
            type="text"
            aria-label="Search dashboard"
            placeholder="Search..."
            className="search-input"
          />
        </div>

        {/* Subtle Center Copyright Badge (antara Search & Profil, klik menuju daysheet.id) */}
        <div className="topbar-center-credit" aria-label="Copyright daysheet.id 2026">
          <a
            href="https://daysheet.id"
            target="_blank"
            rel="noopener noreferrer"
            className="topbar-credit-pill"
            title="Kunjungi daysheet.id"
          >
            <img src="/daysheet-logo.png" alt="DaySheet" className="topbar-credit-logo" />
            <span className="topbar-credit-text">
              &copy; <strong>daysheet.id</strong> <em>2026</em>
            </span>
          </a>
        </div>

        <div className="topbar-actions">
          {/* Realtime Live Indicator */}
          <div
            className={`realtime-pill ${realtimeConnected ? "connected" : ""}`}
            title="Koneksi Supabase Realtime"
          >
            <Wifi size={13} />
            <span>Live Sync</span>
          </div>

          {/* Role Chip */}
          <div
            className={`badge-level-chip ${account.level}`}
            style={{ padding: "5px 10px", fontSize: "11px", fontWeight: 700 }}
          >
            {roleBadgeLabel(account)}
          </div>

          {/* Rounded Notification Button with Live Popover */}
          <div className="profile-switcher" ref={notifRef}>
            <button
              className="notification-pill-btn"
              aria-label="Notifikasi"
              onClick={() => {
                setNotifOpen((v) => !v);
                void loadNotifications();
              }}
            >
              <Bell size={18} />
              {totalBadgeCount > 0 && <span className="notification-badge-dot" />}
            </button>

            {notifOpen && (
              <div className="profile-dropdown-menu notif-popover-menu">
                <div className="notif-popover-head">
                  <strong>Notifikasi ({totalBadgeCount} baru)</strong>
                  {unreadNotifCount > 0 && (
                    <button
                      type="button"
                      className="text-link-btn"
                      onClick={() => markAllNotificationsRead(account)}
                    >
                      <CheckCheck size={13} /> Tandai dibaca
                    </button>
                  )}
                </div>
                <div className="notif-popover-list">
                  {reminders.map((rem) => (
                    <button
                      key={rem.id}
                      type="button"
                      className="notif-item-btn unread"
                      style={{
                        background: "#fffbeb",
                        borderLeft: "3px solid #d97706",
                      }}
                      onClick={() => handleOpenNotification(rem)}
                    >
                      <strong style={{ display: "flex", alignItems: "center", gap: 5, color: "#92400e" }}>
                        <Clock size={12} /> {rem.title}
                      </strong>
                      <small style={{ color: "#78350f" }}>{rem.body}</small>
                    </button>
                  ))}

                  {notifications.length === 0 && reminders.length === 0 ? (
                    <div className="muted-text" style={{ padding: 16, textAlign: "center", fontSize: 12 }}>
                      Belum ada notifikasi.
                    </div>
                  ) : (
                    notifications.slice(0, 6).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={`notif-item-btn ${n.isRead ? "read" : "unread"}`}
                        onClick={() => handleOpenNotification(n)}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, width: "100%" }}>
                          <strong>{n.title}</strong>
                          <span style={{ fontSize: 10, color: "#94a3b8", whiteSpace: "nowrap" }}>
                            {formatNotifTime(n.createdAt)}
                          </span>
                        </div>
                        <small>{n.body}</small>
                      </button>
                    ))
                  )}
                </div>

                {allCombinedNotifs.length > 0 && (
                  <div className="notif-popover-footer">
                    <button
                      type="button"
                      className="notif-see-all-btn"
                      onClick={() => {
                        setNotifOpen(false);
                        setNotifFilterTab("all");
                        setNotifSearch("");
                        setNotifPage(1);
                        setAllNotifModalOpen(true);
                      }}
                    >
                      <span>Lihat Semua Notifikasi ({allCombinedNotifs.length})</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* User Avatar Circle with Account Profile Dropdown (HANYA AKUN PENGGUNA SENDIRI) */}
          <div className="profile-switcher" ref={profileRef}>
            <button
              className="profile-pill-btn"
              onClick={() => setProfileOpen((value) => !value)}
              aria-expanded={profileOpen}
              aria-label="Menu akun"
            >
              <div className={`avatar-circle level-${account.level}`}>
                {account.initials}
              </div>
              <div className="profile-info-text">
                <strong>{account.name}</strong>
                <small>{roleBadgeLabel(account)} • {account.area}</small>
              </div>
              <ChevronDown size={14} className="profile-chevron" />
            </button>

            {profileOpen && (
              <div className="profile-dropdown-menu" style={{ width: "260px" }}>
                {/* Informasi Data Diri Akun Pengguna Aktif */}
                <div className="dropdown-self-section">
                  <div className="dropdown-current-user" style={{ marginBottom: "12px" }}>
                    <div className={`avatar-circle level-${account.level}`}>
                      {account.initials}
                    </div>
                    <div>
                      <strong style={{ fontSize: "13.5px", color: "var(--color-navy-dark)" }}>
                        {account.name}
                      </strong>
                      <div style={{ fontSize: "11px", color: "var(--color-muted)", marginTop: "2px" }}>
                        {account.position || roleBadgeLabel(account)}
                      </div>
                      <div style={{ fontSize: "10.5px", color: "var(--color-primary-link)", marginTop: "2px", fontWeight: 600 }}>
                        {roleBadgeLabel(account)}
                      </div>
                    </div>
                  </div>

                  {/* Tombol Edit Data Diri Mandiri */}
                  <button
                    className="btn-edit-self-profile"
                    onClick={() => {
                      setProfileModalOpen(true);
                      setProfileOpen(false);
                    }}
                  >
                    <UserPen size={14} /> Edit Data Diri Saya
                  </button>

                  {/* Tombol Keluar / Logout */}
                  {onLogout && (
                    <button
                      className="btn-edit-self-profile"
                      style={{
                        marginTop: "8px",
                        background: "#fff1f2",
                        color: "#e11d48",
                        borderColor: "#fecdd3",
                      }}
                      onClick={async () => {
                        setProfileOpen(false);
                        const ok = await appConfirm({
                          tone: "warning",
                          title: "Keluar dari Akun?",
                          message: "Anda akan keluar dari sesi akun ini dan diarahkan ke halaman login.",
                          confirmLabel: "Ya, Logout",
                        });
                        if (ok) {
                          onLogout();
                        }
                      }}
                    >
                      <LogOut size={14} /> Keluar (Logout Akun)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Profile Edit Modal */}
      <ProfileModal
        account={account}
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        onSave={onAccountChange}
        onToast={handleToast}
      />

      {/* Modal Lihat Semua Notifikasi */}
      {allNotifModalOpen &&
        createPortal(
          <div
            className="modal-backdrop"
            style={{ zIndex: 2200 }}
            onClick={() => setAllNotifModalOpen(false)}
          >
            <div
              className="modal-card notif-all-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header-row">
                <div>
                  <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                    <Bell size={18} className="text-blue" />
                    Semua Notifikasi
                    <span className="count-pill">{allCombinedNotifs.length}</span>
                  </h2>
                  <p className="muted-text" style={{ margin: "2px 0 0", fontSize: 12 }}>
                    Klik salah satu notifikasi untuk langsung membuka halaman atau detail dokumennya.
                  </p>
                </div>
                <button
                  type="button"
                  className="close-btn"
                  onClick={() => setAllNotifModalOpen(false)}
                  aria-label="Tutup semua notifikasi"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="notif-all-toolbar">
                <div className="notif-all-tabs">
                  <button
                    type="button"
                    className={notifFilterTab === "all" ? "active" : ""}
                    onClick={() => {
                      setNotifFilterTab("all");
                      setNotifPage(1);
                    }}
                  >
                    Semua ({allCombinedNotifs.length})
                  </button>
                  <button
                    type="button"
                    className={notifFilterTab === "unread" ? "active" : ""}
                    onClick={() => {
                      setNotifFilterTab("unread");
                      setNotifPage(1);
                    }}
                  >
                    Belum Dibaca ({totalBadgeCount})
                  </button>
                  <button
                    type="button"
                    className={notifFilterTab === "read" ? "active" : ""}
                    onClick={() => {
                      setNotifFilterTab("read");
                      setNotifPage(1);
                    }}
                  >
                    Sudah Dibaca ({notifications.filter((n) => n.isRead).length})
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div className="notif-all-search">
                    <Search size={14} />
                    <input
                      type="text"
                      value={notifSearch}
                      onChange={(e) => {
                        setNotifSearch(e.target.value);
                        setNotifPage(1);
                      }}
                      placeholder="Cari notifikasi..."
                    />
                  </div>
                  {unreadNotifCount > 0 && (
                    <button
                      type="button"
                      className="btn-soft-action"
                      style={{ padding: "6px 10px", fontSize: 12 }}
                      onClick={() => markAllNotificationsRead(account)}
                    >
                      <CheckCheck size={14} /> Tandai Semua Dibaca
                    </button>
                  )}
                </div>
              </div>

              <div className="notif-all-list">
                {pagedModalNotifs.length === 0 ? (
                  <div className="rcd-empty-state" style={{ margin: "12px 0" }}>
                    Tidak ada notifikasi yang sesuai filter.
                  </div>
                ) : (
                  pagedModalNotifs.map((n) => {
                    const isReminder = n.id.startsWith("REMINDER-");
                    const modName = isReminder ? "Reminder" : MODULE_LABELS[n.moduleKey] || "Sistem";
                    return (
                      <button
                        key={n.id}
                        type="button"
                        className={`notif-all-row ${n.isRead ? "read" : "unread"} ${
                          isReminder ? "is-reminder" : ""
                        }`}
                        onClick={() => handleOpenNotification(n)}
                      >
                        <div className="notif-all-row-main">
                          <div className="notif-all-row-top">
                            <span className={`notif-mod-pill ${isReminder ? "reminder" : ""}`}>
                              {modName}
                            </span>
                            {!n.isRead && <span className="notif-unread-dot" />}
                            <strong>{n.title}</strong>
                          </div>
                          <p>{n.body}</p>
                        </div>
                        <div className="notif-all-row-right">
                          <span className="notif-all-time">{formatNotifTime(n.createdAt)}</span>
                          <span className="notif-open-hint">
                            Buka <ArrowRight size={12} />
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {filteredModalNotifs.length > NOTIF_MODAL_PAGE_SIZE && (
                <div className="notif-all-pagination">
                  <span className="muted-text" style={{ fontSize: 12 }}>
                    Menampilkan {(safeNotifPage - 1) * NOTIF_MODAL_PAGE_SIZE + 1} -{" "}
                    {Math.min(safeNotifPage * NOTIF_MODAL_PAGE_SIZE, filteredModalNotifs.length)} dari{" "}
                    {filteredModalNotifs.length} notifikasi
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="btn-soft-action"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      disabled={safeNotifPage <= 1}
                      onClick={() => setNotifPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>
                    <span style={{ fontSize: 12, fontWeight: 700, padding: "0 4px" }}>
                      {safeNotifPage} / {totalNotifPages}
                    </span>
                    <button
                      type="button"
                      className="btn-soft-action"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      disabled={safeNotifPage >= totalNotifPages}
                      onClick={() => setNotifPage((p) => Math.min(totalNotifPages, p + 1))}
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
});
