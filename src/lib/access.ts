import type { AccountLevel, DemoAccount, ModuleKey, OperationalRole } from "../types";

// Modul per Role Operasional (langsung per role, tanpa pemisahan admin/user per divisi)
const userModules: Record<OperationalRole, ModuleKey[]> = {
  ALL: ["dashboard"],
  FC: [
    "dashboard",
    "attendance",
    "leave",
    "skp",
    "programs",
    "sellout",
    "expenses",
    "violations",
    "reports",
    "master-data",
  ],
  MD: ["dashboard", "attendance", "leave", "programs", "expenses", "violations", "reports"],
  MDPS: ["dashboard", "attendance", "leave", "programs", "expenses", "violations", "reports"],
  Salesman: ["dashboard", "attendance", "leave", "skp", "programs", "sellout", "expenses", "violations", "reports"],
  TS: ["dashboard", "skp", "programs", "reports"],
  KAM: ["dashboard", "skp", "programs", "sellout", "expenses", "reports"],
};

// Modul khusus Administrator (full kendali akun, master data, & settings)
const administrationModules: ModuleKey[] = ["users", "master-data", "settings"];

export function isAdministrator(account: Pick<DemoAccount, "level">) {
  return account.level === "master";
}

export function visibleModules(account: DemoAccount): ModuleKey[] {
  // Administrator: Akses penuh seluruh modul sistem termasuk Kelola Akun & Settings
  if (account.level === "master") {
    return [
      "dashboard",
      "attendance",
      "leave",
      "skp",
      "programs",
      "sellout",
      "expenses",
      "violations",
      "reports",
      ...administrationModules,
    ];
  }

  // Role Operasional langsung: FC, MD, MDPS, Salesman, TS, KAM
  return userModules[account.role] || ["dashboard"];
}

export function canManageUsers(level: AccountLevel) {
  return level === "master";
}

export function canReviewOperational(account: DemoAccount) {
  return account.level === "master" || account.role === "FC";
}

export function roleBadgeLabel(account: Pick<DemoAccount, "level" | "role">) {
  if (account.level === "master") return "ADMINISTRATOR";
  return account.role;
}

export function scopeLabel(account: DemoAccount) {
  if (account.level === "master") return "Administrator • Akses Penuh Nasional";
  return `${account.role} • ${account.area}`;
}
