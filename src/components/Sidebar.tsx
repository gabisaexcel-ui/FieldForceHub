import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { appConfirm } from "./AppDialog";
import {
  BarChart3,
  CalendarCheck2,
  CircleDollarSign,
  ClipboardCheck,
  FileBarChart,
  FileSignature,
  FolderTree,
  LayoutDashboard,
  LogOut,
  PackageSearch,
  Settings,
  ShieldAlert,
  UsersRound,
  X,
} from "lucide-react";
import { navigation } from "../data/navigation";
import { roleBadgeLabel, visibleModules } from "../lib/access";
import { preloadModuleChunk } from "./PageContent";
import {
  getAppBrandingSync,
  getBrandInitials,
  type AppBrandingConfig,
} from "../lib/orgConfigService";
import type { DemoAccount, ModuleKey } from "../types";

const icons: Record<ModuleKey, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  attendance: CalendarCheck2,
  leave: ClipboardCheck,
  skp: FileSignature,
  programs: BarChart3,
  expenses: CircleDollarSign,
  violations: ShieldAlert,
  reports: FileBarChart,
  users: UsersRound,
  "master-data": Settings,
  settings: PackageSearch,
};

interface SidebarProps {
  account: DemoAccount;
  active: ModuleKey;
  open: boolean;
  onClose: () => void;
  onNavigate: (key: ModuleKey) => void;
  onLogout?: () => void;
}

export const Sidebar = memo(function Sidebar({
  account,
  active,
  open,
  onClose,
  onNavigate,
  onLogout,
}: SidebarProps) {
  const allowed = visibleModules(account);
  const navRef = useRef<HTMLElement>(null);
  const [indicatorTop, setIndicatorTop] = useState<number | null>(null);
  const [isReady, setIsReady] = useState(false);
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

  // Kalkulasi posisi vertikal tombol aktif agar gelombang meluncur mulus (skip di mobile drawer)
  const updateIndicator = () => {
    if (typeof window !== "undefined" && window.innerWidth <= 1024) return;
    if (!navRef.current) return;
    const activeEl = navRef.current.querySelector<HTMLElement>(".nav-link.active");
    if (!activeEl) {
      setIndicatorTop(null);
      return;
    }
    const navRect = navRef.current.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const relativeTop = activeRect.top - navRect.top + navRef.current.scrollTop;
    const centerY = relativeTop + activeRect.height / 2;
    const targetTop = Math.round(centerY - 58);
    setIndicatorTop((prev) => (prev === targetTop ? prev : targetTop));
    setIsReady(true);
  };

  useLayoutEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth <= 1024) return;
    const raf = requestAnimationFrame(updateIndicator);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [active]);

  useEffect(() => {
    if (!navRef.current) return;
    const navEl = navRef.current;
    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (typeof window !== "undefined" && window.innerWidth <= 1024) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateIndicator();
      });
    };

    navEl.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleUpdate);
      ro.observe(navEl);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      navEl.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      ro?.disconnect();
    };
  }, [active]);

  return (
    <>
      <button
        type="button"
        className={`sidebar-scrim ${open ? "is-open" : ""}`}
        aria-label="Tutup navigasi"
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        onClick={onClose}
      />
      <aside className={`sidebar ${open ? "is-open" : ""}`}>
        {/* Brand Header (Dinamis dari Setting Sistem Administrator) */}
        <div className="brand-row">
          <div className={`brand-mark-circle ${branding.logoDataUrl ? "has-logo" : ""}`}>
            {branding.logoDataUrl ? (
              <img src={branding.logoDataUrl} alt={branding.brandName} />
            ) : (
              <span className="brand-monogram">{getBrandInitials(branding.brandName)}</span>
            )}
          </div>
          <div className="brand-text">
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <strong>{branding.brandName}</strong>
              <span className={`badge-level-chip ${account.level}`} style={{ fontSize: "9px", padding: "1px 5px" }}>
                {roleBadgeLabel(account)}
              </span>
            </div>
            <small>{branding.systemName}</small>
          </div>
          <button className="sidebar-close" onClick={onClose} aria-label="Tutup menu">
            <X size={20} />
          </button>
        </div>

        {/* Navigation Tree */}
        <nav className="navigation" ref={navRef} aria-label="Navigasi sistem">
          {/* Floating Organic Wave Indicator: Meluncur mulus mengikuti menu yang aktif */}
          <div
            className="floating-wave-indicator"
            style={{
              transform: indicatorTop !== null ? `translate3d(0, ${indicatorTop}px, 0)` : "translate3d(0, -999px, 0)",
              opacity: isReady && indicatorTop !== null ? 1 : 0,
            }}
            aria-hidden="true"
          >
            <svg viewBox="0 0 44 116" preserveAspectRatio="none">
              <defs>
                <linearGradient id="waveRimGlow" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="rgba(255, 255, 255, 0)" />
                  <stop offset="30%" stopColor="rgba(255, 255, 255, 0.45)" />
                  <stop offset="50%" stopColor="rgba(56, 189, 248, 0.8)" />
                  <stop offset="70%" stopColor="rgba(255, 255, 255, 0.45)" />
                  <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
                </linearGradient>
              </defs>
              {/* Gelombang putih menyatu dengan page background */}
              <path
                d="M 44,0 C 44,28 10,32 10,58 C 10,84 44,88 44,116 L 44,0 Z"
                fill="var(--page-bg)"
              />
              {/* Rim light / kilauan halus di bibir gelombang agar terasa hidup */}
              <path
                d="M 44,0 C 44,28 10,32 10,58 C 10,84 44,88 44,116"
                fill="none"
                stroke="url(#waveRimGlow)"
                strokeWidth="1.6"
              />
            </svg>
          </div>

          {navigation.map((group) => {
            const items = group.items.filter((item) => allowed.includes(item.key));
            if (!items.length) return null;
            return (
              <div className="nav-group" key={group.label}>
                <p className="nav-group-label">{group.label}</p>
                <div className="nav-items">
                  {items.map((item) => {
                    const Icon = icons[item.key] || FolderTree;
                    const isActive = active === item.key;

                    return (
                      <div className={`nav-item-wrap ${isActive ? "active" : ""}`} key={item.key}>
                        <button
                          className={`nav-link ${isActive ? "active" : ""}`}
                          onMouseEnter={() => preloadModuleChunk(item.key)}
                          onFocus={() => preloadModuleChunk(item.key)}
                          onTouchStart={() => preloadModuleChunk(item.key)}
                          onClick={() => {
                            if (typeof window !== "undefined" && window.innerWidth <= 1024) {
                              onClose();
                              requestAnimationFrame(() => onNavigate(item.key));
                            } else {
                              onNavigate(item.key);
                            }
                          }}
                        >
                          <Icon size={18} strokeWidth={1.9} />
                          <span>{item.label}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Bottom logout action */}
          {onLogout && (
            <div className="nav-group secondary-group">
              <button
                className="nav-link"
                style={{ color: "#ef4444", marginTop: "4px" }}
                onClick={async () => {
                  const ok = await appConfirm({
                    tone: "warning",
                    title: "Keluar dari Akun?",
                    message: "Anda akan keluar dari sesi aktif saat ini dan diarahkan ke halaman login.",
                    confirmLabel: "Ya, Logout",
                  });
                  if (ok) {
                    onLogout();
                    onClose();
                  }
                }}
              >
                <LogOut size={18} strokeWidth={1.8} />
                <span>Keluar (Logout)</span>
              </button>
            </div>
          )}
        </nav>

        {/* Sidebar Footer matching mockup copyright */}
        <div className="sidebar-footer">
          <small className="copyright-tag">Copyright by Daysheet</small>
        </div>
      </aside>
    </>
  );
});
