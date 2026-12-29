import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  Edit2,
  Eye,
  FileSpreadsheet,
  FileText,
  Info,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational } from "../../lib/access";
import {
  computeAttendanceStatus,
  DEFAULT_ATTENDANCE_SETTINGS,
  fetchAttendanceByDateRange,
  fetchAttendanceSettings,
  type AttendanceSettings,
  type LiveAttendanceItem,
} from "../../lib/attendanceService";
import {
  downloadDataUrlFile,
  downloadLeaveLetterPdf,
  exportAdjustmentsExcel,
} from "../../lib/exportService";
import {
  calculateEffectiveLeaveWithSkd,
  computeLeaveBalance,
  createLeaveRequest,
  deleteLeaveRequest,
  enumerateDateRange,
  fetchLeaveRequests,
  getCancelledLeaveDatesForUser,
  getUserActiveAnnualLeaveDatesMap,
  getUserSkdDatesMap,
  updateLeaveRequest,
  updateLeaveStatus,
} from "../../lib/leaveService";
import {
  fetchAllWeeklyOffSchedules,
  fetchCarryOverPolicies,
  fetchHolidays,
  getHolidayForDate,
  getNonWorkingReasonForDate,
  resolveUserOffDatesForMonth,
} from "../../lib/masterDataService";
import {
  fileToDataUrl,
  generateMediaKey,
  getMediaLocally,
  saveMediaLocally,
} from "../../lib/mediaStorageService";
import type {
  DemoAccount,
  HolidayItem,
  LeaveRequest,
  LeaveType,
  WeeklyOffSchedule,
} from "../../types";
import { appConfirm } from "../AppDialog";
import { InlineSignaturePicker } from "../InlineSignaturePicker";
import { SearchableSelect } from "../SearchableSelect";
import { StatusBadge } from "../StatusBadge";
import {
  fetchUserSignatures,
  findUserSignatureDataUrl,
} from "../../lib/orgConfigService";

const DAY_NAMES_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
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

function formatDateReadable(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  const dayName = Number.isNaN(dt.getTime()) ? "" : DAY_NAMES_ID[dt.getDay()];
  return `${dayName ? `${dayName}, ` : ""}${d} ${MONTH_SHORT_ID[m - 1] || m} ${y}`;
}

interface LeaveNoticeDialog {
  tone: "warning" | "error" | "info" | "confirm";
  title: string;
  message: string;
  details?: string[];
  confirmLabel?: string;
  onConfirm?: () => void | Promise<void>;
}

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
  const [swapOriginalDate, setSwapOriginalDate] = useState("");
  const [swapTargetDate, setSwapTargetDate] = useState(todayIso);
  const [adjustmentTime, setAdjustmentTime] = useState("08:00");
  const [attSettings, setAttSettings] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState("");
  const [selectedCancelLeaveId, setSelectedCancelLeaveId] = useState("");
  const [fcSignature, setFcSignature] = useState(`TTD_DIGITAL_${account.name}`);
  const [evidenceFile, setEvidenceFile] = useState<{ key: string; name: string; dataUrl: string } | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Detail modal, Edit modal, Styled Rule/Confirmation modal, Reject reason modal
  const [detailTarget, setDetailTarget] = useState<LeaveRequest | null>(null);
  const [editTarget, setEditTarget] = useState<LeaveRequest | null>(null);
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [editSwapOrig, setEditSwapOrig] = useState("");
  const [editSwapTarget, setEditSwapTarget] = useState("");
  const [editAdjTime, setEditAdjTime] = useState("08:00");
  const [editFcSignature, setEditFcSignature] = useState("");
  const [editStatus, setEditStatus] = useState<LeaveRequest["status"]>("FC Review");
  const [editEvidenceFile, setEditEvidenceFile] = useState<File | null>(null);
  const [editReason, setEditReason] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [noticeDialog, setNoticeDialog] = useState<LeaveNoticeDialog | null>(null);
  const [fcApproveTarget, setFcApproveTarget] = useState<LeaveRequest | null>(null);
  const [fcApproveSigUrl, setFcApproveSigUrl] = useState<string | null>(null);
  const [submittingFcApprove, setSubmittingFcApprove] = useState(false);
  const [applicantSigUrl, setApplicantSigUrl] = useState<string | null>(() =>
    findUserSignatureDataUrl({
      userCode: account.code || account.username || account.id,
      name: account.name,
    })
  );
  const [rejectTarget, setRejectTarget] = useState<LeaveRequest | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");

  // Upload HO Signed Modal
  const [hoUploadTarget, setHoUploadTarget] = useState<LeaveRequest | null>(null);
  const [hoFile, setHoFile] = useState<{ key: string; name: string; dataUrl: string } | null>(null);
  const [uploadingHoFile, setUploadingHoFile] = useState(false);

  // Evidence preview modal
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; name: string } | null>(null);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [weeklyOffMap, setWeeklyOffMap] = useState<Record<string, WeeklyOffSchedule>>({});
  const [swapTargetCheckin, setSwapTargetCheckin] = useState<LiveAttendanceItem | null>(null);
  const [rangeCheckedInDates, setRangeCheckedInDates] = useState<Set<string>>(new Set());
  const [policyVersion, setPolicyVersion] = useState(0);

  const loadData = useCallback(async () => {
    const [list, hols, wOff, settings] = await Promise.all([
      fetchLeaveRequests(),
      fetchHolidays(),
      fetchAllWeeklyOffSchedules(),
      fetchAttendanceSettings(account.division),
      fetchCarryOverPolicies(),
      fetchUserSignatures(),
    ]);
    setRequests(list);
    setHolidays(hols);
    setWeeklyOffMap(wOff);
    if (settings) setAttSettings(settings);
    setApplicantSigUrl(
      findUserSignatureDataUrl({
        userCode: account.code || account.username || account.id,
        name: account.name,
      })
    );
    setPolicyVersion((v) => v + 1);
  }, [account.division, account.code, account.username, account.id, account.name]);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  // Deep-link dari klik Notifikasi (langsung buka detail pengajuan sesuai ID)
  useEffect(() => {
    const tryFocusFromDocId = (docId?: string | null) => {
      if (!docId || requests.length === 0) return;
      const matched = requests.find((r) => r.id.toUpperCase() === docId.toUpperCase());
      if (matched) {
        setTypeFilter("ALL");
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
        if (parsed?.moduleKey === "leave" && parsed?.docId && Date.now() - (parsed.ts || 0) < 15000) {
          tryFocusFromDocId(parsed.docId);
        }
      }
    } catch {
      // ignore
    }

    const onFocusDoc = (e: Event) => {
      const detail = (e as CustomEvent<{ moduleKey?: string; docId?: string }>).detail;
      if (detail?.moduleKey === "leave" && detail?.docId) {
        tryFocusFromDocId(detail.docId);
      }
    };
    window.addEventListener("fieldforce:focus-doc", onFocusDoc);
    return () => window.removeEventListener("fieldforce:focus-doc", onFocusDoc);
  }, [requests]);

  // Daftar tanggal OFF mingguan milik user (untuk dropdown Tanggal Off Asli pada Tukar Off)
  const myScheduledOffOptions = useMemo(() => {
    const isos = new Set<string>();
    Object.values(weeklyOffMap).forEach((sch) => {
      const [yStr, mStr] = (sch.yearMonth || "").split("-");
      const y = Number(yStr);
      const m = Number(mStr);
      if (!y || !m) return;
      const daysCount = new Date(y, m, 0).getDate();
      const offSet = resolveUserOffDatesForMonth(sch, account, y, m - 1, daysCount);
      offSet.forEach((d) => {
        const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        // Kecualikan jika jatuh pada hari libur nasional/area
        if (!getHolidayForDate(iso, account.area, holidays)) {
          isos.add(iso);
        }
      });
    });

    return Array.from(isos)
      .sort()
      .map((iso) => ({
        value: iso,
        label: formatDateReadable(iso),
        sublabel: `Jadwal OFF (${iso})`,
      }));
  }, [weeklyOffMap, account, holidays]);

  // Saat pindah ke Tukar Off, otomatis pilih jadwal OFF pertama milik user
  useEffect(() => {
    if (leaveType !== "off_swap") return;
    if (myScheduledOffOptions.length === 0) {
      setSwapOriginalDate("");
      return;
    }
    const stillValid = myScheduledOffOptions.some((o) => o.value === swapOriginalDate);
    if (!stillValid) {
      setSwapOriginalDate(myScheduledOffOptions[0].value);
    }
  }, [leaveType, myScheduledOffOptions, swapOriginalDate]);

  // Perhitungan hari efektif (mengecualikan libur nasional/area, OFF mingguan, & tanggal SKD utk cuti/adjustment)
  const effectiveCalc = useMemo(() => {
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    return calculateEffectiveLeaveWithSkd(
      leaveType,
      startDate,
      effectiveEnd,
      account,
      requests,
      holidays,
      weeklyOffMap
    );
  }, [leaveType, startDate, endDate, account, requests, holidays, weeklyOffMap]);

  // Cek live presensi check-in user pada rentang startDate..endDate saat ajukan Cuti Tahunan
  useEffect(() => {
    if (!modalOpen || leaveType !== "annual_leave" || !startDate) {
      setRangeCheckedInDates(new Set());
      return;
    }
    let mounted = true;
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    const codeCandidates = [account.code, account.username, account.id]
      .filter(Boolean)
      .map((x) => String(x).trim().toLowerCase());
    const nameLower = account.name.trim().toLowerCase();

    void fetchAttendanceByDateRange(startDate, effectiveEnd).then((list) => {
      if (!mounted) return;
      const set = new Set<string>();
      list.forEach((att) => {
        const aCode = (att.userCode || "").trim().toLowerCase();
        const aName = (att.name || "").trim().toLowerCase();
        if ((aCode && codeCandidates.includes(aCode)) || (nameLower && aName === nameLower)) {
          if (att.workDate) set.add(att.workDate);
        }
      });
      setRangeCheckedInDates(set);
    });
    return () => {
      mounted = false;
    };
  }, [modalOpen, leaveType, startDate, endDate, account]);

  // Cek live bentrok tanggal (2x cuti di hari yang sama, 2x SKD di hari yang sama, atau cuti di hari yang sudah absen)
  const dateConflictIssues = useMemo(() => {
    const issues: string[] = [];
    if (leaveType === "annual_leave") {
      const existingAnnualMap = getUserActiveAnnualLeaveDatesMap(
        account.name,
        account.code || account.username,
        requests
      );
      effectiveCalc.effectiveDates.forEach((iso) => {
        const dup = existingAnnualMap.get(iso);
        if (dup) {
          issues.push(
            `${formatDateReadable(iso)} — Sudah pernah mengajukan Cuti Tahunan (${dup.id} • ${dup.status})`
          );
        } else if (rangeCheckedInDates.has(iso)) {
          issues.push(
            `${formatDateReadable(iso)} — Sudah tercatat presensi check-in (tidak bisa cuti di hari yang sudah absen)`
          );
        }
      });
    } else if (leaveType === "sick") {
      const existingSkdMap = getUserSkdDatesMap(
        account.name,
        account.code || account.username,
        requests
      );
      effectiveCalc.effectiveDates.forEach((iso) => {
        const dup = existingSkdMap.get(iso);
        if (dup) {
          issues.push(
            `${formatDateReadable(iso)} — Sudah pernah mengajukan SKD (${dup.id} • ${dup.status})`
          );
        }
      });
    }
    return issues;
  }, [leaveType, account, requests, effectiveCalc.effectiveDates, rangeCheckedInDates]);

  // Cek live apakah user sudah absen/check-in pada swapTargetDate (tidak boleh tukar off ke tanggal yang sudah absen)
  useEffect(() => {
    if (leaveType !== "off_swap" || !swapTargetDate) {
      setSwapTargetCheckin(null);
      return;
    }
    let mounted = true;
    const targetIso = swapTargetDate.slice(0, 10);
    const codeCandidates = [account.code, account.username, account.id]
      .filter(Boolean)
      .map((x) => String(x).trim().toLowerCase());
    const nameLower = account.name.trim().toLowerCase();

    void fetchAttendanceByDateRange(targetIso, targetIso).then((list) => {
      if (!mounted) return;
      const found =
        list.find((att) => {
          const aCode = (att.userCode || "").trim().toLowerCase();
          const aName = (att.name || "").trim().toLowerCase();
          return (aCode && codeCandidates.includes(aCode)) || (nameLower && aName === nameLower);
        }) || null;
      setSwapTargetCheckin(found);
    });
    return () => {
      mounted = false;
    };
  }, [leaveType, swapTargetDate, account]);

  const swapValidationError = useMemo(() => {
    if (leaveType !== "off_swap") return null;
    if (myScheduledOffOptions.length === 0 || !swapOriginalDate) {
      return "Jadwal libur mingguan (OFF) Anda belum diatur oleh FC di Setting -> Jadwal Libur & Holiday.";
    }
    if (swapOriginalDate && swapTargetDate && swapOriginalDate === swapTargetDate) {
      return "Tanggal Off Pengganti harus berbeda dengan Tanggal Off Asli!";
    }
    const origHol = getHolidayForDate(swapOriginalDate, account.area, holidays);
    if (origHol) {
      return `Tanggal off asli (${swapOriginalDate}) adalah Hari Libur: ${origHol.name}.`;
    }
    const targetHol = getHolidayForDate(swapTargetDate, account.area, holidays);
    if (targetHol) {
      return `Tanggal off pengganti (${swapTargetDate}) adalah Hari Libur: ${targetHol.name}.`;
    }
    const targetNonWork = getNonWorkingReasonForDate(swapTargetDate, account, holidays, weeklyOffMap);
    if (targetNonWork && targetNonWork.kind === "off") {
      return `Tanggal off pengganti (${swapTargetDate}) sudah merupakan jadwal OFF mingguan Anda. Pilih hari kerja lain.`;
    }
    if (swapTargetCheckin) {
      return `Tanggal off pengganti (${swapTargetDate}) sudah tercatat presensi check-in (${
        swapTargetCheckin.checkInFull || swapTargetCheckin.checkIn
      } WIB). Tidak dapat Tukar Off ke tanggal yang sudah absen.`;
    }
    const targetSkd = getUserSkdDatesMap(account.name, account.code || account.username, requests).get(
      swapTargetDate
    );
    if (targetSkd) {
      return `Tanggal off pengganti (${swapTargetDate}) sudah tercatat SKD (${targetSkd.id}). Pilih tanggal lain.`;
    }
    const myCodeLower = (account.code || account.username || "").trim().toLowerCase();
    const myNameLower = account.name.trim().toLowerCase();
    const cancelledSet = getCancelledLeaveDatesForUser(account.name, account.code || account.username, requests);
    const targetCuti = requests.find(
      (r) =>
        r.type === "annual_leave" &&
        r.status !== "Rejected" &&
        r.status !== "Cancelled" &&
        ((myCodeLower && r.userCode && r.userCode.toLowerCase() === myCodeLower) ||
          r.employee.toLowerCase() === myNameLower) &&
        enumerateDateRange(r.startDate, r.endDate).includes(swapTargetDate) &&
        !cancelledSet.has(swapTargetDate)
    );
    if (targetCuti) {
      return `Tanggal off pengganti (${swapTargetDate}) sudah tercatat Cuti Tahunan (${targetCuti.id}). Pilih tanggal lain.`;
    }
    const alreadySwapped = requests.find(
      (r) =>
        r.type === "off_swap" &&
        r.status !== "Rejected" &&
        r.status !== "Cancelled" &&
        r.swapOriginalDate === swapOriginalDate &&
        ((myCodeLower && r.userCode && r.userCode.toLowerCase() === myCodeLower) ||
          r.employee.toLowerCase() === myNameLower)
    );
    if (alreadySwapped) {
      return `Tanggal off asli (${swapOriginalDate}) sudah pernah diajukan Tukar Off (${alreadySwapped.id}).`;
    }
    return null;
  }, [
    leaveType,
    myScheduledOffOptions.length,
    swapOriginalDate,
    swapTargetDate,
    swapTargetCheckin,
    account,
    holidays,
    weeklyOffMap,
    requests,
  ]);

  // Hitung jumlah hari otomatis secara efektif (tidak menghitung libur / OFF / SKD)
  useEffect(() => {
    if (leaveType === "off_swap") {
      setDays(swapValidationError ? 0 : 1);
      return;
    }
    if (startDate) {
      const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
      if (endDate !== effectiveEnd) setEndDate(effectiveEnd);
      setDays(effectiveCalc.effectiveDays);
    }
  }, [startDate, endDate, leaveType, effectiveCalc.effectiveDays, swapValidationError]);

  const balance = useMemo(
    () => computeLeaveBalance(account.name, account.code || account.username, requests),
    [account.name, account.code, account.username, requests, policyVersion]
  );

  // Daftar cuti tahunan aktif milik user (wajib dipilih saat ajukan Pembatalan Cuti)
  const myActiveAnnualLeaves = useMemo(() => {
    const myName = account.name.toLowerCase();
    const myCode = (account.code || account.username || "").toLowerCase();
    return requests.filter(
      (r) =>
        r.type === "annual_leave" &&
        r.status !== "Cancelled" &&
        r.status !== "Rejected" &&
        ((myCode && r.userCode && r.userCode.toLowerCase() === myCode) ||
          r.employee.toLowerCase() === myName)
    );
  }, [requests, account]);

  // Saat mode Pembatalan Cuti, otomatis kunci tanggal mulai & selesai sesuai kode cuti yang dipilih
  useEffect(() => {
    if (leaveType !== "cancellation") return;
    if (myActiveAnnualLeaves.length === 0) {
      setSelectedCancelLeaveId("");
      return;
    }
    const chosen =
      myActiveAnnualLeaves.find((c) => c.id === selectedCancelLeaveId) || myActiveAnnualLeaves[0];
    if (chosen) {
      if (chosen.id !== selectedCancelLeaveId) setSelectedCancelLeaveId(chosen.id);
      if (chosen.startDate) {
        setStartDate(chosen.startDate);
        setEndDate(chosen.endDate || chosen.startDate);
        setDays(
          calculateEffectiveLeaveWithSkd(
            "annual_leave",
            chosen.startDate,
            chosen.endDate || chosen.startDate,
            account,
            requests,
            holidays,
            weeklyOffMap
          ).effectiveDays
        );
      }
    }
  }, [leaveType, selectedCancelLeaveId, myActiveAnnualLeaves, account, requests, holidays, weeklyOffMap]);

  const visibleRequests = useMemo(() => {
    const isMine = (r: LeaveRequest) =>
      r.employee.toLowerCase() === account.name.toLowerCase() ||
      (account.code && r.userCode === account.code);
    const base = isReviewer
      ? requests.filter((r) => r.status !== "Draft" || isMine(r) || account.level === "master")
      : requests.filter((r) => isMine(r));
    if (typeFilter === "ALL") return base;
    return base.filter((r) => r.type === typeFilter);
  }, [requests, isReviewer, account, typeFilter]);

  const handleEvidencePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setNoticeDialog({
        tone: "warning",
        title: "Ukuran File Terlalu Besar",
        message: "Ukuran file lampiran maksimal 4 MB agar dapat tersimpan dengan aman ke Supabase.",
      });
      return;
    }
    setUploadingFile(true);
    try {
      const dataUrl = await fileToDataUrl(file, true);
      const ext = file.name.split(".").pop() || "jpg";
      const key = generateMediaKey("leave-evidence", account.code || "user", ext);
      const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
      const isR2Url = savedUrl.startsWith("/api/media/");
      setEvidenceFile({
        key: isR2Url ? savedUrl : key,
        name: file.name,
        dataUrl: isR2Url ? savedUrl : dataUrl,
      });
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
    if (file.size > 4 * 1024 * 1024) {
      setNoticeDialog({
        tone: "warning",
        title: "Ukuran File Hasil HO Melebihi Batas",
        message: "Ukuran file maksimal 4 MB agar dapat tersimpan dan diunduh oleh seluruh role.",
      });
      return;
    }
    setUploadingHoFile(true);
    try {
      const dataUrl = await fileToDataUrl(file, true);
      const ext = file.name.split(".").pop() || "pdf";
      const key = generateMediaKey("ho-signed", hoUploadTarget?.id || "cuti", ext);
      const savedUrl = await saveMediaLocally(key, dataUrl, file.name);
      const isR2Url = savedUrl.startsWith("/api/media/");
      setHoFile({
        key: isR2Url ? savedUrl : key,
        name: file.name,
        dataUrl: isR2Url ? savedUrl : dataUrl,
      });
    } catch {
      onToast("Gagal memproses file hasil HO.");
    } finally {
      setUploadingHoFile(false);
    }
  };

  const adjustmentStatusPreview = useMemo(
    () => computeAttendanceStatus(adjustmentTime || "08:00", attSettings),
    [adjustmentTime, attSettings]
  );

  const executeCreateLeave = async () => {
    const res = await createLeaveRequest(account, {
      type: leaveType,
      startDate,
      endDate,
      days,
      reason,
      targetLeaveId: leaveType === "cancellation" ? selectedCancelLeaveId : undefined,
      swapOriginalDate,
      swapTargetDate,
      adjustmentTime: leaveType === "adjustment" ? adjustmentTime : undefined,
      evidenceUrl: evidenceFile?.name,
      evidenceKey: evidenceFile?.key,
      evidenceDataUrl: evidenceFile?.dataUrl,
      fcSignature: account.role === "FC" ? fcSignature : undefined,
    });

    if (!res.success) {
      setNoticeDialog({
        tone: "warning",
        title: "Pengajuan Tidak Memenuhi Aturan",
        message: res.error || "Pengajuan tidak dapat diproses.",
        details:
          leaveType === "annual_leave"
            ? [
                `Batas cuti tahunan maksimal ${balance.maxDaysPerMonth} hari per bulan.`,
                `Terpakai bulan ini: ${balance.usedThisMonth}/${balance.maxDaysPerMonth} hari • Sisa saldo tahunan: ${balance.remaining} hari.`,
                "Hari libur nasional/area, jadwal OFF mingguan, dan tanggal SKD otomatis tidak dihitung.",
              ]
            : undefined,
      });
      return;
    }

    if (res.requests) setRequests(res.requests);
    setModalOpen(false);
    setReason("");
    setAdjustmentTime("08:00");
    setSelectedCancelLeaveId("");
    setEvidenceFile(null);
    onToast("Pengajuan berhasil disubmit sesuai aturan role!");
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();

    // Cek awal untuk Tukar Off tanggal sama -> tampilkan modal peringatan yang rapi
    if (leaveType === "off_swap" && swapOriginalDate && swapOriginalDate === swapTargetDate) {
      setNoticeDialog({
        tone: "warning",
        title: "Tanggal Tukar Off Harus Berbeda",
        message: "Tanggal Off Pengganti tidak boleh sama dengan Tanggal Off Asli.",
        details: [
          `Tanggal Off Asli: ${formatDateReadable(swapOriginalDate)}`,
          "Silakan pilih tanggal hari kerja lain sebagai Tanggal Off Pengganti.",
        ],
      });
      return;
    }

    if (leaveType === "off_swap" && swapValidationError) {
      setNoticeDialog({
        tone: "warning",
        title: "Validasi Tukar Off",
        message: swapValidationError,
      });
      return;
    }

    // Validasi bentrok tanggal dobel (2x cuti / 2x SKD / sudah absen) dengan pop-up modal aturan rapi
    if (dateConflictIssues.length > 0) {
      setNoticeDialog({
        tone: "error",
        title:
          leaveType === "annual_leave"
            ? "Tanggal Cuti Bentrok / Sudah Pernah Diajukan"
            : "Tanggal SKD Bentrok / Sudah Pernah Diajukan",
        message:
          leaveType === "annual_leave"
            ? "Anda tidak dapat mengajukan cuti 2 kali pada tanggal yang sama atau pada tanggal yang sudah tercatat absen."
            : "Anda tidak dapat mengajukan SKD 2 kali pada tanggal yang sama.",
        details: dateConflictIssues,
      });
      return;
    }

    // Validasi aturan cuti tahunan dengan pop-up modal aturan yang rapi (sebelum submit)
    if (leaveType === "annual_leave") {
      if (effectiveCalc.effectiveDays === 0) {
        setNoticeDialog({
          tone: "warning",
          title: "Tidak Ada Hari Kerja Efektif",
          message:
            "Seluruh tanggal yang Anda pilih jatuh pada hari libur, OFF mingguan, atau sudah tercatat SKD sehingga terhitung 0 hari cuti.",
          details: effectiveCalc.excludedDates.map((d) => `${d.iso} - ${d.label}`),
        });
        return;
      }
      if (effectiveCalc.effectiveDays > balance.maxDaysPerMonth) {
        setNoticeDialog({
          tone: "warning",
          title: "Melebihi Batas Maksimal Cuti Bulanan",
          message: `Pengajuan Anda terhitung ${effectiveCalc.effectiveDays} hari kerja efektif, melebihi batas aturan maksimal ${balance.maxDaysPerMonth} hari per bulan.`,
          details: [
            `Rentang dipilih: ${startDate} s/d ${endDate} (${effectiveCalc.totalCalendarDays} hari kalender)`,
            `Terhitung cuti efektif: ${effectiveCalc.effectiveDays} hari`,
            `Kuota bulanan Anda: ${balance.usedThisMonth}/${balance.maxDaysPerMonth} hari terpakai`,
            "Silakan persingkat rentang tanggal agar maksimal 2 hari efektif per bulan.",
          ],
        });
        return;
      }
      if (balance.usedThisMonth + effectiveCalc.effectiveDays > balance.maxDaysPerMonth) {
        setNoticeDialog({
          tone: "warning",
          title: "Kuota Cuti Bulan Ini Tidak Mencukupi",
          message: `Sisa kuota cuti Anda bulan ini tinggal ${Math.max(
            0,
            balance.maxDaysPerMonth - balance.usedThisMonth
          )} hari (maksimal ${balance.maxDaysPerMonth} hari/bulan).`,
          details: [
            `Sudah terpakai bulan ini: ${balance.usedThisMonth} hari`,
            `Diajukan sekarang: ${effectiveCalc.effectiveDays} hari efektif`,
          ],
        });
        return;
      }
    }

    // Pastikan Pemohon sudah melengkapi TTD Digital agar surat PDF yang diunduh lengkap TTD Pemohon
    const currentApplicantSig =
      applicantSigUrl ||
      findUserSignatureDataUrl({
        userCode: account.code || account.username || account.id,
        name: account.name,
      });
    if (!currentApplicantSig) {
      setNoticeDialog({
        tone: "warning",
        title: "Tanda Tangan Pemohon Belum Diisi",
        message:
          "Silakan upload gambar TTD atau goreskan TTD Anda terlebih dahulu pada kolom Tanda Tangan Digital Pemohon agar surat pengajuan PDF yang diunduh sudah lengkap tanda tangan Anda.",
        details: [
          "Klik tombol Upload TTD (PNG/JPG) atau Gambar TTD langsung di form pengajuan ini.",
          "TTD hanya perlu diisi sekali dan otomatis tersimpan untuk pengajuan berikutnya.",
        ],
      });
      return;
    }

    await executeCreateLeave();
  };

  const handleFcApprove = (req: LeaveRequest) => {
    setFcApproveSigUrl(
      findUserSignatureDataUrl({
        userCode: account.code || account.username || account.id,
        name: account.name,
      })
    );
    setFcApproveTarget(req);
  };

  const handleConfirmFcApproveModal = async () => {
    if (!fcApproveTarget) return;
    const req = fcApproveTarget;
    const currentFcSig =
      fcApproveSigUrl ||
      findUserSignatureDataUrl({
        userCode: account.code || account.username || account.id,
        name: account.name,
      });
    if (!currentFcSig) {
      setNoticeDialog({
        tone: "warning",
        title: "Tanda Tangan FC Belum Diisi",
        message:
          "Silakan upload gambar TTD atau gambar TTD FC terlebih dahulu pada kolom di atas agar file surat yang diunduh sudah lengkap tanda tangan Pemohon & FC.",
      });
      return;
    }
    setSubmittingFcApprove(true);
    try {
      const updated = await updateLeaveStatus(req.id, "fc_approve", account);
      setRequests(updated);
      setDetailTarget((prev) =>
        prev && prev.id === req.id ? updated.find((u) => u.id === req.id) || prev : prev
      );
      setFcApproveTarget(null);
      onToast(
        req.type === "adjustment"
          ? `Adjustment ${req.id} disetujui & ditandatangani FC — otomatis masuk hitungan Hadir (1) di Rekap Absensi!`
          : req.type === "cancellation"
          ? `Pembatalan cuti ${req.id} disetujui FC — kode C dihapus dari Rekap Absensi & saldo cuti dikembalikan!`
          : `Pengajuan ${req.id} disetujui & ditandatangani FC! Surat PDF siap diunduh lengkap TTD Pemohon & FC.`
      );
    } finally {
      setSubmittingFcApprove(false);
    }
  };

  const handleFcReject = (req: LeaveRequest) => {
    setRejectTarget(req);
    setRejectReasonInput("");
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const updated = await updateLeaveStatus(rejectTarget.id, "fc_reject", account, {
      rejectionReason: rejectReasonInput.trim() || "Ditolak oleh FC",
    });
    setRequests(updated);
    setDetailTarget((prev) =>
      prev && prev.id === rejectTarget.id
        ? updated.find((u) => u.id === rejectTarget.id) || prev
        : prev
    );
    onToast(`Pengajuan ${rejectTarget.id} ditolak.`);
    setRejectTarget(null);
    setRejectReasonInput("");
  };

  const handleConfirmHoUpload = async () => {
    if (!hoUploadTarget || !hoFile) {
      setNoticeDialog({
        tone: "warning",
        title: "File Hasil HO Belum Dipilih",
        message: "Silakan pilih file scan/PDF surat yang sudah ditandatangani HO terlebih dahulu.",
      });
      return;
    }
    const updated = await updateLeaveStatus(hoUploadTarget.id, "upload_ho_signed", account, {
      hoSignedFileKey: hoFile.key,
      hoSignedFileName: hoFile.name,
      hoSignedFileDataUrl: hoFile.dataUrl,
    });
    setRequests(updated);
    setHoUploadTarget(null);
    setHoFile(null);
    onToast(`Hasil akhir HO (${hoFile.name}) tersimpan! Status Final Approved & sudah bisa dilihat/diunduh.`);
  };

  const resolveHoDataUrl = async (req: LeaveRequest): Promise<string | null> => {
    if (req.hoSignedFileDataUrl) return req.hoSignedFileDataUrl;
    if (req.hoSignedFileKey) {
      return getMediaLocally(req.hoSignedFileKey);
    }
    return null;
  };

  const handleViewHoFinal = async (req: LeaveRequest) => {
    const dataUrl = await resolveHoDataUrl(req);
    if (!dataUrl) {
      setNoticeDialog({
        tone: "info",
        title: "File Hasil HO Belum Tersinkron",
        message:
          "File hasil akhir HO untuk dokumen lama ini belum tersimpan di Supabase. Silakan FC upload ulang lewat tombol 'Ganti File'.",
      });
      return;
    }
    setPreviewDoc({
      title: `Hasil Akhir HO (Sesudah TTD) - ${req.id} (${req.employee})`,
      url: dataUrl,
      name: req.hoSignedFileName || `Hasil_HO_${req.id}.pdf`,
    });
  };

  const handleDownloadHoFinal = async (req: LeaveRequest) => {
    const dataUrl = await resolveHoDataUrl(req);
    if (!dataUrl) {
      setNoticeDialog({
        tone: "info",
        title: "File Hasil HO Belum Tersinkron",
        message:
          "File hasil akhir HO untuk dokumen lama ini belum tersimpan di Supabase. Silakan FC upload ulang terlebih dahulu.",
      });
      return;
    }
    const fallbackExt = dataUrl.startsWith("data:application/pdf")
      ? "pdf"
      : (req.hoSignedFileName?.split(".").pop() || "jpg");
    const safeStatus = req.status.replace(/[^a-zA-Z0-9]+/g, "_");
    const safeName = req.employee.replace(/[^a-zA-Z0-9]+/g, "_");
    const fileName = `${safeStatus}_${safeName}_${req.id}_Hasil_HO.${fallbackExt}`;
    downloadDataUrlFile(dataUrl, fileName);
    onToast(`Mengunduh file hasil akhir HO: ${fileName}`);
  };

  const handleDownloadEvidence = async (req: LeaveRequest) => {
    const dataUrl =
      req.evidenceDataUrl ||
      (req.evidenceKey ? await getMediaLocally(req.evidenceKey) : null);
    if (!dataUrl) {
      setNoticeDialog({
        tone: "info",
        title: "File Lampiran Tidak Tersedia",
        message: `Lampiran ${req.evidenceUrl || req.id} belum tersinkron ke cloud.`,
      });
      return;
    }
    const ext = dataUrl.startsWith("data:application/pdf")
      ? "pdf"
      : dataUrl.startsWith("data:image/png")
      ? "png"
      : (req.evidenceUrl?.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "jpg");
    const safeStatus = req.status.replace(/[^a-zA-Z0-9]+/g, "_");
    const safeName = req.employee.replace(/[^a-zA-Z0-9]+/g, "_");
    const fileName = `${safeStatus}_${safeName}_${req.id}_Lampiran.${ext}`;
    downloadDataUrlFile(dataUrl, fileName);
    onToast(`Mengunduh lampiran: ${fileName}`);
  };

  const handleCancelSendLeave = async (req: LeaveRequest) => {
    const ok = await appConfirm({
      tone: "warning",
      title: `Batalkan Kirim ${req.id}?`,
      message: `Pengajuan ${req.typeLabel} atas nama ${req.employee} (${req.dates}) akan ditarik ke Draft agar Anda bisa melihat, mengedit, menghapus, atau mengirimnya lagi nanti.`,
      confirmLabel: "Ya, Tarik ke Draft",
    });
    if (!ok) return;
    const updated = await updateLeaveStatus(req.id, "withdraw_to_draft", account);
    setRequests(updated);
    if (detailTarget?.id === req.id) {
      setDetailTarget(updated.find((x) => x.id === req.id) || null);
    }
    onToast(`Pengajuan ${req.id} ditarik ke Draft. Anda bisa Edit, Hapus, atau Kirim Ulang.`);
  };

  const handleResubmitDraftLeave = async (req: LeaveRequest) => {
    const updated = await updateLeaveStatus(req.id, "resubmit_draft", account);
    setRequests(updated);
    if (detailTarget?.id === req.id) {
      setDetailTarget(updated.find((x) => x.id === req.id) || null);
    }
    onToast(`Pengajuan ${req.id} berhasil dikirim ulang!`);
  };

  const handleCancelLeaveDirect = async (req: LeaveRequest) => {
    const ok = await appConfirm({
      tone: "warning",
      title: `Batalkan Pengajuan ${req.id}?`,
      message: `Status ${req.typeLabel} atas nama ${req.employee} (${req.dates}) akan diubah menjadi Cancelled dan saldo cuti / absensi akan disesuaikan otomatis. File yang sudah diupload tetap dapat diunduh.`,
      confirmLabel: "Ya, Batalkan",
    });
    if (!ok) return;
    const updated = await updateLeaveStatus(req.id, "cancel", account);
    setRequests(updated);
    if (detailTarget?.id === req.id) {
      const latest = updated.find((x) => x.id === req.id) || null;
      setDetailTarget(latest);
    }
    onToast(`Pengajuan ${req.id} (${req.employee}) dibatalkan (Cancelled).`);
  };

  const handlePreviewEvidence = async (title: string, req: LeaveRequest) => {
    const dataUrl =
      req.evidenceDataUrl ||
      (req.evidenceKey ? await getMediaLocally(req.evidenceKey) : null);
    if (!dataUrl) {
      onToast(`Dokumen tersimpan: ${req.evidenceUrl || "-"}`);
      return;
    }
    setPreviewDoc({ title, url: dataUrl, name: req.evidenceUrl || `Lampiran_${req.id}` });
  };

  const isOwner = (r: LeaveRequest) =>
    r.employee.toLowerCase() === account.name.toLowerCase() ||
    (account.code && r.userCode === account.code);

  const MONTH_NAMES = [
    "",
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];

  const openEditLeaveModal = (req: LeaveRequest) => {
    setEditTarget(req);
    setEditStartDate(req.startDate || todayIso);
    setEditEndDate(req.endDate || req.startDate || todayIso);
    setEditSwapOrig(req.swapOriginalDate || req.startDate || todayIso);
    setEditSwapTarget(req.swapTargetDate || req.endDate || todayIso);
    setEditAdjTime(req.adjustmentTime || "08:00");
    setEditFcSignature(req.fcSignature || "");
    setEditStatus(req.status);
    setEditEvidenceFile(null);
    setEditReason(
      req.type === "adjustment"
        ? (req.reason || "").replace(/^\[Jam\s+\d{2}:\d{2}\s+WIB\]\s*/i, "")
        : req.reason || ""
    );
  };

  const editEffectivePreview = useMemo(() => {
    if (!editTarget || editTarget.type === "off_swap" || editTarget.type === "cancellation") {
      return null;
    }
    if (!editStartDate) return null;
    const finalEnd = editEndDate && editEndDate >= editStartDate ? editEndDate : editStartDate;
    const otherLeaves = requests.filter((x) => x.id !== editTarget.id);
    return calculateEffectiveLeaveWithSkd(
      editTarget.type,
      editStartDate,
      finalEnd,
      {
        code: editTarget.userCode,
        name: editTarget.employee,
        role: editTarget.role,
        area: editTarget.area,
      },
      otherLeaves,
      holidays,
      weeklyOffMap
    );
  }, [editTarget, editStartDate, editEndDate, requests, holidays, weeklyOffMap]);

  const handleSaveEditLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (!editReason.trim()) {
      onToast("Alasan pengajuan wajib diisi!");
      return;
    }
    setSavingEdit(true);
    try {
      const targetUser = {
        code: editTarget.userCode,
        name: editTarget.employee,
        role: editTarget.role,
        area: editTarget.area,
      };
      let datesLabel = editTarget.dates;
      let effectiveDays = editTarget.days;

      if (editTarget.type === "off_swap") {
        if (!editSwapOrig || !editSwapTarget) {
          onToast("Tanggal OFF asli dan pengganti wajib diisi!");
          return;
        }
        if (editSwapOrig === editSwapTarget) {
          onToast("Tanggal OFF asli dan tanggal pengganti harus berbeda!");
          return;
        }
        datesLabel = `Off ${editSwapOrig} -> ${editSwapTarget}`;
        effectiveDays = 1;
      } else if (editTarget.type === "cancellation") {
        datesLabel = editTarget.dates;
        effectiveDays = editTarget.days;
      } else {
        if (!editStartDate) {
          onToast("Tanggal mulai wajib diisi!");
          return;
        }
        const finalEnd = editEndDate && editEndDate >= editStartDate ? editEndDate : editStartDate;
        const otherLeaves = requests.filter((x) => x.id !== editTarget.id);
        const eff = calculateEffectiveLeaveWithSkd(
          editTarget.type,
          editStartDate,
          finalEnd,
          targetUser,
          otherLeaves,
          holidays,
          weeklyOffMap
        );
        if (eff.effectiveDays <= 0) {
          onToast("Rentang tanggal tidak memiliki hari kerja efektif (semua libur/OFF/SKD).");
          return;
        }
        effectiveDays = eff.effectiveDays;
        datesLabel =
          editStartDate === finalEnd ? editStartDate : `${editStartDate} s/d ${finalEnd}`;
      }

      // Jika user mengganti file lampiran bukti (SKD / Adjustment)
      let nextEvidenceUrl: string | undefined;
      let nextEvidenceKey: string | undefined;
      let nextEvidenceDataUrl: string | undefined;
      if (editEvidenceFile) {
        nextEvidenceDataUrl = await fileToDataUrl(editEvidenceFile);
        nextEvidenceKey = `leave_evidence_${editTarget.id}_${Date.now()}`;
        await saveMediaLocally(nextEvidenceKey, nextEvidenceDataUrl);
        nextEvidenceUrl = editEvidenceFile.name;
      }

      const finalReason =
        editTarget.type === "adjustment"
          ? `[Jam ${editAdjTime} WIB] ${editReason.trim()}`
          : editReason.trim();

      const updated = await updateLeaveRequest(
        editTarget.id,
        {
          startDate: editTarget.type === "off_swap" ? editSwapOrig : editStartDate,
          endDate:
            editTarget.type === "off_swap"
              ? editSwapTarget
              : editEndDate && editEndDate >= editStartDate
              ? editEndDate
              : editStartDate,
          swapOriginalDate: editTarget.type === "off_swap" ? editSwapOrig : undefined,
          swapTargetDate: editTarget.type === "off_swap" ? editSwapTarget : undefined,
          adjustmentTime: editTarget.type === "adjustment" ? editAdjTime : undefined,
          fcSignature:
            editTarget.type === "annual_leave" && editTarget.role === "FC"
              ? editFcSignature.trim()
              : undefined,
          status: isReviewer ? editStatus : undefined,
          evidenceUrl: nextEvidenceUrl,
          evidenceKey: nextEvidenceKey,
          evidenceDataUrl: nextEvidenceDataUrl,
          days: effectiveDays,
          dates: datesLabel,
          reason: finalReason,
        },
        account
      );
      setRequests(updated);
      setDetailTarget((prev) =>
        prev && prev.id === editTarget.id
          ? updated.find((u) => u.id === editTarget.id) || null
          : prev
      );
      setEditTarget(null);
      onToast(`Pengajuan ${editTarget.id} berhasil diperbarui!`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteLeave = (req: LeaveRequest) => {
    setNoticeDialog({
      tone: "confirm",
      title: `Hapus Pengajuan ${req.id}?`,
      message: `Yakin ingin menghapus permanen pengajuan ${req.typeLabel} atas nama ${req.employee} (${req.dates})?`,
      details: [
        "Data pengajuan akan dihapus dari Supabase & browser.",
        "Rekap Absensi & saldo cuti otomatis diperbarui setelah dihapus.",
      ],
      confirmLabel: "Ya, Hapus Permanen",
      onConfirm: async () => {
        const updated = await deleteLeaveRequest(req.id, account);
        setRequests(updated);
        if (detailTarget?.id === req.id) setDetailTarget(null);
        onToast(`Pengajuan ${req.id} berhasil dihapus!`);
      },
    });
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">WORKFORCE • LEAVE & PERMIT</span>
          <h1 className="module-title">Cuti & Izin Operasional</h1>
          <p className="module-desc">
            Pengajuan dan persetujuan cuti tahunan, SKD dokter, tukar off, adjustment absensi, dan pembatalan cuti.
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

      {/* Stats Summary */}
      <section className="triad-summary-bar">
        <div>
          <strong>{balance.remaining} Hari</strong>
          <span>
            Sisa Saldo Cuti ({account.name} • Max {balance.maxDaysPerMonth} hr/bln
            {balance.validUntilMonth > 0
              ? ` • Carry-over s/d ${MONTH_NAMES[balance.validUntilMonth]}`
              : ""}
            )
          </span>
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
                    <button
                      type="button"
                      className="leave-id-link-btn"
                      onClick={() => setDetailTarget(r)}
                      title={`Klik untuk lihat detail lengkap ${r.id}`}
                    >
                      {r.id}
                    </button>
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
                  <td>
                    <div>{r.dates}</div>
                    {r.type === "adjustment" && r.adjustmentTime && (
                      <small className="muted-text" style={{ display: "block", fontWeight: 600, color: "#1d4ed8" }}>
                        Jam Masuk: {r.adjustmentTime} WIB
                      </small>
                    )}
                  </td>
                  <td>{r.days} hari</td>
                  <td className="muted-text" style={{ maxWidth: 240 }}>
                    <div className="cell-text-wrap">{r.reason}</div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                      {r.evidenceUrl && (
                        <button
                          type="button"
                          className="inline-link-pill"
                          title={`Lampiran: ${r.evidenceUrl}`}
                          onClick={() => void handlePreviewEvidence(`Lampiran ${r.id}`, r)}
                        >
                          <Eye size={12} />
                          <span className="pill-truncate-text">{r.evidenceUrl}</span>
                        </button>
                      )}
                      {r.status === "Final Approved" && r.hoSignatureUploaded && (
                        <button
                          type="button"
                          className="inline-link-pill green"
                          title={`Hasil HO: ${r.hoSignedFileName || "Dokumen HO"}`}
                          onClick={() => void handleViewHoFinal(r)}
                        >
                          <Eye size={12} />
                          <span className="pill-truncate-text">
                            Hasil HO: {r.hoSignedFileName || "Dokumen HO"}
                          </span>
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td>
                    <div className="action-buttons-cell">
                      <button
                        type="button"
                        className="btn-table-action outline"
                        onClick={() => setDetailTarget(r)}
                        title={`Lihat detail lengkap ${r.id}`}
                      >
                        <Eye size={12} /> Detail
                      </button>

                      {/* 1. BELUM DI-ACC (FC Review): tidak ada tombol unduh PDF */}
                      {r.status === "FC Review" &&
                        (isReviewer ? (
                          <>
                            <button
                              className="btn-table-action"
                              onClick={() => handleFcApprove(r)}
                            >
                              <Check size={12} /> Approve FC
                            </button>
                            <button
                              className="btn-table-action danger"
                              onClick={() => handleFcReject(r)}
                            >
                              <XCircle size={12} /> Tolak
                            </button>
                          </>
                        ) : (
                          <span className="muted-text" style={{ fontSize: 11.5 }}>
                            Menunggu ACC FC
                          </span>
                        ))}

                      {/* 2. MENUNGGU HO TTD (Tahap SEBELUM hasil HO): hanya FC/Admin atau Salesman pemilik yang bisa cetak surat awal & upload hasil HO */}
                      {r.status === "Menunggu HO TTD" &&
                        (isReviewer || (account.role === "Salesman" && isOwner(r)) ? (
                          <>
                            <button
                              className="btn-table-action outline"
                              onClick={() => {
                                downloadLeaveLetterPdf(r);
                                onToast(`Surat awal ${r.id} (sebelum HO) didownload untuk TTD manual HO.`);
                              }}
                              title="Unduh surat awal sebelum ditandatangani HO"
                            >
                              <FileText size={12} /> Surat Sebelum HO
                            </button>
                            <button
                              className="btn-table-action green"
                              onClick={() => {
                                setHoFile(null);
                                setHoUploadTarget(r);
                              }}
                            >
                              <Upload size={12} /> Upload Hasil HO
                            </button>
                          </>
                        ) : (
                          <span className="muted-text" style={{ fontSize: 11.5 }}>
                            Menunggu hasil HO dari FC
                          </span>
                        ))}

                      {/* 3. FINAL APPROVED (File HO sudah diupload): semua role (FC, MD, MDPS, Salesman) bisa unduh Sebelum HO & Lihat/Unduh Hasil HO (Sesudah) */}
                      {r.status === "Final Approved" && (
                        <>
                          <button
                            className="btn-table-action outline"
                            onClick={() => {
                              downloadLeaveLetterPdf(r);
                              onToast(`Surat awal ${r.id} (Sebelum HO) didownload.`);
                            }}
                            title="Unduh surat awal sebelum TTD HO"
                          >
                            <FileText size={12} /> Sebelum HO
                          </button>
                          <button
                            className="btn-table-action outline"
                            onClick={() => void handleViewHoFinal(r)}
                            title="Pratinjau file hasil akhir sesudah TTD HO"
                          >
                            <Eye size={12} /> Lihat Sesudah HO
                          </button>
                          <button
                            className="btn-table-action green"
                            onClick={() => void handleDownloadHoFinal(r)}
                            title="Unduh file hasil akhir sesudah TTD HO"
                          >
                            <Download size={12} /> Sesudah HO
                          </button>
                          {isReviewer && (
                            <button
                              className="btn-table-action outline"
                              onClick={() => {
                                setHoFile(null);
                                setHoUploadTarget(r);
                              }}
                              title="Ganti/perbarui file hasil akhir HO"
                            >
                              <Upload size={12} /> Ganti File
                            </button>
                          )}
                        </>
                      )}

                      {/* 4. APPROVED (SKD / Tukar Off / Adjustment / Pembatalan yang sudah di-ACC FC) */}
                      {r.status === "Approved" && (
                        <>
                          <button
                            className="btn-table-action outline"
                            onClick={() => {
                              downloadLeaveLetterPdf(r);
                              onToast(`Surat resmi ${r.id} didownload.`);
                            }}
                          >
                            <Download size={12} /> Unduh PDF
                          </button>
                          {(r.evidenceUrl || r.evidenceKey || r.evidenceDataUrl) && (
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => void handleDownloadEvidence(r)}
                              title="Unduh file lampiran bukti"
                            >
                              <Download size={12} /> Lampiran
                            </button>
                          )}
                        </>
                      )}

                      {/* 5. CANCELLED: file Sebelum HO & Sesudah HO / Lampiran tetap bisa dilihat dan diunduh */}
                      {r.status === "Cancelled" && (
                        <>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => {
                              downloadLeaveLetterPdf(r);
                              onToast(
                                r.type === "annual_leave"
                                  ? `Surat ${r.id} (Sebelum HO - Cancelled) didownload.`
                                  : `Surat ${r.id} (Cancelled) didownload.`
                              );
                            }}
                            title={
                              r.type === "annual_leave"
                                ? "Unduh surat awal sebelum TTD HO (status Cancelled)"
                                : "Unduh surat pengajuan (status Cancelled)"
                            }
                          >
                            <FileText size={12} />{" "}
                            {r.type === "annual_leave" ? "Sebelum HO" : "Unduh PDF"}
                          </button>
                          {(r.hoSignatureUploaded || r.hoSignedFileKey || r.hoSignedFileDataUrl) && (
                            <>
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={() => void handleViewHoFinal(r)}
                                title="Pratinjau file hasil akhir sesudah TTD HO"
                              >
                                <Eye size={12} /> Lihat Sesudah HO
                              </button>
                              <button
                                type="button"
                                className="btn-table-action green"
                                onClick={() => void handleDownloadHoFinal(r)}
                                title="Unduh file hasil akhir sesudah TTD HO"
                              >
                                <Download size={12} /> Sesudah HO
                              </button>
                            </>
                          )}
                          {(r.evidenceUrl || r.evidenceKey || r.evidenceDataUrl) && (
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => void handleDownloadEvidence(r)}
                              title="Unduh file lampiran bukti yang sudah pernah diupload"
                            >
                              <Download size={12} /> Lampiran
                            </button>
                          )}
                        </>
                      )}

                      {/* 5b. REJECTED: jika ada file upload tetap bisa diunduh + FC bisa Cancel Reject */}
                      {r.status === "Rejected" && (
                        <>
                          {(r.evidenceUrl || r.evidenceKey || r.evidenceDataUrl) && (
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => void handleDownloadEvidence(r)}
                              title="Unduh file lampiran"
                            >
                              <Download size={12} /> Unduh Lampiran
                            </button>
                          )}
                          {isReviewer && (
                            <button
                              type="button"
                              className="btn-table-action amber"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "warning",
                                  title: `Batalkan Penolakan ${r.id}?`,
                                  message: `Penolakan pada pengajuan ${r.typeLabel} atas nama ${r.employee} (${r.dates}) akan dibatalkan dan dikembalikan ke FC Review.`,
                                  confirmLabel: "Ya, Cancel Reject",
                                });
                                if (!ok) return;
                                const updated = await updateLeaveStatus(r.id, "cancel_reject", account);
                                setRequests(updated);
                                onToast(`Penolakan ${r.id} dibatalkan (kembali ke FC Review).`);
                              }}
                              title="Batalkan penolakan dan kembalikan ke FC Review"
                            >
                              <RotateCcw size={12} /> Cancel Reject
                            </button>
                          )}
                        </>
                      )}

                      {/* 0. DRAFT (ditarik setelah Batal Kirim): pemilik bisa View/Detail, Edit, Kirim Lagi, atau Hapus */}
                      {r.status === "Draft" && (isOwner(r) || account.level === "master") && (
                        <>
                          <button
                            type="button"
                            className="btn-table-action green"
                            onClick={() => void handleResubmitDraftLeave(r)}
                            title={`Kirim ulang pengajuan ${r.id}`}
                          >
                            <Send size={12} /> Kirim Lagi
                          </button>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => openEditLeaveModal(r)}
                            title={`Edit draft pengajuan ${r.id}`}
                          >
                            <Edit2 size={12} /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn-table-action danger"
                            onClick={() => handleConfirmDeleteLeave(r)}
                            title={`Hapus permanen draft ${r.id}`}
                          >
                            <Trash2 size={12} /> Hapus
                          </button>
                        </>
                      )}

                      {/* 6. BATAL KIRIM (tarik pengajuan pending ke Draft agar bisa diedit / hapus / kirim lagi) */}
                      {(r.status === "FC Review" || r.status === "Menunggu HO TTD") &&
                        isOwner(r) && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={() => void handleCancelSendLeave(r)}
                            title={`Tarik pengiriman ${r.id} kembali ke Draft`}
                          >
                            <RotateCcw size={12} /> Batal Kirim
                          </button>
                        )}

                      {/* 6b. CANCEL (khusus pengajuan yang sudah Approved / Final Approved -> ubah ke status Cancelled, file tetap bisa diunduh) */}
                      {(r.status === "Approved" || r.status === "Final Approved") &&
                        (isReviewer || (isOwner(r) && account.role === "FC")) && (
                          <button
                            type="button"
                            className="btn-table-action amber"
                            onClick={() => void handleCancelLeaveDirect(r)}
                            title={`Batalkan pengajuan ${r.id} (status menjadi Cancelled, file tetap bisa diunduh)`}
                          >
                            <XCircle size={12} /> Cancel
                          </button>
                        )}

                      {/* 7. EDIT & HAPUS: FC/Admin bisa edit/hapus semua (non-Draft); pemilik bisa edit saat pending */}
                      {r.status !== "Draft" &&
                        (isReviewer ||
                          (isOwner(r) &&
                            (account.role === "FC" ||
                              r.status === "FC Review" ||
                              r.status === "Menunggu HO TTD"))) && (
                          <>
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => openEditLeaveModal(r)}
                              title={`Edit pengajuan ${r.id}`}
                            >
                              <Edit2 size={12} /> Edit
                            </button>
                            {(isReviewer ||
                              (isOwner(r) &&
                                account.role === "FC" &&
                                r.status !== "FC Review" &&
                                r.status !== "Menunggu HO TTD")) && (
                              <button
                                type="button"
                                className="btn-table-action danger"
                                onClick={() => handleConfirmDeleteLeave(r)}
                                title={`Hapus pengajuan ${r.id}`}
                              >
                                <Trash2 size={12} /> Hapus
                              </button>
                            )}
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
                <SearchableSelect
                  value={leaveType}
                  onChange={(v) => setLeaveType(v as LeaveType)}
                  placeholder="Cari jenis pengajuan..."
                  options={[
                    { value: "annual_leave", label: `Cuti Tahunan (Max ${balance.maxDaysPerMonth} hari/bulan)` },
                    { value: "sick", label: "Izin Sakit / SKD (Dokumen Wajib)" },
                    { value: "off_swap", label: "Tukar Off Day" },
                    { value: "adjustment", label: "Adjustment Absensi (Bukti Wajib)" },
                    { value: "cancellation", label: "Pembatalan Cuti (Alasan Wajib)" },
                  ]}
                />
              </div>

              {leaveType === "cancellation" && (
                <div className="input-group">
                  <label>Pilih Kode Cuti yang Akan Dibatalkan (Wajib):</label>
                  {myActiveAnnualLeaves.length === 0 ? (
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        color: "#b91c1c",
                        fontSize: 12.5,
                      }}
                    >
                      Anda belum memiliki pengajuan Cuti Tahunan aktif yang dapat dibatalkan.
                    </div>
                  ) : (
                    <SearchableSelect
                      value={selectedCancelLeaveId}
                      onChange={setSelectedCancelLeaveId}
                      placeholder="Cari kode / tanggal cuti..."
                      options={myActiveAnnualLeaves.map((c) => ({
                        value: c.id,
                        label: `${c.id} - ${c.dates}`,
                        sublabel: `${c.days} hari • ${c.status}`,
                      }))}
                    />
                  )}
                </div>
              )}

              {leaveType === "off_swap" ? (
                <>
                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>Tanggal Off Asli (Jadwal OFF Anda):</label>
                      {myScheduledOffOptions.length === 0 ? (
                        <input
                          value="Belum ada jadwal OFF terdaftar"
                          readOnly
                          className="readonly-input"
                        />
                      ) : (
                        <SearchableSelect
                          value={swapOriginalDate}
                          onChange={(val) => {
                            setSwapOriginalDate(val);
                            if (val && val === swapTargetDate) {
                              setNoticeDialog({
                                tone: "warning",
                                title: "Tanggal Harus Berbeda",
                                message:
                                  "Tanggal Off Asli dan Tanggal Off Pengganti tidak boleh sama. Silakan pilih tanggal pengganti yang berbeda.",
                              });
                            }
                          }}
                          placeholder="Cari tanggal jadwal OFF Anda..."
                          emptyLabel="Pilih tanggal OFF Anda..."
                          options={myScheduledOffOptions}
                        />
                      )}
                    </div>
                    <div className="input-group">
                      <label>Tanggal Off Pengganti:</label>
                      <input
                        type="date"
                        value={swapTargetDate}
                        onChange={(e) => {
                          const next = e.target.value;
                          setSwapTargetDate(next);
                          if (next && swapOriginalDate && next === swapOriginalDate) {
                            setNoticeDialog({
                              tone: "warning",
                              title: "Tanggal Harus Berbeda",
                              message:
                                "Tanggal Off Pengganti tidak boleh sama dengan Tanggal Off Asli. Silakan pilih hari kerja lain.",
                            });
                          }
                        }}
                        required
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="input-row-dual">
                    <div className="input-group">
                      <label>
                        Tanggal Mulai{leaveType === "cancellation" ? " (Otomatis dari Kode Cuti)" : ""}:
                      </label>
                      <input
                        type="date"
                        value={leaveType === "cancellation" && myActiveAnnualLeaves.length === 0 ? "" : startDate}
                        onChange={(e) => {
                          if (leaveType === "cancellation") return;
                          const nextStart = e.target.value;
                          setStartDate(nextStart);
                          if (endDate < nextStart) setEndDate(nextStart);
                        }}
                        readOnly={leaveType === "cancellation"}
                        disabled={leaveType === "cancellation"}
                        className={leaveType === "cancellation" ? "readonly-input" : undefined}
                        required
                      />
                    </div>
                    <div className="input-group">
                      <label>
                        Tanggal Selesai{leaveType === "cancellation" ? " (Otomatis dari Kode Cuti)" : ""}:
                      </label>
                      <input
                        type="date"
                        value={leaveType === "cancellation" && myActiveAnnualLeaves.length === 0 ? "" : endDate}
                        min={startDate}
                        onChange={(e) => {
                          if (leaveType === "cancellation") return;
                          setEndDate(e.target.value);
                        }}
                        readOnly={leaveType === "cancellation"}
                        disabled={leaveType === "cancellation"}
                        className={leaveType === "cancellation" ? "readonly-input" : undefined}
                        required
                      />
                    </div>
                  </div>
                  {leaveType === "cancellation" && myActiveAnnualLeaves.length > 0 && (
                    <small className="muted-text" style={{ display: "block", marginTop: -8, marginBottom: 10 }}>
                      *Tanggal mulai &amp; selesai terkunci otomatis mengikuti kode cuti <strong>{selectedCancelLeaveId}</strong>.
                    </small>
                  )}
                </>
              )}

              <div className="input-row-dual">
                <div className="input-group">
                  <label>Jumlah Hari Efektif (Libur / OFF / SKD Tidak Dihitung):</label>
                  <input
                    value={
                      leaveType === "off_swap"
                        ? swapValidationError
                          ? "0 hari (tidak valid)"
                          : "1 hari"
                        : `${days} hari${
                            effectiveCalc.excludedDates.length > 0
                              ? ` (dari ${effectiveCalc.totalCalendarDays} hr kalender)`
                              : ""
                          }`
                    }
                    readOnly
                    className="readonly-input"
                  />
                </div>
                {leaveType === "annual_leave" && (
                  <div className="input-group">
                    <label>Saldo Tersisa:</label>
                    <input
                      value={`${balance.remaining} hari (terpakai bln ini: ${balance.usedThisMonth}/${balance.maxDaysPerMonth})`}
                      readOnly
                      className="readonly-input"
                    />
                  </div>
                )}
              </div>

              {leaveType === "off_swap" && swapValidationError && (
                <div className="holiday-block-banner" style={{ marginBottom: 12 }}>
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>Tidak dapat mengajukan Tukar Off:</strong> {swapValidationError}
                  </div>
                </div>
              )}

              {leaveType !== "off_swap" && dateConflictIssues.length > 0 && (
                <div className="holiday-block-banner" style={{ marginBottom: 12 }}>
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>Tanggal Bentrok — Tidak Dapat Diajukan:</strong>
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                      {dateConflictIssues.map((msg, i) => (
                        <li key={i}>{msg}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {leaveType !== "off_swap" && effectiveCalc.excludedDates.length > 0 && (
                <div
                  className={`holiday-info-banner ${effectiveCalc.effectiveDays === 0 ? "blocked" : ""}`}
                  style={{ marginBottom: 12 }}
                >
                  <strong>
                    {effectiveCalc.effectiveDays === 0
                      ? "Seluruh tanggal yang dipilih tidak terhitung hari kerja (0 hari efektif):"
                      : `${effectiveCalc.excludedDates.length} tanggal tidak dihitung (Libur / OFF / SKD):`}
                  </strong>
                  <ul>
                    {effectiveCalc.excludedDates.map((ex) => (
                      <li key={ex.iso}>
                        <strong>{ex.iso}</strong> - {ex.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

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

              {leaveType === "adjustment" && (
                <div className="input-row-dual" style={{ alignItems: "end" }}>
                  <div className="input-group">
                    <label>Jam Masuk Sebenarnya (WIB):</label>
                    <input
                      type="time"
                      value={adjustmentTime}
                      onChange={(e) => setAdjustmentTime(e.target.value || "08:00")}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Status Otomatis Setelah ACC FC:</label>
                    <div
                      className="readonly-input"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        minHeight: 38,
                      }}
                    >
                      <span className={`status-badge-custom ${adjustmentStatusPreview.statusKey}`}>
                        {adjustmentStatusPreview.label}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {leaveType === "adjustment" && (
                <small
                  className="muted-text"
                  style={{ display: "block", marginTop: -8, marginBottom: 10, lineHeight: 1.4 }}
                >
                  *Bisa dipakai untuk <strong>lupa absen</strong> maupun <strong>koreksi jam check-in (komplain telat)</strong>. Saat disetujui FC, jam &amp; status presensi di tanggal tersebut otomatis dikoreksi sesuai jam ini.
                </small>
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

              {/* Request TTD Digital Pemohon — otomatis terpasang di Surat PDF */}
              <InlineSignaturePicker
                account={account}
                label={
                  account.role === "FC"
                    ? "Tanda Tangan Digital Pemohon / FC"
                    : "Tanda Tangan Digital Pemohon"
                }
                helperText="Otomatis terpasang pada kolom Pemohon di surat PDF pengajuan Anda."
                required
                onSignatureChange={setApplicantSigUrl}
                onToast={onToast}
              />

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action"
                  disabled={
                    uploadingFile ||
                    (leaveType === "cancellation" && myActiveAnnualLeaves.length === 0) ||
                    (leaveType === "off_swap" && myScheduledOffOptions.length === 0) ||
                    dateConflictIssues.length > 0
                  }
                >
                  Submit Pengajuan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Persetujuan & TTD Digital FC */}
      {fcApproveTarget && (
        <div
          className="modal-backdrop"
          onClick={() => !submittingFcApprove && setFcApproveTarget(null)}
        >
          <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Persetujuan &amp; TTD Digital FC ({fcApproveTarget.id})</h3>
              <button
                type="button"
                className="close-btn"
                onClick={() => !submittingFcApprove && setFcApproveTarget(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 12.5,
                marginBottom: 14,
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div>
                <strong>Pemohon:</strong> {fcApproveTarget.employee} ({fcApproveTarget.role} -{" "}
                {fcApproveTarget.area})
              </div>
              <div>
                <strong>Pengajuan:</strong> {fcApproveTarget.typeLabel} • {fcApproveTarget.dates} (
                <strong>{fcApproveTarget.days} hari efektif</strong>)
              </div>
              <div className="muted-text" style={{ fontSize: 11.5, marginTop: 2 }}>
                {fcApproveTarget.type === "annual_leave"
                  ? "Setelah disetujui & ditandatangani FC, status menjadi Menunggu HO TTD dan file surat PDF yang diunduh sudah lengkap TTD Pemohon + TTD FC."
                  : fcApproveTarget.type === "adjustment"
                  ? `Jam & status presensi pada tanggal tersebut otomatis dikoreksi ke ${
                      fcApproveTarget.adjustmentTime || "08:00"
                    } WIB.`
                  : fcApproveTarget.type === "cancellation"
                  ? "Kode C pada Rekap Absensi otomatis dihapus & saldo cuti dikembalikan."
                  : "Status langsung menjadi Approved & otomatis masuk Rekap Absensi."}
              </div>
            </div>

            <InlineSignaturePicker
              account={account}
              label="Tanda Tangan Digital Field Coordinator (FC)"
              helperText="Wajib terisi agar surat PDF yang diunduh langsung lengkap TTD Pemohon & FC."
              required
              onSignatureChange={setFcApproveSigUrl}
              onToast={onToast}
            />

            <div className="modal-foot">
              <button
                type="button"
                className="btn-secondary"
                disabled={submittingFcApprove}
                onClick={() => setFcApproveTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-primary-action"
                disabled={submittingFcApprove}
                onClick={() => void handleConfirmFcApproveModal()}
              >
                <Check size={14} />{" "}
                {submittingFcApprove ? "Memproses..." : "Setujui & Tanda Tangani"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Upload Scan/PDF Hasil Akhir HO */}
      {hoUploadTarget && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>
                {hoUploadTarget.status === "Final Approved"
                  ? `Ganti File Hasil Akhir HO (${hoUploadTarget.id})`
                  : `Upload File Hasil Akhir TTD HO (${hoUploadTarget.id})`}
              </h3>
              <button className="close-btn" onClick={() => setHoUploadTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="muted-text" style={{ marginBottom: 12 }}>
              Pemohon: <strong>{hoUploadTarget.employee}</strong> ({hoUploadTarget.dates}). File
              PDF/gambar yang diupload akan tersimpan ke Supabase agar bisa langsung dilihat dan
              diunduh oleh FC maupun {hoUploadTarget.employee}.
            </p>
            <div className="input-group">
              <label>Pilih File Hasil Akhir Bertanda Tangan HO (PDF / JPG / PNG, maks 4 MB):</label>
              <input type="file" accept=".pdf,image/*" onChange={handleHoFilePick} />
              {uploadingHoFile && <small>Memproses file...</small>}
              {hoFile && <small className="text-green">Siap upload: {hoFile.name}</small>}
            </div>
            <div className="modal-foot">
              <button className="btn-secondary" onClick={() => setHoUploadTarget(null)}>
                Batal
              </button>
              <button
                className="btn-primary-action"
                disabled={uploadingHoFile || !hoFile}
                onClick={() => void handleConfirmHoUpload()}
              >
                Simpan &amp; Konfirmasi Final Approved
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Detail Lengkap per Pengajuan Cuti / Izin */}
      {detailTarget && (() => {
        const personRef = {
          code: detailTarget.userCode,
          name: detailTarget.employee,
          role: detailTarget.role,
          area: detailTarget.area,
        };
        const breakdown =
          detailTarget.type === "off_swap"
            ? null
            : calculateEffectiveLeaveWithSkd(
                detailTarget.type === "cancellation" ? "annual_leave" : detailTarget.type,
                detailTarget.startDate,
                detailTarget.endDate,
                personRef,
                requests.filter((x) => x.id !== detailTarget.id),
                holidays,
                weeklyOffMap
              );

        return (
          <div className="modal-backdrop" onClick={() => setDetailTarget(null)}>
            <div
              className="modal-card leave-detail-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0 }}>{detailTarget.id}</h3>
                  <span className="leave-type-chip">{detailTarget.typeLabel}</span>
                  <StatusBadge status={detailTarget.status} />
                </div>
                <button
                  type="button"
                  className="close-btn"
                  onClick={() => setDetailTarget(null)}
                  aria-label="Tutup detail"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="leave-detail-grid">
                <div className="leave-detail-kv">
                  <span>Nama Manpower</span>
                  <strong>{detailTarget.employee}</strong>
                </div>
                <div className="leave-detail-kv">
                  <span>Role &amp; Area</span>
                  <strong>{detailTarget.role} • {detailTarget.area}</strong>
                </div>
                <div className="leave-detail-kv">
                  <span>Kode User</span>
                  <strong>{detailTarget.userCode || "-"}</strong>
                </div>
                <div className="leave-detail-kv">
                  <span>Terakhir Diperbarui</span>
                  <strong>{detailTarget.updatedAt}</strong>
                </div>
                <div className="leave-detail-kv full">
                  <span>Tanggal / Periode</span>
                  <strong>
                    {detailTarget.dates} ({detailTarget.days} hari efektif)
                    {detailTarget.type === "adjustment" && detailTarget.adjustmentTime
                      ? ` • Jam Masuk: ${detailTarget.adjustmentTime} WIB`
                      : ""}
                  </strong>
                </div>
                <div className="leave-detail-kv full">
                  <span>Alasan Pengajuan</span>
                  <p style={{ margin: "3px 0 0", fontSize: 13, color: "#1e293b" }}>
                    {detailTarget.reason || "-"}
                  </p>
                </div>
                {detailTarget.rejectionReason && (
                  <div className="leave-detail-kv full reject">
                    <span>Alasan Penolakan FC</span>
                    <p style={{ margin: "3px 0 0", fontSize: 13, color: "#b91c1c" }}>
                      {detailTarget.rejectionReason}
                    </p>
                  </div>
                )}
              </div>

              {/* Rincian Tanggal Efektif & Tanggal yang Tidak Dihitung */}
              {breakdown && (
                <div className="leave-detail-dates-box">
                  <div className="leave-detail-subhead">
                    <Calendar size={14} className="text-blue" />
                    <strong>
                      Rincian Hari ({breakdown.effectiveDays} hari efektif dari {breakdown.totalCalendarDays} hari kalender)
                    </strong>
                  </div>

                  {breakdown.effectiveDates.length > 0 && (
                    <div className="leave-date-chips-row">
                      {breakdown.effectiveDates.map((iso) => (
                        <span key={iso} className="leave-date-chip effective">
                          {formatDateReadable(iso)}
                        </span>
                      ))}
                    </div>
                  )}

                  {breakdown.excludedDates.length > 0 && (
                    <div className="leave-excluded-mini-list">
                      <small style={{ fontWeight: 700, color: "#92400e" }}>
                        Tanggal tidak dihitung ({breakdown.excludedDates.length}):
                      </small>
                      <ul>
                        {breakdown.excludedDates.map((ex) => (
                          <li key={ex.iso}>
                            <strong>{formatDateReadable(ex.iso)}</strong> — {ex.label}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Lampiran & Dokumen Otorisasi (Tetap bisa dilihat/diunduh meski Cancelled) */}
              <div className="leave-detail-docs-row">
                {(detailTarget.evidenceUrl || detailTarget.evidenceKey || detailTarget.evidenceDataUrl) && (
                  <>
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() => void handlePreviewEvidence(`Lampiran ${detailTarget.id}`, detailTarget)}
                    >
                      <Eye size={14} /> Lihat Lampiran ({detailTarget.evidenceUrl || "File"})
                    </button>
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() => void handleDownloadEvidence(detailTarget)}
                    >
                      <Download size={14} /> Unduh Lampiran
                    </button>
                  </>
                )}
                {(detailTarget.hoSignatureUploaded ||
                  detailTarget.hoSignedFileKey ||
                  detailTarget.hoSignedFileDataUrl) && (
                  <>
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() => void handleViewHoFinal(detailTarget)}
                    >
                      <Eye size={14} /> Lihat Sesudah HO
                    </button>
                    <button
                      type="button"
                      className="btn-primary-action"
                      onClick={() => void handleDownloadHoFinal(detailTarget)}
                    >
                      <Download size={14} /> Unduh Sesudah HO
                    </button>
                  </>
                )}
                {(detailTarget.status === "Approved" ||
                  detailTarget.status === "Final Approved" ||
                  detailTarget.status === "Cancelled") && (
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={() => {
                      downloadLeaveLetterPdf(detailTarget);
                      onToast(`Surat ${detailTarget.id} didownload.`);
                    }}
                  >
                    <Download size={14} />{" "}
                    {detailTarget.type === "annual_leave" ? "Unduh Sebelum HO" : "Unduh Surat PDF"}
                  </button>
                )}
              </div>

              <div className="modal-foot" style={{ marginTop: 14 }}>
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

      {/* Modal Tolak Pengajuan (menggantikan browser prompt) */}
      {rejectTarget && (
        <div className="modal-backdrop" onClick={() => setRejectTarget(null)}>
          <div className="modal-card leave-notice-modal" onClick={(e) => e.stopPropagation()}>
            <div className="leave-notice-header error">
              <div className="leave-notice-icon error">
                <XCircle size={22} />
              </div>
              <div>
                <h3>Tolak Pengajuan {rejectTarget.id}</h3>
                <p>
                  {rejectTarget.employee} ({rejectTarget.typeLabel} • {rejectTarget.dates})
                </p>
              </div>
            </div>
            <form onSubmit={handleConfirmReject}>
              <div className="input-group" style={{ marginTop: 12 }}>
                <label>Alasan Penolakan:</label>
                <textarea
                  rows={3}
                  placeholder="Tuliskan alasan penolakan secara jelas untuk pemohon..."
                  value={rejectReasonInput}
                  onChange={(e) => setRejectReasonInput(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setRejectTarget(null)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-danger-action">
                  Konfirmasi Tolak
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Pop-Up Aturan Cuti & Konfirmasi (menggantikan browser alert) */}
      {noticeDialog && (
        <div className="modal-backdrop" style={{ zIndex: 1100 }} onClick={() => setNoticeDialog(null)}>
          <div
            className="modal-card leave-notice-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`leave-notice-header ${noticeDialog.tone}`}>
              <div className={`leave-notice-icon ${noticeDialog.tone}`}>
                {noticeDialog.tone === "confirm" ? (
                  <CheckCircle2 size={22} />
                ) : noticeDialog.tone === "info" ? (
                  <Info size={22} />
                ) : (
                  <ShieldAlert size={22} />
                )}
              </div>
              <div>
                <h3>{noticeDialog.title}</h3>
                <p>{noticeDialog.message}</p>
              </div>
            </div>

            {noticeDialog.details && noticeDialog.details.length > 0 && (
              <div className="leave-notice-details-box">
                <ul>
                  {noticeDialog.details.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="modal-foot" style={{ marginTop: 16 }}>
              {noticeDialog.onConfirm ? (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setNoticeDialog(null)}
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    className="btn-primary-action"
                    onClick={async () => {
                      const fn = noticeDialog.onConfirm;
                      setNoticeDialog(null);
                      if (fn) await fn();
                    }}
                  >
                    {noticeDialog.confirmLabel || "Ya, Lanjutkan"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-primary-action"
                  onClick={() => setNoticeDialog(null)}
                >
                  Mengerti
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Dokumen (Mendukung Gambar & PDF Embedded + Tombol Download) */}
      {previewDoc && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 780 }}>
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
                style={{ width: "100%", maxHeight: "65vh", objectFit: "contain", borderRadius: 10, background: "#f8fafc" }}
              />
            ) : previewDoc.url.startsWith("data:application/pdf") ? (
              <iframe
                title={previewDoc.title}
                src={previewDoc.url}
                style={{
                  width: "100%",
                  height: "66vh",
                  border: "1px solid #e2e8f0",
                  borderRadius: 10,
                  background: "#f8fafc",
                }}
              />
            ) : (
              <div style={{ padding: "16px 0" }}>
                <p>Dokumen tersimpan: <strong>{previewDoc.name}</strong></p>
              </div>
            )}
            <div className="modal-foot" style={{ marginTop: 14 }}>
              <button type="button" className="btn-secondary" onClick={() => setPreviewDoc(null)}>
                Tutup
              </button>
              <button
                type="button"
                className="btn-primary-action"
                onClick={() => {
                  downloadDataUrlFile(previewDoc.url, previewDoc.name);
                  onToast(`Mengunduh ${previewDoc.name}...`);
                }}
              >
                <Download size={15} /> Unduh File ({previewDoc.name})
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Edit Pengajuan Cuti / Izin */}
      {editTarget && (
        <div className="modal-backdrop" onClick={() => setEditTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                Edit Pengajuan {editTarget.id} ({editTarget.typeLabel})
              </h3>
              <button className="close-btn" onClick={() => setEditTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveEditLeave(e)}>
              <div className="input-group">
                <label>Manpower &amp; Status:</label>
                <input
                  readOnly
                  className="readonly-input"
                  value={`${editTarget.employee} (${editTarget.role} • ${editTarget.area}) — ${editTarget.status}`}
                />
              </div>

              {editTarget.type === "off_swap" ? (
                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Tanggal Off Asli:</label>
                    <input
                      type="date"
                      value={editSwapOrig}
                      onChange={(e) => setEditSwapOrig(e.target.value)}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Tanggal Off Pengganti:</label>
                    <input
                      type="date"
                      value={editSwapTarget}
                      onChange={(e) => setEditSwapTarget(e.target.value)}
                      required
                    />
                  </div>
                </div>
              ) : editTarget.type === "cancellation" ? (
                <div className="input-group">
                  <label>Tanggal Cuti yang Dibatalkan (Terkunci):</label>
                  <input readOnly className="readonly-input" value={editTarget.dates} />
                </div>
              ) : (
                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Tanggal Mulai:</label>
                    <input
                      type="date"
                      value={editStartDate}
                      onChange={(e) => {
                        setEditStartDate(e.target.value);
                        if (editEndDate < e.target.value) setEditEndDate(e.target.value);
                      }}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label>Tanggal Selesai:</label>
                    <input
                      type="date"
                      min={editStartDate}
                      value={editEndDate}
                      onChange={(e) => setEditEndDate(e.target.value)}
                      required
                    />
                  </div>
                </div>
              )}

              {editEffectivePreview && (
                <div
                  style={{
                    marginBottom: 12,
                    padding: "8px 12px",
                    borderRadius: 10,
                    background:
                      editEffectivePreview.effectiveDays > 0 ? "#eff6ff" : "#fef2f2",
                    border:
                      editEffectivePreview.effectiveDays > 0
                        ? "1px solid #bfdbfe"
                        : "1px solid #fecaca",
                    fontSize: 12,
                    color: editEffectivePreview.effectiveDays > 0 ? "#1e40af" : "#b91c1c",
                  }}
                >
                  Durasi Efektif Baru: <strong>{editEffectivePreview.effectiveDays} hari</strong>{" "}
                  (dari {editEffectivePreview.totalCalendarDays} hr kalender — libur/OFF/SKD otomatis tidak dihitung)
                </div>
              )}

              {editTarget.type === "adjustment" && (
                <div className="input-group">
                  <label>Jam Masuk Sebenarnya (WIB):</label>
                  <input
                    type="time"
                    value={editAdjTime}
                    onChange={(e) => setEditAdjTime(e.target.value)}
                    required
                  />
                  <small className="muted-text" style={{ marginTop: 3 }}>
                    Estimasi status:{" "}
                    <strong>{computeAttendanceStatus(editAdjTime, attSettings).label}</strong>
                  </small>
                </div>
              )}

              {editTarget.type === "annual_leave" && editTarget.role === "FC" && (
                <div className="input-group">
                  <label>TTD Digital FC:</label>
                  <input
                    type="text"
                    value={editFcSignature}
                    onChange={(e) => setEditFcSignature(e.target.value)}
                    placeholder="Contoh: TTD_DIGITAL_Siti Firdaus"
                  />
                </div>
              )}

              {(editTarget.type === "sick" || editTarget.type === "adjustment") && (
                <div className="input-group">
                  <label>
                    Ganti Lampiran Bukti (opsional — saat ini: {editTarget.evidenceUrl || "tidak ada"}):
                  </label>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setEditEvidenceFile(e.target.files?.[0] || null)}
                  />
                </div>
              )}

              {isReviewer && (
                <div className="input-group">
                  <label>Status Pengajuan (Hak Akses FC / Admin):</label>
                  <SearchableSelect
                    value={editStatus}
                    onChange={(v) => setEditStatus(v as LeaveRequest["status"])}
                    placeholder="Pilih status..."
                    options={[
                      { value: "FC Review", label: "FC Review" },
                      { value: "Menunggu HO TTD", label: "Menunggu HO TTD" },
                      { value: "Approved", label: "Approved" },
                      { value: "Final Approved", label: "Final Approved" },
                      { value: "Rejected", label: "Rejected" },
                      { value: "Cancelled", label: "Cancelled" },
                    ]}
                  />
                </div>
              )}

              <div className="input-group">
                <label>Alasan Lengkap (Wajib):</label>
                <textarea
                  rows={3}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  required
                />
              </div>

              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditTarget(null)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary-action"
                  disabled={savingEdit}
                >
                  <Check size={14} /> {savingEdit ? "Menyimpan..." : "Simpan Perubahan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
