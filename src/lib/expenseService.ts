import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, ExpenseClaim, OperationalRole } from "../types";

const EXPENSE_STORAGE_KEY = "fieldforce:expense_claims";
const CASH_ADVANCE_STORAGE_KEY = "fieldforce:cash_advance";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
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
        const mapped: ExpenseClaim[] = data.map((d: any) => ({
          id: d.claim_number || d.id,
          employee: d.employee_name || d.user_code || "Manpower",
          userCode: d.user_code || undefined,
          role: (d.user_role as OperationalRole) || "MD",
          position: d.position || d.user_role || "Manpower",
          area: d.area_code || "Surabaya",
          type: (d.claim_type as ExpenseClaim["type"]) || "ATK",
          amount: Number(d.amount || 0),
          date: d.receipt_date || "",
          periodKey: d.period_key || (d.receipt_date ? String(d.receipt_date).slice(0, 7) : new Date().toISOString().slice(0, 7)),
          receiptPhoto: d.receipt_path || undefined,
          receiptKey: d.receipt_path || undefined,
          status: mapDbStatus(d.status),
          transferProof: d.transfer_evidence_path || undefined,
          transferProofKey: d.transfer_evidence_path || undefined,
          notes: d.notes || undefined,
        }));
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
  type: "ATK" | "Parkir" | "PARKIR";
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
  const normalizedType = payload.type.toUpperCase() === "PARKIR" ? "PARKIR" : "ATK";

  // Validasi aturan role: MD & Salesman hanya boleh ATK; MDPS & FC boleh Parkir + ATK
  if ((role === "MD" || role === "Salesman") && normalizedType === "PARKIR") {
    return {
      success: false,
      error: `Role ${role} hanya diperbolehkan mengajukan klaim ATK (Parkir khusus MDPS & FC).`,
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

  const newClaim: ExpenseClaim = {
    id: `EXP-${Math.floor(100 + Math.random() * 899)}`,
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
    status: "Pending",
    notes: payload.notes,
  };

  const next = [newClaim, ...current];
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("expense_claims")
      .insert({
        claim_number: newClaim.id,
        user_code: newClaim.userCode,
        employee_name: newClaim.employee,
        user_role: newClaim.role,
        position: newClaim.position,
        receipt_date: dateObj,
        period_key: periodKey,
        claim_type: normalizedType === "PARKIR" ? "PARKIR" : "ATK",
        amount: newClaim.amount,
        receipt_path: newClaim.receiptKey,
        status: "pending",
        area_code: newClaim.area,
        division_code: newClaim.role,
        notes: newClaim.notes || null,
      })
      .then(() => undefined, () => undefined);
  }

  pushNotification({
    targetRole: "FC",
    title: `Klaim Nota Baru (${newClaim.id})`,
    body: `${account.name} (${role}) mengajukan klaim ${normalizedType} sebesar Rp ${newClaim.amount.toLocaleString("id-ID")}.`,
    moduleKey: "expenses",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "SUBMIT_EXPENSE",
    module: "Report Expenses",
    detail: `${newClaim.id} (${normalizedType}) Rp ${newClaim.amount.toLocaleString("id-ID")}`,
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
    };
    return target;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && target) {
    void supabase
      .from("expense_claims")
      .update({
        status: toDbStatus(target.status),
        reviewed_by_name: actor.name,
        updated_at: new Date().toISOString(),
      })
      .eq("claim_number", id)
      .then(() => undefined, () => undefined);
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
): Promise<ExpenseClaim[]> {
  const current = await fetchExpenses();
  const targetIds: string[] = [];
  const next = current.map((c) => {
    if (c.status === "Approved" && (!periodKey || periodKey === "ALL" || c.periodKey === periodKey)) {
      targetIds.push(c.id);
      return { ...c, status: "Proses" as const };
    }
    return c;
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && targetIds.length > 0) {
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
    detail: `Rekap periode ${periodKey} (${targetIds.length} klaim) dipindah ke status Proses pencairan`,
  });
  notifyChange();
  return next;
}

export async function markExpenseDisbursed(
  ids: string[],
  actor: DemoAccount,
  transferProofKey: string,
  transferProofName: string
): Promise<ExpenseClaim[]> {
  const idSet = new Set(ids);
  const current = await fetchExpenses();
  const next = current.map((c) => {
    if (!idSet.has(c.id)) return c;
    return {
      ...c,
      status: "Selesai" as const,
      transferProof: transferProofName,
      transferProofKey,
      transferProofName,
    };
  });
  localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    for (const id of ids) {
      void supabase
        .from("expense_claims")
        .update({
          status: "completed",
          transfer_evidence_path: transferProofKey,
          updated_at: new Date().toISOString(),
        })
        .eq("claim_number", id)
        .then(() => undefined, () => undefined);
    }
  }

  pushNotification({
    targetRole: "ALL",
    title: "Pencairan Klaim Expenses Selesai",
    body: `${ids.length} klaim expenses telah dicairkan oleh FC dengan bukti transfer (${transferProofName}).`,
    moduleKey: "expenses",
  });
  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "DISBURSE_EXPENSE",
    module: "Report Expenses",
    detail: `${ids.length} klaim Selesai dicairkan`,
  });
  notifyChange();
  return next;
}
