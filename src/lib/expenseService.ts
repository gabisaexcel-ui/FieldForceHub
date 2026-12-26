import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, ExpenseClaim, OperationalRole } from "../types";

const EXPENSE_STORAGE_KEY = "fieldforce:expense_claims";
const CASH_ADVANCE_STORAGE_KEY = "fieldforce:cash_advance";
const CASH_ADVANCE_BY_MONTH_KEY = "fieldforce:cash_advance_by_month";
const REFUND_BANK_STORAGE_KEY = "fieldforce:refund_bank_info";
const CASH_ADVANCE_PREFIX = "CASH_ADVANCE:";
const PRINT_NOTE_TAG = "[TYPE:PRINT]";
const EXP_META_START = "[[EXP_META:";
const EXP_META_END = "]]";
export const DEFAULT_MONTHLY_CASH_ADVANCE = 2000000;

const EXP_MONTH_NAMES_ID = [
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

export function formatExpensePeriodLabel(periodKey?: string): string {
  const s = (periodKey || "").trim();
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return s || "-";
  const monthIdx = Number(m[2]) - 1;
  const monthName = EXP_MONTH_NAMES_ID[monthIdx] || m[2];
  return `${monthName} ${m[1]}`;
}

export function getDefaultRefundBankInfo(): string {
  try {
    return localStorage.getItem(REFUND_BANK_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setDefaultRefundBankInfo(info: string): void {
  try {
    localStorage.setItem(REFUND_BANK_STORAGE_KEY, info.trim());
  } catch {
    // ignore
  }
}

interface ExpenseExtraMeta {
  rejectionReason?: string;
  refundRequired?: boolean;
  refundStatus?: "waiting_user" | "submitted" | "verified";
  refundBankInfo?: string;
  refundProofKey?: string;
  refundProofName?: string;
  refundSubmittedAt?: string;
  refundVerifiedAt?: string;
  refundVerifiedBy?: string;
}

function extractMetaFromClaim(c: ExpenseClaim): ExpenseExtraMeta | undefined {
  const m: ExpenseExtraMeta = {};
  if (c.rejectionReason) m.rejectionReason = c.rejectionReason;
  if (c.refundRequired) m.refundRequired = true;
  if (c.refundStatus) m.refundStatus = c.refundStatus;
  if (c.refundBankInfo) m.refundBankInfo = c.refundBankInfo;
  if (c.refundProofKey) m.refundProofKey = c.refundProofKey;
  if (c.refundProofName) m.refundProofName = c.refundProofName;
  if (c.refundSubmittedAt) m.refundSubmittedAt = c.refundSubmittedAt;
  if (c.refundVerifiedAt) m.refundVerifiedAt = c.refundVerifiedAt;
  if (c.refundVerifiedBy) m.refundVerifiedBy = c.refundVerifiedBy;
  return Object.keys(m).length > 0 ? m : undefined;
}

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

function readLocalCashAdvanceMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(CASH_ADVANCE_BY_MONTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function writeLocalCashAdvanceMap(map: Record<string, number>) {
  try {
    localStorage.setItem(CASH_ADVANCE_BY_MONTH_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export async function fetchMonthlyCashAdvanceMap(): Promise<Record<string, number>> {
  const localMap = readLocalCashAdvanceMap();
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("attendance_settings")
        .select("setting_key, description")
        .like("setting_key", `${CASH_ADVANCE_PREFIX}%`);
      if (!error && Array.isArray(data)) {
        const merged: Record<string, number> = { ...localMap };
        data.forEach((row: any) => {
          const ym = String(row.setting_key || "").replace(CASH_ADVANCE_PREFIX, "").trim();
          if (!/^\d{4}-\d{2}$/.test(ym)) return;
          try {
            const parsed = JSON.parse(row.description || "{}");
            const amt = Number(parsed?.amount);
            if (Number.isFinite(amt) && amt >= 0) {
              merged[ym] = amt;
            }
          } catch {
            // ignore
          }
        });
        writeLocalCashAdvanceMap(merged);
        return merged;
      }
    } catch (err) {
      console.warn("fetchMonthlyCashAdvanceMap error:", err);
    }
  }
  return localMap;
}

export function getCashAdvanceForMonth(
  periodKey?: string,
  monthlyMap?: Record<string, number>
): number {
  const map = monthlyMap || readLocalCashAdvanceMap();
  if (periodKey && /^\d{4}-\d{2}$/.test(periodKey) && typeof map[periodKey] === "number") {
    return map[periodKey];
  }
  return getCashAdvance();
}

export async function setCashAdvanceForMonth(
  periodKey: string,
  amount: number,
  actorName = "FC"
): Promise<Record<string, number>> {
  const clean = Math.max(0, Math.round(Number(amount) || 0));
  const currentMap = readLocalCashAdvanceMap();
  const nextMap: Record<string, number> = { ...currentMap, [periodKey]: clean };
  writeLocalCashAdvanceMap(nextMap);

  if (isSupabaseConfigured && supabase && /^\d{4}-\d{2}$/.test(periodKey)) {
    const { error } = await supabase.from("attendance_settings").upsert(
      {
        setting_key: `${CASH_ADVANCE_PREFIX}${periodKey}`,
        setting_name: `Cash Advance Expenses ${periodKey}`,
        work_start_time: "08:00:00",
        safe_grace_minutes: 2,
        alert_threshold_minutes: 2,
        warning_threshold_minutes: 30,
        is_active: false,
        description: JSON.stringify({
          periodKey,
          amount: clean,
          updatedBy: actorName,
          updatedAt: new Date().toISOString(),
        }),
        updated_by: actorName,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "setting_key" }
    );
    if (error) {
      console.warn("Supabase setCashAdvanceForMonth error:", error.message);
    }
  }

  logAudit({
    actorName,
    actorRole: "FC",
    action: "UPDATE_PLAFON_BULANAN",
    module: "Report Expenses",
    detail: `Cash Advance periode ${formatExpensePeriodLabel(periodKey)} diubah menjadi Rp ${clean.toLocaleString("id-ID")}`,
  });
  notifyChange();
  return nextMap;
}

export function normalizeExpenseType(
  rawType?: string,
  rawNotes?: string
): { type: "ATK" | "PARKIR" | "PRINT"; cleanNotes?: string; meta?: ExpenseExtraMeta } {
  let notesStr = typeof rawNotes === "string" ? rawNotes : "";
  let meta: ExpenseExtraMeta | undefined;

  const metaIdx = notesStr.indexOf(EXP_META_START);
  if (metaIdx !== -1) {
    const endIdx = notesStr.indexOf(EXP_META_END, metaIdx + EXP_META_START.length);
    if (endIdx !== -1) {
      const jsonStr = notesStr.slice(metaIdx + EXP_META_START.length, endIdx);
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === "object") meta = parsed;
      } catch {
        // ignore malformed meta
      }
      notesStr = (notesStr.slice(0, metaIdx) + " " + notesStr.slice(endIdx + EXP_META_END.length)).trim();
    }
  }

  const hasPrintTag = notesStr.startsWith(PRINT_NOTE_TAG);
  const cleanNotes = hasPrintTag
    ? notesStr.slice(PRINT_NOTE_TAG.length).trim() || undefined
    : notesStr.trim() || undefined;

  const upper = (rawType || "").trim().toUpperCase();
  if (hasPrintTag || upper === "PRINT") {
    return { type: "PRINT", cleanNotes, meta };
  }
  if (upper === "PARKIR") {
    return { type: "PARKIR", cleanNotes, meta };
  }
  return { type: "ATK", cleanNotes, meta };
}

function encodeDbTypeAndNotes(
  type: "ATK" | "PARKIR" | "PRINT",
  notes?: string,
  meta?: ExpenseExtraMeta
): { dbClaimType: "ATK" | "PARKIR"; dbNotes: string | null } {
  let clean = (notes || "").replace(/^\[TYPE:PRINT\]\s*/i, "").trim();
  const metaIdx = clean.indexOf(EXP_META_START);
  if (metaIdx !== -1) {
    const endIdx = clean.indexOf(EXP_META_END, metaIdx + EXP_META_START.length);
    if (endIdx !== -1) {
      clean = (clean.slice(0, metaIdx) + " " + clean.slice(endIdx + EXP_META_END.length)).trim();
    }
  }
  const metaSuffix =
    meta && Object.keys(meta).length > 0 ? `${EXP_META_START}${JSON.stringify(meta)}${EXP_META_END}` : "";

  const parts: string[] = [];
  if (type === "PRINT") parts.push(PRINT_NOTE_TAG);
  if (clean) parts.push(clean);
  if (metaSuffix) parts.push(metaSuffix);

  return {
    dbClaimType: type === "PARKIR" ? "PARKIR" : "ATK",
    dbNotes: parts.length > 0 ? parts.join(" ") : null,
  };
}

export function isExpenseStatusCountedInBalance(status: ExpenseClaim["status"]): boolean {
  return status === "Approved" || status === "Proses" || status === "Selesai";
}

export function expenseDateToIso(dateStr?: string): string {
  const s = (dateStr || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return s;
}

/**
 * Urutkan transaksi expenses secara kronologis NAIK (terlama -> terbaru):
 * 1) Tanggal Nota (YYYY-MM-DD)
 * 2) Jam input (createdAt) bila tanggal nota sama
 * 3) ID klaim sebagai tie-breaker
 */
export function compareExpenseChronological(a: ExpenseClaim, b: ExpenseClaim): number {
  const da = expenseDateToIso(a.date);
  const db = expenseDateToIso(b.date);
  if (da !== db) return da.localeCompare(db);
  const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
  const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta - tb;
  }
  return a.id.localeCompare(b.id);
}

export function getCashAdvance(): number {
  try {
    const raw = localStorage.getItem(CASH_ADVANCE_STORAGE_KEY);
    if (raw) return Number(raw) || 2000000;
  } catch {
    // ignore
  }
  return 2000000;
}

export function setCashAdvance(amount: number, actorName = "FC"): number {
  const clean = Math.max(0, Number(amount) || 0);
  localStorage.setItem(CASH_ADVANCE_STORAGE_KEY, String(clean));
  logAudit({
    actorName,
    actorRole: "FC",
    action: "UPDATE_PLAFON",
    module: "Report Expenses",
    detail: `Cash Advance diubah menjadi Rp ${clean.toLocaleString("id-ID")}`,
  });
  notifyChange();
  return clean;
}

export async function fetchExpenses(): Promise<ExpenseClaim[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("expense_claims")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: ExpenseClaim[] = data.map((d: any) => {
          const parsed = normalizeExpenseType(d.claim_type, d.notes);
          const rawDate = d.receipt_date ? String(d.receipt_date) : "";
          const formattedDate = rawDate.includes("-")
            ? rawDate.slice(0, 10).split("-").reverse().join("/")
            : rawDate;
          return {
            id: d.claim_number || d.id,
            employee: d.employee_name || d.user_code || "Manpower",
            userCode: d.user_code || undefined,
            role: (d.user_role as OperationalRole) || "MD",
            position: d.position || d.user_role || "Manpower",
            area: d.area_code || "Surabaya",
            type: parsed.type,
            amount: Number(d.amount || 0),
            date: formattedDate,
            periodKey:
              d.period_key ||
              (rawDate ? rawDate.slice(0, 7) : new Date().toISOString().slice(0, 7)),
            receiptPhoto: d.receipt_path || undefined,
            receiptKey: d.receipt_path || undefined,
            status:
              d.status === "pending" && d.reviewed_by_name === "__DRAFT__"
                ? "Draft"
                : mapDbStatus(d.status),
            transferProof: d.transfer_evidence_path || undefined,
            transferProofKey: d.transfer_evidence_path || undefined,
            notes: parsed.cleanNotes,
            rejectionReason: parsed.meta?.rejectionReason,
            refundRequired: parsed.meta?.refundRequired,
            refundStatus: parsed.meta?.refundStatus,
            refundBankInfo: parsed.meta?.refundBankInfo,
            refundProofKey: parsed.meta?.refundProofKey,
            refundProofName: parsed.meta?.refundProofName,
            refundSubmittedAt: parsed.meta?.refundSubmittedAt,
            refundVerifiedAt: parsed.meta?.refundVerifiedAt,
            refundVerifiedBy: parsed.meta?.refundVerifiedBy,
            createdAt: d.created_at || undefined,
          };
        });
        localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch (err) {
      console.warn("fetchExpenses error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(EXPENSE_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

function mapDbStatus(status: string): ExpenseClaim["status"] {
  switch (status) {
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    case "processing":
      return "Proses";
    case "completed":
      return "Selesai";
    default:
      return "Pending";
  }
}

function toDbStatus(status: ExpenseClaim["status"]): string {
  switch (status) {
    case "Approved":
      return "approved";
    case "Rejected":
      return "rejected";
    case "Proses":
      return "processing";
    case "Selesai":
      return "completed";
    default:
      return "pending";
  }
}

export interface SubmitExpensePayload {
  date: string;
  type: "ATK" | "Parkir" | "PARKIR" | "PRINT";
  amount: number;
  receiptKey: string;
  receiptName: string;
  notes?: string;
}

export async function submitExpenseClaim(
  account: DemoAccount,
  payload: SubmitExpensePayload
): Promise<{ success: boolean; list?: ExpenseClaim[]; error?: string }> {
  const role: OperationalRole = account.role === "ALL" ? "FC" : account.role;
  const { type: normalizedType } = normalizeExpenseType(payload.type);

  // Validasi aturan role:
  // - MD & Salesman: ATK & PRINT (tidak boleh PARKIR)
  // - MDPS & FC: PARKIR, ATK, & PRINT
  if ((role === "MD" || role === "Salesman") && normalizedType === "PARKIR") {
    return {
      success: false,
      error: `Role ${role} hanya diperbolehkan mengajukan klaim ATK & Print (Parkir khusus MDPS & FC).`,
    };
  }
  if (!payload.receiptKey) {
    return { success: false, error: "Foto nota fisik wajib diupload!" };
  }
  if (!payload.amount || Number(payload.amount) <= 0) {
    return { success: false, error: "Nominal klaim harus lebih dari Rp 0!" };
  }

  const current = await fetchExpenses();
  const dateObj = payload.date || new Date().toISOString().split("T")[0];
  const periodKey = dateObj.slice(0, 7);
  const formattedDate = dateObj.includes("-")
    ? dateObj.split("-").reverse().join("/")
    : dateObj;

  // FC mengajukan klaim sendiri -> langsung Approved (tanpa perlu approve diri sendiri)
  const initialStatus: ExpenseClaim["status"] = role === "FC" ? "Approved" : "Pending";
  const encoded = encodeDbTypeAndNotes(normalizedType, payload.notes);

  const newClaim: ExpenseClaim = {
    id: `EXP-${Math.floor(1000 + Math.random() * 8999)}`,
    employee: account.name.toUpperCase(),
    userCode: account.code || account.username || account.id,
    role,
    position: account.position || role,
    area: (account.area || "Surabaya").toUpperCase(),
    type: normalizedType,
    amount: Number(payload.amount),
    date: formattedDate,
    periodKey,
    receiptPhoto: payload.receiptName,
    receiptKey: payload.receiptKey,
    receiptName: payload.receiptName,
    status: initialStatus,
    notes: payload.notes?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  const next = [newClaim, ...current];
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("expense_claims").insert({
      claim_number: newClaim.id,
      user_code: newClaim.userCode,
      employee_name: newClaim.employee,
      user_role: newClaim.role,
      position: newClaim.position,
      receipt_date: dateObj,
      period_key: periodKey,
      claim_type: encoded.dbClaimType,
      amount: newClaim.amount,
      receipt_path: newClaim.receiptKey,
      status: toDbStatus(initialStatus),
      reviewed_by_name: initialStatus === "Approved" ? account.name : null,
      area_code: newClaim.area,
      division_code: newClaim.role,
      notes: encoded.dbNotes,
    });
    if (error) {
      console.warn("Supabase expense insert error:", error.message);
    }
  }

  pushNotification({
    targetRole: initialStatus === "Pending" ? "FC" : role,
    targetUserCode: initialStatus === "Pending" ? undefined : newClaim.userCode,
    title: `Klaim Nota Baru (${newClaim.id})`,
    body: `${account.name} (${role}) mengajukan klaim ${normalizedType} sebesar Rp ${newClaim.amount.toLocaleString("id-ID")}. Status: ${initialStatus}.`,
    moduleKey: "expenses",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "SUBMIT_EXPENSE",
    module: "Report Expenses",
    detail: `${newClaim.id} (${normalizedType}) Rp ${newClaim.amount.toLocaleString("id-ID")} [${initialStatus}]`,
  });
  notifyChange();
  return { success: true, list: next };
}

export async function reviewExpenseClaim(
  id: string,
  actor: DemoAccount,
  approved: boolean,
  rejectionReason?: string
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      status: approved ? "Approved" : "Rejected",
      rejectionReason: approved ? undefined : rejectionReason,
      ...(approved
        ? {
            refundRequired: undefined,
            refundStatus: undefined,
            refundBankInfo: undefined,
            refundProofKey: undefined,
            refundProofName: undefined,
          }
        : { transferProof: undefined, transferProofKey: undefined, transferProofName: undefined }),
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const encoded = encodeDbTypeAndNotes(
      normalizeExpenseType(target.type).type,
      target.notes,
      extractMetaFromClaim(target)
    );
    const updatePayload: Record<string, any> = {
      status: toDbStatus(target.status),
      reviewed_by_name: actor.name,
      notes: encoded.dbNotes,
      updated_at: new Date().toISOString(),
    };
    if (!approved) {
      updatePayload.transfer_evidence_path = null;
    }
    const { error } = await supabase
      .from("expense_claims")
      .update(updatePayload)
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase reviewExpenseClaim error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: target.role,
      targetUserCode: target.userCode,
      title: `Status Nota ${target.id}: ${target.status}`,
      body: approved
        ? `Klaim ${target.type} Rp ${target.amount.toLocaleString("id-ID")} disetujui FC. Saldo kas otomatis terpotong.`
        : `Klaim ${target.id} ditolak FC${rejectionReason ? `: ${rejectionReason}` : ""}.`,
      moduleKey: "expenses",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: approved ? "APPROVE_EXPENSE" : "REJECT_EXPENSE",
      module: "Report Expenses",
      detail: `${id} -> ${target.status}`,
    });
  }
  notifyChange();
  return next;
}

export async function processMonthlyExpenses(
  periodKey: string,
  actor: DemoAccount
): Promise<{ success: boolean; list?: ExpenseClaim[]; count?: number; error?: string }> {
  if (!periodKey || periodKey === "ALL") {
    return {
      success: false,
      error: "Pilih periode bulan spesifik terlebih dahulu sebelum memproses rekap bulanan!",
    };
  }
  const current = await fetchExpenses();
  const targetIds: string[] = [];
  const next = current.map((c) => {
    if (c.status === "Approved" && c.periodKey === periodKey) {
      targetIds.push(c.id);
      return { ...c, status: "Proses" as const };
    }
    return c;
  });

  if (targetIds.length === 0) {
    return {
      success: false,
      error: `Tidak ada nota berstatus Approved pada periode ${formatExpensePeriodLabel(periodKey)} untuk diproses.`,
    };
  }

  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    for (const id of targetIds) {
      await supabase
        .from("expense_claims")
        .update({ status: "processing", updated_at: new Date().toISOString() })
        .eq("claim_number", id);
    }
  }

  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "PROCESS_MONTHLY_EXPENSE",
    module: "Report Expenses",
    detail: `Rekap periode ${formatExpensePeriodLabel(periodKey)} (${targetIds.length} klaim) dipindah ke status Proses pencairan`,
  });
  notifyChange();
  return { success: true, list: next, count: targetIds.length };
}

export async function markExpenseDisbursed(
  ids: string[],
  actor: DemoAccount,
  transferProofKey: string,
  transferProofName: string
): Promise<ExpenseClaim[]> {
  const idSet = new Set(ids);
  const current = await fetchExpenses();
  const affected: ExpenseClaim[] = [];
  const next = current.map((c) => {
    if (!idSet.has(c.id)) return c;
    const updated: ExpenseClaim = {
      ...c,
      status: "Selesai",
      transferProof: transferProofName,
      transferProofKey,
      transferProofName,
    };
    affected.push(updated);
    return updated;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    for (const id of ids) {
      const { error } = await supabase
        .from("expense_claims")
        .update({
          status: "completed",
          transfer_evidence_path: transferProofKey,
          updated_at: new Date().toISOString(),
        })
        .eq("claim_number", id);
      if (error) {
        console.warn("Supabase markExpenseDisbursed error:", error.message);
      }
    }
  }

  // Kirim notifikasi personal ke masing-masing pemilik klaim bahwa klaim sudah cair
  const notifiedUsers = new Set<string>();
  affected.forEach((c) => {
    const key = `${c.role}:${c.userCode || c.employee}`;
    if (notifiedUsers.has(key)) return;
    notifiedUsers.add(key);
    const userCount = affected.filter(
      (x) => (x.userCode || x.employee) === (c.userCode || c.employee)
    ).length;
    const userSum = affected
      .filter((x) => (x.userCode || x.employee) === (c.userCode || c.employee))
      .reduce((s, x) => s + x.amount, 0);
    pushNotification({
      targetRole: c.role,
      targetUserCode: c.userCode,
      title: `Klaim Expenses Sudah Cair (Selesai)`,
      body: `${userCount} nota klaim Anda senilai Rp ${userSum.toLocaleString("id-ID")} telah dicairkan oleh FC (${actor.name}). Bukti TF: ${transferProofName}.`,
      moduleKey: "expenses",
    });
  });

  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "DISBURSE_EXPENSE",
    module: "Report Expenses",
    detail: `${ids.length} klaim Selesai dicairkan (${transferProofName})`,
  });
  notifyChange();
  return next;
}

export async function withdrawExpenseToDraft(
  id: string,
  actor: DemoAccount
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    if (c.status !== "Pending") return c;
    target = { ...c, status: "Draft" };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const { error } = await supabase
      .from("expense_claims")
      .update({
        status: "pending",
        reviewed_by_name: "__DRAFT__",
        updated_at: new Date().toISOString(),
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase withdrawExpenseToDraft error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "WITHDRAW_EXPENSE_DRAFT",
      module: "Report Expenses",
      detail: `Klaim ${id} ditarik ke Draft oleh ${actor.name}`,
    });
  }
  notifyChange();
  return next;
}

export async function resubmitExpenseDraft(
  id: string,
  actor: DemoAccount
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    if (c.status !== "Draft") return c;
    const nextSt: ExpenseClaim["status"] = c.role === "FC" ? "Approved" : "Pending";
    target = { ...c, status: nextSt };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const { error } = await supabase
      .from("expense_claims")
      .update({
        status: toDbStatus(target.status),
        reviewed_by_name: target.status === "Approved" ? actor.name : null,
        updated_at: new Date().toISOString(),
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase resubmitExpenseDraft error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: "FC",
      title: `Klaim Nota Baru (${target.id})`,
      body: `${actor.name} mengirim ulang klaim ${target.type} sebesar Rp ${target.amount.toLocaleString("id-ID")}.`,
      moduleKey: "expenses",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "RESUBMIT_EXPENSE_DRAFT",
      module: "Report Expenses",
      detail: `Klaim ${id} dikirim ulang ke FC`,
    });
  }
  notifyChange();
  return next;
}

export async function updateExpenseDraft(
  id: string,
  actor: DemoAccount,
  payload: SubmitExpensePayload & { sendNow?: boolean }
): Promise<{ success: boolean; list?: ExpenseClaim[]; error?: string }> {
  const role: OperationalRole = actor.role === "ALL" ? "FC" : actor.role;
  const { type: normalizedType } = normalizeExpenseType(payload.type);
  if ((role === "MD" || role === "Salesman") && normalizedType === "PARKIR") {
    return {
      success: false,
      error: `Role ${role} hanya diperbolehkan mengajukan klaim ATK & Print (Parkir khusus MDPS & FC).`,
    };
  }
  if (!payload.amount || Number(payload.amount) <= 0) {
    return { success: false, error: "Nominal klaim harus lebih dari Rp 0!" };
  }

  const current = await fetchExpenses();
  const dateObj = payload.date || new Date().toISOString().split("T")[0];
  const periodKey = dateObj.slice(0, 7);
  const formattedDate = dateObj.includes("-")
    ? dateObj.split("-").reverse().join("/")
    : dateObj;

  const existing = current.find((c) => c.id === id);
  const isDraftEdit = !existing || existing.status === "Draft";
  const nextStatus: ExpenseClaim["status"] = isDraftEdit
    ? payload.sendNow
      ? role === "FC"
        ? "Approved"
        : "Pending"
      : "Draft"
    : existing.status;

  const encoded = encodeDbTypeAndNotes(normalizedType, payload.notes);

  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      type: normalizedType,
      amount: Number(payload.amount),
      date: formattedDate,
      periodKey,
      receiptPhoto: payload.receiptName || c.receiptPhoto,
      receiptKey: payload.receiptKey || c.receiptKey,
      receiptName: payload.receiptName || c.receiptName,
      notes: payload.notes?.trim() || undefined,
      status: nextStatus,
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const { error } = await supabase
      .from("expense_claims")
      .update({
        receipt_date: dateObj,
        period_key: periodKey,
        claim_type: encoded.dbClaimType,
        amount: target.amount,
        receipt_path: target.receiptKey || null,
        notes: encoded.dbNotes,
        status: toDbStatus(nextStatus),
        reviewed_by_name:
          nextStatus === "Draft"
            ? "__DRAFT__"
            : nextStatus === "Approved"
            ? actor.name
            : null,
        updated_at: new Date().toISOString(),
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase updateExpenseDraft error:", error.message);
    }
  }

  if (target && payload.sendNow && isDraftEdit) {
    pushNotification({
      targetRole: "FC",
      title: `Klaim Nota Baru (${target.id})`,
      body: `${actor.name} mengirim ulang klaim ${target.type} Rp ${target.amount.toLocaleString("id-ID")}.`,
      moduleKey: "expenses",
    });
  }

  notifyChange();
  return { success: true, list: next };
}

export async function revertExpenseStatus(
  id: string,
  actor: DemoAccount,
  targetStatus: "Draft" | "Pending" | "Approved" | "Proses"
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      status: targetStatus,
      ...(targetStatus !== "Proses" && targetStatus !== "Approved"
        ? { rejectionReason: undefined }
        : {}),
      ...(targetStatus === "Proses"
        ? { transferProof: undefined, transferProofKey: undefined, transferProofName: undefined }
        : {}),
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const updatePayload: Record<string, any> = {
      status: targetStatus === "Draft" ? "pending" : toDbStatus(targetStatus),
      reviewed_by_name:
        targetStatus === "Draft"
          ? "__DRAFT__"
          : targetStatus === "Pending"
          ? null
          : actor.name,
      updated_at: new Date().toISOString(),
    };
    if (targetStatus === "Proses") {
      updatePayload.transfer_evidence_path = null;
    }
    const { error } = await supabase
      .from("expense_claims")
      .update(updatePayload)
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase revertExpenseStatus error:", error.message);
    }
  }

  if (target) {
    if (targetStatus === "Pending") {
      pushNotification({
        targetRole: target.role,
        targetUserCode: target.userCode,
        title: `Approve Nota Dibatalkan FC (${target.id})`,
        body: `FC (${actor.name}) membatalkan persetujuan klaim ${target.type} Rp ${target.amount.toLocaleString("id-ID")}. Status kembali ke Pending.`,
        moduleKey: "expenses",
      });
    }
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "REVERT_EXPENSE_STATUS",
      module: "Report Expenses",
      detail: `${id} dikembalikan ke status ${targetStatus}`,
    });
  }
  notifyChange();
  return next;
}

export async function cancelExpenseClaim(
  id: string,
  actor: DemoAccount
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  const target = current.find((c) => c.id === id);
  const next = current.filter((c) => c.id !== id);
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const { error } = await supabase
      .from("expense_claims")
      .delete()
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase cancelExpenseClaim error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "DELETE_EXPENSE",
      module: "Report Expenses",
      detail: `Hapus klaim ${id} (${target.type} - ${target.employee})`,
    });
  }

  notifyChange();
  return next;
}

export type ExpenseBulkActionMode =
  | "cancel_proses"
  | "cancel_approve"
  | "cancel_cair"
  | "cancel_reject"
  | "delete";

export async function bulkRevertExpenseStatus(
  ids: string[],
  actor: DemoAccount,
  mode: Exclude<ExpenseBulkActionMode, "delete">
): Promise<ExpenseClaim[]> {
  if (ids.length === 0) return fetchExpenses();
  const idSet = new Set(ids);
  const current = await fetchExpenses();
  const nowIso = new Date().toISOString();

  const fcDraftIds: string[] = [];
  const pendingIds: string[] = [];
  const approvedIds: string[] = [];
  const prosesIds: string[] = [];
  const affected: ExpenseClaim[] = [];

  const next = current.map((c) => {
    if (!idSet.has(c.id)) return c;
    let targetStatus: ExpenseClaim["status"] = c.status;
    if (mode === "cancel_proses") {
      targetStatus = "Approved";
      approvedIds.push(c.id);
    } else if (mode === "cancel_approve") {
      if (c.role === "FC") {
        targetStatus = "Draft";
        fcDraftIds.push(c.id);
      } else {
        targetStatus = "Pending";
        pendingIds.push(c.id);
      }
    } else if (mode === "cancel_cair") {
      targetStatus = "Proses";
      prosesIds.push(c.id);
    } else if (mode === "cancel_reject") {
      targetStatus = "Pending";
      pendingIds.push(c.id);
    }

    const updated: ExpenseClaim = {
      ...c,
      status: targetStatus,
      ...(mode === "cancel_reject" || mode === "cancel_approve"
        ? { rejectionReason: undefined }
        : {}),
      ...(mode === "cancel_cair"
        ? { transferProof: undefined, transferProofKey: undefined, transferProofName: undefined }
        : {}),
    };
    affected.push(updated);
    return updated;
  });

  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    if (approvedIds.length > 0) {
      const { error } = await supabase
        .from("expense_claims")
        .update({ status: "approved", reviewed_by_name: actor.name, updated_at: nowIso })
        .in("claim_number", approvedIds);
      if (error) console.warn("bulkRevert approved error:", error.message);
    }
    if (fcDraftIds.length > 0) {
      const { error } = await supabase
        .from("expense_claims")
        .update({ status: "pending", reviewed_by_name: "__DRAFT__", updated_at: nowIso })
        .in("claim_number", fcDraftIds);
      if (error) console.warn("bulkRevert draft error:", error.message);
    }
    if (pendingIds.length > 0) {
      const { error } = await supabase
        .from("expense_claims")
        .update({ status: "pending", reviewed_by_name: null, updated_at: nowIso })
        .in("claim_number", pendingIds);
      if (error) console.warn("bulkRevert pending error:", error.message);
    }
    if (prosesIds.length > 0) {
      const { error } = await supabase
        .from("expense_claims")
        .update({
          status: "processing",
          transfer_evidence_path: null,
          reviewed_by_name: actor.name,
          updated_at: nowIso,
        })
        .in("claim_number", prosesIds);
      if (error) console.warn("bulkRevert proses error:", error.message);
    }
  }

  if (affected.length > 0) {
    const labelMap: Record<Exclude<ExpenseBulkActionMode, "delete">, string> = {
      cancel_proses: "Cancel Proses (kembali ke Approved)",
      cancel_approve: "Cancel Approve (kembali ke Pending/Draft)",
      cancel_cair: "Cancel Cair (kembali ke Proses)",
      cancel_reject: "Cancel Reject (kembali ke Pending)",
    };
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "BULK_REVERT_EXPENSE",
      module: "Report Expenses",
      detail: `${labelMap[mode]} untuk ${affected.length} klaim (${affected.map((x) => x.id).join(", ")})`,
    });
  }

  notifyChange();
  return next;
}

export async function bulkDeleteExpenseClaims(
  ids: string[],
  actor: DemoAccount
): Promise<ExpenseClaim[]> {
  if (ids.length === 0) return fetchExpenses();
  const idSet = new Set(ids);
  const current = await fetchExpenses();
  const removed = current.filter((c) => idSet.has(c.id));
  const next = current.filter((c) => !idSet.has(c.id));
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && removed.length > 0) {
    const { error } = await supabase
      .from("expense_claims")
      .delete()
      .in("claim_number", removed.map((c) => c.id));
    if (error) {
      console.warn("Supabase bulkDeleteExpenseClaims error:", error.message);
    }
  }

  if (removed.length > 0) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "BULK_DELETE_EXPENSE",
      module: "Report Expenses",
      detail: `Hapus massal ${removed.length} klaim (${removed.map((x) => x.id).join(", ")})`,
    });
  }

  notifyChange();
  return next;
}

/**
 * FC menolak nota yang SUDAH CAIR (Selesai) karena lampiran tidak sesuai:
 * status -> Rejected + refundRequired=true, refundStatus="waiting_user",
 * sehingga manpower terkait WAJIB transfer pengembalian ke rekening tujuan & upload bukti TF refund.
 */
export async function rejectDisbursedWithRefund(
  id: string,
  actor: DemoAccount,
  reason: string,
  refundBankInfo: string
): Promise<ExpenseClaim[]> {
  const cleanReason = reason.trim() || "Lampiran nota tidak sesuai setelah audit pencairan.";
  const cleanBank = refundBankInfo.trim();
  if (cleanBank) setDefaultRefundBankInfo(cleanBank);

  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      status: "Rejected",
      rejectionReason: cleanReason,
      refundRequired: true,
      refundStatus: "waiting_user",
      refundBankInfo: cleanBank,
      refundProofKey: undefined,
      refundProofName: undefined,
      refundSubmittedAt: undefined,
      refundVerifiedAt: undefined,
      refundVerifiedBy: undefined,
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const encoded = encodeDbTypeAndNotes(
      normalizeExpenseType(target.type).type,
      target.notes,
      extractMetaFromClaim(target)
    );
    const { error } = await supabase
      .from("expense_claims")
      .update({
        status: "rejected",
        reviewed_by_name: actor.name,
        notes: encoded.dbNotes,
        updated_at: new Date().toISOString(),
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase rejectDisbursedWithRefund error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: target.role,
      targetUserCode: target.userCode,
      title: `Wajib Refund TF - Nota ${target.id} Ditolak FC`,
      body: `Nota ${target.type} Rp ${target.amount.toLocaleString("id-ID")} yang sudah cair dinyatakan tidak sesuai (${cleanReason}). Mohon transfer pengembalian ke ${cleanBank || "rekening kas FC"} & upload bukti TF pengembalian.`,
      moduleKey: "expenses",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "REJECT_DISBURSED_REFUND",
      module: "Report Expenses",
      detail: `Nota cair ${id} ditolak (${cleanReason}) - Wajib refund ke ${cleanBank}`,
    });
  }

  notifyChange();
  return next;
}

/**
 * User terkait mengupload bukti transfer pengembalian dana (refund) ke rekening kas FC.
 */
export async function submitExpenseRefundProof(
  id: string,
  actor: DemoAccount,
  proofKey: string,
  proofName: string
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const nowIso = new Date().toISOString();
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      refundRequired: true,
      refundStatus: "submitted",
      refundProofKey: proofKey,
      refundProofName: proofName,
      refundSubmittedAt: nowIso,
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const encoded = encodeDbTypeAndNotes(
      normalizeExpenseType(target.type).type,
      target.notes,
      extractMetaFromClaim(target)
    );
    const { error } = await supabase
      .from("expense_claims")
      .update({
        notes: encoded.dbNotes,
        updated_at: nowIso,
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase submitExpenseRefundProof error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: "FC",
      title: `Bukti Refund TF Diupload (${target.id})`,
      body: `${actor.name} telah mengupload bukti transfer pengembalian dana Rp ${target.amount.toLocaleString("id-ID")} untuk nota ${target.id}. Silakan cek & verifikasi.`,
      moduleKey: "expenses",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "SUBMIT_EXPENSE_REFUND",
      module: "Report Expenses",
      detail: `${actor.name} upload bukti refund TF untuk ${id} (${proofName})`,
    });
  }

  notifyChange();
  return next;
}

/**
 * FC memverifikasi bukti refund yang diupload user (diterima -> verified, atau ditolak -> waiting_user lagi).
 */
export async function verifyExpenseRefund(
  id: string,
  actor: DemoAccount,
  accepted: boolean,
  note?: string
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  let target: ExpenseClaim | undefined;
  const nowIso = new Date().toISOString();
  const next = current.map((c) => {
    if (c.id !== id) return c;
    target = {
      ...c,
      refundRequired: true,
      refundStatus: accepted ? "verified" : "waiting_user",
      ...(accepted
        ? {
            refundVerifiedAt: nowIso,
            refundVerifiedBy: actor.name,
          }
        : {
            refundProofKey: undefined,
            refundProofName: undefined,
            refundSubmittedAt: undefined,
            rejectionReason: note?.trim()
              ? `${c.rejectionReason ? `${c.rejectionReason} | ` : ""}Bukti refund ditolak: ${note.trim()}`
              : c.rejectionReason,
          }),
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    const encoded = encodeDbTypeAndNotes(
      normalizeExpenseType(target.type).type,
      target.notes,
      extractMetaFromClaim(target)
    );
    const { error } = await supabase
      .from("expense_claims")
      .update({
        notes: encoded.dbNotes,
        updated_at: nowIso,
      })
      .eq("claim_number", id);
    if (error) {
      console.warn("Supabase verifyExpenseRefund error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: target.role,
      targetUserCode: target.userCode,
      title: accepted
        ? `Refund TF Diverifikasi FC (${target.id})`
        : `Bukti Refund TF Perlu Upload Ulang (${target.id})`,
      body: accepted
        ? `Pengembalian dana Rp ${target.amount.toLocaleString("id-ID")} untuk nota ${target.id} telah diverifikasi diterima oleh FC (${actor.name}).`
        : `Bukti refund untuk nota ${target.id} ditolak FC (${note || "bukti tidak terbaca/tidak sesuai"}). Mohon upload ulang bukti transfer pengembalian.`,
      moduleKey: "expenses",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: accepted ? "VERIFY_EXPENSE_REFUND" : "REJECT_EXPENSE_REFUND_PROOF",
      module: "Report Expenses",
      detail: `${id}: ${accepted ? "Refund diverifikasi diterima" : `Bukti refund ditolak (${note || "-"})`}`,
    });
  }

  notifyChange();
  return next;
}
