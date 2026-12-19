import { logAudit, pushNotification } from "./notificationService";
import { isSupabaseConfigured, supabase } from "./supabase";
import type { DemoAccount, LeaveRequest, LeaveType, OperationalRole, RequestStatus } from "../types";

const LEAVE_STORAGE_KEY = "fieldforce:leave_requests";

const TYPE_LABELS: Record<LeaveType, string> = {
  annual_leave: "Cuti Tahunan",
  sick: "Izin Sakit (SKD)",
  off_swap: "Tukar Off Day",
  adjustment: "Adjustment Absensi",
  cancellation: "Pembatalan Cuti",
};

function notifyChange() {
  window.dispatchEvent(new CustomEvent("fieldforce:data-changed"));
}

export async function fetchLeaveRequests(): Promise<LeaveRequest[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("leave_requests")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data) {
        const mapped: LeaveRequest[] = data.map((d: any) => {
          const rType = (d.request_type as LeaveType) || "annual_leave";
          const datesLabel =
            rType === "off_swap" && d.start_date && d.swap_target_date
              ? `Off ${d.start_date} → ${d.swap_target_date}`
              : d.start_date && d.end_date
              ? d.start_date === d.end_date
                ? d.start_date
                : `${d.start_date} s/d ${d.end_date}`
              : d.start_date || "-";
          return {
            id: d.request_number || d.id,
            employee: d.employee_name || d.user_code || "Manpower",
            userCode: d.user_code || undefined,
            role: (d.user_role as OperationalRole) || "MD",
            area: d.area_code || "Surabaya",
            type: rType,
            typeLabel: TYPE_LABELS[rType] || "Cuti",
            dates: datesLabel,
            startDate: d.start_date || undefined,
            endDate: d.end_date || undefined,
            swapOriginalDate: rType === "off_swap" ? d.start_date || undefined : undefined,
            swapTargetDate: d.swap_target_date || undefined,
            days: Number(d.days || 1),
            reason: d.reason || "",
            status: (d.status_label as RequestStatus) || mapDbStatus(d.status),
            updatedAt: d.updated_at ? new Date(d.updated_at).toLocaleString("id-ID") : "Baru saja",
            evidenceUrl: d.evidence_path || undefined,
            evidenceKey: d.evidence_path || undefined,
            fcSignature: d.fc_signature_path || undefined,
            hoSignatureUploaded: Boolean(d.ho_signed_document_path),
            hoSignedFileKey: d.ho_signed_document_path || undefined,
            balanceDeducted: Boolean(d.leave_balance_deducted),
          };
        });
        localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch (err) {
      console.warn("fetchLeaveRequests error:", err);
    }
  }

  try {
    const raw = localStorage.getItem(LEAVE_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

function mapDbStatus(dbStatus: string): RequestStatus {
  switch (dbStatus) {
    case "fc_review":
      return "FC Review";
    case "fc_approved":
      return "Approved";
    case "awaiting_ho_signature":
      return "Menunggu HO TTD";
    case "final_approved":
      return "Final Approved";
    case "rejected":
      return "Rejected";
    case "cancelled":
      return "Cancelled";
    default:
      return "Pending";
  }
}

function toDbStatus(status: RequestStatus): string {
  switch (status) {
    case "FC Review":
      return "fc_review";
    case "Approved":
      return "fc_approved";
    case "Menunggu HO TTD":
      return "awaiting_ho_signature";
    case "Final Approved":
      return "final_approved";
    case "Rejected":
      return "rejected";
    case "Cancelled":
      return "cancelled";
    default:
      return "submitted";
  }
}

export function computeLeaveBalance(
  employeeName: string,
  userCode: string | undefined,
  requests: LeaveRequest[],
  refYear = new Date().getFullYear(),
  refMonth = new Date().getMonth() + 1
) {
  const annualQuota = 12;
  const carryOver = refMonth <= 3 ? 2 : 0; // Carry-over valid s/d Maret
  const matchUser = (r: LeaveRequest) =>
    (userCode && r.userCode && r.userCode.toLowerCase() === userCode.toLowerCase()) ||
    r.employee.toLowerCase() === employeeName.toLowerCase();

  const approvedAnnual = requests.filter(
    (r) =>
      matchUser(r) &&
      r.type === "annual_leave" &&
      (r.status === "Final Approved" || r.status === "Approved")
  );

  const usedThisYear = approvedAnnual.reduce((sum, r) => sum + (r.days || 1), 0);
  const targetPrefix = `${refYear}-${String(refMonth).padStart(2, "0")}`;
  const usedThisMonth = approvedAnnual
    .filter((r) => (r.startDate || "").startsWith(targetPrefix))
    .reduce((sum, r) => sum + (r.days || 1), 0);

  return {
    annualQuota,
    carryOver,
    totalEntitlement: annualQuota + carryOver,
    usedThisYear,
    usedThisMonth,
    remaining: Math.max(0, annualQuota + carryOver - usedThisYear),
  };
}

export interface CreateLeavePayload {
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  swapOriginalDate?: string;
  swapTargetDate?: string;
  evidenceUrl?: string;
  evidenceKey?: string;
  fcSignature?: string;
}

export async function createLeaveRequest(
  account: DemoAccount,
  payload: CreateLeavePayload
): Promise<{ success: boolean; requests?: LeaveRequest[]; error?: string }> {
  const current = await fetchLeaveRequests();
  const role: OperationalRole = account.role === "ALL" ? "FC" : account.role;
  const userCode = account.code || account.username || account.id;

  // Validasi per aturan blueprint
  if (!payload.reason.trim()) {
    return { success: false, error: "Alasan wajib diisi!" };
  }
  if (payload.type === "sick" && !payload.evidenceUrl && !payload.evidenceKey) {
    return { success: false, error: "Izin Sakit (SKD) wajib melampirkan dokumen SKD!" };
  }
  if (payload.type === "adjustment" && !payload.evidenceUrl && !payload.evidenceKey) {
    return { success: false, error: "Adjustment absensi wajib melampirkan bukti!" };
  }
  if (payload.type === "off_swap" && (!payload.swapOriginalDate || !payload.swapTargetDate)) {
    return { success: false, error: "Tukar Off wajib mengisi tanggal asli dan tanggal pengganti!" };
  }
  if (payload.type === "annual_leave") {
    if (payload.days > 2) {
      return { success: false, error: "Aturan cuti tahunan maksimal 2 hari per bulan!" };
    }
    const startMonth = payload.startDate ? Number(payload.startDate.split("-")[1]) : 9;
    const startYear = payload.startDate ? Number(payload.startDate.split("-")[0]) : 2026;
    const bal = computeLeaveBalance(account.name, userCode, current, startYear, startMonth);
    if (bal.usedThisMonth + payload.days > 2) {
      return {
        success: false,
        error: `Kuota cuti bulan ini tinggal ${Math.max(0, 2 - bal.usedThisMonth)} hari (max 2 hari/bulan).`,
      };
    }
    if (bal.remaining < payload.days) {
      return {
        success: false,
        error: `Saldo cuti tidak mencukupi (tersisa ${bal.remaining} hari).`,
      };
    }
  }

  // Tentukan status awal sesuai role & jenis pengajuan:
  // - Cuti Tahunan FC: input TTD FC -> langsung Menunggu HO TTD (skip approval FC)
  // - Cuti Tahunan Salesman: langsung Menunggu HO TTD (bypass FC)
  // - Cuti Tahunan MD/MDPS & semua SKD/Tukar Off/Adjustment/Pembatalan: FC Review
  let initialStatus: RequestStatus = "FC Review";
  if (payload.type === "annual_leave" && (role === "FC" || role === "Salesman")) {
    initialStatus = "Menunggu HO TTD";
  }

  const prefixMap: Record<LeaveType, string> = {
    annual_leave: "CUT",
    sick: "SKD",
    off_swap: "OFF",
    adjustment: "ADJ",
    cancellation: "BTL",
  };
  const newId = `${prefixMap[payload.type]}-${Math.floor(1000 + Math.random() * 9000)}`;
  const dateLabel =
    payload.type === "off_swap"
      ? `Off ${payload.swapOriginalDate} → ${payload.swapTargetDate}`
      : payload.startDate === payload.endDate
      ? payload.startDate
      : `${payload.startDate} s/d ${payload.endDate}`;

  const todayIso = new Date().toISOString().split("T")[0];
  const safeStartDate =
    payload.type === "off_swap"
      ? payload.swapOriginalDate || todayIso
      : payload.startDate || todayIso;
  const rawEndDate =
    payload.type === "off_swap"
      ? payload.swapOriginalDate || todayIso
      : payload.endDate || safeStartDate;
  const safeEndDate = rawEndDate < safeStartDate ? safeStartDate : rawEndDate;

  const newReq: LeaveRequest = {
    id: newId,
    employee: account.name,
    userCode,
    role,
    area: account.area,
    type: payload.type,
    typeLabel: TYPE_LABELS[payload.type],
    dates: dateLabel,
    startDate: safeStartDate,
    endDate: safeEndDate,
    swapOriginalDate: payload.type === "off_swap" ? payload.swapOriginalDate : undefined,
    swapTargetDate: payload.type === "off_swap" ? payload.swapTargetDate : undefined,
    days: Math.max(1, Number(payload.days) || 1),
    reason: payload.reason.trim(),
    status: initialStatus,
    updatedAt: "Baru saja",
    evidenceUrl: payload.evidenceUrl,
    evidenceKey: payload.evidenceKey,
    fcSignature:
      role === "FC" && payload.type === "annual_leave"
        ? payload.fcSignature || `TTD_FC_${account.name}`
        : undefined,
  };

  const next = [newReq, ...current];
  localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase) {
    const { error: insertErr } = await supabase
      .from("leave_requests")
      .insert({
        request_number: newReq.id,
        user_code: userCode,
        employee_name: newReq.employee,
        user_role: newReq.role,
        request_type: newReq.type,
        start_date: safeStartDate,
        end_date: safeEndDate,
        swap_target_date: newReq.swapTargetDate || null,
        days: newReq.days,
        reason: newReq.reason,
        evidence_path: newReq.evidenceKey || newReq.evidenceUrl || null,
        status: toDbStatus(newReq.status),
        status_label: newReq.status,
        fc_signature_path: newReq.fcSignature || null,
        division_code: newReq.role,
        area_code: newReq.area,
      });
    if (insertErr) {
      console.warn("Supabase leave insert error:", insertErr.message);
    }
  }

  pushNotification({
    targetRole: initialStatus === "FC Review" ? "FC" : role,
    title: `Pengajuan ${newReq.typeLabel} Baru (${newReq.id})`,
    body: `${newReq.employee} (${newReq.role}) mengajukan ${newReq.typeLabel}: ${newReq.dates}. Status: ${newReq.status}.`,
    moduleKey: "leave",
  });
  logAudit({
    actorName: account.name,
    actorRole: account.role,
    action: "SUBMIT_LEAVE",
    module: "Cuti & Izin",
    detail: `${newReq.id} (${newReq.typeLabel}) - ${newReq.dates}`,
  });
  notifyChange();
  return { success: true, requests: next };
}

export async function updateLeaveStatus(
  id: string,
  action: "fc_approve" | "fc_reject" | "upload_ho_signed",
  actor: DemoAccount,
  extra?: { rejectionReason?: string; hoSignedFileKey?: string; hoSignedFileName?: string }
): Promise<LeaveRequest[]> {
  const current = await fetchLeaveRequests();
  let updatedTarget: LeaveRequest | undefined;

  const next = current.map((item) => {
    if (item.id !== id) return item;
    let nextStatus: RequestStatus = item.status;
    let balanceDeducted = item.balanceDeducted;
    let fcSignature = item.fcSignature;
    let hoSignatureUploaded = item.hoSignatureUploaded;

    if (action === "fc_approve") {
      if (item.type === "annual_leave") {
        nextStatus = "Menunggu HO TTD";
        fcSignature = `TTD_FC_${actor.name}`;
      } else if (item.type === "cancellation") {
        nextStatus = "Cancelled";
      } else {
        nextStatus = "Approved";
      }
    } else if (action === "fc_reject") {
      nextStatus = "Rejected";
    } else if (action === "upload_ho_signed") {
      nextStatus = "Final Approved";
      hoSignatureUploaded = true;
      if (item.type === "annual_leave") {
        balanceDeducted = true;
      }
    }

    updatedTarget = {
      ...item,
      status: nextStatus,
      fcSignature,
      hoSignatureUploaded,
      hoSignedFileKey: extra?.hoSignedFileKey || item.hoSignedFileKey,
      hoSignedFileName: extra?.hoSignedFileName || item.hoSignedFileName,
      rejectionReason: extra?.rejectionReason || item.rejectionReason,
      balanceDeducted,
      updatedAt: "Baru saja",
    };
    return updatedTarget;
  });

  localStorage.setItem(LEAVE_STORAGE_KEY, JSON.stringify(next));

  if (isSupabaseConfigured && supabase && updatedTarget) {
    void supabase
      .from("leave_requests")
      .update({
        status: toDbStatus(updatedTarget.status),
        status_label: updatedTarget.status,
        fc_signature_path: updatedTarget.fcSignature || null,
        ho_signed_document_path: updatedTarget.hoSignedFileKey || null,
        leave_balance_deducted: Boolean(updatedTarget.balanceDeducted),
        updated_at: new Date().toISOString(),
      })
      .eq("request_number", id)
      .then(() => undefined, () => undefined);
  }

  if (updatedTarget) {
    pushNotification({
      targetRole: updatedTarget.role,
      targetUserCode: updatedTarget.userCode,
      title: `Update ${updatedTarget.typeLabel} (${updatedTarget.id})`,
      body: `Status pengajuan ${updatedTarget.employee} berubah menjadi: ${updatedTarget.status}${
        updatedTarget.balanceDeducted ? " (Saldo cuti otomatis berkurang)" : ""
      }.`,
      moduleKey: "leave",
    });
    logAudit({
      actorName: actor.name,
      actorRole: actor.role,
      action: action.toUpperCase(),
      module: "Cuti & Izin",
      detail: `${id} -> ${updatedTarget.status}`,
    });
  }

  notifyChange();
  return next;
}
