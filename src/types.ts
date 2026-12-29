export type AccountLevel = "master" | "admin" | "user";

export type OperationalRole =
  | "ALL"
  | "FC"
  | "MD"
  | "MDPS"
  | "Salesman"
  | "TS"
  | "KAM";

export type ModuleKey =
  | "dashboard"
  | "attendance"
  | "leave"
  | "skp"
  | "programs"
  | "expenses"
  | "violations"
  | "reports"
  | "users"
  | "master-data"
  | "settings";

export interface DemoAccount {
  id: string;
  name: string;
  initials: string;
  level: AccountLevel;
  role: OperationalRole;
  division: string;
  area: string;
  code?: string;
  username?: string;
  password?: string;
  phone?: string;
  position?: string;
  gender?: "Laki-laki" | "Perempuan";
  address?: string;
  mapsUrl?: string;
  joinDate?: string;
}

export interface NavigationItem {
  key: ModuleKey;
  label: string;
  description: string;
  subItems?: string[];
}

export interface NavigationGroup {
  label: string;
  items: NavigationItem[];
}

export type RequestStatus =
  | "Draft"
  | "Pending"
  | "FC Review"
  | "Approved"
  | "Rejected"
  | "Menunggu HO TTD"
  | "Final Approved"
  | "Cancelled";

export type LeaveType =
  | "annual_leave"
  | "sick"
  | "off_swap"
  | "adjustment"
  | "cancellation";

export interface LeaveRequest {
  id: string;
  employee: string;
  userCode?: string;
  role: OperationalRole;
  area: string;
  type: LeaveType;
  typeLabel: string;
  dates: string;
  startDate?: string;
  endDate?: string;
  swapOriginalDate?: string;
  swapTargetDate?: string;
  adjustmentTime?: string;
  days: number;
  reason: string;
  status: RequestStatus;
  updatedAt: string;
  evidenceUrl?: string;
  evidenceKey?: string;
  evidenceDataUrl?: string;
  fcSignature?: string;
  hoSignatureUploaded?: boolean;
  hoSignedFileKey?: string;
  hoSignedFileName?: string;
  hoSignedFileDataUrl?: string;
  rejectionReason?: string;
  balanceDeducted?: boolean;
}

export interface ExpenseClaim {
  id: string;
  employee: string;
  userCode?: string;
  role: OperationalRole;
  position: string;
  area: string;
  type: "ATK" | "Parkir" | "PARKIR" | "PRINT";
  amount: number;
  date: string;
  periodKey?: string;
  receiptPhoto?: string;
  receiptKey?: string;
  receiptName?: string;
  status: "Draft" | "Pending" | "Approved" | "Rejected" | "Proses" | "Selesai";
  transferProof?: string;
  transferProofKey?: string;
  transferProofName?: string;
  notes?: string;
  rejectionReason?: string;
  createdAt?: string;
  refundRequired?: boolean;
  refundStatus?: "waiting_user" | "submitted" | "verified";
  refundBankInfo?: string;
  refundProofKey?: string;
  refundProofName?: string;
  refundSubmittedAt?: string;
  refundVerifiedAt?: string;
  refundVerifiedBy?: string;
}

export interface MonthlyAttendanceRecord {
  no: number;
  name: string;
  masterHff?: string;
  area: string;
  role: OperationalRole;
  email?: string;
  days: Record<number, "1" | "OFF" | "C" | "SKD" | "i" | "-">;
  hk: number;
  drc: number;
  cuti: number;
  off: number;
  s: number;
  total: number;
}

export interface SkuItem {
  id: string;
  barcode: string;
  itemName: string;
  brand?: string;
  active?: boolean;
}

export interface SkpSelectedSku {
  skuId: string;
  barcode: string;
  itemName: string;
}

export type SkpProgramType = "Rafraksi" | "Promo Fund" | "Visibility" | "Rebate";

export type SkpStatus =
  | "Draft FC"
  | "Draft Salesman"
  | "Revisi dari TS"
  | "Pengajuan Toko Baru"
  | "Menunggu TTD TS"
  | "Sudah TTD"
  | "Menunggu Review TTD Toko"
  | "TTD Toko Disetujui"
  | "Menunggu Verifikasi FC"
  | "Program Jalan"
  | "Program Tidak Jalan"
  | "Ditolak FC";

export type SkpRevisionStage =
  | "TS_TO_FC"
  | "FC_RESUBMIT_TS"
  | "FC_TO_SALESMAN"
  | "SALESMAN_RESUBMIT"
  | "FC_TO_SALESMAN_STORE_SIGN"
  | "SALESMAN_RESUBMIT_STORE_SIGN";

export interface SkpRevisionFieldDiff {
  field: string;
  before: string;
  after: string;
}

export interface SkpRevisionFileRef {
  id: string;
  key: string;
  name: string;
}

export interface SkpRevisionEntry {
  id: string;
  at: string;
  actorName: string;
  actorRole: string;
  stage: SkpRevisionStage;
  stageLabel: string;
  note: string;
  fromStatus?: SkpStatus;
  toStatus?: SkpStatus;
  fieldChanges?: SkpRevisionFieldDiff[];
  beforeFiles?: SkpRevisionFileRef[];
  afterFiles?: SkpRevisionFileRef[];
  beforeSnapshot?: Record<string, string>;
}

export interface SkpProofFile {
  id: string;
  key: string;
  name: string;
  dataUrl?: string;
  uploadedAt?: string;
}

export interface SkpDocument {
  id: string;
  skpNumber: string;
  store: string;
  city: string;
  program: string;
  programType: SkpProgramType;
  taNumber?: string;
  mechanism?: string;
  periodStart: string;
  periodEnd: string;
  budgetNumber: string;
  budgetAmount: number;
  ts: string;
  tsCode?: string;
  salesman: string;
  salesmanCode?: string;
  selectedSkus: SkpSelectedSku[];
  status: SkpStatus;
  claimStatus: "Belum" | "Sudah";
  claimAmount?: number;
  /** Batas maksimal klaim (hari setelah periode selesai). null = tidak ada batas klaim. */
  claimDeadlineDays?: number | null;
  notRunningReason?: string;
  isAdditionalStore?: boolean;
  /** Anti-tabrakan multi-TS: akun TS yang sedang keep/review (tetap pinned saat revisi & kirim ulang) */
  tsReviewerCode?: string;
  tsReviewerName?: string;
  tsReviewClaimedAt?: string;
  /** Identitas akun TS yang benar-benar menandatangani SKP */
  tsSignedByCode?: string;
  tsSignedByName?: string;
  tsSignature?: string;
  tsSignedAt?: string;
  signedProofKey?: string;
  signedProofName?: string;
  signedProofDataUrl?: string;
  signedProofFiles?: SkpProofFile[];
  archivedProofFiles?: SkpProofFile[];
  /** File SKP yang sudah ditandatangani Toko (diupload Salesman PIC -> direview FC sebelum Lapor Jalan/Tidak Jalan) */
  storeSignedFiles?: SkpProofFile[];
  storeSignedArchivedFiles?: SkpProofFile[];
  storeSignedAt?: string;
  storeSignedApprovedAt?: string;
  storeSignedApprovedBy?: string;
  fcVerified?: boolean;
  revisionHistory?: SkpRevisionEntry[];
  createdAt?: string;
}

export interface ProgramTrackerPhoto {
  id: string;
  key: string;
  name: string;
  dataUrl?: string;
  uploadedAt?: string;
}

export interface ProgramTrackerRevisionEntry {
  id: string;
  at: string;
  actorName: string;
  actorRole: string;
  stage: "FC_TO_MANPOWER" | "MANPOWER_RESUBMIT";
  stageLabel: string;
  note: string;
  beforePhotos?: Array<{ id: string; key: string; name: string }>;
  afterPhotos?: Array<{ id: string; key: string; name: string }>;
}

export interface ProgramTrackerTask {
  id: string;
  title: string;
  programType: string;
  periodStart: string;
  periodEnd: string;
  budgetAmount: number;
  city: string;
  tsName: string;
  targetStore: string;
  targetRoles: OperationalRole[];
  skpNumber?: string;
  isAutoFromSkp?: boolean;
  createdByName?: string;
  createdAt?: string;
}

export interface ProgramTrackerItem {
  id: string;
  taskId?: string;
  skpNumber?: string;
  reportDate?: string;
  store: string;
  owner: string;
  ownerCode?: string;
  ownerRole?: OperationalRole;
  city: string;
  program: string;
  programType?: string;
  period?: string;
  budgetAmount?: number;
  tsName?: string;
  targetRoles?: OperationalRole[];
  status: "Jalan" | "Tidak Jalan";
  verificationStatus?: "Draft" | "Menunggu Verifikasi" | "Terverifikasi" | "Revisi";
  verifiedBy?: string;
  verifiedAt?: string;
  claim: "Sudah" | "Belum" | "—";
  photos: string[];
  photoKeys?: string[];
  photoFiles?: ProgramTrackerPhoto[];
  archivedPhotoFiles?: ProgramTrackerPhoto[];
  revisionHistory?: ProgramTrackerRevisionEntry[];
  notes: string;
  lastUpdated: string;
}

export interface ViolationRecord {
  id: string;
  employee: string;
  userCode?: string;
  role: OperationalRole;
  area: string;
  date: string;
  category: "Absensi" | "Cuti" | "Program" | "Aturan Kerja";
  description: string;
  severity: "Ringan" | "Sedang" | "Berat";
  evidence?: string;
  evidenceKey?: string;
  evidenceName?: string;
  recordedBy?: string;
}

export interface ManpowerMaster {
  role: OperationalRole;
  userCode: string;
  fullName: string;
  area: string;
  position: string;
  joinDate: string;
  phone: string;
  address: string;
  email?: string;
  offDay?: string;
  status: "Aktif" | "Nonaktif";
}

export interface HolidayItem {
  id: string;
  date: string;
  name: string;
  scope: "Nasional" | "Area";
  areaCode?: string;
}

export type WeeklyOffDivision = "FC" | "MD" | "MDPS" | "Salesman";

/**
 * Jadwal hari libur mingguan (OFF) per bulan (YYYY-MM) per masing-masing orang.
 * offDatesByUser: key = userCode/username lowercase -> daftar nomor tanggal libur (1..31).
 */
export interface WeeklyOffSchedule {
  yearMonth: string; // e.g. "2026-12"
  offDatesByUser: Record<string, number[]>;
  /** Opsional fallback lama per divisi (0=Min..6=Sab) */
  daysByDivision?: Record<WeeklyOffDivision, number[]>;
  updatedBy?: string;
  updatedAt?: string;
}

/**
 * Aturan carry-over & kuota cuti tahunan per tahun (diatur oleh Administrator).
 */
export interface CarryOverPolicy {
  year: number;
  annualQuota: number;        // default 12 hari/tahun
  maxCarryOverDays: number;   // default 2 hari sisa tahun lalu
  validUntilMonth: number;    // 0 = nonaktif, 1..12 = berlaku s/d akhir bulan tsb (default 3 = Maret)
  maxDaysPerMonth: number;    // default 2 hari/bulan
  updatedBy?: string;
  updatedAt?: string;
}

export interface CityTsMapping {
  id: string;
  city: string;
  tsCode: string;
  tsName: string;
  areaGroup?: string;
}

export interface SellOutRecord {
  id: string;
  periodKey: string;
  area: string;
  storeName: string;
  barcode: string;
  skuId?: string;
  itemName: string;
  qty: number;
  valueAmount: number;
  uploadedBy: string;
  sourceFile?: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  targetRole?: OperationalRole | "ALL";
  targetUserCode?: string;
  title: string;
  body: string;
  moduleKey: ModuleKey;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  module: string;
  detail: string;
  createdAt: string;
}
