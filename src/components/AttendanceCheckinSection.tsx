import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MapPin,
  Navigation,
  RefreshCw,
  Save,
  User,
  Video,
  VideoOff,
  X,
  AlertTriangle,
  Calendar,
  Eye,
  ShieldCheck,
  Lock,
  Info,
  Map,
  HelpCircle,
  Upload,
} from "lucide-react";
import type {
  DemoAccount,
  HolidayItem,
  LeaveRequest,
  OperationalRole,
  WeeklyOffSchedule,
} from "../types";
import {
  addIsoDays,
  submitAttendance,
  updateAttendanceRecord,
  fetchAttendanceSettings,
  fetchAttendanceByDateRange,
  compareAttendanceDesc,
  computeAttendanceStatus,
  formatEarlyWindowLabel,
  getEarlyCheckInWindowInfo,
  isAdjustmentAttendanceRecord,
  isSupersededByAdjustment,
  DEFAULT_ATTENDANCE_SETTINGS,
  type AttendanceSettings,
  type LiveAttendanceItem,
} from "../lib/attendanceService";
import { fetchAllAccounts } from "../lib/authService";
import {
  fetchLeaveRequests,
  getUserActiveLeaveBlockingAttendance,
  isOriginalOffSwappedOut,
} from "../lib/leaveService";
import {
  fetchAllWeeklyOffSchedules,
  fetchHolidays,
  getAreaOptions,
  getNonWorkingReasonForDate,
} from "../lib/masterDataService";
import { appPrompt } from "./AppDialog";
import { SearchableEmployeeSelect, type EmployeeOption } from "./SearchableEmployeeSelect";
import { SearchableSelect } from "./SearchableSelect";
import { downloadDataUrlFile } from "../lib/exportService";
import { getMediaLocally } from "../lib/mediaStorageService";
import {
  saveSelfieLocally,
  getSelfieLocally,
  generateSelfieKey,
  compressImageToDataUrl,
} from "../lib/selfieStorageService";

interface AttendanceCheckinSectionProps {
  account: DemoAccount;
  liveList: LiveAttendanceItem[];
  onToast: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

export function AttendanceCheckinSection({
  account,
  liveList,
  onToast,
  onRefresh,
}: AttendanceCheckinSectionProps) {
  // 1. FORM STATE (gunakan tanggal lokal WIB, bukan UTC)
  const nowInit = new Date();
  const todayStr = `${nowInit.getFullYear()}-${String(nowInit.getMonth() + 1).padStart(2, "0")}-${String(nowInit.getDate()).padStart(2, "0")}`;
  const [workDate, setWorkDate] = useState(todayStr);

  // Live real-time clock ticking every second
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTimeStr = (d: Date) => {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  const formatTimeFull = (d: Date) => {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  };

  // Master Attendance Settings + Holidays + Weekly OFF per orang + Leave/SKD aktif
  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [weeklyOffMap, setWeeklyOffMap] = useState<Record<string, WeeklyOffSchedule>>({});
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);

  useEffect(() => {
    let isMounted = true;
    const loadRules = async () => {
      const [res, hols, wOff, leaves] = await Promise.all([
        fetchAttendanceSettings(account.division),
        fetchHolidays(),
        fetchAllWeeklyOffSchedules(),
        fetchLeaveRequests(),
      ]);
      if (!isMounted) return;
      if (res) setSettings(res);
      setHolidays(hols);
      setWeeklyOffMap(wOff);
      setLeaveRequests(leaves);
    };
    void loadRules();
    const syncRules = () => void loadRules();
    window.addEventListener("fieldforce:data-changed", syncRules);
    window.addEventListener("fieldforce:attendance-updated", syncRules);
    return () => {
      isMounted = false;
      window.removeEventListener("fieldforce:data-changed", syncRules);
      window.removeEventListener("fieldforce:attendance-updated", syncRules);
    };
  }, [account.id, account.code, account.division, workDate]);

  // Cek apakah tanggal kerja adalah Hari Libur / OFF ATAU sedang tercatat SKD / Cuti / Tukar Off Pengganti
  const workDateHoliday = useMemo(() => {
    const reason = getNonWorkingReasonForDate(workDate, account, holidays, weeklyOffMap);
    // Jika tanggal OFF asli sudah ditukar ke hari lain (Tukar Off Approved), user boleh absen di tanggal OFF asli
    if (reason && reason.kind === "off" && isOriginalOffSwappedOut(workDate, account, leaveRequests)) {
      return null;
    }
    return reason;
  }, [workDate, account, holidays, weeklyOffMap, leaveRequests]);

  const workDateLeaveBlock = useMemo(
    () => getUserActiveLeaveBlockingAttendance(workDate, account, leaveRequests),
    [workDate, account, leaveRequests]
  );

  const liveCheckInTimeStr = formatTimeStr(currentTime);
  const tomorrowStr = useMemo(() => addIsoDays(todayStr, 1), [todayStr]);
  const earlyCheckInInfo = useMemo(
    () =>
      getEarlyCheckInWindowInfo(liveCheckInTimeStr, settings, {
        workDate,
        todayIso: todayStr,
      }),
    [liveCheckInTimeStr, settings, workDate, todayStr]
  );

  // Jika sedang berada di jendela buka shift lintas tengah malam (misal 23:00-23:59 untuk masuk 00:00 besok),
  // arahkan Tanggal Kerja (workDate) secara otomatis ke hari berikutnya (tomorrowStr)
  useEffect(() => {
    if (earlyCheckInInfo.isInNextDayWindow && workDate === todayStr) {
      setWorkDate(tomorrowStr);
    }
  }, [earlyCheckInInfo.isInNextDayWindow, workDate, todayStr, tomorrowStr]);

  const maxAllowedWorkDate = earlyCheckInInfo.isInNextDayWindow ? tomorrowStr : todayStr;

  const workDateBlock = useMemo(() => {
    // 0. Blokir tanggal yang akan datang (masa depan), kecuali H+1 saat jendela buka H-1 lintas tengah malam aktif
    if (workDate > maxAllowedWorkDate) {
      if (earlyCheckInInfo.crossesMidnight && workDate === tomorrowStr) {
        return {
          title: "Presensi Shift Besok Belum Dibuka",
          shortTag: `Buka ${earlyCheckInInfo.openDisplayLabel}`,
          detail: `Shift tanggal ${tomorrowStr} (masuk ${settings.workStartTime.slice(0, 5)} WIB) baru dibuka mulai pukul ${earlyCheckInInfo.openTimeStr} WIB malam ini (${formatEarlyWindowLabel(
            earlyCheckInInfo.earlyCheckInMinutes
          )}).`,
        };
      }
      return {
        title: "Tidak Dapat Melakukan Absen (Tanggal Belum Tiba)",
        shortTag: "Tanggal Mendatang",
        detail: `Tanggal ${workDate} adalah tanggal yang akan datang (hari ini ${todayStr}). Presensi tidak dapat dilakukan untuk tanggal di masa depan.`,
      };
    }
    // Prioritaskan keterangan SKD / Cuti / Tukar Off agar jelas, lalu Libur Nasional / OFF
    if (workDateLeaveBlock) {
      return {
        title:
          workDateLeaveBlock.kind === "skd"
            ? "Tidak Dapat Melakukan Absen (Sedang SKD / Sakit)"
            : workDateLeaveBlock.kind === "off_swap"
            ? "Tidak Dapat Melakukan Absen (Hari Libur Tukar Off)"
            : "Tidak Dapat Melakukan Absen (Sedang Cuti Tahunan)",
        shortTag:
          workDateLeaveBlock.kind === "skd"
            ? "Sedang SKD"
            : workDateLeaveBlock.kind === "off_swap"
            ? "Tukar Off"
            : "Sedang Cuti",
        detail: `Tanggal ${workDate} tercatat ${workDateLeaveBlock.label} (${workDateLeaveBlock.request.status}). Anda tidak dapat melakukan presensi pada tanggal tersebut.`,
      };
    }
    if (workDateHoliday) {
      return {
        title: "Tidak Dapat Melakukan Absen (Hari Libur)",
        shortTag: workDateHoliday.kind === "holiday" ? "Tanggal Merah" : "Hari OFF",
        detail: `Tanggal ${workDate} adalah ${workDateHoliday.label}. Sistem menonaktifkan presensi pada tanggal merah / hari libur Anda.`,
      };
    }
    // Blokir jika terlalu pagi (sebelum jam buka absensi H-jam)
    if (earlyCheckInInfo.isTooEarly) {
      return {
        title: "Presensi Belum Dibuka (Terlalu Awal)",
        shortTag: `Buka ${earlyCheckInInfo.openDisplayLabel}`,
        detail: `Saat ini pukul ${liveCheckInTimeStr} WIB. Presensi baru dibuka mulai pukul ${earlyCheckInInfo.openDisplayLabel} (${formatEarlyWindowLabel(
          earlyCheckInInfo.earlyCheckInMinutes
        )} sebelum jam masuk ${settings.workStartTime.slice(0, 5)} WIB). Tunggu ${
          earlyCheckInInfo.minutesUntilOpen
        } menit lagi.`,
      };
    }
    return null;
  }, [
    workDate,
    todayStr,
    tomorrowStr,
    maxAllowedWorkDate,
    workDateHoliday,
    workDateLeaveBlock,
    earlyCheckInInfo,
    liveCheckInTimeStr,
    settings.workStartTime,
  ]);

// Koordinat default referensi per wilayah penugasan
const DEFAULT_AREA_COORDINATES: Record<string, { lat: number; lng: number }> = {
  Surabaya: { lat: -7.2575, lng: 112.7521 },
  Malang: { lat: -7.9785, lng: 112.6318 },
  Sidoarjo: { lat: -7.4726, lng: 112.7136 },
  Denpasar: { lat: -8.6705, lng: 115.2126 },
  Banyuwangi: { lat: -8.2192, lng: 114.3692 },
  Probolinggo: { lat: -7.7543, lng: 113.2159 },
  "East Java Bali Nusra": { lat: -7.2812, lng: 112.6934 },
  Nasional: { lat: -7.2575, lng: 112.7521 },
};

  // GPS Coordinates & Status (Presisi Tinggi)
  const initialCoord = DEFAULT_AREA_COORDINATES[account.area || ""] || { lat: -7.2575, lng: 112.7521 };
  const [latitude, setLatitude] = useState<number>(initialCoord.lat);
  const [longitude, setLongitude] = useState<number>(initialCoord.lng);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [detectedAddress, setDetectedAddress] = useState<string | null>(null);
  const [areaCode, setAreaCode] = useState<string>(account.area || "Surabaya");
  const [gpsStatus, setGpsStatus] = useState<string>("Mengunci satelit GPS...");
  const [gpsLoading, setGpsLoading] = useState(false);
  const [showMapPreview, setShowMapPreview] = useState(true);
  const [showGpsHelp, setShowGpsHelp] = useState(false);

  // Parser pintar jika user mem-paste format gabungan koordinat "lat, lng" dari Google Maps
  const handleCoordsChange = (valStr: string, isLat: boolean) => {
    if (valStr.includes(",") || (valStr.includes(" ") && valStr.trim().split(/\s+/).length >= 2)) {
      const parts = valStr.split(/[,\s]+/).map(Number);
      if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        const parsedLat = Number(parts[0].toFixed(6));
        const parsedLng = Number(parts[1].toFixed(6));
        setLatitude(parsedLat);
        setLongitude(parsedLng);
        setAccuracyMeters(5);
        setGpsStatus(`Koordinat Google Maps disalin: ${parsedLat}, ${parsedLng}`);
        onToast("Titik koordinat dari Google Maps berhasil diterapkan!");
        void fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${parsedLat}&lon=${parsedLng}&zoom=18&addressdetails=1`,
          { headers: { "Accept-Language": "id" } }
        )
          .then((res) => res.json())
          .then((data) => {
            if (data?.display_name) setDetectedAddress(data.display_name);
          })
          .catch(() => {});
        return;
      }
    }
    const num = Number(valStr);
    if (!isNaN(num)) {
      if (isLat) setLatitude(num);
      else setLongitude(num);
      setGpsStatus("Koordinat disesuaikan manual");
    }
  };

  // Catatan Operasional
  const [notes, setNotes] = useState("");
  const notesTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Foto Selfie (Hanya Realtime Kamera)
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);
  const [selfieKey, setSelfieKey] = useState<string>("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Form submission
  const [submitting, setSubmitting] = useState(false);

  // Preview Modal untuk foto selfie di tabel
  const [previewModalItem, setPreviewModalItem] = useState<{
    item: LiveAttendanceItem;
    photoUrl: string | null;
  } | null>(null);

  // Thumbnail photo cache untuk tabel
  const [tablePhotoMap, setTablePhotoMap] = useState<Record<string, string>>({});

  // Media Stream & Video Element Ref
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Hitung status otomatis berdasarkan jam realtime & master settings
  const computedStatus = computeAttendanceStatus(liveCheckInTimeStr, settings, {
    workDate,
    todayIso: todayStr,
  });

  // Filter cakupan presensi:
  // - MD melihat semua MD, MDPS melihat semua MDPS, Salesman melihat semua Salesman, dst.
  // - FC dapat melihat FC + MD + MDPS + Salesman (filter multiple, default hanya divisinya sendiri "FC")
  // - Administrator dapat melihat seluruh divisi operasional
  const isFcOrAdmin = account.level === "master" || account.role === "FC";

  const [selectedDivisions, setSelectedDivisions] = useState<OperationalRole[]>(() => {
    if (account.level === "master") return ["FC", "MD", "MDPS", "Salesman"];
    if (account.role === "FC") return ["FC"];
    return [account.role];
  });
  const [scopeFilter, setScopeFilter] = useState<"DIV" | "MY">("DIV");
  const [filterStartDate, setFilterStartDate] = useState<string>(todayStr);
  const [filterEndDate, setFilterEndDate] = useState<string>(todayStr);
  const [areaFilter, setAreaFilter] = useState<string>("ALL");
  const [selectedEmployee, setSelectedEmployee] = useState<string>("ALL");
  const [allAccounts, setAllAccounts] = useState<DemoAccount[]>([]);
  const [rangeAttendanceList, setRangeAttendanceList] = useState<LiveAttendanceItem[]>(liveList);
  const [loadingRangeList, setLoadingRangeList] = useState(false);

  useEffect(() => {
    if (account.level === "master") {
      setSelectedDivisions(["FC", "MD", "MDPS", "Salesman"]);
    } else if (account.role === "FC") {
      setSelectedDivisions(["FC"]);
    } else {
      setSelectedDivisions([account.role]);
    }
    setScopeFilter("DIV");
    setAreaFilter("ALL");
    setSelectedEmployee("ALL");
  }, [account.level, account.role]);

  const activeDivisions = useMemo<OperationalRole[]>(() => {
    if (!isFcOrAdmin) return [account.role];
    return selectedDivisions.length > 0 ? selectedDivisions : ["FC"];
  }, [isFcOrAdmin, account.role, selectedDivisions]);

  const toggleDivision = (div: OperationalRole) => {
    if (!isFcOrAdmin) return;
    setSelectedDivisions((prev) => {
      if (prev.includes(div)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== div);
      }
      return [...prev, div];
    });
    setSelectedEmployee("ALL");
  };

  const selectAllDivisions = () => {
    if (!isFcOrAdmin) return;
    setSelectedDivisions(["FC", "MD", "MDPS", "Salesman"]);
    setSelectedEmployee("ALL");
  };

  // Muat daftar karyawan untuk dropdown search (sesuai divisi yang boleh dilihat)
  useEffect(() => {
    let mounted = true;
    void fetchAllAccounts().then((list) => {
      if (mounted) setAllAccounts(list);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Muat presensi berdasarkan rentang tanggal filter
  const loadRangeAttendance = useCallback(async () => {
    setLoadingRangeList(true);
    try {
      const data = await fetchAttendanceByDateRange(filterStartDate, filterEndDate);
      setRangeAttendanceList(data);
    } catch (err) {
      console.warn("Gagal memuat presensi rentang tanggal:", err);
      setRangeAttendanceList(liveList);
    } finally {
      setLoadingRangeList(false);
    }
  }, [filterStartDate, filterEndDate, liveList]);

  useEffect(() => {
    void loadRangeAttendance();
  }, [loadRangeAttendance]);

  useEffect(() => {
    const syncRange = () => void loadRangeAttendance();
    window.addEventListener("fieldforce:attendance-updated", syncRange);
    window.addEventListener("fieldforce:data-changed", syncRange);
    return () => {
      window.removeEventListener("fieldforce:attendance-updated", syncRange);
      window.removeEventListener("fieldforce:data-changed", syncRange);
    };
  }, [loadRangeAttendance]);

  const areaFilterOptions = useMemo(() => {
    const dynamicAreas = [
      ...allAccounts.filter((a) => a.level !== "master").map((a) => a.area),
      ...rangeAttendanceList.map((r) => r.area),
    ];
    return getAreaOptions(dynamicAreas);
  }, [allAccounts, rangeAttendanceList]);

  const employeeOptions = useMemo<EmployeeOption[]>(() => {
    const seen = new Set<string>();
    const opts: EmployeeOption[] = [];
    const areaLower = areaFilter.trim().toLowerCase();
    allAccounts
      .filter((a) => {
        if (a.level === "master" || !activeDivisions.includes(a.role)) return false;
        if (areaFilter !== "ALL" && (a.area || "").trim().toLowerCase() !== areaLower) return false;
        return true;
      })
      .forEach((a) => {
        const key = (a.code || a.username || a.name).toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        opts.push({
          value: a.code || a.username || a.name,
          label: a.name,
          sublabel: `${a.area || "-"}${a.code ? ` • ${a.code}` : ""}`,
          role: a.role,
        });
      });
    // Sertakan nama yang muncul di data presensi divisi aktif namun belum ada di daftar akun
    rangeAttendanceList.forEach((item) => {
      if (!activeDivisions.includes(item.role as OperationalRole)) return;
      if (areaFilter !== "ALL" && (item.area || "").trim().toLowerCase() !== areaLower) return;
      const key = (item.userCode || item.name).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      opts.push({
        value: item.userCode || item.name,
        label: item.name,
        sublabel: `${item.area || "-"}${item.userCode ? ` • ${item.userCode}` : ""}`,
        role: item.role,
      });
    });
    return opts.sort((a, b) => a.label.localeCompare(b.label));
  }, [allAccounts, rangeAttendanceList, activeDivisions, areaFilter]);

  const isCurrentUserRecord = useCallback(
    (item: LiveAttendanceItem) => {
      const activeCode = (account.code || account.id || "").toLowerCase().trim();
      const activeUser = (account.username || "").toLowerCase().trim();
      const activeName = (account.name || "").toLowerCase().trim();
      const itemCode = (item.userCode || "").toLowerCase().trim();
      const itemName = (item.name || "").toLowerCase().trim();

      if (itemCode && activeCode && itemCode === activeCode) return true;
      if (itemCode && activeUser && itemCode === activeUser) return true;
      if (itemName && activeName && itemName === activeName) return true;
      if (item.userId && account.id && item.userId === account.id) return true;
      return false;
    },
    [account.code, account.username, account.id, account.name]
  );

  const myAttendanceList = useMemo(() => {
    return rangeAttendanceList.filter(isCurrentUserRecord);
  }, [rangeAttendanceList, isCurrentUserRecord]);

  const divisionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    rangeAttendanceList.forEach((item) => {
      counts[item.role] = (counts[item.role] || 0) + 1;
    });
    return counts;
  }, [rangeAttendanceList]);

  const divisionAttendanceList = useMemo(() => {
    const allowed = isFcOrAdmin ? activeDivisions : ([account.role] as OperationalRole[]);
    return rangeAttendanceList.filter((item) => {
      if (allowed.includes(item.role as OperationalRole)) return true;
      // Fallback: cocokan via akun terdaftar bila role di record berbeda case
      const matchAcc = allAccounts.find(
        (a) =>
          (item.userCode && a.code && a.code.toLowerCase() === item.userCode.toLowerCase()) ||
          a.name.toLowerCase() === item.name.toLowerCase()
      );
      if (matchAcc && allowed.includes(matchAcc.role)) return true;
      return false;
    });
  }, [isFcOrAdmin, activeDivisions, account.role, rangeAttendanceList, allAccounts]);

  const displayedList = useMemo(() => {
    let base: LiveAttendanceItem[];
    if (scopeFilter === "MY") {
      base = myAttendanceList;
    } else {
      base = divisionAttendanceList;
      if (areaFilter !== "ALL") {
        const areaLower = areaFilter.trim().toLowerCase();
        base = base.filter((item) => (item.area || "").trim().toLowerCase() === areaLower);
      }
      if (selectedEmployee !== "ALL") {
        const selLower = selectedEmployee.toLowerCase();
        const matchedAccount = allAccounts.find(
          (a) =>
            (a.code && a.code.toLowerCase() === selLower) ||
            (a.username && a.username.toLowerCase() === selLower) ||
            a.name.toLowerCase() === selLower
        );
        base = base.filter((item) => {
          const itemCode = (item.userCode || "").toLowerCase();
          const itemName = (item.name || "").toLowerCase();
          if (itemCode && itemCode === selLower) return true;
          if (itemName && itemName === selLower) return true;
          if (matchedAccount) {
            if (matchedAccount.code && itemCode === matchedAccount.code.toLowerCase()) return true;
            if (matchedAccount.username && itemCode === matchedAccount.username.toLowerCase()) return true;
            if (itemName === matchedAccount.name.toLowerCase()) return true;
          }
          return false;
        });
      }
    }

    return [...base].sort(compareAttendanceDesc);
  }, [scopeFilter, myAttendanceList, divisionAttendanceList, areaFilter, selectedEmployee, allAccounts]);

  const isSingleDayFilter = filterStartDate === filterEndDate;
  const rangeLabelText = isSingleDayFilter
    ? filterStartDate
    : `${filterStartDate} s/d ${filterEndDate}`;

  // Muat foto thumbnail / lampiran untuk tabel dari local storage (selfie & media)
  useEffect(() => {
    displayedList.forEach((item) => {
      if (item.selfiePath && !tablePhotoMap[item.selfiePath]) {
        const path = item.selfiePath;
        if (path.startsWith("data:") || path.startsWith("http") || path.startsWith("blob:")) {
          return;
        }
        void Promise.all([getSelfieLocally(path), getMediaLocally(path)]).then(([sUrl, mUrl]) => {
          const url = sUrl || mUrl;
          if (url) {
            setTablePhotoMap((prev) => ({ ...prev, [path]: url }));
          }
        });
      }
    });
  }, [displayedList, tablePhotoMap]);

  // 2. KAMERA / WEBCAM REALTIME HANDLERS (DIPERBAIKI)
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Callback ref untuk elemen video agar langsung mengikat stream saat dirender
  const attachVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (node && streamRef.current) {
      node.srcObject = streamRef.current;
      node.play().catch((err) => {
        console.warn("Video play error:", err);
      });
    }
  }, []);

  const startCamera = async () => {
    setCameraError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          "Browser tidak mendukung akses kamera langsung atau membutuhkan koneksi aman (HTTPS / localhost)."
        );
      }

      // Hentikan stream lama jika sedang berjalan
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }

      let stream: MediaStream;
      try {
        // Coba kamera depan (user)
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 720 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        // Fallback constraint umum jika kamera depan spesifik tidak merespon
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      setSelfieDataUrl(null); // Reset foto lama agar layar langsung aktif menampilkan kamera
      setCameraActive(true);

      // Jika elemen video sudah ada di DOM, segera pasang stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch (err: any) {
      console.warn("Gagal membuka kamera:", err);
      setCameraError(
        err.message ||
          "Izin kamera ditolak atau perangkat kamera sedang digunakan oleh aplikasi lain."
      );
      setCameraActive(false);
    }
  };

  const capturePhoto = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;

    const vWidth = video.videoWidth || 640;
    const vHeight = video.videoHeight || 480;
    const side = Math.min(vWidth, vHeight);
    const startX = (vWidth - side) / 2;
    const startY = (vHeight - side) / 2;

    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Flip horizontal agar hasil foto selfie tidak terbalik (mirror natural)
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, startX, startY, side, side, 0, 0, side, side);
    ctx.setTransform(1, 0, 0, 1, 0, 0); // Reset transform untuk teks watermark

    // Watermark identitas operasional pada foto persegi
    const timeNow = new Date().toLocaleString("id-ID", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
    const barHeight = Math.max(50, Math.round(side * 0.09));
    ctx.fillStyle = "rgba(10, 25, 47, 0.82)";
    ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

    const titleFontSize = Math.max(13, Math.round(side * 0.026));
    const metaFontSize = Math.max(10, Math.round(side * 0.021));

    ctx.fillStyle = "#38bdf8";
    ctx.font = `bold ${titleFontSize}px sans-serif`;
    ctx.fillText(`FieldForce • ${account.name} (${account.role})`, 14, canvas.height - (barHeight * 0.52));

    ctx.fillStyle = "#ffffff";
    ctx.font = `${metaFontSize}px monospace`;
    ctx.fillText(
      `${timeNow} WIB • GPS: ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
      14,
      canvas.height - (barHeight * 0.18)
    );

    const rawDataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const optimized = await compressImageToDataUrl(rawDataUrl, 720, 0.82);

    setSelfieDataUrl(optimized);
    stopCamera();
    onToast("Foto selfie realtime berhasil diambil!");
  };

  // Upload Foto dari Galeri / Berkas Perangkat
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      onToast("Harap pilih file format gambar (JPG/PNG).");
      return;
    }

    try {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = async () => {
          const side = Math.min(img.width, img.height);
          const startX = (img.width - side) / 2;
          const startY = (img.height - side) / 2;

          const canvas = document.createElement("canvas");
          canvas.width = side;
          canvas.height = side;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;

          ctx.drawImage(img, startX, startY, side, side, 0, 0, side, side);

          // Watermark identitas operasional pada foto persegi
          const timeNow = new Date().toLocaleString("id-ID", {
            dateStyle: "medium",
            timeStyle: "medium",
          });
          const barHeight = Math.max(50, Math.round(side * 0.09));
          ctx.fillStyle = "rgba(10, 25, 47, 0.82)";
          ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

          const titleFontSize = Math.max(13, Math.round(side * 0.026));
          const metaFontSize = Math.max(10, Math.round(side * 0.021));

          ctx.fillStyle = "#38bdf8";
          ctx.font = `bold ${titleFontSize}px sans-serif`;
          ctx.fillText(`FieldForce • ${account.name} (${account.role})`, 14, canvas.height - (barHeight * 0.52));

          ctx.fillStyle = "#ffffff";
          ctx.font = `${metaFontSize}px monospace`;
          ctx.fillText(
            `${timeNow} WIB • GPS: ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
            14,
            canvas.height - (barHeight * 0.18)
          );

          const rawDataUrl = canvas.toDataURL("image/jpeg", 0.85);
          const optimized = await compressImageToDataUrl(rawDataUrl, 720, 0.82);

          setSelfieDataUrl(optimized);
          stopCamera();
          onToast("Foto berhasil diunggah dan terverifikasi!");
        };
        img.src = reader.result as string;
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      onToast("Gagal memproses file foto: " + (err?.message || "Kesalahan file"));
    } finally {
      e.target.value = "";
    }
  };

  // Pratinjau foto yang sedang aktif di form secara ukuran penuh
  const handlePreviewCurrentSelfie = () => {
    if (!selfieDataUrl) return;
    setPreviewModalItem({
      item: {
        id: "preview-temp",
        name: account.name,
        role: account.role,
        area: areaCode,
        checkIn: liveCheckInTimeStr,
        status: computedStatus.label,
        note: notes.trim() || `Presensi Realtime (${computedStatus.label})`,
        userCode: account.code || account.id,
        latitude,
        longitude,
        workDate,
        divisionCode: account.division || "FC",
      },
      photoUrl: selfieDataUrl,
    });
  };

  // Bersihkan stream kamera saat unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // 3. GEOLOCATION HANDLERS (GPS SATELIT PRESISI TINGGI & MULTI-SAMPLING)
  const handleGetLiveGps = useCallback(() => {
    if (!navigator.geolocation) {
      onToast("Geolocation tidak didukung oleh browser Anda.");
      return;
    }

    setGpsLoading(true);
    setGpsStatus("Mengunci satelit GPS presisi tinggi...");

    let bestAcc = Infinity;
    let watchId: number | null = null;
    let fallbackTimer: any = null;

    const stopTracking = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const applyPosition = (pos: GeolocationPosition) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const acc = Math.round(pos.coords.accuracy);

      setLatitude(lat);
      setLongitude(lng);
      setAccuracyMeters(acc);

      let quality = "Sangat Akurat (Satelit)";
      if (acc > 50) quality = "Akurasi Standar";
      else if (acc > 20) quality = "Akurasi Baik";

      setGpsStatus(`GPS Live: ${lat}, ${lng} (±${acc}m • ${quality})`);

      // Reverse geocoding alamat lokasi secara asynchronous
      void fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
        { headers: { "Accept-Language": "id" } }
      )
        .then((res) => res.json())
        .then((data) => {
          if (data?.display_name) {
            setDetectedAddress(data.display_name);
          }
        })
        .catch(() => {});
    };

    try {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const acc = pos.coords.accuracy;
          if (acc < bestAcc) {
            bestAcc = acc;
            applyPosition(pos);
          }
          // Jika sudah sangat akurat (<= 15 meter), langsung kunci posisi
          if (acc <= 15) {
            stopTracking();
            setGpsLoading(false);
            onToast(`GPS terkunci presisi tinggi (±${Math.round(acc)}m).`);
          }
        },
        (err) => {
          console.warn("Watch position error, fallback:", err.message);
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              applyPosition(pos);
              stopTracking();
              setGpsLoading(false);
              onToast(`Titik GPS berhasil terdeteksi (±${Math.round(pos.coords.accuracy)}m)`);
            },
            (err2) => {
              stopTracking();
              setGpsLoading(false);
              setGpsStatus("Gagal mendeteksi GPS langsung. Pastikan izin lokasi browser aktif.");
              onToast("Izin GPS tidak diberikan: " + err2.message);
            },
            { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );

      // Batas waktu settling 6 detik
      fallbackTimer = setTimeout(() => {
        stopTracking();
        setGpsLoading(false);
        if (bestAcc < Infinity) {
          onToast(`Titik GPS berhasil dikunci (Akurasi ±${Math.round(bestAcc)}m).`);
        } else {
          setGpsStatus("Sinyal GPS lemah, silakan klik 'Deteksi GPS Saya' kembali.");
        }
      }, 6000);
    } catch (e: any) {
      setGpsLoading(false);
      setGpsStatus("Gagal memulai deteksi GPS: " + e.message);
    }
  }, [onToast]);

  // Auto-detect GPS satelit saat halaman dibuka
  useEffect(() => {
    handleGetLiveGps();
  }, [handleGetLiveGps]);

  // 4. SUBMIT / SIMPAN KE SUPABASE & LOCAL STORAGE (BLOKIR SAAT HARI LIBUR / OFF / SKD / CUTI)
  const isLateNoteRequired =
    computedStatus.statusKey === "alert" || computedStatus.statusKey === "warning";

  const roleNotesPlaceholder =
    account.role === "MD" || account.role === "MDPS"
      ? "Contoh: Kunjungan toko pertama, cek display & stok rak promo."
      : account.role === "Salesman"
      ? "Contoh: Kunjungan outlet pertama, follow-up order & program SKP."
      : account.role === "FC"
      ? "Contoh: Monitoring area & supervisi manpower lapangan."
      : "Contoh: Keterangan aktivitas kunjungan lapangan.";

  const hasCheckedInSelectedWorkDate = useMemo(() => {
    const codes = [account.code, account.username, account.id]
      .filter(Boolean)
      .map((c) => String(c).toLowerCase());
    const nameLower = account.name.toLowerCase();
    const combined = [...liveList, ...rangeAttendanceList];
    return combined.some(
      (r) =>
        (r.workDate || todayStr) === workDate &&
        ((r.userCode && codes.includes(r.userCode.toLowerCase())) ||
          r.name.toLowerCase() === nameLower)
    );
  }, [liveList, rangeAttendanceList, workDate, todayStr, account]);

  const handleSaveAttendance = async () => {
    if (workDateBlock) {
      onToast(workDateBlock.detail);
      return;
    }
    if (isLateNoteRequired && notes.trim().length < 3) {
      onToast(
        `Status ${computedStatus.label}: Alasan keterlambatan wajib diisi (minimal 3 karakter) sebelum simpan presensi!`
      );
      notesTextareaRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      // Validasi live ke Supabase sebelum insert (aturan jam masuk terbaru + SKD/Cuti terbaru)
      const [freshSettings, freshLeaves] = await Promise.all([
        fetchAttendanceSettings(account.division),
        fetchLeaveRequests(),
      ]);
      if (freshSettings) setSettings(freshSettings);
      setLeaveRequests(freshLeaves);

      const nowCheck = new Date();
      const liveTimeNow = formatTimeStr(nowCheck);
      const liveEarlyCheck = getEarlyCheckInWindowInfo(
        liveTimeNow,
        freshSettings || settings,
        { workDate, todayIso: todayStr }
      );
      if (liveEarlyCheck.isTooEarly) {
        onToast(
          `Presensi belum dibuka! Saat ini ${liveTimeNow} WIB, baru dibuka mulai ${liveEarlyCheck.openDisplayLabel} (${formatEarlyWindowLabel(
            liveEarlyCheck.earlyCheckInMinutes
          )} sebelum ${(freshSettings || settings).workStartTime.slice(0, 5)} WIB).`
        );
        return;
      }

      const liveBlock = getUserActiveLeaveBlockingAttendance(workDate, account, freshLeaves);
      if (liveBlock) {
        onToast(
          `Tidak dapat absen! Tanggal ${workDate} tercatat ${liveBlock.label} (${liveBlock.request.status}).`
        );
        return;
      }
      const userCode = account.code || account.id;
      const now = nowCheck;
      const exactCheckInTime = liveTimeNow;
      const liveComputedStatus = computeAttendanceStatus(
        exactCheckInTime,
        freshSettings || settings,
        { workDate, todayIso: todayStr }
      );
      const finalStatus = liveComputedStatus.statusKey;

      // 1. Simpan foto selfie ke local storage (IndexedDB) jika ada
      let savedPath = selfieKey;
      if (selfieDataUrl && (!savedPath || savedPath.startsWith("data:"))) {
        savedPath = `${generateSelfieKey(userCode, workDate)}_${Date.now()}`;
        await saveSelfieLocally(savedPath, selfieDataUrl);
        setSelfieKey(savedPath);
      }
      if (savedPath && selfieDataUrl) {
        setTablePhotoMap((prev) => ({ ...prev, [savedPath]: selfieDataUrl }));
      }

      // 2. Simpan record ke database Supabase dengan status otomatis
      const res = await submitAttendance(account, {
        workDate,
        checkInTime: exactCheckInTime,
        checkInTimestamp: now.toISOString(),
        latitude,
        longitude,
        area: areaCode,
        division: account.division || "FC",
        status: finalStatus,
        note: notes.trim() || `Presensi Realtime (${computedStatus.label})`,
        selfiePath: savedPath || undefined,
        userCode,
        userName: account.name,
        userRole: account.role,
      });

      if (!res.success) {
        throw new Error(res.error || "Gagal menyimpan presensi ke Supabase");
      }

      // Refresh data dari database Supabase
      await onRefresh();

      // Reset foto selfie dan catatan agar siap untuk presensi kunjungan berikutnya
      setSelfieDataUrl(null);
      setSelfieKey("");
      setNotes("");

      if (res.isOffline) {
        onToast(
          `Disimpan offline di browser (Waktu: ${res.record.checkIn} WIB). Supabase belum terhubung (cek URL di .env.local / status project).`
        );
      } else {
        onToast(
          `Presensi berhasil tersimpan ke Supabase (Waktu: ${res.record.checkIn} WIB, Status: ${res.record.status}).`
        );
      }
    } catch (err: any) {
      console.error("Save attendance error:", err);
      onToast("Gagal simpan presensi: " + (err?.message || "Kesalahan koneksi"));
    } finally {
      setSubmitting(false);
    }
  };

  // Edit catatan cepat (data presensi tidak dapat dihapus sesuai kebijakan operasional)
  const handleQuickEdit = async (item: LiveAttendanceItem) => {
    const newNote = await appPrompt({
      tone: "info",
      title: `Ubah Catatan Presensi`,
      message: `Perbarui catatan kunjungan / keterangan untuk ${item.name} (${item.workDate || todayStr} • ${item.checkInFull || item.checkIn} WIB):`,
      defaultValue: item.note || "",
      inputType: "textarea",
      placeholder: "Ketik catatan presensi...",
      confirmLabel: "Simpan Catatan",
    });
    if (newNote === null || newNote === item.note) return;
    if (!item.id) {
      onToast("ID presensi tidak valid di Supabase");
      return;
    }
    const res = await updateAttendanceRecord(item.id, { note: newNote });
    if (res.success) {
      onToast("Catatan presensi berhasil diperbarui di Supabase!");
      await onRefresh();
    } else {
      onToast(res.error || "Gagal memperbarui catatan");
    }
  };

  // Buka popup modal foto
  const handleOpenPhotoPreview = async (item: LiveAttendanceItem) => {
    let photoUrl = item.selfiePath
      ? tablePhotoMap[item.selfiePath] ||
        (item.selfiePath.startsWith("data:") || item.selfiePath.startsWith("http") || item.selfiePath.startsWith("blob:")
          ? item.selfiePath
          : null)
      : null;
    if (!photoUrl && item.selfiePath) {
      photoUrl = (await getSelfieLocally(item.selfiePath)) || (await getMediaLocally(item.selfiePath));
      const resolved = photoUrl;
      if (resolved) {
        setTablePhotoMap((prev) => ({ ...prev, [item.selfiePath!]: resolved }));
      }
    }
    setPreviewModalItem({ item, photoUrl });
  };

  return (
    <div className="attendance-checkin-container">
      {/* CARD 1: FORM INPUT PRESENSI GPS & SELFIE */}
      <article className="panel checkin-card-advanced">
        <div className="checkin-head-row">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <h2 className="panel-title">Presensi Harian GPS & Foto Selfie</h2>
              <span className="badge-pill-live">
                <span className="live-pulse-dot" /> SUPABASE LIVE
              </span>
            </div>
            <p className="panel-subtext">
              Presensi kehadiran realtime manpower lapangan dengan verifikasi kamera langsung, GPS satelit, dan penentuan status otomatis master.
            </p>
          </div>
        </div>

        {/* PERINGATAN & BLOKIR ABSEN SAAT HARI LIBUR / TANGGAL MERAH / OFF / SKD / CUTI */}
        {workDateBlock ? (
          <div className="holiday-block-banner" style={{ marginTop: 12 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <div>
              <strong>{workDateBlock.title}</strong>
              <p>{workDateBlock.detail}</p>
            </div>
          </div>
        ) : !hasCheckedInSelectedWorkDate ? (
          <div
            style={{
              marginTop: 12,
              padding: "10px 14px",
              borderRadius: 10,
              background: "#fffbeb",
              border: "1px solid #fde68a",
              color: "#92400e",
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 12.5,
            }}
          >
            <Clock size={17} style={{ flexShrink: 0, color: "#d97706" }} />
            <div>
              <strong>Reminder Belum Check-In ({workDate}):</strong>{" "}
              <span>
                Anda belum mencatat presensi pada tanggal kerja ini. Silakan ambil foto selfie
                {isLateNoteRequired ? ", isi alasan keterlambatan," : ""} lalu klik{" "}
                <strong>Simpan Presensi ke Supabase</strong>.
              </span>
            </div>
          </div>
        ) : null}

        {/* GRID DUA KOLOM: KIRI FORM INPUT, KANAN KAMERA & FOTO */}
        <div className="checkin-two-col-grid">
          {/* KOLOM KIRI: INPUT METADATA, WAKTU OTOMATIS, GPS, STATUS OTOMATIS */}
          <div className="checkin-form-fields-col">
            {/* 1. INFORMASI MANPOWER */}
            <div className="checkin-user-identity-mini">
              <div className="mini-user-avatar">{account.initials}</div>
              <div className="mini-user-details">
                <strong>{account.name}</strong>
                <span>
                  {account.role} • {account.division} • Kode: {account.code || account.id} • Area: {account.area}
                </span>
              </div>
            </div>

            {/* 2. TANGGAL & WAKTU (OTOMATIS & TERKUNCI) */}
            <div className="input-row-dual">
              <div className="input-group">
                <label>
                  <Calendar size={13} /> Tanggal Kerja (Work Date):
                </label>
                <input
                  type="date"
                  max={maxAllowedWorkDate}
                  value={workDate}
                  onChange={(e) => {
                    const picked = e.target.value;
                    if (!picked) return;
                    if (picked > maxAllowedWorkDate) {
                      onToast(
                        earlyCheckInInfo.crossesMidnight && picked === tomorrowStr
                          ? `Shift ${tomorrowStr} baru dibuka mulai pukul ${earlyCheckInInfo.openTimeStr} WIB malam ini.`
                          : `Tidak dapat memilih tanggal ${picked} karena masih akan datang (hari ini ${todayStr}).`
                      );
                      setWorkDate(picked);
                      return;
                    }
                    setWorkDate(picked);
                  }}
                  className="input-field"
                />
                {earlyCheckInInfo.isInNextDayWindow && workDate === tomorrowStr && (
                  <small className="text-blue" style={{ display: "block", marginTop: 4 }}>
                    Jendela shift lintas tengah malam aktif (buka sejak {earlyCheckInInfo.openTimeStr} WIB): absen malam ini otomatis tercatat pada Tanggal Kerja {tomorrowStr}.
                  </small>
                )}
              </div>

              {/* JAM CHECK-IN OTOMATIS TERKUNCI */}
              <div className="input-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label>
                    <Clock size={13} /> Jam Check-In (Otomatis):
                  </label>
                  <span className="badge-lock-indicator">
                    <Lock size={10} /> Terkunci
                  </span>
                </div>
                <div className="locked-time-display-box" title="Jam check-in dikunci realtime otomatis sesuai waktu server/perangkat">
                  <div className="locked-time-left">
                    <Clock size={15} className="text-blue" />
                    <strong className="locked-time-text">
                      {formatTimeFull(currentTime)} WIB
                    </strong>
                  </div>
                  <span className="locked-time-pill">
                    Live Realtime
                  </span>
                </div>
              </div>
            </div>

            {/* 3. KOORDINAT GPS (PRESISI TINGGI & SATELIT REALTIME) */}
            <div className="checkin-gps-card-box">
              <div className="gps-header-row">
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <MapPin size={15} className="text-blue" />
                  <strong>Koordinat Titik Lokasi GPS</strong>
                  {accuracyMeters !== null && (
                    <span
                      className={
                        accuracyMeters <= 20
                          ? "badge-accuracy-high"
                          : accuracyMeters <= 50
                          ? "badge-accuracy-medium"
                          : "badge-accuracy-low"
                      }
                      title={`Toleransi radius akurasi: ±${accuracyMeters} meter`}
                    >
                      ±{accuracyMeters}m {accuracyMeters <= 20 ? "Satelit Akurat" : "Toleransi"}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-gps-detect"
                  disabled={gpsLoading}
                  onClick={handleGetLiveGps}
                  title="Deteksi ulang lokasi koordinat presisi via GPS satelit perangkat"
                >
                  <Navigation size={13} className={gpsLoading ? "spin-icon" : ""} />
                  {gpsLoading ? "Mengunci Satelit..." : "Deteksi GPS Saya"}
                </button>
              </div>

              {/* Status info GPS */}
              <div className="gps-status-bar">
                <span className={`gps-dot-indicator ${accuracyMeters && accuracyMeters <= 25 ? "accurate" : ""}`} />
                <small>{gpsStatus}</small>
                <a
                  href={`https://www.google.com/maps?q=${latitude},${longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="maps-preview-external"
                  title="Buka titik koordinat langsung di Google Maps"
                >
                  <ExternalLink size={11} /> Buka di Maps
                </a>
              </div>

              {/* Alamat Fisik Terdeteksi Secara Nyata */}
              {detectedAddress && (
                <div className="gps-address-detected-box">
                  <MapPin size={13} className="text-blue" style={{ flexShrink: 0, marginTop: "2px" }} />
                  <small><strong>Lokasi Terdeteksi:</strong> {detectedAddress}</small>
                </div>
              )}

              {/* Pratinjau Peta Interaktif Langsung */}
              {showMapPreview && (
                <div className="gps-map-embed-container">
                  <iframe
                    title="Pratinjau Peta Google Maps"
                    src={`https://maps.google.com/maps?q=${latitude},${longitude}&hl=id&z=16&output=embed`}
                    className="gps-map-iframe"
                    loading="lazy"
                  />
                  <div className="gps-map-overlay-badge">
                    <MapPin size={12} style={{ color: "#ef4444" }} />
                    <span>Titik Pin: {latitude.toFixed(6)}, {longitude.toFixed(6)}</span>
                  </div>
                </div>
              )}

              {/* Tombol Kontrol Peta & Panduan */}
              <div style={{ display: "flex", gap: "6px", alignItems: "center", marginTop: "6px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-toggle-map"
                  onClick={() => setShowMapPreview(!showMapPreview)}
                  title="Tampilkan atau sembunyikan jendela peta langsung"
                >
                  <Map size={12} /> {showMapPreview ? "Sembunyikan Peta" : "Lihat Peta Langsung"}
                </button>

                <button
                  type="button"
                  className="btn-toggle-map"
                  style={{ color: "#0284c7", background: "#f0f9ff", borderColor: "#bae6fd" }}
                  onClick={() => setShowGpsHelp(!showGpsHelp)}
                  title="Klik untuk melihat cara mendapatkan titik koordinat dari Google Maps"
                >
                  <HelpCircle size={12} /> Cara Cocokkan di Google Maps
                </button>
              </div>

              {/* Panduan Bantuan Cara Cocokkan Titik di Google Maps */}
              {showGpsHelp && (
                <div className="gps-helper-banner">
                  <strong>Cara Mencocokkan Titik Lokasi Anda dengan Google Maps:</strong>
                  <ol style={{ margin: "4px 0 0", paddingLeft: "16px", display: "flex", flexDirection: "column", gap: "3px" }}>
                    <li>
                      Klik tombol <strong>"Buka di Maps"</strong> di atas atau buka Google Maps di browser/ponsel Anda.
                    </li>
                    <li>
                      <strong>Klik kanan</strong> (atau <strong>tekan & tahan</strong> di HP) persis di titik toko/kantor/rumah Anda hingga muncul Pin Merah.
                    </li>
                    <li>
                      Klik angka koordinat di paling atas (misal: <code>-7.765432, 110.378901</code>) untuk menyalin.
                    </li>
                    <li>
                      <strong>Paste langsung</strong> ke kolom Latitude di bawah. Kolom Longitude akan otomatis terisi dan peta di atas langsung bergeser ke titik tersebut!
                    </li>
                  </ol>
                  <small style={{ display: "block", marginTop: "5px", color: "#64748b" }}>
                    <em>Catatan: Di laptop/PC, browser mendeteksi IP Wi-Fi ISP sehingga radius toleransi bisa puluhan km. Di HP/ponsel dengan GPS aktif, satelit langsung mengunci radius 5–15 meter.</em>
                  </small>
                </div>
              )}

              {/* Input Lat & Long dengan Smart Paste */}
              <div className="input-row-dual" style={{ marginTop: "6px" }}>
                <div className="input-group" style={{ marginBottom: "0" }}>
                  <label style={{ fontSize: "10px" }}>Latitude (Lintang) / Paste "Lat, Lng":</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={latitude}
                    onChange={(e) => handleCoordsChange(e.target.value, true)}
                    placeholder="Contoh: -7.7575 atau paste format gabungan"
                    className="input-field-compact"
                  />
                </div>
                <div className="input-group" style={{ marginBottom: "0" }}>
                  <label style={{ fontSize: "10px" }}>Longitude (Bujur):</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={longitude}
                    onChange={(e) => handleCoordsChange(e.target.value, false)}
                    placeholder="Contoh: 110.3998"
                    className="input-field-compact"
                  />
                </div>
              </div>
            </div>

            {/* 4. STATUS KEHADIRAN (OTOMATIS SISTEM DARI MASTER RULES - TANPA PILIHAN MANUAL) */}
            <div className="input-group">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                <label style={{ margin: 0 }}>Status Kehadiran Manpower (Otomatis):</label>
                <span className="badge-rule-pill">
                  <ShieldCheck size={12} /> Aturan Master Level
                </span>
              </div>

              {/* CARD STATUS OTOMATIS */}
              <div className={`auto-status-card-box ${computedStatus.statusKey}`}>
                <div className="auto-status-top-row">
                  <div className="auto-status-badge-visual">
                    <span className="auto-status-glow-dot" />
                    <strong>{computedStatus.label}</strong>
                  </div>
                  <span className="auto-status-time-diff">
                    {computedStatus.diffMinutes <= 0
                      ? `Tepat Waktu (<= ${settings.workStartTime.slice(0, 5)})`
                      : `+${computedStatus.diffMinutes} menit dari jam ${settings.workStartTime.slice(0, 5)} WIB`}
                  </span>
                </div>

                <p className="auto-status-explanation">
                  {computedStatus.description}
                </p>

                <div className="auto-status-footer-rule">
                  <Info size={12} className="text-muted" />
                  <small>
                    <strong>Master Rule:</strong>{" "}
                    {settings.earlyCheckInMinutes > 0
                      ? `Buka ${earlyCheckInInfo.openDisplayLabel} (${formatEarlyWindowLabel(settings.earlyCheckInMinutes)}) • `
                      : ""}
                    Jam Masuk {settings.workStartTime.slice(0, 5)} WIB • Toleransi Safe &le; {settings.safeGraceMinutes} mnt • Alert &gt; {settings.alertThresholdMinutes} mnt • Warning &gt; {settings.warningThresholdMinutes} mnt.
                  </small>
                </div>
              </div>
            </div>

            {/* 5. CATATAN / KETERANGAN (WAJIB SAAT TERLAMBAT ALERT/WARNING) */}
            <div className="input-group">
              <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <span>
                  Catatan / Keterangan Kunjungan ({account.role}):
                </span>
                {isLateNoteRequired && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: "#be123c",
                      background: "#fff1f2",
                      border: "1px solid #fecdd3",
                      padding: "2px 8px",
                      borderRadius: 999,
                    }}
                  >
                    Wajib diisi (Alasan Keterlambatan)
                  </span>
                )}
              </label>
              <textarea
                ref={notesTextareaRef}
                rows={2}
                placeholder={
                  isLateNoteRequired
                    ? "Wajib jelaskan alasan keterlambatan (contoh: macet di jalan / kendala kendaraan / koordinasi toko)..."
                    : roleNotesPlaceholder
                }
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="input-field"
                style={
                  isLateNoteRequired && notes.trim().length < 3
                    ? { borderColor: "#f43f5e", background: "#fffbfb" }
                    : undefined
                }
              />
              {isLateNoteRequired && notes.trim().length < 3 && (
                <small style={{ color: "#be123c", fontSize: 11.5, marginTop: 3, display: "block" }}>
                  Status saat ini <strong>{computedStatus.label}</strong>. Mohon isi alasan keterlambatan minimal 3 karakter sebelum menyimpan presensi.
                </small>
              )}
            </div>
          </div>

          {/* KOLOM KANAN: KAMERA REALTIME (TANPA UPLOAD FILE) */}
          <div className="checkin-camera-col">
            <div className="camera-widget-card">
              <div className="camera-widget-header">
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Camera size={16} className="text-blue" />
                  <strong>Foto Selfie Manpower</strong>
                </div>
                <span className="badge-r2-pill" title="Disimpan secara realtime di IndexedDB browser lokal & Cloudflare R2 Ready">
                  <ShieldCheck size={12} /> Realtime Camera Only
                </span>
              </div>

              {/* VIEWPORT KAMERA / PREVIEW FOTO */}
              <div className="camera-viewport-frame">
                {cameraActive ? (
                  <div className="video-stream-box">
                    <video
                      ref={attachVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="live-camera-video"
                    />
                    <div className="face-guide-oval">
                      <span>Posisikan Wajah</span>
                    </div>
                  </div>
                ) : selfieDataUrl ? (
                  <div
                    className="selfie-preview-box"
                    onClick={handlePreviewCurrentSelfie}
                    style={{ cursor: "pointer" }}
                    title="Klik untuk melihat foto ukuran penuh"
                  >
                    <img src={selfieDataUrl} alt="Foto Selfie Presensi" className="selfie-preview-img" />
                    <div className="selfie-click-to-view-hint">
                      <Eye size={12} /> Klik untuk Lihat Foto Penuh
                    </div>
                    <div className="selfie-meta-overlay">
                      <span>{account.name}</span>
                      <small>
                        {formatTimeStr(currentTime)} WIB • GPS Terverifikasi
                      </small>
                    </div>
                  </div>
                ) : (
                  <div className="camera-empty-placeholder">
                    <div className="camera-icon-circle">
                      <Camera size={32} />
                    </div>
                    <strong>Foto Selfie / Unggah Lapangan</strong>
                    <p>Buka kamera untuk selfie langsung atau unggah foto bukti kunjungan lapangan.</p>
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="camera-error-banner">
                  <AlertTriangle size={14} />
                  <span>{cameraError}</span>
                </div>
              )}

              {/* KONTROL KAMERA & UPLOAD FOTO */}
              <div className="camera-actions-row">
                {cameraActive ? (
                  <>
                    <button type="button" className="btn-camera-capture" onClick={capturePhoto}>
                      <Camera size={16} /> Ambil Foto (Capture)
                    </button>
                    <button type="button" className="btn-camera-stop" onClick={stopCamera}>
                      <VideoOff size={15} /> Batal
                    </button>
                  </>
                ) : selfieDataUrl ? (
                  <>
                    <button
                      type="button"
                      className="btn-camera-view-current"
                      onClick={handlePreviewCurrentSelfie}
                      title="Lihat foto selfie dalam ukuran penuh"
                    >
                      <Eye size={15} /> Lihat Foto
                    </button>
                    <button
                      type="button"
                      className="btn-camera-start"
                      onClick={startCamera}
                      title="Buka kembali kamera untuk mengambil ulang foto"
                    >
                      <RefreshCw size={15} /> Ambil Ulang
                    </button>
                    <button
                      type="button"
                      className="btn-camera-upload"
                      onClick={() => fileInputRef.current?.click()}
                      title="Unggah dari file / galeri"
                    >
                      <Upload size={15} /> Ganti File
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn-camera-start" onClick={startCamera}>
                      <Video size={15} /> Buka Kamera
                    </button>
                    <button
                      type="button"
                      className="btn-camera-upload"
                      onClick={() => fileInputRef.current?.click()}
                      title="Pilih foto dari galeri atau berkas perangkat"
                    >
                      <Upload size={15} /> Upload Foto
                    </button>
                  </>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={handleFileUpload}
                />
              </div>

              {/* INFO PENYIMPANAN FOTO */}
              <div className="r2-storage-info-box">
                <small>
                  <strong>Verifikasi Foto Lapangan:</strong> Foto otomatis diberi watermark identitas manpower, jam realtime, dan koordinat satelit GPS untuk menjamin keaslian data.
                </small>
              </div>
            </div>

            {/* TOMBOL SIMPAN KE SUPABASE */}
            <div className="submit-section-box">
              <button
                type="button"
                className="btn-save-attendance-full"
                disabled={submitting || Boolean(workDateBlock)}
                onClick={handleSaveAttendance}
                title={workDateBlock ? workDateBlock.detail : undefined}
              >
                {submitting ? (
                  <>
                    <RefreshCw size={18} className="spin-icon" />
                    Menyimpan ke Supabase...
                  </>
                ) : workDateBlock ? (
                  <>
                    <AlertTriangle size={18} />
                    Tidak Bisa Absen ({workDateBlock.shortTag})
                  </>
                ) : (
                  <>
                    <Save size={18} />
                    Simpan Presensi ke Supabase
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </article>

      {/* CARD 2: TABEL DATA PRESENSI DI SUPABASE */}
      <article className="panel attendance-live-table-panel" style={{ marginTop: "24px" }}>
        <div className="panel-top-row" style={{ flexWrap: "wrap", gap: "12px" }}>
          <div>
            <h2 className="panel-title">
              {scopeFilter === "MY"
                ? `Data Presensi Saya (${rangeLabelText})`
                : isFcOrAdmin
                ? `Data Presensi Divisi ${activeDivisions.join(", ")} (${rangeLabelText})`
                : `Data Presensi Divisi ${account.role} (${rangeLabelText})`}
            </h2>
            <p className="panel-subtext">
              {scopeFilter === "MY"
                ? `Daftar riwayat check-in kehadiran ${account.name} yang tersinkronisasi realtime dengan database Supabase.`
                : isFcOrAdmin
                ? `Monitoring presensi divisi ${activeDivisions.join(", ")} (default FC; klik chip divisi lain untuk filter multiple). Data presensi bersifat permanen dan tidak dapat dihapus.`
                : `Daftar riwayat presensi seluruh karyawan divisi ${account.role}. Data presensi bersifat permanen dan tidak dapat dihapus.`}
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <div className="role-tabs-segmented" style={{ margin: 0 }}>
              <button
                type="button"
                className={scopeFilter === "DIV" ? "active" : ""}
                onClick={() => setScopeFilter("DIV")}
              >
                {isFcOrAdmin
                  ? `Divisi Terpilih (${divisionAttendanceList.length})`
                  : `Divisi ${account.role} (${divisionAttendanceList.length})`}
              </button>
              <button
                type="button"
                className={scopeFilter === "MY" ? "active" : ""}
                onClick={() => setScopeFilter("MY")}
              >
                Presensi Saya ({myAttendanceList.length})
              </button>
            </div>

            <span className="count-pill">
              {displayedList.length} Check-In Terdata
            </span>
            <button
              type="button"
              className="btn-soft-action"
              style={{ fontSize: "11px", padding: "6px 12px", gap: "6px" }}
              onClick={async () => {
                await Promise.all([onRefresh(), loadRangeAttendance()]);
                onToast("Data presensi Supabase berhasil di-refresh!");
              }}
            >
              <RefreshCw size={13} className={loadingRangeList ? "spin-icon" : ""} /> Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar: Rentang Tanggal (semua role) + Dropdown Search Nama Karyawan (khusus FC & Administrator) */}
        <div className="attendance-filter-toolbar">
          <div className="att-filter-group">
            <label htmlFor="att-start-date">Dari Tanggal</label>
            <input
              id="att-start-date"
              type="date"
              className="select-pill-compact"
              value={filterStartDate}
              onChange={(e) => {
                const next = e.target.value;
                setFilterStartDate(next);
                if (filterEndDate < next) setFilterEndDate(next);
              }}
            />
          </div>

          <div className="att-filter-group">
            <label htmlFor="att-end-date">Sampai Tanggal</label>
            <input
              id="att-end-date"
              type="date"
              className="select-pill-compact"
              value={filterEndDate}
              min={filterStartDate}
              onChange={(e) => setFilterEndDate(e.target.value)}
            />
          </div>

          {scopeFilter === "DIV" && (
            <>
              <div className="att-filter-group" style={{ minWidth: 195 }}>
                <label htmlFor="att-area-filter">Area</label>
                <SearchableSelect
                  id="att-area-filter"
                  compact
                  clearable
                  icon={<MapPin size={13} />}
                  value={areaFilter}
                  onChange={(val) => {
                    setAreaFilter(val);
                    setSelectedEmployee("ALL");
                  }}
                  placeholder="Cari area..."
                  options={[
                    { value: "ALL", label: "Semua Area" },
                    ...areaFilterOptions.map((a) => ({ value: a, label: a })),
                  ]}
                />
              </div>

              <div className="att-filter-group att-filter-employee">
                <label>Nama Karyawan</label>
                <SearchableEmployeeSelect
                  options={employeeOptions}
                  value={selectedEmployee}
                  onChange={setSelectedEmployee}
                  placeholder="Ketik nama / area / kode karyawan..."
                  allLabel={
                    isFcOrAdmin
                      ? `Semua (${activeDivisions.join(", ")})`
                      : `Semua Divisi ${account.role}`
                  }
                />
              </div>
            </>
          )}

          <div className="att-filter-quick-btns">
            <button
              type="button"
              className="quick-off-pill"
              onClick={() => {
                setFilterStartDate(todayStr);
                setFilterEndDate(todayStr);
              }}
            >
              Hari Ini
            </button>
            <button
              type="button"
              className="quick-off-pill"
              onClick={() => {
                const d = new Date();
                d.setDate(d.getDate() - 6);
                setFilterStartDate(d.toISOString().split("T")[0]);
                setFilterEndDate(todayStr);
              }}
            >
              7 Hari
            </button>
            <button
              type="button"
              className="quick-off-pill"
              onClick={() => {
                const now = new Date();
                const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
                setFilterStartDate(first);
                setFilterEndDate(todayStr);
              }}
            >
              Bulan Ini
            </button>
            {(selectedEmployee !== "ALL" || areaFilter !== "ALL") && (
              <button
                type="button"
                className="quick-off-pill reset"
                onClick={() => {
                  setAreaFilter("ALL");
                  setSelectedEmployee("ALL");
                }}
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        {/* Multi-select Division Filter Chips (FC default FC, bisa klik tambah MD/MDPS/Salesman; non-FC terkunci ke divisinya) */}
        {scopeFilter === "DIV" && (
          <div style={{ marginBottom: 14, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            {isFcOrAdmin ? (
              <div className="multi-div-filter-wrap">
                <span className="multi-div-label">Divisi (bisa pilih lebih dari 1):</span>
                {(["FC", "MD", "MDPS", "Salesman"] as OperationalRole[]).map((div) => {
                  const active = selectedDivisions.includes(div);
                  return (
                    <button
                      key={div}
                      type="button"
                      className={`multi-div-chip ${active ? "active" : ""}`}
                      onClick={() => toggleDivision(div)}
                      aria-pressed={active}
                    >
                      <span className="multi-div-check">{active ? "✓" : "+"}</span>
                      <span>{div}</span>
                      <small>{divisionCounts[div] || 0}</small>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="multi-div-chip all-btn"
                  onClick={selectAllDivisions}
                >
                  Pilih Semua
                </button>
              </div>
            ) : (
              <span className="multi-div-locked-badge">
                Divisi Anda: <strong>{account.role}</strong> ({divisionAttendanceList.length} presensi pada rentang ini)
              </span>
            )}
          </div>
        )}

        <div className="table-scroll">
          <table className="attendance-styled-table">
            <thead>
              <tr>
                <th style={{ width: "65px", textAlign: "center" }}>Foto Selfie</th>
                <th>Nama Manpower</th>
                <th>Role &amp; Divisi</th>
                <th>Area</th>
                <th>Tanggal &amp; Jam</th>
                <th>Titik Lokasi GPS</th>
                <th>Status</th>
                <th>Catatan</th>
                <th style={{ textAlign: "center", width: "120px" }}>Aksi CRUD</th>
              </tr>
            </thead>
            <tbody>
              {displayedList.length === 0 ? (
                <tr>
                  <td colSpan={9} className="empty-table-cell">
                    <div className="empty-attendance-box">
                      <Clock size={28} className="text-muted" />
                      <p>
                        {scopeFilter === "MY"
                          ? `Anda (${account.name}) belum memiliki data presensi pada rentang ${rangeLabelText} di database Supabase.`
                          : `Belum ada data presensi untuk divisi ${activeDivisions.join(", ")} pada rentang ${rangeLabelText}${
                              selectedEmployee !== "ALL" ? ` untuk karyawan terpilih` : ""
                            }.`}
                      </p>
                      <small>Gunakan form di atas lalu klik "Simpan Presensi ke Supabase".</small>
                    </div>
                  </td>
                </tr>
              ) : (
                displayedList.map((r, idx) => {
                  const photoUrl = r.selfiePath
                    ? tablePhotoMap[r.selfiePath] ||
                      (r.selfiePath.startsWith("data:") || r.selfiePath.startsWith("http") || r.selfiePath.startsWith("blob:")
                        ? r.selfiePath
                        : null)
                    : null;
                  const isPdfAttachment = Boolean(photoUrl && photoUrl.startsWith("data:application/pdf"));
                  const isAdj = isAdjustmentAttendanceRecord(r);
                  const isSuperseded = isSupersededByAdjustment(r, rangeAttendanceList);

                  return (
                    <tr
                      key={r.id || `${r.name}-${r.checkIn}-${idx}`}
                      className={isSuperseded ? "attendance-row-superseded" : undefined}
                    >
                      {/* 1. THUMBNAIL FOTO SELFIE / BUKTI PDF */}
                      <td style={{ textAlign: "center" }}>
                        {photoUrl && isPdfAttachment ? (
                          <button
                            type="button"
                            className="thumbnail-photo-btn pdf-thumb"
                            title="Lampiran PDF Adjustment — Klik untuk lihat"
                            onClick={() => handleOpenPhotoPreview(r)}
                          >
                            <FileText size={16} />
                          </button>
                        ) : photoUrl ? (
                          <button
                            type="button"
                            className="thumbnail-photo-btn"
                            title="Klik untuk melihat foto selfie ukuran penuh"
                            onClick={() => handleOpenPhotoPreview(r)}
                          >
                            <img src={photoUrl} alt="Selfie" className="thumbnail-selfie-img" />
                          </button>
                        ) : r.selfiePath ? (
                          <button
                            type="button"
                            className="thumbnail-photo-btn empty"
                            title="Foto di storage lokal: klik untuk cek"
                            onClick={() => handleOpenPhotoPreview(r)}
                          >
                            <ImageIcon size={16} />
                          </button>
                        ) : (
                          <div className="no-photo-badge" title="Tanpa foto selfie">
                            <User size={14} />
                          </div>
                        )}
                      </td>

                      {/* 2. NAMA & USER CODE */}
                      <td>
                        <strong>{r.name}</strong>
                        {r.userCode && <small className="code-sub-badge">{r.userCode}</small>}
                      </td>

                      {/* 3. ROLE & DIVISI */}
                      <td>
                        <span className="role-tag-pill">{r.role}</span>
                        {r.divisionCode && <small style={{ marginLeft: "4px", color: "#64748b" }}>({r.divisionCode})</small>}
                      </td>

                      {/* 4. AREA */}
                      <td>{r.area}</td>

                      {/* 5. TANGGAL & JAM CHECK-IN */}
                      <td>
                        <strong>{r.checkInFull || r.checkIn} WIB</strong>
                        <small style={{ color: "#64748b", display: "block", fontSize: "10.5px" }}>
                          {r.workDate || workDate}
                        </small>
                      </td>

                      {/* 6. LOKASI GPS */}
                      <td>
                        {r.latitude != null && r.longitude != null ? (
                          <a
                            href={`https://www.google.com/maps?q=${r.latitude},${r.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="gps-table-link"
                          >
                            <MapPin size={12} className="text-blue" />
                            <span>
                              {r.latitude.toFixed(4)}, {r.longitude.toFixed(4)}
                            </span>
                            <ExternalLink size={10} />
                          </a>
                        ) : (
                          <span className="muted-text">—</span>
                        )}
                      </td>

                      {/* 7. STATUS OTOMATIS */}
                      <td>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                          <span className={`status-badge-custom ${r.rawStatus || "great"}`}>
                            {r.status}
                          </span>
                          {isAdj && <span className="adj-badge-pill active">Adjustment</span>}
                          {isSuperseded && <span className="adj-badge-pill superseded">Terkoreksi</span>}
                        </div>
                      </td>

                      {/* 8. CATATAN */}
                      <td className="table-notes-cell" title={r.note}>
                        {r.note || "—"}
                      </td>

                      {/* 9. AKSI CRUD */}
                      <td>
                        <div className="table-actions-flex">
                          {photoUrl && (
                            <button
                              type="button"
                              className="btn-table-action"
                              title="Lihat Foto Selfie Penuh"
                              onClick={() => handleOpenPhotoPreview(r)}
                            >
                              <Eye size={12} />
                            </button>
                          )}
                          {(isCurrentUserRecord(r) || isFcOrAdmin) && (
                            <button
                              type="button"
                              className="btn-table-action"
                              title="Edit Catatan (UPDATE di Supabase)"
                              onClick={() => handleQuickEdit(r)}
                            >
                              <Edit2 size={12} />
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

        {/* TAMPILAN KARTU PRESENSI KHUSUS SMARTPHONE (MOBILE-FRIENDLY CARDS) */}
        <div className="attendance-mobile-cards-list">
          {displayedList.length === 0 ? (
            <div className="empty-attendance-box">
              <Clock size={28} className="text-muted" />
              <p>
                {scopeFilter === "MY"
                  ? `Anda (${account.name}) belum memiliki data presensi pada rentang ${rangeLabelText} di database Supabase.`
                  : `Belum ada data presensi untuk divisi ${activeDivisions.join(", ")} pada rentang ${rangeLabelText} di database Supabase.`}
              </p>
              <small>Gunakan form di atas lalu klik "Simpan Presensi ke Supabase".</small>
            </div>
          ) : (
            displayedList.map((r, idx) => {
              const photoUrl = r.selfiePath
                ? tablePhotoMap[r.selfiePath] ||
                  (r.selfiePath.startsWith("data:") || r.selfiePath.startsWith("http") || r.selfiePath.startsWith("blob:")
                    ? r.selfiePath
                    : null)
                : null;
              const canManage = isCurrentUserRecord(r) || isFcOrAdmin;
              const isPdfAttachment = Boolean(photoUrl && photoUrl.startsWith("data:application/pdf"));
              const isAdj = isAdjustmentAttendanceRecord(r);
              const isSuperseded = isSupersededByAdjustment(r, rangeAttendanceList);

              return (
                <article
                  className={`mobile-attendance-card ${isSuperseded ? "superseded" : ""}`}
                  key={r.id || `${r.name}-${r.checkIn}-${idx}`}
                >
                  <div className="mobile-card-top-row">
                    <div className="mobile-card-user-info">
                      {photoUrl && isPdfAttachment ? (
                        <button
                          type="button"
                          className="thumbnail-photo-btn pdf-thumb"
                          onClick={() => handleOpenPhotoPreview(r)}
                          title="Lihat lampiran PDF"
                        >
                          <FileText size={16} />
                        </button>
                      ) : photoUrl ? (
                        <button
                          type="button"
                          className="mobile-avatar-thumbnail-btn"
                          onClick={() => handleOpenPhotoPreview(r)}
                          title="Klik untuk melihat foto selfie penuh"
                        >
                          <img src={photoUrl} alt="Selfie" className="mobile-avatar-selfie-img" />
                        </button>
                      ) : (
                        <div className="avatar-circle mini">
                          {r.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="mobile-card-name-block">
                        <strong>{r.name}</strong>
                        <span className="mobile-card-sub-info">
                          {r.role} • {r.area} {r.userCode ? `• ${r.userCode}` : ""}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                      <span className={`status-badge-custom ${r.rawStatus || "great"}`}>
                        {r.status}
                      </span>
                      {isAdj && <span className="adj-badge-pill active">Adjustment</span>}
                      {isSuperseded && <span className="adj-badge-pill superseded">Terkoreksi</span>}
                    </div>
                  </div>

                  <div className="mobile-card-details-grid">
                    <div className="mobile-detail-item">
                      <Clock size={12} className="text-muted" />
                      <span>
                        <strong>{r.workDate || workDate}</strong> • <strong>{r.checkInFull || r.checkIn} WIB</strong>
                      </span>
                    </div>
                    {r.latitude != null && r.longitude != null && (
                      <a
                        href={`https://www.google.com/maps?q=${r.latitude},${r.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mobile-detail-item link"
                      >
                        <MapPin size={12} className="text-blue" />
                        <span>GPS: <strong>{r.latitude.toFixed(4)}, {r.longitude.toFixed(4)}</strong></span>
                        <ExternalLink size={10} />
                      </a>
                    )}
                  </div>

                  {r.note && (
                    <div className="mobile-card-note-box">
                      <small><strong>Catatan:</strong> {r.note}</small>
                    </div>
                  )}

                  <div className="mobile-card-actions-row">
                    {photoUrl && (
                      <button
                        type="button"
                        className="btn-mobile-card-action view"
                        onClick={() => handleOpenPhotoPreview(r)}
                      >
                        <Eye size={13} /> Foto Selfie
                      </button>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        className="btn-mobile-card-action edit"
                        onClick={() => handleQuickEdit(r)}
                      >
                        <Edit2 size={13} /> Ubah Catatan
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </article>

      {/* MODAL POPUP PREVIEW FOTO SELFIE LENGKAP */}
      {previewModalItem && (
        <div className="modal-backdrop" onClick={() => setPreviewModalItem(null)}>
          <div className="modal-card modal-selfie-preview" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <Camera size={18} className="text-blue" />
                <h3>Verifikasi Foto Selfie Presensi</h3>
              </div>
              <button
                type="button"
                className="btn-icon-tiny"
                onClick={() => setPreviewModalItem(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="selfie-modal-content">
              {previewModalItem.photoUrl &&
              previewModalItem.photoUrl.startsWith("data:application/pdf") ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <iframe
                    title={`Lampiran PDF ${previewModalItem.item.name}`}
                    src={previewModalItem.photoUrl}
                    style={{
                      width: "100%",
                      height: "52vh",
                      border: "1px solid #e2e8f0",
                      borderRadius: 10,
                      background: "#f8fafc",
                    }}
                  />
                  <div>
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() =>
                        downloadDataUrlFile(
                          previewModalItem.photoUrl!,
                          `Lampiran_${previewModalItem.item.name.replace(/\s+/g, "_")}_${previewModalItem.item.workDate || todayStr}.pdf`
                        )
                      }
                    >
                      <Download size={14} /> Unduh File PDF Lampiran
                    </button>
                  </div>
                </div>
              ) : previewModalItem.photoUrl ? (
                <div className="modal-photo-wrapper">
                  <img
                    src={previewModalItem.photoUrl}
                    alt={`Selfie ${previewModalItem.item.name}`}
                    className="modal-photo-full"
                  />
                  <div className="modal-photo-watermark-overlay">
                    <strong>{previewModalItem.item.name} ({previewModalItem.item.role})</strong>
                    <span>
                      {previewModalItem.item.workDate || todayStr} • {previewModalItem.item.checkInFull || previewModalItem.item.checkIn} WIB • Status: {previewModalItem.item.status}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="modal-photo-empty-box">
                  <ImageIcon size={48} className="text-muted" />
                  <p>Foto disimpan di local storage perangkat pengirim dengan path:</p>
                  <code>{previewModalItem.item.selfiePath}</code>
                  <small style={{ marginTop: "8px", color: "#64748b" }}>
                    Saat binding Cloudflare R2 diaktifkan, foto akan otomatis disinkronkan ke cloud CDN bucket.
                  </small>
                </div>
              )}

              {/* Rincian Check-In */}
              <div className="modal-attendance-details-grid">
                <div>
                  <span>Nama Manpower:</span>
                  <strong>{previewModalItem.item.name}</strong>
                </div>
                <div>
                  <span>Role & Divisi:</span>
                  <strong>{previewModalItem.item.role} ({previewModalItem.item.divisionCode || "FC"})</strong>
                </div>
                <div>
                  <span>Waktu Check-In:</span>
                  <strong>{previewModalItem.item.checkIn} WIB</strong>
                </div>
                <div>
                  <span>Status:</span>
                  <strong>{previewModalItem.item.status}</strong>
                </div>
                <div>
                  <span>Wilayah Area:</span>
                  <strong>{previewModalItem.item.area}</strong>
                </div>
                <div>
                  <span>Titik GPS:</span>
                  <strong>
                    {previewModalItem.item.latitude != null
                      ? `${previewModalItem.item.latitude.toFixed(4)}, ${previewModalItem.item.longitude?.toFixed(4)}`
                      : "—"}
                  </strong>
                </div>
                <div style={{ gridColumn: "span 2" }}>
                  <span>Catatan:</span>
                  <p style={{ margin: "2px 0 0", fontSize: "12px", color: "#334155" }}>
                    {previewModalItem.item.note || "Tidak ada catatan."}
                  </p>
                </div>
              </div>
            </div>

            <div className="modal-foot">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPreviewModalItem(null)}
              >
                Tutup Pratinjau
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
