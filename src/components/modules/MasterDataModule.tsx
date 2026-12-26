import {
  Building2,
  Calendar,
  CalendarDays,
  Check,
  CreditCard,
  Edit2,
  MapPin,
  PackageSearch,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchAllAccounts } from "../../lib/authService";
import {
  buildMonthCalendarWeeks,
  DEFAULT_WEEKLY_OFF_DAYS,
  deleteCityTsMapping,
  deleteHoliday,
  deleteMasterSku,
  deleteWeeklyOffSchedule,
  fetchAllWeeklyOffSchedules,
  fetchCityTsMappings,
  fetchHolidays,
  fetchMasterSkus,
  getAreaOptions,
  normalizeUserOffKey,
  resolveUserOffDatesForMonth,
  saveCityTsMapping,
  saveHoliday,
  saveMasterSku,
  saveWeeklyOffSchedule,
} from "../../lib/masterDataService";
import {
  DEFAULT_LETTERHEAD_CONFIG,
  deleteRefundBankAccount,
  deleteUserSignature,
  fetchLetterheadConfig,
  fetchRefundBankAccounts,
  fetchUserSignatures,
  saveLetterheadConfig,
  saveRefundBankAccount,
  setDefaultRefundBankAccount,
  uploadAndSaveUserSignature,
  uploadLetterheadLogo,
  type CompanyLetterheadConfig,
  type RefundBankAccount,
  type UserSignatureRecord,
} from "../../lib/orgConfigService";
import type {
  CityTsMapping,
  DemoAccount,
  HolidayItem,
  SkuItem,
  WeeklyOffDivision,
  WeeklyOffSchedule,
} from "../../types";
import { appAlert, appConfirm } from "../AppDialog";
import { SearchableSelect } from "../SearchableSelect";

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

const MONTH_FULL_ID = [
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

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function MasterDataModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const [tab, setTab] = useState<
    "sku" | "holiday" | "city-ts" | "banks" | "signatures" | "letterhead"
  >("sku");
  const [skus, setSkus] = useState<SkuItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [mappings, setMappings] = useState<CityTsMapping[]>([]);
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [weeklyOffMap, setWeeklyOffMap] = useState<Record<string, WeeklyOffSchedule>>({});
  const [skuSearch, setSkuSearch] = useState("");

  // State Rekening Refund FC (Form Tambah + Modal Edit terpisah)
  const [refundBanks, setRefundBanks] = useState<RefundBankAccount[]>([]);
  const [bankName, setBankName] = useState("");
  const [bankNumber, setBankNumber] = useState("");
  const [bankHolder, setBankHolder] = useState("");
  const [bankNotes, setBankNotes] = useState("");
  const [bankIsDefault, setBankIsDefault] = useState(false);
  const [editBankModal, setEditBankModal] = useState<RefundBankAccount | null>(null);
  const [editBankName, setEditBankName] = useState("");
  const [editBankNumber, setEditBankNumber] = useState("");
  const [editBankHolder, setEditBankHolder] = useState("");
  const [editBankNotes, setEditBankNotes] = useState("");
  const [editBankIsDefault, setEditBankIsDefault] = useState(false);

  // State Tanda Tangan (TTD) per User
  const [userSignatures, setUserSignatures] = useState<UserSignatureRecord[]>([]);
  const [sigTargetUserId, setSigTargetUserId] = useState<string>("");
  const [sigSearch, setSigSearch] = useState<string>("");
  const [uploadingSig, setUploadingSig] = useState(false);

  // State Kop Surat Formal Perusahaan
  const [letterhead, setLetterhead] = useState<CompanyLetterheadConfig>(DEFAULT_LETTERHEAD_CONFIG);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [savingLetterhead, setSavingLetterhead] = useState(false);

  // Per-person Weekly Off state (menyimpan ISO date YYYY-MM-DD agar lintas bulan tersinkron)
  const [selectedOffMonth, setSelectedOffMonth] = useState<string>(() => getCurrentYearMonth());
  const [offRoleFilter, setOffRoleFilter] = useState<string>("ALL");
  const [offPersonSearch, setOffPersonSearch] = useState<string>("");
  const [bulkOffScope, setBulkOffScope] = useState<"ALL" | "FILTERED">("ALL");
  const [bulkOffSelectedIsos, setBulkOffSelectedIsos] = useState<string[]>([]);
  const [bulkOffCalendarOpen, setBulkOffCalendarOpen] = useState(false);
  const [draftOffByUser, setDraftOffByUser] = useState<Record<string, string[]>>({});
  const [savingWeeklyOff, setSavingWeeklyOff] = useState(false);

  // Add / Edit SKU Modal
  const [skuModal, setSkuModal] = useState(false);
  const [editingSkuId, setEditingSkuId] = useState<string | null>(null);
  const [skuBarcode, setSkuBarcode] = useState("");
  const [skuName, setSkuName] = useState("");

  // Add / Edit Holiday Form
  const [editingHolidayId, setEditingHolidayId] = useState<string | null>(null);
  const [holDate, setHolDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [holName, setHolName] = useState("");
  const [holScope, setHolScope] = useState<"Nasional" | "Area">("Nasional");
  const [holArea, setHolArea] = useState("Surabaya");

  // Add / Edit City -> TS Mapping Form
  const [editingMappingId, setEditingMappingId] = useState<string | null>(null);
  const [mapCity, setMapCity] = useState("");
  const [mapTsCode, setMapTsCode] = useState("TS1");
  const [mapTsName, setMapTsName] = useState("TS Surabaya & Sekitar (TS1)");

  const loadData = useCallback(async () => {
    const [s, h, m, w, accs, banks, sigs, lh] = await Promise.all([
      fetchMasterSkus(),
      fetchHolidays(),
      fetchCityTsMappings(),
      fetchAllWeeklyOffSchedules(),
      fetchAllAccounts(),
      fetchRefundBankAccounts(),
      fetchUserSignatures(),
      fetchLetterheadConfig(),
    ]);
    setSkus(s);
    setHolidays(h);
    setMappings(m);
    setWeeklyOffMap(w);
    setAccounts(accs);
    setRefundBanks(banks);
    setUserSignatures(sigs);
    setLetterhead(lh);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const operationalPeople = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.level !== "master" &&
          ["FC", "MD", "MDPS", "Salesman"].includes(a.role)
      ),
    [accounts]
  );

  const areaOptions = useMemo(
    () =>
      getAreaOptions([
        holArea,
        ...mappings.map((m) => m.city),
        ...accounts.map((a) => a.area),
      ]),
    [holArea, mappings, accounts]
  );

  const monthMeta = useMemo(() => {
    const [yStr, mStr] = selectedOffMonth.split("-");
    const year = Number(yStr) || new Date().getFullYear();
    const monthIndex = Math.max(0, Math.min(11, (Number(mStr) || 1) - 1));
    const daysCount = new Date(year, monthIndex + 1, 0).getDate();
    return {
      year,
      monthIndex,
      daysCount,
      shortMonth: MONTH_SHORT_ID[monthIndex],
      fullMonth: MONTH_FULL_ID[monthIndex],
    };
  }, [selectedOffMonth]);

  const calendarWeeks = useMemo(
    () => buildMonthCalendarWeeks(selectedOffMonth),
    [selectedOffMonth]
  );

  // Semua hari yang tampil di kalender minggu penuh (termasuk sambungan bulan sebelum/sesudahnya)
  const allVisibleDays = useMemo(
    () => calendarWeeks.flatMap((w) => w.days),
    [calendarWeeks]
  );

  // Sinkronkan draft per orang saat bulan/data berubah (termasuk tanggal sambungan bulan sebelum/sesudah)
  useEffect(() => {
    const nextDraft: Record<string, string[]> = {};
    operationalPeople.forEach((person) => {
      const key = normalizeUserOffKey(person);
      const selectedIsos = new Set<string>();

      // Kelompokkan hari yang tampil berdasarkan yearMonth-nya masing-masing
      const ymList = Array.from(new Set(allVisibleDays.map((d) => d.yearMonth)));
      ymList.forEach((ym) => {
        const schedule = weeklyOffMap[ym] || null;
        const [yStr, mStr] = ym.split("-");
        const y = Number(yStr);
        const mIdx = Number(mStr) - 1;
        const dCount = new Date(y, mIdx + 1, 0).getDate();
        const offSet = resolveUserOffDatesForMonth(schedule, person, y, mIdx, dCount);

        allVisibleDays
          .filter((d) => d.yearMonth === ym && offSet.has(d.day))
          .forEach((d) => selectedIsos.add(d.iso));
      });

      nextDraft[key] = Array.from(selectedIsos).sort();
    });
    setDraftOffByUser(nextDraft);
  }, [selectedOffMonth, weeklyOffMap, operationalPeople, allVisibleDays]);

  const filteredPeople = useMemo(() => {
    const q = offPersonSearch.trim().toLowerCase();
    return operationalPeople.filter((p) => {
      const okRole = offRoleFilter === "ALL" || p.role === offRoleFilter;
      const okSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.area || "").toLowerCase().includes(q) ||
        (p.username || "").toLowerCase().includes(q);
      return okRole && okSearch;
    });
  }, [operationalPeople, offRoleFilter, offPersonSearch]);

  const togglePersonOffDate = (userKey: string, isoDate: string) => {
    setDraftOffByUser((prev) => {
      const cur = prev[userKey] || [];
      const exists = cur.includes(isoDate);
      const next = exists
        ? cur.filter((d) => d !== isoDate)
        : [...cur, isoDate].sort();
      return { ...prev, [userKey]: next };
    });
  };

  const applyWeekdayToPerson = (userKey: string, weekday: number) => {
    const matchingIsos = allVisibleDays
      .filter((d) => d.weekday === weekday)
      .map((d) => d.iso);
    setDraftOffByUser((prev) => ({
      ...prev,
      [userKey]: Array.from(new Set(matchingIsos)).sort(),
    }));
  };

  const clearPersonOffDates = (userKey: string) => {
    setDraftOffByUser((prev) => ({
      ...prev,
      [userKey]: [],
    }));
  };

  const bulkTargetPeople = useMemo(
    () => (bulkOffScope === "FILTERED" ? filteredPeople : operationalPeople),
    [bulkOffScope, filteredPeople, operationalPeople]
  );

  const toggleBulkOffDate = (isoDate: string) => {
    setBulkOffSelectedIsos((prev) =>
      prev.includes(isoDate) ? prev.filter((d) => d !== isoDate) : [...prev, isoDate].sort()
    );
  };

  const applyWeekdayToBulk = (weekday: number, dayLabel: string) => {
    if (bulkTargetPeople.length === 0) return;
    const matchingIsos = allVisibleDays
      .filter((d) => d.weekday === weekday)
      .map((d) => d.iso);
    setDraftOffByUser((prev) => {
      const next = { ...prev };
      bulkTargetPeople.forEach((person) => {
        const key = normalizeUserOffKey(person);
        next[key] = Array.from(new Set(matchingIsos)).sort();
      });
      return next;
    });
    onToast(
      `Semua hari ${dayLabel} diterapkan sebagai OFF untuk ${bulkTargetPeople.length} orang. Klik Simpan Jadwal untuk menyimpan!`
    );
  };

  const clearBulkOffDates = () => {
    if (bulkTargetPeople.length === 0) return;
    setDraftOffByUser((prev) => {
      const next = { ...prev };
      bulkTargetPeople.forEach((person) => {
        next[normalizeUserOffKey(person)] = [];
      });
      return next;
    });
    onToast(`Jadwal OFF dikosongkan untuk ${bulkTargetPeople.length} orang. Klik Simpan Jadwal untuk menyimpan!`);
  };

  const applySelectedBulkDates = (mode: "replace" | "add" | "remove") => {
    if (bulkTargetPeople.length === 0 || bulkOffSelectedIsos.length === 0) return;
    setDraftOffByUser((prev) => {
      const next = { ...prev };
      bulkTargetPeople.forEach((person) => {
        const key = normalizeUserOffKey(person);
        const cur = prev[key] || [];
        if (mode === "replace") {
          next[key] = [...bulkOffSelectedIsos].sort();
        } else if (mode === "add") {
          next[key] = Array.from(new Set([...cur, ...bulkOffSelectedIsos])).sort();
        } else {
          const removeSet = new Set(bulkOffSelectedIsos);
          next[key] = cur.filter((iso) => !removeSet.has(iso));
        }
      });
      return next;
    });
    const modeLabel =
      mode === "replace"
        ? "diterapkan (mengganti jadwal sebelumnya)"
        : mode === "add"
        ? "ditambahkan"
        : "dihapus";
    onToast(
      `${bulkOffSelectedIsos.length} tanggal OFF ${modeLabel} untuk ${bulkTargetPeople.length} orang. Klik Simpan Jadwal!`
    );
  };

  const applyDefaultPresetToAll = () => {
    const next: Record<string, string[]> = { ...draftOffByUser };
    operationalPeople.forEach((person) => {
      const key = normalizeUserOffKey(person);
      const defaultWeekdays =
        DEFAULT_WEEKLY_OFF_DAYS[person.role as WeeklyOffDivision] || [0];
      const matchingIsos = allVisibleDays
        .filter((d) => defaultWeekdays.includes(d.weekday))
        .map((d) => d.iso);
      next[key] = Array.from(new Set(matchingIsos)).sort();
    });
    setDraftOffByUser(next);
    onToast("Preset otomatis diterapkan (MDPS tiap Senin, lainnya tiap Minggu). Klik Simpan untuk menyimpan!");
  };

  const handleSaveWeeklyOff = async () => {
    if (!selectedOffMonth) return;
    setSavingWeeklyOff(true);
    try {
      // Gunakan logika merge per jendela tanggal untuk SEMUA bulan yang tampil
      // (termasuk bulan aktif agar tanggal yang dimiliki minggu bulan sebelah tidak ikut terhapus)
      const touchedMonths = Array.from(new Set(allVisibleDays.map((d) => d.yearMonth)));
      const nextMap: Record<string, WeeklyOffSchedule> = { ...weeklyOffMap };
      const syncedExtraMonths: string[] = [];

      for (const targetYm of touchedMonths) {
        const visibleDaysInYm = new Set(
          allVisibleDays.filter((d) => d.yearMonth === targetYm).map((d) => d.day)
        );
        const existingSchedule = weeklyOffMap[targetYm] || null;
        const [ty, tm] = targetYm.split("-").map(Number);
        const tDaysCount = new Date(ty, tm, 0).getDate();

        const mergedPayload: Record<string, number[]> = {
          ...(existingSchedule?.offDatesByUser || {}),
        };
        let hasChanges = targetYm === selectedOffMonth;

        operationalPeople.forEach((person) => {
          const key = normalizeUserOffKey(person);
          const prevOffSet = resolveUserOffDatesForMonth(
            existingSchedule,
            person,
            ty,
            tm - 1,
            tDaysCount
          );
          const prevWindow = Array.from(prevOffSet)
            .filter((d) => visibleDaysInYm.has(d))
            .sort((a, b) => a - b);

          const nextWindow = (draftOffByUser[key] || [])
            .filter((iso) => iso.startsWith(`${targetYm}-`))
            .map((iso) => Number(iso.slice(8, 10)))
            .filter((d) => visibleDaysInYm.has(d))
            .sort((a, b) => a - b);

          if (prevWindow.join(",") !== nextWindow.join(",")) {
            hasChanges = true;
          }

          // Pertahankan tanggal di luar jendela minggu aktif + gabungkan pilihan baru di jendela aktif
          const preserved = Array.from(prevOffSet).filter((d) => !visibleDaysInYm.has(d));
          mergedPayload[key] = Array.from(new Set([...preserved, ...nextWindow])).sort(
            (a, b) => a - b
          );
        });

        if (hasChanges) {
          const saved = await saveWeeklyOffSchedule(targetYm, mergedPayload, account.name);
          nextMap[targetYm] = saved;
          if (targetYm !== selectedOffMonth) {
            syncedExtraMonths.push(targetYm);
          }
        }
      }

      setWeeklyOffMap(nextMap);
      onToast(
        syncedExtraMonths.length > 0
          ? `Jadwal libur ${monthMeta.fullMonth} ${monthMeta.year} tersimpan & otomatis tersinkron ke bulan sambungan (${syncedExtraMonths.join(", ")})!`
          : `Jadwal libur mingguan per orang (${monthMeta.fullMonth} ${monthMeta.year}) tersimpan & langsung aktif di Rekap Absensi!`
      );
    } finally {
      setSavingWeeklyOff(false);
    }
  };

  const savedWeeklyOffList = useMemo(
    () =>
      Object.values(weeklyOffMap).sort((a, b) => b.yearMonth.localeCompare(a.yearMonth)),
    [weeklyOffMap]
  );

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return skus;
    return skus.filter(
      (s) =>
        s.itemName.toLowerCase().includes(q) ||
        s.barcode.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [skus, skuSearch]);

  const handleAddSku = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEdit = Boolean(editingSkuId);
    const cleanBarcode = skuBarcode.trim();
    const cleanName = skuName.trim().toUpperCase();

    if (!cleanBarcode || !cleanName) {
      await appAlert({
        tone: "warning",
        title: "Data SKU Belum Lengkap",
        message: "Kode barcode SKU dan nama produk wajib diisi.",
      });
      return;
    }

    const dupBarcode = skus.find(
      (s) =>
        s.id !== editingSkuId &&
        s.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase()
    );
    if (dupBarcode) {
      await appAlert({
        tone: "warning",
        title: "Kode SKU / Barcode Sudah Terdaftar",
        message: `Kode barcode "${cleanBarcode}" sudah digunakan oleh produk "${dupBarcode.itemName}". Gunakan kode barcode SKU yang berbeda.`,
      });
      return;
    }

    const dupName = skus.find(
      (s) =>
        s.id !== editingSkuId &&
        s.itemName.trim().toUpperCase() === cleanName
    );
    if (dupName) {
      await appAlert({
        tone: "warning",
        title: "Nama Produk SKU Sudah Terdaftar",
        message: `Produk "${dupName.itemName}" sudah terdaftar di Master Data (barcode: ${dupName.barcode}).`,
      });
      return;
    }

    const nextNum = String(skus.length + 1).padStart(3, "0");
    const next = await saveMasterSku(
      {
        id: editingSkuId || `SKU-${nextNum}-${Date.now().toString().slice(-3)}`,
        barcode: cleanBarcode,
        itemName: cleanName,
        brand: cleanName.split(" ")[0],
        active: true,
      },
      account.name
    );
    setSkus(next);
    setSkuModal(false);
    setEditingSkuId(null);
    setSkuBarcode("");
    setSkuName("");
    onToast(isEdit ? "Master SKU berhasil diperbarui!" : "Produk SKU baru ditambahkan ke Master Data!");
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holName.trim()) return;
    const isEdit = Boolean(editingHolidayId);
    const next = await saveHoliday(
      {
        id: editingHolidayId || undefined,
        date: holDate,
        name: holName.trim(),
        scope: holScope,
        areaCode: holScope === "Area" ? holArea : undefined,
      },
      account.name
    );
    setHolidays(next);
    setEditingHolidayId(null);
    setHolName("");
    onToast(
      isEdit
        ? "Hari libur berhasil diperbarui!"
        : "Hari libur tersimpan dan otomatis menandai Rekap Absensi!"
    );
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapCity.trim()) return;
    const isEdit = Boolean(editingMappingId);
    const next = await saveCityTsMapping(
      {
        id: editingMappingId || undefined,
        city: mapCity.trim(),
        tsCode: mapTsCode,
        tsName: mapTsName,
      },
      account.name
    );
    setMappings(next);
    setEditingMappingId(null);
    setMapCity("");
    onToast(
      isEdit
        ? `Mapping Kota ${mapCity} berhasil diperbarui!`
        : `Mapping Kota ${mapCity} → ${mapTsName} tersimpan!`
    );
  };

  // Filter dropdown TTD: sembunyikan user yang SUDAH memiliki TTD tersimpan
  const accountsWithoutSignature = useMemo(() => {
    const signedCodes = new Set(
      userSignatures.map((s) => s.userCode.trim().toLowerCase()).filter(Boolean)
    );
    const signedNames = new Set(
      userSignatures.map((s) => s.userName.trim().toLowerCase()).filter(Boolean)
    );
    return accounts.filter((a) => {
      const code = (a.code || a.username || a.id || "").trim().toLowerCase();
      const nm = (a.name || "").trim().toLowerCase();
      return !(code && signedCodes.has(code)) && !(nm && signedNames.has(nm));
    });
  }, [accounts, userSignatures]);

  const filteredSignatures = useMemo(() => {
    const q = sigSearch.trim().toLowerCase();
    if (!q) return userSignatures;
    return userSignatures.filter(
      (s) =>
        s.userName.toLowerCase().includes(q) ||
        s.userRole.toLowerCase().includes(q) ||
        s.userCode.toLowerCase().includes(q)
    );
  }, [userSignatures, sigSearch]);

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankName.trim() || !bankNumber.trim() || !bankHolder.trim()) {
      await appAlert({
        tone: "warning",
        title: "Data Rekening Belum Lengkap",
        message: "Nama Bank, Nomor Rekening, dan Nama Pemilik Rekening wajib diisi.",
      });
      return;
    }
    const { list } = await saveRefundBankAccount(
      {
        bankName,
        accountNumber: bankNumber,
        accountHolder: bankHolder,
        notes: bankNotes,
        isDefault: bankIsDefault,
      },
      account.name
    );
    setRefundBanks(list);
    setBankName("");
    setBankNumber("");
    setBankHolder("");
    setBankNotes("");
    setBankIsDefault(false);
    onToast("Rekening refund baru berhasil disimpan!");
  };

  const handleSaveEditBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBankModal) return;
    if (!editBankName.trim() || !editBankNumber.trim() || !editBankHolder.trim()) {
      await appAlert({
        tone: "warning",
        title: "Data Rekening Belum Lengkap",
        message: "Nama Bank, Nomor Rekening, dan Nama Pemilik Rekening wajib diisi.",
      });
      return;
    }
    const { list } = await saveRefundBankAccount(
      {
        id: editBankModal.id,
        bankName: editBankName,
        accountNumber: editBankNumber,
        accountHolder: editBankHolder,
        notes: editBankNotes,
        isDefault: editBankIsDefault,
      },
      account.name
    );
    setRefundBanks(list);
    setEditBankModal(null);
    onToast("Rekening refund berhasil diperbarui!");
  };

  const handleUploadUserSig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const chosen = accounts.find(
      (a) => (a.code || a.id) === sigTargetUserId || a.id === sigTargetUserId
    );
    if (!chosen) {
      e.target.value = "";
      await appAlert({
        tone: "warning",
        title: "Pilih User Terlebih Dahulu",
        message: "Pilih user yang akan diupload gambar tanda tangannya.",
      });
      return;
    }
    setUploadingSig(true);
    try {
      const next = await uploadAndSaveUserSignature(
        {
          userCode: chosen.code || chosen.username || chosen.id,
          userName: chosen.name,
          userRole: chosen.role,
        },
        file,
        account.name
      );
      setUserSignatures(next);
      setSigTargetUserId("");
      onToast(`Gambar TTD untuk ${chosen.name} berhasil disimpan & otomatis tampil di surat PDF!`);
    } catch (err: any) {
      await appAlert({
        tone: "danger",
        title: "Gagal Upload TTD",
        message: err?.message || "Gagal memproses gambar tanda tangan. Coba file PNG/JPG lain.",
      });
    } finally {
      setUploadingSig(false);
      e.target.value = "";
    }
  };

  const handleLogoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const uploaded = await uploadLetterheadLogo(file);
      const nextCfg: CompanyLetterheadConfig = {
        ...letterhead,
        logoKey: uploaded.logoKey,
        logoName: uploaded.logoName,
        logoDataUrl: uploaded.logoDataUrl,
      };
      setLetterhead(nextCfg);
      // Langsung simpan juga agar tidak hilang kalau user lupa klik tombol Simpan Kop Surat
      const saved = await saveLetterheadConfig(nextCfg, account.name);
      setLetterhead(saved);
      onToast(`Logo "${file.name}" berhasil diupload & langsung diterapkan ke Kop Surat!`);
    } catch (err: any) {
      await appAlert({
        tone: "danger",
        title: "Gagal Upload Logo",
        message: err?.message || "Gagal memproses file logo. Pastikan file berupa gambar PNG/JPG.",
      });
    } finally {
      setUploadingLogo(false);
      e.target.value = "";
    }
  };

  const handleSaveLetterhead = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLetterhead(true);
    try {
      const saved = await saveLetterheadConfig(letterhead, account.name);
      setLetterhead(saved);
      onToast("Kop Surat Formal berhasil disimpan & otomatis diterapkan di semua surat PDF!");
    } finally {
      setSavingLetterhead(false);
    }
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • SETTING</span>
          <h1 className="module-title">Setting Operasional</h1>
          <p className="module-desc">
            Kelola Master SKU, Jadwal Libur &amp; OFF, Mapping Kota → TS, Rekening Refund, Tanda Tangan Digital (TTD), dan Kop Surat Formal.
          </p>
        </div>
      </div>

      <div className="setting-tabs-bar">
        <div className="role-tabs-segmented">
          <button className={tab === "sku" ? "active" : ""} onClick={() => setTab("sku")}>
            <PackageSearch size={14} /> Master SKU ({skus.length})
          </button>
          <button className={tab === "holiday" ? "active" : ""} onClick={() => setTab("holiday")}>
            <Calendar size={14} /> Libur &amp; Holiday ({holidays.length})
          </button>
          <button className={tab === "city-ts" ? "active" : ""} onClick={() => setTab("city-ts")}>
            <MapPin size={14} /> Kota → TS ({mappings.length})
          </button>
          <button className={tab === "banks" ? "active" : ""} onClick={() => setTab("banks")}>
            <CreditCard size={14} /> Rekening Refund ({refundBanks.length})
          </button>
          <button
            className={tab === "signatures" ? "active" : ""}
            onClick={() => setTab("signatures")}
          >
            <PenTool size={14} /> TTD User ({userSignatures.length})
          </button>
          <button
            className={tab === "letterhead" ? "active" : ""}
            onClick={() => setTab("letterhead")}
          >
            <Building2 size={14} /> Kop Surat
          </button>
        </div>
      </div>

      {tab === "sku" && (
        <>
          <div className="table-controls-bar">
            <div className="search-field-rounded">
              <Search size={15} />
              <input
                placeholder="Cari barcode atau nama produk SKU..."
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
              />
            </div>
            <button
              className="btn-primary-action"
              onClick={() => {
                setEditingSkuId(null);
                setSkuBarcode("");
                setSkuName("");
                setSkuModal(true);
              }}
            >
              <Plus size={15} /> Tambah SKU Produk
            </button>
          </div>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Daftar Master SKU Produk</h2>
              <span className="count-pill">{filteredSkus.length} Item</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID SKU</th>
                    <th>Barcode</th>
                    <th>Item Name</th>
                    <th>Brand</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSkus.map((s) => (
                    <tr key={s.id}>
                      <td><strong>{s.id}</strong></td>
                      <td><code>{s.barcode}</code></td>
                      <td><strong>{s.itemName}</strong></td>
                      <td>{s.brand || s.itemName.split(" ")[0]}</td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => {
                              setEditingSkuId(s.id);
                              setSkuBarcode(s.barcode);
                              setSkuName(s.itemName);
                              setSkuModal(true);
                            }}
                            title={`Edit SKU ${s.itemName}`}
                          >
                            <Edit2 size={12} /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn-table-action danger"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "danger",
                                title: "Hapus Master SKU?",
                                message: `Yakin ingin menghapus produk "${s.itemName}" (${s.barcode}) dari Master Data?`,
                                confirmLabel: "Ya, Hapus SKU",
                              });
                              if (!ok) return;
                              const next = await deleteMasterSku(s.id, account.name);
                              setSkus(next);
                              onToast("SKU dihapus.");
                            }}
                            title={`Hapus SKU ${s.itemName}`}
                          >
                            <Trash2 size={12} /> Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}

      {tab === "holiday" && (
        <>
          {/* PENGATURAN HARI LIBUR MINGGUAN PER ORANG & PER BULAN */}
          <article className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 12 }}>
              <div>
                <h2 className="panel-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <CalendarDays size={18} className="text-blue" />
                  Jadwal Libur Mingguan (OFF) per Orang — {monthMeta.fullMonth} {monthMeta.year}
                </h2>
                <p className="muted-text" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
                  Standar minggu kerja penuh <strong>Senin s/d Minggu</strong> (patokan mayoritas hari/Kamis agar tidak dobel antar bulan). Tanggal lintas bulan otomatis tersinkron ke Rekap Absensi bulan terkait.
                </p>
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="month"
                  className="select-pill-compact"
                  value={selectedOffMonth}
                  onChange={(e) => {
                    if (e.target.value) setSelectedOffMonth(e.target.value);
                  }}
                  aria-label="Pilih bulan jadwal libur"
                />
                <button
                  type="button"
                  className="btn-soft-action"
                  onClick={applyDefaultPresetToAll}
                  title="Isi otomatis: MDPS libur Senin, divisi lain libur Minggu"
                >
                  <CalendarDays size={14} /> Isi Preset Semua
                </button>
                <button
                  type="button"
                  className="btn-primary-action"
                  disabled={savingWeeklyOff}
                  onClick={() => void handleSaveWeeklyOff()}
                >
                  <Save size={14} />{" "}
                  {savingWeeklyOff
                    ? "Menyimpan..."
                    : `Simpan Jadwal ${monthMeta.shortMonth} ${monthMeta.year}`}
                </button>
              </div>
            </div>

            {/* Strip Ringkasan Rentang Tanggal per Minggu (Penuh Senin - Minggu) */}
            <div className="week-range-overview-strip">
              {calendarWeeks.map((wk) => (
                <div key={wk.weekNumber} className="week-range-chip">
                  <strong>Minggu {wk.weekNumber}</strong>
                  <span>{wk.rangeLabel}</span>
                </div>
              ))}
            </div>

            {/* Filter & Pencarian Manpower */}
            <div className="table-controls-bar" style={{ marginTop: 12, marginBottom: 14 }}>
              <div className="search-field-rounded" style={{ minWidth: 220 }}>
                <Search size={14} />
                <input
                  placeholder="Cari nama personil atau area..."
                  value={offPersonSearch}
                  onChange={(e) => setOffPersonSearch(e.target.value)}
                />
              </div>

              <div className="role-tabs-segmented">
                {["ALL", "FC", "MD", "MDPS", "Salesman"].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={offRoleFilter === r ? "active" : ""}
                    onClick={() => setOffRoleFilter(r)}
                  >
                    {r === "ALL" ? `Semua (${operationalPeople.length})` : r}
                  </button>
                ))}
              </div>
            </div>

            {/* Panel Atur Massal (Seluruh Orang / Sesuai Filter) */}
            <div className="bulk-off-panel">
              <div className="bulk-off-head">
                <div>
                  <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
                    Atur Jadwal OFF Massal (Sekaligus)
                  </strong>
                  <div className="muted-text" style={{ fontSize: 11.5, marginTop: 2 }}>
                    Terapkan hari libur mingguan atau tanggal tertentu sekaligus ke seluruh orang, lalu sesuaikan per orang di bawah jika perlu.
                  </div>
                </div>
                <div className="bulk-off-scope-switch">
                  <button
                    type="button"
                    className={`skp-quick-filter-pill ${bulkOffScope === "ALL" ? "active" : ""}`}
                    onClick={() => setBulkOffScope("ALL")}
                  >
                    Seluruh Orang ({operationalPeople.length})
                  </button>
                  <button
                    type="button"
                    className={`skp-quick-filter-pill ${bulkOffScope === "FILTERED" ? "active" : ""}`}
                    onClick={() => setBulkOffScope("FILTERED")}
                  >
                    Sesuai Filter ({filteredPeople.length})
                  </button>
                </div>
              </div>

              <div className="bulk-off-quick-row">
                <span className="muted-text" style={{ fontSize: 11.5, fontWeight: 700 }}>
                  Isi cepat ke {bulkTargetPeople.length} orang:
                </span>
                {[
                  { wd: 0, label: "Minggu" },
                  { wd: 1, label: "Senin" },
                  { wd: 2, label: "Selasa" },
                  { wd: 3, label: "Rabu" },
                  { wd: 4, label: "Kamis" },
                  { wd: 5, label: "Jumat" },
                  { wd: 6, label: "Sabtu" },
                ].map((d) => (
                  <button
                    key={d.wd}
                    type="button"
                    className="quick-off-pill"
                    disabled={bulkTargetPeople.length === 0}
                    onClick={() => applyWeekdayToBulk(d.wd, d.label)}
                  >
                    Semua {d.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="quick-off-pill reset"
                  disabled={bulkTargetPeople.length === 0}
                  onClick={clearBulkOffDates}
                >
                  <RotateCcw size={11} /> Kosongkan ({bulkTargetPeople.length})
                </button>
                <button
                  type="button"
                  className="btn-table-action outline"
                  style={{ marginLeft: "auto" }}
                  onClick={() => setBulkOffCalendarOpen((v) => !v)}
                >
                  <Calendar size={12} />{" "}
                  {bulkOffCalendarOpen
                    ? "Tutup Pilih Tanggal Massal"
                    : "Pilih Tanggal Spesifik Massal"}
                </button>
              </div>

              {bulkOffCalendarOpen && (
                <div className="bulk-off-calendar-wrap">
                  <div className="person-weeks-grid">
                    {calendarWeeks.map((wk) => (
                      <div key={`bulk-wk-${wk.weekNumber}`} className="week-picker-box">
                        <div className="week-picker-head">
                          <strong>Minggu {wk.weekNumber}</strong>
                          <span>{wk.rangeLabel}</span>
                        </div>
                        <div className="week-days-row">
                          {wk.days.map((d) => {
                            const isSel = bulkOffSelectedIsos.includes(d.iso);
                            const isSunday = d.weekday === 0;
                            return (
                              <button
                                key={`bulk-${d.iso}`}
                                type="button"
                                onClick={() => toggleBulkOffDate(d.iso)}
                                className={`week-day-pill ${isSel ? "selected" : ""} ${
                                  isSunday ? "sunday" : ""
                                } ${!d.isCurrentMonth ? "other-month" : ""}`}
                              >
                                <span className="wd-name">{d.shortDay}</span>
                                <span className="wd-num">{d.day}</span>
                                {!d.isCurrentMonth && (
                                  <span className="wd-month-tag">{d.shortMonth}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="bulk-off-calendar-actions">
                    <span className="muted-text" style={{ fontSize: 12 }}>
                      Dipilih: <strong>{bulkOffSelectedIsos.length} tanggal</strong> untuk{" "}
                      <strong>{bulkTargetPeople.length} orang</strong>
                    </span>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn-primary-action"
                        disabled={bulkOffSelectedIsos.length === 0 || bulkTargetPeople.length === 0}
                        onClick={() => applySelectedBulkDates("replace")}
                      >
                        Terapkan (Ganti) ke {bulkTargetPeople.length} Orang
                      </button>
                      <button
                        type="button"
                        className="btn-soft-action"
                        disabled={bulkOffSelectedIsos.length === 0 || bulkTargetPeople.length === 0}
                        onClick={() => applySelectedBulkDates("add")}
                      >
                        + Tambahkan ke {bulkTargetPeople.length} Orang
                      </button>
                      <button
                        type="button"
                        className="btn-table-action danger"
                        disabled={bulkOffSelectedIsos.length === 0 || bulkTargetPeople.length === 0}
                        onClick={() => applySelectedBulkDates("remove")}
                      >
                        Hapus Tanggal Ini dari {bulkTargetPeople.length} Orang
                      </button>
                      {bulkOffSelectedIsos.length > 0 && (
                        <button
                          type="button"
                          className="btn-table-action outline"
                          onClick={() => setBulkOffSelectedIsos([])}
                        >
                          Reset Pilihan
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Daftar Kartu Jadwal Per Orang */}
            {filteredPeople.length === 0 ? (
              <div className="muted-text" style={{ textAlign: "center", padding: "28px 12px" }}>
                Tidak ada personil yang sesuai filter.
              </div>
            ) : (
              <div className="person-off-cards-list">
                {filteredPeople.map((person) => {
                  const userKey = normalizeUserOffKey(person);
                  const chosenIsos = draftOffByUser[userKey] || [];
                  const chosenSet = new Set(chosenIsos);
                  const currentMonthDays = chosenIsos
                    .filter((iso) => iso.startsWith(`${selectedOffMonth}-`))
                    .map((iso) => Number(iso.slice(8, 10)));
                  const crossMonthDays = allVisibleDays.filter(
                    (d) => !d.isCurrentMonth && chosenSet.has(d.iso)
                  );

                  return (
                    <div key={userKey} className="person-off-card">
                      {/* Header Kartu Personil */}
                      <div className="person-off-card-head">
                        <div className="person-off-identity">
                          <div className="avatar-chip small">{person.initials}</div>
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <strong style={{ fontSize: 13.5 }}>{person.name}</strong>
                              <span className={`role-tag-pill ${person.role.toLowerCase()}`}>
                                {person.role}
                              </span>
                            </div>
                            <small className="muted-text">
                              {person.area} •{" "}
                              {currentMonthDays.length > 0 || crossMonthDays.length > 0 ? (
                                <span style={{ color: "#1d4ed8", fontWeight: 600 }}>
                                  {currentMonthDays.length > 0
                                    ? `OFF ${monthMeta.shortMonth} (${currentMonthDays.length} hr): Tgl ${currentMonthDays.join(", ")}`
                                    : `OFF ${monthMeta.shortMonth} (0 hr)`}
                                  {crossMonthDays.length > 0
                                    ? ` + Sambungan: ${crossMonthDays
                                        .map((d) => `${d.day} ${d.shortMonth}`)
                                        .join(", ")}`
                                    : ""}
                                </span>
                              ) : (
                                "Belum ada tanggal OFF dipilih"
                              )}
                            </small>
                          </div>
                        </div>

                        <div className="person-off-quick-tools">
                          <span className="muted-text" style={{ fontSize: 11, fontWeight: 600 }}>
                            Isi cepat:
                          </span>
                          <button
                            type="button"
                            className="quick-off-pill"
                            onClick={() => applyWeekdayToPerson(userKey, 0)}
                            title="Tandai semua hari Minggu di kalender ini sebagai OFF"
                          >
                            Semua Minggu
                          </button>
                          <button
                            type="button"
                            className="quick-off-pill"
                            onClick={() => applyWeekdayToPerson(userKey, 1)}
                            title="Tandai semua hari Senin di kalender ini sebagai OFF"
                          >
                            Semua Senin
                          </button>
                          <button
                            type="button"
                            className="quick-off-pill reset"
                            onClick={() => clearPersonOffDates(userKey)}
                            title="Kosongkan semua tanggal OFF orang ini"
                          >
                            <RotateCcw size={11} /> Reset
                          </button>
                        </div>
                      </div>

                      {/* Grid Minggu 1 s/d Minggu 5/6 (Penuh Senin - Minggu) */}
                      <div className="person-weeks-grid">
                        {calendarWeeks.map((wk) => {
                          const weekChosen = wk.days.filter((d) => chosenSet.has(d.iso));
                          return (
                            <div key={wk.weekNumber} className="week-picker-box">
                              <div className="week-picker-head">
                                <strong>Minggu {wk.weekNumber}</strong>
                                <span>{wk.rangeLabel}</span>
                              </div>

                              <div className="week-days-row">
                                {wk.days.map((d) => {
                                  const isSelected = chosenSet.has(d.iso);
                                  const isSunday = d.weekday === 0;
                                  return (
                                    <button
                                      key={d.iso}
                                      type="button"
                                      onClick={() => togglePersonOffDate(userKey, d.iso)}
                                      className={`week-day-pill ${isSelected ? "selected" : ""} ${
                                        isSunday ? "sunday" : ""
                                      } ${!d.isCurrentMonth ? "other-month" : ""}`}
                                      title={`${d.fullDay}, ${d.day} ${d.shortMonth} ${d.year}${
                                        !d.isCurrentMonth ? " (Sambungan bulan lain)" : ""
                                      } — Klik untuk ${isSelected ? "batal OFF" : "jadikan OFF"}`}
                                    >
                                      <span className="wd-name">{d.shortDay}</span>
                                      <span className="wd-num">{d.day}</span>
                                      {!d.isCurrentMonth && (
                                        <span className="wd-month-tag">{d.shortMonth}</span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="week-picker-foot">
                                {weekChosen.length > 0 ? (
                                  <span className="week-off-summary-tag">
                                    OFF:{" "}
                                    {weekChosen
                                      .map((x) =>
                                        x.isCurrentMonth
                                          ? `${x.shortDay} ${x.day}`
                                          : `${x.shortDay} ${x.day} ${x.shortMonth}`
                                      )
                                      .join(", ")}
                                  </span>
                                ) : (
                                  <span className="muted-text" style={{ fontSize: 10.5 }}>
                                    Belum pilih OFF
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Daftar bulan yang sudah tersimpan */}
            {savedWeeklyOffList.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>
                  Arsip Bulan yang Sudah Disimpan ({savedWeeklyOffList.length}):
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Bulan</th>
                        <th>Jumlah Personil Diatur</th>
                        <th>Total Hari OFF</th>
                        <th>Terakhir Diperbarui</th>
                        <th>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {savedWeeklyOffList.map((sch) => {
                        const entries = Object.values(sch.offDatesByUser || {}).filter(
                          (arr) => arr.length > 0
                        );
                        const totalOff = entries.reduce((sum, arr) => sum + arr.length, 0);
                        return (
                          <tr key={sch.yearMonth}>
                            <td><strong>{sch.yearMonth}</strong></td>
                            <td>{entries.length} orang</td>
                            <td><strong>{totalOff} hari OFF</strong></td>
                            <td className="muted-text">
                              {sch.updatedBy || "—"}
                              {sch.updatedAt
                                ? ` • ${new Date(sch.updatedAt).toLocaleDateString("id-ID")}`
                                : ""}
                            </td>
                            <td>
                              <div style={{ display: "flex", gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn-table-action outline"
                                  onClick={() => setSelectedOffMonth(sch.yearMonth)}
                                >
                                  Buka / Ubah
                                </button>
                                <button
                                  type="button"
                                  className="btn-table-action danger"
                                  onClick={async () => {
                                    const ok = await appConfirm({
                                      tone: "danger",
                                      title: `Hapus Jadwal OFF ${sch.yearMonth}?`,
                                      message: `Seluruh jadwal libur mingguan bulan ${sch.yearMonth} akan dihapus dan kembali ke jadwal default.`,
                                      confirmLabel: "Ya, Hapus Jadwal",
                                    });
                                    if (!ok) return;
                                    const next = await deleteWeeklyOffSchedule(
                                      sch.yearMonth,
                                      account.name
                                    );
                                    setWeeklyOffMap(next);
                                    onToast(`Jadwal libur bulan ${sch.yearMonth} dihapus.`);
                                  }}
                                >
                                  <Trash2 size={12} /> Hapus
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </article>

          <div className="dashboard-bottom-dual-grid">
            <article className="panel">
              <h2 className="panel-title" style={{ marginBottom: 12 }}>
                {editingHolidayId
                  ? "Edit Hari Libur Tanggal Merah"
                  : "Tambah Hari Libur Tanggal Merah (Nasional / Area)"}
              </h2>
              <p className="muted-text" style={{ marginBottom: 14 }}>
                Tanggal merah yang ditambahkan otomatis ditandai merah di kalender Rekap Absensi.
              </p>
              <form onSubmit={handleAddHoliday}>
                <div className="input-group">
                  <label>Tanggal Libur:</label>
                  <input
                    type="date"
                    value={holDate}
                    onChange={(e) => setHolDate(e.target.value)}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Nama Hari Libur:</label>
                  <input
                    placeholder="Contoh: Hari Raya Nyepi / Libur Nasional"
                    value={holName}
                    onChange={(e) => setHolName(e.target.value)}
                    required
                  />
                </div>
                <div className="input-row-dual">
                  <div className="input-group">
                    <label>Cakupan:</label>
                    <SearchableSelect
                      value={holScope}
                      onChange={(v) => setHolScope(v as "Nasional" | "Area")}
                      placeholder="Cari cakupan..."
                      options={[
                        { value: "Nasional", label: "Nasional" },
                        { value: "Area", label: "Khusus Area" },
                      ]}
                    />
                  </div>
                  {holScope === "Area" && (
                    <div className="input-group">
                      <label>Area Terdampak:</label>
                      <SearchableSelect
                        icon={<MapPin size={14} />}
                        value={holArea}
                        onChange={setHolArea}
                        placeholder="Cari area terdampak..."
                        options={areaOptions.map((a) => ({ value: a, label: a }))}
                      />
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="submit" className="btn-primary-action">
                    {editingHolidayId ? <Save size={14} /> : <Plus size={14} />}{" "}
                    {editingHolidayId ? "Simpan Perubahan" : "Simpan Hari Libur"}
                  </button>
                  {editingHolidayId && (
                    <button
                      type="button"
                      className="btn-soft-action"
                      onClick={() => {
                        setEditingHolidayId(null);
                        setHolName("");
                      }}
                    >
                      Batal Edit
                    </button>
                  )}
                </div>
              </form>
            </article>

            <article className="panel">
              <div className="panel-top-row">
                <h2 className="panel-title">Daftar Holiday Aktif</h2>
                <span className="count-pill">{holidays.length}</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Tanggal</th>
                      <th>Keterangan</th>
                      <th>Cakupan</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holidays.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                          Belum ada hari libur tersimpan. Tambahkan lewat form di samping.
                        </td>
                      </tr>
                    ) : (
                      holidays.map((h) => (
                        <tr key={h.id}>
                          <td><strong>{h.date}</strong></td>
                          <td>{h.name}</td>
                          <td>{h.scope}{h.areaCode ? ` (${h.areaCode})` : ""}</td>
                          <td>
                            <div style={{ display: "flex", gap: 6 }}>
                              <button
                                type="button"
                                className="btn-table-action outline"
                                onClick={() => {
                                  setEditingHolidayId(h.id);
                                  setHolDate(h.date);
                                  setHolName(h.name);
                                  setHolScope(h.scope);
                                  if (h.areaCode) setHolArea(h.areaCode);
                                }}
                                title={`Edit hari libur ${h.name}`}
                              >
                                <Edit2 size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                className="btn-table-action danger"
                                onClick={async () => {
                                  const ok = await appConfirm({
                                    tone: "danger",
                                    title: "Hapus Hari Libur?",
                                    message: `Yakin ingin menghapus hari libur "${h.name}" (${h.date})? Tanda libur pada Rekap Absensi akan otomatis ikut dihapus.`,
                                    confirmLabel: "Ya, Hapus",
                                  });
                                  if (!ok) return;
                                  const next = await deleteHoliday(h.id, account.name);
                                  setHolidays(next);
                                  if (editingHolidayId === h.id) {
                                    setEditingHolidayId(null);
                                    setHolName("");
                                  }
                                  onToast("Hari libur dihapus.");
                                }}
                                title={`Hapus hari libur ${h.name}`}
                              >
                                <Trash2 size={12} /> Hapus
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </>
      )}

      {tab === "city-ts" && (
        <div className="dashboard-bottom-dual-grid">
          <article className="panel">
            <h2 className="panel-title" style={{ marginBottom: 12 }}>
              {editingMappingId ? "Edit Mapping Kota → TS" : "Tambah Mapping Kota → TS"}
            </h2>
            <p className="muted-text" style={{ marginBottom: 14 }}>
              Digunakan oleh SKP Otomatis &amp; Tambah Toko untuk memilih TS penanggungjawab secara otomatis berdasarkan kota toko.
            </p>
            <form onSubmit={handleAddMapping}>
              <div className="input-group">
                <label>Nama Kota:</label>
                <input
                  placeholder="Contoh: Pasuruan"
                  value={mapCity}
                  onChange={(e) => setMapCity(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Kode TS:</label>
                <SearchableSelect
                  value={mapTsCode}
                  onChange={(code) => {
                    setMapTsCode(code);
                    const names: Record<string, string> = {
                      TS1: "TS Surabaya & Sekitar (TS1)",
                      TS2: "TS Malang & Sekitar (TS2)",
                      TS3: "TS Jember & Banyuwangi (TS3)",
                      TS4: "TS Madiun & Kediri (TS4)",
                      TS5: "TS Bali & Nusra (TS5)",
                    };
                    setMapTsName(names[code] || code);
                  }}
                  placeholder="Cari kode TS..."
                  options={[
                    { value: "TS1", label: "TS1 - Surabaya & Sekitar" },
                    { value: "TS2", label: "TS2 - Malang & Sekitar" },
                    { value: "TS3", label: "TS3 - Jember & Banyuwangi" },
                    { value: "TS4", label: "TS4 - Madiun & Kediri" },
                    { value: "TS5", label: "TS5 - Bali & Nusra" },
                  ]}
                />
              </div>
              <div className="input-group">
                <label>Nama TS:</label>
                <input value={mapTsName} onChange={(e) => setMapTsName(e.target.value)} required />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" className="btn-primary-action">
                  {editingMappingId ? <Save size={14} /> : <Plus size={14} />}{" "}
                  {editingMappingId ? "Simpan Perubahan" : "Simpan Mapping"}
                </button>
                {editingMappingId && (
                  <button
                    type="button"
                    className="btn-soft-action"
                    onClick={() => {
                      setEditingMappingId(null);
                      setMapCity("");
                    }}
                  >
                    Batal Edit
                  </button>
                )}
              </div>
            </form>
          </article>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Tabel Mapping Kota → TS</h2>
              <span className="count-pill">{mappings.length} Kota</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Kota</th>
                    <th>Kode TS</th>
                    <th>Territory Sales</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.city}</strong></td>
                      <td><code>{m.tsCode}</code></td>
                      <td>{m.tsName}</td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn-table-action outline"
                            onClick={() => {
                              setEditingMappingId(m.id);
                              setMapCity(m.city);
                              setMapTsCode(m.tsCode);
                              setMapTsName(m.tsName);
                            }}
                            title={`Edit mapping ${m.city}`}
                          >
                            <Edit2 size={12} /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn-table-action danger"
                            onClick={async () => {
                              const ok = await appConfirm({
                                tone: "danger",
                                title: `Hapus Mapping ${m.city}?`,
                                message: `Mapping kota "${m.city}" → ${m.tsName} akan dihapus dari Master Data.`,
                                confirmLabel: "Ya, Hapus",
                              });
                              if (!ok) return;
                              const next = await deleteCityTsMapping(m.id);
                              setMappings(next);
                              if (editingMappingId === m.id) {
                                setEditingMappingId(null);
                                setMapCity("");
                              }
                              onToast("Mapping dihapus.");
                            }}
                            title={`Hapus mapping ${m.city}`}
                          >
                            <Trash2 size={12} /> Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </div>
      )}

      {/* TAB 4: PENGATURAN REKENING REFUND FC */}
      {tab === "banks" && (
        <div className="dual-col-panel-grid">
          <article className="panel">
            <h2 className="panel-title">Tambah Rekening Tujuan Refund</h2>
            <p className="muted-text" style={{ marginTop: 4, fontSize: 12.5 }}>
              Rekening yang ditandai <strong>Default</strong> otomatis terpilih pertama kali saat FC
              melakukan Reject &amp; Minta Refund TF di Report Expenses.
            </p>
            <form onSubmit={(e) => void handleSaveBank(e)} style={{ marginTop: 12 }}>
              <div className="input-group">
                <label>Nama Bank:</label>
                <input
                  placeholder="Contoh: BCA / Mandiri / BRI / BNI"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nomor Rekening:</label>
                <input
                  placeholder="Contoh: 1234567890"
                  value={bankNumber}
                  onChange={(e) => setBankNumber(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nama Pemilik Rekening (Atas Nama):</label>
                <input
                  placeholder="Contoh: Siti Firdaus"
                  value={bankHolder}
                  onChange={(e) => setBankHolder(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Keterangan (Opsional):</label>
                <input
                  placeholder="Contoh: Kas Operasional FC"
                  value={bankNotes}
                  onChange={(e) => setBankNotes(e.target.value)}
                />
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "#0f172a",
                  marginBottom: 14,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  className="exp-bulk-checkbox"
                  checked={bankIsDefault}
                  onChange={(e) => setBankIsDefault(e.target.checked)}
                />
                Jadikan rekening default saat Reject &amp; Minta Refund TF
              </label>

              <button type="submit" className="btn-primary-action">
                <Save size={14} /> Simpan Rekening
              </button>
            </form>
          </article>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Daftar Rekening Refund Tersimpan</h2>
              <span className="count-pill">{refundBanks.length} Rekening</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Bank &amp; No. Rekening</th>
                    <th>Nama Pemilik</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {refundBanks.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                        Belum ada rekening refund terdaftar. Tambahkan di formulir sebelah kiri.
                      </td>
                    </tr>
                  ) : (
                    refundBanks.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.bankName}</strong>
                          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 12.5 }}>
                            {b.accountNumber}
                          </div>
                          {b.notes && <small className="muted-text">{b.notes}</small>}
                        </td>
                        <td>
                          <strong>{b.accountHolder}</strong>
                        </td>
                        <td>
                          {b.isDefault ? (
                            <span className="org-bank-default-pill">
                              <Check size={11} /> Default
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={async () => {
                                const next = await setDefaultRefundBankAccount(b.id, account.name);
                                setRefundBanks(next);
                                onToast(
                                  `${b.bankName} (${b.accountNumber}) dijadikan rekening default!`
                                );
                              }}
                            >
                              Jadikan Default
                            </button>
                          )}
                        </td>
                        <td>
                          <div className="action-buttons-cell">
                            <button
                              type="button"
                              className="btn-table-action outline"
                              onClick={() => {
                                setEditBankModal(b);
                                setEditBankName(b.bankName);
                                setEditBankNumber(b.accountNumber);
                                setEditBankHolder(b.accountHolder);
                                setEditBankNotes(b.notes || "");
                                setEditBankIsDefault(b.isDefault);
                              }}
                            >
                              <Edit2 size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn-table-action danger"
                              onClick={async () => {
                                const ok = await appConfirm({
                                  tone: "danger",
                                  title: `Hapus Rekening ${b.bankName}?`,
                                  message: `Rekening ${b.bankName} - ${b.accountNumber} a.n. ${b.accountHolder} akan dihapus dari daftar.`,
                                  confirmLabel: "Ya, Hapus",
                                });
                                if (!ok) return;
                                const next = await deleteRefundBankAccount(b.id, account.name);
                                setRefundBanks(next);
                                onToast("Rekening dihapus.");
                              }}
                            >
                              <Trash2 size={12} /> Hapus
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </article>
        </div>
      )}

      {/* TAB 5: UPLOAD GAMBAR TANDA TANGAN (TTD) PER USER */}
      {tab === "signatures" && (
        <div className="dual-col-panel-grid">
          <article className="panel">
            <h2 className="panel-title">Upload Gambar Tanda Tangan User</h2>
            <p className="muted-text" style={{ marginTop: 4, fontSize: 12.5 }}>
              Setiap user juga bisa upload gambar TTD-nya sendiri lewat menu{" "}
              <strong>Edit Data Diri Saya</strong> di pojok kanan atas akun masing-masing. Di sini
              FC/Admin bisa membantu upload untuk user yang belum punya TTD (user yang sudah punya
              TTD otomatis disembunyikan dari pilihan).
            </p>

            <div className="input-group" style={{ marginTop: 14 }}>
              <label>Pilih User yang Belum Memiliki TTD ({accountsWithoutSignature.length}):</label>
              <SearchableSelect
                value={sigTargetUserId}
                onChange={setSigTargetUserId}
                placeholder={
                  accountsWithoutSignature.length === 0
                    ? "Semua user sudah memiliki TTD"
                    : "Cari nama atau role user..."
                }
                options={accountsWithoutSignature.map((a) => ({
                  value: a.code || a.id,
                  label: `${a.name} (${a.role}${a.area ? ` - ${a.area}` : ""})`,
                }))}
              />
            </div>

            <div className="input-group">
              <label>Upload Gambar Tanda Tangan (PNG / JPG):</label>
              <label
                className="btn-soft-action"
                style={{
                  cursor: !sigTargetUserId || uploadingSig ? "not-allowed" : "pointer",
                  opacity: !sigTargetUserId || uploadingSig ? 0.55 : 1,
                  width: "fit-content",
                }}
              >
                <Upload size={14} />{" "}
                {uploadingSig ? "Menyimpan Gambar TTD..." : "Pilih & Upload Gambar TTD"}
                <input
                  type="file"
                  accept="image/*"
                  disabled={!sigTargetUserId || uploadingSig}
                  style={{ display: "none" }}
                  onChange={(e) => void handleUploadUserSig(e)}
                />
              </label>
              {!sigTargetUserId && accountsWithoutSignature.length > 0 && (
                <small className="muted-text" style={{ display: "block", marginTop: 5 }}>
                  Pilih nama user di atas terlebih dahulu sebelum upload gambar TTD.
                </small>
              )}
            </div>
          </article>

          <article className="panel">
            <div className="panel-top-row" style={{ flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h2 className="panel-title">Daftar Tanda Tangan Tersimpan</h2>
                <span className="count-pill">{filteredSignatures.length} User</span>
              </div>
              <div className="skp-search-input-wrap" style={{ minWidth: 210 }}>
                <Search size={14} />
                <input
                  placeholder="Cari nama, role, atau kode..."
                  value={sigSearch}
                  onChange={(e) => setSigSearch(e.target.value)}
                />
              </div>
            </div>

            {filteredSignatures.length === 0 ? (
              <div className="muted-text" style={{ textAlign: "center", padding: 28 }}>
                {userSignatures.length === 0
                  ? "Belum ada gambar tanda tangan yang diupload. Pilih user di sebelah kiri atau upload mandiri dari Edit Data Diri."
                  : `Tidak ditemukan TTD dengan pencarian "${sigSearch}".`}
              </div>
            ) : (
              <div className="org-sig-grid">
                {filteredSignatures.map((sig) => (
                  <div key={sig.id} className="org-sig-card">
                    <div>
                      <strong style={{ fontSize: 13 }}>{sig.userName}</strong>
                      <div className="muted-text" style={{ fontSize: 11.5 }}>
                        {sig.userRole} • {sig.userCode}
                      </div>
                    </div>
                    <div className="org-sig-canvas-box">
                      {sig.signatureDataUrl ? (
                        <img src={sig.signatureDataUrl} alt={`TTD ${sig.userName}`} />
                      ) : (
                        <small className="muted-text">{sig.signatureName}</small>
                      )}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <label
                        className="btn-table-action outline"
                        style={{ cursor: "pointer", margin: 0 }}
                      >
                        <Upload size={11} /> Ganti
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          style={{ display: "none" }}
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (!f) return;
                            const next = await uploadAndSaveUserSignature(
                              {
                                userCode: sig.userCode,
                                userName: sig.userName,
                                userRole: sig.userRole,
                              },
                              f,
                              account.name
                            );
                            setUserSignatures(next);
                            onToast(`Gambar TTD ${sig.userName} berhasil diganti!`);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-table-action danger"
                        onClick={async () => {
                          const ok = await appConfirm({
                            tone: "danger",
                            title: `Hapus TTD ${sig.userName}?`,
                            message: `Gambar tanda tangan milik ${sig.userName} akan dihapus dari sistem.`,
                            confirmLabel: "Ya, Hapus",
                          });
                          if (!ok) return;
                          const next = await deleteUserSignature(sig.id, account.name);
                          setUserSignatures(next);
                          onToast(`TTD ${sig.userName} dihapus.`);
                        }}
                      >
                        <Trash2 size={11} /> Hapus
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>
      )}

      {/* TAB 6: PENGATURAN KOP SURAT FORMAL & LOGO PERUSAHAAN */}
      {tab === "letterhead" && (
        <div className="dual-col-panel-grid">
          <article className="panel">
            <h2 className="panel-title">Identitas Kop Surat Resmi Perusahaan</h2>
            <p className="muted-text" style={{ marginTop: 4, fontSize: 12.5 }}>
              Pengaturan ini otomatis dipakai sebagai <strong>Kop Surat Formal</strong> di seluruh
              dokumen PDF (SKP, Surat Cuti, SKD, Tukar Off, Adjustment, Laporan Expenses, dan
              Rekap).
            </p>

            <form onSubmit={(e) => void handleSaveLetterhead(e)} style={{ marginTop: 12 }}>
              <div className="input-group">
                <label>Logo Perusahaan (PNG / JPG / SVG):</label>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <label
                    className="btn-soft-action"
                    style={{ cursor: uploadingLogo ? "wait" : "pointer", margin: 0 }}
                  >
                    <Upload size={14} />{" "}
                    {uploadingLogo
                      ? "Mengupload Logo..."
                      : letterhead.logoDataUrl
                      ? "Ganti Logo Perusahaan"
                      : "Pilih & Upload Logo"}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingLogo}
                      style={{ display: "none" }}
                      onChange={(e) => void handleLogoPick(e)}
                    />
                  </label>
                  {letterhead.logoDataUrl && (
                    <>
                      <small className="text-green" style={{ fontWeight: 600 }}>
                        ✓ {letterhead.logoName || "Logo aktif"}
                      </small>
                      <button
                        type="button"
                        className="btn-table-action danger"
                        onClick={async () => {
                          const cleared: CompanyLetterheadConfig = {
                            ...letterhead,
                            logoKey: undefined,
                            logoName: undefined,
                            logoDataUrl: undefined,
                          };
                          setLetterhead(cleared);
                          const saved = await saveLetterheadConfig(cleared, account.name);
                          setLetterhead(saved);
                          onToast("Logo perusahaan dihapus dari Kop Surat.");
                        }}
                      >
                        <Trash2 size={12} /> Hapus Logo
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="input-group">
                <label>Nama Perusahaan:</label>
                <input
                  placeholder="Contoh: PT. GFF BLESSCOM INDONESIA"
                  value={letterhead.companyName}
                  onChange={(e) =>
                    setLetterhead((prev) => ({ ...prev, companyName: e.target.value }))
                  }
                  required
                />
              </div>

              <div className="input-group">
                <label>Subjudul / Divisi:</label>
                <input
                  placeholder="Contoh: FieldForce Operations & Trade Marketing"
                  value={letterhead.divisionSubtitle}
                  onChange={(e) =>
                    setLetterhead((prev) => ({ ...prev, divisionSubtitle: e.target.value }))
                  }
                />
              </div>

              <div className="input-group">
                <label>Alamat Perusahaan:</label>
                <textarea
                  rows={2}
                  placeholder="Contoh: Jl. Raya Industri No. 88, Surabaya, Jawa Timur 60111"
                  value={letterhead.address}
                  onChange={(e) => setLetterhead((prev) => ({ ...prev, address: e.target.value }))}
                />
              </div>

              <div className="input-row-dual">
                <div className="input-group">
                  <label>No. Telepon:</label>
                  <input
                    placeholder="Contoh: (031) 555-0199"
                    value={letterhead.phone}
                    onChange={(e) => setLetterhead((prev) => ({ ...prev, phone: e.target.value }))}
                  />
                </div>
                <div className="input-group">
                  <label>Email:</label>
                  <input
                    placeholder="Contoh: operasional@gffblesscom.co.id"
                    value={letterhead.email}
                    onChange={(e) => setLetterhead((prev) => ({ ...prev, email: e.target.value }))}
                  />
                </div>
              </div>

              <div className="input-group">
                <label>Website:</label>
                <input
                  placeholder="Contoh: www.daysheet.id"
                  value={letterhead.website}
                  onChange={(e) => setLetterhead((prev) => ({ ...prev, website: e.target.value }))}
                />
              </div>

              <button type="submit" className="btn-primary-action" disabled={savingLetterhead}>
                <Save size={14} /> {savingLetterhead ? "Menyimpan..." : "Simpan Kop Surat Formal"}
              </button>
            </form>
          </article>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Live Preview Kop Surat Formal</h2>
              <span className="count-pill">Tampilan PDF</span>
            </div>

            <div className="org-letterhead-preview-paper">
              <div className="org-letterhead-preview-top">
                <div className="org-letterhead-logo-box">
                  {letterhead.logoDataUrl ? (
                    <img src={letterhead.logoDataUrl} alt="Logo Perusahaan" />
                  ) : (
                    <Building2 size={28} color="#1d4ed8" />
                  )}
                </div>
                <div className="org-letterhead-preview-info">
                  <h3>{letterhead.companyName || "NAMA PERUSAHAAN"}</h3>
                  {letterhead.divisionSubtitle && (
                    <div className="org-letterhead-preview-sub">{letterhead.divisionSubtitle}</div>
                  )}
                  <div className="org-letterhead-preview-meta">
                    {letterhead.address || "Alamat lengkap perusahaan..."}
                    <br />
                    {[
                      letterhead.phone ? `Telp. ${letterhead.phone}` : "",
                      letterhead.email ? `Email: ${letterhead.email}` : "",
                      letterhead.website ? `Web: ${letterhead.website}` : "",
                    ]
                      .filter(Boolean)
                      .join("  |  ")}
                  </div>
                </div>
              </div>
              <div className="org-letterhead-double-rule" />

              <div style={{ marginTop: 16, fontSize: 12, color: "#334155", lineHeight: 1.6 }}>
                <div style={{ textAlign: "center", fontWeight: 800, color: "#0f2952", fontSize: 13.5 }}>
                  SURAT PENGAJUAN / KERJASAMA RESMI
                </div>
                <div style={{ textAlign: "center", fontSize: 11, color: "#64748b", marginBottom: 12 }}>
                  Nomor: DOC-2026-0001
                </div>
                <p style={{ margin: "0 0 8px" }}>
                  Dengan hormat, dokumen ini dicetak otomatis menggunakan Kop Surat Formal &amp;
                  Tanda Tangan Digital yang dikonfigurasi pada menu <strong>Setting</strong>.
                </p>
                <div
                  style={{
                    marginTop: 14,
                    paddingTop: 10,
                    borderTop: "1px dashed #e2e8f0",
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 10.5,
                    color: "#64748b",
                  }}
                >
                  <span>Copyright © {new Date().getFullYear()} daysheet.id</span>
                  <span>Hal. 1 / 1</span>
                </div>
              </div>
            </div>
          </article>
        </div>
      )}

      {/* Modal Edit Rekening Refund */}
      {editBankModal && (
        <div className="modal-backdrop" onClick={() => setEditBankModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Edit Rekening Refund ({editBankModal.bankName})</h3>
              <button className="close-btn" onClick={() => setEditBankModal(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveEditBank(e)}>
              <div className="input-group">
                <label>Nama Bank:</label>
                <input
                  value={editBankName}
                  onChange={(e) => setEditBankName(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nomor Rekening:</label>
                <input
                  value={editBankNumber}
                  onChange={(e) => setEditBankNumber(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nama Pemilik Rekening (Atas Nama):</label>
                <input
                  value={editBankHolder}
                  onChange={(e) => setEditBankHolder(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Keterangan (Opsional):</label>
                <input
                  value={editBankNotes}
                  onChange={(e) => setEditBankNotes(e.target.value)}
                />
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "#0f172a",
                  marginBottom: 14,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  className="exp-bulk-checkbox"
                  checked={editBankIsDefault}
                  onChange={(e) => setEditBankIsDefault(e.target.checked)}
                />
                Jadikan rekening default saat Reject &amp; Minta Refund TF
              </label>
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditBankModal(null)}
                >
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  <Save size={14} /> Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {skuModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>{editingSkuId ? "Edit Master SKU" : "Tambah Master SKU Baru"}</h3>
              <button
                className="close-btn"
                onClick={() => {
                  setSkuModal(false);
                  setEditingSkuId(null);
                }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddSku}>
              <div className="input-group">
                <label>Barcode:</label>
                <input
                  placeholder="899..."
                  value={skuBarcode}
                  onChange={(e) => setSkuBarcode(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Item Name:</label>
                <input
                  placeholder="Contoh: PANADOL EXTRA 10S"
                  value={skuName}
                  onChange={(e) => setSkuName(e.target.value)}
                  required
                />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn-secondary" onClick={() => setSkuModal(false)}>
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  Simpan SKU
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
