import { resolveTsForCity } from "./masterDataService";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type {
  DemoAccount,
  OperationalRole,
  ProgramTrackerItem,
  ProgramTrackerPhoto,
  ProgramTrackerRevisionEntry,
  ProgramTrackerTask,
} from "../types";

const TASK_STORAGE_KEY = "fieldforce:program_tracker_tasks";
const PROGRAM_STORAGE_KEY = "fieldforce:program_tracker";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

export function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function saveTasksCache(list: ProgramTrackerTask[]) {
  try {
    localStorage.setItem(TASK_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore quota
  }
}

function saveSubmissionsCache(list: ProgramTrackerItem[]) {
  try {
    localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(list));
  } catch {
    try {
      const compact = list.map((it) => ({
        ...it,
        photoFiles: it.photoFiles?.map((p) => ({ ...p, dataUrl: undefined })),
        archivedPhotoFiles: it.archivedPhotoFiles?.map((p) => ({ ...p, dataUrl: undefined })),
      }));
      localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore
    }
  }
}

function mergeArchivedPhotos(
  existing: ProgramTrackerPhoto[] | undefined,
  prev: ProgramTrackerPhoto[]
): ProgramTrackerPhoto[] {
  const map = new Map<string, ProgramTrackerPhoto>();
  (existing || []).forEach((p) => {
    if (p && (p.key || p.id)) map.set(p.key || p.id, p);
  });
  prev.forEach((p) => {
    if (p && (p.key || p.id)) map.set(p.key || p.id, p);
  });
  return Array.from(map.values()).slice(-10);
}

interface StoredSubmissionEnvelope {
  version: 2;
  reportDate?: string;
  programType?: string;
  period?: string;
  budgetAmount?: number;
  tsName?: string;
  skpNumber?: string;
  photos: ProgramTrackerPhoto[];
  archivedPhotos?: ProgramTrackerPhoto[];
  revisionHistory?: ProgramTrackerRevisionEntry[];
}

function parseSubmissionPhotoPayload(raw: any, fallbackCreatedAt?: string): {
  reportDate: string;
  programType?: string;
  period?: string;
  budgetAmount?: number;
  tsName?: string;
  skpNumber?: string;
  photoFiles: ProgramTrackerPhoto[];
  archivedPhotoFiles: ProgramTrackerPhoto[];
  revisionHistory: ProgramTrackerRevisionEntry[];
} {
  const defaultDate = fallbackCreatedAt
    ? fallbackCreatedAt.slice(0, 10)
    : getLocalTodayIso();

  if (raw && !Array.isArray(raw) && typeof raw === "object" && Array.isArray(raw.photos)) {
    const mapPhoto = (arr: any[]): ProgramTrackerPhoto[] =>
      arr
        .filter((p) => p && (p.key || p.dataUrl || p.name))
        .map((p, idx) => ({
          id: p.id || `photo-${idx}-${Date.now()}`,
          key: p.key || p.dataUrl || "",
          name: p.name || `Foto_${idx + 1}.jpg`,
          dataUrl:
            p.dataUrl ||
            (typeof p.key === "string" &&
            (p.key.startsWith("data:") || p.key.startsWith("http"))
              ? p.key
              : undefined),
          uploadedAt: p.uploadedAt || undefined,
        }));
    return {
      reportDate: raw.reportDate || defaultDate,
      programType: raw.programType || undefined,
      period: raw.period || undefined,
      budgetAmount: raw.budgetAmount != null ? Number(raw.budgetAmount) : undefined,
      tsName: raw.tsName || undefined,
      skpNumber: raw.skpNumber || undefined,
      photoFiles: mapPhoto(raw.photos),
      archivedPhotoFiles: Array.isArray(raw.archivedPhotos)
        ? mapPhoto(raw.archivedPhotos)
        : [],
      revisionHistory: Array.isArray(raw.revisionHistory) ? raw.revisionHistory : [],
    };
  }

  // Legacy array of string keys/names
  const arr = Array.isArray(raw) ? raw : [];
  const legacyPhotos: ProgramTrackerPhoto[] = arr.map((item: any, idx: number) => {
    if (typeof item === "string") {
      const isUrl = item.startsWith("data:") || item.startsWith("http");
      return {
        id: `legacy-${idx}`,
        key: item,
        name: isUrl ? `Foto_${idx + 1}.jpg` : item.split("/").pop() || `Foto_${idx + 1}.jpg`,
        dataUrl: isUrl ? item : undefined,
      };
    }
    return {
      id: item?.id || `legacy-${idx}`,
      key: item?.key || item?.dataUrl || "",
      name: item?.name || `Foto_${idx + 1}.jpg`,
      dataUrl: item?.dataUrl || undefined,
    };
  });

  return {
    reportDate: defaultDate,
    photoFiles: legacyPhotos,
    archivedPhotoFiles: [],
    revisionHistory: [],
  };
}

function serializeSubmissionPhotoPayload(item: ProgramTrackerItem): StoredSubmissionEnvelope {
  let runningBytes = 0;
  const MAX_TOTAL_BYTES = 9_500_000;
  const pack = (list: ProgramTrackerPhoto[] = []) =>
    list.map((p) => {
      const canEmbed =
        Boolean(p.dataUrl) && runningBytes + (p.dataUrl?.length || 0) <= MAX_TOTAL_BYTES;
      if (canEmbed && p.dataUrl) {
        runningBytes += p.dataUrl.length;
      }
      return {
        id: p.id,
        key: p.key,
        name: p.name,
        dataUrl: canEmbed ? p.dataUrl : undefined,
        uploadedAt: p.uploadedAt,
      };
    });

  return {
    version: 2,
    reportDate: item.reportDate,
    programType: item.programType,
    period: item.period,
    budgetAmount: item.budgetAmount,
    tsName: item.tsName,
    skpNumber: item.skpNumber,
    photos: pack(item.photoFiles || []),
    archivedPhotos: pack(item.archivedPhotoFiles || []),
    revisionHistory: item.revisionHistory || [],
  };
}

// =========================================================================
// 1. PROGRAM TRACKER TASKS (Dibuat FC -> Dikerjakan MD / MDPS / Salesman)
// =========================================================================
export async function fetchProgramTasks(): Promise<ProgramTrackerTask[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("program_tracker_tasks")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: ProgramTrackerTask[] = data.map((d: any) => {
          // Ekstrak skpNumber opsional bila disematkan pada created_by_name ("Nama|SKP:xxx")
          const rawCreator = String(d.created_by_name || "");
          const skpMatch = rawCreator.match(/\|SKP:([^|]+)$/);
          const cleanCreator = skpMatch ? rawCreator.replace(/\|SKP:[^|]+$/, "") : rawCreator;
          return {
            id: d.id,
            title: d.title,
            programType: d.program_type || "Visibility",
            periodStart: d.period_start || getLocalTodayIso(),
            periodEnd: d.period_end || getLocalTodayIso(),
            budgetAmount: Number(d.budget_amount || 0),
            city: d.city || "Surabaya",
            tsName: d.ts_name || resolveTsForCity(d.city || "Surabaya").tsName,
            targetStore: d.target_store || "-",
            targetRoles: Array.isArray(d.target_roles)
              ? (d.target_roles as OperationalRole[])
              : ["MD", "MDPS", "Salesman"],
            skpNumber: skpMatch ? skpMatch[1] : undefined,
            createdByName: cleanCreator || "FC",
            createdAt: d.created_at,
          };
        });
        saveTasksCache(mapped);
        return mapped;
      }
    } catch (err) {
      console.warn("fetchProgramTasks error:", err);
    }
  }
  try {
    const raw = localStorage.getItem(TASK_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

export interface ProgramTaskInput {
  title: string;
  programType: string;
  periodStart: string;
  periodEnd: string;
  budgetAmount: number;
  city: string;
  targetStore: string;
  targetRoles: OperationalRole[];
  skpNumber?: string;
}

export async function createProgramTask(
  actor: DemoAccount,
  input: ProgramTaskInput
): Promise<{ success: boolean; tasks?: ProgramTrackerTask[]; error?: string }> {
  if (!input.title.trim() || !input.targetStore.trim() || !input.city.trim()) {
    return { success: false, error: "Nama program, target toko, dan kota wajib diisi." };
  }
  if (!input.targetRoles.length) {
    return { success: false, error: "Pilih minimal 1 role pelaksana (MD / MDPS / Salesman)." };
  }
  if (input.periodEnd < input.periodStart) {
    return { success: false, error: "Tanggal periode selesai tidak boleh lebih awal dari mulai." };
  }

  const current = await fetchProgramTasks();
  const tsInfo = resolveTsForCity(input.city);
  let persistedId = `TASK-${Date.now()}`;
  const creatorField = input.skpNumber
    ? `${actor.name}|SKP:${input.skpNumber}`
    : actor.name;

  if (isSupabaseConfigured && supabase) {
    const { data: inserted, error } = await supabase
      .from("program_tracker_tasks")
      .insert({
        title: input.title.trim(),
        program_type: input.programType,
        period_start: input.periodStart,
        period_end: input.periodEnd,
        budget_amount: Number(input.budgetAmount) || 0,
        city: input.city.trim(),
        ts_name: tsInfo.tsName,
        target_store: input.targetStore.trim(),
        target_roles: input.targetRoles,
        created_by_name: creatorField,
      })
      .select("id")
      .single();
    if (error) {
      console.warn("program_tracker_tasks insert error:", error.message);
    } else if (inserted?.id) {
      persistedId = inserted.id;
    }
  }

  const created: ProgramTrackerTask = {
    id: persistedId,
    title: input.title.trim(),
    programType: input.programType,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    budgetAmount: Number(input.budgetAmount) || 0,
    city: input.city.trim(),
    tsName: tsInfo.tsName,
    targetStore: input.targetStore.trim(),
    targetRoles: input.targetRoles,
    skpNumber: input.skpNumber || undefined,
    createdByName: actor.name,
    createdAt: new Date().toISOString(),
  };

  const next = [created, ...current];
  saveTasksCache(next);

  // Kirim notifikasi ke setiap role target
  input.targetRoles.forEach((role) => {
    pushNotification({
      targetRole: role,
      title: `Tugas Program Baru (${created.targetStore})`,
      body: `FC (${actor.name}) menugaskan dokumentasi foto "${created.title}" di ${created.targetStore} (${created.city}), periode ${created.periodStart} s/d ${created.periodEnd}.`,
      moduleKey: "programs",
    });
  });

  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "CREATE_PROGRAM_TASK",
    module: "Program Tracker",
    detail: `${created.title} - ${created.targetStore} (${created.targetRoles.join(", ")})`,
  });
  notifyChange();
  return { success: true, tasks: next };
}

export async function updateProgramTask(
  id: string,
  actor: DemoAccount,
  input: ProgramTaskInput
): Promise<{ success: boolean; tasks?: ProgramTrackerTask[]; error?: string }> {
  if (!input.title.trim() || !input.targetStore.trim() || !input.city.trim()) {
    return { success: false, error: "Nama program, target toko, dan kota wajib diisi." };
  }
  if (!input.targetRoles.length) {
    return { success: false, error: "Pilih minimal 1 role pelaksana (MD / MDPS / Salesman)." };
  }
  if (input.periodEnd < input.periodStart) {
    return { success: false, error: "Tanggal periode selesai tidak boleh lebih awal dari mulai." };
  }

  const current = await fetchProgramTasks();
  const tsInfo = resolveTsForCity(input.city);
  const creatorField = input.skpNumber
    ? `${actor.name}|SKP:${input.skpNumber}`
    : actor.name;

  const next = current.map((t) =>
    t.id === id
      ? {
          ...t,
          title: input.title.trim(),
          programType: input.programType,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          budgetAmount: Number(input.budgetAmount) || 0,
          city: input.city.trim(),
          tsName: tsInfo.tsName,
          targetStore: input.targetStore.trim(),
          targetRoles: input.targetRoles,
          skpNumber: input.skpNumber || undefined,
        }
      : t
  );
  saveTasksCache(next);

  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_tasks")
      .update({
        title: input.title.trim(),
        program_type: input.programType,
        period_start: input.periodStart,
        period_end: input.periodEnd,
        budget_amount: Number(input.budgetAmount) || 0,
        city: input.city.trim(),
        ts_name: tsInfo.tsName,
        target_store: input.targetStore.trim(),
        target_roles: input.targetRoles,
        created_by_name: creatorField,
      })
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_tasks update error:", error.message);
    }
  }

  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "UPDATE_PROGRAM_TASK",
    module: "Program Tracker",
    detail: `Edit tugas ${input.title} (${input.targetStore})`,
  });
  notifyChange();
  return { success: true, tasks: next };
}

export async function deleteProgramTask(
  id: string,
  actor: DemoAccount
): Promise<ProgramTrackerTask[]> {
  const current = await fetchProgramTasks();
  const target = current.find((t) => t.id === id);
  const next = current.filter((t) => t.id !== id);
  saveTasksCache(next);

  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase.from("program_tracker_tasks").delete().eq("id", id);
    if (error) {
      console.warn("program_tracker_tasks delete error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "DELETE_PROGRAM_TASK",
      module: "Program Tracker",
      detail: `Hapus tugas ${target.title} (${target.targetStore})`,
    });
  }
  notifyChange();
  return next;
}

// =========================================================================
// 2. PROGRAM TRACKER SUBMISSIONS (Multi-Laporan per Tugas / per Tanggal)
// =========================================================================
export async function fetchProgramItems(): Promise<ProgramTrackerItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("program_tracker_submissions")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: ProgramTrackerItem[] = data.map((d: any) => {
          const parsed = parseSubmissionPhotoPayload(d.photo_paths, d.created_at);
          return {
            id: d.id,
            taskId: d.task_id || undefined,
            skpNumber: parsed.skpNumber,
            reportDate: parsed.reportDate,
            store: d.store_name,
            owner: d.owner_name,
            ownerCode: d.owner_code || undefined,
            ownerRole: (d.owner_role as OperationalRole) || "MD",
            city: d.city,
            program: d.program_type,
            programType: parsed.programType || d.program_type,
            period: parsed.period,
            budgetAmount: parsed.budgetAmount,
            tsName: parsed.tsName || resolveTsForCity(d.city || "Surabaya").tsName,
            status: "Jalan",
            verificationStatus: (d.status as any) || "Menunggu Verifikasi",
            verifiedBy: d.verified_by || undefined,
            verifiedAt: d.verified_at || undefined,
            claim: "Belum",
            photos: parsed.photoFiles.map((p) => p.name),
            photoKeys: parsed.photoFiles.map((p) => p.key),
            photoFiles: parsed.photoFiles,
            archivedPhotoFiles: parsed.archivedPhotoFiles,
            revisionHistory: parsed.revisionHistory,
            notes: d.notes || "",
            lastUpdated: d.created_at
              ? new Date(d.created_at).toLocaleString("id-ID")
              : "Baru saja",
          };
        });
        saveSubmissionsCache(mapped);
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
  taskId?: string;
  skpNumber?: string;
  reportDate?: string;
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
  photoFiles?: ProgramTrackerPhoto[];
  status?: "Jalan" | "Tidak Jalan";
}

export async function submitProgramDocumentation(
  account: DemoAccount,
  payload: CreateProgramSubmissionPayload
): Promise<{ success: boolean; items?: ProgramTrackerItem[]; error?: string }> {
  if (!payload.store.trim() || !payload.notes.trim()) {
    return { success: false, error: "Nama toko dan keterangan dokumentasi wajib diisi!" };
  }
  const photoFiles: ProgramTrackerPhoto[] =
    payload.photoFiles && payload.photoFiles.length > 0
      ? payload.photoFiles
      : payload.photoKeys.map((k, idx) => ({
          id: `photo-${Date.now()}-${idx}`,
          key: k,
          name: payload.photos[idx] || `Foto_${idx + 1}.jpg`,
          uploadedAt: new Date().toISOString(),
        }));

  if (photoFiles.length === 0) {
    return { success: false, error: "Minimal 1 foto dokumentasi (JPG/PNG) wajib diupload!" };
  }

  const current = await fetchProgramItems();
  const tsInfo = resolveTsForCity(payload.city);
  const reportDate = (payload.reportDate || getLocalTodayIso()).slice(0, 10);

  const draftItem: ProgramTrackerItem = {
    id: `PRG-${Date.now().toString().slice(-5)}`,
    taskId: payload.taskId,
    skpNumber: payload.skpNumber,
    reportDate,
    store: payload.store.trim(),
    owner: account.name,
    ownerCode: account.code || account.username,
    ownerRole: account.role === "ALL" ? "FC" : account.role,
    city: payload.city.trim(),
    program: payload.program.trim(),
    programType: payload.programType,
    period:
      payload.period ||
      new Date().toLocaleDateString("id-ID", { month: "short", year: "numeric" }),
    budgetAmount: payload.budgetAmount,
    tsName: tsInfo.tsName,
    targetRoles: payload.targetRoles || ["MD", "MDPS", "Salesman"],
    status: payload.status || "Jalan",
    verificationStatus: "Menunggu Verifikasi",
    claim: "Belum",
    photos: photoFiles.map((p) => p.name),
    photoKeys: photoFiles.map((p) => p.key),
    photoFiles,
    archivedPhotoFiles: [],
    revisionHistory: [],
    notes: payload.notes.trim(),
    lastUpdated: new Date().toLocaleString("id-ID"),
  };

  const validTaskUuid =
    payload.taskId && /^[0-9a-f-]{36}$/i.test(payload.taskId) ? payload.taskId : null;

  if (isSupabaseConfigured && supabase) {
    const { data: inserted, error: insertErr } = await supabase
      .from("program_tracker_submissions")
      .insert({
        task_id: validTaskUuid,
        store_name: draftItem.store,
        city: draftItem.city,
        program_type: draftItem.program,
        owner_code: draftItem.ownerCode || null,
        owner_name: draftItem.owner,
        owner_role: draftItem.ownerRole || "MD",
        notes: draftItem.notes,
        photo_paths: serializeSubmissionPhotoPayload(draftItem),
        status: "Menunggu Verifikasi",
      })
      .select("id")
      .single();
    if (insertErr) {
      console.warn("program_tracker_submissions insert error:", insertErr.message);
    } else if (inserted?.id) {
      draftItem.id = inserted.id;
    }
  }

  const next = [draftItem, ...current];
  saveSubmissionsCache(next);

  // Dual notification sesuai Excel: FC (input diterima) & Manpower (status input tersimpan)
  pushNotification({
    targetRole: "FC",
    title: `Dokumentasi Program Diterima (${draftItem.store})`,
    body: `${account.name} (${account.role}) mengupload ${photoFiles.length} foto dokumentasi tgl ${reportDate} untuk "${draftItem.program}".`,
    moduleKey: "programs",
  });
  pushNotification({
    targetRole: account.role === "ALL" ? "FC" : account.role,
    targetUserCode: account.code || account.username,
    title: `Dokumentasi Program Tersimpan (${draftItem.store})`,
    body: `Laporan foto tgl ${reportDate} (${photoFiles.length} foto) untuk "${draftItem.program}" berhasil tersimpan & menunggu verifikasi FC.`,
    moduleKey: "programs",
  });

  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "UPLOAD_PROGRAM_DOC",
    module: "Program Tracker",
    detail: `${draftItem.store} tgl ${reportDate} (${photoFiles.length} foto)`,
  });
  notifyChange();
  return { success: true, items: next };
}

export async function verifyProgramDocumentation(
  id: string,
  actor: DemoAccount,
  status: "Terverifikasi" | "Revisi",
  revisionNote?: string
): Promise<ProgramTrackerItem[]> {
  const current = await fetchProgramItems();
  let target: ProgramTrackerItem | undefined;
  const nowIso = new Date().toISOString();

  const next = current.map((item) => {
    if (item.id !== id) return item;
    const nextHistory = [...(item.revisionHistory || [])];
    const currentPhotos = item.photoFiles || [];
    let nextArchive = item.archivedPhotoFiles || [];

    if (status === "Revisi") {
      nextArchive = mergeArchivedPhotos(nextArchive, currentPhotos);
      nextHistory.push({
        id: `prev-${Date.now()}`,
        at: nowIso,
        actorName: actor.name,
        actorRole: actor.role,
        stage: "FC_TO_MANPOWER",
        stageLabel: "Revisi FC -> Manpower",
        note:
          revisionNote?.trim() ||
          "Dokumentasi foto perlu diperbaiki / diupload ulang dengan sudut pandang yang lebih jelas.",
        beforePhotos: currentPhotos.map((p) => ({ id: p.id, key: p.key, name: p.name })),
      });
    }

    target = {
      ...item,
      verificationStatus: status,
      verifiedBy: actor.name,
      verifiedAt: nowIso,
      archivedPhotoFiles: nextArchive,
      revisionHistory: nextHistory,
    };
    return target;
  });

  saveSubmissionsCache(next);

  if (isSupabaseConfigured && supabase && target && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_submissions")
      .update({
        status,
        verified_by: actor.name,
        verified_at: nowIso,
        photo_paths: serializeSubmissionPhotoPayload(target),
      })
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_submissions verify error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: target.ownerRole || "ALL",
      targetUserCode: target.ownerCode,
      title:
        status === "Revisi"
          ? `Revisi Dokumentasi Program (${target.store})`
          : `Dokumentasi Program Terverifikasi (${target.store})`,
      body:
        status === "Revisi"
          ? `FC (${actor.name}) meminta revisi foto "${target.program}": "${
              revisionNote?.trim() || "Mohon cek & upload ulang foto dokumentasi."
            }"`
          : `Dokumentasi "${target.program}" tgl ${target.reportDate || "-"} sudah Terverifikasi oleh ${actor.name}.`,
      moduleKey: "programs",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "VERIFY_PROGRAM_DOC",
      module: "Program Tracker",
      detail: `${target.store} -> ${status}${revisionNote ? ` (${revisionNote})` : ""}`,
    });
  }
  notifyChange();
  return next;
}

export async function resubmitProgramDocumentation(
  id: string,
  actor: DemoAccount,
  payload: {
    reportDate: string;
    notes: string;
    revisionResponse: string;
    photoFiles: ProgramTrackerPhoto[];
  }
): Promise<{ success: boolean; items?: ProgramTrackerItem[]; error?: string }> {
  if (!payload.notes.trim()) {
    return { success: false, error: "Keterangan dokumentasi wajib diisi." };
  }
  if (!payload.photoFiles.length) {
    return { success: false, error: "Minimal 1 foto dokumentasi (JPG/PNG) wajib terlampir." };
  }
  if (!payload.revisionResponse.trim()) {
    return {
      success: false,
      error: "Tanggapan / alasan balasan revisi ke FC wajib diisi sebelum mengirim ulang.",
    };
  }

  const current = await fetchProgramItems();
  let target: ProgramTrackerItem | undefined;
  const nowIso = new Date().toISOString();

  const next = current.map((item) => {
    if (item.id !== id) return item;
    const prevPhotos = item.photoFiles || [];
    const nextArchive = mergeArchivedPhotos(item.archivedPhotoFiles, prevPhotos);
    const nextHistory: ProgramTrackerRevisionEntry[] = [
      ...(item.revisionHistory || []),
      {
        id: `prev-${Date.now()}`,
        at: nowIso,
        actorName: actor.name,
        actorRole: actor.role,
        stage: "MANPOWER_RESUBMIT",
        stageLabel: "Tanggapan & Kirim Ulang Manpower",
        note: `${payload.revisionResponse.trim()} (${payload.photoFiles.length} foto)`,
        beforePhotos: prevPhotos.map((p) => ({ id: p.id, key: p.key, name: p.name })),
        afterPhotos: payload.photoFiles.map((p) => ({ id: p.id, key: p.key, name: p.name })),
      },
    ];
    target = {
      ...item,
      reportDate: payload.reportDate || item.reportDate,
      notes: payload.notes.trim(),
      photos: payload.photoFiles.map((p) => p.name),
      photoKeys: payload.photoFiles.map((p) => p.key),
      photoFiles: payload.photoFiles,
      archivedPhotoFiles: nextArchive,
      revisionHistory: nextHistory,
      verificationStatus: "Menunggu Verifikasi",
      lastUpdated: new Date().toLocaleString("id-ID"),
    };
    return target;
  });

  saveSubmissionsCache(next);

  if (isSupabaseConfigured && supabase && target && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_submissions")
      .update({
        notes: target.notes,
        status: "Menunggu Verifikasi",
        photo_paths: serializeSubmissionPhotoPayload(target),
      })
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_submissions resubmit error:", error.message);
    }
  }

  if (target) {
    pushNotification({
      targetRole: "FC",
      title: `Kirim Ulang Revisi Dokumentasi (${target.store})`,
      body: `${actor.name} mengirim ulang foto "${target.program}": "${payload.revisionResponse.trim()}"`,
      moduleKey: "programs",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "RESUBMIT_PROGRAM_DOC",
      module: "Program Tracker",
      detail: `${target.store} (${payload.photoFiles.length} foto)`,
    });
  }

  notifyChange();
  return { success: true, items: next };
}

export async function withdrawProgramSubmissionToDraft(
  id: string,
  actor: DemoAccount
): Promise<ProgramTrackerItem[]> {
  const current = await fetchProgramItems();
  let target: ProgramTrackerItem | undefined;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    if ((item.verificationStatus || "Menunggu Verifikasi") !== "Menunggu Verifikasi") return item;
    target = {
      ...item,
      verificationStatus: "Draft",
      lastUpdated: "Draft (Batal Kirim)",
    };
    return target;
  });
  saveSubmissionsCache(next);

  if (isSupabaseConfigured && supabase && target && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_submissions")
      .update({ status: "Draft" })
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_submissions withdraw draft error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "WITHDRAW_PROGRAM_DOC_DRAFT",
      module: "Program Tracker",
      detail: `${target.store} (${target.program}) ditarik ke Draft`,
    });
  }
  notifyChange();
  return next;
}

export async function updateDraftProgramDocumentation(
  id: string,
  actor: DemoAccount,
  payload: {
    reportDate: string;
    notes: string;
    photoFiles: ProgramTrackerPhoto[];
    sendNow: boolean;
  }
): Promise<{ success: boolean; items?: ProgramTrackerItem[]; error?: string }> {
  if (!payload.notes.trim()) {
    return { success: false, error: "Keterangan dokumentasi wajib diisi." };
  }
  if (!payload.photoFiles.length) {
    return { success: false, error: "Minimal 1 foto dokumentasi (JPG/PNG) wajib terlampir." };
  }

  const current = await fetchProgramItems();
  let target: ProgramTrackerItem | undefined;
  const nextStatus = payload.sendNow ? ("Menunggu Verifikasi" as const) : ("Draft" as const);

  const next = current.map((item) => {
    if (item.id !== id) return item;
    target = {
      ...item,
      reportDate: payload.reportDate || item.reportDate,
      notes: payload.notes.trim(),
      photos: payload.photoFiles.map((p) => p.name),
      photoKeys: payload.photoFiles.map((p) => p.key),
      photoFiles: payload.photoFiles,
      verificationStatus: nextStatus,
      lastUpdated: new Date().toLocaleString("id-ID"),
    };
    return target;
  });
  saveSubmissionsCache(next);

  if (isSupabaseConfigured && supabase && target && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_submissions")
      .update({
        notes: target.notes,
        status: nextStatus,
        photo_paths: serializeSubmissionPhotoPayload(target),
      })
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_submissions update draft error:", error.message);
    }
  }

  if (target && payload.sendNow) {
    pushNotification({
      targetRole: "FC",
      title: `Dokumentasi Foto Program Baru (${target.store})`,
      body: `${actor.name} mengirim dokumentasi foto "${target.program}" (${payload.photoFiles.length} foto).`,
      moduleKey: "programs",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "RESUBMIT_PROGRAM_DRAFT",
      module: "Program Tracker",
      detail: `${target.store} (${payload.photoFiles.length} foto) dikirim ke FC`,
    });
  }

  notifyChange();
  return { success: true, items: next };
}

export async function deleteProgramSubmission(
  id: string,
  actor: DemoAccount
): Promise<ProgramTrackerItem[]> {
  const current = await fetchProgramItems();
  const target = current.find((i) => i.id === id);
  const next = current.filter((i) => i.id !== id);
  saveSubmissionsCache(next);

  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    const { error } = await supabase
      .from("program_tracker_submissions")
      .delete()
      .eq("id", id);
    if (error) {
      console.warn("program_tracker_submissions delete error:", error.message);
    }
  }

  if (target) {
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: "DELETE_PROGRAM_DOC",
      module: "Program Tracker",
      detail: `Hapus laporan ${target.store} (${target.program})`,
    });
  }
  notifyChange();
  return next;
}
