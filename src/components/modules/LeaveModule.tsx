import {
  Check,
  Download,
  Eye,
  FileSpreadsheet,
  Plus,
  Sparkles,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import {
  downloadLeaveLetterPdf,
  exportAdjustmentsExcel,
} from "../../lib/exportService";
import {
  computeLeaveBalance,
  createLeaveRequest,
  fetchLeaveRequests,
  updateLeaveStatus,
} from "../../lib/leaveService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import type { DemoAccount, LeaveRequest, LeaveType } from "../../types";
import { StatusBadge } from "../StatusBadge";

export function LeaveModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
}) {
  const isReviewer = canReviewOperational(account);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [modalOpen, setModalOpen] = useState(false);

  // Create form state
  const todayIso = new Date().toISOString().split("T")[0];
  const [leaveType, setLeaveType] = useState<LeaveType>("annual_leave");
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [swapOriginalDate, setSwapOriginalDate] = useState(todayIso);
  const [swapTargetDate, setSwapTargetDate] = useState(todayIso);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState("");
  const [fcSignature, setFcSignature] = useState(`TTD_DIGITAL_${account.name}`);
  const [evidenceFile, setEvidenceFile] = useState<{ key: string; name: string } | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Upload HO Signed Modal
  const [hoUploadTarget, setHoUploadTarget] = useState<LeaveRequest | null>(null);
  const [hoFile, setHoFile] = useState<{ key: string; name: string } | null>(null);

  // Evidence preview modal
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; name: string } | null>(null);

  const loadData = useCallback(async () => {
    const list = await fetchLeaveRequests();
    setRequests(list);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  // Hitung jumlah hari otomatis saat tanggal berubah
  useEffect(() => {
    if (leaveType === "annual_leave" || leaveType === "sick") {
      if (startDate && endDate) {
        const diff = Math.round(
          (new Date(endDate).getTime() - new Date(startDate).getTime()) / (1000 * 60 * 60 * 24)
        );
        if (diff >= 0) setDays(diff + 1);
      }
    } else {
      setDays(1);
    }
  }, [startDate, endDate, leaveType]);

  const balance = useMemo(
    () => computeLeaveBalance(account.name, account.code || account.username, requests),
    [account.name, account.code, account.username, requests]
  );

  const visibleRequests = useMemo(() => {
    const base = isReviewer
      ? requests
      : requests.filter(
          (r) =>
            r.employee.toLowerCase() === account.name.toLowerCase() ||
            (account.code && r.userCode === account.code)
        );
    if (typeFilter === "ALL") return base;
    return base.filter((r) => r.type === typeFilter);
  }, [requests, isReviewer, account, typeFilter]);

  const handleEvidencePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const dataUrl = await fileToDataUrl(file, true);
      const ext = file.name.split(".").pop() || "jpg";
      const key = generateMediaKey("leave-evidence", account.code || "user", ext);
      await saveMediaLocally(key, dataUrl, file.name);
      setEvidenceFile({ key, name: file.name });
      onToast(`File ${file.name} berhasil dilampirkan!`);
    } catch {
      onToast("Gagal membaca file lampiran.");
    } finally {
      setUploadingFile(false);
    }
  };

  const handleHoFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "pdf";
    const key = generateMediaKey("ho-signed", hoUploadTarget?.id || "cuti", ext);
    await saveMediaLocally(key, dataUrl, file.name);
    setHoFile({ key, name: file.name });
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await createLeaveRequest(account, {
      type: leaveType,
      startDate,
      endDate,
      days,
      reason,
      swapOriginalDate,
      swapTargetDate,
      evidenceUrl: evidenceFile?.name,
      evidenceKey: evidenceFile?.key,
      fcSignature: account.role === "FC" ? fcSignature : undefined,
    });

    if (!res.success) {
      alert(res.error);
      return;
    }

    if (res.requests) setRequests(res.requests);
    setModalOpen(false);
    setReason("");
    setEvidenceFile(null);
    onToast("Pengajuan berhasil disubmit sesuai aturan role!");
  };

  const handleFcApprove = async (req: LeaveRequest) => {
    const updated = await updateLeaveStatus(req.id, "fc_approve", account);
    setRequests(updated);
    onToast(`Pengajuan ${req.id} disetujui FC!`);
  };

  const handleFcReject = async (req: LeaveRequest) => {
    const why = window.prompt("Masukkan alasan penolakan:");
    if (why === null) return;
    const updated = await updateLeaveStatus(req.id, "fc_reject", account, {
      rejectionReason: why || "Ditolak oleh FC",
    });
    setRequests(updated);
    onToast(`Pengajuan ${req.id} ditolak.`);
  };

  const handleConfirmHoUpload = async () => {
    if (!hoUploadTarget || !hoFile) {
      alert("Silakan pilih file scan surat yang sudah TTD HO terlebih dahulu!");
      return;
    }
    const updated = await updateLeaveStatus(hoUploadTarget.id, "upload_ho_signed", account, {
      hoSignedFileKey: hoFile.key,
      hoSignedFileName: hoFile.name,
    });
    setRequests(updated);
    setHoUploadTarget(null);
    setHoFile(null);
    onToast(`Surat ${hoUploadTarget.id} berstatus Final Approved & saldo cuti diperbarui!`);
  };

  const handlePreviewEvidence = async (title: string, keyOrName?: string) => {
    if (!keyOrName) return;
    const dataUrl = await getMediaLocally(keyOrName);
    if (!dataUrl) {
      onToast(`Dokumen tersimpan: ${keyOrName}`);
      return;
    }
    setPreviewDoc({ title, url: dataUrl, name: keyOrName });
  };

  const workflowSteps =
    account.role === "Salesman"
      ? [
          "1. Submit Form",
          "2. Validasi Kuota",
          "3. Bypass FC (Langsung)",
          "4. Download & Cetak",
          "5. HO TTD Manual",
          "6. Upload Scan TTD HO",
          "7. Final Approved",
        ]
      : account.role === "FC"
      ? [
          "1. Submit Form",
          "2. Validasi Kuota",
          "3. Input TTD Digital FC",
          "4. Export Surat PDF",
          "5. HO TTD Manual",
          "6. Upload Scan TTD HO",
          "7. Final Approved",
        ]
      : [
          "1. Submit Form",
          "2. Validasi Kuota",
          "3. FC Approval",
          "4. Export Surat PDF",
          "5. HO TTD Manual",
          "6. Upload Scan TTD HO",
          "7. Final Approved",
        ];

  const isOwner = (r: LeaveRequest) =>
    r.employee.toLowerCase() === account.name.toLowerCase() ||
    (account.code && r.userCode === account.code);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">WORKFORCE • LEAVE & PERMIT</span>
          <h1 className="module-title">Cuti & Izin Operasional</h1>
          <p className="module-desc">
            Alur 3 jalur role (MD/MDPS, FC, Salesman): Cuti tahunan, SKD dokter, tukar off, adjustment, dan pembatalan cuti.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportAdjustmentsExcel(visibleRequests);
              onToast("File Excel Adjustment Absensi berhasil didownload!");
            }}
          >
            <FileSpreadsheet size={15} /> Export Adjustment (.xlsx)
          </button>
          <button className="btn-primary-action" onClick={() => setModalOpen(true)}>
            <Plus size={16} /> Ajukan Cuti / Izin Baru
          </button>
        </div>
      </div>

      {/* Dynamic Role Workflow Banner */}
      <article className="workflow-banner-card">
        <div className="workflow-card-head">
          <Sparkles size={18} className="text-blue" />
          <div>
            <strong>Alur Otorisasi Cuti — Role {account.role}</strong>
            <small>
              {account.role === "Salesman"
                ? "Salesman tidak melalui approval FC: download surat → cetak → TTD manual HO → upload kembali."
                : account.role === "FC"
                ? "FC menginput TTD sendiri lalu export surat untuk TTD HO → upload kembali → Final Approved."
                : "MD/MDPS melalui approval FC terlebih dahulu sebelum export surat ke HO."}
            </small>
          </div>
        </div>

        <div className="workflow-seven-steps">
          {workflowSteps.map((st, i) => (
            <div key={st} className={`step-node ${i <= 2 ? "done" : i === 3 ? "current" : ""}`}>
              <span className="step-circle">{i < 2 ? <Check size={12} /> : i + 1}</span>
              <small>{st}</small>
            </div>
          ))}
        </div>
      </article>

      {/* Stats Summary */}
      <section className="triad-summary-bar">
        <div>
          <strong>{balance.remaining} Hari</strong>
          <span>Sisa Saldo Cuti ({account.name} • Max 2 hr/bln)</span>
        </div>
        <div>
          <strong>{visibleRequests.filter((r) => r.status === "FC Review").length} Dokumen</strong>
          <span>Menunggu FC Review</span>
        </div>
        <div>
          <strong>{visibleRequests.filter((r) => r.status === "Menunggu HO TTD").length} Dokumen</strong>
          <span>Menunggu HO TTD Manual</span>
        </div>
        <div>
          <strong>
            {visibleRequests.filter((r) => r.status === "Final Approved" || r.status === "Approved").length} Dokumen
          </strong>
          <span>Approved / Final Approved</span>
        </div>
      </section>

      {/* Filter Bar */}
      <div className="table-controls-bar">
        <div className="role-tabs-segmented">
          {[
            { key: "ALL", label: "Semua" },
            { key: "annual_leave", label: "Cuti Tahunan" },
            { key: "sick", label: "SKD / Sakit" },
            { key: "off_swap", label: "Tukar Off" },
            { key: "adjustment", label: "Adjustment" },
            { key: "cancellation", label: "Pembatalan" },
          ].map((f) => (
            <button
              key={f.key}
              className={typeFilter === f.key ? "active" : ""}
              onClick={() => setTypeFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <article className="panel">
        <div className="panel-top-row">
          <h2 className="panel-title">Daftar Pengajuan Cuti & Izin</h2>
          <span className="count-pill">{visibleRequests.length} Pengajuan</span>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Nama Manpower</th>
                <th>Jenis Izin</th>
                <th>Tanggal</th>
                <th>Durasi</th>
                <th>Alasan & Lampiran</th>
                <th>Status</th>
                <th>Aksi Otorisasi</th>
              </tr>
            </thead>
            <tbody>
              {visibleRequests.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                    Belum ada pengajuan cuti atau izin. Klik <strong>"Ajukan Cuti / Izin Baru"</strong> untuk memulai.
                  </td>
                </tr>
              ) : (
                visibleRequests.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.id}</strong>
                  </td>
                  <td>
                    <strong>{r.employee}</strong>
                    <br />
                    <small className="muted-text">
                      {r.role} • {r.area}
                    </small>
                  </td>
                  <td>
                    <span className="leave-type-chip">{r.typeLabel}</span>
                  </td>
                  <td>{r.dates}</td>
                  <td>{r.days} hari</td>
                  <td className="muted-text" style={{ maxWidth: 230 }}>
                    <div>{r.reason}</div>
                    {r.evidenceUrl && (
                      <button
                        type="button"
                        className="inline-link-pill"
                        onClick={() =>
                          void handlePreviewEvidence(
                            `Lampiran ${r.id}`,
                            r.evidenceKey || r.evidenceUrl
                          )
                        }
                      >
                        <Eye size={12} /> {r.evidenceUrl}
                      </button>
                    )}
                    {r.hoSignedFileName && (
                      <button
                        type="button"
                        className="inline-link-pill green"
                        onClick={() =>
                          void handlePreviewEvidence(
                            `Scan TTD HO ${r.id}`,
                            r.hoSignedFileKey || r.hoSignedFileName
                          )
                        }
                      >
                        <Eye size={12} /> Scan HO: {r.hoSignedFileName}
                      </button>
                    )}
                  </td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td>
                    <div className="action-buttons-cell">
                      {isReviewer && r.status === "FC Review" && (
                        <>
                          <button
                            className="btn-table-action"
                            onClick={() => void handleFcApprove(r)}
                          >
                            <Check size={12} /> Approve FC
                          </button>
                          <button
                            className="btn-table-action danger"
                            onClick={() => void handleFcReject(r)}
                          >
                            <XCircle size={12} /> Tolak
                          </button>
                        </>
                      )}

                      {r.status === "Menunggu HO TTD" && (
                        <>
                          <button
                            className="btn-table-action outline"
                            onClick={() => {
                              downloadLeaveLetterPdf(r);
                              onToast(`Surat ${r.id} didownload untuk TTD manual HO.`);
                            }}
                          >
                            <Download size={12} /> Cetak Surat
                          </button>
                          {(isReviewer || isOwner(r)) && (
                            <button
                              className="btn-table-action green"
                              onClick={() => setHoUploadTarget(r)}
                            >
                              <Upload size={12} /> Upload TTD HO
                            </button>
                          )}
                        </>
                      )}

                      {(r.status === "Final Approved" || r.status === "Approved") && (
                        <button
                          className="btn-table-action outline"
                          onClick={() => {
                            downloadLeaveLetterPdf(r);
                            onToast(`Surat resmi ${r.id} didownload.`);
                          }}
                        >
                          <Download size={12} /> Unduh PDF
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* Modal Ajukan Cuti / Izin */}
      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Form Pengajuan Cuti / Izin ({account.role})</h3>
              <button className="close-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateLeave}>
              <div className="input-group">
                <label>Jenis Pengajuan:</label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                >
                  <option value="annual_leave">Cuti Tahunan (Max 2 hari/bulan)</option>
                  <option value="sick">Izin Sakit / SKD (Dokumen Wajib)</option>
                  <option value="off_swap">Tukar Off Day</option>
                  <option value="adjustment">Adjustment Absensi (Bukti Wajib)</option>
                  <option value="cancellation">Pembatalan Cuti (Alasan Wajib)</option>
                </select>
              </div>

              {leaveType === "off_swap" ? (
                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Tanggal Off Asli:</label>
                    <input
                      type="date"
                      value={swapOriginalDate}
                      onChange={(e) => setSwapOriginalDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Tanggal Off Pengganti:</label>
                    <input
                      type="date"
                      value={swapTargetDate}
                      onChange={(e) => setSwapTargetDate(e.target.value)}
                      required
                    />
                  </div>
                </div>
              ) : (
                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Tanggal Mulai:</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Tanggal Selesai:</label>
                    <input
                      type="date"
                      value={endDate}
                      min={startDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      required
                    />
                  </div>
                </div>
              )}

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Jumlah Hari:</label>
                  <input
                    type="number"
                    min={1}
                    max={leaveType === "annual_leave" ? 2 : 14}
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                  />
                </div>
                {leaveType === "annual_leave" && (
                  <div className="input-group">
                    <label>Saldo Tersisa:</label>
                    <input
                      value={`${balance.remaining} hari (terpakai bln ini: ${balance.usedThisMonth}/2)`}
                      readOnly
                      className="readonly-input"
                    />
                  </div>
                )}
              </div>

              {account.role === "FC" && leaveType === "annual_leave" && (
                <div className="input-group">
                  <label>Input TTD Digital FC (Wajib untuk Cuti FC):</label>
                  <input
                    value={fcSignature}
                    onChange={(e) => setFcSignature(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="input-group">
                <label>Alasan Lengkap (Wajib):</label>
                <textarea
                  rows={3}
                  placeholder="Jelaskan alasan pengajuan secara jelas..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </div>

              {(leaveType === "sick" || leaveType === "adjustment") && (
                <div className="input-group">
                  <label>
                    Upload {leaveType === "sick" ? "Dokumen SKD Dokter" : "Bukti Adjustment"} (Wajib):
                  </label>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handleEvidencePick}
                  />
                  {uploadingFile && <small>Mengompres & menyimpan lampiran...</small>}
                  {evidenceFile && (
                    <small className="text-green">Terlampir: {evidenceFile.name}</small>
                  )}
                </div>
              )}

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action" disabled={uploadingFile}>
                  Submit Pengajuan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Upload Scan TTD HO */}
      {hoUploadTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Upload Scan Surat TTD Manual HO ({hoUploadTarget.id})</h3>
              <button className="close-btn" onClick={() => setHoUploadTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="muted-text" style={{ marginBottom: 12 }}>
              Pemohon: <strong>{hoUploadTarget.employee}</strong> ({hoUploadTarget.dates}). Setelah
              upload scan TTD HO, status berubah menjadi <strong>Final Approved</strong> dan saldo
              cuti berkurang otomatis.
            </p>
            <div className="input-group">
              <label>Pilih File Scan Surat Bertanda Tangan HO (JPG/PNG/PDF):</label>
              <input type="file" accept="image/*,.pdf" onChange={handleHoFilePick} />
              {hoFile && <small className="text-green">Siap upload: {hoFile.name}</small>}
            </div>
            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setHoUploadTarget(null)}>
                Batal
              </button>
              <button className="btn-primary-action" onClick={() => void handleConfirmHoUpload()}>
                Konfirmasi Final Approved
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Dokumen */}
      {previewDoc && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 640 }}>
            <div className="modal-head">
              <h3>{previewDoc.title}</h3>
              <button className="close-btn" onClick={() => setPreviewDoc(null)}>
                <X size={18} />
              </button>
            </div>
            {previewDoc.url.startsWith("data:image/") ? (
              <img
                src={previewDoc.url}
                alt={previewDoc.name}
                style={{ width: "100%", maxHeight: "65vh", objectFit: "contain", borderRadius: 10 }}
              />
            ) : (
              <div style={{ padding: "16px 0" }}>
                <p>Dokumen PDF/File tersimpan: <strong>{previewDoc.name}</strong></p>
                <a
                  href={previewDoc.url}
                  download={previewDoc.name}
                  className="btn-primary-action"
                  style={{ display: "inline-flex", textDecoration: "none" }}
                >
                  <Download size={15} /> Download Lampiran
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
