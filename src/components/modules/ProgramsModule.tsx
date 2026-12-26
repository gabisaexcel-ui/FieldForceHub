import {
  AlertTriangle,
  Archive,
  Calendar,
  Camera,
  Check,
  Clock,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  History,
  Link2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Send,
  Store,
  Tag,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { appAlert, appConfirm } from "../AppDialog";
import { canReviewOperational } from "../../lib/access";
import {
  downloadDataUrlFile,
  downloadProgramTrackerZip,
  exportProgramTrackerExcel,
} from "../../lib/exportService";
import { getAreaOptions, resolveTsForCity } from "../../lib/masterDataService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import {
  createProgramTask,
  deleteProgramSubmission,
  deleteProgramTask,
  fetchProgramItems,
  fetchProgramTasks,
  getLocalTodayIso,
  resubmitProgramDocumentation,
  submitProgramDocumentation,
  updateDraftProgramDocumentation,
  updateProgramTask,
  verifyProgramDocumentation,
  withdrawProgramSubmissionToDraft,
} from "../../lib/programTrackerService";
import { fetchSkpDocuments } from "../../lib/skpService";
import type {
  DemoAccount,
  OperationalRole,
  ProgramTrackerItem,
  ProgramTrackerPhoto,
  ProgramTrackerTask,
  SkpDocument,
} from "../../types";
import { RupiahInput } from "../NumericInput";
import { SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";
import { TablePagination } from "../TablePagination";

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

function formatIndoDateTime(iso?: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getDate()).padStart(2, "0")} ${MONTH_SHORT_ID[d.getMonth()]} ${d.getFullYear()}, ${String(
    d.getHours()
  ).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} WIB`;
}

function diffIsoDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00`);
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function getTaskPeriodInfo(task: ProgramTrackerTask, todayIso = getLocalTodayIso()) {
  const start = (task.periodStart || "").slice(0, 10);
  const end = (task.periodEnd || "").slice(0, 10);
  if (end && todayIso > end) {
    const daysPast = Math.max(1, diffIsoDays(end, todayIso));
    return {
      phase: "ended" as const,
      label: `Selesai ${daysPast} hr lalu`,
      tone: "ended_muted" as const,
    };
  }
  if (start && todayIso < start) {
    const daysWait = Math.max(1, diffIsoDays(todayIso, start));
    return {
      phase: "upcoming" as const,
      label: `Mulai ${daysWait} hr lagi`,
      tone: "upcoming" as const,
    };
  }
  const rem = end ? Math.max(0, diffIsoDays(todayIso, end)) : 0;
  return {
    phase: "running" as const,
    label: rem === 0 ? "Berakhir hari ini" : `Sisa ${rem} hari lagi`,
    tone: rem <= 3 ? ("ending" as const) : ("running" as const),
  };
}

function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    if (!dataUrl.startsWith("data:")) return dataUrl;
    const [header, base64] = dataUrl.split(",");
    if (!base64) return null;
    const mimeMatch = header.match(/data:([^;]+);/i);
    const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return null;
  }
}

function getItemPhotoFiles(item?: ProgramTrackerItem | null): ProgramTrackerPhoto[] {
  if (!item) return [];
  if (item.photoFiles && item.photoFiles.length > 0) return item.photoFiles;
  const keys = item.photoKeys?.length ? item.photoKeys : item.photos;
  return keys.map((k, idx) => ({
    id: `photo-${idx}`,
    key: k,
    name: item.photos[idx] || `Foto_${idx + 1}.jpg`,
    dataUrl:
      k.startsWith("data:") || k.startsWith("http") || k.startsWith("/api/media/")
        ? k
        : undefined,
  }));
}

function getItemBeforePhotos(item?: ProgramTrackerItem | null): ProgramTrackerPhoto[] {
  if (!item) return [];
  const pool = new Map<string, ProgramTrackerPhoto>();
  (item.archivedPhotoFiles || []).forEach((p) => {
    if (p?.key) pool.set(p.key, p);
    if (p?.id) pool.set(p.id, p);
  });
  getItemPhotoFiles(item).forEach((p) => {
    if (p?.key && !pool.has(p.key)) pool.set(p.key, p);
    if (p?.id && !pool.has(p.id)) pool.set(p.id, p);
  });

  const latestResubmit = [...(item.revisionHistory || [])]
    .reverse()
    .find((r) => r.stage === "MANPOWER_RESUBMIT" && r.beforePhotos && r.beforePhotos.length > 0);
  if (latestResubmit?.beforePhotos?.length) {
    return latestResubmit.beforePhotos.map((ref) => {
      const found = pool.get(ref.key) || pool.get(ref.id);
      return found || { id: ref.id, key: ref.key, name: ref.name };
    });
  }
  const activeKeys = new Set(getItemPhotoFiles(item).map((p) => p.key));
  return (item.archivedPhotoFiles || []).filter((p) => !activeKeys.has(p.key));
}

export function ProgramsModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const isFcOrAdmin = canReviewOperational(account);
  const canSubmitReport =
    account.level === "master" ||
    account.role === "FC" ||
    account.role === "MD" ||
    account.role === "MDPS" ||
    account.role === "Salesman";

  const [tab, setTab] = useState<"tasks" | "submissions">("tasks");
  const [tasks, setTasks] = useState<ProgramTrackerTask[]>([]);
  const [items, setItems] = useState<ProgramTrackerItem[]>([]);
  const [skpOptions, setSkpOptions] = useState<SkpDocument[]>([]);

  // Filters & Pagination
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [taskPeriodFilter, setTaskPeriodFilter] = useState("ALL");
  const [taskSourceFilter, setTaskSourceFilter] = useState<"ALL" | "SKP" | "MANUAL">("ALL");
  const [subStatusFilter, setSubStatusFilter] = useState("ALL");
  const [subSourceFilter, setSubSourceFilter] = useState<"ALL" | "SKP" | "MANUAL">("ALL");
  const [selectedTaskIdFilter, setSelectedTaskIdFilter] = useState<string | null>(null);

  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(10);
  const [subPage, setSubPage] = useState(1);
  const [subPageSize, setSubPageSize] = useState(10);

  const nowDate = new Date();
  const monthStartIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-01`;
  const monthEndIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(
    new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate()
  ).padStart(2, "0")}`;

  // Modal 0: Riwayat Laporan Masuk per Tugas (Pop-up Tabel + Filter Lengkap)
  const [taskHistoryModalId, setTaskHistoryModalId] = useState<string | null>(null);
  const [modalSearch, setModalSearch] = useState("");
  const [modalRoleFilter, setModalRoleFilter] = useState("ALL");
  const [modalStatusFilter, setModalStatusFilter] = useState("ALL");
  const [modalDateFrom, setModalDateFrom] = useState("");
  const [modalDateTo, setModalDateTo] = useState("");
  const [modalPage, setModalPage] = useState(1);
  const [modalPageSize, setModalPageSize] = useState(10);

  // Modal 1: Buat Program Manual (di luar SKP) / Atur Role Program SKP
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskSkpNumber, setEditingTaskSkpNumber] = useState<string | null>(null);
  const [taskStore, setTaskStore] = useState("");
  const [taskCity, setTaskCity] = useState("Surabaya");
  const [taskProgramType, setTaskProgramType] = useState("Visibility");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPeriodStart, setTaskPeriodStart] = useState(monthStartIso);
  const [taskPeriodEnd, setTaskPeriodEnd] = useState(monthEndIso);
  const [taskBudget, setTaskBudget] = useState<number>(5000000);
  const [taskTargetRoles, setTaskTargetRoles] = useState<OperationalRole[]>([
    "MD",
    "MDPS",
    "Salesman",
  ]);
  const [savingTask, setSavingTask] = useState(false);

  // Modal 2: Lapor Dokumentasi Foto / Kirim Ulang Revisi / Edit Draft (Manpower)
  const [reportModalTarget, setReportModalTarget] = useState<{
    mode: "new" | "resubmit" | "edit_draft";
    task?: ProgramTrackerTask;
    existingSubmission?: ProgramTrackerItem;
  } | null>(null);
  const [reportDate, setReportDate] = useState(() => getLocalTodayIso());
  const [reportNotes, setReportNotes] = useState("");
  const [revisionResponse, setRevisionResponse] = useState("");
  const [draftPhotos, setDraftPhotos] = useState<
    Array<ProgramTrackerPhoto & { isExisting?: boolean }>
  >([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [savingReport, setSavingReport] = useState(false);

  // Modal 3: Catatan Revisi FC -> Manpower
  const [fcRevisionTarget, setFcRevisionTarget] = useState<ProgramTrackerItem | null>(null);
  const [fcRevisionNote, setFcRevisionNote] = useState("");
  const [savingFcRevision, setSavingFcRevision] = useState(false);

  // Modal 4: Detail & Galeri Foto (+ Sebelum vs Sesudah)
  const [detailTarget, setDetailTarget] = useState<ProgramTrackerItem | null>(null);
  const [detailPhotos, setDetailPhotos] = useState<
    Array<{ photo: ProgramTrackerPhoto; url: string | null }>
  >([]);
  const [detailBeforePhotos, setDetailBeforePhotos] = useState<
    Array<{ photo: ProgramTrackerPhoto; url: string | null }>
  >([]);
  const [detailViewMode, setDetailViewMode] = useState<"after" | "before" | "compare">("after");
  const [detailLoading, setDetailLoading] = useState(false);

  const loadData = useCallback(async () => {
    const [tList, sList, skps] = await Promise.all([
      fetchProgramTasks(),
      fetchProgramItems(),
      fetchSkpDocuments(),
    ]);
    setTasks(tList);
    setItems(sList);
    setSkpOptions(skps);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  // Sinkronkan detail modal bila ada update realtime
  useEffect(() => {
    if (!detailTarget) return;
    const latest = items.find((i) => i.id === detailTarget.id);
    if (latest && latest !== detailTarget) {
      setDetailTarget(latest);
    }
  }, [items, detailTarget]);

  // Muat foto resolusi penuh (Sesudah & Sebelum Revisi) saat Detail modal dibuka
  useEffect(() => {
    let active = true;
    setDetailPhotos([]);
    setDetailBeforePhotos([]);
    setDetailViewMode("after");
    if (!detailTarget) {
      setDetailLoading(false);
      return;
    }

    const afterList = getItemPhotoFiles(detailTarget);
    const beforeList = getItemBeforePhotos(detailTarget);
    if (afterList.length === 0 && beforeList.length === 0) {
      setDetailLoading(false);
      return;
    }

    const resolvePhotos = async (list: ProgramTrackerPhoto[]) =>
      Promise.all(
        list.map(async (p) => {
          const direct = p.dataUrl || p.key;
          let url: string | null = null;
          if (
            direct &&
            (direct.startsWith("data:") ||
              direct.startsWith("http://") ||
              direct.startsWith("https://") ||
              direct.startsWith("blob:") ||
              direct.startsWith("/api/media/"))
          ) {
            url = direct;
          } else if (direct) {
            url = await getMediaLocally(direct);
          }
          return { photo: p, url };
        })
      );

    setDetailLoading(true);
    void Promise.all([resolvePhotos(afterList), resolvePhotos(beforeList)]).then(
      ([resAfter, resBefore]) => {
        if (!active) return;
        setDetailPhotos(resAfter);
        setDetailBeforePhotos(resBefore);
        setDetailLoading(false);
      }
    );

    return () => {
      active = false;
    };
  }, [detailTarget]);

  useEffect(() => {
    setTaskPage(1);
    setSubPage(1);
  }, [
    search,
    cityFilter,
    roleFilter,
    taskPeriodFilter,
    taskSourceFilter,
    subStatusFilter,
    subSourceFilter,
    selectedTaskIdFilter,
  ]);

  useEffect(() => {
    setModalPage(1);
  }, [modalSearch, modalRoleFilter, modalStatusFilter, modalDateFrom, modalDateTo, taskHistoryModalId]);

  const openTaskHistoryModal = (t: ProgramTrackerTask) => {
    setModalSearch("");
    setModalRoleFilter("ALL");
    setModalStatusFilter("ALL");
    setModalDateFrom("");
    setModalDateTo("");
    setModalPage(1);
    setTaskHistoryModalId(t.id);
  };

  // Gabungkan tugas manual/override di DB dengan tugas OTOMATIS dari SKP yang berstatus Program Jalan
  const combinedTasks = useMemo<ProgramTrackerTask[]>(() => {
    const savedSkpNums = new Set(
      tasks.map((t) => (t.skpNumber || "").toUpperCase()).filter(Boolean)
    );
    const autoFromSkp: ProgramTrackerTask[] = skpOptions
      .filter(
        (s) =>
          s.status === "Program Jalan" &&
          !savedSkpNums.has(s.skpNumber.toUpperCase())
      )
      .map((s) => ({
        id: `skp-auto:${s.skpNumber}`,
        title: s.program,
        programType: s.programType,
        periodStart: s.periodStart,
        periodEnd: s.periodEnd,
        budgetAmount: s.budgetAmount,
        city: s.city,
        tsName: s.ts,
        targetStore: s.store,
        targetRoles: ["MD", "MDPS", "Salesman"] as OperationalRole[],
        skpNumber: s.skpNumber,
        isAutoFromSkp: true,
        createdByName: "Otomatis dari SKP",
        createdAt: s.createdAt,
      }));
    return [...autoFromSkp, ...tasks];
  }, [tasks, skpOptions]);

  // Role scoping untuk Tugas Program
  const roleScopedTasks = useMemo(() => {
    if (isFcOrAdmin || account.role === "KAM" || account.role === "TS") return combinedTasks;
    return combinedTasks.filter((t) => t.targetRoles.includes(account.role));
  }, [combinedTasks, isFcOrAdmin, account.role]);

  // Role scoping untuk Riwayat Laporan Foto (sembunyikan Draft milik orang lain dari FC/TS/KAM)
  const roleScopedItems = useMemo(() => {
    const myName = account.name.toLowerCase();
    const myCode = (account.code || account.username || "").toLowerCase();
    const isMine = (i: ProgramTrackerItem) =>
      i.owner.toLowerCase() === myName ||
      Boolean(myCode && i.ownerCode && i.ownerCode.toLowerCase() === myCode);

    if (isFcOrAdmin || account.role === "KAM" || account.role === "TS") {
      return account.level === "master"
        ? items
        : items.filter((i) => i.verificationStatus !== "Draft" || isMine(i));
    }
    return items.filter((i) => isMine(i));
  }, [items, isFcOrAdmin, account]);

  const citiesList = useMemo(() => {
    const set = new Set<string>();
    roleScopedTasks.forEach((t) => t.city && set.add(t.city));
    roleScopedItems.forEach((i) => i.city && set.add(i.city));
    return Array.from(set).sort();
  }, [roleScopedTasks, roleScopedItems]);

  // Helper mencocokkan laporan dengan tugas (via taskId ATAU skpNumber agar auto-SKP selalu tersambung)
  const doesSubmissionMatchTask = useCallback(
    (sub: ProgramTrackerItem, task: ProgramTrackerTask): boolean => {
      if (sub.taskId && sub.taskId === task.id) return true;
      if (
        task.skpNumber &&
        sub.skpNumber &&
        sub.skpNumber.toUpperCase() === task.skpNumber.toUpperCase()
      ) {
        return true;
      }
      return false;
    },
    []
  );

  // Hitung jumlah laporan per task (termasuk tugas otomatis dari SKP)
  const submissionsByTaskId = useMemo(() => {
    const map = new Map<string, ProgramTrackerItem[]>();
    roleScopedTasks.forEach((task) => {
      const matched = roleScopedItems.filter((sub) => doesSubmissionMatchTask(sub, task));
      map.set(task.id, matched);
    });
    return map;
  }, [roleScopedTasks, roleScopedItems, doesSubmissionMatchTask]);

  const taskSourceCounts = useMemo(() => {
    let skp = 0;
    let manual = 0;
    roleScopedTasks.forEach((t) => {
      if (t.skpNumber) skp += 1;
      else manual += 1;
    });
    return { all: roleScopedTasks.length, skp, manual };
  }, [roleScopedTasks]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleScopedTasks.filter((t) => {
      const isSkpTask = Boolean(t.skpNumber);
      const okSource =
        taskSourceFilter === "ALL" ||
        (taskSourceFilter === "SKP" && isSkpTask) ||
        (taskSourceFilter === "MANUAL" && !isSkpTask);
      const okCity = cityFilter === "ALL" || t.city === cityFilter;
      const okRole =
        roleFilter === "ALL" || t.targetRoles.includes(roleFilter as OperationalRole);
      const pInfo = getTaskPeriodInfo(t);
      const okPeriod = taskPeriodFilter === "ALL" || pInfo.phase === taskPeriodFilter;
      const okSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.programType.toLowerCase().includes(q) ||
        t.targetStore.toLowerCase().includes(q) ||
        t.city.toLowerCase().includes(q) ||
        t.tsName.toLowerCase().includes(q) ||
        (t.skpNumber || "").toLowerCase().includes(q);
      return okSource && okCity && okRole && okPeriod && okSearch;
    });
  }, [roleScopedTasks, taskSourceFilter, cityFilter, roleFilter, taskPeriodFilter, search]);

  const selectedTaskBannerObj = useMemo(
    () =>
      selectedTaskIdFilter
        ? combinedTasks.find((t) => t.id === selectedTaskIdFilter) || null
        : null,
    [selectedTaskIdFilter, combinedTasks]
  );

  const subSourceCounts = useMemo(() => {
    let skp = 0;
    let manual = 0;
    roleScopedItems.forEach((i) => {
      if (i.skpNumber) skp += 1;
      else manual += 1;
    });
    return { all: roleScopedItems.length, skp, manual };
  }, [roleScopedItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleScopedItems.filter((i) => {
      if (selectedTaskBannerObj && !doesSubmissionMatchTask(i, selectedTaskBannerObj)) {
        return false;
      }
      const isSkpSub = Boolean(i.skpNumber);
      const okSource =
        subSourceFilter === "ALL" ||
        (subSourceFilter === "SKP" && isSkpSub) ||
        (subSourceFilter === "MANUAL" && !isSkpSub);
      const okCity = cityFilter === "ALL" || i.city === cityFilter;
      const okRole = roleFilter === "ALL" || i.ownerRole === roleFilter;
      const statusVal = i.verificationStatus || "Menunggu Verifikasi";
      const okStatus = subStatusFilter === "ALL" || statusVal === subStatusFilter;
      const okSearch =
        !q ||
        i.store.toLowerCase().includes(q) ||
        i.city.toLowerCase().includes(q) ||
        i.program.toLowerCase().includes(q) ||
        (i.programType || "").toLowerCase().includes(q) ||
        i.owner.toLowerCase().includes(q) ||
        (i.tsName || "").toLowerCase().includes(q) ||
        (i.skpNumber || "").toLowerCase().includes(q) ||
        i.notes.toLowerCase().includes(q) ||
        (i.reportDate || "").includes(q);
      return okSource && okCity && okRole && okStatus && okSearch;
    });
  }, [
    roleScopedItems,
    selectedTaskBannerObj,
    doesSubmissionMatchTask,
    subSourceFilter,
    cityFilter,
    roleFilter,
    subStatusFilter,
    search,
  ]);

  const paginatedTasks = useMemo(() => {
    const start = (taskPage - 1) * taskPageSize;
    return filteredTasks.slice(start, start + taskPageSize);
  }, [filteredTasks, taskPage, taskPageSize]);

  const paginatedItems = useMemo(() => {
    const start = (subPage - 1) * subPageSize;
    return filteredItems.slice(start, start + subPageSize);
  }, [filteredItems, subPage, subPageSize]);

  const summaryStats = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let revision = 0;
    let totalPhotos = 0;
    filteredItems.forEach((i) => {
      const st = i.verificationStatus || "Menunggu Verifikasi";
      if (st === "Terverifikasi") verified += 1;
      else if (st === "Revisi") revision += 1;
      else pending += 1;
      totalPhotos += getItemPhotoFiles(i).length;
    });
    return {
      total: filteredItems.length,
      pending,
      verified,
      revision,
      totalPhotos,
    };
  }, [filteredItems]);

  const taskHistoryModalObj = useMemo(
    () =>
      taskHistoryModalId
        ? combinedTasks.find((t) => t.id === taskHistoryModalId) || null
        : null,
    [taskHistoryModalId, combinedTasks]
  );

  const taskHistoryRawItems = useMemo(() => {
    if (!taskHistoryModalObj) return [];
    return roleScopedItems.filter((sub) => doesSubmissionMatchTask(sub, taskHistoryModalObj));
  }, [taskHistoryModalObj, roleScopedItems, doesSubmissionMatchTask]);

  const taskHistoryFilteredItems = useMemo(() => {
    const q = modalSearch.trim().toLowerCase();
    return taskHistoryRawItems.filter((i) => {
      const okRole = modalRoleFilter === "ALL" || i.ownerRole === modalRoleFilter;
      const statusVal = i.verificationStatus || "Menunggu Verifikasi";
      const okStatus = modalStatusFilter === "ALL" || statusVal === modalStatusFilter;
      const d = (i.reportDate || "").slice(0, 10);
      const okFrom = !modalDateFrom || (d && d >= modalDateFrom);
      const okTo = !modalDateTo || (d && d <= modalDateTo);
      const okSearch =
        !q ||
        i.owner.toLowerCase().includes(q) ||
        (i.ownerRole || "").toLowerCase().includes(q) ||
        i.notes.toLowerCase().includes(q) ||
        i.store.toLowerCase().includes(q) ||
        i.program.toLowerCase().includes(q) ||
        (i.skpNumber || "").toLowerCase().includes(q) ||
        d.includes(q);
      return okRole && okStatus && okFrom && okTo && okSearch;
    });
  }, [
    taskHistoryRawItems,
    modalSearch,
    modalRoleFilter,
    modalStatusFilter,
    modalDateFrom,
    modalDateTo,
  ]);

  const taskHistoryPaginatedItems = useMemo(() => {
    const start = (modalPage - 1) * modalPageSize;
    return taskHistoryFilteredItems.slice(start, start + modalPageSize);
  }, [taskHistoryFilteredItems, modalPage, modalPageSize]);

  const taskHistoryAllStats = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let revision = 0;
    let totalPhotos = 0;
    taskHistoryRawItems.forEach((i) => {
      const st = i.verificationStatus || "Menunggu Verifikasi";
      if (st === "Terverifikasi") verified += 1;
      else if (st === "Revisi") revision += 1;
      else pending += 1;
      totalPhotos += getItemPhotoFiles(i).length;
    });
    return {
      total: taskHistoryRawItems.length,
      pending,
      verified,
      revision,
      totalPhotos,
    };
  }, [taskHistoryRawItems]);

  const taskHistoryStats = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let revision = 0;
    let totalPhotos = 0;
    taskHistoryFilteredItems.forEach((i) => {
      const st = i.verificationStatus || "Menunggu Verifikasi";
      if (st === "Terverifikasi") verified += 1;
      else if (st === "Revisi") revision += 1;
      else pending += 1;
      totalPhotos += getItemPhotoFiles(i).length;
    });
    return {
      total: taskHistoryFilteredItems.length,
      pending,
      verified,
      revision,
      totalPhotos,
    };
  }, [taskHistoryFilteredItems]);

  // Handlers — Task Modal
  const openCreateTaskModal = () => {
    setEditingTaskId(null);
    setEditingTaskSkpNumber(null);
    setTaskStore("");
    setTaskCity("Surabaya");
    setTaskProgramType("Visibility");
    setTaskTitle("");
    setTaskPeriodStart(monthStartIso);
    setTaskPeriodEnd(monthEndIso);
    setTaskBudget(5000000);
    setTaskTargetRoles(["MD", "MDPS", "Salesman"]);
    setTaskModalOpen(true);
  };

  const openEditTaskModal = (t: ProgramTrackerTask) => {
    // Jika masih auto-SKP virtual, simpan sebagai override role untuk SKP tersebut
    setEditingTaskId(t.isAutoFromSkp ? null : t.id);
    setEditingTaskSkpNumber(t.skpNumber || null);
    setTaskStore(t.targetStore);
    setTaskCity(t.city);
    setTaskProgramType(t.programType);
    setTaskTitle(t.title);
    setTaskPeriodStart(t.periodStart);
    setTaskPeriodEnd(t.periodEnd);
    setTaskBudget(t.budgetAmount);
    setTaskTargetRoles(t.targetRoles.length ? t.targetRoles : ["MD", "MDPS", "Salesman"]);
    setTaskModalOpen(true);
  };

  const toggleRoleTarget = (r: OperationalRole) => {
    setTaskTargetRoles((prev) =>
      prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]
    );
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTask(true);
    try {
      const payload = {
        title: taskTitle,
        programType: taskProgramType,
        periodStart: taskPeriodStart,
        periodEnd: taskPeriodEnd,
        budgetAmount: taskBudget,
        city: taskCity,
        targetStore: taskStore,
        targetRoles: taskTargetRoles,
        skpNumber: editingTaskSkpNumber || undefined,
      };
      const res = editingTaskId
        ? await updateProgramTask(editingTaskId, account, payload)
        : await createProgramTask(account, payload);

      if (!res.success) {
        await appAlert({
          tone: "warning",
          title: "Data Tugas Belum Lengkap",
          message: res.error || "Periksa kembali isian tugas program.",
        });
        return;
      }
      if (res.tasks) setTasks(res.tasks);
      setTaskModalOpen(false);
      onToast(
        editingTaskSkpNumber
          ? `Role pelaksana SKP ${editingTaskSkpNumber} diperbarui (${taskTargetRoles.join(", ")})!`
          : editingTaskId
          ? "Tugas Program Manual berhasil diperbarui!"
          : `Tugas Program Manual "${taskTitle}" dibuat & notifikasi dikirim ke ${taskTargetRoles.join(", ")}!`
      );
    } finally {
      setSavingTask(false);
    }
  };

  const handleDeleteTask = async (t: ProgramTrackerTask) => {
    const ok = await appConfirm({
      tone: "danger",
      title: `Hapus Tugas "${t.title}"?`,
      message: `Tugas program di ${t.targetStore} (${t.city}) akan dihapus permanen. Laporan foto yang sudah masuk tetap aman di Riwayat Laporan.`,
      confirmLabel: "Ya, Hapus Tugas",
    });
    if (!ok) return;
    const next = await deleteProgramTask(t.id, account);
    setTasks(next);
    if (selectedTaskIdFilter === t.id) setSelectedTaskIdFilter(null);
    onToast(`Tugas "${t.title}" dihapus.`);
  };

  // Handlers — Report / Resubmit Modal (Multi-Foto JPG/PNG per Tanggal)
  const openNewReportForTask = (task: ProgramTrackerTask) => {
    setReportModalTarget({ mode: "new", task });
    setReportDate(getLocalTodayIso());
    setReportNotes("");
    setRevisionResponse("");
    setDraftPhotos([]);
  };

  const openResubmitReportModal = async (sub: ProgramTrackerItem, mode: "resubmit" | "edit_draft" = "resubmit") => {
    setReportModalTarget({ mode, existingSubmission: sub });
    setReportDate(sub.reportDate || getLocalTodayIso());
    setReportNotes(sub.notes || "");
    setRevisionResponse("");
    const existing = getItemPhotoFiles(sub);
    const hydrated = await Promise.all(
      existing.map(async (p) => {
        if (p.dataUrl) return { ...p, isExisting: true };
        const url = await getMediaLocally(p.key);
        return { ...p, dataUrl: url || undefined, isExisting: true };
      })
    );
    setDraftPhotos(hydrated);
  };

  const handlePhotoFilesPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;

    const invalid = files.filter(
      (f) => f.type !== "image/jpeg" && f.type !== "image/png" && !/\.(jpe?g|png)$/i.test(f.name)
    );
    if (invalid.length > 0) {
      await appAlert({
        tone: "warning",
        title: "Format File Tidak Sesuai",
        message: `Hanya file foto format JPG / PNG yang diizinkan. File ditolak: ${invalid
          .map((f) => f.name)
          .join(", ")}.`,
      });
    }

    const valid = files.filter(
      (f) => f.type === "image/jpeg" || f.type === "image/png" || /\.(jpe?g|png)$/i.test(f.name)
    );
    if (!valid.length) return;

    setUploadingPhotos(true);
    try {
      const added: Array<ProgramTrackerPhoto & { isExisting?: boolean }> = [];
      for (let i = 0; i < valid.length; i += 1) {
        const file = valid[i];
        const dataUrl = await fileToDataUrl(file, true);
        const ext = file.name.split(".").pop() || "jpg";
        const key = generateMediaKey("program-photos", `${account.code || "user"}_${i}`, ext);
        const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
        const isR2Url = savedUrl.startsWith("/api/media/");
        added.push({
          id: `photo-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
          key: isR2Url ? savedUrl : key,
          name: file.name,
          dataUrl: isR2Url ? savedUrl : dataUrl,
          uploadedAt: new Date().toISOString(),
          isExisting: false,
        });
      }
      setDraftPhotos((prev) => [...prev, ...added]);
      onToast(`${added.length} foto dokumentasi ditambahkan.`);
    } finally {
      setUploadingPhotos(false);
    }
  };

  const openPhotoInNewTab = async (photo: ProgramTrackerPhoto) => {
    let src = photo.dataUrl || null;
    if (!src && photo.key) {
      src =
        photo.key.startsWith("data:") ||
        photo.key.startsWith("http") ||
        photo.key.startsWith("/api/media/")
          ? photo.key
          : await getMediaLocally(photo.key);
    }
    if (!src) {
      await appAlert({
        tone: "warning",
        title: "Foto Tidak Tersedia",
        message: "Foto lama belum tersinkron ke cloud. Hapus dan upload ulang foto baru.",
      });
      return;
    }
    const blobUrl = src.startsWith("data:") ? dataUrlToBlobUrl(src) : src;
    if (blobUrl) window.open(blobUrl, "_blank", "noopener,noreferrer");
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportModalTarget) return;

    const cleanPhotos: ProgramTrackerPhoto[] = draftPhotos.map(
      ({ isExisting: _ignored, ...rest }) => rest
    );

    if (cleanPhotos.length === 0) {
      await appAlert({
        tone: "warning",
        title: "Foto Wajib Diupload",
        message: "Upload minimal 1 foto dokumentasi berformat JPG atau PNG.",
      });
      return;
    }

    setSavingReport(true);
    try {
      if (reportModalTarget.mode === "edit_draft" && reportModalTarget.existingSubmission) {
        const res = await updateDraftProgramDocumentation(
          reportModalTarget.existingSubmission.id,
          account,
          {
            reportDate,
            notes: reportNotes,
            photoFiles: cleanPhotos,
            sendNow: true,
          }
        );
        if (!res.success) {
          await appAlert({
            tone: "error",
            title: "Gagal Mengirim Draft Laporan",
            message: res.error || "Periksa kembali foto dan keterangan dokumentasi.",
          });
          return;
        }
        if (res.items) setItems(res.items);
        setReportModalTarget(null);
        onToast("Draft laporan diperbarui & dikirim ulang ke FC!");
      } else if (reportModalTarget.mode === "resubmit" && reportModalTarget.existingSubmission) {
        const res = await resubmitProgramDocumentation(
          reportModalTarget.existingSubmission.id,
          account,
          {
            reportDate,
            notes: reportNotes,
            revisionResponse,
            photoFiles: cleanPhotos,
          }
        );
        if (!res.success) {
          await appAlert({
            tone: "error",
            title: "Gagal Mengirim Ulang Laporan",
            message: res.error || "Periksa kembali data tanggapan revisi.",
          });
          return;
        }
        if (res.items) setItems(res.items);
        setReportModalTarget(null);
        onToast("Laporan revisi dokumentasi berhasil dikirim ulang ke FC!");
      } else if (reportModalTarget.task) {
        const t = reportModalTarget.task;
        const res = await submitProgramDocumentation(account, {
          taskId: t.id,
          skpNumber: t.skpNumber,
          reportDate,
          store: t.targetStore,
          city: t.city,
          program: t.title,
          programType: t.programType,
          period: `${formatIndoDate(t.periodStart)} - ${formatIndoDate(t.periodEnd)}`,
          budgetAmount: t.budgetAmount,
          targetRoles: t.targetRoles,
          notes: reportNotes,
          photos: cleanPhotos.map((p) => p.name),
          photoKeys: cleanPhotos.map((p) => p.key),
          photoFiles: cleanPhotos,
        });
        if (!res.success) {
          await appAlert({
            tone: "error",
            title: "Gagal Menyimpan Dokumentasi",
            message: res.error || "Periksa kembali foto dan keterangan dokumentasi.",
          });
          return;
        }
        if (res.items) setItems(res.items);
        setReportModalTarget(null);
        onToast(`Dokumentasi foto tgl ${formatIndoDate(reportDate)} tersimpan & dikirim ke FC!`);
      }
    } finally {
      setSavingReport(false);
    }
  };

  const handleSubmitFcRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fcRevisionTarget) return;
    if (!fcRevisionNote.trim()) {
      await appAlert({
        tone: "warning",
        title: "Catatan Revisi Wajib Diisi",
        message: "Tuliskan alasan revisi agar Manpower tahu bagian mana yang harus diperbaiki.",
      });
      return;
    }
    setSavingFcRevision(true);
    try {
      const next = await verifyProgramDocumentation(
        fcRevisionTarget.id,
        account,
        "Revisi",
        fcRevisionNote.trim()
      );
      setItems(next);
      setFcRevisionTarget(null);
      setFcRevisionNote("");
      onToast(`Laporan ${fcRevisionTarget.store} dikembalikan ke Manpower untuk revisi.`);
    } finally {
      setSavingFcRevision(false);
    }
  };

  const handleWithdrawSubmissionToDraft = async (sub: ProgramTrackerItem) => {
    const ok = await appConfirm({
      tone: "warning",
      title: `Batalkan Kirim Laporan Foto (${sub.store})?`,
      message: `Laporan dokumentasi tanggal ${formatIndoDate(
        sub.reportDate
      )} akan ditarik ke Draft agar Anda bisa melihat, mengedit, menghapus, atau mengirimnya lagi ke FC.`,
      confirmLabel: "Ya, Tarik ke Draft",
    });
    if (!ok) return;
    const next = await withdrawProgramSubmissionToDraft(sub.id, account);
    setItems(next);
    if (detailTarget?.id === sub.id) {
      setDetailTarget(next.find((x) => x.id === sub.id) || null);
    }
    onToast("Laporan ditarik ke Draft. Anda bisa Edit, Hapus, atau Kirim Lagi.");
  };

  const handleQuickResendDraftSubmission = async (sub: ProgramTrackerItem) => {
    const res = await updateDraftProgramDocumentation(sub.id, account, {
      reportDate: sub.reportDate || getLocalTodayIso(),
      notes: sub.notes,
      photoFiles: getItemPhotoFiles(sub),
      sendNow: true,
    });
    if (!res.success) {
      await appAlert({
        tone: "warning",
        title: "Tidak Dapat Mengirim Draft",
        message: res.error || "Lengkapi foto & keterangan terlebih dahulu lewat tombol Edit.",
      });
      return;
    }
    if (res.items) setItems(res.items);
    onToast(`Laporan dokumentasi ${sub.store} berhasil dikirim ulang ke FC!`);
  };

  const handleDeleteSubmission = async (sub: ProgramTrackerItem) => {
    const ok = await appConfirm({
      tone: "danger",
      title: `Hapus Laporan Foto (${sub.store})?`,
      message: `Yakin ingin menghapus permanen laporan dokumentasi tanggal ${formatIndoDate(
        sub.reportDate
      )} oleh ${sub.owner}?`,
      confirmLabel: "Ya, Hapus Laporan",
    });
    if (!ok) return;
    const next = await deleteProgramSubmission(sub.id, account);
    setItems(next);
    if (detailTarget?.id === sub.id) setDetailTarget(null);
    onToast("Laporan dokumentasi berhasil dihapus.");
  };

  const resolvedTaskTs = useMemo(() => resolveTsForCity(taskCity), [taskCity]);

  const exportFilterLabel = useMemo(() => {
    return [
      cityFilter !== "ALL" ? `Area_${cityFilter}` : "",
      roleFilter !== "ALL" ? roleFilter : "",
      subStatusFilter !== "ALL" ? subStatusFilter : "",
    ]
      .filter(Boolean)
      .join("_");
  }, [cityFilter, roleFilter, subStatusFilter]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">PROGRAM TRACKER • INPUT FOTO DOKUMENTASI</span>
          <h1 className="module-title">Monitoring Dokumentasi Program Toko</h1>
          <p className="module-desc">
            Program dari SKP yang sudah berjalan otomatis muncul di sini untuk upload foto dokumentasi. FC juga bisa membuat tugas program manual di luar SKP.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="btn-soft-action"
            onClick={async () => {
              if (filteredItems.length === 0) {
                await appAlert({
                  tone: "info",
                  title: "Belum Ada Laporan Foto",
                  message: "Tidak ada data laporan dokumentasi sesuai filter aktif untuk diexport.",
                });
                return;
              }
              await downloadProgramTrackerZip(filteredItems, exportFilterLabel || undefined);
              onToast(`ZIP ${filteredItems.length} laporan + foto dokumentasi berhasil didownload!`);
            }}
          >
            <Archive size={15} /> Download ZIP Foto ({filteredItems.length})
          </button>
          <button
            className="btn-soft-action"
            onClick={async () => {
              if (filteredItems.length === 0) {
                await appAlert({
                  tone: "info",
                  title: "Belum Ada Laporan Foto",
                  message: "Tidak ada data laporan dokumentasi sesuai filter aktif untuk diexport.",
                });
                return;
              }
              exportProgramTrackerExcel(filteredItems, exportFilterLabel || undefined);
              onToast("Rekap Excel Program Tracker (+ link foto) berhasil didownload!");
            }}
          >
            <FileSpreadsheet size={15} /> Export Excel
          </button>
          {isFcOrAdmin && (
            <button className="btn-primary-action" onClick={openCreateTaskModal}>
              <Plus size={15} /> Buat Program Manual
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tabs & Toolbar Filter Sejajar 1 Baris */}
      <div className="skp-toolbar-row">
        <div className="role-tabs-segmented">
          <button className={tab === "tasks" ? "active" : ""} onClick={() => setTab("tasks")}>
            Tugas Program ({roleScopedTasks.length})
          </button>
          <button
            className={tab === "submissions" ? "active" : ""}
            onClick={() => setTab("submissions")}
          >
            Riwayat Laporan Foto ({roleScopedItems.length})
          </button>
        </div>

        <div className="skp-toolbar-filters">
          <div className="skp-search-input-wrap">
            <Search size={14} />
            <input
              placeholder="Cari No SKP, toko, program, pelapor..."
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
          {(isFcOrAdmin || account.role === "TS" || account.role === "KAM") && (
            <div className="skp-filter-select-wrap">
              <SearchableSelect
                compact
                clearable
                value={roleFilter}
                onChange={setRoleFilter}
                placeholder="Semua Role"
                options={[
                  { value: "ALL", label: "Semua Role" },
                  { value: "MD", label: "MD" },
                  { value: "MDPS", label: "MDPS" },
                  { value: "Salesman", label: "Salesman" },
                ]}
              />
            </div>
          )}
          <div className="skp-filter-select-wrap status">
            {tab === "tasks" ? (
              <SearchableSelect
                compact
                clearable
                value={taskPeriodFilter}
                onChange={setTaskPeriodFilter}
                placeholder="Semua Periode"
                options={[
                  { value: "ALL", label: "Semua Periode" },
                  { value: "running", label: "Sedang Berjalan" },
                  { value: "upcoming", label: "Belum Mulai" },
                  { value: "ended", label: "Sudah Selesai" },
                ]}
              />
            ) : (
              <SearchableSelect
                compact
                clearable
                value={subStatusFilter}
                onChange={setSubStatusFilter}
                placeholder="Semua Status"
                options={[
                  { value: "ALL", label: "Semua Status" },
                  { value: "Menunggu Verifikasi", label: "Menunggu Verifikasi" },
                  { value: "Terverifikasi", label: "Terverifikasi" },
                  { value: "Revisi", label: "Perlu Revisi" },
                ]}
              />
            )}
          </div>
        </div>
      </div>

      {/* TAB 1: TUGAS PROGRAM (Otomatis dari SKP + Program Manual) */}
      {tab === "tasks" && (
        <article className="panel">
          <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="panel-title">Daftar Tugas Program Aktif</h2>
              <div className="skp-rekap-quick-pills">
                {[
                  { key: "ALL" as const, label: `Semua (${taskSourceCounts.all})` },
                  { key: "SKP" as const, label: `Dari SKP (${taskSourceCounts.skp})` },
                  { key: "MANUAL" as const, label: `Manual (${taskSourceCounts.manual})` },
                ].map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    className={`skp-quick-filter-pill ${
                      taskSourceFilter === pill.key ? "active" : ""
                    }`}
                    onClick={() => setTaskSourceFilter(pill.key)}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>
            <span className="count-pill">{filteredTasks.length} Tugas</span>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Program & Jenis</th>
                  <th>Target Toko & Kota</th>
                  <th>Periode & Sisa Hari</th>
                  <th>Budget</th>
                  <th>Target Role</th>
                  <th>Laporan Masuk</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedTasks.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 30 }} className="muted-text">
                      {roleScopedTasks.length === 0 ? (
                        isFcOrAdmin ? (
                          <>
                            Belum ada tugas program. Klik <strong>"+ Buat Tugas Program"</strong> untuk membuat program baru (bisa ambil langsung dari data SKP atau input manual).
                          </>
                        ) : (
                          <>Belum ada tugas program yang ditugaskan FC untuk role {account.role}.</>
                        )
                      ) : (
                        <>Tidak ada tugas program yang sesuai dengan filter saat ini.</>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedTasks.map((t) => {
                    const pInfo = getTaskPeriodInfo(t);
                    const linkedSubs = submissionsByTaskId.get(t.id) || [];
                    const verifiedCnt = linkedSubs.filter(
                      (s) => s.verificationStatus === "Terverifikasi"
                    ).length;
                    const pendingCnt = linkedSubs.filter(
                      (s) => (s.verificationStatus || "Menunggu Verifikasi") === "Menunggu Verifikasi"
                    ).length;
                    const revCnt = linkedSubs.filter((s) => s.verificationStatus === "Revisi").length;
                    const userCanReportTask =
                      canSubmitReport &&
                      (isFcOrAdmin || t.targetRoles.includes(account.role));

                    return (
                      <tr
                        key={t.id}
                        className={
                          pInfo.phase === "running"
                            ? "skp-row-running"
                            : pInfo.phase === "ended"
                            ? "skp-row-completed"
                            : ""
                        }
                      >
                        <td>
                          <strong>{t.title}</strong>
                          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", marginTop: 3 }}>
                            <small className="muted-text">{t.programType}</small>
                            {t.skpNumber ? (
                              <span className="prg-skp-tag">
                                <Link2 size={10} /> SKP: {t.skpNumber}
                              </span>
                            ) : (
                              <span className="prg-manual-tag">Manual</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <strong>{t.targetStore}</strong>
                          <br />
                          <small className="muted-text">
                            {t.city} • {t.tsName}
                          </small>
                        </td>
                        <td>
                          <div className="skp-period-range-text">
                            {formatIndoDate(t.periodStart)} - {formatIndoDate(t.periodEnd)}
                          </div>
                          <span className={`skp-period-pill ${pInfo.tone}`}>
                            <Clock size={10} /> {pInfo.label}
                          </span>
                        </td>
                        <td>
                          <strong>{currency.format(t.budgetAmount)}</strong>
                        </td>
                        <td>
                          <div className="prg-roles-wrap">
                            {t.targetRoles.map((r) => (
                              <span key={r} className="prg-role-chip">
                                {r}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="prg-report-count-btn"
                            onClick={() => openTaskHistoryModal(t)}
                            title="Klik untuk membuka pop-up daftar laporan foto pada tugas ini"
                          >
                            <strong>
                              {linkedSubs.length} Laporan{linkedSubs.length > 0 ? " Masuk" : ""}
                            </strong>
                            {linkedSubs.length === 0 ? (
                              <small>Belum ada laporan</small>
                            ) : (
                              <div className="prg-report-breakdown">
                                <span className="prg-rb-chip acc">
                                  ACC {verifiedCnt}/{linkedSubs.length}
                                </span>
                                <span
                                  className={`prg-rb-chip ${
                                    pendingCnt > 0 ? "pending" : "muted"
                                  }`}
                                >
                                  Tunggu {pendingCnt}
                                </span>
                                <span
                                  className={`prg-rb-chip ${revCnt > 0 ? "rev" : "muted"}`}
                                >
                                  Revisi {revCnt}
                                </span>
                              </div>
                            )}
                          </button>
                        </td>
                        <td>
                          <div className="action-buttons-cell">
                            {userCanReportTask && (
                              <button
                                type="button"
                                className="btn-table-action green"
                                onClick={() => openNewReportForTask(t)}
                                title="Upload laporan foto dokumentasi baru (bisa berkali-kali sesuai tanggal kunjungan)"
                              >
                                <Camera size={12} /> Lapor Foto
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => openTaskHistoryModal(t)}
                            >
                              <Eye size={12} /> Riwayat ({linkedSubs.length})
                            </button>
                            {isFcOrAdmin && (
                              <>
                                <button
                                  type="button"
                                  className="btn-table-action outline"
                                  onClick={() => openEditTaskModal(t)}
                                  title={
                                    t.isAutoFromSkp
                                      ? "Atur target role atau detail tugas otomatis dari SKP"
                                      : "Edit tugas program"
                                  }
                                >
                                  <Edit2 size={12} /> {t.isAutoFromSkp ? "Atur Role" : "Edit"}
                                </button>
                                {!t.isAutoFromSkp && (
                                  <button
                                    type="button"
                                    className="btn-table-action danger"
                                    onClick={() => void handleDeleteTask(t)}
                                  >
                                    <Trash2 size={12} /> Hapus
                                  </button>
                                )}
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
            totalItems={filteredTasks.length}
            currentPage={taskPage}
            pageSize={taskPageSize}
            onPageChange={setTaskPage}
            onPageSizeChange={setTaskPageSize}
            itemLabel="tugas program"
          />
        </article>
      )}

      {/* TAB 2: RIWAYAT LAPORAN FOTO (Multi-Laporan per Tanggal + Verifikasi / Revisi FC) */}
      {tab === "submissions" && (
        <>
          <section className="triad-summary-bar skp-rekap-kpi-5">
            <div>
              <strong>{summaryStats.total} Laporan</strong>
              <span>Total Laporan (Terfilter)</span>
            </div>
            <div>
              <strong style={{ color: "#b45309" }}>{summaryStats.pending} Laporan</strong>
              <span>Menunggu Verifikasi</span>
            </div>
            <div>
              <strong style={{ color: "#047857" }}>{summaryStats.verified} Laporan</strong>
              <span>Terverifikasi FC</span>
            </div>
            <div>
              <strong style={{ color: "#b91c1c" }}>{summaryStats.revision} Laporan</strong>
              <span>Perlu Revisi</span>
            </div>
            <div>
              <strong>{summaryStats.totalPhotos} Foto</strong>
              <span>Total Foto Dokumentasi</span>
            </div>
          </section>

          <article className="panel">
            <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h2 className="panel-title">Riwayat Laporan Foto Dokumentasi</h2>
                <div className="skp-rekap-quick-pills">
                  {[
                    { key: "ALL" as const, label: `Semua (${subSourceCounts.all})` },
                    { key: "SKP" as const, label: `Dari SKP (${subSourceCounts.skp})` },
                    { key: "MANUAL" as const, label: `Manual (${subSourceCounts.manual})` },
                  ].map((pill) => (
                    <button
                      key={pill.key}
                      type="button"
                      className={`skp-quick-filter-pill ${
                        subSourceFilter === pill.key ? "active" : ""
                      }`}
                      onClick={() => setSubSourceFilter(pill.key)}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                {selectedTaskBannerObj && (
                  <span className="prg-task-filter-chip">
                    Tugas: <strong>{selectedTaskBannerObj.targetStore}</strong> -{" "}
                    {selectedTaskBannerObj.title}
                    <button
                      type="button"
                      onClick={() => setSelectedTaskIdFilter(null)}
                      title="Tampilkan semua laporan"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {selectedTaskBannerObj && canSubmitReport && (
                  <button
                    type="button"
                    className="btn-primary-action"
                    onClick={() => openNewReportForTask(selectedTaskBannerObj)}
                  >
                    <Camera size={14} /> + Tambah Laporan Foto Lagi
                  </button>
                )}
                <span className="count-pill">{filteredItems.length} Laporan</span>
              </div>
            </div>

            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Tanggal Lapor</th>
                    <th>Toko & Kota</th>
                    <th>Program</th>
                    <th>Pelapor (PIC)</th>
                    <th>Foto</th>
                    <th>Keterangan</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: "center", padding: 30 }} className="muted-text">
                        Belum ada laporan foto dokumentasi yang sesuai filter.
                      </td>
                    </tr>
                  ) : (
                    paginatedItems.map((sub) => {
                      const photosCount = getItemPhotoFiles(sub).length;
                      const revCount = sub.revisionHistory?.length || 0;
                      const st = sub.verificationStatus || "Menunggu Verifikasi";
                      const isOwner =
                        sub.owner.toLowerCase() === account.name.toLowerCase() ||
                        (account.code && sub.ownerCode === account.code);
                      return (
                        <tr
                          key={sub.id}
                          className={
                            st === "Terverifikasi"
                              ? "skp-row-running"
                              : st === "Revisi"
                              ? "skp-row-claim-now"
                              : ""
                          }
                        >
                          <td>
                            <strong>{formatIndoDate(sub.reportDate)}</strong>
                            <br />
                            <small className="muted-text">{sub.lastUpdated}</small>
                          </td>
                          <td>
                            <strong>{sub.store}</strong>
                            <br />
                            <small className="muted-text">{sub.city}</small>
                          </td>
                          <td>
                            <div>{sub.program}</div>
                            <small className="muted-text">
                              {sub.programType || "-"}
                              {sub.skpNumber ? ` • ${sub.skpNumber}` : ""}
                            </small>
                          </td>
                          <td>
                            <strong>{sub.owner}</strong>
                            <br />
                            <small className="muted-text">{sub.ownerRole || "Manpower"}</small>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => setDetailTarget(sub)}
                            >
                              <Camera size={12} /> {photosCount} Foto
                            </button>
                          </td>
                          <td>
                            <div className="prg-notes-cell" title={sub.notes}>
                              {sub.notes}
                            </div>
                          </td>
                          <td>
                            <StatusBadge status={st} />
                            {revCount > 0 && (
                              <div className="skp-status-inline-meta">
                                <button
                                  type="button"
                                  className="skp-inline-link revision"
                                  onClick={() => setDetailTarget(sub)}
                                >
                                  <History size={11} /> {revCount} Revisi
                                </button>
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="action-buttons-cell">
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={() => setDetailTarget(sub)}
                              >
                                <Eye size={12} /> Detail
                              </button>

                              {isFcOrAdmin && st === "Menunggu Verifikasi" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-table-action green"
                                    onClick={async () => {
                                      const next = await verifyProgramDocumentation(
                                        sub.id,
                                        account,
                                        "Terverifikasi"
                                      );
                                      setItems(next);
                                      onToast(`Dokumentasi ${sub.store} Terverifikasi!`);
                                    }}
                                  >
                                    <Check size={12} /> Verifikasi
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-table-action danger"
                                    onClick={() => {
                                      setFcRevisionTarget(sub);
                                      setFcRevisionNote("");
                                    }}
                                  >
                                    <RotateCcw size={12} /> Revisi
                                  </button>
                                </>
                              )}

                              {st === "Revisi" && (isOwner || account.level === "master") && (
                                <button
                                  type="button"
                                  className="btn-table-action amber"
                                  onClick={() => void openResubmitReportModal(sub)}
                                >
                                  <Upload size={12} /> Kirim Ulang
                                </button>
                              )}

                              {st === "Draft" && (isOwner || account.level === "master") && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-table-action green"
                                    onClick={() => void handleQuickResendDraftSubmission(sub)}
                                    title="Kirim ulang draft laporan ke FC"
                                  >
                                    <Send size={12} /> Kirim Lagi
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-table-action outline"
                                    onClick={() => void openResubmitReportModal(sub, "edit_draft")}
                                    title="Edit foto, tanggal, atau keterangan draft"
                                  >
                                    <Edit2 size={12} /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-table-action danger"
                                    onClick={() => void handleDeleteSubmission(sub)}
                                    title="Hapus draft laporan permanen"
                                  >
                                    <Trash2 size={12} /> Hapus
                                  </button>
                                </>
                              )}

                              {isOwner && st === "Menunggu Verifikasi" && !isFcOrAdmin && (
                                <button
                                  type="button"
                                  className="btn-table-action amber"
                                  onClick={() => void handleWithdrawSubmissionToDraft(sub)}
                                  title="Tarik pengiriman laporan ke Draft sebelum diverifikasi FC"
                                >
                                  <RotateCcw size={12} /> Batal Kirim
                                </button>
                              )}

                              {st !== "Draft" && (isFcOrAdmin || (isOwner && st === "Revisi")) && (
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={() => void handleDeleteSubmission(sub)}
                                >
                                  <Trash2 size={12} /> Hapus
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

            <TablePagination
              totalItems={filteredItems.length}
              currentPage={subPage}
              pageSize={subPageSize}
              onPageChange={setSubPage}
              onPageSizeChange={setSubPageSize}
              itemLabel="laporan foto"
            />
          </article>
        </>
      )}

      {/* MODAL 0: RIWAYAT LAPORAN MASUK PER TUGAS (POP-UP TABEL + FILTER LENGKAP) */}
      {taskHistoryModalObj && (() => {
        const pInfo = getTaskPeriodInfo(taskHistoryModalObj);
        const userCanReportTask =
          canSubmitReport &&
          (isFcOrAdmin || taskHistoryModalObj.targetRoles.includes(account.role));
        const hasActiveModalFilter =
          Boolean(modalSearch.trim()) ||
          modalRoleFilter !== "ALL" ||
          modalStatusFilter !== "ALL" ||
          Boolean(modalDateFrom) ||
          Boolean(modalDateTo);
        const taskSlug = `${taskHistoryModalObj.targetStore}_${taskHistoryModalObj.city}`
          .replace(/[^A-Za-z0-9]+/g, "_")
          .slice(0, 40);

        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setTaskHistoryModalId(null);
            }}
          >
            <div className="modal-card skp-detail-modal prg-task-history-modal">
              {/* Header */}
              <div className="skp-detail-hero">
                <div className="skp-detail-hero-top">
                  <div className="skp-detail-hero-badges">
                    <span className="skp-detail-eyebrow">LAPORAN MASUK PROGRAM</span>
                    {taskHistoryModalObj.skpNumber ? (
                      <span className="prg-skp-tag">
                        <Link2 size={10} /> SKP: {taskHistoryModalObj.skpNumber}
                      </span>
                    ) : (
                      <span className="prg-manual-tag">Manual</span>
                    )}
                    <span className={`skp-period-pill ${pInfo.tone}`}>
                      <Clock size={10} /> {pInfo.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="close-btn"
                    onClick={() => setTaskHistoryModalId(null)}
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="skp-detail-hero-main">
                  <div>
                    <h2 className="skp-detail-store-title" style={{ marginBottom: 4 }}>
                      {taskHistoryModalObj.targetStore} - {taskHistoryModalObj.title}
                    </h2>
                    <div className="skp-detail-meta-row" style={{ flexWrap: "wrap" }}>
                      <span>{taskHistoryModalObj.programType}</span>
                      <span className="skp-meta-dot">•</span>
                      <span>{taskHistoryModalObj.city}</span>
                      <span className="skp-meta-dot">•</span>
                      <span>{taskHistoryModalObj.tsName}</span>
                      <span className="skp-meta-dot">•</span>
                      <span>
                        {formatIndoDate(taskHistoryModalObj.periodStart)} -{" "}
                        {formatIndoDate(taskHistoryModalObj.periodEnd)}
                      </span>
                      <span className="skp-meta-dot">•</span>
                      <strong>{currency.format(taskHistoryModalObj.budgetAmount)}</strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Scrollable Body */}
              <div className="skp-detail-scroll-body">
                {/* Keterangan Ringkas Status Program */}
                <div className="prg-modal-summary-banner">
                  <div className="prg-modal-summary-text">
                    Di program ini terdapat{" "}
                    <strong>{taskHistoryAllStats.total} laporan masuk</strong>:
                    <span className="prg-rb-chip acc">
                      ACC: {taskHistoryAllStats.verified}/{taskHistoryAllStats.total}
                    </span>
                    <span
                      className={`prg-rb-chip ${
                        taskHistoryAllStats.pending > 0 ? "pending" : "muted"
                      }`}
                    >
                      Menunggu Verifikasi: {taskHistoryAllStats.pending}
                    </span>
                    <span
                      className={`prg-rb-chip ${
                        taskHistoryAllStats.revision > 0 ? "rev" : "muted"
                      }`}
                    >
                      Revisi: {taskHistoryAllStats.revision}
                    </span>
                  </div>
                  {hasActiveModalFilter && (
                    <span className="prg-modal-filtered-note">
                      Menampilkan {taskHistoryFilteredItems.length} dari{" "}
                      {taskHistoryAllStats.total} laporan
                    </span>
                  )}
                </div>

                {/* KPI Ringkasan Terfilter (Klik untuk filter cepat status) */}
                <div className="prg-modal-kpi-strip">
                  <button
                    type="button"
                    className={`prg-modal-kpi-card clickable ${
                      modalStatusFilter === "ALL" ? "active" : ""
                    }`}
                    onClick={() => setModalStatusFilter("ALL")}
                  >
                    <strong>{taskHistoryStats.total} Laporan</strong>
                    <span>
                      Total {hasActiveModalFilter ? "(Terfilter)" : "Di Program Ini"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`prg-modal-kpi-card clickable ${
                      modalStatusFilter === "Terverifikasi" ? "active" : ""
                    }`}
                    onClick={() =>
                      setModalStatusFilter(
                        modalStatusFilter === "Terverifikasi" ? "ALL" : "Terverifikasi"
                      )
                    }
                  >
                    <strong style={{ color: "#047857" }}>
                      {taskHistoryAllStats.verified} / {taskHistoryAllStats.total}
                    </strong>
                    <span>Total ACC dari {taskHistoryAllStats.total} Laporan</span>
                  </button>
                  <button
                    type="button"
                    className={`prg-modal-kpi-card clickable ${
                      modalStatusFilter === "Menunggu Verifikasi" ? "active" : ""
                    }`}
                    onClick={() =>
                      setModalStatusFilter(
                        modalStatusFilter === "Menunggu Verifikasi"
                          ? "ALL"
                          : "Menunggu Verifikasi"
                      )
                    }
                  >
                    <strong style={{ color: "#b45309" }}>
                      {taskHistoryAllStats.pending} Laporan
                    </strong>
                    <span>Menunggu Verifikasi</span>
                  </button>
                  <button
                    type="button"
                    className={`prg-modal-kpi-card clickable ${
                      modalStatusFilter === "Revisi" ? "active" : ""
                    }`}
                    onClick={() =>
                      setModalStatusFilter(modalStatusFilter === "Revisi" ? "ALL" : "Revisi")
                    }
                  >
                    <strong style={{ color: "#b91c1c" }}>
                      {taskHistoryAllStats.revision} Laporan
                    </strong>
                    <span>Perlu Revisi</span>
                  </button>
                  <div className="prg-modal-kpi-card">
                    <strong style={{ color: "#1d4ed8" }}>
                      {taskHistoryStats.totalPhotos} Foto
                    </strong>
                    <span>Total Foto Dokumentasi</span>
                  </div>
                </div>

                {/* Filter Bar Lengkap */}
                <div className="prg-modal-filter-bar">
                  <div className="skp-search-input-wrap prg-modal-search">
                    <Search size={14} />
                    <input
                      placeholder="Cari pelapor, keterangan, tanggal..."
                      value={modalSearch}
                      onChange={(e) => setModalSearch(e.target.value)}
                    />
                  </div>

                  {(isFcOrAdmin || account.role === "TS" || account.role === "KAM") && (
                    <div className="skp-filter-select-wrap">
                      <SearchableSelect
                        compact
                        clearable
                        value={modalRoleFilter}
                        onChange={setModalRoleFilter}
                        placeholder="Semua Role"
                        options={[
                          { value: "ALL", label: "Semua Role" },
                          { value: "MD", label: "MD" },
                          { value: "MDPS", label: "MDPS" },
                          { value: "Salesman", label: "Salesman" },
                        ]}
                      />
                    </div>
                  )}

                  <div className="skp-filter-select-wrap status">
                    <SearchableSelect
                      compact
                      clearable
                      value={modalStatusFilter}
                      onChange={setModalStatusFilter}
                      placeholder="Semua Status"
                      options={[
                        { value: "ALL", label: "Semua Status" },
                        { value: "Menunggu Verifikasi", label: "Menunggu Verifikasi" },
                        { value: "Terverifikasi", label: "Terverifikasi" },
                        { value: "Revisi", label: "Perlu Revisi" },
                      ]}
                    />
                  </div>

                  <div className="prg-modal-date-range">
                    <input
                      type="date"
                      value={modalDateFrom}
                      onChange={(e) => setModalDateFrom(e.target.value)}
                      title="Filter dari tanggal laporan"
                    />
                    <span>s/d</span>
                    <input
                      type="date"
                      value={modalDateTo}
                      onChange={(e) => setModalDateTo(e.target.value)}
                      title="Filter sampai tanggal laporan"
                    />
                  </div>

                  {hasActiveModalFilter && (
                    <button
                      type="button"
                      className="btn-table-action outline"
                      onClick={() => {
                        setModalSearch("");
                        setModalRoleFilter("ALL");
                        setModalStatusFilter("ALL");
                        setModalDateFrom("");
                        setModalDateTo("");
                      }}
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                  )}
                </div>

                {/* Tabel Laporan Masuk */}
                <div className="prg-modal-table-box">
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Tanggal Lapor</th>
                          <th>Pelapor (PIC)</th>
                          <th>Foto</th>
                          <th>Keterangan</th>
                          <th>Status</th>
                          <th>Aksi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {taskHistoryPaginatedItems.length === 0 ? (
                          <tr>
                            <td colSpan={6} style={{ textAlign: "center", padding: 30 }} className="muted-text">
                              {taskHistoryRawItems.length === 0
                                ? 'Belum ada laporan foto masuk untuk tugas program ini. Klik "+ Lapor Foto" di bawah untuk menambahkan dokumentasi pertama.'
                                : "Tidak ada laporan yang cocok dengan filter saat ini."}
                            </td>
                          </tr>
                        ) : (
                          taskHistoryPaginatedItems.map((sub) => {
                            const photosCount = getItemPhotoFiles(sub).length;
                            const revCount = sub.revisionHistory?.length || 0;
                            const st = sub.verificationStatus || "Menunggu Verifikasi";
                            const isOwner =
                              sub.owner.toLowerCase() === account.name.toLowerCase() ||
                              (account.code && sub.ownerCode === account.code);

                            return (
                              <tr
                                key={sub.id}
                                className={
                                  st === "Terverifikasi"
                                    ? "skp-row-running"
                                    : st === "Revisi"
                                    ? "skp-row-claim-now"
                                    : ""
                                }
                              >
                                <td>
                                  <strong>{formatIndoDate(sub.reportDate)}</strong>
                                  <br />
                                  <small className="muted-text">{sub.lastUpdated}</small>
                                </td>
                                <td>
                                  <strong>{sub.owner}</strong>
                                  <br />
                                  <small className="muted-text">
                                    {sub.ownerRole || "Manpower"}
                                  </small>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="btn-table-action outline"
                                    onClick={() => setDetailTarget(sub)}
                                  >
                                    <Camera size={12} /> {photosCount} Foto
                                  </button>
                                </td>
                                <td>
                                  <div className="prg-notes-cell" title={sub.notes}>
                                    {sub.notes}
                                  </div>
                                </td>
                                <td>
                                  <StatusBadge status={st} />
                                  {revCount > 0 && (
                                    <div className="skp-status-inline-meta">
                                      <button
                                        type="button"
                                        className="skp-inline-link revision"
                                        onClick={() => setDetailTarget(sub)}
                                      >
                                        <History size={11} /> {revCount} Revisi
                                      </button>
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <div className="action-buttons-cell">
                                    <button
                                      type="button"
                                      className="btn-table-action outline"
                                      onClick={() => setDetailTarget(sub)}
                                    >
                                      <Eye size={12} /> Detail
                                    </button>

                                    {isFcOrAdmin && st === "Menunggu Verifikasi" && (
                                      <>
                                        <button
                                          type="button"
                                          className="btn-table-action green"
                                          onClick={async () => {
                                            const next = await verifyProgramDocumentation(
                                              sub.id,
                                              account,
                                              "Terverifikasi"
                                            );
                                            setItems(next);
                                            onToast(`Dokumentasi ${sub.store} Terverifikasi!`);
                                          }}
                                        >
                                          <Check size={12} /> Verifikasi
                                        </button>
                                        <button
                                          type="button"
                                          className="btn-table-action danger"
                                          onClick={() => {
                                            setFcRevisionTarget(sub);
                                            setFcRevisionNote("");
                                          }}
                                        >
                                          <RotateCcw size={12} /> Revisi
                                        </button>
                                      </>
                                    )}

                                    {st === "Revisi" &&
                                      (isOwner || account.level === "master") && (
                                        <button
                                          type="button"
                                          className="btn-table-action amber"
                                          onClick={() => void openResubmitReportModal(sub)}
                                        >
                                          <Upload size={12} /> Kirim Ulang
                                        </button>
                                      )}

                                    {st === "Draft" && (isOwner || account.level === "master") && (
                                      <>
                                        <button
                                          type="button"
                                          className="btn-table-action green"
                                          onClick={() => void handleQuickResendDraftSubmission(sub)}
                                          title="Kirim ulang draft laporan ke FC"
                                        >
                                          <Send size={12} /> Kirim Lagi
                                        </button>
                                        <button
                                          type="button"
                                          className="btn-table-action outline"
                                          onClick={() => void openResubmitReportModal(sub, "edit_draft")}
                                          title="Edit foto, tanggal, atau keterangan draft"
                                        >
                                          <Edit2 size={12} /> Edit
                                        </button>
                                        <button
                                          type="button"
                                          className="btn-table-action danger"
                                          onClick={() => void handleDeleteSubmission(sub)}
                                          title="Hapus draft laporan permanen"
                                        >
                                          <Trash2 size={12} /> Hapus
                                        </button>
                                      </>
                                    )}

                                    {isOwner && st === "Menunggu Verifikasi" && !isFcOrAdmin && (
                                      <button
                                        type="button"
                                        className="btn-table-action amber"
                                        onClick={() => void handleWithdrawSubmissionToDraft(sub)}
                                        title="Tarik pengiriman laporan ke Draft sebelum diverifikasi FC"
                                      >
                                        <RotateCcw size={12} /> Batal Kirim
                                      </button>
                                    )}

                                    {st !== "Draft" && (isFcOrAdmin || (isOwner && st === "Revisi")) && (
                                      <button
                                        type="button"
                                        className="btn-table-action danger"
                                        onClick={() => void handleDeleteSubmission(sub)}
                                      >
                                        <Trash2 size={12} /> Hapus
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

                  <TablePagination
                    totalItems={taskHistoryFilteredItems.length}
                    currentPage={modalPage}
                    pageSize={modalPageSize}
                    onPageChange={setModalPage}
                    onPageSizeChange={setModalPageSize}
                    itemLabel="laporan foto"
                  />
                </div>
              </div>

              {/* Footer */}
              <div className="modal-foot skp-detail-footer">
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {userCanReportTask && (
                    <button
                      type="button"
                      className="btn-primary-action"
                      onClick={() => openNewReportForTask(taskHistoryModalObj)}
                    >
                      <Camera size={14} /> + Lapor Foto
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={async () => {
                      if (taskHistoryFilteredItems.length === 0) {
                        await appAlert({
                          tone: "info",
                          title: "Belum Ada Data",
                          message: "Tidak ada laporan pada filter saat ini untuk diexport.",
                        });
                        return;
                      }
                      exportProgramTrackerExcel(taskHistoryFilteredItems, taskSlug);
                      onToast("Rekap Excel laporan tugas berhasil didownload!");
                    }}
                  >
                    <FileSpreadsheet size={14} /> Export Excel ({taskHistoryFilteredItems.length})
                  </button>
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={async () => {
                      if (taskHistoryFilteredItems.length === 0) {
                        await appAlert({
                          tone: "info",
                          title: "Belum Ada Foto",
                          message: "Tidak ada foto dokumentasi pada filter saat ini untuk didownload.",
                        });
                        return;
                      }
                      await downloadProgramTrackerZip(taskHistoryFilteredItems, taskSlug);
                      onToast("ZIP foto dokumentasi tugas berhasil didownload!");
                    }}
                  >
                    <Archive size={14} /> Download ZIP ({taskHistoryFilteredItems.length})
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setTaskHistoryModalId(null)}
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 1: BUAT PROGRAM MANUAL (DI LUAR SKP) / ATUR ROLE PROGRAM SKP */}
      {taskModalOpen && (() => {
        const isLockedSkpTask = Boolean(editingTaskSkpNumber);
        return (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingTask) setTaskModalOpen(false);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 640 }}>
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  {isLockedSkpTask
                    ? `Atur Role Pelaksana Program SKP`
                    : editingTaskId
                    ? "Edit Tugas Program Manual"
                    : "Buat Tugas Program Manual (Di Luar SKP)"}
                </h3>
                <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  {isLockedSkpTask
                    ? "Detail toko, periode, dan budget otomatis mengikuti data SKP. Anda hanya perlu mengatur role pelaksana (MD / MDPS / Salesman)."
                    : "Untuk program lapangan tambahan di luar SKP (display khusus, POSM, event). Program dari SKP sudah muncul otomatis."}
                </p>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setTaskModalOpen(false)}
                disabled={savingTask}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTask}>
              {isLockedSkpTask && (
                <div className="prg-locked-skp-banner">
                  <Link2 size={14} />
                  <span>
                    Sumber Otomatis dari SKP: <strong>{editingTaskSkpNumber}</strong> (tidak dapat diubah dari sini; ubah data SKP melalui menu SKP Otomatis)
                  </span>
                </div>
              )}

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Target Toko (Wajib):</label>
                  <input
                    placeholder="Contoh: Apotek Sehat Jaya"
                    value={taskStore}
                    onChange={(e) => setTaskStore(e.target.value)}
                    readOnly={isLockedSkpTask}
                    className={isLockedSkpTask ? "readonly-input" : ""}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Kota / Area (Mapping TS Otomatis):</label>
                  {isLockedSkpTask ? (
                    <input value={taskCity} readOnly className="readonly-input" />
                  ) : (
                    <SearchableSelect
                      value={taskCity}
                      onChange={setTaskCity}
                      placeholder="Cari kota / area..."
                      options={getAreaOptions([taskCity]).map((a) => ({ value: a, label: a }))}
                    />
                  )}
                  <small className="text-blue">Auto TS: {resolvedTaskTs.tsName}</small>
                </div>
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Jenis Program:</label>
                  {isLockedSkpTask ? (
                    <input value={taskProgramType} readOnly className="readonly-input" />
                  ) : (
                    <SearchableSelect
                      value={taskProgramType}
                      onChange={setTaskProgramType}
                      placeholder="Pilih jenis program..."
                      options={[
                        { value: "Visibility", label: "Visibility Display" },
                        { value: "Promo Fund", label: "Promo Fund" },
                        { value: "Rafraksi", label: "Rafraksi" },
                        { value: "Rebate", label: "Rebate" },
                        { value: "POSM / Event", label: "POSM / Event Toko" },
                      ]}
                    />
                  )}
                </div>
                <div className="input-group">
                  <label>Nama / Judul Program (Wajib):</label>
                  <input
                    placeholder="Contoh: Visibility Display Gondola Sensodyne"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    readOnly={isLockedSkpTask}
                    className={isLockedSkpTask ? "readonly-input" : ""}
                    required
                  />
                </div>
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Periode Mulai:</label>
                  <input
                    type="date"
                    value={taskPeriodStart}
                    onChange={(e) => setTaskPeriodStart(e.target.value)}
                    readOnly={isLockedSkpTask}
                    className={isLockedSkpTask ? "readonly-input" : ""}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Periode Selesai:</label>
                  <input
                    type="date"
                    value={taskPeriodEnd}
                    onChange={(e) => setTaskPeriodEnd(e.target.value)}
                    readOnly={isLockedSkpTask}
                    className={isLockedSkpTask ? "readonly-input" : ""}
                    required
                  />
                </div>
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Budget Program (Rp):</label>
                  <RupiahInput
                    value={taskBudget}
                    onChange={setTaskBudget}
                    min={0}
                    readOnly={isLockedSkpTask}
                    placeholder="Contoh: 5.000.000"
                  />
                </div>
                <div className="input-group">
                  <label>Target Role Pelaksana (Wajib min. 1):</label>
                  <div className="prg-role-check-group">
                    {(["MD", "MDPS", "Salesman"] as OperationalRole[]).map((r) => {
                      const active = taskTargetRoles.includes(r);
                      return (
                        <label
                          key={r}
                          className={`prg-role-check-pill ${active ? "active" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleRoleTarget(r)}
                          />
                          <span>{r}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setTaskModalOpen(false)}
                  disabled={savingTask}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action" disabled={savingTask}>
                  {savingTask
                    ? "Menyimpan..."
                    : isLockedSkpTask
                    ? "Simpan Target Role"
                    : editingTaskId
                    ? "Simpan Perubahan Tugas"
                    : "Simpan Program Manual"}
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* MODAL 2: MANPOWER LAPOR FOTO DOKUMENTASI / KIRIM ULANG REVISI */}
      {reportModalTarget && (() => {
        const isResubmit = reportModalTarget.mode === "resubmit";
        const subObj = reportModalTarget.existingSubmission;
        const taskObj = reportModalTarget.task;
        const revList = subObj?.revisionHistory || [];
        const latestFcRev = [...revList].reverse().find((r) => r.stage === "FC_TO_MANPOWER");
        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingReport) setReportModalTarget(null);
            }}
          >
            <div className="modal-card" style={{ maxWidth: 590 }}>
              <div className="modal-head">
                <div>
                  <h3 style={{ margin: 0 }}>
                    {isResubmit
                      ? "Kirim Ulang Revisi Dokumentasi Foto"
                      : "Lapor Dokumentasi Foto Program"}
                  </h3>
                  <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                    {isResubmit
                      ? `${subObj?.store} (${subObj?.city}) • ${subObj?.program}`
                      : `${taskObj?.targetStore} (${taskObj?.city}) • ${taskObj?.title}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="close-btn"
                  onClick={() => setReportModalTarget(null)}
                  disabled={savingReport}
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitReport}>
                {isResubmit && latestFcRev && (
                  <div className="skp-fc-rev-banner" style={{ marginBottom: 12 }}>
                    <div className="skp-fc-rev-banner-head">
                      <AlertTriangle size={15} />
                      <strong>Catatan Revisi dari FC ({latestFcRev.actorName})</strong>
                      <span>{formatIndoDateTime(latestFcRev.at)}</span>
                    </div>
                    <p className="skp-fc-rev-banner-note">"{latestFcRev.note}"</p>
                    <small>
                      Anda bisa melihat/menghapus foto sebelumnya, menambah foto baru, atau tetap menggunakan foto lama bila sebenarnya sudah sesuai.
                    </small>
                  </div>
                )}

                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Tanggal Lapor / Kunjungan (Wajib):</label>
                    <input
                      type="date"
                      value={reportDate}
                      max={getLocalTodayIso()}
                      onChange={(e) => setReportDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Pelapor (Akun Login):</label>
                    <input
                      value={`${account.name} (${account.role})`}
                      readOnly
                      className="readonly-input"
                    />
                  </div>
                </div>

                <div className="input-group">
                  <label>
                    Upload Foto Dokumentasi ({draftPhotos.length} foto - wajib JPG / PNG, bisa banyak foto):
                  </label>
                  <label className="skp-multi-upload-dropzone">
                    <Upload size={16} />
                    <span>
                      <strong>Klik untuk pilih / tambah foto (JPG / PNG)</strong>
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      multiple
                      onChange={handlePhotoFilesPick}
                      style={{ display: "none" }}
                    />
                  </label>
                  {uploadingPhotos && <small className="text-blue">Mengompres & memuat foto...</small>}

                  {draftPhotos.length > 0 && (
                    <div className="skp-report-file-list">
                      {draftPhotos.map((p, idx) => (
                        <div key={p.id || idx} className="skp-report-file-row">
                          <div className="skp-report-file-thumb">
                            {p.dataUrl ? <img src={p.dataUrl} alt={p.name} /> : <Camera size={16} />}
                          </div>
                          <div className="skp-report-file-info">
                            <strong title={p.name}>{p.name}</strong>
                            <span
                              className={`skp-file-origin-tag ${
                                p.isExisting ? "existing" : "new"
                              }`}
                            >
                              {p.isExisting ? "Foto Sebelumnya" : "Foto Baru"}
                            </span>
                          </div>
                          <div className="skp-report-file-actions">
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => void openPhotoInNewTab(p)}
                            >
                              <ExternalLink size={12} /> Lihat
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={() =>
                                setDraftPhotos((prev) => prev.filter((x) => x.id !== p.id))
                              }
                            >
                              <Trash2 size={12} /> Hapus
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="input-group">
                  <label>Keterangan Dokumentasi (Wajib):</label>
                  <textarea
                    rows={3}
                    placeholder="Jelaskan kondisi display, posisi rak, kelengkapan POSM, atau catatan kunjungan toko..."
                    value={reportNotes}
                    onChange={(e) => setReportNotes(e.target.value)}
                    required
                  />
                </div>

                {isResubmit && (
                  <div className="input-group">
                    <label>Tanggapan / Alasan Balasan Revisi ke FC (Wajib):</label>
                    <textarea
                      rows={3}
                      placeholder="Contoh: Foto sudah diganti dengan sudut lebih jelas / Foto lama sudah sesuai posisi gondola..."
                      value={revisionResponse}
                      onChange={(e) => setRevisionResponse(e.target.value)}
                      required
                    />
                  </div>
                )}

                <div className="modal-foot">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setReportModalTarget(null)}
                    disabled={savingReport}
                  >
                    Batal
                  </button>
                  {reportModalTarget.mode === "edit_draft" && reportModalTarget.existingSubmission && (
                    <button
                      type="button"
                      className="btn-soft-action"
                      disabled={savingReport || uploadingPhotos}
                      onClick={async () => {
                        const cleanPhotos: ProgramTrackerPhoto[] = draftPhotos.map(
                          ({ isExisting: _ignored, ...rest }) => rest
                        );
                        setSavingReport(true);
                        try {
                          const res = await updateDraftProgramDocumentation(
                            reportModalTarget.existingSubmission!.id,
                            account,
                            {
                              reportDate,
                              notes: reportNotes,
                              photoFiles: cleanPhotos,
                              sendNow: false,
                            }
                          );
                          if (!res.success) {
                            await appAlert({
                              tone: "warning",
                              title: "Gagal Menyimpan Draft",
                              message: res.error || "Periksa kembali isian.",
                            });
                            return;
                          }
                          if (res.items) setItems(res.items);
                          setReportModalTarget(null);
                          onToast("Perubahan draft laporan berhasil disimpan!");
                        } finally {
                          setSavingReport(false);
                        }
                      }}
                    >
                      Simpan Draft
                    </button>
                  )}
                  <button
                    type="submit"
                    className="btn-primary-action"
                    disabled={savingReport || uploadingPhotos}
                  >
                    {savingReport
                      ? "Menyimpan..."
                      : reportModalTarget.mode === "edit_draft"
                      ? "Simpan & Kirim Lagi ke FC"
                      : isResubmit
                      ? "Kirim Ulang Revisi ke FC"
                      : "Simpan & Kirim ke FC"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL 3: CATATAN REVISI FC -> MANPOWER */}
      {fcRevisionTarget && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingFcRevision) setFcRevisionTarget(null);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 500 }}>
            <div className="modal-head">
              <div>
                <h3 style={{ margin: 0 }}>Kirim Revisi Dokumentasi ke Manpower</h3>
                <p className="muted-text" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  {fcRevisionTarget.store} ({fcRevisionTarget.city}) • Pelapor: {fcRevisionTarget.owner}
                </p>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setFcRevisionTarget(null)}
                disabled={savingFcRevision}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitFcRevision}>
              <div className="input-group">
                <label>Catatan Revisi (Wajib):</label>
                <textarea
                  rows={4}
                  placeholder="Contoh: Foto rak buram / belum menampilkan keseluruhan display Sensodyne, mohon foto ulang."
                  value={fcRevisionNote}
                  onChange={(e) => setFcRevisionNote(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setFcRevisionTarget(null)}
                  disabled={savingFcRevision}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action danger"
                  disabled={savingFcRevision}
                >
                  <RotateCcw size={14} /> {savingFcRevision ? "Mengirim..." : "Kirim Catatan Revisi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: DETAIL & GALERI FOTO LAPORAN (+ SEBELUM VS SESUDAH) */}
      {detailTarget && (() => {
        const hasBeforeAfter = detailBeforePhotos.length > 0;
        const renderPhotoGrid = (
          list: Array<{ photo: ProgramTrackerPhoto; url: string | null }>,
          compact = false
        ) => {
          if (detailLoading) {
            return <div className="skp-detail-empty-note">Memuat foto dokumentasi...</div>;
          }
          if (list.length === 0) {
            return <div className="skp-detail-empty-note">Tidak ada foto pada versi ini.</div>;
          }
          return (
            <div
              className={`prg-photo-gallery-grid ${compact ? "compact" : ""} ${
                !compact && list.length === 1 ? "single" : ""
              }`}
            >
              {list.map((entry, idx) => (
                <div key={entry.photo.id || idx} className="prg-gallery-tile">
                  {entry.url ? (
                    <div className="prg-gallery-img-wrap">
                      <img
                        src={entry.url}
                        alt={entry.photo.name}
                        onClick={() => void openPhotoInNewTab(entry.photo)}
                        title="Klik untuk membuka ukuran penuh"
                      />
                    </div>
                  ) : (
                    <div className="prg-gallery-missing">
                      <Camera size={22} />
                      <span>Foto lokal lama</span>
                    </div>
                  )}
                  <div className="prg-gallery-tile-foot">
                    <span title={entry.photo.name}>{entry.photo.name}</span>
                    {entry.url && (
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          type="button"
                          className="btn-table-action outline"
                          onClick={() => void openPhotoInNewTab(entry.photo)}
                          title="Buka di tab baru"
                        >
                          <ExternalLink size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn-table-action"
                          onClick={() =>
                            downloadDataUrlFile(
                              entry.url!,
                              entry.photo.name || `Foto_${idx + 1}.jpg`
                            )
                          }
                          title="Unduh foto"
                        >
                          <Download size={11} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          );
        };

        return (
          <div
            className="modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDetailTarget(null);
            }}
          >
            <div className="modal-card skp-detail-modal">
              <div className="skp-detail-hero">
                <div className="skp-detail-hero-top">
                  <div className="skp-detail-badges">
                    <span
                      className="skp-type-pill"
                      style={{
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        borderColor: "#bfdbfe",
                      }}
                    >
                      <Tag size={12} /> {detailTarget.programType || "Program"}
                    </span>
                    <StatusBadge status={detailTarget.verificationStatus || "Menunggu Verifikasi"} />
                  </div>
                  <button
                    type="button"
                    className="close-btn"
                    onClick={() => setDetailTarget(null)}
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
                      <span className="skp-meta-loc">
                        <MapPin size={12} /> {detailTarget.city}
                      </span>
                      <span className="skp-meta-dot">•</span>
                      <span className="skp-meta-loc">
                        <Calendar size={12} /> Lapor: {formatIndoDate(detailTarget.reportDate)}
                      </span>
                      {detailTarget.skpNumber && (
                        <>
                          <span className="skp-meta-dot">•</span>
                          <span className="skp-code-chip">{detailTarget.skpNumber}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="skp-detail-scroll-body">
                <div className="skp-detail-info-grid">
                  <div className="skp-detail-info-cell">
                    <span className="skp-info-label">
                      <Tag size={12} /> Nama Program
                    </span>
                    <strong>{detailTarget.program}</strong>
                  </div>
                  <div className="skp-detail-info-cell">
                    <span className="skp-info-label">
                      <User size={12} /> Pelapor (PIC)
                    </span>
                    <strong>
                      {detailTarget.owner} ({detailTarget.ownerRole || "Manpower"})
                    </strong>
                  </div>
                  <div className="skp-detail-info-cell">
                    <span className="skp-info-label">
                      <Users size={12} /> TS Area
                    </span>
                    <strong>{detailTarget.tsName || "-"}</strong>
                  </div>
                  <div className="skp-detail-info-cell">
                    <span className="skp-info-label">
                      <Check size={12} /> Verifikasi FC
                    </span>
                    <strong>
                      {detailTarget.verifiedBy
                        ? `${detailTarget.verifiedBy} (${formatIndoDateTime(detailTarget.verifiedAt)})`
                        : "Belum diverifikasi"}
                    </strong>
                  </div>
                </div>

                <div className="skp-detail-section-box">
                  <div className="skp-detail-section-head">
                    <span className="skp-detail-section-title">Keterangan Dokumentasi</span>
                  </div>
                  <p className="skp-detail-mechanism-text">{detailTarget.notes}</p>
                </div>

                {/* Galeri Foto (+ Toggle Sebelum vs Sesudah Revisi) */}
                <div className="skp-detail-proof-box">
                  <div className="skp-detail-proof-head">
                    <div>
                      <strong>
                        <Camera size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                        Galeri Foto Dokumentasi ({detailPhotos.length} Foto)
                      </strong>
                      <small>
                        {hasBeforeAfter
                          ? `Terbaru: ${detailPhotos.length} foto • Sebelum Revisi: ${detailBeforePhotos.length} foto`
                          : "Klik foto untuk memperbesar atau klik Unduh"}
                      </small>
                    </div>
                    {hasBeforeAfter && (
                      <div className="skp-ba-toggle-group">
                        <button
                          type="button"
                          className={`skp-ba-toggle-btn ${detailViewMode === "after" ? "active" : ""}`}
                          onClick={() => setDetailViewMode("after")}
                        >
                          Sesudah ({detailPhotos.length})
                        </button>
                        <button
                          type="button"
                          className={`skp-ba-toggle-btn ${detailViewMode === "before" ? "active" : ""}`}
                          onClick={() => setDetailViewMode("before")}
                        >
                          Sebelum ({detailBeforePhotos.length})
                        </button>
                        <button
                          type="button"
                          className={`skp-ba-toggle-btn ${detailViewMode === "compare" ? "active" : ""}`}
                          onClick={() => setDetailViewMode("compare")}
                        >
                          Bandingkan
                        </button>
                      </div>
                    )}
                  </div>

                  {detailViewMode === "compare" && hasBeforeAfter ? (
                    <div className="skp-ba-compare-grid">
                      <div className="skp-ba-col before">
                        <div className="skp-ba-col-label before">
                          Sebelum Revisi ({detailBeforePhotos.length})
                        </div>
                        {renderPhotoGrid(detailBeforePhotos, true)}
                      </div>
                      <div className="skp-ba-col after">
                        <div className="skp-ba-col-label after">
                          Sesudah Revisi ({detailPhotos.length})
                        </div>
                        {renderPhotoGrid(detailPhotos, true)}
                      </div>
                    </div>
                  ) : detailViewMode === "before" && hasBeforeAfter ? (
                    renderPhotoGrid(detailBeforePhotos, false)
                  ) : (
                    renderPhotoGrid(detailPhotos, false)
                  )}
                </div>

                {/* Riwayat Revisi */}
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
                        const isReturn = rev.stage === "FC_TO_MANPOWER";
                        return (
                          <div
                            key={rev.id}
                            className={`skp-revision-item ${isReturn ? "return" : "resubmit"}`}
                          >
                            <div className="skp-revision-item-top">
                              <span
                                className={`skp-revision-stage-pill ${
                                  isReturn ? "return" : "resubmit"
                                }`}
                              >
                                #{arr.length - idx} • {rev.stageLabel}
                              </span>
                              <span className="skp-revision-time">
                                {formatIndoDateTime(rev.at)}
                              </span>
                            </div>
                            <div className="skp-revision-actor">
                              Oleh: <strong>{rev.actorName}</strong> ({rev.actorRole})
                            </div>
                            <p className="skp-revision-note">{rev.note}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="skp-detail-empty-note">
                      Belum ada riwayat revisi pada laporan dokumentasi ini.
                    </div>
                  )}
                </div>
              </div>

              <div className="modal-foot skp-detail-footer">
                <div style={{ display: "flex", gap: 6 }}>
                  {isFcOrAdmin &&
                    (detailTarget.verificationStatus || "Menunggu Verifikasi") ===
                      "Menunggu Verifikasi" && (
                      <>
                        <button
                          type="button"
                          className="btn-table-action green"
                          onClick={async () => {
                            const next = await verifyProgramDocumentation(
                              detailTarget.id,
                              account,
                              "Terverifikasi"
                            );
                            setItems(next);
                            onToast(`Dokumentasi ${detailTarget.store} Terverifikasi!`);
                          }}
                        >
                          <Check size={13} /> Verifikasi
                        </button>
                        <button
                          type="button"
                          className="btn-table-action danger"
                          onClick={() => {
                            const target = detailTarget;
                            setDetailTarget(null);
                            setFcRevisionTarget(target);
                            setFcRevisionNote("");
                          }}
                        >
                          <RotateCcw size={13} /> Revisi
                        </button>
                      </>
                    )}
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setDetailTarget(null)}
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
