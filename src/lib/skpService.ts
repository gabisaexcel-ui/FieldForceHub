import { resolveTsForCity } from "./masterDataService";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type {
  DemoAccount,
  SkpDocument,
  SkpProgramType,
  SkpSelectedSku,
  SkpStatus,
} from "../types";

const SKP_STORAGE_KEY = "fieldforce:skp_documents";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

export async function fetchSkpDocuments(): Promise<SkpDocument[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("skp_documents")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: SkpDocument[] = data.map((d: any) => ({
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
          notRunningReason: d.not_running_reason || undefined,
          isAdditionalStore: Boolean(d.is_additional_store),
          tsSignature: d.ts_signature || undefined,
          tsSignedAt: d.ts_signed_at || undefined,
          signedProofKey: d.signed_skp_proof || undefined,
          fcVerified: Boolean(d.fc_verified),
          createdAt: d.created_at,
        }));
        localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(mapped));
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

async function persistSkpUpdate(updated: SkpDocument) {
  if (isSupabaseConfigured && supabase) {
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
        signed_skp_proof: updated.signedProofKey || null,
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
  updates?: Partial<SkpDocument>
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = { ...d, ...updates, status: "Menunggu TTD TS" };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "TS",
      title: `SKP Menunggu TTD TS (${target.skpNumber})`,
      body: `Toko ${target.store} (${target.city}) siap ditandatangani oleh ${target.ts}.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "SEND_SKP_TS",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} dikirim ke ${target.ts}`,
    });
  }
  notifyChange();
  return next;
}

export async function signSkpAsTs(
  id: string,
  actor: DemoAccount,
  signatureText: string
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      status: "Sudah TTD",
      tsSignature: signatureText || `TTD_TS_${actor.name}`,
      tsSignedAt: new Date().toISOString().split("T")[0],
    };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      title: `SKP Sudah Ditandatangani TS (${target.skpNumber})`,
      body: `SKP toko ${target.store} sudah di-TTD TS dan tersedia di akun Salesman (${target.salesman}).`,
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

export async function reportSkpExecution(
  id: string,
  actor: DemoAccount,
  payload: {
    status: "running" | "not_running";
    reason?: string;
    proofKey?: string;
    proofName?: string;
  }
): Promise<{ success: boolean; list?: SkpDocument[]; error?: string }> {
  if (payload.status === "not_running" && !payload.reason?.trim()) {
    return { success: false, error: "Alasan wajib diisi jika program tidak berjalan!" };
  }
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      status: "Menunggu Verifikasi FC",
      notRunningReason:
        payload.status === "not_running" ? payload.reason?.trim() : undefined,
      signedProofKey: payload.proofKey || d.signedProofKey,
      signedProofName: payload.proofName || d.signedProofName,
      fcVerified: false,
      // Temporary marker in claimStatus/notRunningReason: if notRunningReason is set, FC verification marks Program Tidak Jalan
    };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "FC",
      title: `Laporan SKP dari Salesman (${target.skpNumber})`,
      body: `${actor.name} melaporkan ${target.store} (${
        payload.status === "running" ? "Program Jalan" : "Program Tidak Jalan"
      }). Menunggu verifikasi FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "REPORT_SKP",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} -> ${payload.status}`,
    });
  }
  notifyChange();
  return { success: true, list: next };
}

export async function verifySkpExecutionAsFc(
  id: string,
  actor: DemoAccount,
  approved: boolean
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    const finalStatus: SkpStatus = !approved
      ? "Sudah TTD"
      : d.notRunningReason
      ? "Program Tidak Jalan"
      : "Program Jalan";
    target = {
      ...d,
      status: finalStatus,
      fcVerified: approved,
    };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "Salesman",
      title: `Verifikasi FC untuk SKP ${target.skpNumber}`,
      body: `Status toko ${target.store}: ${target.status}.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "VERIFY_SKP_FC",
      module: "SKP Otomatis",
      detail: `${target.skpNumber} -> ${target.status}`,
    });
  }
  notifyChange();
  return next;
}

export async function updateSkpClaim(
  id: string,
  actor: DemoAccount,
  payload: { claimStatus: "Belum" | "Sudah"; claimAmount?: number }
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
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
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: "TS",
      title: `Update Klaim SKP ${target.skpNumber}`,
      body: `${actor.name} mengupdate klaim ${target.store}: ${payload.claimStatus}${
        payload.claimAmount ? ` (Rp ${payload.claimAmount.toLocaleString("id-ID")})` : ""
      }.`,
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
  return next;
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
    salesman: account.name,
    salesmanCode: account.code || account.username,
    selectedSkus: row.selectedSkus,
    status: "Pengajuan Toko Baru",
    claimStatus: "Belum",
    isAdditionalStore: true,
    createdAt: new Date().toISOString(),
  };

  const next = [newDoc, ...current];
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));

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
      created_by_name: account.name,
    });
    if (error) {
      console.warn("Supabase requestAdditionalStore error:", error.message);
    }
  }

  pushNotification({
    targetRole: "FC",
    title: `Pengajuan Tambah Toko Program (${newDoc.store})`,
    body: `${account.name} mengajukan tambahan toko ${newDoc.store} (${newDoc.city}). Menunggu review FC.`,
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
  approved: boolean
): Promise<SkpDocument[]> {
  const current = await fetchSkpDocuments();
  let target: SkpDocument | undefined;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    target = {
      ...d,
      status: approved ? "Menunggu TTD TS" : "Ditolak FC",
    };
    return target;
  });
  localStorage.setItem(SKP_STORAGE_KEY, JSON.stringify(next));
  if (target) {
    await persistSkpUpdate(target);
    pushNotification({
      targetRole: approved ? "TS" : "Salesman",
      title: approved
        ? `SKP Toko Tambahan Disetujui FC (${target.skpNumber})`
        : `Pengajuan Toko Tambahan Ditolak (${target.store})`,
      body: approved
        ? `Toko ${target.store} (${target.city}) disetujui FC dan menunggu TTD TS (${target.ts}).`
        : `Pengajuan toko ${target.store} ditolak oleh FC.`,
      moduleKey: "skp",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: approved ? "APPROVE_ADD_STORE" : "REJECT_ADD_STORE",
      module: "SKP Otomatis",
      detail: `${target.store} -> ${target.status}`,
    });
  }
  notifyChange();
  return next;
}
