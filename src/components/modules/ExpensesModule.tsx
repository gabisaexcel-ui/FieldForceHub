import { appAlert, appPrompt } from "../AppDialog";
import {
  Archive,
  Check,
  Download,
  Edit2,
  Eye,
  FileSpreadsheet,
  Plus,
  Send,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import {
  fetchExpenses,
  getCashAdvance,
  markExpenseDisbursed,
  processMonthlyExpenses,
  reviewExpenseClaim,
  setCashAdvance,
  submitExpenseClaim,
} from "../../lib/expenseService";
import {
  downloadExpensesFcZip,
  downloadPersonalExpensePdf,
  exportExpensesExcel,
} from "../../lib/exportService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import { SearchableSelect } from "../SearchableSelect";
import type { DemoAccount, ExpenseClaim } from "../../types";
import { StatusBadge } from "../StatusBadge";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function ExpensesModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
}) {
  const canApprove = canReviewOperational(account);
  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [cashAdvance, setCashAdvanceState] = useState<number>(() => getCashAdvance());
  const [filterType, setFilterType] = useState<string>("ALL");
  const [periodFilter, setPeriodFilter] = useState<string>("ALL");

  // Input Nota Baru Modal
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const [modalOpen, setModalOpen] = useState(false);
  const [claimDate, setClaimDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [claimType, setClaimType] = useState<"ATK" | "PARKIR">("ATK");
  const [amount, setAmount] = useState(50000);
  const [notes, setNotes] = useState("");
  const [receiptFile, setReceiptFile] = useState<{ key: string; name: string; preview?: string } | null>(null);

  // Bukti Transfer Modal (FC Mark Selesai)
  const [tfModalOpen, setTfModalOpen] = useState(false);
  const [tfFile, setTfFile] = useState<{ key: string; name: string } | null>(null);

  // Preview image modal
  const [previewImg, setPreviewImg] = useState<{ title: string; url: string; name: string } | null>(null);

  // Selected person for PDF compilation
  const [pdfEmployee, setPdfEmployee] = useState<string>(account.name.toUpperCase());

  const loadData = useCallback(async () => {
    const list = await fetchExpenses();
    setClaims(list);
    setCashAdvanceState(getCashAdvance());
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const roleRestrictedAtkOnly = account.role === "Salesman" || account.role === "MD";

  const scopedClaims = useMemo(() => {
    const base = canApprove || account.role === "KAM"
      ? claims
      : claims.filter(
          (c) =>
            c.employee.toLowerCase() === account.name.toLowerCase() ||
            (account.code && c.userCode === account.code)
        );
    return base.filter((c) => {
      const okType = filterType === "ALL" || c.type.toUpperCase() === filterType;
      const okPeriod = periodFilter === "ALL" || (c.periodKey || "2026-09") === periodFilter;
      return okType && okPeriod;
    });
  }, [claims, canApprove, account, filterType, periodFilter]);

  // Running balance calculation across all non-rejected claims
  const claimsWithBalance = useMemo(() => {
    let running = cashAdvance;
    return scopedClaims.map((c) => {
      if (c.status !== "Rejected") {
        running -= c.amount;
      }
      return { ...c, runningBalance: running };
    });
  }, [scopedClaims, cashAdvance]);

  const totalClaim = useMemo(
    () =>
      scopedClaims
        .filter((c) => c.status !== "Rejected")
        .reduce((sum, item) => sum + item.amount, 0),
    [scopedClaims]
  );
  const balance = cashAdvance - totalClaim;

  const uniqueEmployees = useMemo(() => {
    const names = Array.from(new Set(claims.map((c) => c.employee))).sort();
    return names.length ? names : [account.name.toUpperCase()];
  }, [claims, account.name]);

  const periodOptions = useMemo(() => {
    const set = new Set<string>([currentMonthKey]);
    claims.forEach((c) => {
      if (c.periodKey) set.add(c.periodKey);
    });
    return Array.from(set).sort().reverse();
  }, [claims, currentMonthKey]);

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("expense-receipts", account.code || "user", ext);
    await saveMediaLocally(key, dataUrl, file.name);
    setReceiptFile({ key, name: file.name, preview: dataUrl });
  };

  const handleTfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("transfer-proof", "FC", ext);
    await saveMediaLocally(key, dataUrl, file.name);
    setTfFile({ key, name: file.name });
  };

  const handleCreateClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiptFile) {
      await appAlert({
        tone: "warning",
        title: "Lampiran Nota Wajib",
        message: "Foto nota fisik wajib diupload sebelum menyimpan klaim expenses.",
      });
      return;
    }
    const res = await submitExpenseClaim(account, {
      date: claimDate,
      type: roleRestrictedAtkOnly ? "ATK" : claimType,
      amount,
      receiptKey: receiptFile.key,
      receiptName: receiptFile.name,
      notes,
    });
    if (!res.success) {
      await appAlert({
        tone: "error",
        title: "Gagal Mengajukan Klaim",
        message: res.error || "Terjadi kesalahan saat menyimpan klaim.",
      });
      return;
    }
    if (res.list) setClaims(res.list);
    setModalOpen(false);
    setReceiptFile(null);
    setNotes("");
    onToast("Nota klaim baru berhasil diinput dan masuk antrean approval FC!");
  };

  const handleEditCashAdvance = async () => {
    const raw = await appPrompt({
      tone: "info",
      title: "Ubah Plafon Cash Advance",
      message: "Masukkan nominal plafon Cash Advance (Rp) yang baru:",
      defaultValue: String(cashAdvance),
      inputType: "number",
      placeholder: "Contoh: 5000000",
      confirmLabel: "Simpan Plafon",
    });
    if (raw === null) return;
    const nextVal = Number(raw);
    if (Number.isNaN(nextVal) || nextVal < 0) {
      await appAlert({
        tone: "error",
        title: "Nominal Tidak Valid",
        message: "Masukkan angka nominal plafon yang valid (minimal 0).",
      });
      return;
    }
    const updated = setCashAdvance(nextVal, account.name);
    setCashAdvanceState(updated);
    onToast(`Plafon Cash Advance diperbarui menjadi ${currency.format(updated)}`);
  };

  const handleViewMedia = async (title: string, key?: string, fallbackName?: string) => {
    if (!key) {
      onToast(`Bukti tercatat: ${fallbackName || "Tidak ada file"}`);
      return;
    }
    const url = await getMediaLocally(key);
    if (!url) {
      onToast(`Nama file: ${fallbackName || key}`);
      return;
    }
    setPreviewImg({ title, url, name: fallbackName || key });
  };

  const processIds = useMemo(
    () => claims.filter((c) => c.status === "Proses").map((c) => c.id),
    [claims]
  );

  return (
    <div className="module-container">
      {/* Official Header matching Excel GFF BLESSCOM */}
      <article className="official-report-header-card">
        <div className="report-title-center">
          <h2>PROJECT EXPENSES REPORT GFF BLESSCOM</h2>
        </div>

        <div className="report-meta-grid">
          <div>
            <span>NAME:</span>
            <strong>SITI FIRDAUS (FIELD COORDINATOR)</strong>
          </div>
          <div>
            <span>AREA COVERAGE:</span>
            <strong>EAST JAVA BALI NUSRA</strong>
          </div>
          <div>
            <span>PERIODE:</span>
            <strong>{periodFilter === "ALL" ? `Semua Periode (${currentMonthKey})` : periodFilter}</strong>
          </div>
        </div>

        <div className="financial-boxes-row">
          <div className="fin-box">
            <span>
              CASH ADVANCE (PLAFON){" "}
              {canApprove && (
                <button
                  type="button"
                  onClick={handleEditCashAdvance}
                  style={{ marginLeft: 6, textDecoration: "underline", color: "inherit" }}
                >
                  <Edit2 size={11} /> Ubah
                </button>
              )}
            </span>
            <strong>{currency.format(cashAdvance)}</strong>
          </div>
          <div className="fin-box highlight">
            <span>TOTAL NOMINAL CLAIM</span>
            <strong>{currency.format(totalClaim)}</strong>
          </div>
          <div className="fin-box balance">
            <span>SISA BALANCE (KAS)</span>
            <strong>{currency.format(balance)}</strong>
          </div>
        </div>
      </article>

      {/* Action Toolbar */}
      <div className="table-controls-bar">
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <div className="role-tabs-segmented">
            <button
              className={filterType === "ALL" ? "active" : ""}
              onClick={() => setFilterType("ALL")}
            >
              Semua ({scopedClaims.length})
            </button>
            <button
              className={filterType === "ATK" ? "active" : ""}
              onClick={() => setFilterType("ATK")}
            >
              Khusus ATK
            </button>
            <button
              className={filterType === "PARKIR" ? "active" : ""}
              onClick={() => setFilterType("PARKIR")}
            >
              Khusus Parkir
            </button>
          </div>

          <div style={{ minWidth: 165 }}>
            <SearchableSelect
              compact
              clearable
              value={periodFilter}
              onChange={setPeriodFilter}
              placeholder="Cari periode..."
              options={[
                { value: "ALL", label: "Semua Periode" },
                ...periodOptions.map((p) => ({ value: p, label: `Periode ${p}` })),
              ]}
            />
          </div>
        </div>

        <div className="action-button-duo" style={{ flexWrap: "wrap" }}>
          {canApprove && (
            <>
              <button
                className="btn-soft-action"
                onClick={() => {
                  exportExpensesExcel(
                    scopedClaims,
                    cashAdvance,
                    periodFilter === "ALL" ? "Sep-26" : periodFilter
                  );
                  onToast("Excel PROJECT EXPENSES REPORT GFF BLESSCOM berhasil didownload!");
                }}
              >
                <FileSpreadsheet size={14} /> Export Excel GFF
              </button>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  await downloadExpensesFcZip(
                    scopedClaims,
                    cashAdvance,
                    periodFilter === "ALL" ? "Sep-26" : periodFilter
                  );
                  onToast("ZIP Rekap FC (Excel + PDF semua orang) berhasil didownload!");
                }}
              >
                <Archive size={14} /> Export Rekap FC (ZIP)
              </button>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  const next = await processMonthlyExpenses(periodFilter, account);
                  setClaims(next);
                  onToast("Nota Approved dipindah ke status Proses pencairan!");
                }}
              >
                <Send size={14} /> Proses Rekap Bulanan
              </button>
              {processIds.length > 0 && (
                <button
                  className="btn-soft-action"
                  onClick={() => setTfModalOpen(true)}
                >
                  <Upload size={14} /> Upload Bukti TF ({processIds.length})
                </button>
              )}
            </>
          )}

          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {canApprove && (
              <div style={{ minWidth: 185 }}>
                <SearchableSelect
                  compact
                  value={pdfEmployee}
                  onChange={setPdfEmployee}
                  placeholder="Cari nama manpower..."
                  options={uniqueEmployees.map((emp) => ({
                    value: emp,
                    label: `PDF: ${emp}`,
                  }))}
                />
              </div>
            )}
            <button
              className="btn-soft-action"
              onClick={async () => {
                const targetEmp = canApprove ? pdfEmployee : account.name.toUpperCase();
                await downloadPersonalExpensePdf(
                  targetEmp,
                  claims,
                  periodFilter === "ALL" ? "Sep-26" : periodFilter
                );
                onToast(`PDF Kompilasi Nota (${targetEmp}) berhasil didownload!`);
              }}
            >
              <Download size={14} /> PDF Per Orang
            </button>
          </div>

          <button className="btn-primary-action" onClick={() => setModalOpen(true)}>
            <Plus size={15} /> Input Nota Baru
          </button>
        </div>
      </div>

      {/* Table */}
      <article className="panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>No</th>
                <th>Tanggal</th>
                <th>Deskripsi</th>
                <th>Posisi & Area</th>
                <th>Claim Atas Nama</th>
                <th>Nominal Claim</th>
                <th>Running Balance</th>
                <th>Nota / TF</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {claimsWithBalance.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                    Belum ada klaim nota expenses. Klik <strong>"Input Nota Baru"</strong> untuk menambahkan klaim pertama.
                  </td>
                </tr>
              ) : (
                claimsWithBalance.map((item, index) => (
                <tr key={item.id}>
                  <td>{index + 1}</td>
                  <td>{item.date}</td>
                  <td>
                    <span className={`expense-type-badge ${item.type.toLowerCase()}`}>
                      {item.type}
                    </span>
                    {item.notes && (
                      <div className="muted-text cell-text-wrap" style={{ fontSize: 11, maxWidth: 180, marginTop: 3 }}>
                        {item.notes}
                      </div>
                    )}
                  </td>
                  <td>
                    <div>{item.position}</div>
                    <small className="muted-text">{item.area}</small>
                  </td>
                  <td>
                    <strong>{item.employee}</strong>
                  </td>
                  <td>
                    <strong>{item.amount > 0 ? currency.format(item.amount) : "Rp 0"}</strong>
                  </td>
                  <td>
                    <strong>{currency.format(item.runningBalance)}</strong>
                  </td>
                  <td>
                    <div className="action-buttons-cell">
                      {(item.receiptKey || item.receiptName || item.receiptPhoto) && (
                        <button
                          className="btn-table-action outline"
                          onClick={() =>
                            void handleViewMedia(
                              `Foto Nota ${item.id}`,
                              item.receiptKey,
                              item.receiptName || item.receiptPhoto
                            )
                          }
                        >
                          <Eye size={12} /> Nota
                        </button>
                      )}
                      {(item.transferProofKey || item.transferProof) && (
                        <button
                          className="btn-table-action green"
                          onClick={() =>
                            void handleViewMedia(
                              `Bukti Transfer ${item.id}`,
                              item.transferProofKey,
                              item.transferProof
                            )
                          }
                        >
                          <Eye size={12} /> TF
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={item.status} />
                  </td>
                  <td>
                    {canApprove && item.status === "Pending" && (
                      <div className="action-buttons-cell">
                        <button
                          className="btn-table-action"
                          onClick={async () => {
                            const next = await reviewExpenseClaim(item.id, account, true);
                            setClaims(next);
                            onToast(`Klaim ${item.id} disetujui FC!`);
                          }}
                        >
                          <Check size={12} /> Approve
                        </button>
                        <button
                          className="btn-table-action danger"
                          onClick={async () => {
                            const reason = await appPrompt({
                              tone: "danger",
                              title: `Tolak Klaim ${item.id}?`,
                              message: `Masukkan alasan penolakan klaim ${item.type} atas nama ${item.employee}:`,
                              inputType: "textarea",
                              placeholder: "Contoh: Foto nota buram / nominal tidak sesuai...",
                              confirmLabel: "Tolak Klaim",
                            });
                            if (reason === null) return;
                            const next = await reviewExpenseClaim(item.id, account, false, reason);
                            setClaims(next);
                            onToast(`Klaim ${item.id} ditolak.`);
                          }}
                        >
                          <XCircle size={12} /> Tolak
                        </button>
                      </div>
                    )}
                    {canApprove && item.status === "Proses" && (
                      <button
                        className="btn-table-action green"
                        onClick={() => setTfModalOpen(true)}
                      >
                        Upload TF
                      </button>
                    )}
                    {item.status === "Selesai" && (
                      <span className="text-green" style={{ fontSize: 12, fontWeight: 600 }}>
                        Cair ✓
                      </span>
                    )}
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* Sign-off Box */}
      <article className="signoff-trio-card">
        <div className="sign-col">
          <span className="sign-label">PREPARED by:</span>
          <div className="sign-signature-space" />
          <strong>SITI FIRDAUS</strong>
          <small>FIELD COORDINATOR</small>
        </div>

        <div className="sign-col">
          <span className="sign-label">APPROVED by:</span>
          <div className="sign-signature-space" />
          <strong>BAYU MAKI</strong>
          <small>NATIONAL ACCOUNT MANAGER (NAM)</small>
        </div>

        <div className="sign-col">
          <span className="sign-label">APPROVED by:</span>
          <div className="sign-signature-space" />
          <strong>TRADE MARKETING</strong>
          <small>MANAGEMENT</small>
        </div>
      </article>

      {/* Modal Input Nota Klaim Baru */}
      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Input Nota Klaim Baru ({account.role})</h3>
              <button className="close-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateClaim}>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Tanggal Nota:</label>
                  <input
                    type="date"
                    value={claimDate}
                    onChange={(e) => setClaimDate(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Jenis Klaim:</label>
                  {roleRestrictedAtkOnly ? (
                    <div>
                      <input value="ATK" readOnly className="readonly-input" />
                      <small className="muted-text">
                        Role {account.role} dibatasi hanya untuk klaim ATK.
                      </small>
                    </div>
                  ) : (
                    <SearchableSelect
                      value={claimType}
                      onChange={(v) => setClaimType(v as "ATK" | "PARKIR")}
                      placeholder="Cari jenis klaim..."
                      options={[
                        { value: "ATK", label: "ATK" },
                        { value: "PARKIR", label: "Parkir (MDPS & FC)" },
                      ]}
                    />
                  )}
                </div>
              </div>

              <div className="input-group">
                <label>Nominal Nota (Rupiah):</label>
                <input
                  type="number"
                  step="500"
                  min={1000}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  required
                />
              </div>

              <div className="input-group">
                <label>Catatan Keterangan:</label>
                <input
                  placeholder="Contoh: Beli kertas & bolpoin toko"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="input-group">
                <label>Upload Foto Bukti Nota Fisik (Wajib):</label>
                <input type="file" accept="image/*,.pdf" onChange={handleReceiptPick} required />
                {receiptFile && (
                  <div style={{ marginTop: 8 }}>
                    <small className="text-green">Terlampir: {receiptFile.name}</small>
                    {receiptFile.preview?.startsWith("data:image/") && (
                      <img
                        src={receiptFile.preview}
                        alt="Preview nota"
                        className="upload-thumb-img"
                        style={{ display: "block", marginTop: 6 }}
                      />
                    )}
                  </div>
                )}
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  Simpan Klaim Nota
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Upload Bukti Transfer (Status -> Selesai) */}
      {tfModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Upload Bukti Transfer Pencairan ({processIds.length} Klaim)</h3>
              <button className="close-btn" onClick={() => setTfModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <p className="muted-text">
              Upload bukti transfer pencairan untuk mengubah {processIds.length} klaim berstatus{" "}
              <strong>Proses</strong> menjadi <strong>Selesai</strong>.
            </p>
            <div className="input-group">
              <label>Bukti Transfer (Wajib):</label>
              <input type="file" accept="image/*,.pdf" onChange={handleTfPick} />
              {tfFile && <small className="text-green">Siap upload: {tfFile.name}</small>}
            </div>
            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setTfModalOpen(false)}>
                Batal
              </button>
              <button
                className="btn-primary-action"
                onClick={async () => {
                  if (!tfFile) {
                    await appAlert({
                      tone: "warning",
                      title: "Bukti Transfer Wajib",
                      message: "Silakan upload foto/PDF bukti transfer terlebih dahulu sebelum konfirmasi cair.",
                    });
                    return;
                  }
                  const next = await markExpenseDisbursed(
                    processIds,
                    account,
                    tfFile.key,
                    tfFile.name
                  );
                  setClaims(next);
                  setTfModalOpen(false);
                  setTfFile(null);
                  onToast("Pencairan selesai dan notifikasi dikirim ke manpower!");
                }}
              >
                Konfirmasi Klaim Cair (Selesai)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Nota / TF */}
      {previewImg && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 600 }}>
            <div className="modal-head">
              <h3>{previewImg.title}</h3>
              <button className="close-btn" onClick={() => setPreviewImg(null)}>
                <X size={18} />
              </button>
            </div>
            {previewImg.url.startsWith("data:image/") ? (
              <img
                src={previewImg.url}
                alt={previewImg.name}
                style={{ width: "100%", maxHeight: "65vh", objectFit: "contain", borderRadius: 10 }}
              />
            ) : (
              <a
                href={previewImg.url}
                download={previewImg.name}
                className="btn-primary-action"
                style={{ display: "inline-flex", textDecoration: "none" }}
              >
                <Download size={15} /> Download {previewImg.name}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
