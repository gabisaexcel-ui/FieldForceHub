import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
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

interface LoginPageProps {
  onLoginSuccess: (account: DemoAccount, divisionPath: string) => void;
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [branding, setBranding] = useState<AppBrandingConfig>(() => getAppBrandingSync());

  useEffect(() => {
    void fetchAppBranding().then(setBranding);
    const onBrand = () => setBranding(getAppBrandingSync());
    window.addEventListener("fieldforce:branding-changed", onBrand);
    return () => window.removeEventListener("fieldforce:branding-changed", onBrand);
  }, []);

  // State Login Form (default ke Administrator)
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
    <div className="login-page-container">
      <div className="login-card-wrapper">
        {/* Header Branding (Dinamis dari Setting Sistem Administrator) */}
        <div className="login-header-section">
          <div className="login-brand-badge">
            <div className={`login-brand-logo-wrap ${branding.logoDataUrl ? "has-logo" : ""}`}>
              {branding.logoDataUrl ? (
                <img src={branding.logoDataUrl} alt={branding.brandName} />
              ) : (
                <span>{getBrandInitials(branding.brandName)}</span>
              )}
            </div>
            <div className="login-brand-text">
              <h2>{branding.brandName}</h2>
              <span>{branding.systemName}</span>
            </div>
          </div>
          <h1>Masuk ke Sistem</h1>
          <p className="login-subtitle">
            Masuk dengan akun Administrator atau langsung sesuai role operasional (FC, MD, MDPS, Salesman, TS, KAM).
          </p>
        </div>

        {/* Error Alert Banner */}
        {errorMessage && (
          <div className="auth-error-banner">
            <strong>Perhatian:</strong> {errorMessage}
          </div>
        )}

        {/* Form Login Langsung */}
        <form onSubmit={handleLoginSubmit} className="login-form-main">
          <div className="login-inputs-grid">
            <div className="login-input-group full-width">
              <label>Username Anda:</label>
              <div className="input-with-icon">
                <User size={16} className="text-muted" />
                <input
                  type="text"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder="Contoh: administrator / fc / md / mdps / salesman"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="login-input-group full-width">
              <label>Password:</label>
              <div className="input-with-icon">
                <Lock size={16} className="text-muted" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Masukkan password Anda"
                  required
                />
                <button
                  type="button"
                  className="btn-toggle-eye"
                  onClick={() => setShowPassword(!showPassword)}
                  tabIndex={-1}
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <button
            type="submit"
            className="btn-login-submit"
            disabled={loading}
            style={{ marginTop: "18px" }}
          >
            {loading ? (
              "Memverifikasi Akun di Supabase..."
            ) : (
              <>
                <span>Masuk ke Akun Saya</span>
                <ArrowRight size={18} />
              </>
            )}
          </button>

          {/* Quick Accounts Helper — 7 Direct Roles */}
          <div className="quick-accounts-card" style={{ marginTop: "24px" }}>
            <div className="quick-accounts-head">
              <KeyRound size={15} className="text-muted" />
              <strong>Pilih Akun Langsung per Role (Password: 123):</strong>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "10px" }}>
              {hierarchyAccounts.map((item) => {
                const isSelected = loginUsername.toLowerCase() === item.username.toLowerCase();
                const isAdmin = item.level === "master";
                const meta = divisionMeta[item.role];

                return (
                  <button
                    type="button"
                    key={item.username}
                    onClick={() => handleFillQuickAccount(item)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "8px 12px",
                      background: isSelected ? "#eff6ff" : "#ffffff",
                      borderRadius: "8px",
                      border: `1px solid ${isSelected ? "#2563eb" : "#e2e8f0"}`,
                      cursor: "pointer",
                      textAlign: "left",
                      gap: "8px",
                      width: "100%",
                    }}
                    title={`${item.name} (${item.position})`}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      {isAdmin ? (
                        <Shield size={15} className="text-primary" />
                      ) : (
                        <UserCheck size={15} className="text-muted" />
                      )}
                      <div>
                        <div style={{ fontSize: "12.5px", fontWeight: 700, color: isAdmin ? "#1d4ed8" : "#1e293b" }}>
                          {isAdmin ? "Administrator" : item.role}{" "}
                          <span style={{ fontWeight: 400, color: "#64748b", fontSize: "11.5px" }}>
                            — {meta?.name || item.position}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span
                      className="quick-chip-btn"
                      style={
                        isSelected
                          ? { borderColor: "#2563eb", background: "#dbeafe", color: "#1d4ed8" }
                          : {}
                      }
                    >
                      <strong>@{item.username}</strong>
                    </span>
                  </button>
                );
              })}
            </div>

            <small
              className="muted-text"
              style={{ display: "block", marginTop: "12px", fontSize: "11px", textAlign: "center" }}
            >
              *Pengelolaan akun & pengaturan sistem sepenuhnya berada di <strong>Administrator</strong>.
            </small>
          </div>
        </form>
      </div>
    </div>
  );
}
