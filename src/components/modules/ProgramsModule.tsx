import { Camera, Check, FileSpreadsheet, RotateCcw, Upload, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { appAlert } from "../AppDialog";
import { canReviewOperational } from "../../lib/access";
import { exportProgramTrackerExcel } from "../../lib/exportService";
import { getAreaOptions } from "../../lib/masterDataService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import {
  fetchProgramItems,
  submitProgramDocumentation,
  verifyProgramDocumentation,
} from "../../lib/programTrackerService";
import type { DemoAccount, OperationalRole, ProgramTrackerItem } from "../../types";
import { SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";

export function ProgramsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const isReviewer = canReviewOperational(account);
  const [items, setItems] = useState<ProgramTrackerItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);

  const [store, setStore] = useState("");
  const [city, setCity] = useState(account.area || "Surabaya");
  const [program, setProgram] = useState("Visibility Display Gondola");
  const [programType, setProgramType] = useState("Visibility");
  const [period, setPeriod] = useState(() =>
    new Date().toLocaleDateString("id-ID", { month: "short", year: "numeric" })
  );
  const [budgetAmount, setBudgetAmount] = useState(5000000);
  const [targetRoles, setTargetRoles] = useState<OperationalRole[]>(["MD", "MDPS", "Salesman"]);
  const [notes, setNotes] = useState("");
  const [uploadedPhotos, setUploadedPhotos] = useState<{ key: string; name: string; preview: string }[]>([]);
  const [uploading, setUploading] = useState(false);

  const [galleryModal, setGalleryModal] = useState<{
    title: string;
    images: { label: string; url: string | null }[];
  } | null>(null);

  const loadData = useCallback(async () => {
    const list = await fetchProgramItems();
    setItems(list);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const handlePhotoFilesPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const next: { key: string; name: string; preview: string }[] = [];
      for (const file of files) {
        if (!file.type.startsWith("image/")) {
          onToast(`File ${file.name} bukan JPG/PNG!`);
          continue;
        }
        const dataUrl = await fileToDataUrl(file, true);
        const ext = file.name.split(".").pop() || "jpg";
        const key = generateMediaKey("program-photos", account.code || "user", ext);
        await saveMediaLocally(key, dataUrl, file.name);
        next.push({ key, name: file.name, preview: dataUrl });
      }
      setUploadedPhotos((prev) => [...prev, ...next]);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submitProgramDocumentation(account, {
      store,
      city,
      program,
      programType,
      period,
      budgetAmount,
      targetRoles,
      notes,
      photos: uploadedPhotos.map((p) => p.name),
      photoKeys: uploadedPhotos.map((p) => p.key),
    });

    if (!res.success) {
      await appAlert({
        tone: "error",
        title: "Gagal Menyimpan Dokumentasi",
        message: res.error || "Terjadi kesalahan saat menyimpan dokumentasi program.",
      });
      return;
    }

    if (res.items) setItems(res.items);
    setModalOpen(false);
    setStore("");
    setNotes("");
    setUploadedPhotos([]);
    onToast("Dokumentasi foto program berhasil diupload & link foto tersimpan!");
  };

  const openGallery = async (item: ProgramTrackerItem) => {
    const keys = item.photoKeys?.length ? item.photoKeys : item.photos;
    const resolved = await Promise.all(
      keys.map(async (k, idx) => ({
        label: item.photos[idx] || `Foto ${idx + 1}`,
        url: await getMediaLocally(k),
      }))
    );
    setGalleryModal({ title: `${item.store} — ${item.program}`, images: resolved });
  };

  const toggleRoleTarget = (r: OperationalRole) => {
    setTargetRoles((prev) =>
      prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]
    );
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">PROGRAM TRACKER</span>
          <h1 className="module-title">Monitoring Dokumentasi Toko</h1>
          <p className="module-desc">
            Dokumentasi display toko (JPG/PNG), keterangan wajib, verifikasi FC, dan export Excel beserta link foto.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportProgramTrackerExcel(items);
              onToast("Rekap Excel Program Tracker (+ link foto) berhasil didownload!");
            }}
          >
            <FileSpreadsheet size={15} /> Export Excel + Link Foto
          </button>
          <button className="btn-primary-action" onClick={() => setModalOpen(true)}>
            <Upload size={15} /> Upload Foto Dokumentasi
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <article className="panel" style={{ textAlign: "center", padding: "36px 20px" }}>
          <Camera size={28} className="text-muted" style={{ margin: "0 auto 10px" }} />
          <p className="muted-text" style={{ margin: 0 }}>
            Belum ada dokumentasi foto program. Klik <strong>"Upload Foto Dokumentasi"</strong> untuk menambahkan dokumentasi toko pertama.
          </p>
        </article>
      ) : (
        <div className="program-cards-grid">
          {items.map((item) => (
          <article className="panel program-store-card" key={item.id}>
            <div className="store-card-head">
              <div>
                <h3>{item.store}</h3>
                <small>
                  {item.city} • PIC: {item.owner} ({item.ownerRole || "Manpower"})
                </small>
                <div className="muted-text" style={{ fontSize: 11, marginTop: 2 }}>
                  {item.program} {item.period ? `• ${item.period}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                <StatusBadge status={item.verificationStatus || item.status} />
              </div>
            </div>

            <p className="program-notes">{item.notes}</p>

            <div className="photo-preview-thumbnails" onClick={() => void openGallery(item)}>
              {item.photos.map((ph, idx) => (
                <div key={idx} className="photo-placeholder-box clickable">
                  <Camera size={16} />
                  <span>{ph.length > 14 ? `Foto ${idx + 1}` : ph}</span>
                </div>
              ))}
            </div>

            <div className="store-card-foot">
              <button
                className="btn-table-action outline"
                onClick={() => void openGallery(item)}
              >
                Lihat {item.photos.length} Foto
              </button>
              {isReviewer && item.verificationStatus !== "Terverifikasi" ? (
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn-table-action green"
                    onClick={async () => {
                      const next = await verifyProgramDocumentation(item.id, account, "Terverifikasi");
                      setItems(next);
                      onToast(`Dokumentasi ${item.store} Terverifikasi!`);
                    }}
                  >
                    <Check size={12} /> Verifikasi
                  </button>
                  <button
                    className="btn-table-action danger"
                    onClick={async () => {
                      const next = await verifyProgramDocumentation(item.id, account, "Revisi");
                      setItems(next);
                      onToast(`Dokumentasi ${item.store} ditandai Revisi.`);
                    }}
                  >
                    <RotateCcw size={12} /> Revisi
                  </button>
                </div>
              ) : (
                <small>{item.lastUpdated}</small>
              )}
            </div>
          </article>
        ))}
        </div>
      )}

      {/* Modal Upload Dokumentasi Foto */}
      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 560 }}>
            <div className="modal-head">
              <h3>Input Dokumentasi Foto Program</h3>
              <button className="close-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Nama Toko:</label>
                  <input
                    placeholder="Contoh: Apotek Kimia Farma 12"
                    value={store}
                    onChange={(e) => setStore(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Kota / Area:</label>
                  <SearchableSelect
                    value={city}
                    onChange={setCity}
                    placeholder="Cari kota / area..."
                    options={getAreaOptions([city, account.area]).map((a) => ({
                      value: a,
                      label: a,
                    }))}
                  />
                </div>
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Jenis Program:</label>
                  <SearchableSelect
                    value={programType}
                    onChange={setProgramType}
                    placeholder="Cari jenis program..."
                    options={[
                      { value: "Visibility", label: "Visibility Display" },
                      { value: "Promo Fund", label: "Promo Fund" },
                      { value: "Rafraksi", label: "Rafraksi" },
                      { value: "Rebate", label: "Rebate" },
                    ]}
                  />
                </div>
                <div className="input-group">
                  <label>Nama Program:</label>
                  <input value={program} onChange={(e) => setProgram(e.target.value)} required />
                </div>
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Periode:</label>
                  <input value={period} onChange={(e) => setPeriod(e.target.value)} />
                </div>
                <div className="input-group">
                  <label>Budget (Rp):</label>
                  <input
                    type="number"
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(Number(e.target.value))}
                  />
                </div>
              </div>

              {isReviewer && (
                <div className="input-group">
                  <label>Target Role Pelaksana:</label>
                  <div style={{ display: "flex", gap: 12 }}>
                    {(["MD", "MDPS", "Salesman"] as OperationalRole[]).map((r) => (
                      <label key={r} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={targetRoles.includes(r)}
                          onChange={() => toggleRoleTarget(r)}
                        />
                        {r}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="input-group">
                <label>Upload Foto Dokumentasi (JPG/PNG - Wajib):</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  multiple
                  onChange={handlePhotoFilesPick}
                />
                {uploading && <small>Memproses foto...</small>}
                {uploadedPhotos.length > 0 && (
                  <div className="upload-thumb-strip">
                    {uploadedPhotos.map((p, i) => (
                      <img key={i} src={p.preview} alt={p.name} className="upload-thumb-img" />
                    ))}
                  </div>
                )}
              </div>

              <div className="input-group">
                <label>Keterangan Dokumentasi (Wajib):</label>
                <textarea
                  rows={3}
                  placeholder="Jelaskan posisi display, kondisi rak, atau catatan toko..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  required
                />
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action" disabled={uploading}>
                  Simpan Dokumentasi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Galeri Foto */}
      {galleryModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 680 }}>
            <div className="modal-head">
              <h3>{galleryModal.title}</h3>
              <button className="close-btn" onClick={() => setGalleryModal(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="gallery-grid-modal">
              {galleryModal.images.map((img, i) => (
                <div key={i} className="gallery-card-item">
                  {img.url ? (
                    <img src={img.url} alt={img.label} />
                  ) : (
                    <div className="gallery-placeholder">
                      <Camera size={24} />
                      <small>{img.label}</small>
                    </div>
                  )}
                  <small>{img.label}</small>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
