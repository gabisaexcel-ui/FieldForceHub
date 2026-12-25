import { appAlert, appConfirm } from "../AppDialog";
import {
  Archive,
  Check,
  ChevronRight,
  Download,
  Edit2,
  Eye,
  FileDown,
  FileSpreadsheet,
  PenTool,
  Plus,
  Search,
  Send,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import { fetchAllAccounts } from "../../lib/authService";
import {
  downloadDataUrlFile,
  downloadSkpExcelTemplate,
  downloadSkpPdf,
  downloadSkpZip,
  exportSkpRekapExcel,
  exportSkpRekapPdf,
  parseSkpExcelFile,
} from "../../lib/exportService";
import { fetchMasterSkus, getAreaOptions, resolveTsForCity } from "../../lib/masterDataService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import {
  approveAdditionalStore,
  createSkpDocumentsBatch,
  deleteSkpDocument,
  fetchSkpDocuments,
  reportSkpExecution,
  requestAdditionalStore,
  reviewAndSendToTs,
  signSkpAsTs,
  updateSkpClaim,
  updateSkpDocument,
  verifySkpExecutionAsFc,
} from "../../lib/skpService";
import { SearchableSelect } from "../SearchableSelect";
import type {
  DemoAccount,
  SkpDocument,
  SkpProgramType,
  SkpSelectedSku,
  SkuItem,
} from "../../types";
import { StatusBadge } from "../StatusBadge";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function SkpModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
}) {
  const isFcOrAdmin = canReviewOperational(account);
  const isTs = account.role === "TS" || account.level === "master";
  const isSalesman = account.role === "Salesman" || account.level === "master";

  const [tab, setTab] = useState<"list" | "rekap" | "tambah-toko">("list");
  const [skpList, setSkpList] = useState<SkpDocument[]>([]);
  const [masterSkus, setMasterSkus] = useState<SkuItem[]>([]);
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");

  const nowDate = new Date();
  const monthStartIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-01`;
  const monthEndIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(
    new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate()
  ).padStart(2, "0")}`;

  // Create / Edit / Upload Excel Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"manual" | "excel" | "tambah-toko" | "edit">("manual");
  const [editingSkpId, setEditingSkpId] = useState<string | null>(null);
  const [detailProofUrl, setDetailProofUrl] = useState<string | null>(null);
  const [store, setStore] = useState("");
  const [city, setCity] = useState("Surabaya");
  const [programType, setProgramType] = useState<SkpProgramType>("Rafraksi");
  const [program, setProgram] = useState("Rafraksi Sell Out 5%");
  const [taNumber, setTaNumber] = useState("");
  const [mechanism, setMechanism] = useState("");
  const [periodStart, setPeriodStart] = useState(monthStartIso);
  const [periodEnd, setPeriodEnd] = useState(monthEndIso);
  const [budgetNumber, setBudgetNumber] = useState("BG-2026-SBY-001");
  const [budgetAmount, setBudgetAmount] = useState(10000000);
  const [salesmanName, setSalesmanName] = useState("Mochamad Hanif Aziz");
  const [skuSearch, setSkuSearch] = useState("");
  const [selectedSkus, setSelectedSkus] = useState<SkpSelectedSku[]>([]);
  const [excelRows, setExcelRows] = useState<any[]>([]);

  // Action Modals
  const [detailTarget, setDetailTarget] = useState<SkpDocument | null>(null);
  const [tsSignTarget, setTsSignTarget] = useState<SkpDocument | null>(null);
  const [tsSignatureText, setTsSignatureText] = useState(`TTD_${account.name}`);
  const [reportTarget, setReportTarget] = useState<{
    doc: SkpDocument;
    mode: "running" | "not_running";
  } | null>(null);
  const [notRunningReason, setNotRunningReason] = useState("");
  const [proofFile, setProofFile] = useState<{ key: string; name: string } | null>(null);
  const [claimTarget, setClaimTarget] = useState<SkpDocument | null>(null);
  const [claimStatus, setClaimStatus] = useState<"Sudah" | "Belum">("Sudah");
  const [claimAmount, setClaimAmount] = useState<string>("");

  const loadData = useCallback(async () => {
    const [docs, skus, accs] = await Promise.all([
      fetchSkpDocuments(),
      fetchMasterSkus(),
      fetchAllAccounts(),
    ]);
    setSkpList(docs);
    setMasterSkus(skus);
    setAccounts(accs);
    const firstSales = accs.find((a) => a.role === "Salesman" && a.level === "user") || accs.find((a) => a.role === "Salesman");
    if (firstSales) {
      setSalesmanName((prev) => prev || firstSales.name);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  // Deep-link dari klik Notifikasi SKP (langsung buka modal Detail SKP sesuai nomor SKP)
  useEffect(() => {
    const tryOpenDoc = (docId?: string | null) => {
      if (!docId || skpList.length === 0) return;
      const matched = skpList.find(
        (d) =>
          d.skpNumber.toUpperCase() === docId.toUpperCase() ||
          d.id.toUpperCase() === docId.toUpperCase()
      );
      if (matched) {
        setTab("list");
        setDetailTarget(matched);
        try {
          sessionStorage.removeItem("fieldforce:focus_doc");
        } catch {
          // ignore
        }
      }
    };

    try {
      const raw = sessionStorage.getItem("fieldforce:focus_doc");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.moduleKey === "skp" && parsed?.docId && Date.now() - (parsed.ts || 0) < 15000) {
          tryOpenDoc(parsed.docId);
        }
      }
    } catch {
      // ignore
    }

    const onFocusDoc = (e: Event) => {
      const detail = (e as CustomEvent<{ moduleKey?: string; docId?: string }>).detail;
      if (detail?.moduleKey === "skp" && detail?.docId) {
        tryOpenDoc(detail.docId);
      }
    };
    window.addEventListener("fieldforce:focus-doc", onFocusDoc);
    return () => window.removeEventListener("fieldforce:focus-doc", onFocusDoc);
  }, [skpList]);

  // Muat lampiran bukti SKP dari IndexedDB saat modal Detail dibuka
  useEffect(() => {
    setDetailProofUrl(null);
    if (!detailTarget?.signedProofKey) return;
    const key = detailTarget.signedProofKey;
    if (key.startsWith("data:") || key.startsWith("http") || key.startsWith("blob:")) {
      setDetailProofUrl(key);
      return;
    }
    void getMediaLocally(key).then((url) => {
      if (url) setDetailProofUrl(url);
    });
  }, [detailTarget]);

  const salesmanOptions = useMemo(() => {
    const list = accounts.filter((m) => m.role === "Salesman");
    return list.length ? list : accounts;
  }, [accounts]);

  const resolvedTs = useMemo(() => resolveTsForCity(city), [city]);

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return masterSkus;
    return masterSkus.filter(
      (s) => s.itemName.toLowerCase().includes(q) || s.barcode.toLowerCase().includes(q)
    );
  }, [masterSkus, skuSearch]);

  const roleScopedSkpList = useMemo(() => {
    if (isFcOrAdmin || account.role === "KAM") return skpList;
    const myName = account.name.toLowerCase();
    const myCode = (account.code || account.username || account.id).toLowerCase();
    const myArea = (account.area || "").trim().toLowerCase();

    if (account.role === "Salesman") {
      return skpList.filter((d) => {
        if (d.status === "Draft FC") return false;
        return (
          d.salesman.toLowerCase() === myName ||
          (d.salesmanCode && d.salesmanCode.toLowerCase() === myCode)
        );
      });
    }
    if (account.role === "TS") {
      const totalTsAccounts = accounts.filter((a) => a.role === "TS").length;
      return skpList.filter((d) => {
        if (d.status === "Draft FC") return false;
        if (totalTsAccounts <= 1) return true;
        return (
          (d.tsCode && d.tsCode.toLowerCase() === myCode) ||
          d.ts.toLowerCase().includes(myName)
        );
      });
    }
    // MD / MDPS: lihat SKP area kotanya
    return skpList.filter(
      (d) =>
        d.status !== "Draft FC" &&
        (!myArea || (d.city || "").trim().toLowerCase() === myArea)
    );
  }, [skpList, isFcOrAdmin, account, accounts]);

  const citiesList = useMemo(
    () => Array.from(new Set(roleScopedSkpList.map((s) => s.city).filter(Boolean))).sort(),
    [roleScopedSkpList]
  );

  const visibleList = useMemo(() => {
    return roleScopedSkpList.filter((d) => {
      const okCity = cityFilter === "ALL" || d.city === cityFilter;
      const q = search.toLowerCase();
      const okSearch =
        !q ||
        d.skpNumber.toLowerCase().includes(q) ||
        d.store.toLowerCase().includes(q) ||
        d.salesman.toLowerCase().includes(q) ||
        d.program.toLowerCase().includes(q);
      return okCity && okSearch;
    });
  }, [roleScopedSkpList, cityFilter, search]);

  const toggleSku = (sku: SkuItem) => {
    setSelectedSkus((prev) => {
      const exists = prev.some((p) => p.skuId === sku.id);
      if (exists) return prev.filter((p) => p.skuId !== sku.id);
      return [...prev, { skuId: sku.id, barcode: sku.barcode, itemName: sku.itemName }];
    });
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseSkpExcelFile(file);
      if (parsed.length === 0) {
        await appAlert({
          tone: "warning",
          title: "Format File Excel Tidak Cocok",
          message:
            "File Excel kosong atau kolom 'Nama Toko' tidak ditemukan. Download template terlebih dahulu untuk format yang benar.",
        });
        return;
      }
      setExcelRows(parsed);
      onToast(`${parsed.length} baris toko terbaca dari ${file.name}! Pilih SKU lalu klik Generate.`);
    } catch {
      await appAlert({
        tone: "error",
        title: "Gagal Membaca File Excel",
        message: "Pastikan file yang diupload berformat .xlsx, .xls, atau .csv yang valid.",
      });
    }
  };

  const handleGenerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createMode === "excel") {
      if (!excelRows.length) {
        await appAlert({
          tone: "warning",
          title: "File Excel Belum Diupload",
          message: "Silakan upload file Excel daftar toko terlebih dahulu.",
        });
        return;
      }
      const next = await createSkpDocumentsBatch(
        excelRows.map((r) => ({ ...r, selectedSkus })),
        account,
        false
      );
      setSkpList(next);
      onToast(`${excelRows.length} SKP berhasil digenerate sebagai Draft FC!`);
    } else if (createMode === "tambah-toko") {
      if (!store.trim() || !budgetNumber.trim()) {
        await appAlert({
          tone: "warning",
          title: "Data Belum Lengkap",
          message: "Nama toko dan nomor budget wajib diisi.",
        });
        return;
      }
      const next = await requestAdditionalStore(account, {
        store,
        city,
        programType,
        program,
        taNumber,
        mechanism,
        periodStart,
        periodEnd,
        budgetNumber,
        budgetAmount,
        salesman: account.name,
        salesmanCode: account.code,
        selectedSkus,
      });
      setSkpList(next);
      onToast(`Pengajuan toko tambahan "${store}" dikirim ke FC untuk review!`);
    } else if (createMode === "edit" && editingSkpId) {
      if (!store.trim() || !budgetNumber.trim()) {
        await appAlert({
          tone: "warning",
          title: "Data Belum Lengkap",
          message: "Nama toko dan nomor budget wajib diisi.",
        });
        return;
      }
      const matchedSales = salesmanOptions.find((s) => s.name === salesmanName);
      const next = await updateSkpDocument(
        editingSkpId,
        {
          store,
          city,
          programType,
          program,
          taNumber,
          mechanism,
          periodStart,
          periodEnd,
          budgetNumber,
          budgetAmount,
          salesman: salesmanName,
          salesmanCode: matchedSales?.code || matchedSales?.username,
          selectedSkus,
        },
        account
      );
      setSkpList(next);
      onToast("Dokumen SKP berhasil diperbarui!");
    } else {
      if (!store.trim() || !budgetNumber.trim()) {
        await appAlert({
          tone: "warning",
          title: "Data Belum Lengkap",
          message: "Nama toko dan nomor budget wajib diisi.",
        });
        return;
      }
      const matchedSales = salesmanOptions.find((s) => s.name === salesmanName);
      const next = await createSkpDocumentsBatch(
        [
          {
            store,
            city,
            programType,
            program,
            taNumber,
            mechanism,
            periodStart,
            periodEnd,
            budgetNumber,
            budgetAmount,
            salesman: salesmanName,
            salesmanCode: matchedSales?.code || matchedSales?.username,
            selectedSkus,
          },
        ],
        account,
        false
      );
      setSkpList(next);
      onToast("SKP baru berhasil dibuat (Draft FC)!");
    }

    setCreateModalOpen(false);
    setEditingSkpId(null);
    setExcelRows([]);
    setStore("");
    setSelectedSkus([]);
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "pdf";
    const key = generateMediaKey("skp-proof", reportTarget?.doc.skpNumber || "skp", ext);
    await saveMediaLocally(key, dataUrl, file.name);
    setProofFile({ key, name: file.name });
  };

  const handleSubmitReport = async () => {
    if (!reportTarget) return;
    const res = await reportSkpExecution(reportTarget.doc.id, account, {
      status: reportTarget.mode,
      reason: notRunningReason,
      proofKey: proofFile?.key,
      proofName: proofFile?.name,
    });
    if (!res.success) {
      await appAlert({
        tone: "error",
        title: "Gagal Mengirim Laporan SKP",
        message: res.error || "Terjadi kesalahan saat mengirim laporan pelaksanaan program.",
      });
      return;
    }
    if (res.list) setSkpList(res.list);
    setReportTarget(null);
    setNotRunningReason("");
    setProofFile(null);
    onToast("Laporan pelaksanaan program dikirim ke FC untuk verifikasi!");
  };

  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTarget) return;
    const next = await updateSkpClaim(claimTarget.id, account, {
      claimStatus,
      claimAmount: claimAmount ? Number(claimAmount) : undefined,
    });
    setSkpList(next);
    setClaimTarget(null);
    setClaimAmount("");
    onToast(`Status klaim SKP ${claimTarget.skpNumber} tersimpan!`);
  };

  const openCreateModal = (mode: "manual" | "excel" | "tambah-toko") => {
    setEditingSkpId(null);
    setCreateMode(mode);
    setCreateModalOpen(true);
  };

  const openEditSkpModal = (doc: SkpDocument) => {
    setEditingSkpId(doc.id);
    setCreateMode("edit");
    setStore(doc.store);
    setCity(doc.city);
    setProgramType(doc.programType);
    setProgram(doc.program);
    setTaNumber(doc.taNumber || "");
    setMechanism(doc.mechanism || "");
    setPeriodStart(doc.periodStart);
    setPeriodEnd(doc.periodEnd);
    setBudgetNumber(doc.budgetNumber);
    setBudgetAmount(doc.budgetAmount);
    setSalesmanName(doc.salesman);
    setSelectedSkus(doc.selectedSkus || []);
    setCreateModalOpen(true);
  };

  const handleDeleteSkp = async (doc: SkpDocument) => {
    const ok = await appConfirm({
      tone: "danger",
      title: `Hapus SKP ${doc.skpNumber}?`,
      message: `Yakin ingin menghapus permanen dokumen SKP toko "${doc.store}" (${doc.city})?`,
      confirmLabel: "Ya, Hapus SKP",
    });
    if (!ok) return;
    const next = await deleteSkpDocument(doc.id, account);
    setSkpList(next);
    if (detailTarget?.id === doc.id) setDetailTarget(null);
    onToast(`SKP ${doc.skpNumber} berhasil dihapus.`);
  };

  const additionalRequests = useMemo(
    () => roleScopedSkpList.filter((s) => s.isAdditionalStore || s.status === "Pengajuan Toko Baru"),
    [roleScopedSkpList]
  );

  const rekapStats = useMemo(() => {
    const jalan = visibleList.filter((s) => s.status === "Program Jalan").length;
    const tidakJalan = visibleList.filter((s) => s.status === "Program Tidak Jalan").length;
    const sudahKlaim = visibleList.filter((s) => s.claimStatus === "Sudah").length;
    const totalKlaim = visibleList.reduce((sum, s) => sum + (s.claimAmount || 0), 0);
    return { jalan, tidakJalan, sudahKlaim, totalKlaim };
  }, [visibleList]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">PROGRAM • SKP OTOMATIS</span>
          <h1 className="module-title">Surat Kesepakatan Program (SKP)</h1>
          <p className="module-desc">
            Generate SKP otomatis dari Excel + 59 Master SKU, mapping Kota → TS, TTD digital TS, dan pelaporan Salesman.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="btn-soft-action"
            onClick={() => {
              void downloadSkpZip(visibleList);
              onToast(`Menyiapkan ZIP ${visibleList.length} dokumen SKP...`);
            }}
          >
            <Archive size={15} /> Download ZIP SKP
          </button>
          {isFcOrAdmin && (
            <>
              <button
                className="btn-soft-action"
                onClick={() => {
                  downloadSkpExcelTemplate();
                  onToast("Template Excel Upload SKP berhasil didownload!");
                }}
              >
                <FileDown size={15} /> Template Excel
              </button>
              <button className="btn-soft-action" onClick={() => openCreateModal("excel")}>
                <Upload size={15} /> Upload Excel SKP
              </button>
              <button className="btn-primary-action" onClick={() => openCreateModal("manual")}>
                <Plus size={15} /> Buat SKP Manual
              </button>
            </>
          )}
          {isSalesman && (
            <button className="btn-primary-action" onClick={() => openCreateModal("tambah-toko")}>
              <Store size={15} /> Ajukan Tambah Toko
            </button>
          )}
        </div>
      </div>

      {/* 4-Step Flow Indicator */}
      <div className="process-flow-banner">
        <div className="process-step-chip">
          <span>01</span>
          <div>
            <strong>Upload Excel / Buat SKP</strong>
            <small>Pilih SKU dari 59 Master</small>
          </div>
        </div>
        <ChevronRight size={16} />
        <div className="process-step-chip">
          <span>02</span>
          <div>
            <strong>Review FC → Kirim TS</strong>
            <small>Mapping kota → TS otomatis</small>
          </div>
        </div>
        <ChevronRight size={16} />
        <div className="process-step-chip">
          <span>03</span>
          <div>
            <strong>TTD Digital TS</strong>
            <small>Distribusi otomatis ke Salesman</small>
          </div>
        </div>
        <ChevronRight size={16} />
        <div className="process-step-chip">
          <span>04</span>
          <div>
            <strong>Laporan Salesman & Klaim</strong>
            <small>Jalan / Tidak Jalan + Verifikasi FC</small>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="table-controls-bar">
        <div className="role-tabs-segmented">
          <button className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}>
            Daftar SKP ({skpList.length})
          </button>
          <button className={tab === "rekap" ? "active" : ""} onClick={() => setTab("rekap")}>
            Dashboard Rekap Program
          </button>
          <button
            className={tab === "tambah-toko" ? "active" : ""}
            onClick={() => setTab("tambah-toko")}
          >
            Pengajuan Tambah Toko ({additionalRequests.length})
          </button>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <div className="search-field-rounded" style={{ minWidth: 220 }}>
            <Search size={14} />
            <input
              placeholder="Cari No SKP, toko, salesman..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ minWidth: 165 }}>
            <SearchableSelect
              compact
              clearable
              value={cityFilter}
              onChange={setCityFilter}
              placeholder="Cari kota..."
              options={[
                { value: "ALL", label: "Semua Kota" },
                ...citiesList.map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>
        </div>
      </div>

      {tab === "list" && (
        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">Daftar SKP Toko</h2>
            <span className="count-pill">{visibleList.length} Dokumen</span>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Nomor SKP</th>
                  <th>Toko & Kota</th>
                  <th>Program & Budget</th>
                  <th>TS & Salesman PIC</th>
                  <th>SKU</th>
                  <th>Status</th>
                  <th>Klaim</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {visibleList.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                      Belum ada dokumen SKP. Klik <strong>"Buat SKP Manual"</strong>, <strong>"Upload Excel SKP"</strong>, atau <strong>"Ajukan Tambah Toko"</strong> untuk mulai.
                    </td>
                  </tr>
                ) : (
                  visibleList.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.skpNumber}</strong>
                      <br />
                      <small className="muted-text">{item.programType}</small>
                    </td>
                    <td>
                      <strong>{item.store}</strong>
                      <br />
                      <small className="muted-text">{item.city}</small>
                    </td>
                    <td>
                      <div>{item.program}</div>
                      <small className="muted-text">
                        {item.budgetNumber} • <strong>{currency.format(item.budgetAmount)}</strong>
                      </small>
                    </td>
                    <td>
                      <div>{item.ts}</div>
                      <small className="muted-text">PIC: {item.salesman}</small>
                    </td>
                    <td>{item.selectedSkus.length} SKU</td>
                    <td>
                      <StatusBadge status={item.status} />
                      {item.notRunningReason && (
                        <div className="muted-text cell-text-wrap" style={{ fontSize: 11, maxWidth: 180, marginTop: 3 }}>
                          Alasan: {item.notRunningReason}
                        </div>
                      )}
                    </td>
                    <td>
                      <strong>{item.claimStatus}</strong>
                      {item.claimAmount ? (
                        <div className="muted-text" style={{ fontSize: 11 }}>
                          {currency.format(item.claimAmount)}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="action-buttons-cell">
                        <button
                          className="btn-table-action outline"
                          onClick={() => setDetailTarget(item)}
                          title="Lihat detail & PDF"
                        >
                          <Eye size={12} /> Detail
                        </button>

                        {isFcOrAdmin && item.status === "Draft FC" && (
                          <button
                            className="btn-table-action"
                            onClick={async () => {
                              const next = await reviewAndSendToTs(item.id, account);
                              setSkpList(next);
                              onToast(`SKP ${item.skpNumber} dikirim ke ${item.ts}!`);
                            }}
                          >
                            <Send size={12} /> Kirim ke TS
                          </button>
                        )}

                        {isTs && item.status === "Menunggu TTD TS" && (
                          <button
                            className="btn-table-action"
                            onClick={() => {
                              setTsSignTarget(item);
                              setTsSignatureText(`TTD_${account.name}`);
                            }}
                          >
                            <PenTool size={12} /> TTD TS
                          </button>
                        )}

                        {isSalesman && item.status === "Sudah TTD" && (
                          <>
                            <button
                              className="btn-table-action green"
                              onClick={() => setReportTarget({ doc: item, mode: "running" })}
                            >
                              Lapor Jalan
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={() => setReportTarget({ doc: item, mode: "not_running" })}
                            >
                              Tidak Jalan
                            </button>
                          </>
                        )}

                        {isFcOrAdmin && item.status === "Menunggu Verifikasi FC" && (
                          <>
                            <button
                              className="btn-table-action green"
                              onClick={async () => {
                                const next = await verifySkpExecutionAsFc(item.id, account, true);
                                setSkpList(next);
                                onToast(`Laporan SKP ${item.skpNumber} diverifikasi FC!`);
                              }}
                            >
                              <Check size={12} /> Verifikasi
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={async () => {
                                const next = await verifySkpExecutionAsFc(item.id, account, false);
                                setSkpList(next);
                                onToast(`SKP ${item.skpNumber} dikembalikan ke Salesman.`);
                              }}
                            >
                              Revisi
                            </button>
                          </>
                        )}

                        {isSalesman && item.status === "Program Jalan" && (
                          <button
                            className="btn-table-action outline"
                            onClick={() => {
                              setClaimTarget(item);
                              setClaimStatus(item.claimStatus);
                              setClaimAmount(item.claimAmount ? String(item.claimAmount) : "");
                            }}
                          >
                            Update Klaim
                          </button>
                        )}

                        {isFcOrAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => openEditSkpModal(item)}
                              title={`Edit SKP ${item.skpNumber}`}
                            >
                              <Edit2 size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={() => void handleDeleteSkp(item)}
                              title={`Hapus SKP ${item.skpNumber}`}
                            >
                              <Trash2 size={12} /> Hapus
                            </button>
                          </>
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
      )}

      {tab === "rekap" && (
        <>
          <section className="triad-summary-bar">
            <div>
              <strong>{visibleList.length} SKP</strong>
              <span>Total Program SKP</span>
            </div>
            <div>
              <strong>{rekapStats.jalan} Toko</strong>
              <span>Program Berjalan</span>
            </div>
            <div>
              <strong>{rekapStats.tidakJalan} Toko</strong>
              <span>Program Tidak Jalan</span>
            </div>
            <div>
              <strong>
                {rekapStats.sudahKlaim} Klaim ({currency.format(rekapStats.totalKlaim)})
              </strong>
              <span>Total Nominal Klaim</span>
            </div>
          </section>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Rekap Status Program & Klaim</h2>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  className="btn-soft-action"
                  onClick={() => {
                    exportSkpRekapExcel(visibleList);
                    onToast("Rekap Program SKP Excel berhasil didownload!");
                  }}
                >
                  <FileSpreadsheet size={14} /> Export Excel
                </button>
                <button
                  className="btn-soft-action"
                  onClick={() => {
                    exportSkpRekapPdf(visibleList, cityFilter);
                    onToast("Rekap Program SKP PDF berhasil didownload!");
                  }}
                >
                  <Download size={14} /> Export PDF
                </button>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Nomor SKP</th>
                    <th>Toko</th>
                    <th>Kota</th>
                    <th>Periode</th>
                    <th>Status Program</th>
                    <th>Alasan Tidak Jalan</th>
                    <th>Status Klaim</th>
                    <th>Nominal Klaim</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleList.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                        Belum ada data rekap program SKP.
                      </td>
                    </tr>
                  ) : (
                    visibleList.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.skpNumber}</strong></td>
                        <td>{s.store}</td>
                        <td>{s.city}</td>
                        <td>{s.periodStart} s/d {s.periodEnd}</td>
                        <td><StatusBadge status={s.status} /></td>
                        <td className="muted-text">{s.notRunningReason || "—"}</td>
                        <td>{s.claimStatus}</td>
                        <td>{s.claimAmount ? currency.format(s.claimAmount) : "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}

      {tab === "tambah-toko" && (
        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">Pengajuan Tambah Toko Program oleh Salesman</h2>
            {isSalesman && (
              <button className="btn-primary-action" onClick={() => openCreateModal("tambah-toko")}>
                <Plus size={14} /> Ajukan Toko Baru
              </button>
            )}
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Nomor SKP</th>
                  <th>Nama Toko Baru</th>
                  <th>Kota & Auto TS</th>
                  <th>Program & Budget</th>
                  <th>Diajukan Oleh</th>
                  <th>Status</th>
                  <th>Aksi FC</th>
                </tr>
              </thead>
              <tbody>
                {additionalRequests.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                      Belum ada pengajuan tambahan toko baru.
                    </td>
                  </tr>
                ) : (
                  additionalRequests.map((item) => (
                    <tr key={item.id}>
                      <td><strong>{item.skpNumber}</strong></td>
                      <td><strong>{item.store}</strong></td>
                      <td>{item.city} → {item.ts}</td>
                      <td>{item.program} ({currency.format(item.budgetAmount)})</td>
                      <td>{item.salesman}</td>
                      <td><StatusBadge status={item.status} /></td>
                      <td>
                        {isFcOrAdmin && item.status === "Pengajuan Toko Baru" ? (
                          <div className="action-buttons-cell">
                            <button
                              className="btn-table-action green"
                              onClick={async () => {
                                const next = await approveAdditionalStore(item.id, account, true);
                                setSkpList(next);
                                onToast(`Toko ${item.store} disetujui & dikirim ke TS untuk TTD!`);
                              }}
                            >
                              Approve → TS
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={async () => {
                                const next = await approveAdditionalStore(item.id, account, false);
                                setSkpList(next);
                                onToast(`Pengajuan ${item.store} ditolak.`);
                              }}
                            >
                              Tolak
                            </button>
                          </div>
                        ) : (
                          <button
                            className="btn-table-action outline"
                            onClick={() => downloadSkpPdf(item)}
                          >
                            <Download size={12} /> PDF
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>
      )}

      {/* Modal Buat / Upload Excel / Ajukan Toko */}
      {createModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 720 }}>
            <div className="modal-head">
              <h3>
                {createMode === "excel"
                  ? "Generate SKP Otomatis dari Excel"
                  : createMode === "tambah-toko"
                  ? "Ajukan Tambahan Toko Program SKP"
                  : createMode === "edit"
                  ? "Edit Dokumen SKP"
                  : "Buat SKP Baru (Pilih Master SKU)"}
              </h3>
              <button className="close-btn" onClick={() => setCreateModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleGenerateSubmit}>
              {createMode === "excel" ? (
                <div className="input-group">
                  <label>Upload File Excel (.xlsx / .csv sesuai Template SKP):</label>
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelFileChange} />
                  {excelRows.length > 0 && (
                    <div className="excel-preview-box">
                      <strong>{excelRows.length} Toko siap digenerate:</strong>
                      <ul>
                        {excelRows.slice(0, 5).map((r, i) => (
                          <li key={i}>
                            {r.store} ({r.city}) • {r.programType} • {currency.format(r.budgetAmount)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Nama Toko:</label>
                      <input
                        placeholder="Contoh: Apotek Sehat Jaya"
                        value={store}
                        onChange={(e) => setStore(e.target.value)}
                        required
                      />
                    </div>
                    <div className="input-group">
                      <label>Kota / Area (Mapping TS Otomatis):</label>
                      <SearchableSelect
                        value={city}
                        onChange={setCity}
                        placeholder="Cari kota / area..."
                        options={getAreaOptions([city]).map((a) => ({ value: a, label: a }))}
                      />
                      <small className="text-blue">Auto TS: {resolvedTs.tsName}</small>
                    </div>
                  </div>

                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Jenis Program SKP:</label>
                      <SearchableSelect
                        value={programType}
                        onChange={(v) => setProgramType(v as SkpProgramType)}
                        placeholder="Cari jenis program SKP..."
                        options={[
                          { value: "Rafraksi", label: "Rafraksi (raf-MM-YYYY-EJBN-xxx)" },
                          { value: "Promo Fund", label: "Promo Fund (prm-...)" },
                          { value: "Visibility", label: "Visibility (vis-...)" },
                          { value: "Rebate", label: "Rebate (reb-...)" },
                        ]}
                      />
                    </div>
                    <div className="input-group">
                      <label>Judul Promo / Program:</label>
                      <input
                        value={program}
                        onChange={(e) => setProgram(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Nomor TA (Opsional):</label>
                      <input
                        placeholder="TA-2026-SBY-01"
                        value={taNumber}
                        onChange={(e) => setTaNumber(e.target.value)}
                      />
                    </div>
                    <div className="input-group">
                      <label>Salesman PIC:</label>
                      {createMode === "tambah-toko" ? (
                        <input value={account.name} readOnly className="readonly-input" />
                      ) : (
                        <SearchableSelect
                          value={salesmanName}
                          onChange={setSalesmanName}
                          placeholder="Cari nama salesman..."
                          options={salesmanOptions.map((s) => ({
                            value: s.name,
                            label: s.name,
                            sublabel: s.area,
                            badge: s.role,
                          }))}
                        />
                      )}
                    </div>
                  </div>

                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Nomor Budget (Wajib):</label>
                      <input
                        value={budgetNumber}
                        onChange={(e) => setBudgetNumber(e.target.value)}
                        required
                      />
                    </div>
                    <div className="input-group">
                      <label>Nominal Budget (Rp):</label>
                      <input
                        type="number"
                        value={budgetAmount}
                        onChange={(e) => setBudgetAmount(Number(e.target.value))}
                        required
                      />
                    </div>
                  </div>

                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Periode Mulai:</label>
                      <input
                        type="date"
                        value={periodStart}
                        onChange={(e) => setPeriodStart(e.target.value)}
                      />
                    </div>
                    <div className="input-group">
                      <label>Periode Selesai:</label>
                      <input
                        type="date"
                        value={periodEnd}
                        onChange={(e) => setPeriodEnd(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="input-group">
                    <label>Mekanisme Program:</label>
                    <input
                      placeholder="Contoh: Potongan faktur 5% minimal pembelian..."
                      value={mechanism}
                      onChange={(e) => setMechanism(e.target.value)}
                    />
                  </div>
                </>
              )}

              {/* Multi-Select Master 59 SKUs */}
              <div className="input-group">
                <label>
                  Pilih Produk SKU dari Master Data ({selectedSkus.length} dipilih dari {masterSkus.length} SKU):
                </label>
                <input
                  placeholder="Cari nama produk atau barcode SKU..."
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  style={{ marginBottom: 8 }}
                />
                <div className="sku-picker-box">
                  {filteredSkus.map((sku) => {
                    const checked = selectedSkus.some((s) => s.skuId === sku.id);
                    return (
                      <label key={sku.id} className={`sku-picker-item ${checked ? "selected" : ""}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSku(sku)}
                        />
                        <span>
                          <strong>{sku.itemName}</strong>{" "}
                          <small className="muted-text">({sku.barcode})</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setCreateModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  {createMode === "tambah-toko"
                    ? "Ajukan ke FC"
                    : createMode === "edit"
                    ? "Simpan Perubahan SKP"
                    : "Generate SKP"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detail SKP & Download PDF */}
      {detailTarget && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 620 }}>
            <div className="modal-head">
              <h3>Detail SKP: {detailTarget.skpNumber}</h3>
              <button className="close-btn" onClick={() => setDetailTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="detail-kv-grid">
              <div><small>Nama Toko</small><strong>{detailTarget.store}</strong></div>
              <div><small>Kota</small><strong>{detailTarget.city}</strong></div>
              <div><small>Jenis Program</small><strong>{detailTarget.programType} — {detailTarget.program}</strong></div>
              <div><small>Nomor TA</small><strong>{detailTarget.taNumber || "-"}</strong></div>
              <div><small>Periode</small><strong>{detailTarget.periodStart} s/d {detailTarget.periodEnd}</strong></div>
              <div><small>Budget</small><strong>{detailTarget.budgetNumber} ({currency.format(detailTarget.budgetAmount)})</strong></div>
              <div><small>TS Penanggungjawab</small><strong>{detailTarget.ts}</strong></div>
              <div><small>Salesman PIC</small><strong>{detailTarget.salesman}</strong></div>
            </div>
            {detailTarget.mechanism && (
              <p className="muted-text" style={{ marginTop: 10 }}>
                <strong>Mekanisme:</strong> {detailTarget.mechanism}
              </p>
            )}
            <div style={{ marginTop: 12 }}>
              <strong>Produk SKU ({detailTarget.selectedSkus.length}):</strong>
              <ul style={{ margin: "6px 0", paddingLeft: 18, fontSize: 13 }}>
                {detailTarget.selectedSkus.length ? (
                  detailTarget.selectedSkus.map((s) => (
                    <li key={s.skuId}>
                      {s.itemName} <span className="muted-text">({s.barcode})</span>
                    </li>
                  ))
                ) : (
                  <li className="muted-text">Belum ada SKU dipilih</li>
                )}
              </ul>
            </div>
            {detailTarget.notRunningReason && (
              <div
                style={{
                  marginTop: 10,
                  padding: "8px 12px",
                  borderRadius: 10,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  fontSize: 12.5,
                  color: "#991b1b",
                }}
              >
                <strong>Alasan Tidak Jalan:</strong> {detailTarget.notRunningReason}
              </div>
            )}
            {detailTarget.signedProofKey && (
              <div
                style={{
                  marginTop: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 12.5, color: "#1e40af" }}>
                    Lampiran Bukti SKP dari Salesman: {detailTarget.signedProofName || "Bukti SKP"}
                  </strong>
                  {detailProofUrl && (
                    <button
                      type="button"
                      className="btn-table-action outline"
                      onClick={() =>
                        downloadDataUrlFile(
                          detailProofUrl,
                          detailTarget.signedProofName || `${detailTarget.skpNumber}_Bukti.pdf`
                        )
                      }
                    >
                      <Download size={12} /> Unduh Bukti
                    </button>
                  )}
                </div>
                {detailProofUrl && detailProofUrl.startsWith("data:image/") && (
                  <img
                    src={detailProofUrl}
                    alt="Bukti SKP"
                    style={{
                      width: "100%",
                      maxHeight: 220,
                      objectFit: "contain",
                      borderRadius: 8,
                      background: "#ffffff",
                    }}
                  />
                )}
              </div>
            )}
            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setDetailTarget(null)}>
                Tutup
              </button>
              <button
                className="btn-primary-action"
                onClick={() => {
                  downloadSkpPdf(detailTarget);
                  onToast(`PDF ${detailTarget.skpNumber} didownload!`);
                }}
              >
                <Download size={14} /> Download SKP PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal TTD Digital TS */}
      {tsSignTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Tanda Tangan Digital TS</h3>
              <button className="close-btn" onClick={() => setTsSignTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="muted-text">
              Menandatangani SKP <strong>{tsSignTarget.skpNumber}</strong> untuk toko{" "}
              <strong>{tsSignTarget.store}</strong>. Setelah ditandatangani, SKP otomatis terkirim
              ke akun Salesman ({tsSignTarget.salesman}).
            </p>
            <div className="input-group">
              <label>Nama / Kode Tanda Tangan TS:</label>
              <input
                value={tsSignatureText}
                onChange={(e) => setTsSignatureText(e.target.value)}
                required
              />
            </div>
            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setTsSignTarget(null)}>
                Batal
              </button>
              <button
                className="btn-primary-action"
                onClick={async () => {
                  const next = await signSkpAsTs(tsSignTarget.id, account, tsSignatureText);
                  setSkpList(next);
                  setTsSignTarget(null);
                  onToast("SKP berhasil ditandatangani TS dan didistribusikan ke Salesman!");
                }}
              >
                <PenTool size={14} /> Konfirmasi TTD TS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Salesman Lapor Jalan / Tidak Jalan */}
      {reportTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>
                {reportTarget.mode === "running"
                  ? "Lapor Program Jalan"
                  : "Lapor Program Tidak Jalan"}
              </h3>
              <button className="close-btn" onClick={() => setReportTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="input-group">
              <label>Upload File SKP yang Sudah TTD (Opsional / Bukti):</label>
              <input type="file" accept="image/*,.pdf" onChange={handleProofUpload} />
              {proofFile && <small className="text-green">Terlampir: {proofFile.name}</small>}
            </div>

            {reportTarget.mode === "not_running" && (
              <div className="input-group">
                <label>Alasan Program Tidak Jalan (Wajib):</label>
                <textarea
                  rows={4}
                  placeholder="Contoh: Toko menolak display karena keterbatasan ruang gondola..."
                  value={notRunningReason}
                  onChange={(e) => setNotRunningReason(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setReportTarget(null)}>
                Batal
              </button>
              <button
                className={`btn-primary-action ${reportTarget.mode === "not_running" ? "danger" : ""}`}
                onClick={() => void handleSubmitReport()}
              >
                Kirim ke FC untuk Verifikasi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Update Status Klaim Salesman */}
      {claimTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Update Status Klaim ({claimTarget.skpNumber})</h3>
              <button className="close-btn" onClick={() => setClaimTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitClaim}>
              <div className="input-group">
                <label>Status Klaim:</label>
                <SearchableSelect
                  value={claimStatus}
                  onChange={(v) => setClaimStatus(v as "Sudah" | "Belum")}
                  placeholder="Cari status klaim..."
                  options={[
                    { value: "Sudah", label: "Sudah Klaim" },
                    { value: "Belum", label: "Belum Klaim" },
                  ]}
                />
              </div>
              <div className="input-group">
                <label>Nominal Klaim (Opsional - boleh kosong):</label>
                <input
                  type="number"
                  placeholder="Kosongkan jika belum ada nominal final"
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value)}
                />
              </div>
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setClaimTarget(null)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  Simpan Klaim
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
