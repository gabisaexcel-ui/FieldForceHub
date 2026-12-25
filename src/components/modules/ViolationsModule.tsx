import { Download, Eye, FileSpreadsheet, ShieldAlert, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { appConfirm } from "../AppDialog";
import { canReviewOperational } from "../../lib/access";
import { fetchAllAccounts } from "../../lib/authService";
import { exportViolationsExcel, exportViolationsPdf } from "../../lib/exportService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import { createViolation, deleteViolation, fetchViolations } from "../../lib/violationService";
import type { DemoAccount, OperationalRole, ViolationRecord } from "../../types";
import { SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";

export function ViolationsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const canInput = canReviewOperational(account);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [modalOpen, setModalOpen] = useState(false);

  const [selectedUserCode, setSelectedUserCode] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [category, setCategory] = useState<ViolationRecord["category"]>("Absensi");
  const [severity, setSeverity] = useState<ViolationRecord["severity"]>("Sedang");
  const [desc, setDesc] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<{ key: string; name: string } | null>(null);

  const [previewEvidence, setPreviewEvidence] = useState<{ title: string; url: string; name: string } | null>(null);

  const loadData = useCallback(async () => {
    const [list, accs] = await Promise.all([fetchViolations(), fetchAllAccounts()]);
    setViolations(list);
    setAccounts(accs);
    if (accs.length > 0) {
      setSelectedUserCode((prev) => prev || accs[0].code || accs[0].username || accs[0].id);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const visibleViolations = useMemo(() => {
    if (canInput) return violations;
    return violations.filter(
      (v) =>
        v.employee.toLowerCase() === account.name.toLowerCase() ||
        (account.code && v.userCode === account.code)
    );
  }, [violations, canInput, account]);

  const handleEvidencePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("violation-evidence", selectedUserCode, ext);
    await saveMediaLocally(key, dataUrl, file.name);
    setEvidenceFile({ key, name: file.name });
  };

  const handleAddViolation = async (e: React.FormEvent) => {
    e.preventDefault();
    const person = accounts.find((m) => (m.code || m.username || m.id) === selectedUserCode);
    const next = await createViolation(account, {
      employee: person?.name || selectedUserCode,
      userCode: person?.code || person?.username || selectedUserCode,
      role: (person?.role as OperationalRole) || "MD",
      area: person?.area || "Surabaya",
      date,
      category,
      severity,
      description: desc,
      evidenceKey: evidenceFile?.key,
      evidenceName: evidenceFile?.name,
    });
    setViolations(next);
    setModalOpen(false);
    setDesc("");
    setEvidenceFile(null);
    onToast("Pelanggaran baru berhasil dicatat dan masuk ke rekap personal!");
  };

  const handleViewEvidence = async (v: ViolationRecord) => {
    if (!v.evidenceKey) {
      onToast(`Bukti: ${v.evidence || "Tidak ada file"}`);
      return;
    }
    const url = await getMediaLocally(v.evidenceKey);
    if (!url) {
      onToast(`Bukti tersimpan: ${v.evidenceName || v.evidence}`);
      return;
    }
    setPreviewEvidence({
      title: `Bukti Pelanggaran ${v.id} (${v.employee})`,
      url,
      name: v.evidenceName || "bukti",
    });
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">COMPLIANCE & DISIPLIN</span>
          <h1 className="module-title">
            {canInput ? "Catat Pelanggaran Manpower" : "Rekap Pelanggaran Personal Saya"}
          </h1>
          <p className="module-desc">
            {canInput
              ? "Pencatatan pelanggaran absensi, cuti, program, dan aturan kerja lengkap dengan bukti opsional & export Excel/PDF."
              : "Menampilkan riwayat catatan pelanggaran personal Anda untuk transparansi kinerja."}
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportViolationsExcel(visibleViolations);
              onToast("Rekap Pelanggaran Excel berhasil didownload!");
            }}
          >
            <FileSpreadsheet size={15} /> Export Excel
          </button>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportViolationsPdf(visibleViolations);
              onToast("Rekap Pelanggaran PDF berhasil didownload!");
            }}
          >
            <Download size={15} /> Export PDF
          </button>
          {canInput && (
            <button className="btn-primary-action danger" onClick={() => setModalOpen(true)}>
              <ShieldAlert size={15} /> Catat Pelanggaran Baru
            </button>
          )}
        </div>
      </div>

      <article className="panel">
        <div className="panel-top-row">
          <h2 className="panel-title">Daftar Catatan Pelanggaran</h2>
          <span className="count-pill">{visibleViolations.length} Catatan</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Nama Manpower</th>
                <th>Tanggal</th>
                <th>Kategori</th>
                <th>Tingkat</th>
                <th>Deskripsi Pelanggaran</th>
                <th>Bukti</th>
                <th>Status</th>
                {canInput && <th>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {visibleViolations.length === 0 ? (
                <tr>
                  <td colSpan={canInput ? 9 : 8} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                    Tidak ada catatan pelanggaran. Pertahankan kedisiplinan kerja!
                  </td>
                </tr>
              ) : (
                visibleViolations.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <strong>{v.id}</strong>
                    </td>
                    <td>
                      <strong>{v.employee}</strong>
                      <br />
                      <small className="muted-text">
                        {v.role} • {v.area}
                      </small>
                    </td>
                    <td>{v.date}</td>
                    <td>
                      <span className="violation-cat-tag">{v.category}</span>
                    </td>
                    <td>
                      <span className={`severity-tag ${v.severity.toLowerCase()}`}>
                        {v.severity}
                      </span>
                    </td>
                    <td>
                      <div className="cell-text-wrap">{v.description}</div>
                    </td>
                    <td>
                      {v.evidence || v.evidenceKey ? (
                        <button
                          className="btn-table-action outline"
                          onClick={() => void handleViewEvidence(v)}
                        >
                          <Eye size={12} /> Bukti
                        </button>
                      ) : (
                        <span className="muted-text">—</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status="Tercatat" />
                    </td>
                    {canInput && (
                      <td>
                        <button
                          className="btn-table-action danger"
                          onClick={async () => {
                            const ok = await appConfirm({
                              tone: "danger",
                              title: `Hapus Pelanggaran ${v.id}?`,
                              message: `Yakin ingin menghapus catatan pelanggaran "${v.category}" atas nama ${v.employee}?`,
                              confirmLabel: "Ya, Hapus",
                            });
                            if (!ok) return;
                            const next = await deleteViolation(v.id, account);
                            setViolations(next);
                            onToast("Catatan pelanggaran dihapus.");
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* Modal Catat Pelanggaran */}
      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Catat Pelanggaran Baru</h3>
              <button className="close-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddViolation}>
              <div className="input-group">
                <label>Pilih Manpower:</label>
                <SearchableSelect
                  value={selectedUserCode}
                  onChange={setSelectedUserCode}
                  placeholder="Cari nama / area manpower..."
                  options={accounts.map((m) => {
                    const code = m.code || m.username || m.id;
                    return {
                      value: code,
                      label: m.name,
                      sublabel: m.area,
                      badge: m.role,
                    };
                  })}
                />
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Tanggal Kejadian:</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Tingkat Pelanggaran:</label>
                  <SearchableSelect
                    value={severity}
                    onChange={(v) => setSeverity(v as ViolationRecord["severity"])}
                    placeholder="Cari tingkat..."
                    options={[
                      { value: "Ringan", label: "Ringan" },
                      { value: "Sedang", label: "Sedang" },
                      { value: "Berat", label: "Berat" },
                    ]}
                  />
                </div>
              </div>

              <div className="input-group">
                <label>Kategori Pelanggaran (Wajib):</label>
                <SearchableSelect
                  value={category}
                  onChange={(v) => setCategory(v as ViolationRecord["category"])}
                  placeholder="Cari kategori pelanggaran..."
                  options={[
                    { value: "Absensi", label: "Absensi (Keterlambatan / Tanpa Kabar)" },
                    { value: "Cuti", label: "Cuti (Izin tidak sah)" },
                    { value: "Program", label: "Program (Display / Foto tidak sesuai)" },
                    { value: "Aturan Kerja", label: "Aturan Kerja" },
                  ]}
                />
              </div>

              <div className="input-group">
                <label>Deskripsi Pelanggaran (Wajib):</label>
                <textarea
                  rows={3}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  required
                />
              </div>

              <div className="input-group">
                <label>Upload Bukti Foto/File (Opsional):</label>
                <input type="file" accept="image/*,.pdf" onChange={handleEvidencePick} />
                {evidenceFile && <small className="text-green">Terlampir: {evidenceFile.name}</small>}
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action danger">
                  Simpan Catatan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Evidence */}
      {previewEvidence && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 580 }}>
            <div className="modal-head">
              <h3>{previewEvidence.title}</h3>
              <button className="close-btn" onClick={() => setPreviewEvidence(null)}>
                <X size={18} />
              </button>
            </div>
            {previewEvidence.url.startsWith("data:image/") ? (
              <img
                src={previewEvidence.url}
                alt={previewEvidence.name}
                style={{ width: "100%", maxHeight: "65vh", objectFit: "contain", borderRadius: 10 }}
              />
            ) : (
              <a
                href={previewEvidence.url}
                download={previewEvidence.name}
                className="btn-primary-action"
                style={{ display: "inline-flex", textDecoration: "none" }}
              >
                <Download size={15} /> Download {previewEvidence.name}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
