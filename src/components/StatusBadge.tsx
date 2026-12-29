interface StatusBadgeProps {
  status: string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const normalized = status.toLowerCase();
  const tone = normalized.includes("program selesai")
    ? "purple"
    : normalized.includes("approved") || normalized.includes("disetujui") || normalized.includes("great") || normalized === "jalan" || normalized === "program jalan" || normalized.includes("selesai") || normalized.includes("sudah ttd") || normalized === "aktif"
      ? "success"
      : normalized.includes("reject") || normalized.includes("ditolak") || normalized.includes("revisi") || normalized.includes("warning") || normalized.includes("tidak jalan")
        ? "danger"
        : normalized.includes("pending") || normalized.includes("menunggu") || normalized.includes("review") || normalized.includes("draft") || normalized.includes("pengajuan")
          ? "warning"
          : normalized.includes("safe")
            ? "info"
            : "neutral";

  return <span className={`status-badge ${tone}`}><span className="status-dot" />{status}</span>;
}
