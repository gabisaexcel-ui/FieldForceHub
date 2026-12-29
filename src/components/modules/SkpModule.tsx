import { appAlert, appConfirm, appPrompt } from "../AppDialog";
import {
  AlertTriangle,
  Archive,
  Banknote,
  Calendar,
  Check,
  Clock,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  MapPin,
  Package,
  Paperclip,
  PenTool,
  Plus,
  RotateCcw,
  Search,
  Send,
  Store,
  Tag,
  Trash2,
  Unlock,
  Upload,
  User,
  UserCheck,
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
import {
  fetchMasterSkus,
  getAreaOptions,
  resolveTsForCity,
  saveMasterSku,
} from "../../lib/masterDataService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  resolveVerifiedMediaUrl,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import { fetchUserSignatures } from "../../lib/orgConfigService";
import {
  approveAdditionalStore,
  cancelRejectAdditionalStore,
  cancelSalesmanSkpReport,
  cancelSendSkpToTs,
  cancelStoreSignedApprovalAsFc,
  cancelStoreSignedSkpSubmission,
  cancelTsSignature,
  claimSkpForTsReview,
  createSkpDocumentsBatch,
  deleteSkpDocument,
  fetchSkpDocuments,
  getSkpPeriodLifecycle,
  isSkpHeldByActor,
  isSkpSignedByActor,
  releaseSkpTsReview,
  reportSkpExecution,
  requestAdditionalStore,
  requestSkpRevisionFromTs,
  resubmitAdditionalStoreDraft,
  reviewAndSendToTs,
  reviewStoreSignedSkpAsFc,
  signSkpAsTs,
  submitStoreSignedSkpAsSalesman,
  updateSkpClaim,
  updateSkpDocument,
  verifySkpExecutionAsFc,
  withdrawAdditionalStoreToDraft,
} from "../../lib/skpService";
import { InlineSignaturePicker } from "../InlineSignaturePicker";
import { NumberInput, RupiahInput } from "../NumericInput";
import { SearchableSelect } from "../SearchableSelect";
import { TablePagination } from "../TablePagination";
import type {
  DemoAccount,
  SkpDocument,
  SkpProgramType,
  SkpProofFile,
  SkpSelectedSku,
  SkuItem,
} from "../../types";
import { StatusBadge } from "../StatusBadge";

const SIGNED_FOR_SALESMAN_STATUSES = new Set([
  "Sudah TTD",
  "Menunggu Review TTD Toko",
  "TTD Toko Disetujui",
  "Menunggu Verifikasi FC",
  "Program Jalan",
  "Program Tidak Jalan",
]);

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const MONTH_SHORT_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

function formatIndoDate(iso?: string): string {
  if (!iso) return "-";
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return iso;
  const [, y, m, d] = match;
  const mIdx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${d} ${MONTH_SHORT_ID[mIdx]} ${y}`;
}

function calcPeriodDays(startIso?: string, endIso?: string): number {
  if (!startIso || !endIso) return 0;
  const s = new Date(`${startIso.slice(0, 10)}T00:00:00`);
  const e = new Date(`${endIso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
  return Math.floor((e.getTime() - s.getTime()) / 86400000) + 1;
}

function formatIndoDateTime(iso?: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = String(d.getDate()).padStart(2, "0");
  const mon = MONTH_SHORT_ID[d.getMonth()];
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${day} ${mon} ${year}, ${hh}:${mm} WIB`;
}

function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    if (!dataUrl.startsWith("data:")) return dataUrl;
    const [header, base64] = dataUrl.split(",");
    if (!base64) return null;
    const mimeMatch = header.match(/data:([^;]+);/i);
    const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

const EXCEL_SKP_SAMPLE_ROWS = [
  {
    store: "Apotek Sumber Waras",
    city: "Surabaya",
    programType: "Rafraksi",
    promo: "Rafraksi Sell Out 5%",
    taNumber: "TA-2026-SBY-09",
    mechanism: "Potongan faktur 5% min. 10 karton",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-31",
    budgetNumber: "BG-2026-SBY-099",
    budgetAmount: "10000000",
    salesman: "Mochamad Hanif Aziz",
  },
  {
    store: "Apotek Bintang Bali",
    city: "Denpasar",
    programType: "Visibility",
    promo: "Visibility Gondola Sensodyne",
    taNumber: "TA-2026-DPS-12",
    mechanism: "Sewa rak display depan kasir",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-31",
    budgetNumber: "BG-2026-DPS-045",
    budgetAmount: "7500000",
    salesman: "Ni Made Apri Anggreni",
  },
];

function getDocProofFiles(doc?: SkpDocument | null): SkpProofFile[] {
  if (!doc) return [];
  if (doc.signedProofFiles && doc.signedProofFiles.length > 0) {
    return doc.signedProofFiles;
  }
  if (doc.signedProofDataUrl || doc.signedProofKey) {
    const key = doc.signedProofKey || doc.signedProofDataUrl || "";
    const isDirect =
      key.startsWith("data:") || key.startsWith("http://") || key.startsWith("https://");
    return [
      {
        id: "proof-single-0",
        key,
        name:
          doc.signedProofName ||
          (key.startsWith("data:application/pdf") ? "Bukti_SKP.pdf" : "Bukti_SKP.jpg"),
        dataUrl: doc.signedProofDataUrl || (isDirect ? key : undefined),
      },
    ];
  }
  return [];
}

function getBeforeProofFiles(doc?: SkpDocument | null): SkpProofFile[] {
  if (!doc) return [];
  const pool = new Map<string, SkpProofFile>();
  (doc.archivedProofFiles || []).forEach((f) => {
    if (f?.key) pool.set(f.key, f);
    if (f?.id) pool.set(f.id, f);
  });
  getDocProofFiles(doc).forEach((f) => {
    if (f?.key && !pool.has(f.key)) pool.set(f.key, f);
    if (f?.id && !pool.has(f.id)) pool.set(f.id, f);
  });

  const latestSalesmanResubmit = [...(doc.revisionHistory || [])]
    .reverse()
    .find((r) => r.stage === "SALESMAN_RESUBMIT" && r.beforeFiles && r.beforeFiles.length > 0);

  if (latestSalesmanResubmit?.beforeFiles?.length) {
    return latestSalesmanResubmit.beforeFiles.map((ref) => {
      const found = pool.get(ref.key) || pool.get(ref.id);
      return found || { id: ref.id, key: ref.key, name: ref.name };
    });
  }

  const currentKeys = new Set(getDocProofFiles(doc).map((f) => f.key));
  return (doc.archivedProofFiles || []).filter((f) => !currentKeys.has(f.key));
}

function getProgramTypeTone(type: SkpProgramType): { bg: string; color: string; border: string } {
  switch (type) {
    case "Rafraksi":
      return { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" };
    case "Promo Fund":
      return { bg: "#ecfdf5", color: "#047857", border: "#a7f3d0" };
    case "Visibility":
      return { bg: "#f5f3ff", color: "#6d28d9", border: "#ddd6fe" };
    case "Rebate":
      return { bg: "#fff7ed", color: "#c2410c", border: "#fed7aa" };
    default:
      return { bg: "#f1f5f9", color: "#334155", border: "#cbd5e1" };
  }
}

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
  const [picFilter, setPicFilter] = useState("ALL");
  const [listStatusFilter, setListStatusFilter] = useState("ALL");
  const [rekapStatusFilter, setRekapStatusFilter] = useState("ALL");
  const [addStatusFilter, setAddStatusFilter] = useState("ALL");

  // Pagination state per tabel (default 10 baris, bisa 10/20/30/40/50)
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(10);
  const [rekapPage, setRekapPage] = useState(1);
  const [rekapPageSize, setRekapPageSize] = useState(10);
  const [addPage, setAddPage] = useState(1);
  const [addPageSize, setAddPageSize] = useState(10);

  const nowDate = new Date();
  const monthStartIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-01`;
  const monthEndIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(
    new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate()
  ).padStart(2, "0")}`;

  // Create / Edit / Upload Excel Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"manual" | "excel" | "tambah-toko" | "edit">("manual");
  const [editingSkpId, setEditingSkpId] = useState<string | null>(null);
  const [store, setStore] = useState("");
  const [city, setCity] = useState("Surabaya");
  const [programType, setProgramType] = useState<SkpProgramType>("Rafraksi");
  const [program, setProgram] = useState("Rafraksi Sell Out 5%");
  const [taNumber, setTaNumber] = useState("");
  const [mechanism, setMechanism] = useState("");
  const [periodStart, setPeriodStart] = useState(monthStartIso);
  const [periodEnd, setPeriodEnd] = useState(monthEndIso);
  const [claimDeadlineMode, setClaimDeadlineMode] = useState<"limited" | "unlimited">("limited");
  const [claimDeadlineDays, setClaimDeadlineDays] = useState<number>(30);
  const [budgetNumber, setBudgetNumber] = useState("BG-2026-SBY-001");
  const [budgetAmount, setBudgetAmount] = useState(10000000);
  const [salesmanName, setSalesmanName] = useState("Mochamad Hanif Aziz");
  const [skuSearch, setSkuSearch] = useState("");
  const [selectedSkus, setSelectedSkus] = useState<SkpSelectedSku[]>([]);
  const [excelRows, setExcelRows] = useState<any[]>([]);

  // Quick Add SKU Modal (tanpa menutup modal Buat / Edit SKP)
  const [quickSkuModalOpen, setQuickSkuModalOpen] = useState(false);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuBarcode, setNewSkuBarcode] = useState("");
  const [newSkuBrand, setNewSkuBrand] = useState("");
  const [autoSelectNewSku, setAutoSelectNewSku] = useState(true);
  const [savingQuickSku, setSavingQuickSku] = useState(false);

  // Action Modals
  const [detailTarget, setDetailTarget] = useState<SkpDocument | null>(null);
  const [detailProofItems, setDetailProofItems] = useState<
    Array<{ file: SkpProofFile; resolvedUrl: string | null; blobUrl: string | null }>
  >([]);
  const [detailBeforeProofItems, setDetailBeforeProofItems] = useState<
    Array<{ file: SkpProofFile; resolvedUrl: string | null; blobUrl: string | null }>
  >([]);
  const [detailProofViewMode, setDetailProofViewMode] = useState<"after" | "before" | "compare">("after");
  const [activeDetailProofIdx, setActiveDetailProofIdx] = useState(0);
  const [activeBeforeProofIdx, setActiveBeforeProofIdx] = useState(0);
  const [detailProofLoading, setDetailProofLoading] = useState(false);
  const [tsSignTarget, setTsSignTarget] = useState<SkpDocument | null>(null);
  const [tsSignatureText, setTsSignatureText] = useState(`TTD_${account.name}`);
  const [revisionModalTarget, setRevisionModalTarget] = useState<{
    doc: SkpDocument;
    direction: "ts_to_fc" | "fc_to_salesman" | "fc_to_salesman_store_sign";
  } | null>(null);
  const [revisionNoteInput, setRevisionNoteInput] = useState("");
  const [submittingRevision, setSubmittingRevision] = useState(false);

  // Modal Salesman Upload File SKP Sudah TTD Toko (sebelum FC review & sebelum Lapor Jalan/Tidak Jalan)
  const [storeSignTarget, setStoreSignTarget] = useState<SkpDocument | null>(null);
  const [storeSignFiles, setStoreSignFiles] = useState<SkpProofFile[]>([]);
  const [storeSignRevResponse, setStoreSignRevResponse] = useState("");
  const [uploadingStoreSign, setUploadingStoreSign] = useState(false);
  const [submittingStoreSign, setSubmittingStoreSign] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    doc: SkpDocument;
    mode: "running" | "not_running";
  } | null>(null);
  const [notRunningReason, setNotRunningReason] = useState("");
  const [revisionResponseInput, setRevisionResponseInput] = useState("");
  const [reportProofFiles, setReportProofFiles] = useState<
    Array<SkpProofFile & { isExisting?: boolean }>
  >([]);
  const [submittingReport, setSubmittingReport] = useState(false);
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
    const firstSales =
      accs.find((a) => a.role === "Salesman" && a.level === "user") ||
      accs.find((a) => a.role === "Salesman");
    if (firstSales) {
      setSalesmanName((prev) =>
        accs.some((a) => a.role === "Salesman" && a.name === prev)
          ? prev
          : firstSales.name
      );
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

  // Muat seluruh lampiran bukti SKP (Sesudah & Sebelum Revisi) saat modal Detail dibuka
  useEffect(() => {
    let active = true;
    const createdBlobUrls: string[] = [];
    setDetailProofItems([]);
    setDetailBeforeProofItems([]);
    setActiveDetailProofIdx(0);
    setActiveBeforeProofIdx(0);
    setDetailProofViewMode("after");

    const currentFiles = getDocProofFiles(detailTarget);
    const beforeFiles = getBeforeProofFiles(detailTarget);
    if (!detailTarget || (currentFiles.length === 0 && beforeFiles.length === 0)) {
      setDetailProofLoading(false);
      return;
    }

    const resolveList = async (list: SkpProofFile[]) =>
      Promise.all(
        list.map(async (f) => {
          const direct = f.dataUrl || f.key;
          let resolved: string | null = null;
          if (
            direct &&
            (direct.startsWith("data:") ||
              direct.startsWith("http://") ||
              direct.startsWith("https://") ||
              direct.startsWith("blob:") ||
              direct.startsWith("/api/media/"))
          ) {
            resolved = direct;
          } else if (direct) {
            resolved = await getMediaLocally(direct);
          }

          let blobUrl: string | null = null;
          if (resolved) {
            if (resolved.startsWith("data:")) {
              blobUrl = dataUrlToBlobUrl(resolved);
              if (blobUrl && blobUrl.startsWith("blob:")) {
                createdBlobUrls.push(blobUrl);
              }
            } else {
              blobUrl = resolved;
            }
          }
          return { file: f, resolvedUrl: resolved, blobUrl };
        })
      );

    setDetailProofLoading(true);
    void Promise.all([resolveList(currentFiles), resolveList(beforeFiles)]).then(
      ([resolvedCurrent, resolvedBefore]) => {
        if (!active) return;
        setDetailProofItems(resolvedCurrent);
        setDetailBeforeProofItems(resolvedBefore);
        setDetailProofLoading(false);
      }
    );

    return () => {
      active = false;
      createdBlobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [detailTarget]);

  // Sinkronkan modal detail bila data SKP terupdate (misal setelah revisi / edit / verifikasi)
  useEffect(() => {
    if (!detailTarget) return;
    const latest = skpList.find((d) => d.id === detailTarget.id);
    if (latest && latest !== detailTarget) {
      setDetailTarget(latest);
    }
  }, [skpList, detailTarget]);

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
    if (isFcOrAdmin || account.role === "KAM") {
      // Sembunyikan Draft Salesman dari FC/KAM sampai Salesman mengirim ulang (Master tetap bisa lihat)
      return account.level === "master"
        ? skpList
        : skpList.filter((d) => d.status !== "Draft Salesman");
    }
    const myName = account.name.toLowerCase();
    const myCode = (account.code || account.username || account.id).toLowerCase();
    const myArea = (account.area || "").trim().toLowerCase();

    if (account.role === "Salesman") {
      return skpList.filter((d) => {
        if (d.status === "Draft FC" || d.status === "Revisi dari TS") return false;
        const isMine =
          d.salesman.toLowerCase() === myName ||
          (d.salesmanCode && d.salesmanCode.toLowerCase() === myCode);
        if (!isMine) return false;
        // Untuk SKP biasa, Salesman HANYA boleh melihat setelah TS menandatangani (Sudah TTD ke atas).
        // Untuk pengajuan tambah toko miliknya sendiri (termasuk Draft Salesman), tetap tampil di tab Pengajuan Tambah Toko.
        if (SIGNED_FOR_SALESMAN_STATUSES.has(d.status)) return true;
        return Boolean(
          d.isAdditionalStore ||
            d.status === "Pengajuan Toko Baru" ||
            d.status === "Draft Salesman"
        );
      });
    }
    if (account.role === "TS") {
      const totalTsAccounts = accounts.filter((a) => a.role === "TS").length;
      return skpList.filter((d) => {
        if (
          d.status === "Draft FC" ||
          d.status === "Draft Salesman" ||
          d.status === "Pengajuan Toko Baru" ||
          d.status === "Ditolak FC"
        ) {
          return false;
        }
        if (totalTsAccounts <= 1) return true;
        return (
          (d.tsCode && d.tsCode.toLowerCase() === myCode) ||
          d.ts.toLowerCase().includes(myName)
        );
      });
    }
    // MD / MDPS: hanya lihat SKP area kotanya yang sudah di-TTD TS
    return skpList.filter(
      (d) =>
        SIGNED_FOR_SALESMAN_STATUSES.has(d.status) &&
        (!myArea || (d.city || "").trim().toLowerCase() === myArea)
    );
  }, [skpList, isFcOrAdmin, account, accounts]);

  // Untuk Daftar SKP & Dashboard Rekap Program: Salesman hanya melihat SKP yang SUDAH di-TTD oleh TS
  const daftarSkpScopedList = useMemo(() => {
    if (account.role === "Salesman") {
      return roleScopedSkpList.filter((d) => SIGNED_FOR_SALESMAN_STATUSES.has(d.status));
    }
    return roleScopedSkpList;
  }, [roleScopedSkpList, account.role]);

  const citiesList = useMemo(
    () => Array.from(new Set(roleScopedSkpList.map((s) => s.city).filter(Boolean))).sort(),
    [roleScopedSkpList]
  );

  const picList = useMemo(
    () => Array.from(new Set(roleScopedSkpList.map((s) => s.salesman).filter(Boolean))).sort(),
    [roleScopedSkpList]
  );

  const matchesStatusFilter = useCallback((doc: SkpDocument, filterVal: string): boolean => {
    if (!filterVal || filterVal === "ALL") return true;
    const lc = getSkpPeriodLifecycle(doc);
    switch (filterVal) {
      case "RUNNING_ACTIVE":
        return doc.status === "Program Jalan" && !lc.isEnded;
      case "COMPLETED":
        return doc.status === "Program Jalan" && lc.isEnded;
      case "NEEDS_CLAIM":
        return lc.needsClaimAlert;
      case "HAS_REVISION":
        return (
          doc.status === "Revisi dari TS" ||
          (doc.revisionHistory?.length || 0) > 0
        );
      case "OTHER":
        return doc.status !== "Program Jalan" && doc.status !== "Program Tidak Jalan";
      default:
        return doc.status === filterVal;
    }
  }, []);

  const baseFilteredList = useMemo(() => {
    return roleScopedSkpList.filter((d) => {
      const okCity = cityFilter === "ALL" || d.city === cityFilter;
      const okPic = picFilter === "ALL" || d.salesman === picFilter;
      const q = search.trim().toLowerCase();
      const okSearch =
        !q ||
        d.skpNumber.toLowerCase().includes(q) ||
        d.store.toLowerCase().includes(q) ||
        d.city.toLowerCase().includes(q) ||
        d.salesman.toLowerCase().includes(q) ||
        (d.salesmanCode || "").toLowerCase().includes(q) ||
        d.ts.toLowerCase().includes(q) ||
        d.program.toLowerCase().includes(q);
      return okCity && okPic && okSearch;
    });
  }, [roleScopedSkpList, cityFilter, picFilter, search]);

  const visibleList = useMemo(
    () =>
      baseFilteredList.filter(
        (d) =>
          (account.role !== "Salesman" || SIGNED_FOR_SALESMAN_STATUSES.has(d.status)) &&
          matchesStatusFilter(d, listStatusFilter)
      ),
    [baseFilteredList, account.role, listStatusFilter, matchesStatusFilter]
  );

  const rekapFilteredList = useMemo(
    () =>
      baseFilteredList.filter(
        (d) =>
          (account.role !== "Salesman" || SIGNED_FOR_SALESMAN_STATUSES.has(d.status)) &&
          matchesStatusFilter(d, rekapStatusFilter)
      ),
    [baseFilteredList, account.role, rekapStatusFilter, matchesStatusFilter]
  );

  // Reset halaman ke 1 setiap kali filter/search berubah
  useEffect(() => {
    setListPage(1);
    setRekapPage(1);
    setAddPage(1);
  }, [search, cityFilter, picFilter, listStatusFilter, rekapStatusFilter, addStatusFilter]);

  // Reset status filter saat ganti akun/role agar tidak nyangkut di opsi role lain
  useEffect(() => {
    setPicFilter("ALL");
    setListStatusFilter("ALL");
    setRekapStatusFilter("ALL");
    setAddStatusFilter("ALL");
  }, [account.id, account.role]);

  // Opsi Filter Status disesuaikan per masing-masing role
  const listStatusOptions = useMemo(() => {
    if (isFcOrAdmin || account.role === "KAM") {
      return [
        { value: "ALL", label: "Semua Status" },
        { value: "Draft FC", label: "Draft FC" },
        { value: "Pengajuan Toko Baru", label: "Pengajuan Toko Baru" },
        { value: "Revisi dari TS", label: "Revisi dari TS" },
        { value: "HAS_REVISION", label: "Ada Riwayat Revisi" },
        { value: "Menunggu TTD TS", label: "Menunggu TTD TS" },
        { value: "Sudah TTD", label: "Sudah TTD TS (Tunggu TTD Toko)" },
        { value: "Menunggu Review TTD Toko", label: "Menunggu Review TTD Toko" },
        { value: "TTD Toko Disetujui", label: "TTD Toko Disetujui (Siap Lapor)" },
        { value: "Menunggu Verifikasi FC", label: "Menunggu Verifikasi FC" },
        { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
        { value: "COMPLETED", label: "Program Sudah Selesai" },
        { value: "NEEDS_CLAIM", label: "Segera Klaim" },
        { value: "Program Tidak Jalan", label: "Program Tidak Jalan" },
        { value: "Ditolak FC", label: "Ditolak FC" },
      ];
    }
    if (account.role === "TS") {
      return [
        { value: "ALL", label: "Semua Status" },
        { value: "Menunggu TTD TS", label: "Menunggu TTD TS" },
        { value: "Revisi dari TS", label: "Revisi dari TS" },
        { value: "Sudah TTD", label: "Sudah TTD" },
        { value: "Menunggu Review TTD Toko", label: "Menunggu Review TTD Toko" },
        { value: "TTD Toko Disetujui", label: "TTD Toko Disetujui" },
        { value: "Menunggu Verifikasi FC", label: "Menunggu Verifikasi FC" },
        { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
        { value: "COMPLETED", label: "Program Sudah Selesai" },
        { value: "NEEDS_CLAIM", label: "Segera Klaim" },
        { value: "Program Tidak Jalan", label: "Program Tidak Jalan" },
      ];
    }
    if (account.role === "Salesman") {
      return [
        { value: "ALL", label: "Semua Status" },
        { value: "Sudah TTD", label: "Sudah TTD TS (Upload TTD Toko)" },
        { value: "Menunggu Review TTD Toko", label: "Menunggu Review TTD Toko" },
        { value: "TTD Toko Disetujui", label: "TTD Toko Disetujui (Siap Lapor)" },
        { value: "Menunggu Verifikasi FC", label: "Menunggu Verifikasi FC" },
        { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
        { value: "COMPLETED", label: "Program Sudah Selesai" },
        { value: "NEEDS_CLAIM", label: "Segera Klaim" },
        { value: "Program Tidak Jalan", label: "Program Tidak Jalan" },
        { value: "HAS_REVISION", label: "Ada Riwayat Revisi" },
      ];
    }
    // MD / MDPS
    return [
      { value: "ALL", label: "Semua Status" },
      { value: "Sudah TTD", label: "Sudah TTD" },
      { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
      { value: "COMPLETED", label: "Program Sudah Selesai" },
      { value: "Program Tidak Jalan", label: "Program Tidak Jalan" },
    ];
  }, [isFcOrAdmin, account.role]);

  const rekapStatusOptions = useMemo(() => {
    const base = [
      { value: "ALL", label: "Semua Status Program" },
      { value: "RUNNING_ACTIVE", label: "Sedang Berjalan" },
      { value: "COMPLETED", label: "Sudah Selesai" },
      { value: "NEEDS_CLAIM", label: "Segera Klaim" },
      { value: "Program Tidak Jalan", label: "Program Tidak Jalan" },
    ];
    if (isFcOrAdmin || account.role === "KAM" || account.role === "TS") {
      base.push({ value: "OTHER", label: "Proses / Ditolak" });
    }
    return base;
  }, [isFcOrAdmin, account.role]);

  const addStatusOptions = useMemo(() => {
    if (account.role === "TS") {
      return [
        { value: "ALL", label: "Semua Status" },
        { value: "Menunggu TTD TS", label: "Menunggu TTD TS" },
        { value: "Revisi dari TS", label: "Revisi dari TS" },
        { value: "Sudah TTD", label: "Sudah TTD" },
        { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
        { value: "COMPLETED", label: "Program Sudah Selesai" },
      ];
    }
    if (account.role === "Salesman") {
      return [
        { value: "ALL", label: "Semua Status" },
        { value: "Pengajuan Toko Baru", label: "Pengajuan Toko Baru" },
        { value: "Menunggu TTD TS", label: "Menunggu TTD TS" },
        { value: "Sudah TTD", label: "Sudah TTD" },
        { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
        { value: "COMPLETED", label: "Program Sudah Selesai" },
        { value: "Ditolak FC", label: "Ditolak FC" },
      ];
    }
    return [
      { value: "ALL", label: "Semua Status" },
      { value: "Pengajuan Toko Baru", label: "Pengajuan Toko Baru" },
      { value: "Menunggu TTD TS", label: "Menunggu TTD TS" },
      { value: "Revisi dari TS", label: "Revisi dari TS" },
      { value: "Sudah TTD", label: "Sudah TTD" },
      { value: "RUNNING_ACTIVE", label: "Program Sedang Berjalan" },
      { value: "COMPLETED", label: "Program Sudah Selesai" },
      { value: "Ditolak FC", label: "Ditolak FC" },
    ];
  }, [account.role]);

  const toggleSku = (sku: SkuItem) => {
    setSelectedSkus((prev) => {
      const exists = prev.some((p) => p.skuId === sku.id);
      if (exists) return prev.filter((p) => p.skuId !== sku.id);
      return [...prev, { skuId: sku.id, barcode: sku.barcode, itemName: sku.itemName }];
    });
  };

  const openQuickSkuModal = (prefill?: string) => {
    const clean = (prefill || "").trim();
    if (clean && /^\d+$/.test(clean)) {
      setNewSkuBarcode(clean);
      setNewSkuName("");
    } else {
      setNewSkuName(clean.toUpperCase());
      setNewSkuBarcode("");
    }
    setNewSkuBrand("");
    setAutoSelectNewSku(true);
    setQuickSkuModalOpen(true);
  };

  const handleSaveQuickSku = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newSkuName.trim().toUpperCase();
    const cleanBarcode = newSkuBarcode.trim();
    const cleanBrand = (newSkuBrand.trim() || cleanName.split(" ")[0] || "").toUpperCase();

    if (!cleanName || !cleanBarcode) {
      await appAlert({
        tone: "warning",
        title: "Data SKU Belum Lengkap",
        message: "Nama produk SKU dan kode barcode wajib diisi.",
      });
      return;
    }

    const dupBarcode = masterSkus.find(
      (s) => s.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase()
    );
    if (dupBarcode) {
      await appAlert({
        tone: "warning",
        title: "Kode SKU / Barcode Sudah Terdaftar",
        message: `Kode barcode "${cleanBarcode}" sudah digunakan oleh produk "${dupBarcode.itemName}". Gunakan kode barcode SKU yang berbeda.`,
      });
      return;
    }

    const dupName = masterSkus.find(
      (s) => s.itemName.trim().toUpperCase() === cleanName
    );
    if (dupName) {
      await appAlert({
        tone: "warning",
        title: "Nama Produk SKU Sudah Terdaftar",
        message: `Produk "${dupName.itemName}" sudah ada di katalog Master Data (barcode: ${dupName.barcode}). Silakan langsung cari dan centang di daftar SKU.`,
      });
      return;
    }

    setSavingQuickSku(true);
    try {
      const nextNum = String(masterSkus.length + 1).padStart(3, "0");
      const newSku: SkuItem = {
        id: `SKU-${nextNum}-${Date.now().toString().slice(-3)}`,
        barcode: cleanBarcode,
        itemName: cleanName,
        brand: cleanBrand,
        active: true,
      };
      const updatedCatalog = await saveMasterSku(newSku, account.name);
      setMasterSkus(updatedCatalog);
      if (autoSelectNewSku) {
        setSelectedSkus((prev) => [
          ...prev,
          { skuId: newSku.id, barcode: newSku.barcode, itemName: newSku.itemName },
        ]);
      }
      setQuickSkuModalOpen(false);
      setNewSkuName("");
      setNewSkuBarcode("");
      setNewSkuBrand("");
      setSkuSearch("");
      onToast(
        autoSelectNewSku
          ? `SKU "${newSku.itemName}" disimpan ke Master Katalog & langsung terpilih!`
          : `SKU "${newSku.itemName}" berhasil disimpan ke Master Katalog!`
      );
    } finally {
      setSavingQuickSku(false);
    }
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
    const resolvedClaimDeadline: number | null =
      claimDeadlineMode === "unlimited"
        ? null
        : Math.max(1, Math.floor(Number(claimDeadlineDays) || 30));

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
        excelRows.map((r) => {
          const matchedSales = salesmanOptions.find(
            (s) =>
              s.name.toLowerCase() === String(r.salesman || "").trim().toLowerCase() ||
              (s.code && s.code.toLowerCase() === String(r.salesman || "").trim().toLowerCase()) ||
              (s.username && s.username.toLowerCase() === String(r.salesman || "").trim().toLowerCase())
          );
          return {
            ...r,
            claimDeadlineDays: resolvedClaimDeadline,
            salesman: matchedSales?.name || r.salesman,
            salesmanCode: matchedSales?.code || matchedSales?.username,
            selectedSkus,
          };
        }),
        account,
        false
      );
      setSkpList(next);
      onToast(`${excelRows.length} SKP berhasil digenerate sebagai Draft FC!`);
    } else if (createMode === "tambah-toko") {
      if (
        !store.trim() ||
        !city.trim() ||
        !program.trim() ||
        !periodStart ||
        !periodEnd ||
        !budgetNumber.trim() ||
        !(Number(budgetAmount) > 0)
      ) {
        await appAlert({
          tone: "warning",
          title: "Data Pengajuan Belum Valid",
          message:
            "Nama toko, kota, judul program, periode, nomor budget, dan nominal budget (> 0) wajib diisi dengan valid.",
        });
        return;
      }
      if (periodEnd < periodStart) {
        await appAlert({
          tone: "warning",
          title: "Periode Program Tidak Valid",
          message: "Tanggal Periode Selesai tidak boleh lebih awal dari Periode Mulai.",
        });
        return;
      }
      const isSalesmanActor = account.role === "Salesman";
      const matchedSales = salesmanOptions.find((s) => s.name === salesmanName);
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
        claimDeadlineDays: resolvedClaimDeadline,
        salesman: isSalesmanActor ? account.name : matchedSales?.name || salesmanName || account.name,
        salesmanCode: isSalesmanActor
          ? account.code || account.username
          : matchedSales?.code || matchedSales?.username || account.code || account.username,
        selectedSkus,
      });
      setSkpList(next);
      onToast(`Pengajuan toko tambahan "${store}" diterima dan dikirim ke FC untuk review!`);
    } else if (createMode === "edit" && editingSkpId) {
      if (!store.trim() || !budgetNumber.trim() || !(Number(budgetAmount) > 0)) {
        await appAlert({
          tone: "warning",
          title: "Data Belum Valid",
          message: "Nama toko, nomor budget, dan nominal budget (> 0) wajib diisi.",
        });
        return;
      }
      if (periodEnd < periodStart) {
        await appAlert({
          tone: "warning",
          title: "Periode Program Tidak Valid",
          message: "Tanggal Periode Selesai tidak boleh lebih awal dari Periode Mulai.",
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
          claimDeadlineDays: resolvedClaimDeadline,
          salesman: salesmanName,
          salesmanCode: matchedSales?.code || matchedSales?.username,
          selectedSkus,
        },
        account
      );
      setSkpList(next);
      onToast("Dokumen SKP berhasil diperbarui!");
    } else {
      if (!store.trim() || !budgetNumber.trim() || !(Number(budgetAmount) > 0)) {
        await appAlert({
          tone: "warning",
          title: "Data Belum Valid",
          message: "Nama toko, nomor budget, dan nominal budget (> 0) wajib diisi.",
        });
        return;
      }
      if (periodEnd < periodStart) {
        await appAlert({
          tone: "warning",
          title: "Periode Program Tidak Valid",
          message: "Tanggal Periode Selesai tidak boleh lebih awal dari Periode Mulai.",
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
            claimDeadlineDays: resolvedClaimDeadline,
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

  const openReportModal = async (doc: SkpDocument, mode: "running" | "not_running") => {
    setReportTarget({ doc, mode });
    setNotRunningReason(mode === "not_running" ? doc.notRunningReason || "" : "");
    setRevisionResponseInput("");

    // Muat file lampiran sebelumnya (jika ada, misal saat FC meminta revisi) agar Salesman bisa lihat, hapus, atau pakai file lama
    const existingFiles = getDocProofFiles(doc);
    if (existingFiles.length === 0) {
      setReportProofFiles([]);
      return;
    }

    const hydrated = await Promise.all(
      existingFiles.map(async (f) => {
        if (f.dataUrl) {
          return { ...f, isExisting: true };
        }
        const resolved = await getMediaLocally(f.key);
        return {
          ...f,
          dataUrl: resolved || undefined,
          isExisting: true,
        };
      })
    );
    setReportProofFiles(hydrated);
  };

  const openProofFilePreview = async (file: SkpProofFile) => {
    let src = file.dataUrl || null;
    if (!src && file.key) {
      if (
        file.key.startsWith("data:") ||
        file.key.startsWith("http://") ||
        file.key.startsWith("https://") ||
        file.key.startsWith("/api/media/")
      ) {
        src = file.key;
      } else {
        src = await getMediaLocally(file.key);
      }
    }
    if (!src) {
      await appAlert({
        tone: "warning",
        title: "File Tidak Tersedia di Perangkat Ini",
        message:
          "File lama hanya tersimpan lokal sebelum sinkronisasi cloud. Silakan hapus dan upload ulang file baru jika diperlukan.",
      });
      return;
    }
    const blobUrl = src.startsWith("data:") ? dataUrlToBlobUrl(src) : src;
    if (blobUrl) {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    }
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = "";
    if (fileList.length === 0) return;

    const oversized = fileList.filter((f) => f.size > 6 * 1024 * 1024);
    if (oversized.length > 0) {
      await appAlert({
        tone: "warning",
        title: "Ukuran File Terlalu Besar",
        message: `File berikut melebihi batas 6 MB dan tidak ditambahkan: ${oversized
          .map((f) => f.name)
          .join(", ")}.`,
      });
    }

    const validFiles = fileList.filter((f) => f.size <= 6 * 1024 * 1024);
    if (validFiles.length === 0) return;

    const added: Array<SkpProofFile & { isExisting?: boolean }> = [];
    for (let i = 0; i < validFiles.length; i += 1) {
      const file = validFiles[i];
      const dataUrl = await fileToDataUrl(file, true);
      const ext = file.name.split(".").pop() || "pdf";
      const key = generateMediaKey(
        "skp-proof",
        `${reportTarget?.doc.skpNumber || "skp"}_${i}`,
        ext
      );
      const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
      const isR2Url = savedUrl.startsWith("/api/media/");
      added.push({
        id: `proof-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
        key: isR2Url ? savedUrl : key,
        name: file.name,
        dataUrl: isR2Url ? savedUrl : dataUrl,
        uploadedAt: new Date().toISOString(),
        isExisting: false,
      });
    }

    setReportProofFiles((prev) => [...prev, ...added]);
    onToast(`${added.length} file lampiran ditambahkan.`);
  };

  const handleRemoveReportProofFile = (fileId: string) => {
    setReportProofFiles((prev) => prev.filter((f) => f.id !== fileId));
  };

  const handleSubmitReport = async () => {
    if (!reportTarget) return;
    setSubmittingReport(true);
    try {
      const cleanFiles: SkpProofFile[] = reportProofFiles.map(
        ({ isExisting: _ignored, ...rest }) => rest
      );
      const res = await reportSkpExecution(reportTarget.doc.id, account, {
        status: reportTarget.mode,
        reason: notRunningReason,
        revisionResponse: revisionResponseInput,
        proofFiles: cleanFiles,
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
      setRevisionResponseInput("");
      setReportProofFiles([]);
      onToast("Laporan pelaksanaan program dikirim ke FC untuk verifikasi!");
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisionModalTarget) return;
    const cleanNote = revisionNoteInput.trim();
    if (!cleanNote) {
      await appAlert({
        tone: "warning",
        title: "Catatan Revisi Wajib Diisi",
        message: "Tuliskan alasan atau poin yang perlu direvisi agar tercatat jelas di riwayat revisi.",
      });
      return;
    }

    setSubmittingRevision(true);
    try {
      if (revisionModalTarget.direction === "ts_to_fc") {
        const res = await requestSkpRevisionFromTs(
          revisionModalTarget.doc.id,
          account,
          cleanNote
        );
        if (!res.success) {
          await appAlert({
            tone: "error",
            title: "Gagal Mengirim Revisi",
            message: res.error || "Terjadi kesalahan saat mengembalikan SKP ke FC.",
          });
          return;
        }
        if (res.list) setSkpList(res.list);
        onToast(`SKP ${revisionModalTarget.doc.skpNumber} dikembalikan ke FC untuk revisi!`);
      } else if (revisionModalTarget.direction === "fc_to_salesman_store_sign") {
        const next = await reviewStoreSignedSkpAsFc(
          revisionModalTarget.doc.id,
          account,
          false,
          cleanNote
        );
        setSkpList(next);
        onToast(`File SKP TTD Toko ${revisionModalTarget.doc.skpNumber} dikembalikan ke Salesman untuk revisi.`);
      } else {
        const next = await verifySkpExecutionAsFc(
          revisionModalTarget.doc.id,
          account,
          false,
          cleanNote
        );
        setSkpList(next);
        onToast(`Laporan SKP ${revisionModalTarget.doc.skpNumber} dikembalikan ke Salesman untuk revisi.`);
      }
      setRevisionModalTarget(null);
      setRevisionNoteInput("");
    } finally {
      setSubmittingRevision(false);
    }
  };

  const openStoreSignModal = (doc: SkpDocument) => {
    setStoreSignTarget(doc);
    setStoreSignFiles(doc.storeSignedFiles ? [...doc.storeSignedFiles] : []);
    setStoreSignRevResponse("");
  };

  const handleStoreSignFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (!picked.length || !storeSignTarget) return;
    setUploadingStoreSign(true);
    try {
      const added: SkpProofFile[] = [];
      for (let i = 0; i < picked.length; i += 1) {
        const file = picked[i];
        const dataUrl = await fileToDataUrl(file, true);
        const ext = file.name.split(".").pop() || "jpg";
        const key = generateMediaKey(
          "skp-store-signed",
          `${storeSignTarget.skpNumber}_${i}`,
          ext
        );
        const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
        const finalKey = savedUrl.startsWith("/api/media/") ? savedUrl : key;
        added.push({
          id: `store-sign-${Date.now()}-${i}`,
          key: finalKey,
          name: file.name,
          dataUrl,
          uploadedAt: new Date().toISOString(),
        });
      }
      setStoreSignFiles((prev) => [...prev, ...added]);
    } finally {
      setUploadingStoreSign(false);
      e.target.value = "";
    }
  };

  const handleSubmitStoreSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeSignTarget) return;
    if (storeSignFiles.length === 0) {
      await appAlert({
        tone: "warning",
        title: "File SKP TTD Toko Wajib Diupload",
        message: "Silakan upload minimal 1 file scan/foto/PDF SKP yang sudah ditandatangani pihak toko.",
      });
      return;
    }
    setSubmittingStoreSign(true);
    try {
      const res = await submitStoreSignedSkpAsSalesman(storeSignTarget.id, account, {
        files: storeSignFiles,
        revisionResponse: storeSignRevResponse,
      });
      if (!res.success) {
        await appAlert({
          tone: "warning",
          title: "Belum Bisa Dikirim",
          message: res.error || "Gagal mengirim file SKP TTD Toko.",
        });
        return;
      }
      if (res.list) setSkpList(res.list);
      onToast(
        `File SKP TTD Toko (${storeSignTarget.skpNumber}) terkirim ke FC untuk direview!`
      );
      setStoreSignTarget(null);
      setStoreSignFiles([]);
      setStoreSignRevResponse("");
    } finally {
      setSubmittingStoreSign(false);
    }
  };

  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTarget) return;
    const res = await updateSkpClaim(claimTarget.id, account, {
      claimStatus,
      claimAmount: claimAmount ? Number(claimAmount) : undefined,
    });
    if (!res.success) {
      await appAlert({
        tone: "warning",
        title: "Klaim Belum Dapat Diproses",
        message: res.error || "Update klaim baru bisa dilakukan setelah periode program selesai.",
      });
      return;
    }
    if (res.list) setSkpList(res.list);
    setClaimTarget(null);
    setClaimAmount("");
    onToast(`Status klaim SKP ${claimTarget.skpNumber} tersimpan!`);
  };

  const openCreateModal = (mode: "manual" | "excel" | "tambah-toko") => {
    setEditingSkpId(null);
    setCreateMode(mode);
    setClaimDeadlineMode("limited");
    setClaimDeadlineDays(30);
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
    if (doc.claimDeadlineDays === null || (doc.claimDeadlineDays !== undefined && doc.claimDeadlineDays <= 0)) {
      setClaimDeadlineMode("unlimited");
      setClaimDeadlineDays(30);
    } else {
      setClaimDeadlineMode("limited");
      setClaimDeadlineDays(doc.claimDeadlineDays ?? 30);
    }
    setBudgetNumber(doc.budgetNumber);
    setBudgetAmount(doc.budgetAmount);
    setSalesmanName(doc.salesman);
    setSelectedSkus(doc.selectedSkus || []);
    setCreateModalOpen(true);
  };

  const handleRejectAdditionalStore = async (item: SkpDocument) => {
    const reason = await appPrompt({
      tone: "danger",
      title: `Tolak Pengajuan Toko "${item.store}"?`,
      message: `Tuliskan alasan penolakan pengajuan toko tambahan (${item.skpNumber}) agar tercatat untuk Salesman:`,
      placeholder: "Contoh: Budget area sudah penuh / toko tidak memenuhi syarat program...",
      confirmLabel: "Tolak Pengajuan",
    });
    if (reason === null) return;
    const next = await approveAdditionalStore(item.id, account, false, reason);
    setSkpList(next);
    onToast(`Pengajuan toko ${item.store} ditolak.`);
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
    () =>
      baseFilteredList.filter(
        (s) =>
          (s.isAdditionalStore ||
            s.status === "Pengajuan Toko Baru" ||
            s.status === "Draft Salesman") &&
          matchesStatusFilter(s, addStatusFilter)
      ),
    [baseFilteredList, addStatusFilter, matchesStatusFilter]
  );

  const totalAdditionalCount = useMemo(
    () =>
      roleScopedSkpList.filter(
        (s) =>
          s.isAdditionalStore ||
          s.status === "Pengajuan Toko Baru" ||
          s.status === "Draft Salesman"
      ).length,
    [roleScopedSkpList]
  );

  const paginatedList = useMemo(() => {
    const start = (listPage - 1) * listPageSize;
    return visibleList.slice(start, start + listPageSize);
  }, [visibleList, listPage, listPageSize]);

  const paginatedRekapList = useMemo(() => {
    const start = (rekapPage - 1) * rekapPageSize;
    return rekapFilteredList.slice(start, start + rekapPageSize);
  }, [rekapFilteredList, rekapPage, rekapPageSize]);

  const paginatedAdditionalList = useMemo(() => {
    const start = (addPage - 1) * addPageSize;
    return additionalRequests.slice(start, start + addPageSize);
  }, [additionalRequests, addPage, addPageSize]);

  // Summary cards di Dashboard Rekap Program otomatis menyesuaikan data hasil filter
  const rekapStats = useMemo(() => {
    let jalanAktif = 0;
    let selesai = 0;
    let segeraKlaim = 0;
    let tidakJalan = 0;
    let sudahKlaim = 0;
    let totalKlaim = 0;
    rekapFilteredList.forEach((s) => {
      const lc = getSkpPeriodLifecycle(s);
      if (s.status === "Program Jalan") {
        if (lc.isEnded) {
          selesai += 1;
          if (lc.needsClaimAlert) segeraKlaim += 1;
        } else {
          jalanAktif += 1;
        }
      } else if (s.status === "Program Tidak Jalan") {
        tidakJalan += 1;
      }
      if (s.claimStatus === "Sudah") sudahKlaim += 1;
      totalKlaim += s.claimAmount || 0;
    });
    return {
      total: rekapFilteredList.length,
      jalanAktif,
      selesai,
      segeraKlaim,
      tidakJalan,
      sudahKlaim,
      totalKlaim,
    };
  }, [rekapFilteredList]);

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
            onClick={async () => {
              const targetList =
                tab === "rekap"
                  ? rekapFilteredList
                  : tab === "tambah-toko"
                  ? additionalRequests
                  : visibleList;
              if (targetList.length === 0) {
                await appAlert({
                  tone: "info",
                  title: "Tidak Ada Dokumen SKP",
                  message: "Tidak ada dokumen SKP yang sesuai filter saat ini untuk didownload ke ZIP.",
                });
                return;
              }
              const activeStatus =
                tab === "rekap"
                  ? rekapStatusFilter
                  : tab === "tambah-toko"
                  ? addStatusFilter
                  : listStatusFilter;
              const filterParts = [
                tab === "tambah-toko" ? "Toko_Tambahan" : "",
                cityFilter !== "ALL" ? `Area_${cityFilter}` : "",
                picFilter !== "ALL" ? picFilter : "",
                activeStatus !== "ALL" ? activeStatus : "",
              ].filter(Boolean);
              await downloadSkpZip(targetList, filterParts.join("_") || undefined);
              onToast(`ZIP ${targetList.length} dokumen SKP (sesuai filter aktif) berhasil didownload!`);
            }}
          >
            <Archive size={15} /> Download ZIP SKP (
            {tab === "rekap"
              ? rekapFilteredList.length
              : tab === "tambah-toko"
              ? additionalRequests.length
              : visibleList.length}
            )
          </button>
          {isFcOrAdmin && (
            <>
              <button
                className="btn-soft-action"
                onClick={() => {
                  downloadSkpExcelTemplate(salesmanOptions);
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

      {/* Sub-Tabs & Toolbar Filter 1 Baris Sejajar */}
      <div className="skp-toolbar-row">
        <div className="role-tabs-segmented">
          <button className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}>
            Daftar SKP ({daftarSkpScopedList.length})
          </button>
          <button className={tab === "rekap" ? "active" : ""} onClick={() => setTab("rekap")}>
            Dashboard Rekap Program
          </button>
          <button
            className={tab === "tambah-toko" ? "active" : ""}
            onClick={() => setTab("tambah-toko")}
          >
            Pengajuan Tambah Toko ({totalAdditionalCount})
          </button>
        </div>

        <div className="skp-toolbar-filters">
          <div className="skp-search-input-wrap">
            <Search size={14} />
            <input
              placeholder="Cari No SKP, toko, PIC salesman..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="skp-filter-select-wrap">
            <SearchableSelect
              compact
              clearable
              value={cityFilter}
              onChange={setCityFilter}
              placeholder="Semua Kota"
              options={[
                { value: "ALL", label: "Semua Kota" },
                ...citiesList.map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>
          {account.role !== "Salesman" && (
            <div className="skp-filter-select-wrap pic">
              <SearchableSelect
                compact
                clearable
                value={picFilter}
                onChange={setPicFilter}
                placeholder="Semua PIC"
                options={[
                  { value: "ALL", label: "Semua PIC Salesman" },
                  ...picList.map((p) => ({ value: p, label: p })),
                ]}
              />
            </div>
          )}
          <div className="skp-filter-select-wrap status">
            {tab === "list" ? (
              <SearchableSelect
                compact
                clearable
                value={listStatusFilter}
                onChange={setListStatusFilter}
                placeholder="Semua Status"
                options={listStatusOptions}
              />
            ) : tab === "rekap" ? (
              <SearchableSelect
                compact
                clearable
                value={rekapStatusFilter}
                onChange={setRekapStatusFilter}
                placeholder="Semua Status Program"
                options={rekapStatusOptions}
              />
            ) : (
              <SearchableSelect
                compact
                clearable
                value={addStatusFilter}
                onChange={setAddStatusFilter}
                placeholder="Semua Status"
                options={addStatusOptions}
              />
            )}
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
                  <th>Periode & Sisa Hari</th>
                  <th>PIC Salesman</th>
                  <th>TTD &amp; PIC TS</th>
                  <th>SKU</th>
                  <th>Status</th>
                  <th>Klaim</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedList.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                      {roleScopedSkpList.length === 0 ? (
                        <>
                          Belum ada dokumen SKP. Klik <strong>"Buat SKP Manual"</strong>, <strong>"Upload Excel SKP"</strong>, atau <strong>"Ajukan Tambah Toko"</strong> untuk mulai.
                        </>
                      ) : (
                        <>Tidak ada dokumen SKP yang sesuai dengan filter saat ini.</>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedList.map((item) => {
                    const lc = getSkpPeriodLifecycle(item);
                    const rowToneClass =
                      item.status === "Program Jalan"
                        ? lc.needsClaimAlert
                          ? "skp-row-claim-now"
                          : lc.isEnded
                          ? "skp-row-completed"
                          : "skp-row-running"
                        : "";
                    return (
                  <tr key={item.id} className={rowToneClass}>
                    <td>
                      <strong>{item.skpNumber}</strong>
                      <br />
                      <small className="muted-text">
                        {item.programType}
                        {item.isAdditionalStore ? " • Toko Tambahan" : ""}
                      </small>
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
                      <div className="skp-period-range-text">
                        {formatIndoDate(item.periodStart)} - {formatIndoDate(item.periodEnd)}
                      </div>
                      <span className={`skp-period-pill ${lc.badgeTone}`}>
                        <Clock size={10} /> {lc.countdownLabel}
                      </span>
                    </td>
                    <td>
                      <strong>{item.salesman || "-"}</strong>
                      {item.salesmanCode && (
                        <>
                          <br />
                          <small className="muted-text">{item.salesmanCode}</small>
                        </>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{item.ts}</div>
                      {(() => {
                        const isSigned =
                          Boolean(item.tsSignedAt || item.tsSignature) ||
                          item.status === "Sudah TTD" ||
                          item.status === "Menunggu Verifikasi FC" ||
                          item.status === "Program Jalan" ||
                          item.status === "Program Tidak Jalan";
                        if (isSigned) {
                          const signer = item.tsSignedByName || item.tsReviewerName || item.ts;
                          return (
                            <div>
                              <span className="skp-ts-status-pill signed">
                                <Check size={10} /> Sudah TTD
                              </span>
                              <div className="muted-text" style={{ fontSize: 11, marginTop: 2 }}>
                                oleh <strong>{signer}</strong>
                                {item.tsSignedAt ? ` • ${formatIndoDate(item.tsSignedAt)}` : ""}
                              </div>
                            </div>
                          );
                        }
                        if (item.status === "Revisi dari TS") {
                          return (
                            <div>
                              <span className="skp-ts-status-pill revising">
                                <RotateCcw size={10} /> Revisi: {item.tsReviewerName || "TS"}
                              </span>
                              <div className="muted-text" style={{ fontSize: 10.5, marginTop: 2 }}>
                                Kirim ulang otomatis balik ke {item.tsReviewerName || "TS awal"}
                              </div>
                            </div>
                          );
                        }
                        if (item.status === "Menunggu TTD TS") {
                          if (item.tsReviewerName) {
                            const mineKeep = isSkpHeldByActor(item, account);
                            return (
                              <div>
                                <span className="skp-ts-status-pill reviewing">
                                  <Lock size={10} /> Direview: {item.tsReviewerName}
                                  {mineKeep ? " (Anda)" : ""}
                                </span>
                              </div>
                            );
                          }
                          return (
                            <span className="skp-ts-status-pill unclaimed">
                              Belum Diambil TS
                            </span>
                          );
                        }
                        return (
                          <small className="muted-text" style={{ display: "block", marginTop: 2 }}>
                            Belum tahap TS
                          </small>
                        );
                      })()}
                    </td>
                    <td>{item.selectedSkus.length} SKU</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                        <StatusBadge status={lc.displayStatus} />
                        {lc.needsClaimAlert && (
                          <span className="skp-segera-klaim-tag">Segera Klaim</span>
                        )}
                      </div>
                      {(() => {
                        const proofCount = getDocProofFiles(item).length;
                        const revCount = item.revisionHistory?.length || 0;
                        if (proofCount === 0 && revCount === 0) return null;
                        return (
                          <div className="skp-status-inline-meta">
                            {proofCount > 0 && (
                              <button
                                type="button"
                                className="skp-inline-link proof"
                                onClick={() => setDetailTarget(item)}
                                title={`Lihat ${proofCount} lampiran bukti dari Salesman`}
                              >
                                <Paperclip size={11} />{" "}
                                {proofCount > 1 ? `${proofCount} Bukti` : "Bukti"}
                              </button>
                            )}
                            {proofCount > 0 && revCount > 0 && (
                              <span className="skp-meta-dot">•</span>
                            )}
                            {revCount > 0 && (
                              <button
                                type="button"
                                className="skp-inline-link revision"
                                onClick={() => setDetailTarget(item)}
                                title={`Revisi terakhir: ${item.revisionHistory![revCount - 1].note}`}
                              >
                                <History size={11} /> {revCount} Revisi
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      {item.notRunningReason && (
                        <div
                          className="muted-text skp-reason-truncate"
                          title={item.notRunningReason}
                        >
                          {item.notRunningReason}
                        </div>
                      )}
                    </td>
                    <td>
                      <strong className={lc.needsClaimAlert ? "skp-claim-urgent-text" : ""}>
                        {item.claimStatus}
                      </strong>
                      {item.claimAmount ? (
                        <div className="muted-text" style={{ fontSize: 11 }}>
                          {currency.format(item.claimAmount)}
                        </div>
                      ) : lc.needsClaimAlert ? (
                        <div className="skp-claim-urgent-sub">Segera Klaim</div>
                      ) : item.status === "Program Jalan" && !lc.isEnded ? (
                        <div className="muted-text" style={{ fontSize: 10.5 }}>
                          Tunggu selesai
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="action-buttons-cell">
                        <button
                          className="btn-table-action outline"
                          onClick={() => setDetailTarget(item)}
                          title="Lihat detail, bukti & riwayat revisi"
                        >
                          <Eye size={12} /> Detail
                        </button>

                        {isFcOrAdmin && item.status === "Pengajuan Toko Baru" && (
                          <>
                            <button
                              className="btn-table-action green"
                              onClick={async () => {
                                const next = await approveAdditionalStore(item.id, account, true);
                                setSkpList(next);
                                onToast(`Toko tambahan ${item.store} disetujui FC & dikirim ke ${item.ts} untuk TTD!`);
                              }}
                            >
                              <Check size={12} /> Approve -&gt; TS
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={() => void handleRejectAdditionalStore(item)}
                            >
                              Tolak
                            </button>
                          </>
                        )}

                        {isFcOrAdmin && item.status === "Ditolak FC" && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan Penolakan Toko "${item.store}"?`,
                                message: `Status Ditolak FC pada ${item.skpNumber} akan dibatalkan dan dikembalikan ke Pengajuan Toko Baru.`,
                                confirmLabel: "Ya, Cancel Reject",
                              });
                              if (!ok) return;
                              const next = await cancelRejectAdditionalStore(item.id, account);
                              setSkpList(next);
                              onToast(`Penolakan ${item.skpNumber} dibatalkan (kembali ke Pengajuan Toko Baru).`);
                            }}
                          >
                            <RotateCcw size={12} /> Cancel Reject
                          </button>
                        )}

                        {isFcOrAdmin && (item.status === "Draft FC" || item.status === "Revisi dari TS") && (
                          <button
                            className="btn-table-action"
                            onClick={async () => {
                              const wasRev = item.status === "Revisi dari TS";
                              const next = await reviewAndSendToTs(item.id, account);
                              setSkpList(next);
                              onToast(
                                wasRev
                                  ? `SKP ${item.skpNumber} hasil revisi dikirim ulang langsung ke ${item.tsReviewerName || item.ts}!`
                                  : `SKP ${item.skpNumber} dikirim ke ${item.ts}!`
                              );
                            }}
                          >
                            <Send size={12} />{" "}
                            {item.status === "Revisi dari TS"
                              ? item.tsReviewerName
                                ? `Kirim Ulang -> ${item.tsReviewerName}`
                                : "Kirim Ulang ke TS"
                              : "Kirim ke TS"}
                          </button>
                        )}

                        {isFcOrAdmin && item.status === "Menunggu TTD TS" && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan Kirim ke TS (${item.skpNumber})?`,
                                message: `SKP toko "${item.store}" akan ditarik dari antrean TTD ${item.ts} dan dikembalikan ke Draft FC.`,
                                confirmLabel: "Ya, Batal Kirim",
                              });
                              if (!ok) return;
                              const next = await cancelSendSkpToTs(item.id, account);
                              setSkpList(next);
                              onToast(`Pengiriman SKP ${item.skpNumber} ke TS dibatalkan (kembali ke Draft FC).`);
                            }}
                            title="Batalkan pengiriman ke TS dan tarik kembali ke Draft FC"
                          >
                            <RotateCcw size={12} /> Batal Kirim TS
                          </button>
                        )}

                        {isTs && item.status === "Menunggu TTD TS" && (() => {
                          const hasKeeper = Boolean(item.tsReviewerName);
                          const heldByMe = isSkpHeldByActor(item, account);
                          const canAct = heldByMe || account.level === "master";

                          if (!hasKeeper) {
                            return (
                              <button
                                type="button"
                                className="btn-table-action indigo"
                                onClick={async () => {
                                  const res = await claimSkpForTsReview(item.id, account);
                                  if (!res.success) {
                                    await appAlert({
                                      tone: "warning",
                                      title: "Sudah Diambil TS Lain",
                                      message:
                                        res.error || "SKP ini sudah diambil oleh TS lain.",
                                    });
                                    void loadData();
                                    return;
                                  }
                                  if (res.list) setSkpList(res.list);
                                  onToast(
                                    `SKP ${item.skpNumber} berhasil di-keep atas nama ${account.name}. Silakan review, TTD, atau minta revisi!`
                                  );
                                }}
                                title="Ambil & kunci SKP ini untuk direview agar tidak tabrakan dengan TS lain"
                              >
                                <UserCheck size={12} /> Ambil / Keep
                              </button>
                            );
                          }

                          if (!canAct) {
                            return (
                              <span
                                className="skp-ts-lock-badge"
                                title={`SKP ini sedang di-keep oleh ${item.tsReviewerName}. Tunggu dilepas atau selesai diproses.`}
                              >
                                <Lock size={11} /> Di-keep: {item.tsReviewerName}
                              </span>
                            );
                          }

                          return (
                            <>
                              <button
                                className="btn-table-action"
                                onClick={() => {
                                  setTsSignTarget(item);
                                  setTsSignatureText(`TTD_${account.name}`);
                                }}
                              >
                                <PenTool size={12} /> TTD TS
                              </button>
                              <button
                                className="btn-table-action danger"
                                onClick={() => {
                                  setRevisionModalTarget({ doc: item, direction: "ts_to_fc" });
                                  setRevisionNoteInput("");
                                }}
                                title="Kembalikan SKP ke FC untuk diperbaiki (saat FC kirim ulang tetap masuk ke akun Anda)"
                              >
                                <RotateCcw size={12} /> Revisi ke FC
                              </button>
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "warning",
                                    title: `Lepas Keep Review (${item.skpNumber})?`,
                                    message: `Kunci review atas nama ${item.tsReviewerName} akan dilepas sehingga TS lain dapat mengambil SKP "${item.store}".`,
                                    confirmLabel: "Ya, Lepas Keep",
                                  });
                                  if (!ok) return;
                                  const res = await releaseSkpTsReview(item.id, account);
                                  if (res.success && res.list) {
                                    setSkpList(res.list);
                                    onToast(`Keep review SKP ${item.skpNumber} dilepas.`);
                                  }
                                }}
                                title="Lepas keep agar TS lain bisa mengambil review SKP ini"
                              >
                                <Unlock size={12} /> Lepas
                              </button>
                            </>
                          );
                        })()}

                        {isTs &&
                          item.status === "Sudah TTD" &&
                          (isSkpSignedByActor(item, account) || account.level === "master") && (
                          <button
                            type="button"
                            className="btn-table-action danger"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan TTD TS (${item.skpNumber})?`,
                                message: `Tanda tangan TS pada SKP "${item.store}" akan dibatalkan. Status kembali ke Menunggu TTD TS (tetap di-keep oleh Anda) dan dokumen otomatis ditarik dari Daftar SKP Salesman.`,
                                confirmLabel: "Ya, Batal TTD",
                              });
                              if (!ok) return;
                              const next = await cancelTsSignature(item.id, account);
                              setSkpList(next);
                              onToast(`TTD TS pada SKP ${item.skpNumber} dibatalkan (kembali ke Menunggu TTD TS).`);
                            }}
                            title="Batalkan TTD TS dan tarik dokumen dari Salesman"
                          >
                            <RotateCcw size={12} /> Batal TTD
                          </button>
                        )}

                        {/* Tahap 1 PIC Salesman setelah TS TTD: Upload File SKP yang sudah di-TTD Toko */}
                        {isSalesman && item.status === "Sudah TTD" && (
                          <button
                            type="button"
                            className="btn-table-action primary"
                            onClick={() => openStoreSignModal(item)}
                            title="Upload file SKP yang sudah ditandatangani pihak toko untuk direview FC"
                          >
                            <Upload size={12} /> Upload TTD Toko
                          </button>
                        )}

                        {/* Tahap 2: Menunggu Review FC atas File SKP TTD Toko */}
                        {isSalesman && item.status === "Menunggu Review TTD Toko" && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan Kirim SKP TTD Toko (${item.skpNumber})?`,
                                message: `File SKP TTD toko "${item.store}" akan ditarik dari antrean review FC agar Anda bisa mengganti/upload ulang.`,
                                confirmLabel: "Ya, Batal Kirim",
                              });
                              if (!ok) return;
                              const next = await cancelStoreSignedSkpSubmission(item.id, account);
                              setSkpList(next);
                              onToast(`Kiriman file SKP TTD Toko ${item.skpNumber} dibatalkan.`);
                            }}
                            title="Tarik kembali file SKP TTD Toko sebelum direview FC"
                          >
                            <RotateCcw size={12} /> Batal Kirim
                          </button>
                        )}

                        {isFcOrAdmin && item.status === "Menunggu Review TTD Toko" && (
                          <>
                            <button
                              type="button"
                              className="btn-table-action green"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "info",
                                  title: `Setujui File SKP TTD Toko (${item.skpNumber})?`,
                                  message: `Setelah disetujui FC, Salesman (${item.salesman}) dapat melanjutkan pelaporan Program Jalan / Tidak Jalan untuk toko "${item.store}".`,
                                  confirmLabel: "Ya, ACC TTD Toko",
                                });
                                if (!ok) return;
                                const next = await reviewStoreSignedSkpAsFc(item.id, account, true);
                                setSkpList(next);
                                onToast(
                                  `SKP TTD Toko ${item.skpNumber} disetujui FC! Salesman sekarang bisa lapor Jalan / Tidak Jalan.`
                                );
                              }}
                              title="Setujui file SKP bertanda tangan toko agar lanjut ke pelaporan program"
                            >
                              <Check size={12} /> ACC TTD Toko
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={() => {
                                setRevisionModalTarget({
                                  doc: item,
                                  direction: "fc_to_salesman_store_sign",
                                });
                                setRevisionNoteInput("");
                              }}
                              title="Kembalikan file SKP TTD Toko ke Salesman untuk diperbaiki"
                            >
                              <RotateCcw size={12} /> Revisi TTD
                            </button>
                          </>
                        )}

                        {/* Tahap 3: Setelah FC ACC TTD Toko -> BARU Salesman bisa Lapor Jalan / Tidak Jalan */}
                        {isSalesman && item.status === "TTD Toko Disetujui" && (
                          <>
                            <button
                              className="btn-table-action green"
                              onClick={() => void openReportModal(item, "running")}
                            >
                              Lapor Jalan
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={() => void openReportModal(item, "not_running")}
                            >
                              Tidak Jalan
                            </button>
                          </>
                        )}

                        {isFcOrAdmin && item.status === "TTD Toko Disetujui" && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan ACC TTD Toko (${item.skpNumber})?`,
                                message: `Status akan dikembalikan ke Menunggu Review TTD Toko.`,
                                confirmLabel: "Ya, Batal ACC",
                              });
                              if (!ok) return;
                              const next = await cancelStoreSignedApprovalAsFc(item.id, account);
                              setSkpList(next);
                              onToast(`ACC TTD Toko ${item.skpNumber} dibatalkan.`);
                            }}
                          >
                            <RotateCcw size={12} /> Batal ACC
                          </button>
                        )}

                        {isSalesman && item.status === "Menunggu Verifikasi FC" && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "warning",
                                title: `Batalkan Kirim Laporan (${item.skpNumber})?`,
                                message: `Laporan program untuk toko "${item.store}" akan ditarik dari antrean verifikasi FC dan dikembalikan ke status Sudah TTD agar Anda bisa lapor ulang.`,
                                confirmLabel: "Ya, Batal Kirim",
                              });
                              if (!ok) return;
                              const next = await cancelSalesmanSkpReport(item.id, account);
                              setSkpList(next);
                              onToast(`Pengiriman laporan SKP ${item.skpNumber} dibatalkan (kembali ke Sudah TTD).`);
                            }}
                            title="Tarik kembali laporan Jalan/Tidak Jalan sebelum diverifikasi FC"
                          >
                            <RotateCcw size={12} /> Batal Kirim
                          </button>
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
                              onClick={() => {
                                setRevisionModalTarget({ doc: item, direction: "fc_to_salesman" });
                                setRevisionNoteInput("");
                              }}
                            >
                              <RotateCcw size={12} /> Revisi
                            </button>
                          </>
                        )}

                        {isSalesman && item.status === "Program Jalan" && (
                          lc.canClaim ? (
                            <button
                              className={`btn-table-action ${
                                item.claimStatus === "Belum" ? "amber" : "outline"
                              }`}
                              onClick={() => {
                                setClaimTarget(item);
                                setClaimStatus(item.claimStatus);
                                setClaimAmount(item.claimAmount ? String(item.claimAmount) : "");
                              }}
                              title="Periode program sudah selesai, silakan update status klaim"
                            >
                              Update Klaim
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-table-action locked"
                              disabled
                              title={
                                lc.isClaimExpired
                                  ? `Batas waktu klaim (${lc.claimDeadlineDays} hari setelah periode selesai) sudah berakhir.`
                                  : `Update klaim baru bisa dilakukan setelah periode program selesai (${formatIndoDate(item.periodEnd)})`
                              }
                            >
                              <Lock size={11} />{" "}
                              {lc.isClaimExpired
                                ? "Batas Klaim Habis"
                                : `Klaim (${lc.daysRemaining === 0 ? "Besok" : `${lc.daysRemaining} hr`})`}
                            </button>
                          )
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
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            totalItems={visibleList.length}
            currentPage={listPage}
            pageSize={listPageSize}
            onPageChange={setListPage}
            onPageSizeChange={setListPageSize}
            itemLabel="dokumen SKP"
          />
        </article>
      )}

      {tab === "rekap" && (
        <>
          <section className="triad-summary-bar skp-rekap-kpi-5">
            <div>
              <strong>{rekapStats.total} SKP</strong>
              <span>Total SKP (Terfilter)</span>
            </div>
            <div>
              <strong style={{ color: "#047857" }}>{rekapStats.jalanAktif} Toko</strong>
              <span>Sedang Berjalan</span>
            </div>
            <div>
              <strong style={{ color: "#5b21b6" }}>
                {rekapStats.selesai} Toko
                {rekapStats.segeraKlaim > 0 ? ` (${rekapStats.segeraKlaim} Segera Klaim)` : ""}
              </strong>
              <span>Sudah Selesai</span>
            </div>
            <div>
              <strong style={{ color: "#b91c1c" }}>{rekapStats.tidakJalan} Toko</strong>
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
            <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h2 className="panel-title">Rekap Status Program & Klaim</h2>
                <div className="skp-rekap-quick-pills">
                  {[
                    { key: "ALL", label: "Semua" },
                    { key: "RUNNING_ACTIVE", label: "Sedang Berjalan" },
                    { key: "COMPLETED", label: "Sudah Selesai" },
                    { key: "NEEDS_CLAIM", label: "Segera Klaim" },
                    { key: "Program Tidak Jalan", label: "Tidak Jalan" },
                  ].map((pill) => (
                    <button
                      key={pill.key}
                      type="button"
                      className={`skp-quick-filter-pill ${
                        rekapStatusFilter === pill.key ? "active" : ""
                      }`}
                      onClick={() => setRekapStatusFilter(pill.key)}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  className="btn-soft-action"
                  onClick={() => {
                    exportSkpRekapExcel(rekapFilteredList);
                    onToast("Rekap Program SKP Excel berhasil didownload!");
                  }}
                >
                  <FileSpreadsheet size={14} /> Export Excel
                </button>
                <button
                  className="btn-soft-action"
                  onClick={() => {
                    exportSkpRekapPdf(rekapFilteredList, cityFilter);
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
                    <th>Toko & Kota</th>
                    <th>PIC Salesman</th>
                    <th>Periode & Sisa Hari</th>
                    <th>Status Program</th>
                    <th>Alasan Tidak Jalan</th>
                    <th>Status Klaim</th>
                    <th>Nominal Klaim</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedRekapList.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                        Tidak ada data rekap program SKP yang sesuai filter.
                      </td>
                    </tr>
                  ) : (
                    paginatedRekapList.map((s) => {
                      const lc = getSkpPeriodLifecycle(s);
                      const rowToneClass =
                        s.status === "Program Jalan"
                          ? lc.needsClaimAlert
                            ? "skp-row-claim-now"
                            : lc.isEnded
                            ? "skp-row-completed"
                            : "skp-row-running"
                          : "";
                      return (
                      <tr key={s.id} className={rowToneClass}>
                        <td><strong>{s.skpNumber}</strong></td>
                        <td>
                          <strong>{s.store}</strong>
                          <br />
                          <small className="muted-text">{s.city}</small>
                        </td>
                        <td>
                          <strong>{s.salesman || "-"}</strong>
                          <br />
                          <small className="muted-text">{s.ts}</small>
                        </td>
                        <td>
                          <div className="skp-period-range-text">
                            {formatIndoDate(s.periodStart)} - {formatIndoDate(s.periodEnd)}
                          </div>
                          <span className={`skp-period-pill ${lc.badgeTone}`}>
                            <Clock size={10} /> {lc.countdownLabel}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                            <StatusBadge status={lc.displayStatus} />
                            {lc.needsClaimAlert && (
                              <span className="skp-segera-klaim-tag">Segera Klaim</span>
                            )}
                          </div>
                        </td>
                        <td className="muted-text">{s.notRunningReason || "-"}</td>
                        <td>
                          <strong className={lc.needsClaimAlert ? "skp-claim-urgent-text" : ""}>
                            {s.claimStatus}
                          </strong>
                        </td>
                        <td>{s.claimAmount ? currency.format(s.claimAmount) : "-"}</td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <TablePagination
              totalItems={rekapFilteredList.length}
              currentPage={rekapPage}
              pageSize={rekapPageSize}
              onPageChange={setRekapPage}
              onPageSizeChange={setRekapPageSize}
              itemLabel="program SKP"
            />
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
                  <th>PIC Salesman</th>
                  <th>Periode & Sisa Hari</th>
                  <th>Status</th>
                  <th>Aksi FC</th>
                </tr>
              </thead>
              <tbody>
                {paginatedAdditionalList.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                      Belum ada pengajuan tambahan toko baru yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  paginatedAdditionalList.map((item) => {
                    const lc = getSkpPeriodLifecycle(item);
                    return (
                    <tr key={item.id}>
                      <td><strong>{item.skpNumber}</strong></td>
                      <td><strong>{item.store}</strong></td>
                      <td>{item.city} -&gt; {item.ts}</td>
                      <td>{item.program} ({currency.format(item.budgetAmount)})</td>
                      <td>
                        <strong>{item.salesman}</strong>
                        {item.salesmanCode && (
                          <>
                            <br />
                            <small className="muted-text">{item.salesmanCode}</small>
                          </>
                        )}
                      </td>
                      <td>
                        <div className="skp-period-range-text">
                          {formatIndoDate(item.periodStart)} - {formatIndoDate(item.periodEnd)}
                        </div>
                        <span className={`skp-period-pill ${lc.badgeTone}`}>
                          <Clock size={10} /> {lc.countdownLabel}
                        </span>
                      </td>
                      <td><StatusBadge status={lc.displayStatus} /></td>
                      <td>
                        <div className="action-buttons-cell">
                          <button
                            className="btn-table-action outline"
                            onClick={() => setDetailTarget(item)}
                          >
                            <Eye size={12} /> Detail
                          </button>
                          {isFcOrAdmin && item.status === "Pengajuan Toko Baru" ? (
                            <>
                              <button
                                className="btn-table-action green"
                                onClick={async () => {
                                  const next = await approveAdditionalStore(item.id, account, true);
                                  setSkpList(next);
                                  onToast(`Toko ${item.store} disetujui & dikirim ke ${item.ts} untuk TTD!`);
                                }}
                              >
                                <Check size={12} /> Approve -&gt; TS
                              </button>
                              <button
                                className="btn-table-action danger"
                                onClick={() => void handleRejectAdditionalStore(item)}
                              >
                                Tolak
                              </button>
                            </>
                          ) : isFcOrAdmin && item.status === "Ditolak FC" ? (
                            <button
                              type="button"
                              className="btn-table-action amber"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "warning",
                                  title: `Batalkan Penolakan Toko "${item.store}"?`,
                                  message: `Status Ditolak FC pada ${item.skpNumber} akan dibatalkan dan dikembalikan ke Pengajuan Toko Baru.`,
                                  confirmLabel: "Ya, Cancel Reject",
                                });
                                if (!ok) return;
                                const next = await cancelRejectAdditionalStore(item.id, account);
                                setSkpList(next);
                                onToast(`Penolakan ${item.skpNumber} dibatalkan (kembali ke Pengajuan Toko Baru).`);
                              }}
                            >
                              <RotateCcw size={12} /> Cancel Reject
                            </button>
                          ) : account.role !== "Salesman" || SIGNED_FOR_SALESMAN_STATUSES.has(item.status) ? (
                            <button
                              className="btn-table-action outline"
                              onClick={() => downloadSkpPdf(item)}
                            >
                              <Download size={12} /> PDF
                            </button>
                          ) : item.status === "Draft Salesman" ? (
                            <>
                              <button
                                type="button"
                                className="btn-table-action green"
                                onClick={async () => {
                                  const next = await resubmitAdditionalStoreDraft(item.id, account);
                                  setSkpList(next);
                                  onToast(`Pengajuan toko "${item.store}" dikirim ulang ke FC!`);
                                }}
                                title="Kirim ulang pengajuan toko baru ke FC"
                              >
                                <Send size={12} /> Kirim Lagi
                              </button>
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={() => openEditSkpModal(item)}
                                title="Edit draft pengajuan toko baru"
                              >
                                <Edit2 size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                className="btn-table-action danger"
                                onClick={() => void handleDeleteSkp(item)}
                                title="Hapus draft pengajuan toko baru"
                              >
                                <Trash2 size={12} /> Hapus
                              </button>
                            </>
                          ) : item.status === "Pengajuan Toko Baru" ? (
                            <button
                              type="button"
                              className="btn-table-action amber"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "warning",
                                  title: `Batalkan Kirim Toko "${item.store}"?`,
                                  message: `Pengajuan tambah toko "${item.store}" (${item.city}) akan ditarik ke Draft Salesman agar Anda bisa Edit, Hapus, atau Kirim Lagi nanti.`,
                                  confirmLabel: "Ya, Tarik ke Draft",
                                });
                                if (!ok) return;
                                const next = await withdrawAdditionalStoreToDraft(item.id, account);
                                setSkpList(next);
                                onToast(`Pengajuan toko "${item.store}" ditarik ke Draft Salesman.`);
                              }}
                              title="Tarik pengajuan tambah toko ke Draft sebelum direview FC"
                            >
                              <RotateCcw size={12} /> Batal Kirim
                            </button>
                          ) : (
                            <span className="muted-text" style={{ fontSize: 11 }}>
                              Menunggu TTD TS
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            totalItems={additionalRequests.length}
            currentPage={addPage}
            pageSize={addPageSize}
            onPageChange={setAddPage}
            onPageSizeChange={setAddPageSize}
            itemLabel="pengajuan toko"
          />
        </article>
      )}

      {/* Modal Buat / Upload Excel / Ajukan Toko */}
      {createModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: createMode === "excel" ? 800 : 720 }}>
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
                  {/* Panduan & Contoh Format Kolom Excel */}
                  <div className="excel-guide-box">
                    <div className="excel-guide-head">
                      <div>
                        <strong>Panduan & Contoh Isi File Excel SKP (.xlsx / .csv)</strong>
                        <small>
                          Pastikan baris pertama (header) memakai nama kolom di bawah ini. Nomor SKP dan Mapping Kota ke TS dibuat otomatis.
                        </small>
                      </div>
                      <button
                        type="button"
                        className="btn-sku-quick-add"
                        onClick={() => {
                          downloadSkpExcelTemplate(salesmanOptions);
                          onToast("Template Excel Upload SKP berhasil didownload!");
                        }}
                      >
                        <FileDown size={13} /> Download Template Excel
                      </button>
                    </div>

                    <div className="excel-sample-table-wrap">
                      <table className="excel-sample-table">
                        <thead>
                          <tr>
                            <th>Nama Toko *</th>
                            <th>Kota *</th>
                            <th>Jenis Program *</th>
                            <th>Promo</th>
                            <th>Nomor TA</th>
                            <th>Mekanisme</th>
                            <th>Periode Mulai</th>
                            <th>Periode Selesai</th>
                            <th>Nomor Budget *</th>
                            <th>Nominal Budget *</th>
                            <th>Salesman</th>
                          </tr>
                        </thead>
                        <tbody>
                          {EXCEL_SKP_SAMPLE_ROWS.map((row, idx) => (
                            <tr key={idx}>
                              <td><strong>{row.store}</strong></td>
                              <td>{row.city}</td>
                              <td>{row.programType}</td>
                              <td>{row.promo}</td>
                              <td>{row.taNumber}</td>
                              <td>{row.mechanism}</td>
                              <td>{row.periodStart}</td>
                              <td>{row.periodEnd}</td>
                              <td><code>{row.budgetNumber}</code></td>
                              <td>{row.budgetAmount}</td>
                              <td>{row.salesman}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <ul className="excel-guide-notes">
                      <li>
                        <strong>Kolom Wajib (*):</strong> <code>Nama Toko</code>, <code>Kota</code> (otomatis dipetakan ke TS), <code>Jenis Program</code> (Rafraksi / Promo Fund / Visibility / Rebate), <code>Nomor Budget</code>, dan <code>Nominal Budget</code> (isi angka saja tanpa Rp/titik).
                      </li>
                      <li>
                        <strong>Format Tanggal:</strong> <code>YYYY-MM-DD</code> (contoh: <code>2026-10-01</code>) atau format tanggal Excel standar.
                      </li>
                      <li>
                        <strong>Produk SKU:</strong> Pilih melalui daftar centang Master Data di bawah — SKU yang dicentang otomatis masuk ke semua toko dari file Excel.
                      </li>
                    </ul>
                  </div>

                  <label style={{ marginTop: 10 }}>Upload File Excel (.xlsx / .csv sesuai Template SKP):</label>
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelFileChange} />
                  <div className="input-row-dual" style={{ marginTop: 10 }}>
                    <div className="input-group" style={{ marginBottom: 0 }}>
                      <label>Batas Maksimal Klaim (untuk semua toko Excel):</label>
                      <SearchableSelect
                        value={claimDeadlineMode}
                        onChange={(v) =>
                          setClaimDeadlineMode(v as "limited" | "unlimited")
                        }
                        placeholder="Pilih aturan batas klaim..."
                        options={[
                          {
                            value: "limited",
                            label: "Ada Batas Hari Setelah Selesai",
                          },
                          {
                            value: "unlimited",
                            label: "Tidak Ada Batas Klaim",
                          },
                        ]}
                      />
                    </div>
                    <div className="input-group" style={{ marginBottom: 0 }}>
                      <label>Maks. Hari Klaim:</label>
                      {claimDeadlineMode === "unlimited" ? (
                        <input
                          value="Tidak ada batas waktu klaim"
                          readOnly
                          className="readonly-input"
                        />
                      ) : (
                        <NumberInput
                          min={1}
                          max={365}
                          suffix="hari"
                          value={claimDeadlineDays}
                          onChange={setClaimDeadlineDays}
                        />
                      )}
                    </div>
                  </div>
                  {excelRows.length > 0 && (
                    <div className="excel-preview-box">
                      <strong>{excelRows.length} Toko siap digenerate:</strong>
                      <ul>
                        {excelRows.slice(0, 5).map((r, i) => (
                          <li key={i}>
                            <strong>{r.store}</strong> ({r.city} -&gt; {resolveTsForCity(r.city).tsName}) •{" "}
                            {r.programType} • {r.budgetNumber} • {currency.format(r.budgetAmount)}
                          </li>
                        ))}
                        {excelRows.length > 5 && (
                          <li className="muted-text">...dan {excelRows.length - 5} toko lainnya.</li>
                        )}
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
                      {createMode === "tambah-toko" && account.role === "Salesman" ? (
                        <input
                          value={`${account.name}${account.code ? ` (${account.code})` : ""}`}
                          readOnly
                          className="readonly-input"
                        />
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
                      <RupiahInput
                        value={budgetAmount}
                        onChange={setBudgetAmount}
                        min={0}
                        placeholder="Contoh: 10.000.000"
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

                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Batas Maksimal Klaim:</label>
                      <SearchableSelect
                        value={claimDeadlineMode}
                        onChange={(v) =>
                          setClaimDeadlineMode(v as "limited" | "unlimited")
                        }
                        placeholder="Pilih aturan batas klaim..."
                        options={[
                          {
                            value: "limited",
                            label: "Ada Batas Hari Setelah Selesai",
                          },
                          {
                            value: "unlimited",
                            label: "Tidak Ada Batas Klaim",
                          },
                        ]}
                      />
                    </div>
                    <div className="input-group">
                      <label>Maks. Hari Klaim (setelah periode selesai):</label>
                      {claimDeadlineMode === "unlimited" ? (
                        <input
                          value="Tidak ada batas waktu klaim"
                          readOnly
                          className="readonly-input"
                        />
                      ) : (
                        <NumberInput
                          min={1}
                          max={365}
                          suffix="hari"
                          value={claimDeadlineDays}
                          onChange={setClaimDeadlineDays}
                          required
                        />
                      )}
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

              {/* Multi-Select Master SKUs + Tambah SKU Baru Langsung */}
              <div className="input-group">
                <div className="sku-picker-header-row">
                  <label style={{ margin: 0 }}>
                    Pilih Produk SKU dari Master Data ({selectedSkus.length} dipilih dari {masterSkus.length} SKU):
                  </label>
                  <button
                    type="button"
                    className="btn-sku-quick-add"
                    onClick={() => openQuickSkuModal(skuSearch)}
                  >
                    <Plus size={13} /> Tambah SKU Baru
                  </button>
                </div>

                {selectedSkus.length > 0 && (
                  <div className="sku-selected-chips">
                    {selectedSkus.map((s) => (
                      <span key={s.skuId} className="sku-selected-chip">
                        <span>{s.itemName}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSkus((prev) => prev.filter((p) => p.skuId !== s.skuId))
                          }
                          title={`Hapus pilihan ${s.itemName}`}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <input
                  placeholder="Cari nama produk atau barcode SKU..."
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  style={{ marginBottom: 8 }}
                />
                <div className="sku-picker-box">
                  {filteredSkus.length === 0 ? (
                    <div className="sku-picker-empty">
                      <span>SKU "{skuSearch.trim()}" belum ada di katalog Master Data.</span>
                      <button
                        type="button"
                        className="btn-sku-quick-add"
                        onClick={() => openQuickSkuModal(skuSearch)}
                      >
                        <Plus size={13} /> Tambah "{skuSearch.trim()}" ke Katalog SKU
                      </button>
                    </div>
                  ) : (
                    filteredSkus.map((sku) => {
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
                    })
                  )}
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

      {/* Mini-Modal Tambah SKU Baru ke Master Katalog (tanpa menutup modal SKP) */}
      {quickSkuModalOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 2350 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingQuickSku) {
              setQuickSkuModalOpen(false);
            }
          }}
        >
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>Tambah Produk SKU Baru</h3>
                <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  Otomatis tersimpan ke Master Katalog SKU dan langsung bisa dipilih di form SKP ini.
                </p>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setQuickSkuModalOpen(false)}
                disabled={savingQuickSku}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveQuickSku}>
              <div className="input-group">
                <label>Nama Produk SKU (Wajib):</label>
                <input
                  placeholder="Contoh: PANADOL EXTRA TABLET 100S"
                  value={newSkuName}
                  onChange={(e) => setNewSkuName(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Kode Barcode SKU (Wajib):</label>
                  <input
                    placeholder="Contoh: 8992695110206"
                    value={newSkuBarcode}
                    onChange={(e) => setNewSkuBarcode(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Brand (Opsional):</label>
                  <input
                    placeholder="Otomatis dari kata pertama"
                    value={newSkuBrand}
                    onChange={(e) => setNewSkuBrand(e.target.value)}
                  />
                </div>
              </div>

              <label className="sku-quick-checkbox">
                <input
                  type="checkbox"
                  checked={autoSelectNewSku}
                  onChange={(e) => setAutoSelectNewSku(e.target.checked)}
                />
                <span>Langsung pilih (centang) produk SKU ini di form SKP</span>
              </label>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setQuickSkuModalOpen(false)}
                  disabled={savingQuickSku}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action" disabled={savingQuickSku}>
                  <Plus size={14} /> {savingQuickSku ? "Menyimpan..." : "Simpan ke Katalog SKU"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detail SKP & Download PDF */}
      {detailTarget && (() => {
        const typeTone = getProgramTypeTone(detailTarget.programType);
        const totalDays = calcPeriodDays(detailTarget.periodStart, detailTarget.periodEnd);
        const detailLc = getSkpPeriodLifecycle(detailTarget);
        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDetailTarget(null);
            }}
          >
            <div className="modal-card skp-detail-modal">
              {/* Top Header */}
              <div className="skp-detail-hero">
                <div className="skp-detail-hero-top">
                  <div className="skp-detail-badges">
                    <span
                      className="skp-type-pill"
                      style={{
                        background: typeTone.bg,
                        color: typeTone.color,
                        borderColor: typeTone.border,
                      }}
                    >
                      <Tag size={12} /> {detailTarget.programType}
                    </span>
                    <StatusBadge status={detailLc.displayStatus} />
                    {detailLc.needsClaimAlert && (
                      <span className="skp-segera-klaim-tag">Segera Klaim</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="close-btn"
                    onClick={() => setDetailTarget(null)}
                    aria-label="Tutup detail SKP"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="skp-detail-title-row">
                  <div className="skp-detail-store-icon">
                    <Store size={20} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <h3 className="skp-detail-store-name">{detailTarget.store}</h3>
                    <div className="skp-detail-meta-line">
                      <span className="skp-code-chip">{detailTarget.skpNumber}</span>
                      <span className="skp-meta-dot">•</span>
                      <span className="skp-meta-loc">
                        <MapPin size={12} /> {detailTarget.city}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Scrollable Body — tidak pernah memotong isi */}
              <div className="skp-detail-scroll-body">
                {/* 3 KPI Highlight Cards */}
              <div className="skp-detail-kpi-strip">
                <div className="skp-detail-kpi-card accent-blue">
                  <div className="skp-detail-kpi-label">
                    <Banknote size={13} /> Nominal Budget
                  </div>
                  <strong className="skp-detail-kpi-value">
                    {currency.format(detailTarget.budgetAmount)}
                  </strong>
                  <span className="skp-detail-kpi-sub">
                    No. Budget: {detailTarget.budgetNumber || "-"}
                  </span>
                </div>

                <div className="skp-detail-kpi-card">
                  <div className="skp-detail-kpi-label">
                    <Calendar size={13} /> Periode Program
                  </div>
                  <strong className="skp-detail-kpi-value compact">
                    {formatIndoDate(detailTarget.periodStart)} - {formatIndoDate(detailTarget.periodEnd)}
                  </strong>
                  <span className={`skp-period-pill ${detailLc.badgeTone}`} style={{ marginTop: 3, width: "fit-content" }}>
                    <Clock size={10} /> {detailLc.countdownLabel}
                  </span>
                  <span className="skp-detail-kpi-sub">
                    {totalDays > 0 ? `Durasi ${totalDays} hari kalender` : "Periode aktif"}
                  </span>
                </div>

                <div className="skp-detail-kpi-card">
                  <div className="skp-detail-kpi-label">
                    <FileText size={13} /> Status Klaim
                  </div>
                  <strong className={`skp-detail-kpi-value compact ${detailLc.needsClaimAlert ? "skp-claim-urgent-text" : ""}`}>
                    {detailTarget.claimStatus === "Sudah"
                      ? "Sudah Klaim"
                      : detailLc.isClaimExpired
                      ? "Batas Klaim Habis"
                      : detailLc.needsClaimAlert
                      ? "Belum (Segera Klaim)"
                      : "Belum Klaim"}
                  </strong>
                  <span className="skp-detail-kpi-sub">
                    {detailTarget.claimAmount
                      ? `Realisasi: ${currency.format(detailTarget.claimAmount)}`
                      : detailLc.isClaimExpired
                      ? `Lewat batas ${detailLc.claimDeadlineDays} hari setelah selesai`
                      : detailLc.needsClaimAlert
                      ? detailLc.hasClaimDeadline
                        ? `Batas klaim: maks. ${detailLc.claimDeadlineDays} hari setelah selesai`
                        : "Tanpa batas waktu klaim"
                      : detailTarget.status === "Program Jalan" && !detailLc.isEnded
                      ? `Dibuka setelah ${formatIndoDate(detailTarget.periodEnd)} (${
                          detailLc.hasClaimDeadline
                            ? `maks. ${detailLc.claimDeadlineDays} hr`
                            : "tanpa batas"
                        })`
                      : detailLc.hasClaimDeadline
                      ? `Aturan batas klaim: ${detailLc.claimDeadlineDays} hari`
                      : "Aturan klaim: Tanpa batas waktu"}
                  </span>
                </div>
              </div>

              {/* Structured Info Grid */}
              <div className="skp-detail-info-grid">
                <div className="skp-detail-info-cell">
                  <span className="skp-info-label">
                    <Tag size={12} /> Judul Promo / Program
                  </span>
                  <strong>{detailTarget.program || "-"}</strong>
                </div>
                <div className="skp-detail-info-cell">
                  <span className="skp-info-label">
                    <FileText size={12} /> Nomor TA
                  </span>
                  <strong>{detailTarget.taNumber || "-"}</strong>
                </div>
                <div className="skp-detail-info-cell">
                  <span className="skp-info-label">
                    <UserCheck size={12} /> TS Penanggungjawab
                  </span>
                  <strong>{detailTarget.ts || "-"}</strong>
                  {detailTarget.tsSignature && (
                    <small className="skp-signed-chip">
                      <Check size={11} /> TTD: {detailTarget.tsSignature}
                      {detailTarget.tsSignedAt ? ` (${formatIndoDate(detailTarget.tsSignedAt)})` : ""}
                    </small>
                  )}
                </div>
                <div className="skp-detail-info-cell">
                  <span className="skp-info-label">
                    <User size={12} /> Salesman PIC
                  </span>
                  <strong>{detailTarget.salesman || "-"}</strong>
                </div>
              </div>

              {/* Mekanisme Box */}
              <div className="skp-detail-section-box">
                <div className="skp-detail-section-head">
                  <span className="skp-detail-section-title">Mekanisme Program</span>
                </div>
                <p className="skp-detail-mechanism-text">
                  {detailTarget.mechanism?.trim()
                    ? detailTarget.mechanism
                    : "Belum ada catatan mekanisme program."}
                </p>
              </div>

              {/* Produk SKU Table */}
              <div className="skp-detail-section-box">
                <div className="skp-detail-section-head">
                  <span className="skp-detail-section-title">
                    <Package size={14} /> Daftar Produk SKU
                  </span>
                  <span className="skp-sku-count-pill">
                    {detailTarget.selectedSkus.length} Produk
                  </span>
                </div>

                {detailTarget.selectedSkus.length > 0 ? (
                  <div className="skp-detail-sku-list">
                    {detailTarget.selectedSkus.map((s, idx) => (
                      <div key={s.skuId} className="skp-detail-sku-row">
                        <span className="skp-sku-index">{idx + 1}</span>
                        <span className="skp-sku-name">{s.itemName}</span>
                        <code className="skp-sku-barcode">{s.barcode}</code>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="skp-detail-empty-note">Belum ada produk SKU yang dipilih.</div>
                )}
              </div>

              {/* File SKP yang Sudah Ditandatangani Toko (Upload Salesman -> Review FC) */}
              {detailTarget.storeSignedFiles && detailTarget.storeSignedFiles.length > 0 && (
                <div
                  className="skp-detail-section"
                  style={{
                    background: "#f8fbff",
                    border: "1px solid #bfdbfe",
                    borderRadius: 12,
                    padding: "12px 14px",
                  }}
                >
                  <div className="skp-detail-section-head" style={{ marginBottom: 8 }}>
                    <span className="skp-detail-section-title">
                      <FileText size={14} /> File SKP Sudah TTD Toko ({detailTarget.storeSignedFiles.length} file)
                    </span>
                    {detailTarget.storeSignedApprovedAt ? (
                      <span className="skp-sku-count-pill" style={{ background: "#dcfce7", color: "#15803d" }}>
                        Disetujui FC ({detailTarget.storeSignedApprovedBy || "FC"})
                      </span>
                    ) : (
                      <span className="skp-sku-count-pill" style={{ background: "#fef3c7", color: "#b45309" }}>
                        Menunggu Review FC
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {detailTarget.storeSignedFiles.map((f, idx) => (
                      <div
                        key={f.id || idx}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "7px 10px",
                          background: "#ffffff",
                          borderRadius: 8,
                          border: "1px solid #e2e8f0",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: 12.5, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {idx + 1}. {f.name}
                          </strong>
                          {f.uploadedAt && (
                            <small className="muted-text">
                              Diupload {new Date(f.uploadedAt).toLocaleString("id-ID")}
                            </small>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn-table-action outline"
                          onClick={async () => {
                            const verified = await resolveVerifiedMediaUrl(f.key || f.dataUrl, f.name);
                            const targetUrl = verified?.url || f.dataUrl || (await getMediaLocally(f.key));
                            if (!targetUrl) {
                              await appAlert({
                                tone: "warning",
                                title: "File Tidak Ditemukan",
                                message: "File SKP TTD Toko tidak ditemukan di R2 maupun penyimpanan lokal.",
                              });
                              return;
                            }
                            window.open(targetUrl, "_blank", "noopener,noreferrer");
                          }}
                        >
                          <ExternalLink size={12} /> Buka File
                        </button>
                      </div>
                    ))}
                  </div>
                  {isFcOrAdmin && detailTarget.status === "Menunggu Review TTD Toko" && (
                    <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn-table-action danger"
                        onClick={() => {
                          setRevisionModalTarget({
                            doc: detailTarget,
                            direction: "fc_to_salesman_store_sign",
                          });
                          setRevisionNoteInput("");
                        }}
                      >
                        <RotateCcw size={12} /> Revisi TTD Toko
                      </button>
                      <button
                        type="button"
                        className="btn-table-action green"
                        onClick={async () => {
                          const next = await reviewStoreSignedSkpAsFc(detailTarget.id, account, true);
                          setSkpList(next);
                          onToast(`File SKP TTD Toko ${detailTarget.skpNumber} disetujui FC!`);
                        }}
                      >
                        <Check size={12} /> ACC TTD Toko
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Alasan Tidak Jalan */}
              {detailTarget.notRunningReason && (
                <div className="skp-detail-alert-box">
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>Alasan Program Tidak Jalan</strong>
                    <p>{detailTarget.notRunningReason}</p>
                  </div>
                </div>
              )}

              {/* Lampiran Bukti SKP dari Salesman (Multi-File + Sebelum vs Sesudah Revisi) */}
              {(getDocProofFiles(detailTarget).length > 0 ||
                getBeforeProofFiles(detailTarget).length > 0) && (() => {
                const afterFiles = getDocProofFiles(detailTarget);
                const beforeFiles = getBeforeProofFiles(detailTarget);
                const hasBeforeAfter = beforeFiles.length > 0;

                const renderSinglePreview = (
                  items: Array<{ file: SkpProofFile; resolvedUrl: string | null; blobUrl: string | null }>,
                  rawList: SkpProofFile[],
                  idxVal: number,
                  setIdxVal: (n: number) => void,
                  compact = false
                ) => {
                  const safeIdx = Math.min(idxVal, Math.max(0, rawList.length - 1));
                  const activeItem = items[safeIdx];
                  const activeFile = activeItem?.file || rawList[safeIdx];
                  const resolved = activeItem?.resolvedUrl || null;
                  const blobUrl = activeItem?.blobUrl || null;
                  const isImage = Boolean(resolved && resolved.startsWith("data:image/"));
                  const isPdf = Boolean(
                    (resolved && resolved.startsWith("data:application/pdf")) ||
                      (activeFile?.name || "").toLowerCase().endsWith(".pdf")
                  );
                  const openInTab = () => {
                    const targetUrl = blobUrl || resolved;
                    if (targetUrl) window.open(targetUrl, "_blank", "noopener,noreferrer");
                  };

                  return (
                    <div className="skp-proof-viewer-body">
                      <div className="skp-proof-subbar">
                        <small className="skp-proof-filename" title={activeFile?.name}>
                          {activeFile?.name || "Tidak ada file"}
                        </small>
                        {resolved && (
                          <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={openInTab}
                            >
                              <ExternalLink size={12} /> Buka
                            </button>
                            <button
                              type="button"
                              className="btn-table-action"
                              onClick={() =>
                                downloadDataUrlFile(
                                  resolved,
                                  activeFile?.name ||
                                    `${detailTarget.skpNumber}_Bukti.${isPdf ? "pdf" : "jpg"}`
                                )
                              }
                            >
                              <Download size={12} /> Unduh
                            </button>
                          </div>
                        )}
                      </div>

                      {rawList.length > 1 && (
                        <div className="skp-proof-tabs-row">
                          {rawList.map((f, idx) => (
                            <button
                              key={f.id || idx}
                              type="button"
                              className={`skp-proof-tab-btn ${idx === safeIdx ? "active" : ""}`}
                              onClick={() => setIdxVal(idx)}
                              title={f.name}
                            >
                              <span>{idx + 1}.</span> {f.name}
                            </button>
                          ))}
                        </div>
                      )}

                      {detailProofLoading ? (
                        <div className="skp-detail-empty-note">Memuat pratinjau lampiran bukti...</div>
                      ) : rawList.length === 0 ? (
                        <div className="skp-detail-empty-note">Tidak ada file pada versi ini.</div>
                      ) : resolved ? (
                        isImage ? (
                          <img
                            src={resolved}
                            alt={activeFile?.name || "Bukti SKP"}
                            className={`skp-detail-proof-img ${compact ? "compact" : ""}`}
                            onClick={openInTab}
                            title="Klik untuk membuka gambar ukuran penuh"
                            style={{ cursor: "zoom-in" }}
                          />
                        ) : isPdf && blobUrl ? (
                          <iframe
                            src={blobUrl}
                            title={activeFile?.name || "Pratinjau PDF Bukti SKP"}
                            className={`skp-detail-proof-pdf ${compact ? "compact" : ""}`}
                          />
                        ) : (
                          <div className="skp-detail-proof-fallback">
                            File siap dibuka atau diunduh melalui tombol di atas.
                          </div>
                        )
                      ) : (
                        <div className="skp-detail-proof-missing">
                          File sebelumnya hanya tersimpan lokal di browser pengunggah (sebelum sinkronisasi cloud).
                        </div>
                      )}
                    </div>
                  );
                };

                return (
                  <div className="skp-detail-proof-box">
                    <div className="skp-detail-proof-head">
                      <div>
                        <strong>
                          <Paperclip size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                          Lampiran Bukti SKP dari Salesman
                        </strong>
                        <small>
                          {hasBeforeAfter
                            ? `Terbaru: ${afterFiles.length} file • Sebelum Revisi: ${beforeFiles.length} file`
                            : `${afterFiles.length} file terlampir`}
                        </small>
                      </div>

                      {hasBeforeAfter && (
                        <div className="skp-ba-toggle-group">
                          <button
                            type="button"
                            className={`skp-ba-toggle-btn ${detailProofViewMode === "after" ? "active" : ""}`}
                            onClick={() => setDetailProofViewMode("after")}
                          >
                            Sesudah ({afterFiles.length})
                          </button>
                          <button
                            type="button"
                            className={`skp-ba-toggle-btn ${detailProofViewMode === "before" ? "active" : ""}`}
                            onClick={() => setDetailProofViewMode("before")}
                          >
                            Sebelum ({beforeFiles.length})
                          </button>
                          <button
                            type="button"
                            className={`skp-ba-toggle-btn ${detailProofViewMode === "compare" ? "active" : ""}`}
                            onClick={() => setDetailProofViewMode("compare")}
                          >
                            Bandingkan
                          </button>
                        </div>
                      )}
                    </div>

                    {detailProofViewMode === "compare" && hasBeforeAfter ? (
                      <div className="skp-ba-compare-grid">
                        <div className="skp-ba-col before">
                          <div className="skp-ba-col-label before">
                            Sebelum Revisi ({beforeFiles.length})
                          </div>
                          {renderSinglePreview(
                            detailBeforeProofItems,
                            beforeFiles,
                            activeBeforeProofIdx,
                            setActiveBeforeProofIdx,
                            true
                          )}
                        </div>
                        <div className="skp-ba-col after">
                          <div className="skp-ba-col-label after">
                            Sesudah Revisi ({afterFiles.length})
                          </div>
                          {renderSinglePreview(
                            detailProofItems,
                            afterFiles,
                            activeDetailProofIdx,
                            setActiveDetailProofIdx,
                            true
                          )}
                        </div>
                      </div>
                    ) : detailProofViewMode === "before" && hasBeforeAfter ? (
                      renderSinglePreview(
                        detailBeforeProofItems,
                        beforeFiles,
                        activeBeforeProofIdx,
                        setActiveBeforeProofIdx,
                        false
                      )
                    ) : (
                      renderSinglePreview(
                        detailProofItems,
                        afterFiles,
                        activeDetailProofIdx,
                        setActiveDetailProofIdx,
                        false
                      )
                    )}
                  </div>
                );
              })()}

              {/* Riwayat Revisi SKP */}
              <div className="skp-detail-section-box">
                <div className="skp-detail-section-head">
                  <span className="skp-detail-section-title">
                    <History size={14} /> Riwayat Revisi & Catatan
                  </span>
                  <span className="skp-sku-count-pill">
                    {detailTarget.revisionHistory?.length || 0} Catatan
                  </span>
                </div>

                {detailTarget.revisionHistory && detailTarget.revisionHistory.length > 0 ? (
                  <div className="skp-revision-timeline">
                    {[...detailTarget.revisionHistory].reverse().map((rev, idx, arr) => {
                      const isReturn =
                        rev.stage === "TS_TO_FC" || rev.stage === "FC_TO_SALESMAN";
                      const findArchivedOrCurrentFile = (ref: { id: string; key: string; name: string }): SkpProofFile => {
                        const allPool = [
                          ...getDocProofFiles(detailTarget),
                          ...(detailTarget.archivedProofFiles || []),
                        ];
                        return (
                          allPool.find((f) => f.key === ref.key || f.id === ref.id) || {
                            id: ref.id,
                            key: ref.key,
                            name: ref.name,
                          }
                        );
                      };
                      return (
                        <div
                          key={rev.id}
                          className={`skp-revision-item ${isReturn ? "return" : "resubmit"}`}
                        >
                          <div className="skp-revision-item-top">
                            <span className={`skp-revision-stage-pill ${isReturn ? "return" : "resubmit"}`}>
                              #{arr.length - idx} • {rev.stageLabel}
                            </span>
                            <span className="skp-revision-time">{formatIndoDateTime(rev.at)}</span>
                          </div>
                          <div className="skp-revision-actor">
                            Oleh: <strong>{rev.actorName}</strong> ({rev.actorRole})
                            {rev.fromStatus && rev.toStatus ? (
                              <span className="muted-text">
                                {" "}• {rev.fromStatus} -&gt; {rev.toStatus}
                              </span>
                            ) : null}
                          </div>
                          <p className="skp-revision-note">{rev.note}</p>

                          {/* Perbandingan Sebelum -> Sesudah Data SKP (Revisi TS -> FC) */}
                          {rev.fieldChanges && rev.fieldChanges.length > 0 && (
                            <div className="skp-rev-diff-box">
                              <div className="skp-rev-diff-title">Perubahan Data (Sebelum -&gt; Sesudah)</div>
                              {rev.fieldChanges.map((chg, cIdx) => (
                                <div key={cIdx} className="skp-rev-diff-row">
                                  <span className="skp-rev-diff-field">{chg.field}</span>
                                  <div className="skp-rev-diff-vals">
                                    <span className="skp-diff-before">{chg.before}</span>
                                    <span className="skp-diff-arrow">-&gt;</span>
                                    <span className="skp-diff-after">{chg.after}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Perbandingan Sebelum -> Sesudah File Lampiran (Revisi FC -> Salesman) */}
                          {rev.stage === "SALESMAN_RESUBMIT" &&
                            ((rev.beforeFiles && rev.beforeFiles.length > 0) ||
                              (rev.afterFiles && rev.afterFiles.length > 0)) && (
                              <div className="skp-rev-files-compare">
                                <div className="skp-rev-files-col before">
                                  <span className="skp-rev-files-heading before">
                                    Sebelum ({rev.beforeFiles?.length || 0})
                                  </span>
                                  {rev.beforeFiles && rev.beforeFiles.length > 0 ? (
                                    rev.beforeFiles.map((bf, bIdx) => (
                                      <button
                                        key={bf.id || bIdx}
                                        type="button"
                                        className="skp-rev-file-chip"
                                        onClick={() =>
                                          void openProofFilePreview(findArchivedOrCurrentFile(bf))
                                        }
                                        title={`Lihat file sebelum revisi: ${bf.name}`}
                                      >
                                        <Paperclip size={11} />
                                        <span>{bf.name}</span>
                                        <ExternalLink size={10} />
                                      </button>
                                    ))
                                  ) : (
                                    <small className="muted-text">Tidak ada lampiran</small>
                                  )}
                                </div>
                                <div className="skp-rev-files-col after">
                                  <span className="skp-rev-files-heading after">
                                    Sesudah ({rev.afterFiles?.length || 0})
                                  </span>
                                  {rev.afterFiles && rev.afterFiles.length > 0 ? (
                                    rev.afterFiles.map((af, aIdx) => (
                                      <button
                                        key={af.id || aIdx}
                                        type="button"
                                        className="skp-rev-file-chip after"
                                        onClick={() =>
                                          void openProofFilePreview(findArchivedOrCurrentFile(af))
                                        }
                                        title={`Lihat file sesudah revisi: ${af.name}`}
                                      >
                                        <Paperclip size={11} />
                                        <span>{af.name}</span>
                                        <ExternalLink size={10} />
                                      </button>
                                    ))
                                  ) : (
                                    <small className="muted-text">Tidak ada lampiran</small>
                                  )}
                                </div>
                              </div>
                            )}

                          {/* Lampiran yang direview saat FC meminta revisi */}
                          {rev.stage === "FC_TO_SALESMAN" &&
                            rev.beforeFiles &&
                            rev.beforeFiles.length > 0 && (
                              <div className="skp-rev-reviewed-row">
                                <small className="muted-text">File saat direview FC:</small>
                                {rev.beforeFiles.map((bf, bIdx) => (
                                  <button
                                    key={bf.id || bIdx}
                                    type="button"
                                    className="skp-rev-file-chip"
                                    onClick={() =>
                                      void openProofFilePreview(findArchivedOrCurrentFile(bf))
                                    }
                                    title={`Buka ${bf.name}`}
                                  >
                                    <Paperclip size={11} />
                                    <span>{bf.name}</span>
                                    <ExternalLink size={10} />
                                  </button>
                                ))}
                              </div>
                            )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="skp-detail-empty-note">
                    Belum ada riwayat revisi pada dokumen SKP ini.
                  </div>
                )}
              </div>
              </div>

              {/* Footer */}
              <div className="modal-foot skp-detail-footer">
                <div>
                  {isFcOrAdmin && (
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() => {
                        const target = detailTarget;
                        setDetailTarget(null);
                        openEditSkpModal(target);
                      }}
                    >
                      <Edit2 size={14} /> Edit SKP
                    </button>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setDetailTarget(null)}
                  >
                    Tutup
                  </button>
                  {(account.role !== "Salesman" ||
                    SIGNED_FOR_SALESMAN_STATUSES.has(detailTarget.status)) && (
                    <button
                      type="button"
                      className="btn-primary-action"
                      onClick={() => {
                        downloadSkpPdf(detailTarget);
                        onToast(`PDF ${detailTarget.skpNumber} didownload!`);
                      }}
                    >
                      <Download size={14} /> Download SKP PDF
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal TTD Digital TS (Dengan opsi langsung Upload / Gambar TTD di modal!) */}
      {tsSignTarget && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 560 }}>
            <div className="modal-head">
              <h3>Tanda Tangan Digital TS</h3>
              <button className="close-btn" onClick={() => setTsSignTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="muted-text" style={{ marginBottom: 12 }}>
              Menandatangani SKP <strong>{tsSignTarget.skpNumber}</strong> untuk toko{" "}
              <strong>{tsSignTarget.store}</strong> atas nama <strong>{account.name}</strong>.
              Setelah ditandatangani, SKP otomatis terkirim ke akun Salesman (
              {tsSignTarget.salesman}) untuk dimintakan TTD Toko.
            </p>

            <InlineSignaturePicker
              account={account}
              label="Gambar Tanda Tangan TS (Otomatis Terpasang di PDF SKP)"
              helperText="Anda bisa langsung Upload file TTD (PNG/JPG) atau Gambar TTD di bawah ini."
              onToast={onToast}
            />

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
                  await fetchUserSignatures();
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

      {/* Modal Salesman Upload File SKP Sudah TTD Toko (Tahap sebelum Review FC & Lapor Jalan/Tidak Jalan) */}
      {storeSignTarget && (() => {
        const revHist = storeSignTarget.revisionHistory || [];
        const lastRev = revHist[revHist.length - 1];
        const isRespondingStoreRev = Boolean(
          lastRev && lastRev.stage === "FC_TO_SALESMAN_STORE_SIGN"
        );
        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submittingStoreSign) {
                setStoreSignTarget(null);
              }
            }}
          >
            <div className="modal-card" style={{ maxWidth: 560 }}>
              <div className="modal-head">
                <div>
                  <h3 style={{ margin: 0 }}>Upload File SKP Sudah TTD Toko</h3>
                  <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                    {storeSignTarget.skpNumber} • {storeSignTarget.store} ({storeSignTarget.city})
                  </p>
                </div>
                <button
                  type="button"
                  className="close-btn"
                  disabled={submittingStoreSign}
                  onClick={() => setStoreSignTarget(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitStoreSign}>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    fontSize: 12,
                    color: "#1e3a8a",
                    marginBottom: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    Unduh PDF SKP bertanda tangan TS, mintakan <strong>TTD Toko</strong>, lalu upload
                    hasilnya di sini untuk direview FC sebelum lapor Jalan / Tidak Jalan.
                  </span>
                  <button
                    type="button"
                    className="btn-table-action primary"
                    onClick={() => {
                      downloadSkpPdf(storeSignTarget);
                      onToast(`PDF SKP ${storeSignTarget.skpNumber} (TTD TS) berhasil diunduh.`);
                    }}
                  >
                    <Download size={12} /> Unduh PDF SKP
                  </button>
                </div>

                {isRespondingStoreRev && lastRev && (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "#fef2f2",
                      border: "1px solid #fecaca",
                      fontSize: 12,
                      color: "#991b1b",
                      marginBottom: 12,
                    }}
                  >
                    <strong>Catatan Revisi dari FC ({lastRev.actorName}):</strong>
                    <div style={{ marginTop: 4 }}>{lastRev.note}</div>
                  </div>
                )}

                <div className="input-group">
                  <label>Upload File SKP Bertanda Tangan Toko (Foto JPG/PNG atau PDF, bisa lebih dari 1):</label>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    multiple
                    onChange={(e) => void handleStoreSignFilePick(e)}
                  />
                  {uploadingStoreSign && (
                    <small className="muted-text">Mengunggah file ke server...</small>
                  )}
                </div>

                {storeSignFiles.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
                    {storeSignFiles.map((f, idx) => (
                      <div
                        key={f.id || idx}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "7px 10px",
                          borderRadius: 8,
                          border: "1px solid #e2e8f0",
                          background: "#f8fafc",
                        }}
                      >
                        <span style={{ fontSize: 12.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {idx + 1}. {f.name}
                        </span>
                        <button
                          type="button"
                          className="btn-table-action danger"
                          onClick={() =>
                            setStoreSignFiles((prev) => prev.filter((item) => item.id !== f.id))
                          }
                        >
                          <Trash2 size={12} /> Hapus
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {isRespondingStoreRev && (
                  <div className="input-group">
                    <label>Tanggapan / Keterangan Revisi ke FC (Wajib):</label>
                    <textarea
                      rows={3}
                      placeholder="Contoh: Sudah saya scan ulang file SKP TTD toko dengan jelas dan stempel toko terlihat."
                      value={storeSignRevResponse}
                      onChange={(e) => setStoreSignRevResponse(e.target.value)}
                      required
                    />
                  </div>
                )}

                <div className="modal-foot">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={submittingStoreSign}
                    onClick={() => setStoreSignTarget(null)}
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="btn-primary-action"
                    disabled={submittingStoreSign || uploadingStoreSign || storeSignFiles.length === 0}
                  >
                    <Send size={14} />{" "}
                    {submittingStoreSign ? "Mengirim..." : "Kirim ke FC untuk Review"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Modal Catatan Revisi (TS -> FC atau FC -> Salesman) */}
      {revisionModalTarget && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submittingRevision) {
              setRevisionModalTarget(null);
            }
          }}
        >
          <div className="modal-card" style={{ maxWidth: 520 }}>
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  {revisionModalTarget.direction === "ts_to_fc"
                    ? "Kirim Revisi SKP ke FC"
                    : revisionModalTarget.direction === "fc_to_salesman_store_sign"
                    ? "Kirim Revisi File SKP TTD Toko ke Salesman"
                    : "Kirim Revisi Laporan ke Salesman"}
                </h3>
                <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  {revisionModalTarget.doc.skpNumber} • {revisionModalTarget.doc.store} ({revisionModalTarget.doc.city})
                </p>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setRevisionModalTarget(null)}
                disabled={submittingRevision}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitRevision}>
              <div className="skp-revision-modal-info">
                {revisionModalTarget.direction === "ts_to_fc"
                  ? "Dokumen SKP akan dikembalikan ke FC dengan status \"Revisi dari TS\". Catatan ini akan tersimpan permanen di Riwayat Revisi dokumen SKP."
                  : revisionModalTarget.direction === "fc_to_salesman_store_sign"
                  ? "File SKP bertanda tangan toko akan dikembalikan ke Salesman untuk diperbaiki dan diupload ulang sebelum bisa lanjut ke laporan Jalan / Tidak Jalan."
                  : "Laporan pelaksanaan akan dikembalikan ke Salesman agar diperbaiki dan dikirim ulang. Catatan ini akan tersimpan di Riwayat Revisi dokumen SKP."}
              </div>

              <div className="input-group">
                <label>Catatan Revisi (Wajib):</label>
                <textarea
                  rows={4}
                  placeholder={
                    revisionModalTarget.direction === "ts_to_fc"
                      ? "Contoh: Nominal budget tidak sesuai memo, mohon ubah ke Rp 7.500.000 dan tambahkan SKU Panadol Extra."
                      : "Contoh: Foto bukti SKP TTD kurang jelas / terpotong, mohon upload ulang dengan pencahayaan lebih jelas."
                  }
                  value={revisionNoteInput}
                  onChange={(e) => setRevisionNoteInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setRevisionModalTarget(null)}
                  disabled={submittingRevision}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action danger"
                  disabled={submittingRevision}
                >
                  <RotateCcw size={14} />{" "}
                  {submittingRevision ? "Mengirim..." : "Kirim Catatan Revisi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Salesman Lapor Jalan / Tidak Jalan (Multi-File + Tanggapan Revisi FC) */}
      {reportTarget && (() => {
        const revHistory = reportTarget.doc.revisionHistory || [];
        const latestRev = revHistory[revHistory.length - 1];
        const isRespondingToFcRevision = Boolean(
          latestRev && latestRev.stage === "FC_TO_SALESMAN"
        );
        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submittingReport) {
                setReportTarget(null);
              }
            }}
          >
            <div className="modal-card" style={{ maxWidth: 580 }}>
              <div className="modal-head">
                <div>
                  <h3 style={{ margin: 0 }}>
                    {reportTarget.mode === "running"
                      ? isRespondingToFcRevision
                        ? "Kirim Ulang Laporan Program Jalan"
                        : "Lapor Program Jalan"
                      : isRespondingToFcRevision
                      ? "Kirim Ulang Laporan Program Tidak Jalan"
                      : "Lapor Program Tidak Jalan"}
                  </h3>
                  <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                    {reportTarget.doc.skpNumber} • {reportTarget.doc.store} ({reportTarget.doc.city})
                  </p>
                </div>
                <button
                  type="button"
                  className="close-btn"
                  onClick={() => setReportTarget(null)}
                  disabled={submittingReport}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Banner Catatan Revisi dari FC jika dikembalikan untuk revisi */}
              {isRespondingToFcRevision && latestRev && (
                <div className="skp-fc-rev-banner">
                  <div className="skp-fc-rev-banner-head">
                    <AlertTriangle size={15} />
                    <strong>Catatan Revisi dari FC ({latestRev.actorName})</strong>
                    <span>{formatIndoDateTime(latestRev.at)}</span>
                  </div>
                  <p className="skp-fc-rev-banner-note">"{latestRev.note}"</p>
                  <small>
                    Anda dapat melihat atau menghapus file sebelumnya di bawah, menambah file baru, atau tetap memakai file lama jika dokumen sebenarnya sudah benar.
                  </small>
                </div>
              )}

              {/* Upload Multiple File Bukti + Daftar File Terlampir */}
              <div className="input-group">
                <label>
                  Lampiran File SKP / Bukti ({reportProofFiles.length} file terpilih - bisa pilih lebih dari 1, Foto / PDF maks. 6 MB per file):
                </label>
                <label className="skp-multi-upload-dropzone">
                  <Upload size={16} />
                  <span>
                    <strong>Klik untuk pilih / tambah file</strong> (bisa pilih beberapa Foto atau PDF sekaligus)
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf"
                    onChange={handleProofUpload}
                    style={{ display: "none" }}
                  />
                </label>

                {reportProofFiles.length > 0 && (
                  <div className="skp-report-file-list">
                    {reportProofFiles.map((f, idx) => {
                      const isImg = Boolean(f.dataUrl && f.dataUrl.startsWith("data:image/"));
                      return (
                        <div key={f.id || idx} className="skp-report-file-row">
                          <div className="skp-report-file-thumb">
                            {isImg && f.dataUrl ? (
                              <img src={f.dataUrl} alt={f.name} />
                            ) : (
                              <FileText size={18} />
                            )}
                          </div>
                          <div className="skp-report-file-info">
                            <strong title={f.name}>{f.name}</strong>
                            <span
                              className={`skp-file-origin-tag ${
                                f.isExisting ? "existing" : "new"
                              }`}
                            >
                              {f.isExisting ? "File Sebelumnya" : "File Baru"}
                            </span>
                          </div>
                          <div className="skp-report-file-actions">
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => void openProofFilePreview(f)}
                              title="Lihat isi file di tab baru"
                            >
                              <ExternalLink size={12} /> Lihat
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={() => handleRemoveReportProofFile(f.id)}
                              title="Hapus file ini dari daftar lampiran"
                            >
                              <Trash2 size={12} /> Hapus
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {reportTarget.mode === "not_running" && (
                <div className="input-group">
                  <label>Alasan Program Tidak Jalan (Wajib):</label>
                  <textarea
                    rows={3}
                    placeholder="Contoh: Toko menolak display karena keterbatasan ruang gondola..."
                    value={notRunningReason}
                    onChange={(e) => setNotRunningReason(e.target.value)}
                    required
                  />
                </div>
              )}

              {isRespondingToFcRevision && (
                <div className="input-group">
                  <label>Tanggapan / Alasan Balasan Revisi ke FC (Wajib):</label>
                  <textarea
                    rows={3}
                    placeholder="Contoh: File sudah diganti dengan versi terbaru / Dokumen lama sebenarnya sudah benar sesuai TTD toko, mohon dicek kembali..."
                    value={revisionResponseInput}
                    onChange={(e) => setRevisionResponseInput(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setReportTarget(null)}
                  disabled={submittingReport}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className={`btn-primary-action ${reportTarget.mode === "not_running" ? "danger" : ""}`}
                  onClick={() => void handleSubmitReport()}
                  disabled={submittingReport}
                >
                  {submittingReport
                    ? "Mengirim..."
                    : isRespondingToFcRevision
                    ? "Kirim Ulang & Tanggapan ke FC"
                    : "Kirim ke FC untuk Verifikasi"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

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
                <RupiahInput
                  allowEmpty
                  placeholder="Kosongkan jika belum ada nominal final"
                  value={claimAmount ? Number(claimAmount) : null}
                  onChange={() => undefined}
                  onChangeNullable={(val) => setClaimAmount(val !== null ? String(val) : "")}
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
