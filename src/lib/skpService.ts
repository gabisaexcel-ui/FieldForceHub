import { resolveTsForCity } from "./masterDataService";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type {
  DemoAccount,
  SkpDocument,
  SkpProgramType,
  SkpProofFile,
  SkpRevisionEntry,
  SkpRevisionFieldDiff,
  SkpSelectedSku,
  SkpStatus,
} from "../types";

const SKP_STORAGE_KEY = "fieldforce:skp_documents";

export function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function diffIsoDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00`);
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export interface SkpPeriodLifecycle {
  phase: "upcoming" | "running" | "ending_soon" | "ended";
  isEnded: boolean;
  canClaim: boolean;
  isClaimExpired: boolean;
  hasClaimDeadline: boolean;
  claimDeadlineDays: number | null;
  displayStatus: string;
  needsClaimAlert: boolean;
  daysUntilStart: number;
  daysRemaining: number;
  daysSinceEnded: number;
  claimDeadlineLeft: number | null;
  countdownLabel: string;
  badgeTone:
    | "upcoming"
    | "running"
    | "ending"
    | "claim_now"
    | "completed_claimed"
    | "ended_muted";
}

export function getSkpPeriodLifecycle(
  doc: Pick<
    SkpDocument,
    "periodStart" | "periodEnd" | "status" | "claimStatus" | "claimDeadlineDays"
  >,
  todayIso = getLocalTodayIso()
): SkpPeriodLifecycle {
  const start = (doc.periodStart || "").slice(0, 10);
  const end = (doc.periodEnd || "").slice(0, 10);
  const isRunningProgram = doc.status === "Program Jalan";
  const isClaimed = doc.claimStatus === "Sudah";
  const resolvedDeadline: number | null =
    doc.claimDeadlineDays === undefined
      ? 30
      : doc.claimDeadlineDays === null || doc.claimDeadlineDays <= 0
      ? null
      : Math.floor(doc.claimDeadlineDays);
  const hasClaimDeadline = resolvedDeadline !== null;

  if (end && todayIso > end) {
    const daysSinceEnded = Math.max(1, diffIsoDays(end, todayIso));
    const claimDeadlineLeft =
      resolvedDeadline !== null ? resolvedDeadline - daysSinceEnded : null;
    const isClaimExpired =
      isRunningProgram && !isClaimed && claimDeadlineLeft !== null && claimDeadlineLeft < 0;
    const displayStatus = isRunningProgram ? "Program Selesai" : doc.status;
    const needsClaimAlert = isRunningProgram && !isClaimed && !isClaimExpired;
    const badgeTone = isRunningProgram
      ? isClaimed
        ? "completed_claimed"
        : isClaimExpired
        ? "ended_muted"
        : "claim_now"
      : "ended_muted";

    let countdownLabel = `Berakhir ${daysSinceEnded} hr lalu`;
    if (isRunningProgram) {
      if (isClaimed) {
        countdownLabel = `Selesai ${daysSinceEnded} hr lalu`;
      } else if (claimDeadlineLeft === null) {
        countdownLabel = `Selesai ${daysSinceEnded} hr lalu • Tanpa batas klaim`;
      } else if (claimDeadlineLeft > 0) {
        countdownLabel = `Selesai ${daysSinceEnded} hr lalu • Batas klaim ${claimDeadlineLeft} hr`;
      } else if (claimDeadlineLeft === 0) {
        countdownLabel = `Selesai ${daysSinceEnded} hr lalu • Batas klaim hari ini`;
      } else {
        countdownLabel = `Selesai ${daysSinceEnded} hr lalu • Lewat batas ${resolvedDeadline} hr`;
      }
    }

    return {
      phase: "ended",
      isEnded: true,
      canClaim: isRunningProgram && (!isClaimExpired || isClaimed),
      isClaimExpired,
      hasClaimDeadline,
      claimDeadlineDays: resolvedDeadline,
      displayStatus,
      needsClaimAlert,
      daysUntilStart: 0,
      daysRemaining: 0,
      daysSinceEnded,
      claimDeadlineLeft,
      countdownLabel,
      badgeTone,
    };
  }

  if (start && todayIso < start) {
    const daysUntilStart = Math.max(1, diffIsoDays(todayIso, start));
    const daysRemaining = end ? Math.max(0, diffIsoDays(todayIso, end)) : 0;
    return {
      phase: "upcoming",
      isEnded: false,
      canClaim: false,
      isClaimExpired: false,
      hasClaimDeadline,
      claimDeadlineDays: resolvedDeadline,
      displayStatus: doc.status,
      needsClaimAlert: false,
      daysUntilStart,
      daysRemaining,
      daysSinceEnded: 0,
      claimDeadlineLeft: resolvedDeadline,
      countdownLabel: `Mulai ${daysUntilStart} hr lagi`,
      badgeTone: "upcoming",
    };
  }

  const daysRemaining = end ? Math.max(0, diffIsoDays(todayIso, end)) : 0;
  const isEndingSoon = daysRemaining <= 3;
  const countdownLabel =
    daysRemaining === 0
      ? "Berakhir hari ini"
      : `Sisa ${daysRemaining} hari lagi`;

  return {
    phase: isEndingSoon ? "ending_soon" : "running",
    isEnded: false,
    canClaim: false,
    isClaimExpired: false,
    hasClaimDeadline,
    claimDeadlineDays: resolvedDeadline,
    displayStatus: doc.status,
    needsClaimAlert: false,
    daysUntilStart: 0,
    daysRemaining,
    daysSinceEnded: 0,
    claimDeadlineLeft: resolvedDeadline,
    countdownLabel,
    badgeTone: isEndingSoon ? "ending" : "running",
  };
}

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

function parseSkpMeta(raw?: string | null): {
  revisionHistory: SkpRevisionEntry[];
  claimDeadlineDays: number | null | undefined;
  tsReviewerCode?: string;
  tsReviewerName?: string;
  tsReviewClaimedAt?: string;
  tsSignedByCode?: string;
  tsSignedByName?: string;
  storeSignedAt?: string;
  storeSignedApprovedAt?: string;
  storeSignedApprovedBy?: string;
} {
  if (!raw || typeof raw !== "string") {
    return { revisionHistory: [], claimDeadlineDays: undefined };
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { revisionHistory: [], claimDeadlineDays: undefined };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return { revisionHistory: parsed, claimDeadlineDays: undefined };
    }
    if (parsed && typeof parsed === "object") {
      const revisionHistory = Array.isArray(parsed.revisionHistory)
        ? parsed.revisionHistory
        : [];
      const hasDeadlineKey = Object.prototype.hasOwnProperty.call(
        parsed,
        "claimDeadlineDays"
      );
      const rawDl = parsed.claimDeadlineDays;
      const claimDeadlineDays = !hasDeadlineKey
        ? undefined
        : rawDl === null || Number(rawDl) <= 0
        ? null
        : Math.floor(Number(rawDl));
      return {
        revisionHistory,
        claimDeadlineDays,
        tsReviewerCode: typeof parsed.tsReviewerCode === "string" ? parsed.tsReviewerCode : undefined,
        tsReviewerName: typeof parsed.tsReviewerName === "string" ? parsed.tsReviewerName : undefined,
        tsReviewClaimedAt:
          typeof parsed.tsReviewClaimedAt === "string" ? parsed.tsReviewClaimedAt : undefined,
        tsSignedByCode: typeof parsed.tsSignedByCode === "string" ? parsed.tsSignedByCode : undefined,
        tsSignedByName: typeof parsed.tsSignedByName === "string" ? parsed.tsSignedByName : undefined,
        storeSignedAt: typeof parsed.storeSignedAt === "string" ? parsed.storeSignedAt : undefined,
        storeSignedApprovedAt:
          typeof parsed.storeSignedApprovedAt === "string" ? parsed.storeSignedApprovedAt : undefined,
        storeSignedApprovedBy:
          typeof parsed.storeSignedApprovedBy === "string" ? parsed.storeSignedApprovedBy : undefined,
      };
    }
  } catch {
    // ignore non-json legacy string
  }
  return {
    revisionHistory: [],
    claimDeadlineDays: undefined,
    tsReviewerCode: undefined,
    tsReviewerName: undefined,
    tsReviewClaimedAt: undefined,
    tsSignedByCode: undefined,
    tsSignedByName: undefined,
    storeSignedAt: undefined,
    storeSignedApprovedAt: undefined,
    storeSignedApprovedBy: undefined,
  };
}

function serializeSkpMeta(doc: {
  revisionHistory?: SkpRevisionEntry[];
  claimDeadlineDays?: number | null;
  tsReviewerCode?: string;
  tsReviewerName?: string;
  tsReviewClaimedAt?: string;
  tsSignedByCode?: string;
  tsSignedByName?: string;
  storeSignedAt?: string;
  storeSignedApprovedAt?: string;
  storeSignedApprovedBy?: string;
}): string | null {
  const hasRev = Boolean(doc.revisionHistory && doc.revisionHistory.length > 0);
  const hasExplicitDeadline = doc.claimDeadlineDays !== undefined;
  const hasTsMeta = Boolean(
    doc.tsReviewerCode ||
      doc.tsReviewerName ||
      doc.tsReviewClaimedAt ||
      doc.tsSignedByCode ||
      doc.tsSignedByName ||
      doc.storeSignedAt ||
      doc.storeSignedApprovedAt ||
      doc.storeSignedApprovedBy
  );
  if (!hasRev && !hasExplicitDeadline && !hasTsMeta) return null;
  const payload: Record<string, any> = {};
  if (hasRev) payload.revisionHistory = doc.revisionHistory;
  if (hasExplicitDeadline) {
    const dl = doc.claimDeadlineDays;
    payload.claimDeadlineDays =
      dl === null || dl === undefined || dl <= 0 ? null : Math.floor(dl);
  }
  if (doc.tsReviewerCode) payload.tsReviewerCode = doc.tsReviewerCode;
  if (doc.tsReviewerName) payload.tsReviewerName = doc.tsReviewerName;
  if (doc.tsReviewClaimedAt) payload.tsReviewClaimedAt = doc.tsReviewClaimedAt;
  if (doc.tsSignedByCode) payload.tsSignedByCode = doc.tsSignedByCode;
  if (doc.tsSignedByName) payload.tsSignedByName = doc.tsSignedByName;
  if (doc.storeSignedAt) payload.storeSignedAt = doc.storeSignedAt;
  if (doc.storeSignedApprovedAt) payload.storeSignedApprovedAt = doc.storeSignedApprovedAt;
  if (doc.storeSignedApprovedBy) payload.storeSignedApprovedBy = doc.storeSignedApprovedBy;
  return JSON.stringify(payload);
}

export function isSkpHeldByActor(
  doc: Pick<SkpDocument, "tsReviewerCode" | "tsReviewerName">,
  actor: DemoAccount
): boolean {
  const actorCode = (actor.code || actor.username || actor.id || "").trim().toLowerCase();
  const actorName = (actor.name || "").trim().toLowerCase();
  const docCode = (doc.tsReviewerCode || "").trim().toLowerCase();
  const docName = (doc.tsReviewerName || "").trim().toLowerCase();
  if (!docCode && !docName) return false;
  return Boolean((docCode && actorCode && docCode === actorCode) || (docName && actorName && docName === actorName));
}

export function isSkpSignedByActor(
  doc: Pick<SkpDocument, "tsSignedByCode" | "tsSignedByName" | "tsReviewerCode" | "tsReviewerName">,
  actor: DemoAccount
): boolean {
  const actorCode = (actor.code || actor.username || actor.id || "").trim().toLowerCase();
  const actorName = (actor.name || "").trim().toLowerCase();
  const signCode = (doc.tsSignedByCode || doc.tsReviewerCode || "").trim().toLowerCase();
  const signName = (doc.tsSignedByName || doc.tsReviewerName || "").trim().toLowerCase();
  if (!signCode && !signName) return true; // legacy data tanpa signer spesifik
  return Boolean((signCode && actorCode && signCode === actorCode) || (signName && actorName && signName === actorName));
}

function buildSkpSnapshot(doc: SkpDocument): Record<string, string> {
  return {
    "Nama Toko": doc.store || "-",
    Kota: doc.city || "-",
    "Jenis Program": doc.programType || "-",
    "Judul Promo": doc.program || "-",
    "Nomor TA": doc.taNumber || "-",
    Mekanisme: doc.mechanism || "-",
    Periode: `${doc.periodStart} s/d ${doc.periodEnd}`,
    "Nomor Budget": doc.budgetNumber || "-",
    "Nominal Budget": `Rp ${Number(doc.budgetAmount || 0).toLocaleString("id-ID")}`,
    "Salesman PIC": doc.salesman || "-",
    "Produk SKU":
      doc.selectedSkus.length > 0
        ? `${doc.selectedSkus.length} SKU (${doc.selectedSkus.map((s) => s.itemName).join(", ")})`
        : "0 SKU",
  };
}

function diffSkpSnapshots(
  beforeSnap?: Record<string, string>,
  afterSnap?: Record<string, string>
): SkpRevisionFieldDiff[] {
  if (!beforeSnap || !afterSnap) return [];
  const diffs: SkpRevisionFieldDiff[] = [];
  Object.keys(afterSnap).forEach((field) => {
    const bVal = beforeSnap[field] ?? "-";
    const aVal = afterSnap[field] ?? "-";
    if (bVal !== aVal) {
      diffs.push({ field, before: bVal, after: aVal });
    }
  });
  return diffs;
}

function normalizeDocFiles(doc: SkpDocument): SkpProofFile[] {
  if (doc.signedProofFiles && doc.signedProofFiles.length > 0) {
    return doc.signedProofFiles;
  }
  if (doc.signedProofDataUrl || doc.signedProofKey) {
    const key = doc.signedProofKey || doc.signedProofDataUrl || "";
    return [
      {
        id: "proof-legacy-0",
        key,
        name: doc.signedProofName || "Bukti_SKP",
        dataUrl:
          doc.signedProofDataUrl ||
          (key.startsWith("data:") || key.startsWith("http") ? key : undefined),
      },
    ];
  }
  return [];
}

function mergeArchivedFiles(
  existingArchive: SkpProofFile[] | undefined,
  previousFiles: SkpProofFile[]
): SkpProofFile[] {
  const map = new Map<string, SkpProofFile>();
  (existingArchive || []).forEach((f) => {
    if (f && (f.key || f.id)) map.set(f.key || f.id, f);
  });
  previousFiles.forEach((f) => {
    if (f && (f.key || f.id)) map.set(f.key || f.id, f);
  });
  // Simpan maksimal 8 file arsip terbaru
  return Array.from(map.values()).slice(-8);
}

function parseProofFields(rawProof?: string | null, rawPath?: string | null): {
  signedProofKey?: string;
  signedProofName?: string;
  signedProofDataUrl?: string;
  signedProofFiles: SkpProofFile[];
  archivedProofFiles: SkpProofFile[];
  storeSignedFiles: SkpProofFile[];
  storeSignedArchivedFiles: SkpProofFile[];
} {
  if (!rawProof) {
    return {
      signedProofFiles: [],
      archivedProofFiles: [],
      storeSignedFiles: [],
      storeSignedArchivedFiles: [],
    };
  }
  const str = String(rawProof).trim();
  if (!str) {
    return {
      signedProofFiles: [],
      archivedProofFiles: [],
      storeSignedFiles: [],
      storeSignedArchivedFiles: [],
    };
  }

  if (str.startsWith("{") || str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      // Format multi-file v2: { version: 2, files: [...], archivedFiles?: [...], storeSignedFiles?: [...], storeSignedArchivedFiles?: [...] }
      if (parsed && (Array.isArray(parsed.files) || Array.isArray(parsed.storeSignedFiles))) {
        const mapArr = (arr: any[]): SkpProofFile[] =>
          arr
            .filter((f: any) => f && (f.key || f.dataUrl))
            .map((f: any, idx: number) => ({
              id: f.id || `proof-${idx}-${Date.now()}`,
              key: f.key || f.dataUrl || "",
              name: f.name || `Bukti_SKP_${idx + 1}`,
              dataUrl:
                f.dataUrl ||
                (typeof f.key === "string" &&
                (f.key.startsWith("data:") || f.key.startsWith("http"))
                  ? f.key
                  : undefined),
              uploadedAt: f.uploadedAt || undefined,
            }));
        const files = Array.isArray(parsed.files) ? mapArr(parsed.files) : [];
        const archivedFiles = Array.isArray(parsed.archivedFiles)
          ? mapArr(parsed.archivedFiles)
          : [];
        const storeSignedFiles = Array.isArray(parsed.storeSignedFiles)
          ? mapArr(parsed.storeSignedFiles)
          : [];
        const storeSignedArchivedFiles = Array.isArray(parsed.storeSignedArchivedFiles)
          ? mapArr(parsed.storeSignedArchivedFiles)
          : [];
        const first = files[0];
        return {
          signedProofKey: first?.key,
          signedProofName: first?.name,
          signedProofDataUrl: first?.dataUrl,
          signedProofFiles: files,
          archivedProofFiles: archivedFiles,
          storeSignedFiles,
          storeSignedArchivedFiles,
        };
      }
      // Format objek single-file lama
      if (parsed && (parsed.key || parsed.dataUrl)) {
        const single: SkpProofFile = {
          id: "proof-legacy-0",
          key: parsed.key || parsed.dataUrl,
          name: parsed.name || rawPath || "Bukti_SKP",
          dataUrl: parsed.dataUrl || undefined,
        };
        return {
          signedProofKey: single.key,
          signedProofName: single.name,
          signedProofDataUrl: single.dataUrl,
          signedProofFiles: [single],
          archivedProofFiles: [],
          storeSignedFiles: [],
          storeSignedArchivedFiles: [],
        };
      }
    } catch {
      // fall through
    }
  }

  const isDirectUrl =
    str.startsWith("data:") || str.startsWith("http://") || str.startsWith("https://");
  const inferredName =
    rawPath ||
    (isDirectUrl
      ? str.startsWith("data:application/pdf")
        ? "Bukti_SKP.pdf"
        : "Bukti_SKP.jpg"
      : str.split("/").pop()) ||
    "Bukti_SKP";
  const single: SkpProofFile = {
    id: "proof-legacy-0",
    key: str,
    name: inferredName,
    dataUrl: isDirectUrl ? str : undefined,
  };
  return {
    signedProofKey: single.key,
    signedProofName: single.name,
    signedProofDataUrl: single.dataUrl,
    signedProofFiles: [single],
    archivedProofFiles: [],
    storeSignedFiles: [],
    storeSignedArchivedFiles: [],
  };
}

function serializeProofPayload(doc: SkpDocument): {
  signed_skp_proof: string | null;
  signed_document_path: string | null;
} {
  const files = normalizeDocFiles(doc);
  const archived = doc.archivedProofFiles || [];
  const storeSigned = doc.storeSignedFiles || [];
  const storeSignedArchived = doc.storeSignedArchivedFiles || [];

  if (
    files.length === 0 &&
    archived.length === 0 &&
    storeSigned.length === 0 &&
    storeSignedArchived.length === 0
  ) {
    return { signed_skp_proof: null, signed_document_path: null };
  }

  // Batasi total payload dataUrl agar aman disimpan di kolom text Supabase
  // Prioritaskan file aktif (terbaru) & SKP TTD Toko, lalu file arsip
  let runningBytes = 0;
  const MAX_TOTAL_BYTES = 9_500_000;
  const packList = (list: SkpProofFile[]) =>
    list.map((f) => {
      const canEmbed =
        Boolean(f.dataUrl) && runningBytes + (f.dataUrl?.length || 0) <= MAX_TOTAL_BYTES;
      if (canEmbed && f.dataUrl) {
        runningBytes += f.dataUrl.length;
      }
      return {
        id: f.id,
        key: f.key,
        name: f.name,
        dataUrl: canEmbed ? f.dataUrl : undefined,
        uploadedAt: f.uploadedAt,
      };
    });

  const serializedFiles = packList(files);
  const serializedStoreSigned = packList(storeSigned);
  const serializedArchive = packList(archived);
  const serializedStoreSignedArchive = packList(storeSignedArchived);

  const primaryList = files.length > 0 ? files : storeSigned;
  const summaryPath =
    primaryList.length === 0
      ? null
      : primaryList.length === 1
      ? primaryList[0].name
      : `${primaryList.length} file: ${primaryList.map((f) => f.name).join(", ")}`.slice(0, 240);

  return {
    signed_skp_proof: JSON.stringify({
      version: 2,
      files: serializedFiles,
      archivedFiles: serializedArchive,
      storeSignedFiles: serializedStoreSigned,
      storeSignedArchivedFiles: serializedStoreSignedArchive,
    }),
    signed_document_path: summaryPath,
  };
}

export async function fetchSkpDocuments(): Promise<SkpDocument[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("skp_documents")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: SkpDocument[] = data.map((d: any) => {
          const proof = parseProofFields(d.signed_skp_proof, d.signed_document_path);
          const meta = parseSkpMeta(d.program_status);
          return {
            id: d.id,
            skpNumber: d.skp_number,
            store: d.store_name,
            city: d.city,
            program: d.program_type,
            programType: inferProgramType(d.program_type),
            taNumber: d.ta_number || undefined,
            mechanism: d.mechanism || undefined,
            periodStart: d.period_start || new Date().toISOString().split("T")[0],
            periodEnd: d.period_end || new Date().toISOString().split("T")[0],
            budgetNumber: d.budget_number || "-",
            budgetAmount: Number(d.budget_amount || 0),
            ts: d.ts_name || "TS Surabaya & Sekitar (TS1)",
            tsCode: d.ts_code || "TS1",
            salesman: d.salesman_name || "Salesman",
            salesmanCode: d.salesman_code || undefined,
            selectedSkus: Array.isArray(d.selected_skus) ? d.selected_skus : [],
            status: (d.status as SkpStatus) || "Draft FC",
            claimStatus: (d.claim_status as "Belum" | "Sudah") || "Belum",
            claimAmount: d.claim_amount != null ? Number(d.claim_amount) : undefined,
            claimDeadlineDays: meta.claimDeadlineDays,
            tsReviewerCode: meta.tsReviewerCode,
            tsReviewerName: meta.tsReviewerName,
            tsReviewClaimedAt: meta.tsReviewClaimedAt,
            tsSignedByCode: meta.tsSignedByCode,
            tsSignedByName: meta.tsSignedByName,
            notRunningReason: d.not_running_reason || undefined,
            isAdditionalStore: Boolean(d.is_additional_store),
            tsSignature: d.ts_signature || undefined,
            tsSignedAt: d.ts_signed_at || undefined,
            signedProofKey: proof.signedProofKey,
            signedProofName: proof.signedProofName,
            signedProofDataUrl: proof.signedProofDataUrl,
            signedProofFiles: proof.signedProofFiles,
            archivedProofFiles: proof.archivedProofFiles,
            storeSignedFiles: proof.storeSignedFiles,
            storeSignedArchivedFiles: proof.storeSignedArchivedFiles,
            storeSignedAt: meta.storeSignedAt,
            storeSignedApprovedAt: meta.storeSignedApprovedAt,
            storeSignedApprovedBy: meta.storeSignedApprovedBy,
            fcVerified: Boolean(d.fc_verified),
            revisionHistory: meta.revisionHistory,
            createdAt: d.created_at,
          };
        });
        try {
          localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(mapped));
        } catch {
          // Ignore localStorage quota exceeded when large proof dataUrl exists
        }
        return mapped;
      }
    } catch (err) {
      console.warn("fetchSkpDocuments error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(SKP_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

function inferProgramType(val?: string): SkpProgramType {
  const s = (val || "").toLowerCase();
  if (s.includes("promo")) return "Promo Fund";
  if (s.includes("visib")) return "Visibility";
  if (s.includes("rebate")) return "Rebate";
  return "Rafraksi";
}

export function generateSkpNumber(
  programType: SkpProgramType,
  existingList: SkpDocument[],
  periodStart = new Date().toISOString().split("T")[0]
): string {
  const prefixMap: Record<SkpProgramType, string> = {
    Rafraksi: "raf",
    "Promo Fund": "prm",
    Visibility: "vis",
    Rebate: "reb",
  };
  const parts = periodStart.split("-");
  const year = parts[0] || String(new Date().getFullYear());
  const month = parts[1] || String(new Date().getMonth() + 1).padStart(2, "0");
  const existingSet = new Set(existingList.map((d) => d.skpNumber));
  let n = existingList.length + 1;
  let candidate = `${prefixMap[programType]}-${month}-${year}-EJBN-${String(n).padStart(4, "0")}`;
  while (existingSet.has(candidate)) {
    n += 1;
    candidate = `${prefixMap[programType]}-${month}-${year}-EJBN-${String(n).padStart(4, "0")}`;
  }
  return candidate;
}

export interface CreateSkpRowInput {
  store: string;
  city: string;
  programType: SkpProgramType;
  program: string;
  taNumber?: string;
  mechanism?: string;
  periodStart: string;
  periodEnd: string;
  budgetNumber: string;
  budgetAmount: number;
  claimDeadlineDays?: number | null;
  salesman: string;
  salesmanCode?: string;
  selectedSkus: SkpSelectedSku[];
}

export async function createSkpDocumentsBatch(
  rows: CreateSkpRowInput[],
  actor: DemoAccount,
  sendDirectlyToTs = false
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let runningList = [...current];

  const created: SkpDocument[] = rows.map((row, idx) => {
    const tsResolved = resolveTsForCity(row.city);
    const skpNumber = generateSkpNumber(row.programType, runningList, row.periodStart);
    const doc: SkpDocument = {
      id: `skp-${Date.now()}-${idx}`,
      skpNumber,
      store: row.store.trim(),
      city: row.city.trim(),
      program: row.program.trim() || `${row.programType} Program`,
      programType: row.programType,
      taNumber: row.taNumber || "",
      mechanism: row.mechanism || "",
      periodStart: row.periodStart || "2026-09-01",
      periodEnd: row.periodEnd || "2026-09-30",
      budgetNumber: row.budgetNumber.trim(),
      budgetAmount: Number(row.budgetAmount) || 0,
      ts: tsResolved.tsName,
      tsCode: tsResolved.tsCode,
      salesman: row.salesman || "Mochamad Hanif Aziz",
      salesmanCode: row.salesmanCode,
      selectedSkus: row.selectedSkus,
      status: sendDirectlyToTs ? "Menunggu TTD TS" : "Draft FC",
      claimStatus: "Belum",
      claimDeadlineDays: row.claimDeadlineDays === undefined ? 30 : row.claimDeadlineDays,
      createdAt: new Date().toISOString(),
    };
    runningList = [doc, ...runningList];
    return doc;
  });

  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(runningList));

  if (isSupabaseConfigured && supabase && created.length > 0) {
    const { error } = await supabase.from("skp_documents").insert(
      created.map((d) => ({
        skp_number: d.skpNumber,
        store_name: d.store,
        city: d.city,
        program_type: d.program,
        ta_number: d.taNumber || null,
        mechanism: d.mechanism || null,
        period_start: d.periodStart,
        period_end: d.periodEnd,
        budget_number: d.budgetNumber,
        budget_amount: d.budgetAmount,
        ts_code: d.tsCode || null,
        ts_name: d.ts,
        salesman_code: d.salesmanCode || null,
        salesman_name: d.salesman,
        selected_skus: d.selectedSkus,
        status: d.status,
        claim_status: d.claimStatus,
        program_status: serializeSkpMeta(d),
        created_by_name: actor.name,
      }))
    );
    if (error) {
      console.warn("Supabase createSkpDocumentsBatch error:", error.message);
    }
  }

  pushNotification({
    targetRole: sendDirectlyToTs ? "TS" : "FC",
    title: `${created.length} SKP Otomatis Dibuat`,
    body: sendDirectlyToTs
      ? `${created.length} SKP baru dikirim ke TS untuk ditandatangani.`
      : `${created.length} SKP Draft FC berhasil digenerate dan siap direview.`,
    moduleKey: "skp",
  });
  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "GENERATE_SKP",
    module: "SKP Otomatis",
    detail: `Membuat ${created.length} dokumen SKP`,
  });
  notifyChange();
  return runningList;
}

function saveSkpListCache(list: SkpDocument[]) {
  try {
    localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Fallback without heavy dataUrl in localStorage (Supabase + IndexedDB still hold it)
    try {
      const compact = list.map((d) => ({ ...d, signedProofDataUrl: undefined }));
      localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore
    }
  }
}

async function persistSkpUpdate(updated: SkpDocument) {
  if (isSupabaseConfigured && supabase) {
    const proofPayload = serializeProofPayload(updated);
    const { error } = await supabase
      .from("skp_documents")
      .update({
        store_name: updated.store,
        city: updated.city,
        program_type: updated.program,
        ta_number: updated.taNumber || null,
        mechanism: updated.mechanism || null,
        period_start: updated.periodStart,
        period_end: updated.periodEnd,
        ts_code: updated.tsCode || null,
        ts_name: updated.ts,
        salesman_code: updated.salesmanCode || null,
        salesman_name: updated.salesman,
        status: updated.status,
        ts_signature: updated.tsSignature || null,
        ts_signed_at: updated.tsSignedAt || null,
        not_running_reason: updated.notRunningReason || null,
        fc_verified: Boolean(updated.fcVerified),
        claim_status: updated.claimStatus,
        claim_amount: updated.claimAmount ?? null,
        signed_skp_proof: proofPayload.signed_skp_proof,
        signed_document_path: proofPayload.signed_document_path,
        program_status: serializeSkpMeta(updated),
        selected_skus: updated.selectedSkus,
        budget_number: updated.budgetNumber,
        budget_amount: updated.budgetAmount,
        updated_at: new Date().toISOString(),
      })
      .eq("skp_number", updated.skpNumber);
    if (error) {
      console.warn("Supabase persistSkpUpdate error:", error.message);
    }
  }
}

export async function updateSkpDocument(
  id: string,
  updates: CreateSkpRowInput,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  const tsResolved = resolveTsForCity(updates.city);
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      store: updates.store.trim(),
      city: updates.city.trim(),
      programType: updates.programType,
      program: updates.program.trim() || `${updates.programType} Program`,
      taNumber: updates.taNumber || "",
      mechanism: updates.mechanism || "",
      periodStart: updates.periodStart,
      periodEnd: updates.periodEnd,
      budgetNumber: updates.budgetNumber.trim(),
      budgetAmount: Number(updates.budgetAmount) || 0,
      claimDeadlineDays:
        updates.claimDeadlineDays !== undefined
          ? updates.claimDeadlineDays
          : d.claimDeadlineDays,
      ts: tsResolved.tsName,
      tsCode: tsResolved.tsCode,
      salesman: updates.salesman || d.salesman,
      salesmanCode: updates.salesmanCode || d.salesmanCode,
      selectedSkus: updates.selectedSkus,
    };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "EDIT_SKP",
      module: "SKP Otomatis",
      detail: `Edit SKP ${target.skpNumber} (${target.store} - ${target.city})`,
    });
  }
  notifyChange();
  return next;
}

export async function deleteSkpDocument(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  const target = current.find((d) => d.id === id);
  const next = current.filter((d) => d.id !== id);
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const { error } = await supabase
      .from("skp_documents")
      .delete()
      .eq("skp_number", target.skpNumber);
    if (error) {
      console.warn("Supabase deleteSkpDocument error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "DELETE_SKP",
      module: "SKP Otomatis",
      detail: `Hapus SKP ${target.skpNumber} (${target.store})`,
    });
  }
  notifyChange();
  return next;
}

export async function reviewAndSendToTs(
  id: string,
  actor: DemoAccount,
  updates?: Partial<SkpDocument>,
  resubmitNote?: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  let wasRevision = false;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    wasRevision = d.status === "Revisi dari TS";
    const nextHistory: SkpRevisionEntry[] = [...(d.revisionHistory || [])];
    if (wasRevision) {
      const mergedDoc: SkpDocument = { ...d, ...updates };
      const lastTsRev = [...nextHistory].reverse().find((r) => r.stage === "TS_TO_FC");
      const fieldChanges = diffSkpSnapshots(
        lastTsRev?.beforeSnapshot,
        buildSkpSnapshot(mergedDoc)
      );
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "FC_RESUBMIT_TS",
        stageLabel: "FC Perbaiki & Kirim Ulang ke TS",
        note:
          resubmitNote?.trim() ||
          (fieldChanges.length > 0
            ? `Dokumen SKP diperbaiki pada ${fieldChanges.length} bagian dan dikirim ulang untuk TTD TS.`
            : "Dokumen SKP telah diperiksa & dikirim ulang oleh FC untuk TTD TS."),
        fromStatus: d.status,
        toStatus: "Menunggu TTD TS",
        fieldChanges: fieldChanges.length > 0 ? fieldChanges : undefined,
      });
    }
    target = {
      ...d,
      ...updates,
      status: "Menunggu TTD TS",
      revisionHistory: nextHistory,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "TS",
      targetUserCode: wasRevision ? target.tsReviewerCode : undefined,
      title: wasRevision
        ? `SKP Hasil Revisi FC Siap TTD (${target.skpNumber})`
        : `SKP Menunggu TTD TS (${target.skpNumber})`,
      body: wasRevision
        ? `FC (${actor.name}) telah memperbaiki SKP toko ${target.store} (${target.city}) dan mengirim ulang khusus ke ${target.tsReviewerName || target.ts} untuk TTD.`
        : `Toko ${target.store} (${target.city}) siap diambil & ditandatangani oleh ${target.ts}.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: wasRevision ? "RESUBMIT_SKP_TS" : "SEND_SKP_TS",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} dikirim ke ${target.tsReviewerName || target.ts}`,
    });
  }
  notifyChange();
  return next;
}

/**
 * Anti-tabrakan multi-TS: TS mengambil / keep SKP agar tidak direview/TTD bersamaan oleh TS lain.
 */
export async function claimSkpForTsReview(
  id: string,
  actor: DemoAccount
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  const current = await fetchSkpDocuments();
  const existing = current.find((d) => d.id === id);
  if (!existing) return { success: false, error: "Dokumen SKP tidak ditemukan." };
  if (existing.status !== "Menunggu TTD TS") {
    return { success: false, error: "SKP tidak sedang dalam antrean Menunggu TTD TS." };
  }
  if (existing.tsReviewerName && !isSkpHeldByActor(existing, actor) && actor.level !== "master") {
    return {
      success: false,
      error: `SKP ini sudah di-keep & sedang direview oleh ${existing.tsReviewerName}.`,
    };
  }

  const actorCode = actor.code || actor.username || actor.id;
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      tsReviewerCode: actorCode,
      tsReviewerName: actor.name,
      tsReviewClaimedAt: new Date().toISOString(),
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CLAIM_SKP_TS_REVIEW",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} diambil/di-keep untuk review oleh TS ${actor.name}`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

/**
 * Melepas keep/lock review TS agar bisa diambil oleh TS lain (hanya pemegang lock atau Admin/Master).
 */
export async function releaseSkpTsReview(
  id: string,
  actor: DemoAccount
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  const current = await fetchSkpDocuments();
  const existing = current.find((d) => d.id === id);
  if (!existing) return { success: false, error: "Dokumen SKP tidak ditemukan." };
  if (existing.tsReviewerName && !isSkpHeldByActor(existing, actor) && actor.level !== "master") {
    return {
      success: false,
      error: `Hanya ${existing.tsReviewerName} (atau Admin) yang dapat melepas keep review SKP ini.`,
    };
  }
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      tsReviewerCode: undefined,
      tsReviewerName: undefined,
      tsReviewClaimedAt: undefined,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "RELEASE_SKP_TS_REVIEW",
      module: "SKP Otomatis",
      detail: `Keep review ${target.skpNumber} dilepas oleh ${actor.name}`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function requestSkpRevisionFromTs(
  id: string,
  actor: DemoAccount,
  revisionNote: string
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  const cleanNote = revisionNote.trim();
  if (!cleanNote) {
    return { success: false, error: "Catatan revisi wajib diisi sebelum dikembalikan ke FC." };
  }
  const current = await fetchSkpDocuments();
  const existing = current.find((d) => d.id === id);
  if (
    existing?.tsReviewerName &&
    !isSkpHeldByActor(existing, actor) &&
    actor.level !== "master"
  ) {
    return {
      success: false,
      error: `SKP ini sedang di-keep oleh ${existing.tsReviewerName}, tidak dapat direvisi oleh TS lain.`,
    };
  }
  const actorCode = actor.code || actor.username || actor.id;
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    const entry: SkpRevisionEntry = {
      id: `rev-${Date.now()}`,
      at: new Date().toISOString(),
      actorName: actor.name,
      actorRole: actor.role,
      stage: "TS_TO_FC",
      stageLabel: "Revisi TS -> FC",
      note: cleanNote,
      fromStatus: d.status,
      toStatus: "Revisi dari TS",
      beforeSnapshot: buildSkpSnapshot(d),
    };
    // Tetap PIN kepemilikan review ke TS yang meminta revisi agar saat FC kirim ulang langsung masuk ke TS ini!
    target = {
      ...d,
      status: "Revisi dari TS",
      tsReviewerCode: d.tsReviewerCode || actorCode,
      tsReviewerName: d.tsReviewerName || actor.name,
      tsReviewClaimedAt: d.tsReviewClaimedAt || new Date().toISOString(),
      revisionHistory: [...(d.revisionHistory || []), entry],
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Revisi SKP dari TS ${actor.name} (${target.skpNumber})`,
      body: `${actor.name} mengembalikan SKP toko ${target.store} untuk revisi: "${cleanNote}"`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "REVISE_SKP_TS_TO_FC",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} dikembalikan ke FC oleh ${actor.name}: ${cleanNote}`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function signSkpAsTs(
  id: string,
  actor: DemoAccount,
  signatureText: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  const existing = current.find((d) => d.id === id);
  if (
    existing?.tsReviewerName &&
    !isSkpHeldByActor(existing, actor) &&
    actor.level !== "master"
  ) {
    return current;
  }
  const actorCode = actor.code || actor.username || actor.id;
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      status: "Sudah TTD",
      tsReviewerCode: actorCode,
      tsReviewerName: actor.name,
      tsReviewClaimedAt: d.tsReviewClaimedAt || new Date().toISOString(),
      tsSignedByCode: actorCode,
      tsSignedByName: actor.name,
      tsSignature: signatureText || `TTD_TS_${actor.name}`,
      tsSignedAt: new Date().toISOString().split("T")[0],
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      targetUserCode: target.salesmanCode,
      title: target.isAdditionalStore
        ? `SKP Tambahan Sudah Ditandatangani TS (${target.skpNumber})`
        : `SKP Sudah Ditandatangani TS (${target.skpNumber})`,
      body: target.isAdditionalStore
        ? `SKP toko tambahan ${target.store} (${target.city}) sudah ditandatangani TS dan masuk ke akun Salesman (${target.salesman}).`
        : `SKP toko ${target.store} sudah di-TTD TS dan tersedia di akun Salesman (${target.salesman}).`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "SIGN_SKP_TS",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} ditandatangani TS`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelSendSkpToTs(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Menunggu TTD TS" && d.status !== "Revisi dari TS") return d;
    const entry: SkpRevisionEntry = {
      id: `rev-${Date.now()}`,
      at: new Date().toISOString(),
      actorName: actor.name,
      actorRole: actor.role,
      stage: "FC_RESUBMIT_TS",
      stageLabel: "FC Batalkan Kirim ke TS",
      note: "Pengiriman SKP ke TS dibatalkan oleh FC dan dikembalikan ke Draft FC.",
      fromStatus: d.status,
      toStatus: "Draft FC",
    };
    target = {
      ...d,
      status: "Draft FC",
      revisionHistory: [...(d.revisionHistory || []), entry],
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "TS",
      title: `Pengiriman SKP Dibatalkan FC (${target.skpNumber})`,
      body: `FC (${actor.name}) membatalkan pengiriman SKP toko ${target.store} (${target.city}) dan menariknya kembali ke Draft FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_SEND_SKP_TS",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} dibatalkan kirim ke TS -> Draft FC`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelTsSignature(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Sudah TTD") return d;
    const entry: SkpRevisionEntry = {
      id: `rev-${Date.now()}`,
      at: new Date().toISOString(),
      actorName: actor.name,
      actorRole: actor.role,
      stage: "TS_TO_FC",
      stageLabel: "TS Batalkan TTD",
      note: "Tanda tangan TS dibatalkan dan SKP dikembalikan ke status Menunggu TTD TS (ditarik dari daftar SKP Salesman).",
      fromStatus: d.status,
      toStatus: "Menunggu TTD TS",
    };
    target = {
      ...d,
      status: "Menunggu TTD TS",
      tsSignature: undefined,
      tsSignedAt: undefined,
      tsSignedByCode: undefined,
      tsSignedByName: undefined,
      // Tetap keep review pada TS yang membatalkan agar tidak langsung direbut TS lain
      tsReviewerCode: d.tsReviewerCode || actor.code || actor.username || actor.id,
      tsReviewerName: d.tsReviewerName || actor.name,
      revisionHistory: [...(d.revisionHistory || []), entry],
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `TTD TS Dibatalkan (${target.skpNumber})`,
      body: `TS (${actor.name}) membatalkan TTD pada SKP toko ${target.store} (${target.city}). Status kembali ke Menunggu TTD TS.`,
      moduleKey: "skp",
    });
    pushNotification({
      targetRole: "Salesman",
      targetUserCode: target.salesmanCode,
      title: `SKP Ditarik Sementara oleh TS (${target.skpNumber})`,
      body: `TS (${actor.name}) membatalkan TTD SKP toko ${target.store}. Dokumen akan tampil kembali setelah di-TTD ulang oleh TS.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_TS_SIGNATURE",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} TTD TS dibatalkan -> Menunggu TTD TS`,
    });
  }
  notifyChange();
  return next;
}

export async function submitStoreSignedSkpAsSalesman(
  id: string,
  actor: DemoAccount,
  payload: {
    files: SkpProofFile[];
    revisionResponse?: string;
  }
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  if (!payload.files || payload.files.length === 0) {
    return {
      success: false,
      error: "Minimal 1 file SKP yang sudah ditandatangani toko wajib diupload!",
    };
  }
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  let missingRevResponse = false;

  const next = current.map((d) => {
    if (d.id !== id) return d;
    const prevHistory = d.revisionHistory || [];
    const lastRev = prevHistory[prevHistory.length - 1];
    const isRespondingToRevision = Boolean(
      lastRev && lastRev.stage === "FC_TO_SALESMAN_STORE_SIGN"
    );

    if (isRespondingToRevision && !payload.revisionResponse?.trim()) {
      missingRevResponse = true;
      return d;
    }

    const previousStoreFiles = d.storeSignedFiles || [];
    const nextArchived =
      previousStoreFiles.length > 0
        ? mergeArchivedFiles(d.storeSignedArchivedFiles, previousStoreFiles)
        : d.storeSignedArchivedFiles || [];
    const nextHistory = [...prevHistory];

    if (isRespondingToRevision) {
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "SALESMAN_RESUBMIT_STORE_SIGN",
        stageLabel: "Kirim Ulang SKP TTD Toko (Salesman)",
        note: `${payload.revisionResponse!.trim()} (${payload.files.length} file: ${payload.files
          .map((f) => f.name)
          .join(", ")})`,
        fromStatus: d.status,
        toStatus: "Menunggu Review TTD Toko",
        beforeFiles: previousStoreFiles.map((f) => ({ id: f.id, key: f.key, name: f.name })),
        afterFiles: payload.files.map((f) => ({ id: f.id, key: f.key, name: f.name })),
      });
    }

    target = {
      ...d,
      status: "Menunggu Review TTD Toko",
      storeSignedFiles: payload.files,
      storeSignedArchivedFiles: nextArchived,
      storeSignedAt: new Date().toISOString(),
      revisionHistory: nextHistory,
    };
    return target;
  });

  if (missingRevResponse) {
    return {
      success: false,
      error: "Tanggapan / keterangan revisi untuk FC wajib diisi sebelum mengirim ulang.",
    };
  }

  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Upload SKP TTD Toko dari Salesman (${target.skpNumber})`,
      body: `${actor.name} mengupload file SKP bertanda tangan toko ${target.store} (${target.city}). Menunggu review FC sebelum pelaksanaan program.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "UPLOAD_SKP_STORE_SIGNED",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} (${target.store}) -> Menunggu Review TTD Toko (${payload.files.length} file)`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function cancelStoreSignedSkpSubmission(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Menunggu Review TTD Toko") return d;
    target = {
      ...d,
      status: "Sudah TTD",
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Upload SKP TTD Toko Dibatalkan Salesman (${target.skpNumber})`,
      body: `${actor.name} menarik kembali kiriman file SKP TTD toko ${target.store} sebelum direview FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_SKP_STORE_SIGNED",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} batal kirim SKP TTD Toko -> Sudah TTD`,
    });
  }
  notifyChange();
  return next;
}

export async function reviewStoreSignedSkpAsFc(
  id: string,
  actor: DemoAccount,
  approved: boolean,
  revisionNote?: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    const finalStatus: SkpStatus = approved ? "TTD Toko Disetujui" : "Sudah TTD";
    const nextHistory = [...(d.revisionHistory || [])];
    const reviewedFiles = d.storeSignedFiles || [];
    if (!approved) {
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "FC_TO_SALESMAN_STORE_SIGN",
        stageLabel: "Revisi SKP TTD Toko (FC -> Salesman)",
        note:
          revisionNote?.trim() ||
          "File SKP bertanda tangan toko perlu diperbaiki / diupload ulang.",
        fromStatus: d.status,
        toStatus: finalStatus,
        beforeFiles: reviewedFiles.map((f) => ({ id: f.id, key: f.key, name: f.name })),
      });
    }
    const nextArchived = !approved
      ? mergeArchivedFiles(d.storeSignedArchivedFiles, reviewedFiles)
      : d.storeSignedArchivedFiles;
    target = {
      ...d,
      status: finalStatus,
      storeSignedApprovedAt: approved ? new Date().toISOString() : undefined,
      storeSignedApprovedBy: approved ? actor.name : undefined,
      storeSignedArchivedFiles: nextArchived,
      revisionHistory: nextHistory,
    };
    return target;
  });

  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      targetUserCode: target.salesmanCode,
      title: approved
        ? `SKP TTD Toko Disetujui FC (${target.skpNumber})`
        : `Revisi SKP TTD Toko dari FC (${target.skpNumber})`,
      body: approved
        ? `File SKP TTD toko ${target.store} telah disetujui FC (${actor.name}). Anda sekarang dapat melaporkan Program Jalan / Tidak Jalan.`
        : `FC (${actor.name}) meminta revisi file SKP TTD toko ${target.store}: "${
            revisionNote?.trim() || "Mohon cek ulang scan/foto TTD toko."
          }"`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: approved ? "APPROVE_SKP_STORE_SIGNED_FC" : "REVISE_SKP_STORE_SIGNED_FC",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} -> ${target.status}${revisionNote ? ` (${revisionNote})` : ""}`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelStoreSignedApprovalAsFc(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "TTD Toko Disetujui") return d;
    target = {
      ...d,
      status: "Menunggu Review TTD Toko",
      storeSignedApprovedAt: undefined,
      storeSignedApprovedBy: undefined,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_APPROVE_SKP_STORE_SIGNED_FC",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} batal ACC TTD Toko -> Menunggu Review TTD Toko`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelSalesmanSkpReport(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Menunggu Verifikasi FC") return d;
    const revertStatus: SkpStatus = d.storeSignedApprovedAt ? "TTD Toko Disetujui" : "Sudah TTD";
    const entry: SkpRevisionEntry = {
      id: `rev-${Date.now()}`,
      at: new Date().toISOString(),
      actorName: actor.name,
      actorRole: actor.role,
      stage: "SALESMAN_RESUBMIT",
      stageLabel: "Salesman Batalkan Kirim Laporan",
      note: "Laporan pelaksanaan program (Jalan/Tidak Jalan) ditarik kembali oleh Salesman sebelum diverifikasi FC.",
      fromStatus: d.status,
      toStatus: revertStatus,
    };
    target = {
      ...d,
      status: revertStatus,
      notRunningReason: undefined,
      revisionHistory: [...(d.revisionHistory || []), entry],
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Laporan SKP Dibatalkan Salesman (${target.skpNumber})`,
      body: `Salesman (${actor.name}) membatalkan pengiriman laporan program toko ${target.store} (${target.city}). Status kembali ke ${target.status}.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_SALESMAN_SKP_REPORT",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} laporan ditarik kembali oleh Salesman -> ${target.status}`,
    });
  }
  notifyChange();
  return next;
}

export async function withdrawAdditionalStoreToDraft(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Pengajuan Toko Baru") return d;
    target = { ...d, status: "Draft Salesman" };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "WITHDRAW_ADD_STORE_DRAFT",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} (${target.store}) ditarik ke Draft Salesman`,
    });
  }
  notifyChange();
  return next;
}

export async function resubmitAdditionalStoreDraft(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Draft Salesman") return d;
    target = { ...d, status: "Pengajuan Toko Baru" };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Pengajuan Tambah Toko Baru (${target.skpNumber})`,
      body: `Salesman ${actor.name} mengirim ulang pengajuan toko baru "${target.store}" (${target.city}) untuk direview FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "RESUBMIT_ADD_STORE_DRAFT",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} (${target.store}) dikirim ulang ke FC`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelRejectAdditionalStore(
  id: string,
  actor: DemoAccount
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    if (d.status !== "Ditolak FC") return d;
    target = {
      ...d,
      status: "Pengajuan Toko Baru",
      notRunningReason: undefined,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      targetUserCode: target.salesmanCode,
      title: `Penolakan Tambah Toko Dibatalkan FC (${target.skpNumber})`,
      body: `FC (${actor.name}) membatalkan penolakan toko "${target.store}" (${target.city}). Status kembali ke Pengajuan Toko Baru untuk direview ulang.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "CANCEL_REJECT_ADD_STORE",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} (${target.store}) batal ditolak -> Pengajuan Toko Baru`,
    });
  }
  notifyChange();
  return next;
}

export async function reportSkpExecution(
  id: string,
  actor: DemoAccount,
  payload: {
    status: "running" | "not_running";
    reason?: string;
    revisionResponse?: string;
    proofFiles?: SkpProofFile[];
    proofKey?: string;
    proofName?: string;
    proofDataUrl?: string;
  }
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  if (payload.status === "not_running" && !payload.reason?.trim()) {
    return { success: false, error: "Alasan wajib diisi jika program tidak berjalan!" };
  }
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  let missingRevResponse = false;

  const next = current.map((d) => {
    if (d.id !== id) return d;
    const prevHistory = d.revisionHistory || [];
    const lastRev = prevHistory[prevHistory.length - 1];
    const isRespondingToRevision = Boolean(lastRev && lastRev.stage === "FC_TO_SALESMAN");

    if (isRespondingToRevision && !payload.revisionResponse?.trim()) {
      missingRevResponse = true;
      return d;
    }

    const previousFiles = normalizeDocFiles(d);
    // Final list file lampiran (mengizinkan tambah, hapus, atau pakai file lama apa adanya)
    const finalFiles: SkpProofFile[] = Array.isArray(payload.proofFiles)
      ? payload.proofFiles
      : payload.proofKey || payload.proofDataUrl
      ? [
          {
            id: `proof-${Date.now()}`,
            key: payload.proofKey || payload.proofDataUrl || "",
            name: payload.proofName || "Bukti_SKP",
            dataUrl: payload.proofDataUrl,
            uploadedAt: new Date().toISOString(),
          },
        ]
      : previousFiles;

    const firstFile = finalFiles[0];
    const nextHistory = [...prevHistory];
    const nextArchived =
      previousFiles.length > 0
        ? mergeArchivedFiles(d.archivedProofFiles, previousFiles)
        : d.archivedProofFiles || [];

    if (isRespondingToRevision) {
      const filesSummary =
        finalFiles.length > 0
          ? ` (${finalFiles.length} lampiran: ${finalFiles.map((f) => f.name).join(", ")})`
          : " (tanpa lampiran)";
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "SALESMAN_RESUBMIT",
        stageLabel: "Tanggapan & Kirim Ulang Salesman",
        note: `${payload.revisionResponse!.trim()}${filesSummary}`,
        fromStatus: d.status,
        toStatus: "Menunggu Verifikasi FC",
        beforeFiles: previousFiles.map((f) => ({ id: f.id, key: f.key, name: f.name })),
        afterFiles: finalFiles.map((f) => ({ id: f.id, key: f.key, name: f.name })),
      });
    }

    target = {
      ...d,
      status: "Menunggu Verifikasi FC",
      notRunningReason:
        payload.status === "not_running" ? payload.reason?.trim() : undefined,
      signedProofFiles: finalFiles,
      archivedProofFiles: nextArchived,
      signedProofKey: firstFile?.key,
      signedProofName: firstFile?.name,
      signedProofDataUrl: firstFile?.dataUrl,
      fcVerified: false,
      revisionHistory: nextHistory,
    };
    return target;
  });

  if (missingRevResponse) {
    return {
      success: false,
      error: "Tanggapan / alasan balasan revisi ke FC wajib diisi sebelum mengirim ulang laporan.",
    };
  }

  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    const hasRevResp = Boolean(payload.revisionResponse?.trim());
    pushNotification({
      targetRole: "FC",
      title: hasRevResp
        ? `Tanggapan Revisi SKP dari Salesman (${target.skpNumber})`
        : `Laporan SKP dari Salesman (${target.skpNumber})`,
      body: hasRevResp
        ? `${actor.name} mengirim ulang ${target.store} (${
            payload.status === "running" ? "Program Jalan" : "Program Tidak Jalan"
          }): "${payload.revisionResponse!.trim()}"`
        : `${actor.name} melaporkan ${target.store} (${
            payload.status === "running" ? "Program Jalan" : "Program Tidak Jalan"
          }). Menunggu verifikasi FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: hasRevResp ? "RESUBMIT_REPORT_SKP" : "REPORT_SKP",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} -> ${payload.status} (${target.signedProofFiles?.length || 0} file)`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function verifySkpExecutionAsFc(
  id: string,
  actor: DemoAccount,
  approved: boolean,
  revisionNote?: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    const revertOnRevise: SkpStatus = d.storeSignedApprovedAt ? "TTD Toko Disetujui" : "Sudah TTD";
    const finalStatus: SkpStatus = !approved
      ? revertOnRevise
      : d.notRunningReason
      ? "Program Tidak Jalan"
      : "Program Jalan";
    const nextHistory = [...(d.revisionHistory || [])];
    if (!approved) {
      const reviewedFiles = normalizeDocFiles(d);
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "FC_TO_SALESMAN",
        stageLabel: "Revisi FC -> Salesman",
        note:
          revisionNote?.trim() ||
          "Laporan pelaksanaan program dikembalikan oleh FC untuk diperbaiki.",
        fromStatus: d.status,
        toStatus: finalStatus,
        beforeFiles: reviewedFiles.map((f) => ({ id: f.id, key: f.key, name: f.name })),
      });
    }
    const nextArchived = !approved
      ? mergeArchivedFiles(d.archivedProofFiles, normalizeDocFiles(d))
      : d.archivedProofFiles;
    target = {
      ...d,
      status: finalStatus,
      fcVerified: approved,
      archivedProofFiles: nextArchived,
      revisionHistory: nextHistory,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      title: approved
        ? `Verifikasi FC untuk SKP ${target.skpNumber}`
        : `Revisi Laporan SKP dari FC (${target.skpNumber})`,
      body: approved
        ? `Status toko ${target.store}: ${target.status}.`
        : `FC (${actor.name}) mengembalikan laporan toko ${target.store} untuk revisi: "${
            revisionNote?.trim() || "Mohon cek ulang bukti / laporan pelaksanaan."
          }"`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: approved ? "VERIFY_SKP_FC" : "REVISE_SKP_FC_TO_SALESMAN",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} -> ${target.status}${revisionNote ? ` (${revisionNote})` : ""}`,
    });
  }
  notifyChange();
  return next;
}

export async function updateSkpClaim(
  id: string,
  actor: DemoAccount,
  payload: { claimStatus: "Belum" | "Sudah"; claimAmount?: number }
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  const current = await fetchSkpDocuments();
  const existing = current.find((d) => d.id === id);
  if (!existing) {
    return { success: false, error: "Dokumen SKP tidak ditemukan." };
  }
  const lifecycle = getSkpPeriodLifecycle(existing);
  if (!lifecycle.canClaim) {
    return {
      success: false,
      error: lifecycle.isClaimExpired
        ? `Batas waktu klaim (${lifecycle.claimDeadlineDays} hari setelah periode selesai) sudah terlewat.`
        : `Update klaim baru bisa dilakukan setelah periode program selesai (${existing.periodEnd}). Saat ini masih ${lifecycle.countdownLabel.toLowerCase()}.`,
    };
  }

  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      claimStatus: payload.claimStatus,
      claimAmount: payload.claimAmount,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    const amountSuffix = payload.claimAmount
      ? ` (Rp ${payload.claimAmount.toLocaleString("id-ID")})`
      : "";
    // Notifikasi sesuai aturan Excel: Salesman (klaim tersimpan), HO/TS & FC (update klaim program selesai)
    pushNotification({
      targetRole: "Salesman",
      targetUserCode: target.salesmanCode || actor.code || actor.username,
      title: `Klaim SKP Tersimpan (${target.skpNumber})`,
      body: `Status klaim toko ${target.store} tersimpan: ${payload.claimStatus}${amountSuffix}.`,
      moduleKey: "skp",
    });
    pushNotification({
      targetRole: "TS",
      title: `Update Klaim Program Selesai (${target.skpNumber})`,
      body: `${actor.name} mengupdate klaim toko ${target.store} (${target.city}): ${payload.claimStatus}${amountSuffix}.`,
      moduleKey: "skp",
    });
    pushNotification({
      targetRole: "KAM",
      title: `Update Klaim Program Selesai (${target.skpNumber})`,
      body: `${actor.name} mengupdate klaim toko ${target.store} (${target.city}): ${payload.claimStatus}${amountSuffix}.`,
      moduleKey: "skp",
    });
    pushNotification({
      targetRole: "FC",
      title: `Update Klaim SKP (${target.skpNumber})`,
      body: `${actor.name} mengupdate klaim toko ${target.store}: ${payload.claimStatus}${amountSuffix}.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "UPDATE_SKP_CLAIM",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} klaim: ${payload.claimStatus}`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function requestAdditionalStore(
  account: DemoAccount,
  row: CreateSkpRowInput
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  const tsResolved = resolveTsForCity(row.city);
  const skpNumber = generateSkpNumber(row.programType, current, row.periodStart);

  const newDoc: SkpDocument = {
    id: `skp-add-${Date.now()}`,
    skpNumber,
    store: row.store.trim(),
    city: row.city.trim(),
    program: row.program.trim() || `${row.programType} (Toko Tambahan)`,
    programType: row.programType,
    taNumber: row.taNumber || "",
    mechanism: row.mechanism || "",
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    budgetNumber: row.budgetNumber.trim(),
    budgetAmount: Number(row.budgetAmount) || 0,
    ts: tsResolved.tsName,
    tsCode: tsResolved.tsCode,
    salesman: row.salesman || account.name,
    salesmanCode: row.salesmanCode || account.code || account.username,
    selectedSkus: row.selectedSkus,
    status: "Pengajuan Toko Baru",
    claimStatus: "Belum",
    claimDeadlineDays: row.claimDeadlineDays === undefined ? 30 : row.claimDeadlineDays,
    isAdditionalStore: true,
    createdAt: new Date().toISOString(),
  };

  const next = [newDoc, ...current];
  saveSkpListCache(next);

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("skp_documents").insert({
      skp_number: newDoc.skpNumber,
      store_name: newDoc.store,
      city: newDoc.city,
      program_type: newDoc.program,
      ta_number: newDoc.taNumber || null,
      mechanism: newDoc.mechanism || null,
      period_start: newDoc.periodStart,
      period_end: newDoc.periodEnd,
      budget_number: newDoc.budgetNumber,
      budget_amount: newDoc.budgetAmount,
      ts_code: newDoc.tsCode || null,
      ts_name: newDoc.ts,
      salesman_code: newDoc.salesmanCode || null,
      salesman_name: newDoc.salesman,
      selected_skus: newDoc.selectedSkus,
      is_additional_store: true,
      status: newDoc.status,
      claim_status: newDoc.claimStatus,
      program_status: serializeSkpMeta(newDoc),
      created_by_name: account.name,
    });
    if (error) {
      console.warn("Supabase requestAdditionalStore error:", error.message);
    }
  }

  pushNotification({
    targetRole: "Salesman",
    targetUserCode: newDoc.salesmanCode,
    title: `Pengajuan Tambah Toko Diterima (${newDoc.skpNumber})`,
    body: `Pengajuan toko tambahan ${newDoc.store} (${newDoc.city}) diterima sistem dan menunggu review FC.`,
    moduleKey: "skp",
  });
  pushNotification({
    targetRole: "FC",
    title: `Request Tambah Toko Program (${newDoc.skpNumber})`,
    body: `${account.name} mengajukan tambahan toko ${newDoc.store} (${newDoc.city}). Menunggu review & approval FC.`,
    moduleKey: "skp",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "REQUEST_ADDITIONAL_STORE",
    module: "SKP Otomatis",
    detail: `Ajukan toko ${newDoc.store} (${newDoc.city})`,
  });
  notifyChange();
  return next;
}

export async function approveAdditionalStore(
  id: string,
  actor: DemoAccount,
  approved: boolean,
  rejectReason?: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    const nextHistory = [...(d.revisionHistory || [])];
    if (!approved && rejectReason?.trim()) {
      nextHistory.push({
        id: `rev-${Date.now()}`,
        at: new Date().toISOString(),
        actorName: actor.name,
        actorRole: actor.role,
        stage: "FC_TO_SALESMAN",
        stageLabel: "Pengajuan Toko Tambahan Ditolak FC",
        note: rejectReason.trim(),
        fromStatus: d.status,
        toStatus: "Ditolak FC",
      });
    }
    target = {
      ...d,
      status: approved ? "Menunggu TTD TS" : "Ditolak FC",
      revisionHistory: nextHistory,
    };
    return target;
  });
  saveSkpListCache(next);
  if (target) {
    await persistSkpUpdate(target);
    if (approved) {
      pushNotification({
        targetRole: "TS",
        title: `SKP Tambahan Menunggu TTD TS (${target.skpNumber})`,
        body: `Toko tambahan ${target.store} (${target.city}) disetujui FC dan menunggu TTD TS (${target.ts}).`,
        moduleKey: "skp",
      });
      pushNotification({
        targetRole: "Salesman",
        targetUserCode: target.salesmanCode,
        title: `Pengajuan Toko Tambahan Disetujui FC (${target.skpNumber})`,
        body: `Toko ${target.store} disetujui FC dan sedang dikirim ke ${target.ts} untuk TTD.`,
        moduleKey: "skp",
      });
    } else {
      pushNotification({
        targetRole: "Salesman",
        targetUserCode: target.salesmanCode,
        title: `Pengajuan Toko Tambahan Ditolak (${target.skpNumber})`,
        body: rejectReason?.trim()
          ? `Pengajuan toko ${target.store} ditolak FC: "${rejectReason.trim()}"`
          : `Pengajuan toko ${target.store} ditolak oleh FC.`,
        moduleKey: "skp",
      });
    }
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: approved ? "APPROVE_ADD_STORE" : "REJECT_ADD_STORE",
      module: "SKP Otomatis",
      detail: `${target.store} -> ${target.status}${rejectReason ? ` (${rejectReason})` : ""}`,
    });
  }
  notifyChange();
  return next;
}
