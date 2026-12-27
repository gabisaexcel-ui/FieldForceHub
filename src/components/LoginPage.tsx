import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Eye,
  EyeOff,
  FileSignature,
  KeyRound,
  Lock,
  MapPin,
  Shield,
  User,
  UserCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { divisionMeta, hierarchyAccounts, loginWithCredentials } from "../lib/authService";
import {
  fetchAppBranding,
  getAppBrandingSync,
  getBrandInitials,
  type AppBrandingConfig,
} from "../lib/orgConfigService";
import type { DemoAccount } from "../types";
import { DaySheetLoader } from "./DaySheetLoader";

interface LoginPageProps {
  onLoginSuccess: (account: DemoAccount, divisionPath: string) => void;
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [showQuickRoles, setShowQuickRoles] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [branding, setBranding] = useState<AppBrandingConfig>(() => getAppBrandingSync());

  useEffect(() => {
    void fetchAppBranding().then(setBranding);
    const onBrand = () => setBranding(getAppBrandingSync());
    window.addEventListener("fieldforce:branding-changed", onBrand);
    return () => window.removeEventListener("fieldforce:branding-changed", onBrand);
  }, []);

  const [loginUsername, setLoginUsername] = useState("administrator");
  const [loginPassword, setLoginPassword] = useState("123");

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setLoading(true);

    try {
      const account = await loginWithCredentials(loginUsername, loginPassword);
      const targetPath = account.level === "master" ? "/admin" : `/${account.role}`;
      onLoginSuccess(account, targetPath);
    } catch (err: any) {
      setErrorMessage(err?.message || "Gagal masuk. Periksa username dan password Anda.");
    } finally {
      setLoading(false);
    }
  };

  const handleFillQuickAccount = (item: (typeof hierarchyAccounts)[0]) => {
    setLoginUsername(item.username);
    setLoginPassword(item.pass);
    setErrorMessage(null);
  };

  return (
    <div className="login-page-container login-v2-bg">
      {loading && (
        <DaySheetLoader
          fullscreen
          size="lg"
          label="Memverifikasi akun Anda..."
          showCopyright
        />
      )}

      <div className="login-v2-shell">
        {/* Panel Kiri: Identitas Perusahaan & Ringkasan Platform */}
        <section className="login-v2-brand-pane" aria-label="Informasi sistem">
          <div className="login-v2-brand-top">
            <div className="login-v2-org-row">
              <div className={`login-v2-org-logo ${branding.logoDataUrl ? "has-logo" : ""}`}>
                {branding.logoDataUrl ? (
                  <img src={branding.logoDataUrl} alt={branding.brandName} />
                ) : (
                  <span>{getBrandInitials(branding.brandName)}</span>
                )}
              </div>
              <div className="login-v2-org-text">
                <strong>{branding.brandName}</strong>
                <span>{branding.systemName}</span>
              </div>
            </div>

            <div className="login-v2-hero">
              <h2>Kontrol Operasional Tim Lapangan Lebih Presisi.</h2>
              <p>
                Satu workspace terintegrasi untuk monitoring absensi GPS, pengajuan cuti &amp; SKP otomatis, program tracker, hingga rekap expenses bulanan.
              </p>
            </div>

            <ul className="login-v2-highlights">
              <li>
                <span className="login-v2-hl-icon">
                  <MapPin size={15} />
                </span>
                <div>
                  <strong>Sebaran Area &amp; Presensi Real-Time</strong>
                  <small>Peta interaktif manpower &amp; rekap kehadiran otomatis</small>
                </div>
              </li>
              <li>
                <span className="login-v2-hl-icon">
                  <FileSignature size={15} />
                </span>
                <div>
                  <strong>SKP &amp; Surat Formal Digital</strong>
                  <small>Alur review FC, TTD TS multi-user, dan export PDF/ZIP</small>
                </div>
              </li>
              <li>
                <span className="login-v2-hl-icon">
                  <CircleDollarSign size={15} />
                </span>
                <div>
                  <strong>Cash Advance &amp; Rekap Expenses</strong>
                  <small>Saldo bulanan transparan, bukti TF, dan kontrol nota</small>
                </div>
              </li>
            </ul>
          </div>

          <div className="login-v2-brand-footer">
            <a
              href="https://daysheet.id"
              target="_blank"
              rel="noopener noreferrer"
              className="login-v2-powered"
              style={{ textDecoration: "none" }}
            >
              <img src="/daysheet-logo.png" alt="DaySheet" />
              <div>
                <small>Powered by</small>
                <strong>daysheet.id</strong>
              </div>
            </a>
            <a
              href="https://daysheet.id"
              target="_blank"
              rel="noopener noreferrer"
              className="login-v2-copy-left"
              style={{ textDecoration: "none" }}
            >
              &copy; daysheet.id 2026
            </a>
          </div>
        </section>

        {/* Panel Kanan: Form Login Utama */}
        <section className="login-v2-form-pane">
          {/* Header kompak khusus Mobile */}
          <div className="login-v2-mobile-brand">
            <div className={`login-v2-org-logo ${branding.logoDataUrl ? "has-logo" : ""}`}>
              {branding.logoDataUrl ? (
                <img src={branding.logoDataUrl} alt={branding.brandName} />
              ) : (
                <span>{getBrandInitials(branding.brandName)}</span>
              )}
            </div>
            <div className="login-v2-mobile-brand-text">
              <strong>{branding.brandName}</strong>
              <span>{branding.systemName}</span>
            </div>
          </div>

          <div className="login-v2-form-head">
            <span className="login-v2-eyebrow">PORTAL AKSES OPERASIONAL</span>
            <h1>Masuk ke Akun Anda</h1>
            <p>
              Gunakan kredensial Administrator atau akun role operasional (FC, MD, MDPS, Salesman, TS, KAM).
            </p>
          </div>

          {errorMessage && (
            <div className="login-v2-error" role="alert">
              <AlertCircle size={16} />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="login-v2-form">
            <div className="login-v2-field">
              <label htmlFor="login-username">Username</label>
              <div className="login-v2-input-box">
                <User size={16} className="login-v2-input-icon" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder="Contoh: administrator, fc, md, salesman"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="login-v2-field">
              <label htmlFor="login-password">Password</label>
              <div className="login-v2-input-box">
                <Lock size={16} className="login-v2-input-icon" />
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Masukkan password akun"
                  required
                />
                <button
                  type="button"
                  className="login-v2-eye-btn"
                  onClick={() => setShowPassword((v) => !v)}
                  tabIndex={-1}
                  aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="login-v2-submit-btn"
              disabled={loading}
            >
              <span>Masuk ke Dashboard</span>
              <ArrowRight size={17} />
            </button>
          </form>

          {/* Akses Cepat Akun Role (Collapsible agar tampilan login bersih & ringkas) */}
          <div className="login-v2-quick-section">
            <button
              type="button"
              className="login-v2-quick-toggle"
              onClick={() => setShowQuickRoles((v) => !v)}
              aria-expanded={showQuickRoles}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                <KeyRound size={14} />
                <span>Pilih Akun Cepat per Role (Password: 123)</span>
              </span>
              {showQuickRoles ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showQuickRoles && (
              <div className="login-v2-quick-grid">
                {hierarchyAccounts.map((item) => {
                  const isSelected =
                    loginUsername.toLowerCase() === item.username.toLowerCase();
                  const isAdmin = item.level === "master";
                  const meta = divisionMeta[item.role];

                  return (
                    <button
                      type="button"
                      key={item.username}
                      className={`login-v2-role-chip ${isSelected ? "is-selected" : ""}`}
                      onClick={() => handleFillQuickAccount(item)}
                      title={`${item.name} — ${meta?.name || item.position}`}
                    >
                      <div className="login-v2-role-chip-top">
                        {isAdmin ? <Shield size={13} /> : <UserCheck size={13} />}
                        <strong>{isAdmin ? "Admin" : item.role}</strong>
                      </div>
                      <span>@{item.username}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <footer className="login-v2-form-footer">
            <a
              href="https://daysheet.id"
              target="_blank"
              rel="noopener noreferrer"
              className="login-v2-footer-link"
            >
              <img src="/daysheet-logo.png" alt="DaySheet" />
              <span>&copy; daysheet.id 2026 &bull; All rights reserved</span>
            </a>
          </footer>
        </section>
      </div>
    </div>
  );
}
