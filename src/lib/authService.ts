import { supabase, isSupabaseConfigured } from "./supabase";
import type { AccountLevel, DemoAccount, OperationalRole } from "../types";

export interface RegisterParams {
  username: string;
  password: string;
  fullName: string;
  division: OperationalRole;
  level: AccountLevel;
  area: string;
  phone?: string;
  position?: string;
  creatorAccount?: DemoAccount;
}

const AUTH_STORAGE_KEY = "fieldforce:auth_session";

export const operationalDivisions: OperationalRole[] = [
  "FC",
  "MD",
  "MDPS",
  "Salesman",
  "TS",
  "KAM",
];

export const divisionMeta: Record<
  OperationalRole,
  { name: string; tag: string; description: string; color: string }
> = {
  ALL: {
    name: "Administrator",
    tag: "ADMINISTRATOR",
    description: "Kendali penuh seluruh modul, akun manpower, master data & pengaturan",
    color: "#4f46e5",
  },
  FC: {
    name: "Field Coordinator",
    tag: "FC",
    description: "Koordinator lapangan & review approval operasional",
    color: "#2563eb",
  },
  MD: {
    name: "Merchandiser",
    tag: "MD",
    description: "Pajangan toko, display produk & presensi toko",
    color: "#059669",
  },
  MDPS: {
    name: "MD Product Specialist",
    tag: "MDPS",
    description: "Spesialis display & edukasi produk modern outlet",
    color: "#0891b2",
  },
  Salesman: {
    name: "Sales Representative",
    tag: "SALES",
    description: "Penjualan toko, rute kunjungan & program SKP",
    color: "#d97706",
  },
  TS: {
    name: "Territory Sales",
    tag: "TS",
    description: "Negosiasi program toko, tanda tangan SKP & budget",
    color: "#7c3aed",
  },
  KAM: {
    name: "Key Account Manager",
    tag: "KAM",
    description: "Manajemen akun toko ritel nasional & evaluasi program",
    color: "#db2777",
  },
};

/**
 * HASH PASSWORD DENGAN STANDAR KRIPTOGRAFI SHA-256
 */
export async function hashPassword(plain: string): Promise<string> {
  const clean = plain.trim();
  const encoder = new TextEncoder();
  const data = encoder.encode(clean);

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  return clean;
}

/**
 * VERIFIKASI PASSWORD (MENDUKUNG HASH SHA-256 DAN FALLBACK PLAIN TEXT)
 */
export async function verifyPassword(
  inputPassword: string,
  storedHashOrPlain: string
): Promise<boolean> {
  if (!storedHashOrPlain) return false;
  if (inputPassword.trim() === storedHashOrPlain.trim()) return true;
  const inputHashed = await hashPassword(inputPassword);
  return inputHashed.toLowerCase() === storedHashOrPlain.trim().toLowerCase();
}

/**
 * DAFTAR RESMI 7 AKUN LANGSUNG PER ROLE (ADMINISTRATOR + 6 ROLE OPERASIONAL)
 */
export const hierarchyAccounts = [
  {
    username: "administrator",
    aliases: ["admin", "master_admin", "master.all"],
    altCode: "master.all",
    pass: "123",
    role: "ALL" as OperationalRole,
    level: "master" as AccountLevel,
    name: "Administrator",
    area: "Nasional",
    position: "Administrator",
  },
  {
    username: "fc",
    aliases: ["fc_user", "field.coordinator"],
    altCode: "field.coordinator",
    pass: "123",
    role: "FC" as OperationalRole,
    level: "user" as AccountLevel,
    name: "Siti Firdaus",
    area: "East Java Bali Nusra",
    position: "Field Coordinator",
  },
  {
    username: "md",
    aliases: ["md_user", "gskmd320"],
    altCode: "GSKMD320",
    pass: "123",
    role: "MD" as OperationalRole,
    level: "user" as AccountLevel,
    name: "Muhamad Faizal Kako Djata",
    area: "Denpasar",
    position: "Merchandiser",
  },
  {
    username: "mdps",
    aliases: ["mdps_user", "gskmd342"],
    altCode: "GSKMD342",
    pass: "123",
    role: "MDPS" as OperationalRole,
    level: "user" as AccountLevel,
    name: "Sindy Ayu Rahmawati",
    area: "Surabaya",
    position: "MD Product Specialist",
  },
  {
    username: "salesman",
    aliases: ["sales_user", "sales", "34q4001"],
    altCode: "34Q4001",
    pass: "123",
    role: "Salesman" as OperationalRole,
    level: "user" as AccountLevel,
    name: "Mochamad Hanif Aziz",
    area: "Surabaya",
    position: "Sales Representative",
  },
  {
    username: "ts",
    aliases: ["ts_user", "ts1"],
    altCode: "TS1",
    pass: "123",
    role: "TS" as OperationalRole,
    level: "user" as AccountLevel,
    name: "TS Surabaya & Sekitar",
    area: "Surabaya",
    position: "Territory Sales",
  },
  {
    username: "kam",
    aliases: ["kam_user", "kam1"],
    altCode: "KAM1",
    pass: "123",
    role: "KAM" as OperationalRole,
    level: "user" as AccountLevel,
    name: "Bayu Maki (NAM)",
    area: "Nasional",
    position: "Key Account Manager",
  },
];

export function getSession(): DemoAccount | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoAccount;
      // Bersihkan sesi lama bertipe 'admin' per divisi yang sudah disederhanakan
      if (parsed.level === "admin") {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        return null;
      }
      return parsed;
    }
  } catch (_) {}
  return null;
}

export function saveSession(account: DemoAccount): void {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(account));
  } catch (_) {}
}

export function clearSession(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (_) {}
}

/**
 * LOGIN DENGAN USERNAME & PASSWORD MURNI SESUAI IDENTITAS DATABASE
 */
export async function loginWithCredentials(
  usernameInput: string,
  passwordInput: string
): Promise<DemoAccount> {
  const usernameClean = usernameInput.trim().toLowerCase();
  const passwordClean = passwordInput.trim();

  if (!usernameClean || !passwordClean) {
    throw new Error("Silakan masukkan username dan password!");
  }

  const mappedHierarchy = hierarchyAccounts.find(
    (h) =>
      h.username.toLowerCase() === usernameClean ||
      h.altCode.toLowerCase() === usernameClean ||
      h.aliases.includes(usernameClean)
  );

  const lookupCodes = mappedHierarchy
    ? Array.from(new Set([usernameClean, mappedHierarchy.username, mappedHierarchy.altCode]))
    : [usernameClean];

  // 1. Cari data murni di database Supabase
  if (isSupabaseConfigured && supabase) {
    try {
      let data: any = null;

      for (const code of lookupCodes) {
        const res = await supabase
          .from("profiles")
          .select("*")
          .or(`user_code.ilike.${code},username.ilike.${code}`)
          .maybeSingle();

        if (res.data) {
          data = res.data;
          break;
        }
      }

      if (data) {
        if (data.password) {
          const isMatch = await verifyPassword(passwordClean, data.password);
          if (!isMatch) {
            throw new Error("Password yang Anda masukkan salah!");
          }
        }

        const isMaster = data.account_level === "master";
        const level: AccountLevel = isMaster ? "master" : "user";
        const role: OperationalRole = isMaster
          ? "ALL"
          : ((data.operational_role as OperationalRole) || mappedHierarchy?.role || "FC");
        const initials = (data.full_name || usernameClean)
          .split(" ")
          .map((p: string) => p[0])
          .slice(0, 2)
          .join("")
          .toUpperCase();

        const account: DemoAccount = {
          id: data.id || `user-${usernameClean}`,
          code: data.user_code || usernameClean,
          username: data.username || mappedHierarchy?.username || data.user_code || usernameClean,
          password: data.password || passwordClean,
          name: data.full_name || usernameClean,
          initials,
          level,
          role,
          division: isMaster ? "Administrator" : (data.division_code || role),
          area: data.area_code || "Surabaya",
          position:
            data.position ||
            (isMaster ? "Administrator" : divisionMeta[role]?.name || role),
          phone: data.phone || "",
          gender: (data.gender as any) || "Laki-laki",
          address: data.address || `Area ${role}`,
          mapsUrl: data.maps_url || "https://maps.google.com/?q=-7.2575,112.7521",
          joinDate: data.join_date || new Date().toLocaleDateString("id-ID"),
        };

        saveSession(account);
        return account;
      }
    } catch (err: any) {
      if (err.message && err.message.includes("Password")) {
        throw err;
      }
      console.warn("Supabase auth query fallback:", err);
    }
  }

  // 2. Fallback ke akun default jika Supabase offline
  if (mappedHierarchy) {
    if (mappedHierarchy.pass !== passwordClean) {
      throw new Error("Password salah! (Password default: 123)");
    }

    const initials = mappedHierarchy.name
      .split(" ")
      .map((p) => p[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();

    const account: DemoAccount = {
      id: `${mappedHierarchy.username}-id`,
      code: mappedHierarchy.altCode,
      username: mappedHierarchy.username,
      password: mappedHierarchy.pass,
      name: mappedHierarchy.name,
      initials,
      level: mappedHierarchy.level,
      role: mappedHierarchy.role,
      division: mappedHierarchy.level === "master" ? "Administrator" : mappedHierarchy.role,
      area: mappedHierarchy.area,
      position: mappedHierarchy.position,
      phone: "083854377989",
      gender: "Laki-laki",
      joinDate: new Date().toLocaleDateString("id-ID"),
      address: `Basecamp ${mappedHierarchy.role} - ${mappedHierarchy.area}`,
      mapsUrl: "https://maps.google.com/?q=-7.2575,112.7521",
    };

    saveSession(account);
    return account;
  }

  throw new Error(
    `Akun "${usernameClean}" tidak terdaftar! Hubungi Administrator untuk pembuatan akun.`
  );
}

/**
 * CEK HAK AKSES PEMBUATAN AKUN — HANYA ADMINISTRATOR
 */
export function canRegisterAccount(
  creator: DemoAccount
): { allowed: boolean; reason?: string } {
  if (creator.level === "master") {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: "Hanya Administrator yang memiliki izin untuk membuat atau mengelola akun.",
  };
}

/**
 * REGISTRASI AKUN BARU DENGAN PASSWORD TERHASH KE SUPABASE
 */
export async function registerNewAccount(params: RegisterParams): Promise<DemoAccount> {
  const usernameClean = params.username.trim().toLowerCase();
  const passwordClean = params.password.trim();

  if (!usernameClean) throw new Error("Username tidak boleh kosong!");
  if (!passwordClean) throw new Error("Password tidak boleh kosong!");
  if (!params.fullName.trim()) throw new Error("Nama lengkap harus diisi!");

  if (params.creatorAccount) {
    const check = canRegisterAccount(params.creatorAccount);
    if (!check.allowed) {
      throw new Error(check.reason);
    }
  }

  const isMaster = params.level === "master" || params.division === "ALL";
  const finalLevel: AccountLevel = isMaster ? "master" : "user";
  const finalRole: OperationalRole = isMaster ? "ALL" : params.division;
  const dbOperationalRole = isMaster ? "FC" : params.division;
  const dbDivisionCode = isMaster
    ? "FC"
    : params.division === "Salesman"
    ? "SALES"
    : params.division;

  const initials =
    params.fullName
      .trim()
      .split(" ")
      .map((p) => p[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "US";

  const position =
    params.position ||
    (isMaster ? "Administrator" : divisionMeta[finalRole]?.name || finalRole);

  let newId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : undefined;
  const hashedPassword = await hashPassword(passwordClean);

  if (isSupabaseConfigured && supabase) {
    try {
      const { data: existing } = await supabase
        .from("profiles")
        .select("id")
        .or(`user_code.eq.${usernameClean},username.eq.${usernameClean}`)
        .maybeSingle();

      if (existing) {
        throw new Error(`Username "${usernameClean}" sudah digunakan! Silakan gunakan username lain.`);
      }

      const payload: any = {
        user_code: usernameClean,
        username: usernameClean,
        password: hashedPassword,
        full_name: params.fullName.trim(),
        operational_role: dbOperationalRole,
        division_code: dbDivisionCode,
        account_level: finalLevel,
        position,
        area_code: params.area || (isMaster ? "Nasional" : "Surabaya"),
        phone: params.phone || "",
        gender: "Laki-laki",
        address: `Basecamp ${isMaster ? "Administrator" : finalRole} - ${params.area || "Surabaya"}`,
        maps_url: "https://maps.google.com/?q=-7.2575,112.7521",
        join_date: new Date().toISOString().split("T")[0],
      };

      if (newId) payload.id = newId;

      const { data: inserted, error } = await supabase
        .from("profiles")
        .insert(payload)
        .select("*")
        .single();

      if (error) {
        throw new Error(error.message);
      } else if (inserted) {
        newId = inserted.id;
      }
    } catch (err: any) {
      if (err.message) throw err;
    }
  }

  return {
    id: newId || `user-${usernameClean}`,
    code: usernameClean,
    username: usernameClean,
    password: hashedPassword,
    name: params.fullName.trim(),
    initials,
    level: finalLevel,
    role: finalRole,
    division: isMaster ? "Administrator" : finalRole,
    area: params.area || (isMaster ? "Nasional" : "Surabaya"),
    position,
    phone: params.phone || "",
    gender: "Laki-laki",
    joinDate: new Date().toLocaleDateString("id-ID"),
    address: `Basecamp ${isMaster ? "Administrator" : finalRole} - ${params.area || "Surabaya"}`,
    mapsUrl: "https://maps.google.com/?q=-7.2575,112.7521",
  };
}

/**
 * AMBIL SEMUA AKUN DARI SUPABASE UNTUK PANEL KELOLA AKUN
 */
export async function fetchAllAccounts(): Promise<DemoAccount[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: true });

      if (!error && data && data.length > 0) {
        return data.map((d: any) => {
          const isMaster = d.account_level === "master";
          const level: AccountLevel = isMaster ? "master" : "user";
          const role: OperationalRole = isMaster
            ? "ALL"
            : ((d.operational_role as OperationalRole) || "FC");
          const username = d.username || d.user_code;

          return {
            id: d.id || d.user_code,
            code: d.user_code,
            username,
            password: d.password || "••••••••",
            name: d.full_name || d.user_code,
            initials: (d.full_name || d.user_code)
              .split(" ")
              .map((p: string) => p[0])
              .slice(0, 2)
              .join("")
              .toUpperCase(),
            level,
            role,
            division: isMaster ? "Administrator" : (d.division_code || role),
            area: d.area_code || "Surabaya",
            phone: d.phone || "",
            position: d.position || (isMaster ? "Administrator" : divisionMeta[role]?.name || role),
            gender: d.gender || "Laki-laki",
            address: d.address || "",
            mapsUrl: d.maps_url || "",
            joinDate: d.join_date || "",
          };
        });
      }
    } catch (err) {
      console.warn("fetchAllAccounts error:", err);
    }
  }

  return hierarchyAccounts.map((h) => ({
    id: `${h.username}-id`,
    code: h.altCode,
    username: h.username,
    password: h.pass,
    name: h.name,
    initials: h.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase(),
    level: h.level,
    role: h.role,
    division: h.level === "master" ? "Administrator" : h.role,
    area: h.area,
    position: h.position,
    phone: "083854377989",
    gender: "Laki-laki",
    address: `Basecamp ${h.role} - ${h.area}`,
    joinDate: "01/07/2024",
  }));
}

/**
 * UPDATE KREDENSIAL / PASSWORD / ROLE AKUN DI SUPABASE
 */
export async function updateAccountCredentials(
  _userId: string,
  userCode: string,
  newPassword: string,
  newRole?: OperationalRole,
  newLevel?: AccountLevel
): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;

  try {
    const updateObj: any = {};
    if (newPassword && newPassword.trim()) {
      updateObj.password = await hashPassword(newPassword);
    }
    if (newLevel === "master" || newRole === "ALL") {
      updateObj.account_level = "master";
      updateObj.operational_role = "FC";
      updateObj.division_code = "FC";
      updateObj.position = "Administrator";
    } else if (newRole) {
      updateObj.account_level = "user";
      updateObj.operational_role = newRole;
      updateObj.division_code = newRole === "Salesman" ? "SALES" : newRole;
      updateObj.position = divisionMeta[newRole]?.name || newRole;
    }

    const { error } = await supabase
      .from("profiles")
      .update(updateObj)
      .eq("user_code", userCode);

    if (error) {
      console.warn("Gagal update credentials akun:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("Exception updateAccountCredentials:", err);
    return false;
  }
}

/**
 * HAPUS AKUN DARI SUPABASE
 */
export async function deleteAccount(userCode: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;

  try {
    const { error } = await supabase
      .from("profiles")
      .delete()
      .eq("user_code", userCode);

    if (error) {
      console.warn("Gagal menghapus akun:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("Exception deleteAccount:", err);
    return false;
  }
}
