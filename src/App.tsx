import { CheckCircle2, X } from "lucide-react";
import { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AppDialogHost } from "./components/AppDialog";
import { LoginPage } from "./components/LoginPage";
import { PageContent } from "./components/PageContent";
import { Sidebar } from "./components/Sidebar";
import { Topbar } from "./components/Topbar";
import { navigation } from "./data/navigation";
import { useRealtimeSync } from "./hooks/useRealtimeSync";
import { roleBadgeLabel, visibleModules } from "./lib/access";
import {
  clearSession,
  getSession,
  operationalDivisions,
  saveSession,
} from "./lib/authService";
import {
  fetchAppBranding,
  getAppBrandingSync,
  preloadOrgAssetsForPdf,
} from "./lib/orgConfigService";
import { fetchProfile } from "./lib/profileService";
import type { DemoAccount, ModuleKey, OperationalRole } from "./types";

const validModules: ModuleKey[] = [
  "dashboard",
  "attendance",
  "leave",
  "skp",
  "programs",
  "expenses",
  "violations",
  "reports",
  "users",
  "master-data",
  "settings",
];

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [account, setAccount] = useState<DemoAccount | null>(() => getSession());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Parse path: /:prefix or /:prefix/:module (admin untuk Administrator, atau FC/MD/MDPS/Salesman/TS/KAM)
  const { currentDivision, currentModule } = useMemo(() => {
    const rawSegments = location.pathname.split("/").filter(Boolean);
    const defaultRole = account?.role || "FC";

    if (rawSegments.length === 0) {
      return { currentDivision: defaultRole, currentModule: "dashboard" as ModuleKey };
    }

    const first = rawSegments[0];
    if (first.toLowerCase() === "admin" || first.toLowerCase() === "all") {
      const second = rawSegments[1] as ModuleKey | undefined;
      const mod = second && validModules.includes(second) ? second : "dashboard";
      return { currentDivision: "ALL" as OperationalRole, currentModule: mod };
    }

    const matchedDiv = operationalDivisions.find(
      (d) => d.toLowerCase() === first.toLowerCase()
    );

    if (matchedDiv) {
      const second = rawSegments[1] as ModuleKey | undefined;
      const mod = second && validModules.includes(second) ? second : "dashboard";
      return { currentDivision: matchedDiv, currentModule: mod };
    }

    // Direct module path e.g. /attendance
    if (validModules.includes(first as ModuleKey)) {
      return { currentDivision: defaultRole, currentModule: first as ModuleKey };
    }

    return { currentDivision: defaultRole, currentModule: "dashboard" as ModuleKey };
  }, [location.pathname, account?.role]);

  const activeModule = currentModule;
  const deferredActiveModule = useDeferredValue(activeModule);

  // Realtime hook
  const sync = useCallback(
    () => window.dispatchEvent(new CustomEvent("fieldforce:data-changed")),
    []
  );
  const dummyAccount: DemoAccount = account || {
    id: "guest",
    name: "Guest",
    initials: "GU",
    level: "user",
    role: "FC",
    division: "FC",
    area: "Nasional",
  };
  const realtimeConnected = useRealtimeSync(dummyAccount, sync);

  // Jika belum login, pastikan diarahkan ke /login
  useEffect(() => {
    if (!account) {
      if (location.pathname !== "/login") {
        navigate("/login", { replace: true });
      }
    }
  }, [account, location.pathname, navigate]);

  const baseRouteFor = useCallback(
    (acc: DemoAccount) => (acc.level === "master" ? "/admin" : `/${acc.role}`),
    []
  );

  // Jika sudah login tapi buka /login atau root '/', arahkan ke rute akun
  useEffect(() => {
    if (account) {
      if (location.pathname === "/" || location.pathname === "/login") {
        navigate(baseRouteFor(account), { replace: true });
      }
    }
  }, [account, location.pathname, navigate]);

  // Jangan ubah role akun Administrator; untuk role operasional pastikan URL sesuai role akunnya
  useEffect(() => {
    if (account && account.level !== "master" && currentDivision !== "ALL" && currentDivision !== account.role) {
      const target = activeModule === "dashboard" ? `/${account.role}` : `/${account.role}/${activeModule}`;
      navigate(target, { replace: true });
    }
  }, [currentDivision, account, activeModule, navigate]);

  // Sinkronisasi judul tab browser & branding sistem
  useEffect(() => {
    const applyTitle = () => {
      const b = getAppBrandingSync();
      document.title = `${b.systemName} - ${b.brandName}`;
    };
    applyTitle();
    void fetchAppBranding().then(applyTitle);
    window.addEventListener("fieldforce:branding-changed", applyTitle);
    return () => window.removeEventListener("fieldforce:branding-changed", applyTitle);
  }, []);

  // Sinkronisasi data profil & aset organisasi (Kop Surat, TTD, Rekening Refund) dari Supabase
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    void preloadOrgAssetsForPdf();
    void fetchProfile(account).then((loaded) => {
      if (!cancelled && JSON.stringify(loaded) !== JSON.stringify(account)) {
        setAccount(loaded);
        saveSession(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [account?.id]);

  // Event listener saat profil diperbarui
  useEffect(() => {
    const handleProfileUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<DemoAccount>;
      if (customEvent.detail && account && customEvent.detail.id === account.id) {
        setAccount(customEvent.detail);
        saveSession(customEvent.detail);
      }
    };
    window.addEventListener("fieldforce:profile-updated", handleProfileUpdated);
    return () => {
      window.removeEventListener("fieldforce:profile-updated", handleProfileUpdated);
    };
  }, [account]);

  // Timeout toast
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  // Validasi hak akses modul yang diizinkan untuk role ini
  useEffect(() => {
    if (!account) return;
    const allowed = visibleModules(account);
    if (!allowed.includes(activeModule)) {
      navigate(baseRouteFor(account), { replace: true });
    }
  }, [account, activeModule, navigate]);

  // Navigasi non-blocking via startTransition agar animasi sidebar & tutup drawer HP tetap mulus 60fps
  const navigateTo = useCallback(
    (key: ModuleKey) => {
      if (!account) return;
      const base = baseRouteFor(account);
      const target = key === "dashboard" ? base : `${base}/${key}`;
      startTransition(() => {
        navigate(target);
      });
    },
    [account, baseRouteFor, navigate]
  );

  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleOpenMenu = useCallback(() => setSidebarOpen(true), []);

  const handleAccountChange = useCallback((updated: DemoAccount) => {
    setAccount(updated);
    saveSession(updated);
  }, []);

  const handleLoginSuccess = useCallback(
    (newAccount: DemoAccount, divisionPath: string) => {
      setAccount(newAccount);
      navigate(divisionPath, { replace: true });
      setToast(`Selamat datang, ${newAccount.name} (${roleBadgeLabel(newAccount)})!`);
    },
    [navigate]
  );

  const handleLogout = useCallback(() => {
    clearSession();
    setAccount(null);
    navigate("/login", { replace: true });
    setToast("Berhasil keluar dari sesi akun.");
  }, [navigate]);

  // Tampilkan halaman Login jika belum login
  if (!account) {
    return (
      <>
        <LoginPage onLoginSuccess={handleLoginSuccess} />
        {toast && (
          <div className="toast" role="status">
            <CheckCircle2 size={19} />
            <span>{toast}</span>
            <button onClick={() => setToast(null)} aria-label="Tutup">
              <X size={16} />
            </button>
          </div>
        )}
      </>
    );
  }

  const activeMeta = navigation
    .flatMap((group) => group.items)
    .find((item) => item.key === activeModule);

  return (
    <div className="app-shell">
      <Sidebar
        account={account}
        active={activeModule}
        open={sidebarOpen}
        onClose={handleCloseSidebar}
        onNavigate={navigateTo}
        onLogout={handleLogout}
      />
      <div className="app-main">
        <Topbar
          account={account}
          realtimeConnected={realtimeConnected}
          onAccountChange={handleAccountChange}
          onOpenMenu={handleOpenMenu}
          onNavigate={navigateTo}
          onToast={setToast}
          onLogout={handleLogout}
        />
        <main className="page-content" aria-label={activeMeta?.label}>
          <PageContent
            active={deferredActiveModule}
            account={account}
            onToast={setToast}
            onNavigate={navigateTo}
            onAccountChange={handleAccountChange}
          />
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={19} />
          <span>{toast}</span>
          <button onClick={() => setToast(null)} aria-label="Tutup">
            <X size={16} />
          </button>
        </div>
      )}
      <AppDialogHost />
    </div>
  );
}
