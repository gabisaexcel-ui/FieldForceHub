import { isSupabaseConfigured, supabase } from "./supabase";
import type { AppNotification, AuditLogEntry, DemoAccount, ModuleKey, OperationalRole } from "../types";

const NOTIF_STORAGE_KEY = "fieldforce:notifications";
const AUDIT_STORAGE_KEY = "fieldforce:audit_logs";

const INITIAL_NOTIFICATIONS: AppNotification[] = [
  {
    id: "NTF-1",
    targetRole: "FC",
    title: "Approval Cuti Menunggu Review",
    body: "Muhamad Faizal Kako Djata (MD) mengajukan cuti tahunan 2 hari.",
    moduleKey: "leave",
    isRead: false,
    createdAt: new Date().toISOString(),
  },
  {
    id: "NTF-2",
    targetRole: "TS",
    title: "SKP Menunggu Tanda Tangan TS",
    body: "SKP raf-09-2026-EJBN-0939 (Apotek Sehat Surabaya) siap ditandatangani.",
    moduleKey: "skp",
    isRead: false,
    createdAt: new Date().toISOString(),
  },
  {
    id: "NTF-3",
    targetRole: "ALL",
    title: "Report Expenses GFF Blesscom",
    body: "Plafon Cash Advance September 2026: Rp 2.000.000 (Terpakai Rp 730.500).",
    moduleKey: "expenses",
    isRead: false,
    createdAt: new Date().toISOString(),
  },
];

function readLocalNotifications(): AppNotification[] {
  try {
    const raw = localStorage.getItem(NOTIF_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(INITIAL_NOTIFICATIONS));
  return INITIAL_NOTIFICATIONS;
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

export function getNotificationsForAccount(account: DemoAccount): AppNotification[] {
  const all = readLocalNotifications();
  if (account.level === "master") return all;
  const userCode = (account.code || account.username || account.id).toLowerCase();
  return all.filter((n) => {
    if (n.targetUserCode && n.targetUserCode.toLowerCase() === userCode) return true;
    if (n.targetRole === "ALL") return true;
    if (n.targetRole && n.targetRole === account.role) return true;
    return false;
  });
}

export function markNotificationRead(id: string) {
  const all = readLocalNotifications();
  saveLocalNotifications(all.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
}

export function markAllNotificationsRead(account: DemoAccount) {
  const visibleIds = new Set(getNotificationsForAccount(account).map((n) => n.id));
  const all = readLocalNotifications();
  saveLocalNotifications(all.map((n) => (visibleIds.has(n.id) ? { ...n, isRead: true } : n)));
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
  return [
    {
      id: "AUD-INIT-1",
      actorName: "Sistem FieldForce",
      actorRole: "SYSTEM",
      action: "INIT_DATA",
      module: "Master Data",
      detail: "59 Master SKU, Mapping Kota→TS, dan Data Master Manpower termuat.",
      createdAt: new Date().toISOString(),
    },
  ];
}
