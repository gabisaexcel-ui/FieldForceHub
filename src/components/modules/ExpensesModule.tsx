import { appAlert, appConfirm, appPrompt } from "../AppDialog";
import {
  AlertTriangle,
  Archive,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  User,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import {
  bulkDeleteExpenseClaims,
  bulkRevertExpenseStatus,
  cancelExpenseClaim,
  compareExpenseChronological,
  fetchExpenses,
  fetchMonthlyCashAdvanceMap,
  formatExpensePeriodLabel,
  getCashAdvanceForMonth,
  getDefaultRefundBankInfo,
  isExpenseStatusCountedInBalance,
  markExpenseDisbursed,
  normalizeExpenseType,
  processMonthlyExpenses,
  rejectDisbursedWithRefund,
  resubmitExpenseDraft,
  revertExpenseStatus,
  reviewExpenseClaim,
  setCashAdvanceForMonth,
  submitExpenseClaim,
  submitExpenseRefundProof,
  updateExpenseDraft,
  verifyExpenseRefund,
  withdrawExpenseToDraft,
  type ExpenseBulkActionMode,
} from "../../lib/expenseService";
import {
  downloadDataUrlFile,
  downloadExpensesFcZip,
  downloadPersonalExpensePdf,
  exportExpensesExcel,
} from "../../lib/exportService";
import {
  dataUrlToBlob,
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  getR2MediaUrl,
  resolveVerifiedMediaUrl,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import {
  fetchRefundBankAccounts,
  formatBankAccountLabel,
  getDefaultRefundBankAccount,
  saveRefundBankAccount,
  type RefundBankAccount,
} from "../../lib/orgConfigService";
import { RupiahInput } from "../NumericInput";
import { SearchableSelect } from "../SearchableSelect";
import { TablePagination } from "../TablePagination";
import type { DemoAccount, ExpenseClaim } from "../../types";
import { StatusBadge } from "../StatusBadge";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const MONTH_NAMES_ID = [
  { value: "01", label: "Januari" },
  { value: "02", label: "Februari" },
  { value: "03", label: "Maret" },
  { value: "04", label: "April" },
  { value: "05", label: "Mei" },
  { value: "06", label: "Juni" },
  { value: "07", label: "Juli" },
  { value: "08", label: "Agustus" },
  { value: "09", label: "September" },
  { value: "10", label: "Oktober" },
  { value: "11", label: "November" },
  { value: "12", label: "Desember" },
];

function isPdfUrl(url: string, name?: string): boolean {
  const lower = (url || "").toLowerCase();
  const nLower = (name || "").toLowerCase();
  return lower.startsWith("data:application/pdf") || lower.endsWith(".pdf") || nLower.endsWith(".pdf");
}

const BULK_ACTION_META: Record<
  ExpenseBulkActionMode,
  { label: string; requiredStatus: string; desc: string; isDanger?: boolean }
> = {
  cancel_proses: {
    label: "Cancel Proses",
    requiredStatus: "Proses",
    desc: "Mengembalikan nota berstatus Proses kembali menjadi Approved.",
  },
  cancel_approve: {
    label: "Cancel Approve",
    requiredStatus: "Approved",
    desc: "Membatalkan persetujuan (Approved) ke Pending/Draft & mengembalikan saldo Cash Advance.",
  },
  cancel_cair: {
    label: "Cancel Cair",
    requiredStatus: "Selesai",
    desc: "Membatalkan status Selesai & bukti transfer kembali menjadi Proses.",
  },
  cancel_reject: {
    label: "Cancel Reject",
    requiredStatus: "Rejected",
    desc: "Membatalkan penolakan (Rejected) kembali ke Pending agar bisa direview ulang.",
  },
  delete: {
    label: "Hapus Permanen",
    requiredStatus: "Semua Status",
    desc: "Menghapus permanen seluruh nota klaim yang dicentang dari sistem.",
    isDanger: true,
  },
};

function isBulkItemEligible(item: ExpenseClaim, mode: ExpenseBulkActionMode): boolean {
  switch (mode) {
    case "cancel_proses":
      return item.status === "Proses";
    case "cancel_approve":
      return item.status === "Approved";
    case "cancel_cair":
      return item.status === "Selesai";
    case "cancel_reject":
      return item.status === "Rejected";
    case "delete":
      return true;
  }
}

function getExpenseActionLabel(status: ExpenseClaim["status"]): string {
  switch (status) {
    case "Proses":
      return "Cancel Proses";
    case "Approved":
      return "Cancel Approve";
    case "Selesai":
      return "Cancel Cair";
    case "Rejected":
      return "Cancel Reject";
    case "Pending":
      return "Pending (Belum Approve)";
    case "Draft":
      return "Draft";
  }
}

export function ExpensesModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const canApprove = canReviewOperational(account);
  const [tab, setTab] = useState<"claims" | "rekap">("claims");
  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [monthlyCashAdvanceMap, setMonthlyCashAdvanceMap] = useState<Record<string, number>>({});

  // Filters & Pagination (default: bulan & tahun berjalan agar tiap bulan mulai fresh 0 transaksi)
  const nowObj = new Date();
  const currentMonthNum = String(nowObj.getMonth() + 1).padStart(2, "0");
  const currentYearStr = String(nowObj.getFullYear());
  const currentMonthKey = `${currentYearStr}-${currentMonthNum}`;
  const [filterType, setFilterType] = useState<string>("ALL");
  const [monthFilter, setMonthFilter] = useState<string>(currentMonthNum);
  const [yearFilter, setYearFilter] = useState<string>(currentYearStr);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [areaFilter, setAreaFilter] = useState<string>("ALL");
  const [employeeFilter, setEmployeeFilter] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [rekapPage, setRekapPage] = useState(1);
  const [rekapPageSize, setRekapPageSize] = useState(10);

  // Input Nota Baru / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [editingIsDraft, setEditingIsDraft] = useState(false);
  const [claimDate, setClaimDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [claimType, setClaimType] = useState<"ATK" | "PARKIR" | "PRINT">("ATK");
  const [amount, setAmount] = useState(50000);
  const [notes, setNotes] = useState("");
  const [receiptFile, setReceiptFile] = useState<{ key: string; name: string; preview?: string } | null>(null);

  // Bukti Transfer Modal (FC Mark Selesai — per orang, per transaksi, atau ceklis bebas)
  const [tfModalOpen, setTfModalOpen] = useState(false);
  const [tfTargetEmployee, setTfTargetEmployee] = useState<string>("ALL");
  const [tfSelectedIds, setTfSelectedIds] = useState<string[]>([]);
  const [tfFile, setTfFile] = useState<{ key: string; name: string; preview?: string } | null>(
    null
  );

  // Preview image / PDF modal (lengkap dengan info klaim untuk cross-check tanggal, nominal & keterangan)
  const [previewImg, setPreviewImg] = useState<{
    title: string;
    url: string;
    name: string;
    claim?: ExpenseClaim;
  } | null>(null);

  // Mode Pilih Massal (Checklist) & Modal Validasi Aksi Massal
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkModalAction, setBulkModalAction] = useState<ExpenseBulkActionMode | null>(null);
  const [bulkModalOrderedIds, setBulkModalOrderedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Modal Review Rekap Per Orang (Preview & Quick Review di Web)
  const [reviewEmployee, setReviewEmployee] = useState<string | null>(null);
  const [reviewScope, setReviewScope] = useState<"unpaid" | "cair" | "all">("unpaid");
  const [reviewThumbs, setReviewThumbs] = useState<Record<string, string>>({});

  // Modal Reject Nota Sudah Cair -> Wajib Refund TF ke Rekening Tujuan (FC)
  const [refundBanks, setRefundBanks] = useState<RefundBankAccount[]>([]);
  const [rejectRefundTarget, setRejectRefundTarget] = useState<ExpenseClaim | null>(null);
  const [rejectRefundReason, setRejectRefundReason] = useState("");
  const [rejectRefundBankId, setRejectRefundBankId] = useState("");
  const [quickAddBankOpen, setQuickAddBankOpen] = useState(false);
  const [quickBankName, setQuickBankName] = useState("");
  const [quickBankNumber, setQuickBankNumber] = useState("");
  const [quickBankHolder, setQuickBankHolder] = useState("");
  const [quickBankDefault, setQuickBankDefault] = useState(false);

  // Modal Upload Bukti Transfer Pengembalian Dana / Refund (User Terkait)
  const [uploadRefundTarget, setUploadRefundTarget] = useState<ExpenseClaim | null>(null);
  const [uploadRefundFile, setUploadRefundFile] = useState<{
    key: string;
    name: string;
    preview?: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    const [list, caMap, banks] = await Promise.all([
      fetchExpenses(),
      fetchMonthlyCashAdvanceMap(),
      fetchRefundBankAccounts(),
    ]);
    setClaims(list);
    setMonthlyCashAdvanceMap(caMap);
    setRefundBanks(banks);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  useEffect(() => {
    setPage(1);
    setRekapPage(1);
  }, [filterType, monthFilter, yearFilter, statusFilter, areaFilter, employeeFilter, search]);

  useEffect(() => {
    setEmployeeFilter("ALL");
    setSelectedIds([]);
    setSelectMode(false);
    setBulkModalAction(null);
  }, [monthFilter, yearFilter]);

  useEffect(() => {
    const validSet = new Set(claims.map((c) => c.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [claims]);

  // Role restriction: MD & Salesman -> ATK & PRINT; MDPS & FC (dan Master) -> PARKIR, ATK, PRINT
  const canClaimParkir =
    account.level === "master" || account.role === "FC" || account.role === "MDPS";

  const allowedTypeOptions = useMemo(
    () =>
      canClaimParkir
        ? [
            { value: "ATK", label: "ATK" },
            { value: "PARKIR", label: "Parkir (MDPS & FC)" },
            { value: "PRINT", label: "Print" },
          ]
        : [
            { value: "ATK", label: "ATK" },
            { value: "PRINT", label: "Print" },
          ],
    [canClaimParkir]
  );

  const isOwnerOf = useCallback(
    (c: ExpenseClaim) =>
      c.employee.toLowerCase() === account.name.toLowerCase() ||
      Boolean(account.code && c.userCode === account.code),
    [account.name, account.code]
  );

  const roleScopedClaims = useMemo(() => {
    return canApprove
      ? claims.filter((c) => c.status !== "Draft" || isOwnerOf(c) || account.level === "master")
      : claims.filter((c) => isOwnerOf(c));
  }, [claims, canApprove, isOwnerOf, account.level]);

  const areaOptions = useMemo(
    () => Array.from(new Set(roleScopedClaims.map((c) => c.area).filter(Boolean))).sort(),
    [roleScopedClaims]
  );

  const yearOptions = useMemo(() => {
    const curY = nowObj.getFullYear();
    const set = new Set<string>([String(curY - 1), String(curY), String(curY + 1), yearFilter]);
    roleScopedClaims.forEach((c) => {
      const y = (c.periodKey || "").slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    });
    return Array.from(set).filter((y) => /^\d{4}$/.test(y)).sort().reverse();
  }, [roleScopedClaims, yearFilter]);

  const selectedPeriodKey = `${yearFilter}-${monthFilter}`;

  // Bulan acuan untuk kartu Cash Advance Bersama (1 sumber periode aktif untuk seluruh halaman)
  const activeMonthKey = selectedPeriodKey;

  const activeMonthLabel = useMemo(() => {
    const [y, m] = activeMonthKey.split("-");
    const mName = MONTH_NAMES_ID.find((x) => x.value === m)?.label || m;
    return `${mName} ${y}`;
  }, [activeMonthKey]);

  const activeCashAdvance = useMemo(
    () => getCashAdvanceForMonth(activeMonthKey, monthlyCashAdvanceMap),
    [activeMonthKey, monthlyCashAdvanceMap]
  );

  const shiftActiveMonth = useCallback(
    (delta: number) => {
      const [yStr, mStr] = activeMonthKey.split("-");
      const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
      setYearFilter(String(d.getFullYear()));
      setMonthFilter(String(d.getMonth() + 1).padStart(2, "0"));
    },
    [activeMonthKey]
  );

  // Saldo Cash Advance BERSAMA TIM untuk activeMonthKey (dihitung dari SEMUA anggota tim, terlihat oleh seluruh role)
  const teamMonthPool = useMemo(() => {
    let parkir = 0;
    let atk = 0;
    let print = 0;
    let approvedTotal = 0;
    let approvedCount = 0;
    let disbursedTotal = 0;
    let disbursedCount = 0;
    let approvedOnlyTotal = 0;
    let approvedOnlyCount = 0;
    let prosesTotal = 0;
    let prosesCount = 0;
    let pendingTotal = 0;
    let pendingCount = 0;

    claims.forEach((c) => {
      const pk = c.periodKey || currentMonthKey;
      if (pk !== activeMonthKey) return;
      const cat = normalizeExpenseType(c.type).type;
      if (isExpenseStatusCountedInBalance(c.status)) {
        if (cat === "PARKIR") parkir += c.amount;
        else if (cat === "PRINT") print += c.amount;
        else atk += c.amount;
        approvedTotal += c.amount;
        approvedCount += 1;
        if (c.status === "Selesai") {
          disbursedTotal += c.amount;
          disbursedCount += 1;
        } else if (c.status === "Proses") {
          prosesTotal += c.amount;
          prosesCount += 1;
        } else {
          approvedOnlyTotal += c.amount;
          approvedOnlyCount += 1;
        }
      } else if (c.status === "Pending") {
        pendingTotal += c.amount;
        pendingCount += 1;
      }
    });

    const unpaidTotal = approvedOnlyTotal + prosesTotal;
    const unpaidCount = approvedOnlyCount + prosesCount;
    const remaining = activeCashAdvance - approvedTotal;
    const isOver = remaining < 0;
    const usagePct =
      activeCashAdvance > 0
        ? Math.round((approvedTotal / activeCashAdvance) * 100)
        : approvedTotal > 0
        ? 100
        : 0;
    const disbursedPct =
      activeCashAdvance > 0
        ? Math.min(100, Math.max(0, (disbursedTotal / activeCashAdvance) * 100))
        : 0;
    const unpaidPct =
      activeCashAdvance > 0
        ? Math.min(100 - disbursedPct, Math.max(0, (unpaidTotal / activeCashAdvance) * 100))
        : 0;

    return {
      parkir,
      atk,
      print,
      approvedTotal,
      approvedCount,
      disbursedTotal,
      disbursedCount,
      approvedOnlyTotal,
      approvedOnlyCount,
      prosesTotal,
      prosesCount,
      unpaidTotal,
      unpaidCount,
      pendingTotal,
      pendingCount,
      remaining,
      isOver,
      usagePct,
      disbursedPct,
      unpaidPct,
    };
  }, [claims, activeMonthKey, currentMonthKey, activeCashAdvance]);

  const scopedClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleScopedClaims.filter((c) => {
      const cat = normalizeExpenseType(c.type).type;
      const okType = filterType === "ALL" || cat === filterType;
      const pk = c.periodKey || currentMonthKey;
      const cYear = pk.slice(0, 4);
      const cMonth = pk.slice(5, 7);
      const okYear = yearFilter === "ALL" || cYear === yearFilter;
      const okMonth = monthFilter === "ALL" || cMonth === monthFilter;
      const okStatus = statusFilter === "ALL" || c.status === statusFilter;
      const okArea = areaFilter === "ALL" || c.area === areaFilter;
      const okEmployee =
        employeeFilter === "ALL" ||
        c.employee.toLowerCase() === employeeFilter.toLowerCase();
      const okSearch =
        !q ||
        c.id.toLowerCase().includes(q) ||
        c.employee.toLowerCase().includes(q) ||
        c.area.toLowerCase().includes(q) ||
        c.position.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (c.notes || "").toLowerCase().includes(q) ||
        c.date.toLowerCase().includes(q);
      return okType && okYear && okMonth && okStatus && okArea && okEmployee && okSearch;
    });
  }, [
    roleScopedClaims,
    filterType,
    yearFilter,
    monthFilter,
    statusFilter,
    areaFilter,
    employeeFilter,
    search,
    currentMonthKey,
  ]);

  // Saldo berjalan dihitung kronologis (terlama -> terbaru: Tanggal Nota ASC, lalu Jam Input ASC)
  // dari seluruh klaim pada bulan aktif, lalu tabel ditampilkan terbaru di atas (DESC)
  // sehingga transaksi terbaru di baris 1 menampilkan sisa saldo terakhir (sama dengan kartu atas).
  const claimsWithBalance = useMemo(() => {
    const monthChrono = claims
      .filter((c) => (c.periodKey || currentMonthKey) === activeMonthKey)
      .slice()
      .sort(compareExpenseChronological);

    const balanceMap = new Map<string, number>();
    let running = activeCashAdvance;
    monthChrono.forEach((c) => {
      if (isExpenseStatusCountedInBalance(c.status)) {
        running -= c.amount;
      }
      balanceMap.set(c.id, running);
    });

    return scopedClaims
      .slice()
      .sort((a, b) => compareExpenseChronological(b, a))
      .map((c) => ({
        ...c,
        runningBalance: balanceMap.has(c.id) ? (balanceMap.get(c.id) as number) : activeCashAdvance,
      }));
  }, [claims, scopedClaims, activeMonthKey, currentMonthKey, activeCashAdvance]);

  const paginatedClaims = useMemo(() => {
    const start = (page - 1) * pageSize;
    return claimsWithBalance.slice(start, start + pageSize);
  }, [claimsWithBalance, page, pageSize]);

  const toggleSelectOne = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const pageIds = useMemo(() => paginatedClaims.map((c) => c.id), [paginatedClaims]);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  const toggleSelectPage = useCallback(() => {
    setSelectedIds((prev) => {
      if (pageIds.length > 0 && pageIds.every((id) => prev.includes(id))) {
        return prev.filter((id) => !pageIds.includes(id));
      }
      return Array.from(new Set([...prev, ...pageIds]));
    });
  }, [pageIds]);

  const openBulkActionModal = useCallback(
    (action: ExpenseBulkActionMode) => {
      if (selectedIds.length === 0) return;
      const byId = new Map(claims.map((c) => [c.id, c]));
      const chosen = selectedIds
        .map((id) => byId.get(id))
        .filter((c): c is ExpenseClaim => Boolean(c));
      if (chosen.length === 0) return;
      // Urutkan yang TIDAK SESUAI paling atas agar langsung terlihat & mudah di-uncentang
      const mismatched = chosen.filter((c) => !isBulkItemEligible(c, action));
      const eligible = chosen.filter((c) => isBulkItemEligible(c, action));
      setBulkModalOrderedIds([...mismatched, ...eligible].map((c) => c.id));
      setBulkModalAction(action);
    },
    [selectedIds, claims]
  );

  const bulkModalState = useMemo(() => {
    if (!bulkModalAction) return null;
    const byId = new Map(claims.map((c) => [c.id, c]));
    const items = bulkModalOrderedIds
      .map((id) => byId.get(id))
      .filter((c): c is ExpenseClaim => Boolean(c));
    const selectedSet = new Set(selectedIds);
    const checkedItems = items.filter((c) => selectedSet.has(c.id));
    const checkedEligible = checkedItems.filter((c) => isBulkItemEligible(c, bulkModalAction));
    const checkedMismatched = checkedItems.filter((c) => !isBulkItemEligible(c, bulkModalAction));

    // Ringkasan jenis status yang tidak sesuai (misal: "2 data Cancel Approve (Approved)")
    const mismatchGroups = new Map<string, number>();
    checkedMismatched.forEach((c) => {
      const lbl = `${getExpenseActionLabel(c.status)} (${c.status})`;
      mismatchGroups.set(lbl, (mismatchGroups.get(lbl) || 0) + 1);
    });

    return {
      action: bulkModalAction,
      meta: BULK_ACTION_META[bulkModalAction],
      items,
      selectedSet,
      checkedEligible,
      checkedMismatched,
      mismatchSummary: Array.from(mismatchGroups.entries())
        .map(([lbl, cnt]) => `${cnt} data ${lbl}`)
        .join(", "),
    };
  }, [bulkModalAction, bulkModalOrderedIds, claims, selectedIds]);

  const handleExecuteBulkAction = useCallback(async () => {
    if (!bulkModalState) return;
    if (bulkModalState.checkedMismatched.length > 0 || bulkModalState.checkedEligible.length === 0) {
      return;
    }
    const targetIds = bulkModalState.checkedEligible.map((c) => c.id);
    setBulkBusy(true);
    try {
      const next =
        bulkModalState.action === "delete"
          ? await bulkDeleteExpenseClaims(targetIds, account)
          : await bulkRevertExpenseStatus(targetIds, account, bulkModalState.action);
      setClaims(next);
      setSelectedIds([]);
      setBulkModalAction(null);
      setBulkModalOrderedIds([]);
      setSelectMode(false);
      onToast(
        `${bulkModalState.meta.label} berhasil dijalankan untuk ${targetIds.length} nota klaim!`
      );
    } finally {
      setBulkBusy(false);
    }
  }, [bulkModalState, account, onToast]);

  const categorySummary = useMemo(() => {
    let parkir = 0;
    let atk = 0;
    let print = 0;
    let approvedTotal = 0;
    let approvedCount = 0;
    let disbursedTotal = 0;
    let disbursedCount = 0;
    let unpaidApprovedTotal = 0;
    let unpaidApprovedCount = 0;
    let pendingTotal = 0;
    let pendingCount = 0;
    scopedClaims.forEach((c) => {
      const cat = normalizeExpenseType(c.type).type;
      if (isExpenseStatusCountedInBalance(c.status)) {
        if (cat === "PARKIR") parkir += c.amount;
        else if (cat === "PRINT") print += c.amount;
        else atk += c.amount;
        approvedTotal += c.amount;
        approvedCount += 1;
        if (c.status === "Selesai") {
          disbursedTotal += c.amount;
          disbursedCount += 1;
        } else {
          unpaidApprovedTotal += c.amount;
          unpaidApprovedCount += 1;
        }
      } else if (c.status === "Pending") {
        pendingTotal += c.amount;
        pendingCount += 1;
      }
    });
    return {
      parkir,
      atk,
      print,
      approvedTotal,
      approvedCount,
      disbursedTotal,
      disbursedCount,
      unpaidApprovedTotal,
      unpaidApprovedCount,
      pendingTotal,
      pendingCount,
    };
  }, [scopedClaims]);

  // Rekap per orang (Parkir, ATK, Print, Total Approved, Progres Proses Pencairan & Pending)
  const rekapPerPerson = useMemo(() => {
    const map = new Map<
      string,
      {
        employee: string;
        position: string;
        area: string;
        role: string;
        parkir: number;
        atk: number;
        print: number;
        totalApproved: number;
        pendingTotal: number;
        pendingCount: number;
        approvedCount: number;
        approvedOnlyCount: number;
        approvedOnlyTotal: number;
        prosesCount: number;
        prosesTotal: number;
        selesaiCount: number;
        selesaiTotal: number;
        draftCount: number;
        draftTotal: number;
        rejectedCount: number;
        processedCount: number;
        totalCount: number;
      }
    >();

    // roleScopedClaims sudah membatasi Draft hanya muncul untuk pemiliknya (FC melihat Draft miliknya sendiri)
    scopedClaims.forEach((c) => {
      const key = c.employee.trim().toUpperCase();
      const cur = map.get(key) || {
        employee: c.employee,
        position: c.position || c.role,
        area: c.area,
        role: c.role,
        parkir: 0,
        atk: 0,
        print: 0,
        totalApproved: 0,
        pendingTotal: 0,
        pendingCount: 0,
        approvedCount: 0,
        approvedOnlyCount: 0,
        approvedOnlyTotal: 0,
        prosesCount: 0,
        prosesTotal: 0,
        selesaiCount: 0,
        selesaiTotal: 0,
        draftCount: 0,
        draftTotal: 0,
        rejectedCount: 0,
        processedCount: 0,
        totalCount: 0,
      };
      const cat = normalizeExpenseType(c.type).type;
      cur.totalCount += 1;
      if (isExpenseStatusCountedInBalance(c.status)) {
        if (cat === "PARKIR") cur.parkir += c.amount;
        else if (cat === "PRINT") cur.print += c.amount;
        else cur.atk += c.amount;
        cur.totalApproved += c.amount;
        cur.approvedCount += 1;
        if (c.status === "Selesai") {
          cur.selesaiCount += 1;
          cur.selesaiTotal += c.amount;
          cur.processedCount += 1;
        } else if (c.status === "Proses") {
          cur.prosesCount += 1;
          cur.prosesTotal += c.amount;
          cur.processedCount += 1;
        } else {
          cur.approvedOnlyCount += 1;
          cur.approvedOnlyTotal += c.amount;
        }
      } else if (c.status === "Pending") {
        cur.pendingTotal += c.amount;
        cur.pendingCount += 1;
      } else if (c.status === "Draft") {
        cur.draftTotal += c.amount;
        cur.draftCount += 1;
      } else if (c.status === "Rejected") {
        cur.rejectedCount += 1;
      }
      map.set(key, cur);
    });

    return Array.from(map.values()).sort((a, b) => a.employee.localeCompare(b.employee));
  }, [scopedClaims]);

  const rekapTotals = useMemo(() => {
    return rekapPerPerson.reduce(
      (acc, p) => {
        acc.approvedCount += p.approvedCount;
        acc.approvedTotal += p.totalApproved;
        acc.prosesCount += p.prosesCount;
        acc.prosesTotal += p.prosesTotal;
        acc.selesaiCount += p.selesaiCount;
        acc.selesaiTotal += p.selesaiTotal;
        acc.approvedOnlyCount += p.approvedOnlyCount;
        acc.approvedOnlyTotal += p.approvedOnlyTotal;
        acc.pendingCount += p.pendingCount;
        acc.pendingTotal += p.pendingTotal;
        acc.draftCount += p.draftCount;
        acc.draftTotal += p.draftTotal;
        return acc;
      },
      {
        approvedCount: 0,
        approvedTotal: 0,
        prosesCount: 0,
        prosesTotal: 0,
        selesaiCount: 0,
        selesaiTotal: 0,
        approvedOnlyCount: 0,
        approvedOnlyTotal: 0,
        pendingCount: 0,
        pendingTotal: 0,
        draftCount: 0,
        draftTotal: 0,
      }
    );
  }, [rekapPerPerson]);

  const paginatedRekap = useMemo(() => {
    const start = (rekapPage - 1) * rekapPageSize;
    return rekapPerPerson.slice(start, start + rekapPageSize);
  }, [rekapPerPerson, rekapPage, rekapPageSize]);

  // Data live untuk Modal Review Rekap Per Orang
  const reviewPersonData = useMemo(() => {
    if (!reviewEmployee) return null;
    const personClaims = roleScopedClaims
      .filter(
        (c) =>
          (c.periodKey || currentMonthKey) === activeMonthKey &&
          c.employee.toLowerCase() === reviewEmployee.toLowerCase()
      )
      .slice()
      .sort((a, b) => compareExpenseChronological(b, a));

    const first = personClaims[0];
    const approvedClaims = personClaims.filter((c) => isExpenseStatusCountedInBalance(c.status));
    const pendingClaims = personClaims.filter((c) => c.status === "Pending");
    const draftClaims = personClaims.filter((c) => c.status === "Draft");
    const unapprovedClaims = [...pendingClaims, ...draftClaims];
    const approvedOnlyClaims = approvedClaims.filter((c) => c.status === "Approved");
    const prosesClaims = approvedClaims.filter((c) => c.status === "Proses");
    const unpaidValidClaims = [...approvedOnlyClaims, ...prosesClaims];
    const selesaiClaims = approvedClaims.filter((c) => c.status === "Selesai");
    const refundClaims = personClaims.filter(
      (c) => c.refundRequired && c.refundStatus !== "verified"
    );

    const activeScopeClaims =
      reviewScope === "unpaid"
        ? unpaidValidClaims
        : reviewScope === "cair"
        ? selesaiClaims
        : approvedClaims;

    const sum = (arr: ExpenseClaim[]) => arr.reduce((acc, item) => acc + item.amount, 0);

    const categories: Array<{
      type: "ATK" | "PARKIR" | "PRINT";
      label: string;
      items: ExpenseClaim[];
      total: number;
    }> = (["ATK", "PARKIR", "PRINT"] as const).map((cat) => {
      const items = activeScopeClaims
        .filter((c) => normalizeExpenseType(c.type).type === cat)
        .slice()
        .sort(compareExpenseChronological);
      return {
        type: cat,
        label: cat === "PARKIR" ? "Parkir" : cat === "PRINT" ? "Print" : "ATK",
        items,
        total: sum(items),
      };
    });

    return {
      employee: first?.employee || reviewEmployee,
      position: first?.position || first?.role || "-",
      area: first?.area || "-",
      periodLabel: activeMonthLabel,
      allClaims: personClaims,
      approvedClaims,
      unpaidValidClaims,
      activeScopeClaims,
      activeScopeTotal: sum(activeScopeClaims),
      unapprovedClaims,
      pendingClaims,
      draftClaims,
      approvedOnlyClaims,
      prosesClaims,
      selesaiClaims,
      refundClaims,
      approvedTotal: sum(approvedClaims),
      unpaidValidTotal: sum(unpaidValidClaims),
      unapprovedTotal: sum(unapprovedClaims),
      approvedOnlyTotal: sum(approvedOnlyClaims),
      prosesTotal: sum(prosesClaims),
      selesaiTotal: sum(selesaiClaims),
      categories,
    };
  }, [reviewEmployee, reviewScope, roleScopedClaims, activeMonthKey, currentMonthKey, activeMonthLabel]);

  useEffect(() => {
    if (!reviewPersonData) {
      setReviewThumbs({});
      return;
    }
    let cancelled = false;
    const loadThumbs = async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        reviewPersonData.approvedClaims.map(async (c) => {
          if (!c.receiptKey) return;
          const direct = getR2MediaUrl(c.receiptKey, false);
          if (direct) {
            next[c.id] = direct;
            return;
          }
          const local = await getMediaLocally(c.receiptKey);
          if (local) next[c.id] = local;
        })
      );
      if (!cancelled) setReviewThumbs(next);
    };
    void loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [reviewPersonData]);

  const uniqueEmployees = useMemo(() => {
    return Array.from(
      new Set(
        roleScopedClaims
          .filter((c) => (c.periodKey || currentMonthKey) === activeMonthKey)
          .map((c) => c.employee)
          .filter(Boolean)
      )
    ).sort();
  }, [roleScopedClaims, activeMonthKey, currentMonthKey]);

  const warnIfR2Fallback = async (savedUrl: string, label: string) => {
    const isLocalHost =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
    if (!isLocalHost && !savedUrl.startsWith("/api/media/")) {
      await appAlert({
        tone: "warning",
        title: `Upload ${label} ke Server Gagal`,
        message:
          "File sementara hanya tersimpan di browser ini dan belum berhasil masuk ke Cloudflare R2. Silakan coba pilih ulang file atau periksa koneksi internet Anda agar file bisa dibuka dari perangkat lain.",
      });
    }
  };

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("expense-receipts", account.code || "user", ext);
    const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
    await warnIfR2Fallback(savedUrl, "Foto Nota");
    const finalKey = savedUrl.startsWith("/api/media/") ? savedUrl : key;
    setReceiptFile({ key: finalKey, name: file.name, preview: dataUrl });
  };

  const handleTfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("transfer-proof", "FC", ext);
    const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
    await warnIfR2Fallback(savedUrl, "Bukti Transfer");
    const finalKey = savedUrl.startsWith("/api/media/") ? savedUrl : key;
    setTfFile({ key: finalKey, name: file.name, preview: dataUrl });
  };

  const handleRefundProofPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file, true);
    const ext = file.name.split(".").pop() || "jpg";
    const key = generateMediaKey("refund-proof", account.code || "user", ext);
    const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
    await warnIfR2Fallback(savedUrl, "Bukti Refund");
    const finalKey = savedUrl.startsWith("/api/media/") ? savedUrl : key;
    setUploadRefundFile({ key: finalKey, name: file.name, preview: dataUrl });
  };

  const openRejectRefundModal = useCallback(
    (item: ExpenseClaim) => {
      setRejectRefundTarget(item);
      setRejectRefundReason("");
      const defBank = getDefaultRefundBankAccount(refundBanks);
      setRejectRefundBankId(defBank ? defBank.id : "");
      setQuickAddBankOpen(refundBanks.length === 0);
      setQuickBankName("");
      setQuickBankNumber("");
      setQuickBankHolder("");
      setQuickBankDefault(refundBanks.length === 0);
    },
    [refundBanks]
  );

  const openUploadRefundModal = useCallback((item: ExpenseClaim) => {
    setUploadRefundTarget(item);
    setUploadRefundFile(null);
  }, []);

  // Daftar refund yang butuh aksi user saat ini (wajib upload bukti TF balik) & aksi FC (verifikasi bukti refund)
  const myPendingRefunds = useMemo(
    () =>
      claims.filter(
        (c) =>
          c.refundRequired &&
          c.refundStatus === "waiting_user" &&
          (isOwnerOf(c) || account.level === "master")
      ),
    [claims, isOwnerOf, account.level]
  );

  const fcSubmittedRefunds = useMemo(
    () =>
      canApprove
        ? claims.filter((c) => c.refundRequired && c.refundStatus === "submitted")
        : [],
    [claims, canApprove]
  );

  const openNewClaimModal = () => {
    setEditingExpenseId(null);
    setEditingIsDraft(false);
    const d = new Date();
    const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
    const todayMonthKey = todayStr.slice(0, 7);
    const defaultDate = activeMonthKey === todayMonthKey ? todayStr : `${activeMonthKey}-01`;
    setClaimDate(defaultDate);
    setClaimType("ATK");
    setAmount(50000);
    setNotes("");
    setReceiptFile(null);
    setModalOpen(true);
  };

  const openEditExpenseModal = (item: ExpenseClaim) => {
    setEditingExpenseId(item.id);
    setEditingIsDraft(item.status === "Draft");
    const isoDate = item.date.includes("/")
      ? item.date.split("/").reverse().join("-")
      : item.date || new Date().toISOString().split("T")[0];
    setClaimDate(isoDate);
    setClaimType(normalizeExpenseType(item.type).type);
    setAmount(item.amount);
    setNotes(item.notes || "");
    setReceiptFile(
      item.receiptKey
        ? { key: item.receiptKey, name: item.receiptName || item.receiptPhoto || "Nota" }
        : null
    );
    setModalOpen(true);
  };

  const handleCreateClaim = async (e: React.FormEvent, sendNow = true) => {
    e.preventDefault();
    if (!receiptFile) {
      await appAlert({
        tone: "warning",
        title: "Lampiran Nota Wajib",
        message: "Foto nota fisik wajib diupload sebelum menyimpan klaim expenses.",
      });
      return;
    }
    const safeType = !canClaimParkir && claimType === "PARKIR" ? "ATK" : claimType;
    if (!editingExpenseId && account.role === "FC") {
      const targetPeriod = (claimDate || currentMonthKey).slice(0, 7);
      const targetMonthCap = getCashAdvanceForMonth(targetPeriod, monthlyCashAdvanceMap);
      const currentMonthApproved = claims
        .filter((c) => c.periodKey === targetPeriod && isExpenseStatusCountedInBalance(c.status))
        .reduce((s, c) => s + c.amount, 0);
      const projected = currentMonthApproved + Number(amount || 0);
      if (projected > targetMonthCap) {
        const proceed = await appConfirm({
          tone: "danger",
          title: "PERINGATAN: Melebihi Saldo Cash Advance!",
          message: `Total klaim Approved periode ${formatExpensePeriodLabel(targetPeriod)} akan menjadi ${currency.format(
            projected
          )}, melebihi saldo Cash Advance bulan ini (${currency.format(
            targetMonthCap
          )}) sebesar ${currency.format(projected - targetMonthCap)}. Tetap simpan klaim ini?`,
          confirmLabel: "Ya, Tetap Simpan",
        });
        if (!proceed) return;
      }
    }
    if (editingExpenseId) {
      const res = await updateExpenseDraft(editingExpenseId, account, {
        date: claimDate,
        type: safeType,
        amount,
        receiptKey: receiptFile.key,
        receiptName: receiptFile.name,
        notes,
        sendNow,
      });
      if (!res.success) {
        await appAlert({
          tone: "warning",
          title: "Klaim Tidak Valid",
          message: res.error || "Periksa kembali isian nota.",
        });
        return;
      }
      if (res.list) setClaims(res.list);
      setModalOpen(false);
      setEditingExpenseId(null);
      setEditingIsDraft(false);
      setReceiptFile(null);
      setNotes("");
      onToast(
        editingIsDraft
          ? sendNow
            ? "Draft klaim diperbarui & dikirim ke FC!"
            : "Perubahan draft klaim disimpan!"
          : "Data klaim nota berhasil diperbarui!"
      );
      return;
    }
    const res = await submitExpenseClaim(account, {
      date: claimDate,
      type: safeType,
      amount,
      receiptKey: receiptFile.key,
      receiptName: receiptFile.name,
      notes,
    });
    if (!res.success) {
      await appAlert({
        tone: "warning",
        title: "Klaim Tidak Valid",
        message: res.error || "Periksa kembali isian nota & jenis klaim sesuai role.",
      });
      return;
    }
    if (res.list) setClaims(res.list);
    setModalOpen(false);
    setReceiptFile(null);
    setNotes("");
    onToast(
      account.role === "FC"
        ? "Klaim nota FC tersimpan (langsung Approved & saldo kas otomatis terpotong)!"
        : "Klaim nota baru tersimpan dengan status Pending & notifikasi dikirim ke FC!"
    );
  };

  const handleEditCashAdvance = async () => {
    const val = await appPrompt({
      tone: "info",
      title: `Atur Cash Advance (${activeMonthLabel})`,
      message: `Masukkan nominal saldo Cash Advance bersama tim khusus bulan ${activeMonthLabel} (dalam Rupiah). Setiap bulan memiliki saldo sendiri dan reset transaksi:`,
      defaultValue: String(activeCashAdvance),
      inputType: "rupiah",
      confirmLabel: "Simpan Saldo Bulan Ini",
    });
    if (val === null) return;
    const num = Number(val);
    if (!Number.isNaN(num) && num >= 0) {
      const nextMap = await setCashAdvanceForMonth(activeMonthKey, num, account.name);
      setMonthlyCashAdvanceMap(nextMap);
      onToast(`Cash Advance ${activeMonthLabel} diperbarui menjadi ${currency.format(num)}`);
    }
  };

  const handleViewMedia = async (
    title: string,
    key?: string,
    fallbackName?: string,
    claim?: ExpenseClaim
  ) => {
    if (!key) {
      onToast(`Bukti tercatat: ${fallbackName || "Tidak ada file"}`);
      return;
    }
    const verified = await resolveVerifiedMediaUrl(key, fallbackName);
    if (!verified) {
      await appAlert({
        tone: "warning",
        title: "File Nota Tidak Ditemukan di Server R2",
        message:
          "File nota ini sebelumnya tersimpan secara lokal (belum terunggah ke Cloudflare R2) sehingga tidak tersedia di perangkat ini. Silakan edit nota dan upload ulang file notanya agar tersimpan di R2.",
      });
      return;
    }
    setPreviewImg({ title, url: verified.url, name: fallbackName || key, claim });
  };

  const handleOpenMediaNewTab = async (key?: string, fallbackName?: string) => {
    if (!key) return;
    const verified = await resolveVerifiedMediaUrl(key, fallbackName);
    if (!verified) {
      await appAlert({
        tone: "warning",
        title: "File Nota Tidak Ditemukan di Server R2",
        message:
          "File nota ini belum tersimpan di Cloudflare R2 (kemungkinan data lama saat testing lokal). Silakan edit nota dan upload ulang file notanya agar link R2 dapat dibuka dari semua perangkat.",
      });
      return;
    }
    if (verified.url.startsWith("data:")) {
      const parsed = dataUrlToBlob(verified.url);
      if (parsed) {
        const blobUrl = URL.createObjectURL(parsed.blob);
        window.open(blobUrl, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
        return;
      }
    }
    window.open(verified.url, "_blank", "noopener,noreferrer");
  };

  const processIds = useMemo(
    () =>
      scopedClaims
        .filter((c) => c.status === "Proses")
        .map((c) => c.id),
    [scopedClaims]
  );

  // Semua nota bulan aktif yang bisa di-upload bukti TF (status Proses atau Approved)
  const tfEligiblePool = useMemo(() => {
    return claims
      .filter(
        (c) =>
          (c.periodKey || currentMonthKey) === activeMonthKey &&
          (c.status === "Proses" || c.status === "Approved")
      )
      .slice()
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "Proses" ? -1 : 1;
        return compareExpenseChronological(b, a);
      });
  }, [claims, activeMonthKey, currentMonthKey]);

  const tfEmployeeOptions = useMemo(() => {
    return Array.from(new Set(tfEligiblePool.map((c) => c.employee))).sort();
  }, [tfEligiblePool]);

  const tfVisibleList = useMemo(() => {
    if (tfTargetEmployee === "ALL") return tfEligiblePool;
    return tfEligiblePool.filter(
      (c) => c.employee.toLowerCase() === tfTargetEmployee.toLowerCase()
    );
  }, [tfEligiblePool, tfTargetEmployee]);

  const tfSelectedSummary = useMemo(() => {
    const selSet = new Set(tfSelectedIds);
    const chosen = tfEligiblePool.filter((c) => selSet.has(c.id));
    const total = chosen.reduce((s, c) => s + c.amount, 0);
    const distinctEmployees = Array.from(new Set(chosen.map((c) => c.employee)));
    return { chosen, total, distinctEmployees };
  }, [tfEligiblePool, tfSelectedIds]);

  const openUploadTfModal = useCallback(
    (opts?: { employee?: string; singleClaimId?: string }) => {
      setTfFile(null);
      if (opts?.singleClaimId) {
        const single = tfEligiblePool.find((c) => c.id === opts.singleClaimId);
        setTfTargetEmployee(single ? single.employee : "ALL");
        setTfSelectedIds([opts.singleClaimId]);
        setTfModalOpen(true);
        return;
      }
      if (opts?.employee) {
        const emp = opts.employee;
        const empItems = tfEligiblePool.filter(
          (c) => c.employee.toLowerCase() === emp.toLowerCase()
        );
        const empProses = empItems.filter((c) => c.status === "Proses");
        const initialIds =
          empProses.length > 0 ? empProses.map((c) => c.id) : empItems.map((c) => c.id);
        setTfTargetEmployee(emp);
        setTfSelectedIds(initialIds);
        setTfModalOpen(true);
        return;
      }
      // Dibuka dari header global: kalau cuma 1 orang yang punya Proses, langsung pilih orang tsb
      const prosesItems = tfEligiblePool.filter((c) => c.status === "Proses");
      const prosesEmps = Array.from(new Set(prosesItems.map((c) => c.employee)));
      if (prosesEmps.length === 1) {
        setTfTargetEmployee(prosesEmps[0]);
        setTfSelectedIds(prosesItems.map((c) => c.id));
      } else {
        setTfTargetEmployee("ALL");
        setTfSelectedIds(prosesItems.map((c) => c.id));
      }
      setTfModalOpen(true);
    },
    [tfEligiblePool]
  );

  const toggleTfSelectId = useCallback((id: string) => {
    setTfSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const activePeriodLabel = activeMonthLabel;

  return (
    <div className="module-container">
      {/* Header Modul Sticky (tetap menempel di atas saat scroll agar mudah klik Input Nota Baru) */}
      <div className="module-header-row exp-sticky-header">
        <div>
          <span className="eyebrow-tag">OPERASIONAL • REPORT EXPENSES</span>
          <h1 className="module-title">Report Expenses</h1>
          <p className="module-desc">
            Pengajuan klaim nota Parkir, ATK &amp; Print per transaksi, verifikasi FC, pencairan kas, dan export Excel/PDF.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          {canApprove && (
            <>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  if (scopedClaims.length === 0) {
                    await appAlert({
                      tone: "info",
                      title: "Belum Ada Data",
                      message: "Tidak ada data klaim expenses pada filter saat ini untuk diexport.",
                    });
                    return;
                  }
                  exportExpensesExcel(scopedClaims, activeCashAdvance, activePeriodLabel);
                  onToast("Excel Rekap Expenses (Per Orang Parkir/ATK/Print + Detail Nota) didownload!");
                }}
              >
                <FileSpreadsheet size={14} /> Export Excel
              </button>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  if (scopedClaims.length === 0) {
                    await appAlert({
                      tone: "info",
                      title: "Belum Ada Data",
                      message: "Tidak ada data klaim expenses pada filter saat ini untuk diexport.",
                    });
                    return;
                  }
                  await downloadExpensesFcZip(scopedClaims, activeCashAdvance, activePeriodLabel);
                  onToast("ZIP Rekap FC (Excel + PDF per orang + lampiran nota) berhasil didownload!");
                }}
              >
                <Archive size={14} /> Export ZIP FC
              </button>
              <button
                className="btn-soft-action"
                onClick={async () => {
                  const res = await processMonthlyExpenses(selectedPeriodKey, account);
                  if (!res.success) {
                    await appAlert({
                      tone: "warning",
                      title: "Belum Ada Nota Approved",
                      message:
                        res.error ||
                        `Tidak ada nota berstatus Approved pada periode ${activePeriodLabel} untuk diproses.`,
                    });
                    return;
                  }
                  if (res.list) setClaims(res.list);
                  onToast(
                    `${res.count} nota Approved periode ${activePeriodLabel} dipindah ke status Proses pencairan!`
                  );
                }}
              >
                <Send size={14} /> Proses Rekap
              </button>
              {processIds.length > 0 && (
                <button
                  className="btn-primary-action"
                  style={{ background: "#059669" }}
                  onClick={() => openUploadTfModal()}
                >
                  <Upload size={14} /> Upload TF ({processIds.length})
                </button>
              )}
            </>
          )}

          {!canApprove && (
            <button
              className="btn-soft-action"
              onClick={async () => {
                const targetEmp = account.name.toUpperCase();
                await downloadPersonalExpensePdf(targetEmp, scopedClaims, activePeriodLabel);
                onToast(`PDF Kompilasi Nota (${targetEmp} - ATK, Parkir & Print) didownload!`);
              }}
            >
              <Download size={14} /> PDF Personal
            </button>
          )}

          <button className="btn-primary-action" onClick={openNewClaimModal}>
            <Plus size={15} /> Input Nota Baru
          </button>
        </div>
      </div>

      {/* Kartu Saldo Cash Advance Bersama Tim (Bulanan - Terlihat Semua Tim, Hanya FC yg Bisa Edit) */}
      <section className={`exp-pool-card ${teamMonthPool.isOver ? "over" : ""}`}>
        <div className="exp-pool-top">
          <div className="exp-pool-title-row">
            <Wallet
              size={16}
              color={teamMonthPool.isOver ? "#dc2626" : "#1d4ed8"}
            />
            <span className="exp-pool-eyebrow">
              SALDO CASH ADVANCE BERSAMA TIM • {activeMonthLabel}
            </span>
            <span className={`exp-pool-badge ${teamMonthPool.isOver ? "over" : ""}`}>
              {teamMonthPool.isOver ? (
                <>
                  <AlertTriangle size={12} /> MELEBIHI SALDO CASH ADVANCE!
                </>
              ) : canApprove ? (
                "Kas Bersama Bulanan"
              ) : (
                "Kas Bersama Tim • Read-Only"
              )}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <button
                type="button"
                className="btn-table-action outline"
                style={{ height: 34, padding: "0 8px" }}
                onClick={() => shiftActiveMonth(-1)}
                title="Bulan sebelumnya"
              >
                <ChevronLeft size={14} />
              </button>
              <div style={{ width: 126 }}>
                <SearchableSelect
                  compact
                  value={monthFilter}
                  onChange={setMonthFilter}
                  placeholder="Bulan"
                  options={MONTH_NAMES_ID}
                />
              </div>
              <div style={{ width: 94 }}>
                <SearchableSelect
                  compact
                  value={yearFilter}
                  onChange={setYearFilter}
                  placeholder="Tahun"
                  options={yearOptions.map((y) => ({ value: y, label: y }))}
                />
              </div>
              <button
                type="button"
                className="btn-table-action outline"
                style={{ height: 34, padding: "0 8px" }}
                onClick={() => shiftActiveMonth(1)}
                title="Bulan berikutnya"
              >
                <ChevronRight size={14} />
              </button>
            </div>
            {canApprove && (
              <button
                type="button"
                className="btn-table-action outline"
                style={{ height: 34 }}
                onClick={handleEditCashAdvance}
                title={`Atur nominal saldo Cash Advance untuk ${activeMonthLabel}`}
              >
                <Edit2 size={12} /> Atur Saldo
              </button>
            )}
          </div>
        </div>

        <div className="exp-pool-metrics">
          <div className="exp-pool-metric">
            <span className="exp-pool-metric-label">
              1. Saldo Cash Advance ({activeMonthLabel})
            </span>
            <strong>{currency.format(activeCashAdvance)}</strong>
            <small>Saldo kas bersama tim bulan ini</small>
          </div>

          <div className="exp-pool-metric used">
            <span className="exp-pool-metric-label">
              2. Terpakai Tim (Approved)
            </span>
            <strong>{currency.format(teamMonthPool.approvedTotal)}</strong>
            <small>
              {teamMonthPool.approvedCount} nota • Parkir{" "}
              {currency.format(teamMonthPool.parkir)} • ATK{" "}
              {currency.format(teamMonthPool.atk)} • Print{" "}
              {currency.format(teamMonthPool.print)}
            </small>
          </div>

          <div className={`exp-pool-metric remaining ${teamMonthPool.isOver ? "over" : ""}`}>
            <span className="exp-pool-metric-label">3. Sisa Saldo Sekarang</span>
            <strong>{currency.format(teamMonthPool.remaining)}</strong>
            <small>
              {teamMonthPool.isOver
                ? `Melebihi saldo sebesar ${currency.format(Math.abs(teamMonthPool.remaining))}`
                : `Tersisa ${Math.max(0, 100 - teamMonthPool.usagePct)}% dari ${currency.format(
                    activeCashAdvance
                  )}`}
            </small>
          </div>
        </div>

        {/* Rincian Pencairan dari Total yang Terpakai */}
        <div className="exp-pool-breakdown-wrap">
          <div className="exp-pool-breakdown-head">
            <span>
              Rincian Status dari Terpakai ({currency.format(teamMonthPool.approvedTotal)}):
            </span>
            {teamMonthPool.pendingCount > 0 && (
              <span className="exp-pool-pending-pill">
                Menunggu Review FC (belum potong saldo): {teamMonthPool.pendingCount} nota (
                {currency.format(teamMonthPool.pendingTotal)})
              </span>
            )}
          </div>

          <div className="exp-pool-breakdown-grid">
            <div className="exp-pool-subcard cair">
              <div className="exp-pool-subcard-left">
                <div className="exp-pool-subcard-title">
                  <span className="exp-pool-dot cair" />
                  Sudah Cair (Selesai)
                </div>
                <small>
                  {teamMonthPool.disbursedCount} nota sudah ditransfer &amp; ada bukti TF
                </small>
              </div>
              <strong className="exp-pool-subcard-amount">
                {currency.format(teamMonthPool.disbursedTotal)}
              </strong>
            </div>

            <div className="exp-pool-subcard unpaid">
              <div className="exp-pool-subcard-left">
                <div className="exp-pool-subcard-title">
                  <span className="exp-pool-dot unpaid" />
                  Belum Cair (Proses / Approved)
                </div>
                <small>
                  {teamMonthPool.unpaidCount} nota menunggu pencairan ({teamMonthPool.prosesCount}{" "}
                  Proses • {teamMonthPool.approvedOnlyCount} Approved)
                </small>
              </div>
              <strong className="exp-pool-subcard-amount">
                {currency.format(teamMonthPool.unpaidTotal)}
              </strong>
            </div>
          </div>
        </div>

        <div className="exp-pool-bar-wrap">
          <div className="exp-pool-bar-meta">
            <div className="exp-pool-legend">
              <span className="exp-pool-legend-item">
                <span className="exp-pool-dot cair" />
                Sudah Cair: {currency.format(teamMonthPool.disbursedTotal)}
              </span>
              <span className="exp-pool-legend-item">
                <span className="exp-pool-dot unpaid" />
                Belum Cair: {currency.format(teamMonthPool.unpaidTotal)}
              </span>
            </div>
            <span
              style={{
                color: teamMonthPool.isOver
                  ? "#dc2626"
                  : teamMonthPool.usagePct >= 80
                  ? "#b45309"
                  : "#047857",
                fontWeight: 700,
              }}
            >
              {teamMonthPool.isOver
                ? `Over Budget +${currency.format(Math.abs(teamMonthPool.remaining))}`
                : `Terpakai ${teamMonthPool.usagePct}% • Sisa ${Math.max(
                    0,
                    100 - teamMonthPool.usagePct
                  )}%`}
            </span>
          </div>
          <div className="exp-pool-bar-track">
            {teamMonthPool.isOver ? (
              <div className="exp-pool-bar-fill over" style={{ width: "100%" }} />
            ) : (
              <>
                {teamMonthPool.disbursedPct > 0 && (
                  <div
                    className="exp-pool-bar-fill cair"
                    style={{ width: `${teamMonthPool.disbursedPct}%` }}
                  />
                )}
                {teamMonthPool.unpaidPct > 0 && (
                  <div
                    className="exp-pool-bar-fill unpaid"
                    style={{ width: `${teamMonthPool.unpaidPct}%` }}
                  />
                )}
              </>
            )}
          </div>
        </div>

        {teamMonthPool.isOver && (
          <div className="exp-over-alert-box">
            <AlertTriangle size={18} />
            <div>
              <strong>
                PERINGATAN MERAH: Total Klaim Approved Melebihi Saldo Cash Advance!
              </strong>{" "}
              Total klaim tim yang disetujui pada <strong>{activeMonthLabel}</strong> (
              {currency.format(teamMonthPool.approvedTotal)}) telah melebihi Cash Advance bulan ini
              ({currency.format(activeCashAdvance)}) sebesar{" "}
              <strong>{currency.format(Math.abs(teamMonthPool.remaining))}</strong>.{" "}
              {canApprove
                ? "Silakan cek kembali rincian nota atau sesuaikan saldo Cash Advance bulan ini."
                : "Mohon koordinasikan dengan FC untuk pengajuan nota berikutnya."}
            </div>
          </div>
        )}
      </section>

      {/* Ringkasan Klaim Personal (Khusus MD / MDPS / Salesman di bawah saldo kas bersama) */}
      {!canApprove && (
        <section className="exp-personal-strip">
          <div className="exp-personal-mini">
            <strong style={{ color: "#1d4ed8" }}>
              {currency.format(categorySummary.approvedTotal)}
            </strong>
            <span>
              Klaim Approved Saya ({categorySummary.approvedCount} nota)
              {canClaimParkir
                ? ` • Parkir ${currency.format(categorySummary.parkir)} • ATK ${currency.format(
                    categorySummary.atk
                  )} • Print ${currency.format(categorySummary.print)}`
                : ` • ATK ${currency.format(categorySummary.atk)} • Print ${currency.format(
                    categorySummary.print
                  )}`}
            </span>
          </div>
          <div className="exp-personal-mini">
            <strong style={{ color: "#047857" }}>
              {currency.format(categorySummary.disbursedTotal)}
            </strong>
            <span>Sudah Cair / Selesai ({categorySummary.disbursedCount} nota)</span>
          </div>
          <div className="exp-personal-mini">
            <strong style={{ color: "#b45309" }}>
              {currency.format(categorySummary.unpaidApprovedTotal)}
            </strong>
            <span>
              Menunggu Pencairan ({categorySummary.unpaidApprovedCount} nota)
              {categorySummary.pendingCount > 0
                ? ` • Pending FC: ${currency.format(categorySummary.pendingTotal)} (${
                    categorySummary.pendingCount
                  } nota)`
                : ""}
            </span>
          </div>
        </section>
      )}

      {/* Banner Wajib Refund TF (Muncul bagi User yang notanya ditolak setelah cair) */}
      {myPendingRefunds.length > 0 && (
        <section className="exp-refund-banner">
          <div className="exp-refund-banner-head">
            <AlertTriangle size={17} color="#dc2626" />
            <span>
              WAJIB REFUND TRANSFER ({myPendingRefunds.length} Nota) - Lampiran Nota Cair Tidak
              Sesuai
            </span>
          </div>
          {myPendingRefunds.map((rf) => (
            <div key={rf.id} className="exp-refund-banner-item">
              <div>
                <strong>
                  {rf.id} ({normalizeExpenseType(rf.type).type}) • {currency.format(rf.amount)}
                </strong>{" "}
                - Alasan FC: <em>{rf.rejectionReason || "Lampiran tidak sesuai"}</em>
                <div style={{ fontSize: 11.5, color: "#1d4ed8", marginTop: 2 }}>
                  Transfer pengembalian ke:{" "}
                  <strong>{rf.refundBankInfo || "Rekening Kas FC (hubungi FC)"}</strong>
                </div>
              </div>
              <button
                type="button"
                className="btn-table-action danger"
                onClick={() => openUploadRefundModal(rf)}
              >
                <Upload size={12} /> Upload Bukti Refund TF
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Banner Verifikasi Bukti Refund untuk FC */}
      {fcSubmittedRefunds.length > 0 && (
        <section className="exp-refund-banner verify">
          <div className="exp-refund-banner-head">
            <AlertTriangle size={17} color="#4338ca" />
            <span>
              Bukti Refund TF Menunggu Verifikasi FC ({fcSubmittedRefunds.length} Nota)
            </span>
          </div>
          {fcSubmittedRefunds.map((rf) => (
            <div key={rf.id} className="exp-refund-banner-item">
              <div>
                <strong>
                  {rf.employee} • {rf.id} ({currency.format(rf.amount)})
                </strong>{" "}
                telah upload bukti transfer pengembalian ke{" "}
                <strong>{rf.refundBankInfo || "rekening kas FC"}</strong>
              </div>
              <div className="action-buttons-cell">
                {rf.refundProofKey && (
                  <button
                    type="button"
                    className="btn-table-action outline"
                    onClick={() =>
                      void handleViewMedia(
                        `Bukti Refund TF ${rf.id} - ${rf.employee}`,
                        rf.refundProofKey,
                        rf.refundProofName || "Bukti Refund",
                        rf
                      )
                    }
                  >
                    <Eye size={12} /> Lihat Bukti Refund
                  </button>
                )}
                <button
                  type="button"
                  className="btn-table-action green"
                  onClick={async () => {
                    const ok = await appConfirm({
                      tone: "info",
                      title: `Verifikasi Refund ${rf.id} Diterima?`,
                      message: `Pastikan dana pengembalian sebesar ${currency.format(
                        rf.amount
                      )} dari ${rf.employee} sudah masuk ke rekening ${
                        rf.refundBankInfo || "kas FC"
                      }.`,
                      confirmLabel: "Ya, Refund Diterima",
                    });
                    if (!ok) return;
                    const next = await verifyExpenseRefund(rf.id, account, true);
                    setClaims(next);
                    onToast(`Refund ${rf.id} diverifikasi diterima!`);
                  }}
                >
                  <Check size={12} /> Verifikasi Diterima
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Sub-Tabs & Filter 1 Baris Sejajar Presisi */}
      <div className="skp-toolbar-row">
        <div className="role-tabs-segmented">
          <button className={tab === "claims" ? "active" : ""} onClick={() => setTab("claims")}>
            Daftar Nota Klaim ({scopedClaims.length})
          </button>
          <button className={tab === "rekap" ? "active" : ""} onClick={() => setTab("rekap")}>
            Rekap Per Orang ({rekapPerPerson.length})
          </button>
        </div>

        <div className="skp-toolbar-filters">
          <div className="skp-search-input-wrap">
            <Search size={14} />
            <input
              placeholder="Cari nama, catatan, ID nota..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {canApprove && (
            <div className="skp-filter-select-wrap">
              <SearchableSelect
                compact
                clearable
                value={areaFilter}
                onChange={setAreaFilter}
                placeholder="Semua Area"
                options={[
                  { value: "ALL", label: "Semua Area" },
                  ...areaOptions.map((a) => ({ value: a, label: a })),
                ]}
              />
            </div>
          )}
          <div className="skp-filter-select-wrap status">
            <SearchableSelect
              compact
              clearable
              value={statusFilter}
              onChange={setStatusFilter}
              placeholder="Semua Status"
              options={[
                { value: "ALL", label: "Semua Status" },
                { value: "Draft", label: "Draft" },
                { value: "Pending", label: "Pending" },
                { value: "Approved", label: "Approved" },
                { value: "Proses", label: "Proses" },
                { value: "Selesai", label: "Selesai (Cair)" },
                { value: "Rejected", label: "Rejected" },
              ]}
            />
          </div>
        </div>
      </div>

      {/* TAB 1: DAFTAR NOTA KLAIM */}
      {tab === "claims" && (
        <article className="panel">
          <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="panel-title">Daftar Nota Klaim</h2>
              <div className="skp-rekap-quick-pills">
                {(canClaimParkir
                  ? [
                      { key: "ALL", label: "Semua Jenis" },
                      { key: "ATK", label: "ATK" },
                      { key: "PARKIR", label: "Parkir" },
                      { key: "PRINT", label: "Print" },
                    ]
                  : [
                      { key: "ALL", label: "Semua Jenis" },
                      { key: "ATK", label: "ATK" },
                      { key: "PRINT", label: "Print" },
                    ]
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    className={`skp-quick-filter-pill ${filterType === pill.key ? "active" : ""}`}
                    onClick={() => setFilterType(pill.key)}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {canApprove && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ width: 210 }}>
                  <SearchableSelect
                    compact
                    clearable
                    value={employeeFilter}
                    onChange={setEmployeeFilter}
                    placeholder="Semua Karyawan"
                    options={[
                      { value: "ALL", label: "Semua Karyawan" },
                      ...uniqueEmployees.map((emp) => ({
                        value: emp,
                        label: emp,
                      })),
                    ]}
                  />
                </div>
                <button
                  type="button"
                  className={selectMode ? "btn-primary-action" : "btn-soft-action"}
                  style={{ height: 36 }}
                  onClick={() => {
                    if (selectMode) {
                      setSelectMode(false);
                      setSelectedIds([]);
                    } else {
                      setSelectMode(true);
                    }
                  }}
                >
                  <CheckSquare size={14} /> {selectMode ? "Selesai Pilih" : "Pilih Massal"}
                </button>
              </div>
            )}
          </div>

          {/* Bulk Action Bar saat mode Pilih Massal aktif */}
          {canApprove && selectMode && (
            <div className="exp-bulk-bar">
              <div className="exp-bulk-bar-left">
                <span className="exp-bulk-count-pill">
                  <CheckSquare size={12} /> {selectedIds.length} nota dipilih
                </span>
                <button
                  type="button"
                  className="btn-table-action outline"
                  onClick={() => setSelectedIds(claimsWithBalance.map((c) => c.id))}
                  disabled={claimsWithBalance.length === 0}
                >
                  Pilih Semua ({claimsWithBalance.length})
                </button>
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    className="btn-table-action outline"
                    onClick={() => setSelectedIds([])}
                  >
                    Bersihkan Pilihan
                  </button>
                )}
              </div>

              <div className="exp-bulk-bar-actions">
                <button
                  type="button"
                  className="btn-table-action indigo"
                  disabled={selectedIds.length === 0}
                  onClick={() => openBulkActionModal("cancel_proses")}
                  title="Batalkan status Proses kembali ke Approved untuk nota yang dicentang"
                >
                  <RotateCcw size={12} /> Cancel Proses
                </button>
                <button
                  type="button"
                  className="btn-table-action amber"
                  disabled={selectedIds.length === 0}
                  onClick={() => openBulkActionModal("cancel_approve")}
                  title="Batalkan status Approved untuk nota yang dicentang"
                >
                  <RotateCcw size={12} /> Cancel Approve
                </button>
                <button
                  type="button"
                  className="btn-table-action teal"
                  disabled={selectedIds.length === 0}
                  onClick={() => openBulkActionModal("cancel_cair")}
                  title="Batalkan status Selesai (Cair) kembali ke Proses"
                >
                  <RotateCcw size={12} /> Cancel Cair
                </button>
                {claimsWithBalance.some((c) => c.status === "Rejected") && (
                  <button
                    type="button"
                    className="btn-table-action violet"
                    disabled={selectedIds.length === 0}
                    onClick={() => openBulkActionModal("cancel_reject")}
                    title="Batalkan status Rejected kembali ke Pending"
                  >
                    <RotateCcw size={12} /> Cancel Reject
                  </button>
                )}
                <button
                  type="button"
                  className="btn-table-action danger"
                  disabled={selectedIds.length === 0}
                  onClick={() => openBulkActionModal("delete")}
                  title="Hapus permanen nota yang dicentang"
                >
                  <Trash2 size={12} /> Hapus Terpilih
                </button>
              </div>
            </div>
          )}

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {canApprove && selectMode && (
                    <th style={{ width: 38, textAlign: "center" }}>
                      <input
                        type="checkbox"
                        className="exp-bulk-checkbox"
                        checked={allPageSelected}
                        onChange={toggleSelectPage}
                        title="Pilih / batal pilih semua di halaman ini"
                      />
                    </th>
                  )}
                  <th>No</th>
                  <th>Tanggal</th>
                  <th>Jenis &amp; Keterangan</th>
                  <th>Posisi &amp; Area</th>
                  <th>Claim An.</th>
                  <th>Nominal Claim</th>
                  {canApprove && <th>Sisa Balance</th>}
                  <th>Bukti Nota / TF</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedClaims.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canApprove ? (selectMode ? 11 : 10) : 9}
                      style={{ textAlign: "center", padding: 28 }}
                      className="muted-text"
                    >
                      Belum ada klaim nota expenses sesuai filter saat ini. Klik{" "}
                      <strong>"Input Nota Baru"</strong> untuk menambahkan klaim.
                    </td>
                  </tr>
                ) : (
                  paginatedClaims.map((item, idx) => {
                    const cat = normalizeExpenseType(item.type).type;
                    const mine = isOwnerOf(item);
                    const rowNum = (page - 1) * pageSize + idx + 1;
                    const isChecked = selectedIds.includes(item.id);
                    return (
                      <tr
                        key={item.id}
                        className={selectMode && isChecked ? "exp-row-selected" : undefined}
                      >
                        {canApprove && selectMode && (
                          <td style={{ textAlign: "center" }}>
                            <input
                              type="checkbox"
                              className="exp-bulk-checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectOne(item.id)}
                            />
                          </td>
                        )}
                        <td>{rowNum}</td>
                        <td>
                          <strong>{item.date}</strong>
                          <br />
                          <small className="muted-text">
                            {item.id}
                            {item.createdAt
                              ? ` • ${new Date(item.createdAt).toLocaleTimeString("id-ID", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: false,
                                })}`
                              : ""}
                          </small>
                        </td>
                        <td>
                          <span className={`expense-type-badge ${cat.toLowerCase()}`}>{cat}</span>
                          {item.notes && (
                            <div
                              className="muted-text cell-text-wrap"
                              style={{ fontSize: 11.5, maxWidth: 200, marginTop: 3 }}
                            >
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
                          <strong>
                            {item.amount > 0 ? currency.format(item.amount) : "Rp 0"}
                          </strong>
                        </td>
                        {canApprove && (
                          <td>
                            <strong
                              style={{
                                color: item.runningBalance < 0 ? "#dc2626" : undefined,
                              }}
                            >
                              {currency.format(item.runningBalance)}
                            </strong>
                          </td>
                        )}
                        <td>
                          <div className="action-buttons-cell">
                            {(item.receiptKey || item.receiptName || item.receiptPhoto) && (
                              <button
                                className="btn-table-action outline"
                                onClick={() =>
                                  void handleViewMedia(
                                    `Foto Nota ${item.id} (${cat})`,
                                    item.receiptKey,
                                    item.receiptName || item.receiptPhoto,
                                    item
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
                                    item.transferProof,
                                    item
                                  )
                                }
                              >
                                <Eye size={12} /> TF
                              </button>
                            )}
                            {item.refundProofKey && (
                              <button
                                className="btn-table-action indigo"
                                onClick={() =>
                                  void handleViewMedia(
                                    `Bukti Refund TF ${item.id} - ${item.employee}`,
                                    item.refundProofKey,
                                    item.refundProofName || "Bukti Refund",
                                    item
                                  )
                                }
                                title="Lihat bukti transfer pengembalian (refund)"
                              >
                                <Eye size={12} /> Refund
                              </button>
                            )}
                          </div>
                        </td>
                        <td>
                          <StatusBadge status={item.status} />
                          {item.refundRequired && (
                            <div>
                              {item.refundStatus === "waiting_user" && (
                                <span
                                  className="exp-refund-pill waiting"
                                  title={`Wajib transfer refund ke: ${item.refundBankInfo || "Rekening FC"}`}
                                >
                                  Wajib Refund TF
                                </span>
                              )}
                              {item.refundStatus === "submitted" && (
                                <span className="exp-refund-pill submitted">
                                  Cek Bukti Refund
                                </span>
                              )}
                              {item.refundStatus === "verified" && (
                                <span className="exp-refund-pill verified">
                                  Refund Selesai ✓
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="action-buttons-cell">
                            {canApprove && item.status === "Pending" && (
                              <>
                                <button
                                  className="btn-table-action green"
                                  onClick={async () => {
                                    const itemPeriod = item.periodKey || currentMonthKey;
                                    const targetMonthCap = getCashAdvanceForMonth(
                                      itemPeriod,
                                      monthlyCashAdvanceMap
                                    );
                                    const monthApproved = claims
                                      .filter(
                                        (c) =>
                                          c.periodKey === itemPeriod &&
                                          isExpenseStatusCountedInBalance(c.status)
                                      )
                                      .reduce((s, c) => s + c.amount, 0);
                                    const projected = monthApproved + item.amount;
                                    if (projected > targetMonthCap) {
                                      const proceed = await appConfirm({
                                        tone: "danger",
                                        title: "PERINGATAN: Melebihi Saldo Cash Advance!",
                                        message: `Jika klaim ${item.id} (${currency.format(
                                          item.amount
                                        )}) disetujui, total klaim Approved periode ${formatExpensePeriodLabel(itemPeriod)} menjadi ${currency.format(
                                          projected
                                        )} - melebihi saldo Cash Advance bulan tersebut (${currency.format(
                                          targetMonthCap
                                        )}) sebesar ${currency.format(
                                          projected - targetMonthCap
                                        )}. Tetap lanjutkan Approve?`,
                                        confirmLabel: "Ya, Tetap Approve",
                                      });
                                      if (!proceed) return;
                                    }
                                    const next = await reviewExpenseClaim(item.id, account, true);
                                    setClaims(next);
                                    onToast(
                                      `Klaim ${item.id} disetujui FC! Saldo kas otomatis berkurang.`
                                    );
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
                                      message: `Masukkan alasan penolakan klaim ${cat} atas nama ${item.employee}:`,
                                      inputType: "textarea",
                                      placeholder: "Contoh: Foto nota buram / nominal tidak sesuai...",
                                      confirmLabel: "Tolak Klaim",
                                    });
                                    if (reason === null) return;
                                    const next = await reviewExpenseClaim(
                                      item.id,
                                      account,
                                      false,
                                      reason
                                    );
                                    setClaims(next);
                                    onToast(`Klaim ${item.id} ditolak.`);
                                  }}
                                >
                                  <XCircle size={12} /> Tolak
                                </button>
                              </>
                            )}

                            {item.status === "Draft" && (mine || account.level === "master") && (
                              <>
                                <button
                                  type="button"
                                  className="btn-table-action green"
                                  onClick={async () => {
                                    const next = await resubmitExpenseDraft(item.id, account);
                                    setClaims(next);
                                    onToast(`Klaim ${item.id} dikirim ulang ke FC!`);
                                  }}
                                  title="Kirim ulang draft klaim ke FC"
                                >
                                  <Send size={12} /> Kirim Lagi
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action outline"
                                  onClick={() => openEditExpenseModal(item)}
                                  title="Edit draft klaim"
                                >
                                  <Edit2 size={12} /> Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={async () => {
                                    const ok = await appConfirm({
                                      tone: "danger",
                                      title: `Hapus Draft Klaim ${item.id}?`,
                                      message: `Yakin ingin menghapus permanen draft klaim ${cat} sebesar ${currency.format(
                                        item.amount
                                      )}?`,
                                      confirmLabel: "Ya, Hapus",
                                    });
                                    if (!ok) return;
                                    const next = await cancelExpenseClaim(item.id, account);
                                    setClaims(next);
                                    onToast(`Draft klaim ${item.id} dihapus.`);
                                  }}
                                  title="Hapus permanen draft klaim"
                                >
                                  <Trash2 size={12} /> Hapus
                                </button>
                              </>
                            )}

                            {item.status === "Pending" && mine && (
                              <button
                                type="button"
                                className="btn-table-action amber"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "warning",
                                    title: `Batalkan Kirim Klaim ${item.id}?`,
                                    message: `Klaim ${cat} sebesar ${currency.format(
                                      item.amount
                                    )} akan ditarik ke Draft agar Anda bisa Edit, Hapus, atau Kirim Lagi nanti.`,
                                    confirmLabel: "Ya, Tarik ke Draft",
                                  });
                                  if (!ok) return;
                                  const next = await withdrawExpenseToDraft(item.id, account);
                                  setClaims(next);
                                  onToast(`Klaim ${item.id} ditarik ke Draft.`);
                                }}
                                title="Tarik klaim kembali ke Draft sebelum direview FC"
                              >
                                <RotateCcw size={12} /> Batal Kirim
                              </button>
                            )}

                            {item.status === "Rejected" &&
                              item.refundRequired &&
                              item.refundStatus === "waiting_user" &&
                              (mine || account.level === "master") && (
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={() => openUploadRefundModal(item)}
                                  title="Upload bukti transfer pengembalian dana ke rekening FC"
                                >
                                  <Upload size={12} /> Upload Refund
                                </button>
                              )}

                            {canApprove &&
                              item.status === "Rejected" &&
                              item.refundRequired &&
                              item.refundStatus === "submitted" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-table-action green"
                                    onClick={async () => {
                                      const ok = await appConfirm({
                                        tone: "info",
                                        title: `Verifikasi Refund ${item.id} Diterima?`,
                                        message: `Konfirmasi dana refund ${currency.format(
                                          item.amount
                                        )} dari ${item.employee} sudah masuk ke ${
                                          item.refundBankInfo || "rekening kas FC"
                                        }.`,
                                        confirmLabel: "Ya, Refund Diterima",
                                      });
                                      if (!ok) return;
                                      const next = await verifyExpenseRefund(
                                        item.id,
                                        account,
                                        true
                                      );
                                      setClaims(next);
                                      onToast(`Refund ${item.id} diverifikasi diterima!`);
                                    }}
                                  >
                                    <Check size={12} /> ACC Refund
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-table-action danger"
                                    onClick={async () => {
                                      const note = await appPrompt({
                                        tone: "danger",
                                        title: `Tolak Bukti Refund ${item.id}?`,
                                        message:
                                          "Masukkan alasan kenapa bukti refund perlu diupload ulang oleh user:",
                                        inputType: "textarea",
                                        placeholder: "Contoh: Nominal / rekening tujuan tidak sesuai...",
                                        confirmLabel: "Minta Upload Ulang",
                                      });
                                      if (note === null) return;
                                      const next = await verifyExpenseRefund(
                                        item.id,
                                        account,
                                        false,
                                        note
                                      );
                                      setClaims(next);
                                      onToast(
                                        `Bukti refund ${item.id} ditolak, user diminta upload ulang.`
                                      );
                                    }}
                                  >
                                    <XCircle size={12} /> Tolak Bukti
                                  </button>
                                </>
                              )}

                            {canApprove && item.status === "Rejected" && !item.refundRequired && (
                              <button
                                type="button"
                                className="btn-table-action violet"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "warning",
                                    title: `Batalkan Penolakan ${item.id}?`,
                                    message: `Status Rejected pada klaim ${cat} atas nama ${item.employee} (${currency.format(
                                      item.amount
                                    )}) akan dibatalkan dan dikembalikan ke Pending agar bisa direview ulang.`,
                                    confirmLabel: "Ya, Cancel Reject",
                                  });
                                  if (!ok) return;
                                  const next = await revertExpenseStatus(
                                    item.id,
                                    account,
                                    "Pending"
                                  );
                                  setClaims(next);
                                  onToast(`Penolakan klaim ${item.id} dibatalkan (kembali ke Pending).`);
                                }}
                                title="Batalkan penolakan dan kembalikan ke Pending"
                              >
                                <RotateCcw size={12} /> Cancel Reject
                              </button>
                            )}

                            {canApprove && item.status === "Approved" && (
                              <>
                                <button
                                  type="button"
                                  className="btn-table-action green"
                                  onClick={() => openUploadTfModal({ singleClaimId: item.id })}
                                  title="Upload bukti transfer untuk transaksi ini"
                                >
                                  <Upload size={12} /> Upload TF
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action amber"
                                  onClick={async () => {
                                    const nextStatus = item.role === "FC" ? "Draft" : "Pending";
                                    const ok = await appConfirm({
                                      tone: "warning",
                                      title: `Batalkan Approve ${item.id}?`,
                                      message: `Klaim ${cat} atas nama ${item.employee} (${currency.format(
                                        item.amount
                                      )}) akan dikembalikan ke status ${nextStatus} dan saldo kas otomatis bertambah kembali.`,
                                      confirmLabel: "Ya, Batal Approve",
                                    });
                                    if (!ok) return;
                                    const next = await revertExpenseStatus(
                                      item.id,
                                      account,
                                      nextStatus
                                    );
                                    setClaims(next);
                                    onToast(
                                      `Approve klaim ${item.id} dibatalkan (kembali ke ${nextStatus} & saldo kas dikembalikan).`
                                    );
                                  }}
                                  title="Batalkan Approve (kembalikan ke belum di-approve & pulihkan saldo kas)"
                                >
                                  <RotateCcw size={12} /> Cancel Approve
                                </button>
                              </>
                            )}

                            {canApprove && item.status === "Proses" && (
                              <>
                                <button
                                  className="btn-table-action green"
                                  onClick={() => openUploadTfModal({ singleClaimId: item.id })}
                                  title="Upload bukti transfer untuk transaksi ini"
                                >
                                  <Upload size={12} /> Upload TF
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action indigo"
                                  onClick={async () => {
                                    const ok = await appConfirm({
                                      tone: "warning",
                                      title: `Batalkan Proses Rekap ${item.id}?`,
                                      message: `Klaim ${item.id} akan dikembalikan dari status Proses ke Approved.`,
                                      confirmLabel: "Ya, Batal Proses",
                                    });
                                    if (!ok) return;
                                    const next = await revertExpenseStatus(
                                      item.id,
                                      account,
                                      "Approved"
                                    );
                                    setClaims(next);
                                    onToast(`Klaim ${item.id} dikembalikan ke status Approved.`);
                                  }}
                                >
                                  <RotateCcw size={12} /> Cancel Proses
                                </button>
                              </>
                            )}

                            {canApprove && item.status === "Selesai" && (
                              <button
                                type="button"
                                className="btn-table-action teal"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "warning",
                                    title: `Batalkan Status Cair ${item.id}?`,
                                    message: `Status Selesai & bukti transfer pada klaim ${item.id} akan dibatalkan dan dikembalikan ke status Proses.`,
                                    confirmLabel: "Ya, Batal Cair",
                                  });
                                  if (!ok) return;
                                  const next = await revertExpenseStatus(
                                    item.id,
                                    account,
                                    "Proses"
                                  );
                                  setClaims(next);
                                  onToast(`Status cair ${item.id} dibatalkan (kembali ke Proses).`);
                                }}
                              >
                                <RotateCcw size={12} /> Cancel Cair
                              </button>
                            )}

                            {canApprove && item.status !== "Draft" && (
                              <>
                                <button
                                  type="button"
                                  className="btn-table-action outline"
                                  onClick={() => openEditExpenseModal(item)}
                                  title={`Edit klaim ${item.id}`}
                                >
                                  <Edit2 size={12} /> Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={async () => {
                                    const ok = await appConfirm({
                                      tone: "danger",
                                      title: `Hapus Klaim ${item.id}?`,
                                      message: `Yakin ingin menghapus permanen klaim ${cat} atas nama ${item.employee} (${currency.format(
                                        item.amount
                                      )})?`,
                                      confirmLabel: "Ya, Hapus",
                                    });
                                    if (!ok) return;
                                    const next = await cancelExpenseClaim(item.id, account);
                                    setClaims(next);
                                    onToast(`Klaim ${item.id} berhasil dihapus.`);
                                  }}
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
            totalItems={claimsWithBalance.length}
            currentPage={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="nota klaim"
          />
        </article>
      )}

      {/* TAB 2: REKAP PER ORANG (PARKIR, ATK, PRINT & TOTAL) */}
      {tab === "rekap" && (
        <article className="panel">
          <div className="panel-top-row">
            <h2 className="panel-title">
              Rekap Expenses per Orang (Parkir, ATK, Print &amp; Status Nota)
            </h2>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {rekapTotals.draftCount > 0 && (
                <span className="exp-pool-pending-pill">
                  Draft: {rekapTotals.draftCount} nota ({currency.format(rekapTotals.draftTotal)})
                </span>
              )}
              {rekapTotals.pendingCount > 0 && (
                <span className="exp-pool-pending-pill">
                  Pending Review FC: {rekapTotals.pendingCount} nota (
                  {currency.format(rekapTotals.pendingTotal)})
                </span>
              )}
              <span className="count-pill">{rekapPerPerson.length} Orang</span>
            </div>
          </div>

          {/* 4 Kartu Pemecahan 1-to-1: Total Approved = Belum Proses + Sedang Proses + Sudah Cair */}
          <div className="exp-rekap-progress-strip">
            <div className="exp-rekap-stat">
              <span className="exp-rekap-stat-label">Total Nota Approved</span>
              <strong>{rekapTotals.approvedCount} Nota</strong>
              <small>Total nominal {currency.format(rekapTotals.approvedTotal)}</small>
            </div>

            <div
              className={`exp-rekap-stat ${
                rekapTotals.approvedOnlyCount > 0 ? "warn" : ""
              }`}
            >
              <span className="exp-rekap-stat-label">Belum Proses Rekap (Approved)</span>
              <strong>{rekapTotals.approvedOnlyCount} Nota</strong>
              <small>
                {rekapTotals.approvedOnlyCount > 0
                  ? `${currency.format(rekapTotals.approvedOnlyTotal)} - belum klik Proses Rekap`
                  : "Semua nota Approved sudah diproses"}
              </small>
            </div>

            <div className="exp-rekap-stat indigo">
              <span className="exp-rekap-stat-label">Sedang Proses (Tunggu TF)</span>
              <strong>{rekapTotals.prosesCount} Nota</strong>
              <small>
                {rekapTotals.prosesCount > 0
                  ? `${currency.format(rekapTotals.prosesTotal)} - menunggu upload bukti TF`
                  : "Tidak ada nota menunggu TF"}
              </small>
            </div>

            <div className="exp-rekap-stat ok">
              <span className="exp-rekap-stat-label">Sudah Cair (Selesai)</span>
              <strong>{rekapTotals.selesaiCount} Nota</strong>
              <small>
                {rekapTotals.selesaiCount > 0
                  ? `${currency.format(rekapTotals.selesaiTotal)} - sudah ditransfer`
                  : "Belum ada nota yang cair"}
              </small>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Nama Manpower</th>
                  <th>Posisi &amp; Area</th>
                  <th>Parkir</th>
                  <th>ATK</th>
                  <th>Print</th>
                  <th>Total Approved</th>
                  <th>Pending</th>
                  <th>Rincian Nota</th>
                  <th>Catatan</th>
                  <th>Aksi / PDF</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRekap.length === 0 ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                      Belum ada rekap klaim pada filter ini.
                    </td>
                  </tr>
                ) : (
                  paginatedRekap.map((p, idx) => (
                    <tr key={p.employee}>
                      <td>{(rekapPage - 1) * rekapPageSize + idx + 1}</td>
                      <td>
                        <strong>{p.employee}</strong>
                      </td>
                      <td>
                        <div>{p.position}</div>
                        <small className="muted-text">{p.area}</small>
                      </td>
                      <td>{currency.format(p.parkir)}</td>
                      <td>{currency.format(p.atk)}</td>
                      <td>{currency.format(p.print)}</td>
                      <td>
                        <strong style={{ color: "#047857" }}>
                          {currency.format(p.totalApproved)}
                        </strong>
                      </td>
                      <td className="muted-text">
                        {p.pendingTotal > 0 ? (
                          <div>
                            <strong>{currency.format(p.pendingTotal)}</strong>
                            <br />
                            <small>{p.pendingCount} nota</small>
                          </div>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>
                        {p.approvedCount > 0 || p.draftCount > 0 ? (
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                              {p.approvedCount} Nota Approved
                            </div>
                            <div className="exp-rekap-pills-wrap">
                              {p.draftCount > 0 && (
                                <span
                                  className="exp-rekap-pill draft"
                                  title={`${p.draftCount} nota (${currency.format(
                                    p.draftTotal
                                  )}) masih berstatus Draft`}
                                >
                                  Draft: {p.draftCount}
                                </span>
                              )}
                              {p.approvedOnlyCount > 0 && (
                                <span
                                  className="exp-rekap-pill warn"
                                  title={`${p.approvedOnlyCount} nota (${currency.format(
                                    p.approvedOnlyTotal
                                  )}) masih Approved dan belum diproses pencairan`}
                                >
                                  Belum Proses: {p.approvedOnlyCount}
                                </span>
                              )}
                              {p.prosesCount > 0 && (
                                <span
                                  className="exp-rekap-pill indigo"
                                  title={`${p.prosesCount} nota (${currency.format(
                                    p.prosesTotal
                                  )}) sedang proses menunggu bukti TF`}
                                >
                                  Proses: {p.prosesCount}
                                </span>
                              )}
                              {p.selesaiCount > 0 && (
                                <span
                                  className="exp-rekap-pill ok"
                                  title={`${p.selesaiCount} nota (${currency.format(
                                    p.selesaiTotal
                                  )}) sudah cair / selesai`}
                                >
                                  Cair: {p.selesaiCount}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="muted-text">0 Nota Approved</span>
                        )}
                      </td>
                      <td>
                        <div className="exp-rekap-note-list">
                          {p.draftCount > 0 && (
                            <span className="exp-rekap-note-line draft">
                              • {p.draftCount} nota masih Draft ({currency.format(p.draftTotal)}) -
                              belum dikirim ulang
                            </span>
                          )}
                          {p.pendingCount > 0 && (
                            <span className="exp-rekap-note-line pending">
                              • {p.pendingCount} nota menunggu verifikasi FC
                            </span>
                          )}
                          {p.approvedOnlyCount > 0 && (
                            <span className="exp-rekap-note-line unprocessed">
                              • {p.approvedOnlyCount} nota belum diproses rekap
                            </span>
                          )}
                          {p.prosesCount > 0 && (
                            <span className="exp-rekap-note-line proses">
                              • {p.prosesCount} nota menunggu upload bukti TF
                            </span>
                          )}
                          {p.rejectedCount > 0 && (
                            <span className="exp-rekap-note-line rejected">
                              • {p.rejectedCount} nota ditolak FC
                            </span>
                          )}
                          {p.draftCount === 0 &&
                            p.pendingCount === 0 &&
                            p.approvedOnlyCount === 0 &&
                            p.prosesCount === 0 &&
                            p.selesaiCount > 0 && (
                              <span className="exp-rekap-note-line done">
                                ✓ Semua klaim sudah cair
                              </span>
                            )}
                          {p.draftCount === 0 &&
                            p.pendingCount === 0 &&
                            p.approvedOnlyCount === 0 &&
                            p.prosesCount === 0 &&
                            p.selesaiCount === 0 &&
                            p.rejectedCount === 0 && (
                              <span className="muted-text">-</span>
                            )}
                        </div>
                      </td>
                      <td>
                        <div className="action-buttons-cell">
                          {canApprove && (p.prosesCount > 0 || p.approvedOnlyCount > 0) && (
                            <button
                              type="button"
                              className="btn-table-action green"
                              onClick={() => openUploadTfModal({ employee: p.employee })}
                              title={`Upload bukti transfer untuk ${p.employee} (bisa ceklis nota yang ditransfer)`}
                            >
                              <Upload size={12} /> Upload TF (
                              {p.prosesCount > 0 ? p.prosesCount : p.approvedOnlyCount})
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => {
                              setReviewScope("unpaid");
                              setReviewEmployee(p.employee);
                            }}
                            title={`Review rekap & bukti nota milik ${p.employee}`}
                          >
                            <Eye size={12} /> Review
                          </button>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={async () => {
                              await downloadPersonalExpensePdf(
                                p.employee,
                                scopedClaims,
                                activePeriodLabel
                              );
                              onToast(`PDF Rekap Expenses (${p.employee}) berhasil didownload!`);
                            }}
                          >
                            <Download size={12} /> Unduh PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            totalItems={rekapPerPerson.length}
            currentPage={rekapPage}
            pageSize={rekapPageSize}
            onPageChange={setRekapPage}
            onPageSizeChange={setRekapPageSize}
            itemLabel="manpower"
          />
        </article>
      )}

      {/* Modal Input Nota Klaim Baru / Edit */}
      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>
                {editingExpenseId
                  ? editingIsDraft
                    ? `Edit Draft Klaim (${editingExpenseId})`
                    : `Edit Klaim Nota (${editingExpenseId})`
                  : `Input Nota Klaim Baru (${account.role})`}
              </h3>
              <button
                className="close-btn"
                onClick={() => {
                  setModalOpen(false);
                  setEditingExpenseId(null);
                  setEditingIsDraft(false);
                }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateClaim(e, true)}>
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
                  <SearchableSelect
                    value={claimType}
                    onChange={(v) => setClaimType(v as "ATK" | "PARKIR" | "PRINT")}
                    placeholder="Pilih jenis klaim..."
                    options={allowedTypeOptions}
                  />
                  <small className="muted-text" style={{ display: "block", marginTop: 4 }}>
                    {canClaimParkir
                      ? `${account.role}: dapat mengajukan Parkir, ATK, dan Print.`
                      : `${account.role}: dapat mengajukan ATK dan Print (Parkir khusus MDPS & FC).`}
                  </small>
                </div>
              </div>

              <div className="input-group">
                <label>Nominal Nota (Rupiah):</label>
                <RupiahInput
                  value={amount}
                  onChange={setAmount}
                  min={500}
                  placeholder="Contoh: 50.000"
                  required
                />
              </div>

              <div className="input-group">
                <label>Catatan Keterangan:</label>
                <input
                  placeholder="Contoh: Beli kertas, bolpoin, print surat SKP, parkir toko..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="input-group">
                <label>
                  Upload Foto Bukti Nota Fisik (
                  {editingExpenseId ? "Opsional - ganti nota" : "Wajib"}):
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleReceiptPick}
                  required={!editingExpenseId && !receiptFile}
                />
                {receiptFile && (
                  <div style={{ marginTop: 8 }}>
                    <small className="text-green">Terlampir: {receiptFile.name}</small>
                    {receiptFile.preview?.startsWith("data:image/") && (
                      <img
                        src={receiptFile.preview}
                        alt="Preview nota"
                        className="upload-thumb-img"
                        style={{
                          display: "block",
                          marginTop: 6,
                          width: "auto",
                          maxWidth: "100%",
                          maxHeight: 160,
                          objectFit: "contain",
                        }}
                      />
                    )}
                  </div>
                )}
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setModalOpen(false);
                    setEditingExpenseId(null);
                    setEditingIsDraft(false);
                  }}
                >
                  Batal
                </button>
                {editingExpenseId && editingIsDraft && (
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={(e) => void handleCreateClaim(e, false)}
                  >
                    Simpan Draft
                  </button>
                )}
                <button type="submit" className="btn-primary-action">
                  {editingExpenseId
                    ? editingIsDraft
                      ? "Simpan & Kirim Lagi ke FC"
                      : "Simpan Perubahan"
                    : "Simpan Klaim Nota"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Upload Bukti Transfer Pintar (Per Orang / Per Transaksi / Ceklis Nota) */}
      {tfModalOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1150 }}
          onClick={() => setTfModalOpen(false)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 660 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  Upload Bukti Transfer{" "}
                  {tfTargetEmployee !== "ALL" ? `- ${tfTargetEmployee}` : "(Pilih Transaksi)"}
                </h3>
                <small className="muted-text">
                  Ceklis transaksi (Proses / Approved) yang termasuk dalam 1 bukti transfer ini.
                  Semua nota terpilih otomatis mendapat bukti TF yang sama &amp; berstatus Selesai.
                </small>
              </div>
              <button className="close-btn" onClick={() => setTfModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {/* Filter Per Orang & Tombol Pilih Cepat */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 10,
              }}
            >
              <div style={{ width: 220 }}>
                <SearchableSelect
                  compact
                  value={tfTargetEmployee}
                  onChange={(val) => {
                    setTfTargetEmployee(val);
                    if (val === "ALL") {
                      setTfSelectedIds(
                        tfEligiblePool.filter((c) => c.status === "Proses").map((c) => c.id)
                      );
                    } else {
                      const empItems = tfEligiblePool.filter(
                        (c) => c.employee.toLowerCase() === val.toLowerCase()
                      );
                      const empProses = empItems.filter((c) => c.status === "Proses");
                      setTfSelectedIds(
                        (empProses.length > 0 ? empProses : empItems).map((c) => c.id)
                      );
                    }
                  }}
                  placeholder="Filter Manpower"
                  options={[
                    { value: "ALL", label: "Semua Manpower (Proses/Approved)" },
                    ...tfEmployeeOptions.map((emp) => ({ value: emp, label: emp })),
                  ]}
                />
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-table-action outline"
                  onClick={() =>
                    setTfSelectedIds(
                      tfVisibleList.filter((c) => c.status === "Proses").map((c) => c.id)
                    )
                  }
                >
                  Centang Semua Proses (
                  {tfVisibleList.filter((c) => c.status === "Proses").length})
                </button>
                <button
                  type="button"
                  className="btn-table-action outline"
                  onClick={() => setTfSelectedIds(tfVisibleList.map((c) => c.id))}
                >
                  Pilih Semua ({tfVisibleList.length})
                </button>
                <button
                  type="button"
                  className="btn-table-action outline"
                  onClick={() => setTfSelectedIds([])}
                >
                  Bersihkan
                </button>
              </div>
            </div>

            {/* Ringkasan Nominal Transfer Realtime */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
                padding: "10px 13px",
                borderRadius: 10,
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                marginBottom: 10,
              }}
            >
              <div style={{ fontSize: 12.5, color: "#065f46" }}>
                <strong>{tfSelectedSummary.chosen.length} transaksi</strong> dipilih untuk bukti TF
                ini
                {tfSelectedSummary.distinctEmployees.length === 1 && (
                  <span>
                    {" "}
                    (<strong>{tfSelectedSummary.distinctEmployees[0]}</strong>)
                  </span>
                )}
              </div>
              <strong style={{ fontSize: 16, color: "#047857" }}>
                Total TF: {currency.format(tfSelectedSummary.total)}
              </strong>
            </div>

            {tfSelectedSummary.distinctEmployees.length > 1 && (
              <div
                style={{
                  padding: "8px 11px",
                  borderRadius: 9,
                  background: "#fffbeb",
                  border: "1px solid #fcd34d",
                  color: "#92400e",
                  fontSize: 11.5,
                  marginBottom: 10,
                }}
              >
                <strong>Catatan:</strong> Kamu sedang mencentang{" "}
                <strong>{tfSelectedSummary.distinctEmployees.length} orang berbeda</strong> (
                {tfSelectedSummary.distinctEmployees.join(", ")}). Kalau bukti transfernya beda per
                anak, pilih nama manpower di filter atas dulu ya.
              </div>
            )}

            {/* Daftar Transaksi Scrollable untuk Diceklis */}
            <div className="exp-bulk-modal-list" style={{ maxHeight: 230, marginBottom: 12 }}>
              {tfVisibleList.length === 0 ? (
                <div
                  className="muted-text"
                  style={{ textAlign: "center", padding: 18, fontSize: 12.5 }}
                >
                  Tidak ada nota berstatus Proses atau Approved untuk manpower ini.
                </div>
              ) : (
                tfVisibleList.map((item) => {
                  const cat = normalizeExpenseType(item.type).type;
                  const checked = tfSelectedIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`exp-bulk-modal-item ${checked ? "checked" : "unchecked"}`}
                    >
                      <input
                        type="checkbox"
                        className="exp-bulk-checkbox"
                        checked={checked}
                        onChange={() => toggleTfSelectId(item.id)}
                      />
                      <div className="exp-bulk-modal-info">
                        <div className="exp-bulk-modal-info-top">
                          <strong>{item.id}</strong>
                          <span className={`expense-type-badge ${cat.toLowerCase()}`}>{cat}</span>
                          <span>{item.date}</span>
                          <span>•</span>
                          <strong>{item.employee}</strong>
                        </div>
                        <div className="exp-bulk-modal-info-sub">
                          {currency.format(item.amount)}
                          {item.notes ? ` • ${item.notes}` : ""}
                        </div>
                      </div>
                      <div className="exp-bulk-modal-right">
                        <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
                          {currency.format(item.amount)}
                        </strong>
                        <StatusBadge status={item.status} />
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="input-group">
              <label>Upload File Bukti Transfer (Wajib):</label>
              <input type="file" accept="image/*,.pdf" onChange={handleTfPick} />
              {tfFile && (
                <div style={{ marginTop: 6 }}>
                  <small className="text-green">Siap upload: {tfFile.name}</small>
                  {tfFile.preview?.startsWith("data:image/") && (
                    <img
                      src={tfFile.preview}
                      alt="Preview bukti TF"
                      style={{
                        display: "block",
                        marginTop: 6,
                        width: "auto",
                        maxWidth: "100%",
                        maxHeight: 130,
                        objectFit: "contain",
                        borderRadius: 8,
                        border: "1px solid #e2e8f0",
                      }}
                    />
                  )}
                </div>
              )}
            </div>

            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setTfModalOpen(false)}>
                Batal
              </button>
              <button
                className="btn-primary-action"
                style={{ background: "#059669" }}
                disabled={tfSelectedSummary.chosen.length === 0}
                onClick={async () => {
                  if (tfSelectedSummary.chosen.length === 0) {
                    await appAlert({
                      tone: "warning",
                      title: "Pilih Transaksi Dulu",
                      message:
                        "Ceklis minimal 1 transaksi yang akan dipasangkan dengan bukti transfer ini.",
                    });
                    return;
                  }
                  if (!tfFile) {
                    await appAlert({
                      tone: "warning",
                      title: "Bukti Transfer Wajib",
                      message:
                        "Silakan upload foto/PDF bukti transfer terlebih dahulu sebelum konfirmasi cair.",
                    });
                    return;
                  }
                  const targetIds = tfSelectedSummary.chosen.map((c) => c.id);
                  const next = await markExpenseDisbursed(
                    targetIds,
                    account,
                    tfFile.key,
                    tfFile.name
                  );
                  setClaims(next);
                  setTfModalOpen(false);
                  setTfFile(null);
                  setTfSelectedIds([]);
                  onToast(
                    `${targetIds.length} transaksi (${currency.format(
                      tfSelectedSummary.total
                    )}) ditandai Selesai (Cair) dengan bukti TF yang sama!`
                  );
                }}
              >
                <Upload size={14} /> Konfirmasi Cair ({tfSelectedSummary.chosen.length} Nota •{" "}
                {currency.format(tfSelectedSummary.total)})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Review Rekap Personal (Preview Lengkap di Web + Quick Review Nota Belum Approved) */}
      {reviewPersonData && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1050 }}
          onClick={() => setReviewEmployee(null)}
        >
          <div
            className="modal-card exp-review-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="exp-review-modal-head">
              <div className="exp-review-identity">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <User size={18} color="#2563eb" />
                  <h3 style={{ margin: 0, fontSize: 17 }}>
                    {reviewPersonData.employee}
                  </h3>
                  <span className="exp-review-period-pill">
                    Periode: {reviewPersonData.periodLabel}
                  </span>
                </div>
                <div className="exp-review-identity-meta">
                  <span>{reviewPersonData.position}</span>
                  <span>•</span>
                  <span>{reviewPersonData.area}</span>
                  <span>•</span>
                  <span>Total {reviewPersonData.allClaims.length} nota tercatat</span>
                </div>
              </div>
              <button
                className="close-btn"
                onClick={() => setReviewEmployee(null)}
                title="Tutup"
              >
                <X size={18} />
              </button>
            </div>

            <div className="exp-review-modal-body">
              {/* 4 Kartu Ringkasan: Rp di atas, jumlah nota di bawah */}
              <div className="exp-review-kpi-grid">
                <div className="exp-review-kpi approved">
                  <span className="exp-review-kpi-label">Nota Approved</span>
                  <strong>{currency.format(reviewPersonData.approvedTotal)}</strong>
                  <small>
                    {reviewPersonData.approvedClaims.length} nota valid
                    {reviewPersonData.approvedOnlyClaims.length > 0
                      ? ` (${reviewPersonData.approvedOnlyClaims.length} belum proses rekap)`
                      : ""}
                  </small>
                </div>

                <div className="exp-review-kpi unapproved">
                  <span className="exp-review-kpi-label">Belum Di-Approve</span>
                  <strong>{currency.format(reviewPersonData.unapprovedTotal)}</strong>
                  <small>
                    {reviewPersonData.unapprovedClaims.length} nota (
                    {reviewPersonData.pendingClaims.length} Pending •{" "}
                    {reviewPersonData.draftClaims.length} Draft)
                  </small>
                </div>

                <div className="exp-review-kpi proses">
                  <span className="exp-review-kpi-label">Proses Cair</span>
                  <strong>{currency.format(reviewPersonData.prosesTotal)}</strong>
                  <small>{reviewPersonData.prosesClaims.length} nota menunggu bukti TF</small>
                </div>

                <div className="exp-review-kpi cair">
                  <span className="exp-review-kpi-label">Sudah Cair</span>
                  <strong>{currency.format(reviewPersonData.selesaiTotal)}</strong>
                  <small>{reviewPersonData.selesaiClaims.length} nota selesai transfer</small>
                </div>
              </div>

              {/* Seksi Review Cepat Nota yang Belum Di-Approve (Pending / Draft) */}
              {reviewPersonData.unapprovedClaims.length > 0 && (
                <section className="exp-review-section pending-alert">
                  <div className="exp-review-section-head">
                    <h4 style={{ color: "#9a3412" }}>
                      <AlertTriangle size={15} color="#d97706" />
                      Perlu Dicek / Belum Di-Approve ({reviewPersonData.unapprovedClaims.length}{" "}
                      Nota • {currency.format(reviewPersonData.unapprovedTotal)})
                    </h4>
                    <small style={{ color: "#9a3412", fontWeight: 600 }}>
                      Bisa langsung cek nota &amp; Approve / Tolak di sini tanpa tutup modal
                    </small>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>No</th>
                          <th>Tanggal &amp; ID</th>
                          <th>Jenis</th>
                          <th>Keterangan</th>
                          <th>Nominal</th>
                          <th>Link Nota</th>
                          <th>Status</th>
                          <th>Aksi Cepat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reviewPersonData.unapprovedClaims.map((item, idx) => {
                          const cat = normalizeExpenseType(item.type).type;
                          const mine = isOwnerOf(item);
                          return (
                            <tr key={item.id}>
                              <td>{idx + 1}</td>
                              <td>
                                <strong>{item.date}</strong>
                                <br />
                                <small className="muted-text">{item.id}</small>
                              </td>
                              <td>
                                <span className={`expense-type-badge ${cat.toLowerCase()}`}>
                                  {cat}
                                </span>
                              </td>
                              <td>
                                <span className="cell-text-wrap" style={{ fontSize: 12 }}>
                                  {item.notes || "-"}
                                </span>
                              </td>
                              <td>
                                <strong>{currency.format(item.amount)}</strong>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="exp-review-link-btn"
                                  onClick={() =>
                                    void handleViewMedia(
                                      `Foto Nota ${item.id} (${cat})`,
                                      item.receiptKey,
                                      item.receiptName || item.receiptPhoto,
                                      item
                                    )
                                  }
                                >
                                  <Eye size={12} /> Lihat Nota
                                </button>
                              </td>
                              <td>
                                <StatusBadge status={item.status} />
                              </td>
                              <td>
                                <div className="action-buttons-cell">
                                  {canApprove && item.status === "Pending" && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn-table-action green"
                                        onClick={async () => {
                                          const itemPeriod = item.periodKey || currentMonthKey;
                                          const targetMonthCap = getCashAdvanceForMonth(
                                            itemPeriod,
                                            monthlyCashAdvanceMap
                                          );
                                          const monthApproved = claims
                                            .filter(
                                              (c) =>
                                                c.periodKey === itemPeriod &&
                                                isExpenseStatusCountedInBalance(c.status)
                                            )
                                            .reduce((s, c) => s + c.amount, 0);
                                          const projected = monthApproved + item.amount;
                                          if (projected > targetMonthCap) {
                                            const proceed = await appConfirm({
                                              tone: "danger",
                                              title: "PERINGATAN: Melebihi Saldo Cash Advance!",
                                              message: `Jika klaim ${item.id} (${currency.format(
                                                item.amount
                                              )}) disetujui, total klaim Approved periode ${formatExpensePeriodLabel(itemPeriod)} menjadi ${currency.format(
                                                projected
                                              )} - melebihi saldo Cash Advance bulan tersebut (${currency.format(
                                                targetMonthCap
                                              )}) sebesar ${currency.format(
                                                projected - targetMonthCap
                                              )}. Tetap lanjutkan Approve?`,
                                              confirmLabel: "Ya, Tetap Approve",
                                            });
                                            if (!proceed) return;
                                          }
                                          const next = await reviewExpenseClaim(
                                            item.id,
                                            account,
                                            true
                                          );
                                          setClaims(next);
                                          onToast(
                                            `Klaim ${item.id} disetujui FC! Ringkasan otomatis terupdate.`
                                          );
                                        }}
                                      >
                                        <Check size={12} /> Approve
                                      </button>
                                      <button
                                        type="button"
                                        className="btn-table-action danger"
                                        onClick={async () => {
                                          const reason = await appPrompt({
                                            tone: "danger",
                                            title: `Tolak Klaim ${item.id}?`,
                                            message: `Masukkan alasan penolakan klaim ${cat} atas nama ${item.employee}:`,
                                            inputType: "textarea",
                                            placeholder:
                                              "Contoh: Foto nota buram / nominal tidak sesuai...",
                                            confirmLabel: "Tolak Klaim",
                                          });
                                          if (reason === null) return;
                                          const next = await reviewExpenseClaim(
                                            item.id,
                                            account,
                                            false,
                                            reason
                                          );
                                          setClaims(next);
                                          onToast(`Klaim ${item.id} ditolak.`);
                                        }}
                                      >
                                        <XCircle size={12} /> Tolak
                                      </button>
                                    </>
                                  )}
                                  {item.status === "Draft" &&
                                    (mine || account.level === "master") && (
                                      <button
                                        type="button"
                                        className="btn-table-action green"
                                        onClick={async () => {
                                          const next = await resubmitExpenseDraft(item.id, account);
                                          setClaims(next);
                                          onToast(`Draft ${item.id} dikirim ulang!`);
                                        }}
                                      >
                                        <Send size={12} /> Kirim Lagi
                                      </button>
                                    )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Seksi Refund Pengembalian Dana (jika ada nota cair yang ditolak & butuh bukti refund) */}
              {reviewPersonData.refundClaims.length > 0 && (
                <section className="exp-review-section" style={{ borderColor: "#f87171", background: "#fef2f2" }}>
                  <div className="exp-review-section-head">
                    <h4 style={{ color: "#991b1b" }}>
                      <AlertTriangle size={15} color="#dc2626" />
                      Pengembalian Dana / Refund TF ({reviewPersonData.refundClaims.length} Nota)
                    </h4>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {reviewPersonData.refundClaims.map((rf) => {
                      const mine = isOwnerOf(rf);
                      return (
                        <div key={rf.id} className="exp-refund-banner-item">
                          <div>
                            <strong>
                              {rf.id} ({normalizeExpenseType(rf.type).type}) •{" "}
                              {currency.format(rf.amount)}
                            </strong>{" "}
                            - Alasan: <em>{rf.rejectionReason || "-"}</em>
                            <div style={{ fontSize: 11.5, color: "#1d4ed8", marginTop: 2 }}>
                              Rekening Refund:{" "}
                              <strong>{rf.refundBankInfo || "Rekening Kas FC"}</strong>
                            </div>
                          </div>
                          <div className="action-buttons-cell">
                            {rf.refundStatus === "waiting_user" &&
                              (mine || account.level === "master") && (
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={() => openUploadRefundModal(rf)}
                                >
                                  <Upload size={12} /> Upload Bukti Refund
                                </button>
                              )}
                            {rf.refundStatus === "submitted" && rf.refundProofKey && (
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={() =>
                                  void handleViewMedia(
                                    `Bukti Refund TF ${rf.id}`,
                                    rf.refundProofKey,
                                    rf.refundProofName || "Bukti Refund",
                                    rf
                                  )
                                }
                              >
                                <Eye size={12} /> Bukti Refund
                              </button>
                            )}
                            {canApprove && rf.refundStatus === "submitted" && (
                              <button
                                type="button"
                                className="btn-table-action green"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "info",
                                    title: `Verifikasi Refund ${rf.id} Diterima?`,
                                    message: `Konfirmasi pengembalian dana ${currency.format(
                                      rf.amount
                                    )} dari ${rf.employee} sudah masuk.`,
                                    confirmLabel: "Ya, Diterima",
                                  });
                                  if (!ok) return;
                                  const next = await verifyExpenseRefund(rf.id, account, true);
                                  setClaims(next);
                                  onToast(`Refund ${rf.id} diverifikasi diterima!`);
                                }}
                              >
                                <Check size={12} /> ACC Refund
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Tabel 1: Ringkasan Total Klaim Per Jenis (Default: Belum Cair, bisa switch ke Sudah Cair / Semua Valid; Rejected tidak masuk) */}
              <section className="exp-review-section">
                <div className="exp-review-section-head">
                  <h4>
                    Ringkasan Total Klaim per Jenis (
                    {reviewScope === "unpaid"
                      ? "Belum Cair - Approved & Proses"
                      : reviewScope === "cair"
                      ? "Sudah Cair - Selesai"
                      : "Semua Valid - Proses & Cair"}
                    )
                  </h4>
                  <div className="skp-rekap-quick-pills">
                    <button
                      type="button"
                      className={`skp-quick-filter-pill ${
                        reviewScope === "unpaid" ? "active" : ""
                      }`}
                      onClick={() => setReviewScope("unpaid")}
                    >
                      Belum Cair ({reviewPersonData.unpaidValidClaims.length})
                    </button>
                    <button
                      type="button"
                      className={`skp-quick-filter-pill ${
                        reviewScope === "cair" ? "active" : ""
                      }`}
                      onClick={() => setReviewScope("cair")}
                    >
                      Sudah Cair ({reviewPersonData.selesaiClaims.length})
                    </button>
                    <button
                      type="button"
                      className={`skp-quick-filter-pill ${
                        reviewScope === "all" ? "active" : ""
                      }`}
                      onClick={() => setReviewScope("all")}
                    >
                      Semua Valid ({reviewPersonData.approvedClaims.length})
                    </button>
                  </div>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Jenis</th>
                        <th>Jumlah Nota</th>
                        <th>Nominal</th>
                        <th>Bukti Nota</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reviewPersonData.categories.map((cat) => (
                        <tr key={cat.type}>
                          <td>
                            <span className={`expense-type-badge ${cat.type.toLowerCase()}`}>
                              {cat.label}
                            </span>
                          </td>
                          <td>
                            <strong>{cat.items.length} nota</strong>
                          </td>
                          <td>
                            <strong style={{ color: cat.total > 0 ? "#0f172a" : "#94a3b8" }}>
                              {currency.format(cat.total)}
                            </strong>
                          </td>
                          <td>
                            {cat.items.length === 0 ? (
                              <span className="muted-text">-</span>
                            ) : (
                              <div className="exp-review-thumb-strip">
                                {cat.items.map((item) => {
                                  const thumbUrl = reviewThumbs[item.id];
                                  const isPdf = isPdfUrl(
                                    thumbUrl || item.receiptKey || "",
                                    item.receiptName || item.receiptPhoto
                                  );
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      className="exp-review-thumb-btn"
                                      onClick={() =>
                                        void handleViewMedia(
                                          `Foto Nota ${item.id} (${cat.label}) - ${item.date}`,
                                          item.receiptKey,
                                          item.receiptName || item.receiptPhoto,
                                          item
                                        )
                                      }
                                      title={`Lihat bukti nota ${item.id} (${currency.format(
                                        item.amount
                                      )})`}
                                    >
                                      {thumbUrl && !isPdf ? (
                                        <img
                                          src={thumbUrl}
                                          alt={item.id}
                                          className="exp-review-thumb-img"
                                        />
                                      ) : (
                                        <span className="exp-review-thumb-pdf">
                                          <FileText size={15} />
                                        </span>
                                      )}
                                      <span>{item.id}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                      <tr style={{ background: "#f8fafc" }}>
                        <td>
                          <strong>
                            {reviewScope === "unpaid"
                              ? "TOTAL BELUM CAIR"
                              : reviewScope === "cair"
                              ? "TOTAL SUDAH CAIR"
                              : "TOTAL VALID"}
                          </strong>
                        </td>
                        <td>
                          <strong>{reviewPersonData.activeScopeClaims.length} nota</strong>
                        </td>
                        <td>
                          <strong style={{ color: "#047857", fontSize: 14 }}>
                            {currency.format(reviewPersonData.activeScopeTotal)}
                          </strong>
                        </td>
                        <td className="muted-text" style={{ fontSize: 11.5 }}>
                          Klik thumbnail di atas untuk memperbesar bukti nota
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Tabel 2: Rincian Kumpulan Nota per Kategori (ATK, Parkir, Print) - Berbentuk Link */}
              <section className="exp-review-section">
                <div className="exp-review-section-head">
                  <h4>
                    Rincian Kumpulan Nota per Kategori (
                    {reviewScope === "unpaid"
                      ? "Belum Cair"
                      : reviewScope === "cair"
                      ? "Sudah Cair"
                      : "Semua Valid"}
                    )
                  </h4>
                  <small className="muted-text">
                    Nota Rejected tidak masuk daftar ini • klik Link Nota untuk cek / verifikasi
                  </small>
                </div>

                {reviewPersonData.categories.map((cat) => (
                  <div key={cat.type} className="exp-review-cat-block">
                    <div className="exp-review-cat-head">
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className={`expense-type-badge ${cat.type.toLowerCase()}`}>
                          {cat.label}
                        </span>
                        <span>
                          Kumpulan Nota {cat.label} ({cat.items.length} nota)
                        </span>
                      </div>
                      <strong style={{ color: "#1d4ed8" }}>
                        {currency.format(cat.total)}
                      </strong>
                    </div>

                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th style={{ width: 52 }}>No</th>
                            <th>Tanggal</th>
                            <th>Nominal</th>
                            <th>Status</th>
                            <th>Link Nota</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cat.items.length === 0 ? (
                            <tr>
                              <td
                                colSpan={5}
                                className="muted-text"
                                style={{ textAlign: "center", padding: 14, fontSize: 12 }}
                              >
                                Belum ada nota Approved pada kategori {cat.label}.
                              </td>
                            </tr>
                          ) : (
                            cat.items.map((item, idx) => {
                              const r2Abs = getR2MediaUrl(item.receiptKey, true);
                              return (
                                <tr key={item.id}>
                                  <td>{idx + 1}</td>
                                  <td>
                                    <strong>{item.date}</strong>{" "}
                                    <small className="muted-text">({item.id})</small>
                                    {item.notes && (
                                      <div
                                        className="muted-text"
                                        style={{ fontSize: 11.5, marginTop: 2 }}
                                      >
                                        {item.notes}
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <strong>{currency.format(item.amount)}</strong>
                                  </td>
                                  <td>
                                    <StatusBadge status={item.status} />
                                  </td>
                                  <td>
                                    <div className="exp-review-link-wrap">
                                      <button
                                        type="button"
                                        className="exp-review-link-btn"
                                        onClick={() =>
                                          void handleViewMedia(
                                            `Foto Nota ${item.id} (${cat.label}) - ${item.date}`,
                                            item.receiptKey,
                                            item.receiptName || item.receiptPhoto,
                                            item
                                          )
                                        }
                                      >
                                        <Eye size={12} /> Link Nota ({item.id})
                                      </button>
                                      {(r2Abs || item.receiptKey) && (
                                        <button
                                          type="button"
                                          className="btn-table-action outline"
                                          title="Buka link nota di tab baru"
                                          onClick={() =>
                                            void handleOpenMediaNewTab(
                                              item.receiptKey,
                                              item.receiptName || item.receiptPhoto
                                            )
                                          }
                                        >
                                          <ExternalLink size={12} /> Tab Baru
                                        </button>
                                      )}
                                      {(item.transferProofKey || item.transferProof) && (
                                        <button
                                          type="button"
                                          className="btn-table-action green"
                                          onClick={() =>
                                            void handleViewMedia(
                                              `Bukti Transfer ${item.id}`,
                                              item.transferProofKey,
                                              item.transferProof,
                                              item
                                            )
                                          }
                                        >
                                          <Eye size={12} /> Link TF
                                        </button>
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
                  </div>
                ))}
              </section>
            </div>

            <div className="exp-review-modal-foot">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-soft-action"
                  onClick={async () => {
                    await downloadPersonalExpensePdf(
                      reviewPersonData.employee,
                      scopedClaims,
                      activePeriodLabel
                    );
                    onToast(
                      `PDF Rekap Expenses (${reviewPersonData.employee}) berhasil didownload!`
                    );
                  }}
                >
                  <Download size={14} /> Unduh PDF Personal
                </button>
                {canApprove &&
                  (reviewPersonData.prosesClaims.length > 0 ||
                    reviewPersonData.approvedOnlyClaims.length > 0) && (
                    <button
                      type="button"
                      className="btn-primary-action"
                      style={{ background: "#059669" }}
                      onClick={() => openUploadTfModal({ employee: reviewPersonData.employee })}
                    >
                      <Upload size={14} /> Upload TF (
                      {reviewPersonData.prosesClaims.length > 0
                        ? reviewPersonData.prosesClaims.length
                        : reviewPersonData.approvedOnlyClaims.length}
                      )
                    </button>
                  )}
                {canApprove && (
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={() => {
                      const emp = reviewPersonData.employee;
                      setReviewEmployee(null);
                      setEmployeeFilter(emp);
                      setTab("claims");
                    }}
                  >
                    Filter di Daftar Nota
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setReviewEmployee(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Nota / TF (Proporsi Asli + Info Cross-Check + Aksi Approve/Reject Langsung) */}
      {previewImg &&
        (() => {
          const liveClaim = previewImg.claim
            ? claims.find((c) => c.id === previewImg.claim!.id) || previewImg.claim
            : undefined;
          const liveCat = liveClaim ? normalizeExpenseType(liveClaim.type).type : undefined;
          return (
            <div
              className="modal-backdrop"
              style={{ zIndex: 1200 }}
              onClick={() => setPreviewImg(null)}
            >
              <div
                className="modal-card"
                style={{ maxWidth: 700 }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="modal-head">
                  <h3>{previewImg.title}</h3>
                  <button className="close-btn" onClick={() => setPreviewImg(null)}>
                    <X size={18} />
                  </button>
                </div>
                {liveClaim && liveCat && (
                  <div className="exp-preview-meta-box">
                    <div className="exp-preview-meta-grid">
                      <div className="exp-preview-meta-cell">
                        <span>Tanggal Nota</span>
                        <strong>{liveClaim.date}</strong>
                      </div>
                      <div className="exp-preview-meta-cell nominal">
                        <span>Nominal Klaim</span>
                        <strong>{currency.format(liveClaim.amount)}</strong>
                      </div>
                      <div className="exp-preview-meta-cell">
                        <span>Manpower &amp; Jenis</span>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            flexWrap: "wrap",
                          }}
                        >
                          <strong>{liveClaim.employee}</strong>
                          <span className={`expense-type-badge ${liveCat.toLowerCase()}`}>
                            {liveCat}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="exp-preview-meta-notes">
                      <div>
                        <strong>Keterangan:</strong> <span>{liveClaim.notes || "-"}</span>
                        {liveClaim.status === "Rejected" && liveClaim.rejectionReason && (
                          <div style={{ color: "#dc2626", marginTop: 3 }}>
                            <strong>Alasan Reject:</strong> {liveClaim.rejectionReason}
                          </div>
                        )}
                      </div>
                      <StatusBadge status={liveClaim.status} />
                    </div>
                  </div>
                )}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    background: "#f8fafc",
                    borderRadius: 10,
                    padding: 10,
                    border: "1px solid #e2e8f0",
                  }}
                >
                  {isPdfUrl(previewImg.url, previewImg.name) ? (
                    <iframe
                      src={previewImg.url}
                      title={previewImg.title}
                      style={{ width: "100%", height: "58vh", border: "none", borderRadius: 8 }}
                    />
                  ) : (
                    <img
                      src={previewImg.url}
                      alt={previewImg.name}
                      style={{
                        width: "auto",
                        maxWidth: "100%",
                        height: "auto",
                        maxHeight: "60vh",
                        objectFit: "contain",
                        borderRadius: 8,
                      }}
                    />
                  )}
                </div>
                <div
                  className="modal-foot"
                  style={{
                    marginTop: 12,
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={() => downloadDataUrlFile(previewImg.url, previewImg.name)}
                  >
                    <Download size={14} /> Unduh File
                  </button>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {canApprove && liveClaim && liveCat && liveClaim.status === "Pending" && (
                      <button
                        type="button"
                        className="btn-table-action green"
                        style={{ padding: "8px 13px", fontSize: 12.5 }}
                        onClick={async () => {
                          const itemPeriod = liveClaim.periodKey || currentMonthKey;
                          const targetMonthCap = getCashAdvanceForMonth(
                            itemPeriod,
                            monthlyCashAdvanceMap
                          );
                          const monthApproved = claims
                            .filter(
                              (c) =>
                                c.periodKey === itemPeriod &&
                                isExpenseStatusCountedInBalance(c.status)
                            )
                            .reduce((s, c) => s + c.amount, 0);
                          const projected = monthApproved + liveClaim.amount;
                          if (projected > targetMonthCap) {
                            const proceed = await appConfirm({
                              tone: "danger",
                              title: "PERINGATAN: Melebihi Saldo Cash Advance!",
                              message: `Jika klaim ${liveClaim.id} (${currency.format(
                                liveClaim.amount
                              )}) disetujui, total klaim Approved periode ${formatExpensePeriodLabel(itemPeriod)} menjadi ${currency.format(
                                projected
                              )} - melebihi saldo Cash Advance bulan tersebut (${currency.format(
                                targetMonthCap
                              )}) sebesar ${currency.format(
                                projected - targetMonthCap
                              )}. Tetap lanjutkan Approve?`,
                              confirmLabel: "Ya, Tetap Approve",
                            });
                            if (!proceed) return;
                          }
                          const next = await reviewExpenseClaim(liveClaim.id, account, true);
                          setClaims(next);
                          setPreviewImg(null);
                          onToast(`Klaim ${liveClaim.id} disetujui FC!`);
                        }}
                      >
                        <Check size={14} /> Approve
                      </button>
                    )}

                    {canApprove &&
                      liveClaim &&
                      liveCat &&
                      (liveClaim.status === "Pending" ||
                        liveClaim.status === "Approved" ||
                        liveClaim.status === "Proses") && (
                        <button
                          type="button"
                          className="btn-table-action danger"
                          style={{ padding: "8px 13px", fontSize: 12.5 }}
                          onClick={async () => {
                            const wasCounted = isExpenseStatusCountedInBalance(liveClaim.status);
                            const reason = await appPrompt({
                              tone: "danger",
                              title: `Reject Nota ${liveClaim.id} (Tidak Sesuai)?`,
                              message: `Masukkan alasan penolakan nota ${liveCat} (${currency.format(
                                liveClaim.amount
                              )}) milik ${liveClaim.employee}.${
                                wasCounted
                                  ? " Saldo Cash Advance akan otomatis dikembalikan."
                                  : ""
                              }`,
                              inputType: "textarea",
                              placeholder:
                                "Contoh: Lampiran bukan nota asli / nominal tidak sesuai / tanggal berbeda...",
                              confirmLabel: "Ya, Reject Nota",
                            });
                            if (reason === null) return;
                            const next = await reviewExpenseClaim(
                              liveClaim.id,
                              account,
                              false,
                              reason
                            );
                            setClaims(next);
                            setPreviewImg(null);
                            onToast(
                              wasCounted
                                ? `Nota ${liveClaim.id} di-Reject (tidak sesuai) & saldo Cash Advance dikembalikan!`
                                : `Nota ${liveClaim.id} ditolak (Rejected).`
                            );
                          }}
                        >
                          <XCircle size={14} /> Reject (Tidak Sesuai)
                        </button>
                      )}

                    {canApprove && liveClaim && liveClaim.status === "Selesai" && (
                      <button
                        type="button"
                        className="btn-table-action danger"
                        style={{ padding: "8px 13px", fontSize: 12.5 }}
                        onClick={() => openRejectRefundModal(liveClaim)}
                        title="Nota sudah cair tapi lampiran tidak sesuai: tolak & wajibkan user transfer pengembalian dana"
                      >
                        <XCircle size={14} /> Reject &amp; Minta Refund TF
                      </button>
                    )}

                    {liveClaim &&
                      liveClaim.status === "Rejected" &&
                      liveClaim.refundRequired &&
                      liveClaim.refundStatus === "waiting_user" &&
                      (isOwnerOf(liveClaim) || account.level === "master") && (
                        <button
                          type="button"
                          className="btn-table-action danger"
                          style={{ padding: "8px 13px", fontSize: 12.5 }}
                          onClick={() => openUploadRefundModal(liveClaim)}
                        >
                          <Upload size={14} /> Upload Bukti Refund TF
                        </button>
                      )}

                    {canApprove &&
                      liveClaim &&
                      liveClaim.status === "Rejected" &&
                      liveClaim.refundRequired &&
                      liveClaim.refundStatus === "submitted" && (
                        <button
                          type="button"
                          className="btn-table-action green"
                          style={{ padding: "8px 13px", fontSize: 12.5 }}
                          onClick={async () => {
                            const ok = await appConfirm({
                              tone: "info",
                              title: `Verifikasi Refund ${liveClaim.id} Diterima?`,
                              message: `Pastikan pengembalian dana ${currency.format(
                                liveClaim.amount
                              )} dari ${liveClaim.employee} sudah masuk ke rekening ${
                                liveClaim.refundBankInfo || "kas FC"
                              }.`,
                              confirmLabel: "Ya, Refund Diterima",
                            });
                            if (!ok) return;
                            const next = await verifyExpenseRefund(liveClaim.id, account, true);
                            setClaims(next);
                            setPreviewImg(null);
                            onToast(`Refund ${liveClaim.id} diverifikasi diterima!`);
                          }}
                        >
                          <Check size={14} /> Verifikasi Refund Diterima
                        </button>
                      )}

                    {canApprove &&
                      liveClaim &&
                      liveClaim.status === "Rejected" &&
                      !liveClaim.refundRequired && (
                        <button
                          type="button"
                          className="btn-table-action violet"
                          style={{ padding: "8px 13px", fontSize: 12.5 }}
                          onClick={async () => {
                            const ok = await appConfirm({
                              tone: "warning",
                              title: `Batalkan Reject ${liveClaim.id}?`,
                              message: `Status Rejected pada nota ${liveClaim.id} akan dikembalikan ke Pending agar bisa direview ulang.`,
                              confirmLabel: "Ya, Cancel Reject",
                            });
                            if (!ok) return;
                            const next = await revertExpenseStatus(
                              liveClaim.id,
                              account,
                              "Pending"
                            );
                            setClaims(next);
                            onToast(`Reject ${liveClaim.id} dibatalkan (kembali ke Pending).`);
                          }}
                        >
                          <RotateCcw size={14} /> Cancel Reject
                        </button>
                      )}

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setPreviewImg(null)}
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Modal Reject Nota Sudah Cair -> Wajib Refund TF (FC) */}
      {rejectRefundTarget && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1300 }}
          onClick={() => setRejectRefundTarget(null)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0, color: "#b91c1c" }}>
                  Reject Nota Cair &amp; Minta Refund TF ({rejectRefundTarget.id})
                </h3>
                <small className="muted-text">
                  Karena dana {currency.format(rejectRefundTarget.amount)} sudah ditransfer ke{" "}
                  <strong>{rejectRefundTarget.employee}</strong>, user wajib mentransfer balik ke
                  rekening tujuan &amp; upload bukti TF pengembalian.
                </small>
              </div>
              <button className="close-btn" onClick={() => setRejectRefundTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!rejectRefundReason.trim()) {
                  await appAlert({
                    tone: "warning",
                    title: "Alasan Wajib Diisi",
                    message: "Tuliskan alasan kenapa nota yang sudah cair ini tidak sesuai.",
                  });
                  return;
                }
                const selectedBank = refundBanks.find((b) => b.id === rejectRefundBankId);
                const bankLabel = selectedBank
                  ? formatBankAccountLabel(selectedBank)
                  : getDefaultRefundBankInfo();
                if (!bankLabel) {
                  await appAlert({
                    tone: "warning",
                    title: "Rekening Tujuan Refund Wajib Dipilih",
                    message:
                      "Pilih rekening tujuan dari dropdown atau klik '+ Tambah Rekening Baru' di bawah.",
                  });
                  return;
                }
                const next = await rejectDisbursedWithRefund(
                  rejectRefundTarget.id,
                  account,
                  rejectRefundReason,
                  bankLabel
                );
                setClaims(next);
                setRejectRefundTarget(null);
                setPreviewImg(null);
                onToast(
                  `Nota ${rejectRefundTarget.id} di-Reject! Notifikasi wajib refund TF dikirim ke ${rejectRefundTarget.employee}.`
                );
              }}
            >
              <div className="input-group">
                <label>Alasan Ketidaksesuaian Nota (Wajib):</label>
                <textarea
                  rows={3}
                  placeholder="Contoh: Lampiran bukan nota ATK asli / nominal tidak cocok dengan struk..."
                  value={rejectRefundReason}
                  onChange={(e) => setRejectRefundReason(e.target.value)}
                  required
                />
              </div>

              <div className="input-group">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 6,
                  }}
                >
                  <label style={{ margin: 0 }}>
                    Rekening Tujuan Pengembalian Dana (Wajib):
                  </label>
                  <button
                    type="button"
                    className="btn-table-action outline"
                    style={{ fontSize: 11 }}
                    onClick={() => setQuickAddBankOpen((v) => !v)}
                  >
                    <Plus size={11} />{" "}
                    {quickAddBankOpen ? "Tutup Form Rekening" : "Tambah Rekening Baru"}
                  </button>
                </div>

                {refundBanks.length > 0 ? (
                  <SearchableSelect
                    value={rejectRefundBankId}
                    onChange={setRejectRefundBankId}
                    placeholder="Pilih rekening tujuan refund..."
                    options={refundBanks.map((b) => ({
                      value: b.id,
                      label: `${formatBankAccountLabel(b)}${b.isDefault ? " [Default]" : ""}`,
                    }))}
                  />
                ) : (
                  <small className="muted-text" style={{ display: "block", marginBottom: 6 }}>
                    Belum ada rekening tersimpan di Setting. Tambahkan langsung di bawah ini:
                  </small>
                )}

                {quickAddBankOpen && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 12,
                      borderRadius: 10,
                      background: "#f8fafc",
                      border: "1px solid #bfdbfe",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 12, color: "#1d4ed8" }}>
                      Tambah Rekening Baru (Otomatis Tersimpan ke Setting)
                    </strong>
                    <div className="input-row-dual">
                      <input
                        placeholder="Nama Bank (BCA/BRI/Mandiri)"
                        value={quickBankName}
                        onChange={(e) => setQuickBankName(e.target.value)}
                      />
                      <input
                        placeholder="No. Rekening (1234567890)"
                        value={quickBankNumber}
                        onChange={(e) => setQuickBankNumber(e.target.value)}
                      />
                    </div>
                    <input
                      placeholder="Nama Pemilik Rekening (Atas Nama)"
                      value={quickBankHolder}
                      onChange={(e) => setQuickBankHolder(e.target.value)}
                    />
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 11.5,
                          color: "#334155",
                          cursor: "pointer",
                          margin: 0,
                        }}
                      >
                        <input
                          type="checkbox"
                          className="exp-bulk-checkbox"
                          checked={quickBankDefault}
                          onChange={(e) => setQuickBankDefault(e.target.checked)}
                        />
                        Jadikan rekening default
                      </label>
                      <button
                        type="button"
                        className="btn-primary-action"
                        style={{ padding: "6px 12px", fontSize: 12 }}
                        onClick={async () => {
                          if (
                            !quickBankName.trim() ||
                            !quickBankNumber.trim() ||
                            !quickBankHolder.trim()
                          ) {
                            await appAlert({
                              tone: "warning",
                              title: "Lengkapi Data Rekening",
                              message:
                                "Nama Bank, No. Rekening, dan Nama Pemilik wajib diisi.",
                            });
                            return;
                          }
                          const { list, saved } = await saveRefundBankAccount(
                            {
                              bankName: quickBankName,
                              accountNumber: quickBankNumber,
                              accountHolder: quickBankHolder,
                              isDefault: quickBankDefault,
                            },
                            account.name
                          );
                          setRefundBanks(list);
                          setRejectRefundBankId(saved.id);
                          setQuickAddBankOpen(false);
                          setQuickBankName("");
                          setQuickBankNumber("");
                          setQuickBankHolder("");
                          onToast(
                            `Rekening ${saved.bankName} (${saved.accountNumber}) disimpan ke Setting & langsung dipilih!`
                          );
                        }}
                      >
                        <Check size={12} /> Simpan &amp; Pilih Rekening
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setRejectRefundTarget(null)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-table-action danger"
                  style={{ padding: "8px 14px", fontSize: 13 }}
                >
                  <XCircle size={14} /> Reject &amp; Wajibkan Refund TF
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Upload Bukti Refund TF Pengembalian Dana (User Terkait) */}
      {uploadRefundTarget && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1300 }}
          onClick={() => setUploadRefundTarget(null)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  Upload Bukti Refund TF ({uploadRefundTarget.id})
                </h3>
                <small className="muted-text">
                  Pengembalian dana untuk nota {normalizeExpenseType(uploadRefundTarget.type).type}{" "}
                  tanggal {uploadRefundTarget.date}
                </small>
              </div>
              <button className="close-btn" onClick={() => setUploadRefundTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="exp-refund-bank-card">
              <div>
                <strong>Nominal Wajib Dikembalikan:</strong>{" "}
                <strong style={{ fontSize: 15, color: "#b91c1c" }}>
                  {currency.format(uploadRefundTarget.amount)}
                </strong>
              </div>
              <div style={{ marginTop: 4 }}>
                <strong>Transfer ke Rekening:</strong>{" "}
                <span>{uploadRefundTarget.refundBankInfo || "Hubungi FC untuk nomor rekening"}</span>
              </div>
              {uploadRefundTarget.rejectionReason && (
                <div style={{ marginTop: 4, color: "#991b1b" }}>
                  <strong>Alasan Reject FC:</strong> {uploadRefundTarget.rejectionReason}
                </div>
              )}
            </div>

            <div className="input-group">
              <label>Upload Foto / PDF Bukti Transfer Pengembalian (Wajib):</label>
              <input type="file" accept="image/*,.pdf" onChange={handleRefundProofPick} />
              {uploadRefundFile && (
                <div style={{ marginTop: 8 }}>
                  <small className="text-green">Terlampir: {uploadRefundFile.name}</small>
                  {uploadRefundFile.preview?.startsWith("data:image/") && (
                    <img
                      src={uploadRefundFile.preview}
                      alt="Preview bukti refund"
                      style={{
                        display: "block",
                        marginTop: 6,
                        width: "auto",
                        maxWidth: "100%",
                        maxHeight: 160,
                        objectFit: "contain",
                        borderRadius: 8,
                        border: "1px solid #e2e8f0",
                      }}
                    />
                  )}
                </div>
              )}
            </div>

            <div className="modal-foot">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setUploadRefundTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-primary-action"
                onClick={async () => {
                  if (!uploadRefundFile) {
                    await appAlert({
                      tone: "warning",
                      title: "Bukti Refund Wajib Diupload",
                      message:
                        "Silakan upload foto/PDF bukti transfer pengembalian dana terlebih dahulu.",
                    });
                    return;
                  }
                  const next = await submitExpenseRefundProof(
                    uploadRefundTarget.id,
                    account,
                    uploadRefundFile.key,
                    uploadRefundFile.name
                  );
                  setClaims(next);
                  setUploadRefundTarget(null);
                  setUploadRefundFile(null);
                  setPreviewImg(null);
                  onToast(
                    `Bukti refund TF ${uploadRefundTarget.id} terkirim! Menunggu verifikasi FC.`
                  );
                }}
              >
                <Upload size={14} /> Kirim Bukti Refund TF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Validasi & Konfirmasi Aksi Massal (Scrollable + Uncentang Langsung) */}
      {bulkModalState && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!bulkBusy) setBulkModalAction(null);
          }}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 660 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  Konfirmasi {bulkModalState.meta.label} ({bulkModalState.checkedEligible.length}{" "}
                  Nota Siap)
                </h3>
                <small className="muted-text">{bulkModalState.meta.desc}</small>
              </div>
              <button
                className="close-btn"
                disabled={bulkBusy}
                onClick={() => setBulkModalAction(null)}
              >
                <X size={18} />
              </button>
            </div>

            {bulkModalState.checkedMismatched.length > 0 && (
              <div className="exp-bulk-modal-alert">
                <div className="exp-bulk-modal-alert-body">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>
                      Ada {bulkModalState.checkedMismatched.length} data yang tidak sesuai untuk{" "}
                      {bulkModalState.meta.label}!
                    </strong>
                    <div>
                      Ditemukan: <strong>{bulkModalState.mismatchSummary}</strong>. Aksi{" "}
                      <strong>{bulkModalState.meta.label}</strong> hanya berlaku untuk status{" "}
                      <strong>{bulkModalState.meta.requiredStatus}</strong>. Silakan uncentang data
                      yang tidak sesuai di bawah ini agar bisa melanjutkan.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-table-action danger"
                  onClick={() => {
                    const mismatchSet = new Set(
                      bulkModalState.checkedMismatched.map((c) => c.id)
                    );
                    setSelectedIds((prev) => prev.filter((id) => !mismatchSet.has(id)));
                  }}
                >
                  Uncentang Tidak Sesuai ({bulkModalState.checkedMismatched.length})
                </button>
              </div>
            )}

            <div className="exp-bulk-modal-list">
              {bulkModalState.items.map((item) => {
                const cat = normalizeExpenseType(item.type).type;
                const isChecked = bulkModalState.selectedSet.has(item.id);
                const eligible = isBulkItemEligible(item, bulkModalState.action);
                return (
                  <label
                    key={item.id}
                    className={`exp-bulk-modal-item ${isChecked ? "checked" : "unchecked"} ${
                      !eligible ? "mismatch" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="exp-bulk-checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectOne(item.id)}
                    />
                    <div className="exp-bulk-modal-info">
                      <div className="exp-bulk-modal-info-top">
                        <strong>{item.id}</strong>
                        <span className={`expense-type-badge ${cat.toLowerCase()}`}>{cat}</span>
                        <span>{item.date}</span>
                        <span>•</span>
                        <strong>{item.employee}</strong>
                      </div>
                      <div className="exp-bulk-modal-info-sub">
                        {currency.format(item.amount)} • {item.position} ({item.area})
                        {item.notes ? ` • ${item.notes}` : ""}
                      </div>
                    </div>
                    <div className="exp-bulk-modal-right">
                      <StatusBadge status={item.status} />
                      {!isChecked ? (
                        <span className="exp-bulk-hint-pill muted">Tidak dicentang</span>
                      ) : eligible ? (
                        <span className="exp-bulk-hint-pill ok">
                          Siap {bulkModalState.meta.label}
                        </span>
                      ) : (
                        <span className="exp-bulk-hint-pill mismatch">
                          {getExpenseActionLabel(item.status)} - Tidak Sesuai
                        </span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>

            <div
              className="modal-foot"
              style={{
                marginTop: 14,
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12, color: "#475569" }}>
                Siap diproses:{" "}
                <strong style={{ color: "#047857" }}>
                  {bulkModalState.checkedEligible.length} nota
                </strong>
                {bulkModalState.checkedMismatched.length > 0 && (
                  <span style={{ color: "#dc2626", fontWeight: 700 }}>
                    {" "}
                    • {bulkModalState.checkedMismatched.length} data tidak sesuai masih dicentang
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={bulkBusy}
                  onClick={() => setBulkModalAction(null)}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className={
                    bulkModalState.meta.isDanger
                      ? "btn-table-action danger"
                      : "btn-primary-action"
                  }
                  style={
                    bulkModalState.meta.isDanger
                      ? { padding: "8px 14px", fontSize: 13 }
                      : undefined
                  }
                  disabled={
                    bulkBusy ||
                    bulkModalState.checkedMismatched.length > 0 ||
                    bulkModalState.checkedEligible.length === 0
                  }
                  onClick={() => void handleExecuteBulkAction()}
                >
                  {bulkBusy
                    ? "Memproses..."
                    : `Jalankan ${bulkModalState.meta.label} (${bulkModalState.checkedEligible.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
