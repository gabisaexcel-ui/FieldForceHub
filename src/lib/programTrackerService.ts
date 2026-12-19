import { resolveTsForCity } from "./masterDataService";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, OperationalRole, ProgramTrackerItem } from "../types";

const PROGRAM_STORAGE_KEY = "fieldforce:program_tracker";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

export async function fetchProgramItems(): Promise<ProgramTrackerItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("program_tracker_submissions")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: ProgramTrackerItem[] = data.map((d: any) => ({
          id: d.id,
          store: d.store_name,
          owner: d.owner_name,
          ownerCode: d.owner_code || undefined,
          ownerRole: (d.owner_role as OperationalRole) || "MD",
          city: d.city,
          program: d.program_type,
          programType: d.program_type,
          status: "Jalan",
          verificationStatus: (d.status as any) || "Menunggu Verifikasi",
          claim: "Belum",
          photos: Array.isArray(d.photo_paths) ? d.photo_paths : [],
          photoKeys: Array.isArray(d.photo_paths) ? d.photo_paths : [],
          notes: d.notes || "",
          lastUpdated: d.created_at
            ? new Date(d.created_at).toLocaleString("id-ID")
            : "Baru saja",
        }));
        localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch (err) {
      console.warn("fetchProgramItems error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(PROGRAM_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

export interface CreateProgramSubmissionPayload {
  store: string;
  city: string;
  program: string;
  programType: string;
  period?: string;
  budgetAmount?: number;
  targetRoles?: OperationalRole[];
  notes: string;
  photos: string[];
  photoKeys: string[];
  status?: "Jalan" | "Tidak Jalan";
}

export async function submitProgramDocumentation(
  account: DemoAccount,
  payload: CreateProgramSubmissionPayload
): Promise<{ success: boolean; items?: ProgramTrackerItem[]; error?: string }> {
  if (!payload.store.trim() || !payload.notes.trim()) {
    return { success: false, error: "Nama toko dan keterangan wajib diisi!" };
  }
  if (!payload.photoKeys.length && !payload.photos.length) {
    return { success: false, error: "Minimal 1 foto dokumentasi (JPG/PNG) wajib diupload!" };
  }

  const current = await fetchProgramItems();
  const tsInfo = resolveTsForCity(payload.city);
  let persistedId = `PRG-${Date.now().toString().slice(-4)}`;
  if (isSupabaseConfigured && supabase) {
    const { data: inserted, error: insertErr } = await supabase
      .from("program_tracker_submissions")
      .insert({
        store_name: payload.store.trim(),
        city: payload.city.trim(),
        program_type: payload.program.trim(),
        owner_code: account.code || account.username || null,
        owner_name: account.name,
        owner_role: account.role === "ALL" ? "FC" : account.role,
        notes: payload.notes.trim(),
        photo_paths: payload.photoKeys.length ? payload.photoKeys : payload.photos,
        status: "Menunggu Verifikasi",
      })
      .select("id")
      .single();
    if (insertErr) {
      console.warn("program_tracker_submissions insert error:", insertErr.message);
    } else if (inserted?.id) {
      persistedId = inserted.id;
    }
  }

  const newItem: ProgramTrackerItem = {
    id: persistedId,
    store: payload.store.trim(),
    owner: account.name,
    ownerCode: account.code || account.username,
    ownerRole: account.role === "ALL" ? "FC" : account.role,
    city: payload.city.trim(),
    program: payload.program.trim(),
    programType: payload.programType,
    period: payload.period || new Date().toLocaleDateString("id-ID", { month: "short", year: "numeric" }),
    budgetAmount: payload.budgetAmount,
    tsName: tsInfo.tsName,
    targetRoles: payload.targetRoles || ["MD", "MDPS", "Salesman"],
    status: payload.status || "Jalan",
    verificationStatus: "Menunggu Verifikasi",
    claim: "Belum",
    photos: payload.photos,
    photoKeys: payload.photoKeys,
    notes: payload.notes.trim(),
    lastUpdated: new Date().toLocaleString("id-ID"),
  };

  const next = [newItem, ...current];
  localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(next));

  pushNotification({
    targetRole: "FC",
    title: `Dokumentasi Program Baru (${newItem.store})`,
    body: `${account.name} (${account.role}) mengupload ${newItem.photos.length} foto dokumentasi untuk ${newItem.program}.`,
    moduleKey: "programs",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "UPLOAD_PROGRAM_DOC",
    module: "Program Tracker",
    detail: `${newItem.store} (${newItem.photos.length} foto)`,
  });
  notifyChange();
  return { success: true, items: next };
}

export async function verifyProgramDocumentation(
  id: string,
  actor: DemoAccount,
  status: "Terverifikasi" | "Revisi"
): Promise<ProgramTrackerItem[]> {
  const current = await fetchProgramItems();
  let target: ProgramTrackerItem | undefined;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    target = { ...item, verificationStatus: status };
    return target;
  });
  localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    void supabase
      .from("program_tracker_submissions")
      .update({
        status,
        verified_by: actor.name,
        verified_at: new Date().toISOString(),
      })
      .eq("id", id)
      .then(() => undefined, () => undefined);
  }

  if (target) {
    pushNotification({
      targetRole: target.ownerRole || "ALL",
      targetUserCode: target.ownerCode,
      title: `Verifikasi Dokumentasi Program (${target.store})`,
      body: `Dokumentasi ${target.program} berstatus: ${status} oleh ${actor.name}.`,
      moduleKey: "programs",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "VERIFY_PROGRAM_DOC",
      module: "Program Tracker",
      detail: `${target.store} -> ${status}`,
    });
  }
  notifyChange();
  return next;
}
