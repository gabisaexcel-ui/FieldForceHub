import { isSupabaseConfigured, supabase } from "./supabase";
import type { AppNotification, AuditLogEntry, DemoAccount, ModuleKey, OperationalRole } from "../types";

const NOTIF_STORAGE_KEY = "fieldforce:notifications";
const AUDIT_STORAGE_KEY = "fieldforce:audit_logs";

function readLocalNotifications(): AppNotification[] {
  try {
    const raw = localStorage.getItem(NOTIF_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

function saveLocalNotifications(list: AppNotification[]) {
  try {
    localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(list.slice(0, 120)));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent("fieldforce:notifications-changed"));
}

export function pushNotification(params: {
  targetRole?: OperationalRole | "ALL";
  targetUserCode?: string;
  title: string;
  body: string;
  moduleKey: ModuleKey;
}) {
  const entry: AppNotification = {
    id: `NTF-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    targetRole: params.targetRole || "ALL",
    targetUserCode: params.targetUserCode,
    title: params.title,
    body: params.body,
    moduleKey: params.moduleKey,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  const current = readLocalNotifications();
  saveLocalNotifications([entry, ...current]);

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("app_notifications")
      .insert({
        target_role: entry.targetRole,
        target_user_code: entry.targetUserCode || null,
        title: entry.title,
        body: entry.body,
        module_key: entry.moduleKey,
        is_read: false,
      })
      .then(() => undefined, () => undefined);
  }
}

function matchesAccount(n: AppNotification, account: DemoAccount): boolean {
  if (account.level === "master") return true;
  const candidateCodes = [account.code, account.username, account.id]
    .filter(Boolean)
    .map((c) => String(c).trim().toLowerCase());

  if (n.targetUserCode) {
    return candidateCodes.includes(n.targetUserCode.trim().toLowerCase());
  }
  if (n.targetRole === "ALL") return true;
  if (n.targetRole && n.targetRole === account.role) return true;
  return false;
}

export function getNotificationsForAccount(account: DemoAccount): AppNotification[] {
  const all = readLocalNotifications();
  return all.filter((n) => matchesAccount(n, account));
}

export async function fetchNotificationsForAccount(
  account: DemoAccount
): Promise<AppNotification[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("app_notifications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(80);

      if (!error && data) {
        const mapped: AppNotification[] = data.map((row: any) => ({
          id: String(row.id),
          targetRole: (row.target_role || "ALL") as OperationalRole | "ALL",
          targetUserCode: row.target_user_code || undefined,
          title: row.title || "Notifikasi",
          body: row.body || "",
          moduleKey: (row.module_key || "dashboard") as ModuleKey,
          isRead: Boolean(row.is_read),
          createdAt: row.created_at || new Date().toISOString(),
        }));

        // Simpan ke local cache tanpa memicu loop event
        try {
          localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(mapped.slice(0, 120)));
        } catch {
          // ignore
        }
        return mapped.filter((n) => matchesAccount(n, account));
      }
    } catch {
      // fallback to local
    }
  }
  return getNotificationsForAccount(account);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function markNotificationRead(id: string) {
  const all = readLocalNotifications();
  saveLocalNotifications(all.map((n) => (n.id === id ? { ...n, isRead: true } : n)));

  if (isSupabaseConfigured && supabase && UUID_REGEX.test(id)) {
    void supabase
      .from("app_notifications")
      .update({ is_read: true })
      .eq("id", id)
      .then(() => undefined, () => undefined);
  }
}

export function markAllNotificationsRead(account: DemoAccount) {
  const visible = getNotificationsForAccount(account);
  const visibleIds = new Set(visible.map((n) => n.id));
  const all = readLocalNotifications();
  saveLocalNotifications(all.map((n) => (visibleIds.has(n.id) ? { ...n, isRead: true } : n)));

  if (isSupabaseConfigured && supabase) {
    const unreadUuids = visible
      .filter((n) => !n.isRead && UUID_REGEX.test(n.id))
      .map((n) => n.id);
    if (unreadUuids.length > 0) {
      void supabase
        .from("app_notifications")
        .update({ is_read: true })
        .in("id", unreadUuids)
        .then(() => undefined, () => undefined);
    }
  }
}

export function subscribeNotificationsRealtime(onChange: () => void): () => void {
  if (!isSupabaseConfigured || !supabase) return () => {};
  const channel = supabase
    .channel(`app_notifications_live_${Date.now()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "app_notifications" },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}

export function logAudit(params: {
  actorName: string;
  actorRole: string;
  action: string;
  module: string;
  detail: string;
}) {
  const entry: AuditLogEntry = {
    id: `AUD-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.action,
    module: params.module,
    detail: params.detail,
    createdAt: new Date().toISOString(),
  };

  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    const list: AuditLogEntry[] = raw ? JSON.parse(raw) : [];
    localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify([entry, ...list].slice(0, 200)));
  } catch {
    // ignore
  }

  if (isSupabaseConfigured && supabase) {
    void supabase
      .from("audit_logs")
      .insert({
        action: `${params.action}: ${params.detail}`,
        entity_table: params.module,
        entity_id: params.actorName,
        new_data: entry as any,
      })
      .then(() => undefined, () => undefined);
  }
}

export function getAuditLogs(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}
