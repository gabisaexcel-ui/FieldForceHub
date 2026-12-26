import { appAlert, appConfirm } from "./AppDialog";
import {
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MapPin,
  PenTool,
  Phone,
  Save,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { roleBadgeLabel } from "../lib/access";
import { getAreaOptions } from "../lib/masterDataService";
import {
  deleteUserSignature,
  fetchUserSignatures,
  uploadAndSaveUserSignature,
  type UserSignatureRecord,
} from "../lib/orgConfigService";
import { saveProfileData } from "../lib/profileService";
import type { DemoAccount } from "../types";
import { SearchableSelect } from "./SearchableSelect";

interface ProfileModalProps {
  account: DemoAccount;
  open: boolean;
  onClose: () => void;
  onSave: (updated: DemoAccount) => void;
  onToast: (message: string) => void;
}

export function ProfileModal({
  account,
  open,
  onClose,
  onSave,
  onToast,
}: ProfileModalProps) {
  // State Data Diri
  const [name, setName] = useState(account.name);
  const [position, setPosition] = useState(account.position || account.role);
  const [area, setArea] = useState(account.area);
  const [gender, setGender] = useState<"Laki-laki" | "Perempuan">(
    account.gender || "Laki-laki"
  );
  const [phone, setPhone] = useState(account.phone || "");
  const [address, setAddress] = useState(account.address || "");
  const [mapsUrl, setMapsUrl] = useState(account.mapsUrl || "");

  // State Kredensial Login (Username & Password)
  const [username, setUsername] = useState(account.username || account.code || "");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // State Tanda Tangan Digital (TTD) Pribadi
  const [mySig, setMySig] = useState<UserSignatureRecord | null>(null);
  const [uploadingMySig, setUploadingMySig] = useState(false);

  const [saving, setSaving] = useState(false);

  const areaOptions = useMemo(
    () => getAreaOptions([area, account.area]),
    [area, account.area]
  );

  // Sinkronkan data form & gambar TTD pribadi setiap kali akun berubah atau modal dibuka
  useEffect(() => {
    if (open) {
      setName(account.name || "");
      setPosition(account.position || account.role || "");
      setArea(account.area || "");
      setGender(account.gender || "Laki-laki");
      setPhone(account.phone || "");
      setAddress(account.address || "");
      setMapsUrl(account.mapsUrl || "");
      setUsername(account.username || account.code || "");
      setNewPassword("");
      setShowPassword(false);

      const myCode = (account.code || account.username || account.id || "").trim().toLowerCase();
      const myName = (account.name || "").trim().toLowerCase();
      void fetchUserSignatures().then((list) => {
        const found =
          list.find(
            (s) =>
              (myCode && s.userCode.trim().toLowerCase() === myCode) ||
              (myName && s.userName.trim().toLowerCase() === myName)
          ) || null;
        setMySig(found);
      });
    }
  }, [account, open]);

  const handleMySigPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMySig(true);
    try {
      const myCode = account.code || account.username || account.id;
      const list = await uploadAndSaveUserSignature(
        {
          userCode: myCode,
          userName: account.name,
          userRole: account.role,
        },
        file,
        account.name
      );
      const found =
        list.find(
          (s) =>
            s.userCode.trim().toLowerCase() === myCode.trim().toLowerCase() ||
            s.userName.trim().toLowerCase() === account.name.trim().toLowerCase()
        ) || null;
      setMySig(found);
      onToast("Gambar TTD Anda berhasil disimpan & otomatis tampil di surat PDF!");
    } catch (err: any) {
      await appAlert({
        tone: "danger",
        title: "Gagal Upload TTD",
        message: err?.message || "Gagal memproses gambar tanda tangan.",
      });
    } finally {
      setUploadingMySig(false);
      e.target.value = "";
    }
  };

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updatesPayload: any = {
        name,
        position,
        area,
        gender,
        phone,
        address,
        mapsUrl,
        username,
      };

      if (newPassword.trim()) {
        updatesPayload.password = newPassword.trim();
      }

      const res = await saveProfileData(account, updatesPayload);

      onSave(res.updatedAccount);
      onToast(
        newPassword.trim()
          ? `Profil & password baru berhasil disimpan dengan aman (terenkripsi hash)!`
          : `Profil (@${res.updatedAccount.username || username}) berhasil diperbarui!`
      );
      onClose();
    } catch (err: any) {
      await appAlert({
        tone: "error",
        title: "Gagal Menyimpan Data Diri",
        message: err?.message || "Terjadi kesalahan saat menyimpan data profil.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card profile-edit-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-with-badge">
            <h3>Edit Data Diri & Kredensial Akun</h3>
            <span className={`role-tag-pill ${account.level === "master" ? "fc" : account.role.toLowerCase()}`}>
              {roleBadgeLabel(account)}
            </span>
          </div>
          <button className="close-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="profile-form-body">
          {/* Readonly info tag */}
          <div className="profile-readonly-banner">
            <div>
              <span>User Code:</span>
              <strong>{account.code || account.id}</strong>
            </div>
            <div>
              <span>Role:</span>
              <strong>{roleBadgeLabel(account)}</strong>
            </div>
          </div>

          {/* Bagian Kredensial Login (Username & Password) */}
          <div
            style={{
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: "10px",
              padding: "14px 16px",
              marginBottom: "16px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "12px",
                color: "#1e293b",
                fontWeight: 700,
                fontSize: "13px",
              }}
            >
              <KeyRound size={16} className="text-primary-link" />
              <span>Kredensial Login Pribadi Anda</span>
            </div>

            <div className="input-row-dual">
              <div className="input-group">
                <label>Username Anda:</label>
                <div className="input-with-icon">
                  <User size={15} />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username login"
                    required
                  />
                </div>
              </div>

              <div className="input-group">
                <label>Password Baru (Opsional):</label>
                <div className="input-with-icon">
                  <Lock size={15} />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Kosongkan jika tidak diubah"
                  />
                  <button
                    type="button"
                    className="btn-toggle-eye"
                    onClick={() => setShowPassword(!showPassword)}
                    tabIndex={-1}
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            </div>
            <small className="muted-text" style={{ fontSize: "11px", display: "block", marginTop: "6px" }}>
              *Password disimpan terenkripsi dengan aman (SHA-256). Kosongkan kolom password bila tidak ingin mengubahnya.
            </small>
          </div>

          {/* Form fields: Nama, posisi, area, gender, nomor telepon, alamat */}
          <div className="input-group">
            <label>Nama Lengkap:</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Siti Firdaus"
              required
            />
          </div>

          <div className="input-row-dual">
            <div className="input-group">
              <label>Posisi / Jabatan:</label>
              <input
                type="text"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="Contoh: Field Coordinator Lapangan"
                required
              />
            </div>

            <div className="input-group">
              <label>Area Penugasan:</label>
              <SearchableSelect
                icon={<MapPin size={14} />}
                value={area}
                onChange={setArea}
                placeholder="Cari area penugasan..."
                options={areaOptions.map((a) => ({ value: a, label: a }))}
              />
            </div>
          </div>

          <div className="input-row-dual">
            <div className="input-group">
              <label>Jenis Kelamin (Gender):</label>
              <SearchableSelect
                value={gender}
                onChange={(v) => setGender(v as "Laki-laki" | "Perempuan")}
                placeholder="Cari gender..."
                options={[
                  { value: "Laki-laki", label: "Laki-laki" },
                  { value: "Perempuan", label: "Perempuan" },
                ]}
              />
            </div>

            <div className="input-group">
              <label>Nomor Telepon / WhatsApp:</label>
              <div className="input-with-icon">
                <Phone size={15} />
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Contoh: 083854377989"
                />
              </div>
            </div>
          </div>

          <div className="input-group">
            <label>Alamat Domisili:</label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Contoh: Jl. Manyar Kertoarjo No. 45, Surabaya"
              required
            />
          </div>

          <div className="input-group">
            <div className="label-with-action">
              <label>Lokasi / Tautan Google Maps (Pin Rumah/Base):</label>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link-preview-maps"
                >
                  <ExternalLink size={12} /> Buka di Maps
                </a>
              )}
            </div>
            <div className="input-with-icon">
              <MapPin size={15} />
              <input
                type="text"
                value={mapsUrl}
                onChange={(e) => setMapsUrl(e.target.value)}
                placeholder="https://maps.google.com/?q=-7.2798,112.7663"
              />
            </div>
            <small className="muted-text">
              Masukkan link Google Maps atau koordinat GPS untuk verifikasi titik presensi & operasional.
            </small>
          </div>

          {/* Bagian Tanda Tangan Digital (TTD) Pribadi */}
          <div
            style={{
              background: "#f8fafc",
              border: "1px solid #dbeafe",
              borderRadius: "10px",
              padding: "14px 16px",
              marginBottom: "14px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                marginBottom: "8px",
                flexWrap: "wrap",
              }}
            >
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "7px",
                  color: "#1e293b",
                  fontWeight: 700,
                  fontSize: "13px",
                }}
              >
                <PenTool size={15} color="#1d4ed8" />
                <span>Tanda Tangan Digital Saya (TTD)</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <label
                  className="btn-table-action outline"
                  style={{ cursor: uploadingMySig ? "wait" : "pointer", margin: 0 }}
                >
                  <Upload size={12} />{" "}
                  {uploadingMySig
                    ? "Mengupload..."
                    : mySig?.signatureDataUrl
                    ? "Ganti TTD"
                    : "Upload Gambar TTD"}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingMySig}
                    style={{ display: "none" }}
                    onChange={(e) => void handleMySigPick(e)}
                  />
                </label>
                {mySig && (
                  <button
                    type="button"
                    className="btn-table-action danger"
                    onClick={async () => {
                      const ok = await appConfirm({
                        tone: "danger",
                        title: "Hapus Gambar TTD Anda?",
                        message: "Gambar tanda tangan digital Anda akan dihapus dari surat PDF.",
                        confirmLabel: "Ya, Hapus",
                      });
                      if (!ok) return;
                      await deleteUserSignature(mySig.id, account.name);
                      setMySig(null);
                      onToast("Gambar TTD Anda dihapus.");
                    }}
                  >
                    <Trash2 size={12} /> Hapus
                  </button>
                )}
              </div>
            </div>

            {mySig?.signatureDataUrl ? (
              <div className="org-sig-canvas-box" style={{ height: 78 }}>
                <img src={mySig.signatureDataUrl} alt={`TTD ${account.name}`} />
              </div>
            ) : (
              <small className="muted-text" style={{ display: "block", lineHeight: 1.45 }}>
                Belum ada gambar TTD. Upload gambar tanda tangan (disarankan{" "}
                <strong>PNG transparan</strong>) agar otomatis tampil di Surat Cuti, SKP, &amp;
                dokumen PDF Anda.
              </small>
            )}
          </div>

          <div className="modal-foot">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
              Batal
            </button>
            <button type="submit" className="btn-primary-action" disabled={saving}>
              <Save size={15} /> {saving ? "Menyimpan ke Supabase..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
