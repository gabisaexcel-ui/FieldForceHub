import { initialViolations } from "../data/mockData";
import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, OperationalRole, ViolationRecord } from "../types";

const VIOLATION_STORAGE_KEY = "fieldforce:violations";

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

export async function fetchViolations(): Promise<ViolationRecord[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("violations")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data && data.length > 0) {
        const mapped: ViolationRecord[] = data.map((d: any) => ({
          id: d.id,
          employee: d.employee_name || d.user_code || "Manpower",
          userCode: d.user_code || undefined,
          role: (d.user_role as OperationalRole) || "MD",
          area: d.area_code || "Surabaya",
          date: d.violation_date || "",
          category: mapDbCat(d.category),
          description: d.description,
          severity: (d.severity as ViolationRecord["severity"]) || "Sedang",
          evidence: d.evidence_path || undefined,
          evidenceKey: d.evidence_path || undefined,
          recordedBy: d.recorded_by_name || undefined,
        }));
        localStorage.setItem(VIOLATION_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch {
      // fallback
    }
  }
  try {
    const raw = localStorage.getItem(VIOLATION_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(VIOLATION_STORAGE_KEY, JSON.stringify(initialViolations));
  return initialViolations;
}

function mapDbCat(cat: string): ViolationRecord["category"] {
  if (cat === "attendance") return "Absensi";
  if (cat === "leave") return "Cuti";
  if (cat === "program") return "Program";
  return "Aturan Kerja";
}

function toDbCat(cat: ViolationRecord["category"]): string {
  if (cat === "Absensi") return "attendance";
  if (cat === "Cuti") return "leave";
  if (cat === "Program") return "program";
  return "work_rule";
}

export interface CreateViolationPayload {
  employee: string;
  userCode?: string;
  role: OperationalRole;
  area: string;
  date: string;
  category: ViolationRecord["category"];
  severity: ViolationRecord["severity"];
  description: string;
  evidenceKey?: string;
  evidenceName?: string;
}

export async function createViolation(
  actor: DemoAccount,
  payload: CreateViolationPayload
): Promise<ViolationRecord[]> {
  const current = await fetchViolations();
  const formattedDate = payload.date.includes("-")
    ? payload.date.split("-").reverse().join("/")
    : payload.date;

  const entry: ViolationRecord = {
    id: `VIO-${String(current.length + 1).padStart(3, "0")}`,
    employee: payload.employee,
    userCode: payload.userCode,
    role: payload.role,
    area: payload.area,
    date: formattedDate,
    category: payload.category,
    severity: payload.severity,
    description: payload.description.trim(),
    evidence: payload.evidenceName,
    evidenceKey: payload.evidenceKey,
    evidenceName: payload.evidenceName,
    recordedBy: actor.name,
  };

  const next = [entry, ...current];
  localStorage.setItem(VIOLATION_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("violations")
      .insert({
        user_code: payload.userCode || null,
        employee_name: payload.employee,
        user_role: payload.role,
        violation_date: payload.date,
        category: toDbCat(payload.category),
        severity: payload.severity,
        description: entry.description,
        evidence_path: payload.evidenceKey || null,
        recorded_by_name: actor.name,
        area_code: payload.area,
        division_code: payload.role,
      })
      .then(() => undefined, () => undefined);
  }

  pushNotification({
    targetRole: payload.role,
    targetUserCode: payload.userCode,
    title: `Catatan Pelanggaran (${entry.category})`,
    body: `${entry.employee}: ${entry.description}`,
    moduleKey: "violations",
  });
  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "CREATE_VIOLATION",
    module: "Pelanggaran",
    detail: `${entry.employee} (${entry.category} - ${entry.severity})`,
  });
  notifyChange();
  return next;
}

export async function deleteViolation(id: string, actor: DemoAccount): Promise<ViolationRecord[]> {
  const current = await fetchViolations();
  const next = current.filter((v) => v.id !== id);
  localStorage.setItem(VIOLATION_STORAGE_KEY, JSON.stringify(next));
  if (isSupabaseConfigured && supabase && /^[0-9a-f-]{36}$/i.test(id)) {
    void supabase.from("violations").delete().eq("id", id).then(() => undefined, () => undefined);
  }
  logAudit({
    actorName: actor.name,
    actorRole: actor.role,
    action: "DELETE_VIOLATION",
    module: "Pelanggaran",
    detail: `Hapus catatan ${id}`,
  });
  notifyChange();
  return next;
}
