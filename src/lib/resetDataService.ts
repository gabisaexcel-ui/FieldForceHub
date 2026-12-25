import { isSupabaseConfigured, supabase } from "./supabase";

const CLEAN_START_FLAG = "fieldforce:clean_start_v1";

const OPERATIONAL_STORAGE_KEYS = [
  "fieldforce:leave_requests",
  "fieldforce:skp_documents",
  "fieldforce:expense_claims",
  "fieldforce:program_tracker",
  "fieldforce:violations",
  "fieldforce:sellout_records",
  "fieldforce:holidays",
  "fieldforce:weekly_off_schedules",
  "fieldforce:notifications",
  "fieldforce:audit_logs",
];

/**
 * Hapus seluruh cache data operasional di localStorage (mempertahankan sesi login & master data).
 */
export function purgeLocalOperationalCache() {
  try {
    OPERATIONAL_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith("fieldforce:attendance_records:") || k.startsWith("fieldforce:checkin:"))
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

/**
 * Jalankan pembersihan cache dummy lama 1x otomatis saat browser memuat build bersih.
 */
export function ensureCleanStartOnce() {
  try {
    if (!localStorage.getItem(CLEAN_START_FLAG)) {
      purgeLocalOperationalCache();
      localStorage.setItem(CLEAN_START_FLAG, "done");
    }
  } catch {
    // ignore
  }
}

/**
 * Hapus seluruh data operasional di Supabase + cache lokal (mempertahankan akun profiles, master_skus, attendance_settings).
 */
export async function resetAllOperationalData(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];

  if (isSupabaseConfigured && supabase) {
    const uuidTables = [
      "program_photos",
      "program_updates",
      "program_tracker_submissions",
      "program_tracker_tasks",
      "skp_documents",
      "leave_requests",
      "expense_claims",
      "violations",
      "sellout_records",
      "app_notifications",
      "notifications",
      "attendance_records",
      "holidays",
    ];

    for (const table of uuidTables) {
      const { error } = await supabase
        .from(table)
        .delete()
        .neq("id", "00000000-0000-0000-0000-000000000000");
      if (error) errors.push(`${table}: ${error.message}`);
    }

    const { error: skpProdErr } = await supabase
      .from("skp_products")
      .delete()
      .neq("barcode", "__none__");
    if (skpProdErr) errors.push(`skp_products: ${skpProdErr.message}`);

    const { error: auditErr } = await supabase
      .from("audit_logs")
      .delete()
      .gt("id", 0);
    if (auditErr) errors.push(`audit_logs: ${auditErr.message}`);
  }

  purgeLocalOperationalCache();
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
  window.dispatchEvent(new CustomEvent("fieldforce:attendance-updated"));
  window.dispatchEvent(new CustomEvent("fieldforce:notifications-changed"));

  return { success: errors.length === 0, errors };
}
