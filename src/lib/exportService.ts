import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import {
  fetchMediaAsDataUrl,
  getMediaLocally,
  getR2MediaUrl,
} from "./mediaStorageService";
import type {
  ExpenseClaim,
  HolidayItem,
  LeaveRequest,
  MonthlyAttendanceRecord,
  ProgramTrackerItem,
  SellOutRecord,
  SkpDocument,
  SkpProgramType,
  ViolationRecord,
} from "../types";
import type { LiveAttendanceItem } from "./attendanceService";
import { getHolidayForDate } from "./masterDataService";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeZipSegment(value: string | undefined | null, fallback = "Lainnya"): string {
  const cleaned = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

function dataUrlToBinary(dataUrl: string): { bytes: Uint8Array; ext: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const ext =
    mime.includes("pdf")
      ? "pdf"
      : mime.includes("png")
      ? "png"
      : mime.includes("jpeg") || mime.includes("jpg")
      ? "jpg"
      : mime.includes("webp")
      ? "webp"
      : "bin";
  try {
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    return { bytes, ext };
  } catch {
    return null;
  }
}

async function fetchUrlToBinary(url: string): Promise<{ bytes: Uint8Array; ext: string } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const ext =
      ct.includes("pdf")
        ? "pdf"
        : ct.includes("png")
        ? "png"
        : ct.includes("jpeg") || ct.includes("jpg")
        ? "jpg"
        : ct.includes("webp")
        ? "webp"
        : url.split("?")[0].split(".").pop()?.toLowerCase() || "jpg";
    const buf = await res.arrayBuffer();
    return { bytes: new Uint8Array(buf), ext };
  } catch {
    return null;
  }
}

async function resolveMediaBinary(
  directDataUrl?: string,
  storageKey?: string
): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (directDataUrl) {
    if (directDataUrl.startsWith("data:")) {
      const parsed = dataUrlToBinary(directDataUrl);
      if (parsed) return parsed;
    } else if (
      directDataUrl.startsWith("/api/media/") ||
      directDataUrl.startsWith("http://") ||
      directDataUrl.startsWith("https://")
    ) {
      const fetched = await fetchUrlToBinary(directDataUrl);
      if (fetched) return fetched;
    }
  }
  if (storageKey) {
    const localUrl = await getMediaLocally(storageKey);
    if (localUrl) {
      if (localUrl.startsWith("data:")) {
        return dataUrlToBinary(localUrl);
      }
      if (
        localUrl.startsWith("/api/media/") ||
        localUrl.startsWith("http://") ||
        localUrl.startsWith("https://")
      ) {
        return fetchUrlToBinary(localUrl);
      }
    }
  }
  return null;
}

// =========================================================================
// UNIFIED CORPORATE PRINT PDF SYSTEM (BRANDED NAVY & BLUE, PRINT-READY)
// =========================================================================
const PDF_THEME = {
  ink: [15, 41, 82] as [number, number, number],          // #0F2952 deep corporate navy
  brand: [29, 78, 216] as [number, number, number],       // #1D4ED8 website royal blue
  brandSoft: [147, 197, 253] as [number, number, number], // #93C5FD soft sky accent rule
  text: [30, 41, 59] as [number, number, number],         // #1E293B slate dark body
  muted: [100, 116, 139] as [number, number, number],     // #64748B cool slate muted
  ruleDark: [30, 58, 138] as [number, number, number],    // #1E3A8A navy rule
  ruleMid: [147, 197, 253] as [number, number, number],   // #93C5FD blue-tinted rule
  border: [219, 230, 244] as [number, number, number],    // #DBE6F4 cool soft border
  headerBg: [232, 241, 253] as [number, number, number],  // #E8F1FD soft website blue table header
  stripBg: [244, 248, 255] as [number, number, number],   // #F4F8FF whisper ice-blue summary strip
  stripeBg: [248, 250, 252] as [number, number, number],  // #F8FAFC subtle alternating row
  white: [255, 255, 255] as [number, number, number],
  // Compatibility aliases
  navy: [15, 41, 82] as [number, number, number],
  brandBlue: [29, 78, 216] as [number, number, number],
  skyAccent: [59, 130, 246] as [number, number, number],
  slateDark: [30, 41, 59] as [number, number, number],
  slateMuted: [100, 116, 139] as [number, number, number],
  borderStrong: [191, 219, 254] as [number, number, number],
  bgTint: [248, 250, 252] as [number, number, number],
  bgLabel: [239, 246, 255] as [number, number, number],
  bgBlueSoft: [239, 246, 255] as [number, number, number],
  emerald: [5, 150, 105] as [number, number, number],
  amber: [180, 83, 9] as [number, number, number],
  crimson: [185, 28, 28] as [number, number, number],
};

const PDF_MARGIN = { top: 31, bottom: 20, left: 14, right: 14 };

function formatPrintTimestamp(): string {
  const now = new Date();
  const datePart = now.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = now.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${datePart}, ${timePart} WIB`;
}

interface PdfHeaderMeta {
  title: string;
  subtitle: string;
  docCode?: string;
  areaLabel?: string;
}

/**
 * Kop Dokumen & Footer formal bernuansa tema website (putih bersih + aksen Navy & Biru elegan).
 */
function applyPdfHeaderFooter(doc: jsPDF, meta: PdfHeaderMeta) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const printedAt = formatPrintTimestamp();
  const copyrightYear = new Date().getFullYear();

  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);

    // Strip tipis elegan di tepi paling atas kertas (tema warna website)
    doc.setFillColor(...PDF_THEME.brand);
    doc.rect(0, 0, pageWidth, 1.6, "F");

    // ---- KOP DOKUMEN (CLEAN WHITE PAPER + WEBSITE NAVY & BLUE ACCENT) ----
    // Kiri: Identitas Perusahaan
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12.2);
    doc.setTextColor(...PDF_THEME.ink);
    doc.text("GFF BLESSCOM", 14, 13.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(...PDF_THEME.muted);
    const resolvedAreaText = meta.areaLabel ? pdfSafeText(meta.areaLabel) : "Semua Area";
    doc.text(`${resolvedAreaText}  |  FieldForce Hub`, 14, 18.2);

    // Kanan: Judul Dokumen & Nomor/Periode
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...PDF_THEME.brand);
    doc.text(pdfSafeText(meta.title).toUpperCase(), pageWidth - 14, 13.5, { align: "right" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(...PDF_THEME.muted);
    const rightSub = meta.docCode
      ? `${pdfSafeText(meta.subtitle)}  |  No. ${pdfSafeText(meta.docCode)}`
      : pdfSafeText(meta.subtitle);
    doc.text(rightSub, pageWidth - 14, 18.2, { align: "right" });

    // Garis ganda kop surat bernuansa Navy + Biru Muda
    doc.setDrawColor(...PDF_THEME.ruleDark);
    doc.setLineWidth(0.75);
    doc.line(14, 22, pageWidth - 14, 22);
    doc.setDrawColor(...PDF_THEME.brandSoft);
    doc.setLineWidth(0.32);
    doc.line(14, 23.2, pageWidth - 14, 23.2);

    // ---- FOOTER MINIMALIS & COPYRIGHT ----
    const footerLineY = pageHeight - 15;
    doc.setDrawColor(...PDF_THEME.border);
    doc.setLineWidth(0.3);
    doc.line(14, footerLineY, pageWidth - 14, footerLineY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_THEME.ink);
    const copyrightText = `Copyright © ${copyrightYear} daysheet.id`;
    doc.text(copyrightText, 14, footerLineY + 5);

    const copyrightWidth = doc.getTextWidth(copyrightText);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.3);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text("  -  Dokumen Operasional Resmi", 14 + copyrightWidth, footerLineY + 5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.3);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(
      `Dicetak: ${printedAt}  |  Hal. ${page} / ${totalPages}`,
      pageWidth - 14,
      footerLineY + 5,
      { align: "right" }
    );
  }
}

export function downloadDataUrlFile(dataUrl: string, fileName: string) {
  if (
    dataUrl.startsWith("/api/media/") ||
    dataUrl.startsWith("http://") ||
    dataUrl.startsWith("https://")
  ) {
    void fetch(dataUrl)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (blob) {
          triggerDownload(blob, fileName || "dokumen");
        } else {
          window.open(dataUrl, "_blank", "noopener,noreferrer");
        }
      })
      .catch(() => {
        window.open(dataUrl, "_blank", "noopener,noreferrer");
      });
    return;
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = fileName || "dokumen";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Subjudul bagian gaya editorial cetak dengan aksen garis biru tema website.
 */
function drawPdfSectionHeading(doc: jsPDF, title: string, y: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...PDF_THEME.ink);
  doc.text(pdfSafeText(title).toUpperCase(), 14, y);

  // Garis tipis lembut selebar konten + aksen pendek royal blue di kiri
  doc.setDrawColor(...PDF_THEME.border);
  doc.setLineWidth(0.28);
  doc.line(14, y + 2, pageWidth - 14, y + 2);
  doc.setDrawColor(...PDF_THEME.brand);
  doc.setLineWidth(0.75);
  doc.line(14, y + 2, 42, y + 2);
  return y + 5.6;
}

interface PdfKpiCard {
  label: string;
  value: string;
  accent?: [number, number, number];
}

function pdfSafeText(val: string | undefined | null): string {
  return String(val ?? "-")
    .replace(/[—–]/g, "-")
    .replace(/→/g, "->")
    .replace(/←/g, "<-")
    .replace(/★/g, "*")
    .replace(/•/g, "|");
}

/**
 * Strip ringkasan angka formal bernuansa ice-blue tema website (1 strip utuh bersekat rapi).
 */
function drawPdfKpiStrip(doc: jsPDF, cards: PdfKpiCard[], startY: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const usableWidth = pageWidth - 28;
  const colWidth = usableWidth / cards.length;
  const stripHeight = 14.8;

  // Container kotak lembut bernuansa ice-blue
  doc.setFillColor(...PDF_THEME.stripBg);
  doc.setDrawColor(...PDF_THEME.borderStrong);
  doc.setLineWidth(0.28);
  doc.rect(14, startY, usableWidth, stripHeight, "FD");

  // Garis aksen biru tipis di tepi atas strip ringkasan
  doc.setFillColor(...PDF_THEME.brand);
  doc.rect(14, startY, usableWidth, 0.75, "F");

  cards.forEach((card, idx) => {
    const x = 14 + idx * colWidth;

    // Sekat vertikal halus antar kolom
    if (idx > 0) {
      doc.setDrawColor(...PDF_THEME.borderStrong);
      doc.setLineWidth(0.22);
      doc.line(x, startY + 2.8, x, startY + stripHeight - 2.4);
    }

    // Label kecil rapi
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(pdfSafeText(card.label).toUpperCase(), x + 3.5, startY + 5.4);

    // Nilai tegas berwarna navy tema
    const cleanVal = pdfSafeText(card.value);
    doc.setFont("helvetica", "bold");
    let fontSize = 9.5;
    doc.setFontSize(fontSize);
    while (doc.getTextWidth(cleanVal) > colWidth - 6 && fontSize > 7) {
      fontSize -= 0.5;
      doc.setFontSize(fontSize);
    }
    doc.setTextColor(...PDF_THEME.ink);
    const fitted = doc.splitTextToSize(cleanVal, colWidth - 6);
    doc.text(fitted[0] || cleanVal, x + 3.5, startY + 11.6);
  });

  return startY + stripHeight + 6.5;
}

interface PdfSignatureColumn {
  header: string;
  digitalSignature?: string;
  name: string;
  roleLabel: string;
}

/**
 * Blok Otorisasi & Tanda Tangan formal standar surat/laporan Indonesia (bersih di atas kertas putih).
 */
function drawPdfSignatureBoxes(doc: jsPDF, columns: PdfSignatureColumn[], startY: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  let y = startY;
  if (y + 38 > pageHeight - 18) {
    doc.addPage();
    y = PDF_MARGIN.top;
  }

  const usableWidth = pageWidth - 28;
  const colWidth = usableWidth / columns.length;

  columns.forEach((col, idx) => {
    const x = 14 + idx * colWidth;
    const centerX = x + colWidth / 2;

    // Keterangan pihak penanda tangan
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(...PDF_THEME.muted);
    const headerText = pdfSafeText(col.header);
    doc.text(headerText.endsWith(",") ? headerText : `${headerText},`, centerX, y + 4, {
      align: "center",
    });

    // Jika ada tanda tangan digital yang diinput, tampilkan halus; jika tidak, biarkan ruang putih bersih untuk TTD basah
    if (col.digitalSignature) {
      const safeSig = pdfSafeText(col.digitalSignature);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.setTextColor(...PDF_THEME.brand);
      const sigLine = doc.splitTextToSize(safeSig, colWidth - 14)[0] || safeSig;
      doc.text(sigLine, centerX, y + 16, { align: "center" });
    }

    // Garis nama & jabatan bernuansa navy
    const lineHalf = Math.min(28, colWidth * 0.34);
    const lineY = y + 23.5;
    doc.setDrawColor(...PDF_THEME.ruleDark);
    doc.setLineWidth(0.32);
    doc.line(centerX - lineHalf, lineY, centerX + lineHalf, lineY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(...PDF_THEME.ink);
    const nameLine = doc.splitTextToSize(pdfSafeText(col.name), colWidth - 6)[0] || col.name;
    doc.text(nameLine, centerX, lineY + 4.3, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(pdfSafeText(col.roleLabel), centerX, lineY + 8.1, { align: "center" });
  });

  return y + 36;
}

const DEFAULT_TABLE_STYLES = {
  margin: PDF_MARGIN,
  headStyles: {
    fillColor: PDF_THEME.headerBg,
    textColor: PDF_THEME.ink,
    fontStyle: "bold" as const,
    fontSize: 8.2,
    valign: "middle" as const,
    lineColor: PDF_THEME.borderStrong,
    lineWidth: 0.28,
    cellPadding: { top: 3.1, right: 3.5, bottom: 3.1, left: 3.5 },
  },
  bodyStyles: {
    textColor: PDF_THEME.text,
    fontSize: 8.2,
    valign: "middle" as const,
    cellPadding: { top: 2.7, right: 3.5, bottom: 2.7, left: 3.5 },
    lineColor: PDF_THEME.border,
    lineWidth: 0.22,
  },
  footStyles: {
    fillColor: PDF_THEME.bgBlueSoft,
    textColor: PDF_THEME.ink,
    fontStyle: "bold" as const,
    fontSize: 8.2,
    valign: "middle" as const,
    lineColor: PDF_THEME.borderStrong,
    lineWidth: 0.28,
    cellPadding: { top: 3.1, right: 3.5, bottom: 3.1, left: 3.5 },
  },
  alternateRowStyles: {
    fillColor: PDF_THEME.stripeBg,
  },
};

/**
 * Sinkronkan alignment horizontal (left / center / right) secara IDENTIK untuk
 * Header (head), Isi (body), dan Footer (foot) sehingga setiap kolom presisi vertikal.
 */
function buildColumnAlignHook(alignMap: Record<number, "left" | "center" | "right">) {
  return (data: {
    section: string;
    column: { index: number };
    cell: { styles: { halign?: "left" | "center" | "right" | "justify"; valign?: "top" | "middle" | "bottom" } };
  }) => {
    data.cell.styles.valign = "middle";
    const targetAlign = alignMap[data.column.index];
    if (targetAlign) {
      data.cell.styles.halign = targetAlign;
    }
  };
}

// =========================================================================
// 1. MONTHLY ATTENDANCE EXCEL (2 SHEETS: MD+MDPS+FC & SALESMAN) & PDF
// =========================================================================
function buildAttendanceSheetRows(rows: MonthlyAttendanceRecord[], totalDays = 31) {
  const header = [
    "No",
    "Nama",
    "Master HFF",
    "Area",
    "Jabatan",
    "Email",
    ...Array.from({ length: totalDays }, (_, i) => String(i + 1)),
    "HK",
    "DRC",
    "CUTI",
    "OFF",
    "S",
    "Total",
  ];
  const body = rows.map((r, idx) => [
    idx + 1,
    r.name,
    r.masterHff || r.name,
    r.area,
    r.role === "MD" ? "Merchandiser" : r.role === "MDPS" ? "SPG" : r.role,
    r.email || "",
    ...Array.from({ length: totalDays }, (_, i) => {
      const val = r.days[i + 1];
      return !val || val === "-" ? "" : val;
    }),
    r.hk,
    r.drc,
    r.cuti,
    r.off,
    r.s,
    r.total,
  ]);
  const footer = [
    [],
    ["", "LIBUR", "", "OFF"],
    ["", "CUTI", "", "C"],
    ["", "SAKIT", "", "SKD"],
    ["", "Ijin", "", "i"],
    ["", "MASUK", "", "1"],
  ];
  return [header, ...body, ...footer];
}

export function buildMonthlyAttendanceWorkbook(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number,
  areaFilter = "ALL"
) {
  const wb = XLSX.utils.book_new();
  const mdGroup = records.filter((r) => r.role !== "Salesman");
  const salesGroup = records.filter((r) => r.role === "Salesman");
  const areaTitle = areaFilter && areaFilter !== "ALL" ? areaFilter : "Semua Area";

  const ws1 = XLSX.utils.aoa_to_sheet([
    ["Month", "", monthLabel],
    ["Year", "", year],
    ["Area", "", areaTitle],
    ["Kelompok", "", "Manpower (FC + MD + MDPS)"],
    [],
    ...buildAttendanceSheetRows(mdGroup, 31),
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, "Rekap_MD_MDPS_FC");

  const ws2 = XLSX.utils.aoa_to_sheet([
    ["Month", "", monthLabel],
    ["Year", "", year],
    ["Area", "", areaTitle],
    ["Kelompok", "", "Salesman"],
    [],
    ...buildAttendanceSheetRows(salesGroup, 31),
  ]);
  XLSX.utils.book_append_sheet(wb, ws2, "Rekap_Salesman");

  return wb;
}

export function exportMonthlyAttendanceExcel(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number,
  areaFilter = "ALL"
) {
  const wb = buildMonthlyAttendanceWorkbook(records, monthLabel, year, areaFilter);
  const areaSuffix =
    areaFilter && areaFilter !== "ALL"
      ? `_Area_${areaFilter.replace(/[^a-zA-Z0-9]+/g, "_")}`
      : "_Semua_Area";
  XLSX.writeFile(wb, `Attendance_Rekap_${monthLabel}_${year}${areaSuffix}.xlsx`);
}

export interface MonthlyAttendancePdfDetails {
  periodMonth?: string; // "YYYY-MM"
  daysCount?: number;
  holidays?: HolidayItem[];
  attendanceLogs?: LiveAttendanceItem[];
  leaves?: LeaveRequest[];
}

export function buildMonthlyAttendancePdfDoc(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number,
  areaFilter = "ALL",
  details?: MonthlyAttendancePdfDetails
): jsPDF {
  const doc = new jsPDF({ orientation: "landscape" });

  const hasSpecificArea = Boolean(areaFilter && areaFilter !== "ALL");
  const areaHeaderLabel = hasSpecificArea ? `Area ${areaFilter}` : "Semua Area";
  const daysCount = details?.daysCount || 31;
  const periodMonth = details?.periodMonth || "";
  const holidays = details?.holidays || [];
  const pageHeight = doc.internal.pageSize.getHeight();

  // Aturan pengelompokan report:
  // 1) Manpower: FC + MD + MDPS digabung dalam 1 tabel
  // 2) Salesman: dipisah menjadi tabel tersendiri
  const manpowerGroup = records.filter((r) => r.role !== "Salesman");
  const salesmanGroup = records.filter((r) => r.role === "Salesman");

  const sumHk = records.reduce((s, r) => s + r.hk, 0);
  const sumCuti = records.reduce((s, r) => s + r.cuti, 0);
  const sumOff = records.reduce((s, r) => s + r.off, 0);
  const sumSkd = records.reduce((s, r) => s + r.s, 0);

  const totalPersonilValue =
    manpowerGroup.length > 0 && salesmanGroup.length > 0
      ? `${records.length} Org (${manpowerGroup.length} MP, ${salesmanGroup.length} Sales)`
      : `${records.length} Personil`;

  let cursorY = drawPdfKpiStrip(
    doc,
    [
      { label: "Total Personil", value: totalPersonilValue, accent: PDF_THEME.brandBlue },
      { label: "Total Hari Kerja (HK)", value: `${sumHk} Hari`, accent: PDF_THEME.emerald },
      { label: "Total Cuti (C)", value: `${sumCuti} Hari`, accent: PDF_THEME.skyAccent },
      { label: "Total Libur (OFF)", value: `${sumOff} Hari`, accent: PDF_THEME.slateMuted },
      { label: "Total Sakit (SKD)", value: `${sumSkd} Hari`, accent: PDF_THEME.amber },
    ],
    PDF_MARGIN.top - 1
  );

  let sectionNo = 1;

  const ensureSpace = (minHeight: number) => {
    if (cursorY + minHeight > pageHeight - 20) {
      doc.addPage();
      cursorY = PDF_MARGIN.top;
    }
  };

  const renderSummaryTable = (
    headingTitle: string,
    nameColumnLabel: string,
    totalRowLabel: string,
    groupRecords: MonthlyAttendanceRecord[]
  ) => {
    ensureSpace(34);
    cursorY = drawPdfSectionHeading(doc, `${sectionNo++}. ${headingTitle}`, cursorY);

    const gHk = groupRecords.reduce((s, r) => s + r.hk, 0);
    const gDrc = groupRecords.reduce((s, r) => s + r.drc, 0);
    const gCuti = groupRecords.reduce((s, r) => s + r.cuti, 0);
    const gOff = groupRecords.reduce((s, r) => s + r.off, 0);
    const gSkd = groupRecords.reduce((s, r) => s + r.s, 0);
    const gTotal = groupRecords.reduce((s, r) => s + r.total, 0);

    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["No", nameColumnLabel, "Role", "Area Penugasan", "HK", "DRC", "CUTI", "OFF", "SKD", "Total"]],
      body:
        groupRecords.length > 0
          ? groupRecords.map((r, idx) => [
              idx + 1,
              pdfSafeText(r.name),
              pdfSafeText(r.role),
              pdfSafeText(r.area),
              r.hk,
              r.drc,
              r.cuti,
              r.off,
              r.s,
              r.total,
            ])
          : [["-", "Belum ada data kehadiran pada periode ini", "-", "-", 0, 0, 0, 0, 0, 0]],
      foot: [
        ["", totalRowLabel, `${groupRecords.length} Org`, "", gHk, gDrc, gCuti, gOff, gSkd, gTotal],
      ],
      columnStyles: {
        0: { cellWidth: 12 },
        2: { cellWidth: 24 },
        4: { cellWidth: 18, fontStyle: "bold" },
        5: { cellWidth: 18 },
        6: { cellWidth: 18 },
        7: { cellWidth: 18 },
        8: { cellWidth: 18 },
        9: { cellWidth: 20, fontStyle: "bold" },
      },
      didParseCell: buildColumnAlignHook({
        0: "center",
        1: "left",
        2: "center",
        3: "left",
        4: "center",
        5: "center",
        6: "center",
        7: "center",
        8: "center",
        9: "center",
      }),
    });

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 7;
  };

  // ---- RINGKASAN KEHADIRAN (MANPOWER FC+MD+MDPS DAN SALESMAN TERPISAH) ----
  if (manpowerGroup.length > 0 || salesmanGroup.length === 0) {
    renderSummaryTable(
      `Ringkasan Kehadiran Manpower (FC, MD & MDPS) - ${monthLabel} ${year} (${areaHeaderLabel})`,
      "Nama Manpower",
      "TOTAL MANPOWER (FC, MD & MDPS)",
      manpowerGroup
    );
  }

  if (salesmanGroup.length > 0) {
    renderSummaryTable(
      `Ringkasan Kehadiran Salesman - ${monthLabel} ${year} (${areaHeaderLabel})`,
      "Nama Salesman",
      "TOTAL SALESMAN",
      salesmanGroup
    );
  }

  // ---- DETAIL MATRIX HARIAN (TANGGAL 1 s/d AKHIR BULAN) ----
  const dayNumbers = Array.from({ length: daysCount }, (_, i) => i + 1);
  const matrixAlignMap: Record<number, "left" | "center" | "right"> = {
    0: "center",
    1: "left",
    2: "center",
    [daysCount + 3]: "center",
  };
  dayNumbers.forEach((_, i) => {
    matrixAlignMap[3 + i] = "center";
  });

  const dayColStyles: Record<number, { cellWidth?: number; fontStyle?: "bold" | "normal" }> = {
    0: { cellWidth: 8 },
    1: { cellWidth: 38, fontStyle: "bold" },
    2: { cellWidth: 14 },
    [daysCount + 3]: { cellWidth: 12, fontStyle: "bold" },
  };
  const availableForDays = 269 - (8 + 38 + 14 + 12);
  const eachDayWidth = Number((availableForDays / daysCount).toFixed(2));
  dayNumbers.forEach((_, i) => {
    dayColStyles[3 + i] = { cellWidth: eachDayWidth };
  });

  const renderMatrixTable = (
    headingTitle: string,
    nameColumnLabel: string,
    groupRecords: MonthlyAttendanceRecord[],
    showLegend: boolean
  ) => {
    ensureSpace(34);
    cursorY = drawPdfSectionHeading(doc, `${sectionNo++}. ${headingTitle}`, cursorY);

    const matrixHead = [["No", nameColumnLabel, "Role", ...dayNumbers.map(String), "Total"]];
    const matrixBody =
      groupRecords.length > 0
        ? groupRecords.map((r, idx) => [
            idx + 1,
            pdfSafeText(r.name),
            pdfSafeText(r.role),
            ...dayNumbers.map((d) => {
              const rawVal = r.days[d] || "-";
              if (rawVal === "-" && periodMonth && holidays.length > 0) {
                const iso = `${periodMonth}-${String(d).padStart(2, "0")}`;
                if (getHolidayForDate(iso, r.area, holidays)) return "L";
              }
              return rawVal === "OFF" ? "OFF" : rawVal;
            }),
            r.total,
          ])
        : [["-", "Tidak ada data", "-", ...dayNumbers.map(() => "-"), 0]];

    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: matrixHead,
      body: matrixBody,
      headStyles: {
        ...DEFAULT_TABLE_STYLES.headStyles,
        fontSize: 6.4,
        cellPadding: { top: 2.2, right: 0.8, bottom: 2.2, left: 0.8 },
      },
      bodyStyles: {
        ...DEFAULT_TABLE_STYLES.bodyStyles,
        fontSize: 6.2,
        cellPadding: { top: 2, right: 0.6, bottom: 2, left: 0.6 },
      },
      columnStyles: dayColStyles,
      didParseCell: (data) => {
        buildColumnAlignHook(matrixAlignMap)(data);
        if (data.section === "body" && data.column.index >= 3 && data.column.index < 3 + daysCount) {
          const txt = String(data.cell.raw ?? "");
          if (txt === "1") {
            data.cell.styles.fillColor = [236, 253, 245];
            data.cell.styles.textColor = [5, 122, 85];
            data.cell.styles.fontStyle = "bold";
          } else if (txt === "C") {
            data.cell.styles.fillColor = [219, 234, 254];
            data.cell.styles.textColor = [29, 78, 216];
            data.cell.styles.fontStyle = "bold";
          } else if (txt === "SKD") {
            data.cell.styles.fillColor = [254, 243, 199];
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fontStyle = "bold";
          } else if (txt === "L") {
            data.cell.styles.fillColor = [254, 226, 226];
            data.cell.styles.textColor = [185, 28, 28];
            data.cell.styles.fontStyle = "bold";
          } else if (txt === "OFF") {
            data.cell.styles.fillColor = [241, 245, 249];
            data.cell.styles.textColor = [100, 116, 139];
            data.cell.styles.fontSize = 5.4;
          } else if (txt === "-") {
            data.cell.styles.textColor = [203, 213, 225];
          }
        }
      },
    });

    if (showLegend) {
      cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.4);
      doc.setTextColor(...PDF_THEME.muted);
      doc.text(
        "Keterangan: 1 = Masuk/Hadir  |  OFF = Libur Mingguan  |  C = Cuti Tahunan  |  SKD = Sakit (Surat Dokter)  |  L = Hari Libur Nasional/Area  |  HK = Hari Kerja  |  DRC = Daily Report Count",
        14,
        cursorY
      );
      cursorY += 7;
    } else {
      cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 7;
    }
  };

  if (manpowerGroup.length > 0 || salesmanGroup.length === 0) {
    renderMatrixTable(
      `Detail Matrix Kehadiran Harian - Manpower (FC, MD & MDPS) (Tanggal 1 - ${daysCount} ${monthLabel} ${year})`,
      "Nama Manpower",
      manpowerGroup,
      salesmanGroup.length === 0
    );
  }

  if (salesmanGroup.length > 0) {
    renderMatrixTable(
      `Detail Matrix Kehadiran Harian - Salesman (Tanggal 1 - ${daysCount} ${monthLabel} ${year})`,
      "Nama Salesman",
      salesmanGroup,
      true
    );
  }

  // ---- RINCIAN DETAIL PRESENSI CHECK-IN (DIPISAH MANPOWER VS SALESMAN) ----
  const visibleNameSet = new Set(records.map((r) => r.name.toLowerCase()));
  const scopedLogs = (details?.attendanceLogs || []).filter((l) =>
    visibleNameSet.has((l.name || "").toLowerCase())
  );
  const manpowerLogs = scopedLogs.filter((l) => l.role !== "Salesman");
  const salesmanLogs = scopedLogs.filter((l) => l.role === "Salesman");

  const renderLogsTable = (
    headingTitle: string,
    nameColumnLabel: string,
    logs: LiveAttendanceItem[]
  ) => {
    if (logs.length === 0) return;
    ensureSpace(34);
    cursorY = drawPdfSectionHeading(doc, `${sectionNo++}. ${headingTitle}`, cursorY);

    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["No", "Tanggal", "Jam Check-In", nameColumnLabel, "Role", "Area", "Status", "Catatan"]],
      body: logs.map((l, idx) => [
        idx + 1,
        pdfSafeText(l.workDate || "-"),
        `${pdfSafeText(l.checkInFull || l.checkIn)} WIB`,
        pdfSafeText(l.name),
        pdfSafeText(l.role),
        pdfSafeText(l.area),
        pdfSafeText(l.status),
        pdfSafeText(l.note || "-"),
      ]),
      bodyStyles: {
        ...DEFAULT_TABLE_STYLES.bodyStyles,
        fontSize: 7.5,
      },
      headStyles: {
        ...DEFAULT_TABLE_STYLES.headStyles,
        fontSize: 7.6,
      },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 23 },
        2: { cellWidth: 24, fontStyle: "bold" },
        4: { cellWidth: 18 },
        5: { cellWidth: 34 },
        6: { cellWidth: 22, fontStyle: "bold" },
      },
      didParseCell: buildColumnAlignHook({
        0: "center",
        1: "center",
        2: "center",
        3: "left",
        4: "center",
        5: "left",
        6: "center",
        7: "left",
      }),
    });

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 28) + 7;
  };

  renderLogsTable(
    `Rincian Log Presensi Check-In - Manpower (FC, MD & MDPS) (${manpowerLogs.length} Catatan)`,
    "Nama Manpower",
    manpowerLogs
  );
  renderLogsTable(
    `Rincian Log Presensi Check-In - Salesman (${salesmanLogs.length} Catatan)`,
    "Nama Salesman",
    salesmanLogs
  );

  // ---- RINCIAN PENGAJUAN CUTI / SKD / TUKAR OFF / ADJUSTMENT (DIPISAH MANPOWER VS SALESMAN) ----
  const scopedLeaves = (details?.leaves || []).filter((lv) => {
    if (lv.status === "Rejected" || lv.status === "Cancelled") return false;
    if (!visibleNameSet.has((lv.employee || "").toLowerCase())) return false;
    if (!periodMonth) return true;
    return (
      (lv.startDate && lv.startDate.startsWith(periodMonth)) ||
      (lv.endDate && lv.endDate.startsWith(periodMonth)) ||
      (lv.swapOriginalDate && lv.swapOriginalDate.startsWith(periodMonth)) ||
      (lv.swapTargetDate && lv.swapTargetDate.startsWith(periodMonth))
    );
  });
  const manpowerLeaves = scopedLeaves.filter((lv) => lv.role !== "Salesman");
  const salesmanLeaves = scopedLeaves.filter((lv) => lv.role === "Salesman");

  const renderLeavesTable = (
    headingTitle: string,
    nameColumnLabel: string,
    items: LeaveRequest[]
  ) => {
    if (items.length === 0) return;
    ensureSpace(34);
    cursorY = drawPdfSectionHeading(doc, `${sectionNo++}. ${headingTitle}`, cursorY);

    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["No", "ID", nameColumnLabel, "Role", "Jenis", "Periode / Tanggal", "Durasi", "Status", "Alasan"]],
      body: items.map((lv, idx) => [
        idx + 1,
        pdfSafeText(lv.id),
        pdfSafeText(lv.employee),
        pdfSafeText(lv.role),
        pdfSafeText(lv.typeLabel),
        pdfSafeText(lv.dates),
        `${lv.days} hr`,
        pdfSafeText(lv.status),
        pdfSafeText(lv.reason || "-"),
      ]),
      bodyStyles: {
        ...DEFAULT_TABLE_STYLES.bodyStyles,
        fontSize: 7.5,
      },
      headStyles: {
        ...DEFAULT_TABLE_STYLES.headStyles,
        fontSize: 7.6,
      },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 22, fontStyle: "bold" },
        3: { cellWidth: 18 },
        4: { cellWidth: 30 },
        5: { cellWidth: 38 },
        6: { cellWidth: 16 },
        7: { cellWidth: 26 },
      },
      didParseCell: buildColumnAlignHook({
        0: "center",
        1: "center",
        2: "left",
        3: "center",
        4: "left",
        5: "center",
        6: "center",
        7: "center",
        8: "left",
      }),
    });

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 28) + 7;
  };

  renderLeavesTable(
    `Rincian Pengajuan Cuti, SKD, Tukar Off & Adjustment - Manpower (${manpowerLeaves.length} Dokumen)`,
    "Nama Manpower",
    manpowerLeaves
  );
  renderLeavesTable(
    `Rincian Pengajuan Cuti, SKD, Tukar Off & Adjustment - Salesman (${salesmanLeaves.length} Dokumen)`,
    "Nama Salesman",
    salesmanLeaves
  );

  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Disiapkan Oleh",
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
      },
      {
        header: "Diperiksa Oleh",
        name: "Bayu Maki",
        roleLabel: "National Account Manager",
      },
      {
        header: "Disetujui Oleh",
        name: "Head Office / Management",
        roleLabel: "GFF Blesscom",
      },
    ],
    cursorY + 2
  );

  applyPdfHeaderFooter(doc, {
    title: "REKAP ABSENSI BULANAN",
    subtitle: `Periode ${monthLabel} ${year}`,
    docCode: `ATT-${year}-${monthLabel.slice(0, 3).toUpperCase()}`,
    areaLabel: areaHeaderLabel,
  });

  return doc;
}

export function exportMonthlyAttendancePdf(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number,
  areaFilter = "ALL",
  details?: MonthlyAttendancePdfDetails
) {
  const doc = buildMonthlyAttendancePdfDoc(records, monthLabel, year, areaFilter, details);
  const hasSpecificArea = Boolean(areaFilter && areaFilter !== "ALL");
  const areaSuffix = hasSpecificArea
    ? `_Area_${areaFilter.replace(/[^a-zA-Z0-9]+/g, "_")}`
    : "_Semua_Area";
  doc.save(`Attendance_Rekap_${monthLabel}_${year}${areaSuffix}.pdf`);
}

// =========================================================================
// 2. LEAVE / SKD / ADJUSTMENT PDF & EXCEL & ZIP
// =========================================================================
export function generateLeaveLetterPdfBlob(req: LeaveRequest): Blob {
  const doc = new jsPDF();

  const statusAccent =
    req.status === "Final Approved" || req.status === "Approved"
      ? PDF_THEME.emerald
      : req.status === "Rejected" || req.status === "Cancelled"
      ? PDF_THEME.crimson
      : PDF_THEME.amber;

  let y = drawPdfKpiStrip(
    doc,
    [
      { label: "Nomor Dokumen", value: req.id, accent: PDF_THEME.brandBlue },
      { label: "Jenis Pengajuan", value: req.typeLabel, accent: PDF_THEME.skyAccent },
      { label: "Durasi", value: `${req.days} Hari`, accent: PDF_THEME.navy },
      { label: "Status Dokumen", value: req.status, accent: statusAccent },
    ],
    PDF_MARGIN.top - 1
  );

  y = drawPdfSectionHeading(doc, "Detail Informasi Pengajuan", y);

  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: y,
    theme: "grid",
    head: [["Atribut Dokumen", "Keterangan"]],
    body: [
      ["Nomor Pengajuan", req.id],
      ["Jenis Pengajuan", req.typeLabel],
      ["Nama Manpower", req.employee],
      ["Kode User", req.userCode || "-"],
      ["Role / Jabatan", req.role],
      ["Area Penugasan", pdfSafeText(req.area)],
      ["Tanggal / Periode", pdfSafeText(req.dates)],
      ["Jumlah Hari", `${req.days} hari`],
      ["Alasan Pengajuan", pdfSafeText(req.reason)],
      ["Status Saat Ini", req.status],
      ["Lampiran Bukti", req.evidenceUrl || "-"],
    ],
    columnStyles: {
      0: {
        cellWidth: 56,
        fontStyle: "bold",
        fillColor: PDF_THEME.bgLabel,
        textColor: PDF_THEME.navy,
      },
      1: {
        fillColor: PDF_THEME.white,
        textColor: PDF_THEME.slateDark,
      },
    },
    alternateRowStyles: {},
  });

  const finalY = ((doc as any).lastAutoTable?.finalY || 140) + 10;

  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Pemohon",
        name: req.employee,
        roleLabel: req.role,
      },
      {
        header: "Field Coordinator (FC)",
        digitalSignature: req.fcSignature || undefined,
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
      },
      {
        header: "Head Office (HO)",
        name: "Management HO",
        roleLabel: "GFF Blesscom",
      },
    ],
    finalY
  );

  applyPdfHeaderFooter(doc, {
    title: "SURAT PENGAJUAN OPERASIONAL",
    subtitle: req.typeLabel,
    docCode: req.id,
    areaLabel: req.area ? `Area ${req.area}` : "Semua Area",
  });

  return doc.output("blob");
}

export function downloadLeaveLetterPdf(req: LeaveRequest) {
  const blob = generateLeaveLetterPdfBlob(req);
  const safeType = sanitizeZipSegment(req.typeLabel, "Dokumen");
  const safeName = sanitizeZipSegment(req.employee, "User");
  triggerDownload(blob, `${safeType}_${req.role}_${safeName}_${req.id}.pdf`);
}

export function exportAdjustmentsExcel(requests: LeaveRequest[]) {
  const rows = requests
    .filter((r) => r.type === "adjustment")
    .map((r, idx) => ({
      No: idx + 1,
      ID: r.id,
      Nama: r.employee,
      Role: r.role,
      Area: r.area,
      Tanggal: r.dates,
      Alasan: r.reason,
      Bukti: r.evidenceUrl || "-",
      Status: r.status,
    }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Adjustment_Absensi");
  XLSX.writeFile(wb, `Adjustment_Absensi_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

const LEAVE_TYPE_FOLDER_MAP: Record<LeaveRequest["type"], string> = {
  annual_leave: "01_Cuti_Tahunan",
  sick: "02_SKD_Sakit",
  off_swap: "03_Tukar_Off",
  adjustment: "04_Adjustment_Absensi",
  cancellation: "05_Pembatalan_Cuti",
};

async function populateDocumentsZipFolder(root: JSZip, requests: LeaveRequest[]) {
  // 00. Master Excel ringkasan semua dokumen cuti / izin
  const summaryRows = requests.map((r, idx) => ({
    No: idx + 1,
    ID: r.id,
    Kategori: r.typeLabel,
    "Nama Manpower": r.employee,
    Role: r.role,
    Area: r.area,
    "Tanggal / Periode": r.dates,
    "Durasi (Hari)": r.days,
    Status: r.status,
    Alasan: r.reason || "-",
    "File HO TTD": r.hoSignedFileName || (r.hoSignatureUploaded ? "Tersedia" : "-"),
    Lampiran: r.evidenceUrl || "-",
  }));
  const summaryWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    summaryWb,
    XLSX.utils.json_to_sheet(
      summaryRows.length > 0
        ? summaryRows
        : [{ Info: "Belum ada dokumen pengajuan cuti / izin." }]
    ),
    "Rekap_Cuti_Izin"
  );
  const summaryBytes = XLSX.write(summaryWb, { bookType: "xlsx", type: "array" });
  root.file("00_Rekap_Daftar_Cuti_Izin.xlsx", summaryBytes);

  // Kelompokkan per folder Kategori -> Role_NamaManpower
  for (const r of requests) {
    const categoryFolder = LEAVE_TYPE_FOLDER_MAP[r.type] || "06_Lainnya";
    const personFolder = `${sanitizeZipSegment(r.role, "Staff")}_${sanitizeZipSegment(r.employee, "Manpower")}`;
    const targetPath = `${categoryFolder}/${personFolder}`;

    const safeDateTag = sanitizeZipSegment(
      r.startDate && r.endDate && r.startDate !== r.endDate
        ? `${r.startDate}_sd_${r.endDate}`
        : r.startDate || r.swapOriginalDate || r.dates,
      "Tanggal"
    );
    const statusTag =
      r.status === "Cancelled"
        ? "_Cancelled"
        : r.status === "Rejected"
        ? "_Rejected"
        : "";
    const basePrefix = `${sanitizeZipSegment(r.id)}_${safeDateTag}${statusTag}`;

    // 1. Surat PDF sistem
    root.file(`${targetPath}/${basePrefix}_Surat_Pengajuan.pdf`, generateLeaveLetterPdfBlob(r));

    // 2. File hasil TTD HO jika sudah diupload
    const hoBinary = await resolveMediaBinary(r.hoSignedFileDataUrl, r.hoSignedFileKey);
    if (hoBinary) {
      const hoBase = r.hoSignedFileName
        ? sanitizeZipSegment(r.hoSignedFileName.replace(/\.[^.]+$/, ""), "Hasil_HO")
        : "Hasil_HO";
      root.file(`${targetPath}/${basePrefix}_Hasil_TTD_HO_${hoBase}.${hoBinary.ext}`, hoBinary.bytes);
    }

    // 3. File lampiran bukti (SKD / Adjustment) jika tersimpan
    const evidenceBinary = await resolveMediaBinary(r.evidenceDataUrl, r.evidenceKey);
    if (evidenceBinary) {
      root.file(`${targetPath}/${basePrefix}_Lampiran_Bukti.${evidenceBinary.ext}`, evidenceBinary.bytes);
    }
  }
}

export async function downloadDocumentsZip(requests: LeaveRequest[]) {
  const zip = new JSZip();
  await populateDocumentsZipFolder(zip, requests);
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `Dokumen_Cuti_SKD_${new Date().toISOString().slice(0, 10)}.zip`);
}

// =========================================================================
// 3. SKP OTOMATIS: PDF, ZIP, TEMPLATE EXCEL, PARSER, REKAP EXCEL/PDF
// =========================================================================
const FULL_MONTHS_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

function formatFormalSkpDate(iso?: string): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const [, y, mo, d] = m;
  const idx = Math.max(0, Math.min(11, Number(mo) - 1));
  return `${Number(d)} ${FULL_MONTHS_ID[idx]} ${y}`;
}

function formatFormalSkpPeriod(startIso?: string, endIso?: string): string {
  if (!startIso && !endIso) return "-";
  const ms = (startIso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const me = (endIso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ms && me) {
    const [, sy, sm, sd] = ms;
    const [, ey, em, ed] = me;
    const sMon = FULL_MONTHS_ID[Math.max(0, Math.min(11, Number(sm) - 1))];
    const eMon = FULL_MONTHS_ID[Math.max(0, Math.min(11, Number(em) - 1))];
    if (sy === ey && sm === em) {
      return `${Number(sd)} - ${Number(ed)} ${eMon} ${ey}`;
    }
    if (sy === ey) {
      return `${Number(sd)} ${sMon} - ${Number(ed)} ${eMon} ${ey}`;
    }
    return `${Number(sd)} ${sMon} ${sy} - ${Number(ed)} ${eMon} ${ey}`;
  }
  return `${startIso || "-"} - ${endIso || "-"}`;
}

function inferPrimaryBrandLabel(skp: SkpDocument): string {
  const brands = Array.from(
    new Set(
      skp.selectedSkus
        .map((s) => (s.itemName || "").trim().split(/\s+/)[0] || "")
        .filter(Boolean)
        .map((b) => b.charAt(0).toUpperCase() + b.slice(1).toLowerCase())
    )
  );
  if (brands.length === 1) return brands[0];
  if (brands.length === 2) return `${brands[0]} & ${brands[1]}`;
  return "";
}

function drawHaleonFormalLogo(doc: jsPDF, rightX: number, baselineY: number) {
  const gray: [number, number, number] = [110, 113, 117];
  const neonGreen: [number, number, number] = [48, 230, 57];

  doc.setFont("helvetica", "bold");
  doc.setFontSize(24);
  const wHal = doc.getTextWidth("HAL");
  const wOn = doc.getTextWidth("ON");
  const eWidth = 5.4;
  const eGap = 1.25;
  const totalW = wHal + eGap + eWidth + eGap + wOn;
  const startX = rightX - totalW;

  // "HAL"
  doc.setTextColor(...gray);
  doc.text("HAL", startX, baselineY);

  // Iconic Haleon 3-bar neon green "E"
  const eX = startX + wHal + eGap;
  const barH = 1.25;
  doc.setFillColor(...neonGreen);
  doc.rect(eX, baselineY - 6.05, eWidth, barH, "F");
  doc.rect(eX, baselineY - 3.65, eWidth, barH, "F");
  doc.rect(eX, baselineY - 1.25, eWidth, barH, "F");

  // "ON"
  doc.setTextColor(...gray);
  doc.text("ON", eX + eWidth + eGap, baselineY);

  // Subtitle: "For Health. With Humanity."
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(125, 128, 132);
  doc.text("For Health. With Humanity.", startX + totalW / 2, baselineY + 4.8, {
    align: "center",
  });
}

function drawVectorCheckmark(doc: jsPDF, x: number, y: number) {
  doc.setDrawColor(20, 20, 20);
  doc.setLineWidth(0.42);
  doc.line(x, y - 1.2, x + 1.0, y - 0.1);
  doc.line(x + 1.0, y - 0.1, x + 3.0, y - 2.6);
}

function applyFormalLetterFooter(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const year = new Date().getFullYear();

  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(22, pageH - 13, pageW - 22, pageH - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`© ${year} daysheet.id`, 22, pageH - 8.5);
    doc.text(`Halaman ${p} dari ${pageCount}`, pageW - 22, pageH - 8.5, { align: "right" });
  }
}

export function generateSkpPdfBlob(skp: SkpDocument): Blob {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginL = 22;
  const marginR = 22;
  const rightX = pageW - marginR;
  const contentW = pageW - marginL - marginR;

  // 1. Logo Resmi HALEON (kanan atas)
  drawHaleonFormalLogo(doc, rightX, 20);

  // 2. Nomor SKP (italic, rata kanan)
  doc.setFont("helvetica", "italic");
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);
  doc.text(`No SKP : ${skp.skpNumber}`, rightX, 34, { align: "right" });

  // 3. Tujuan Surat
  let y = 44;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text("Kepada Manajemen", marginL, y);

  y += 6.5;
  doc.setFont("helvetica", "bold");
  doc.text((skp.store || "-").toUpperCase(), marginL, y);

  y += 6.5;
  doc.setFont("helvetica", "normal");
  doc.text("Di tempat", marginL, y);

  // 4. Perihal Surat
  y += 9;
  const primaryBrand = inferPrimaryBrandLabel(skp);
  const subjectDetail = primaryBrand
    ? `${skp.programType} ${primaryBrand}`
    : skp.programType;
  const halPrefix = "Hal : ";
  doc.setFont("helvetica", "normal");
  doc.text(halPrefix, marginL, y);
  const halPrefixW = doc.getTextWidth(halPrefix);
  doc.setFont("helvetica", "bold");
  doc.text(`Surat Kerjasama Promosi (SKP) ${subjectDetail}`, marginL + halPrefixW, y);

  // 5. Salam & Paragraf Pembuka
  y += 9;
  doc.setFont("helvetica", "normal");
  doc.text("Dengan Hormat,", marginL, y);

  y += 8;
  const introProduct = primaryBrand || skp.program || skp.programType;
  const introLines = doc.splitTextToSize(
    `Dengan ini kami mengajukan support promo ${introProduct} dengan mekanisme promo sbb:`,
    contentW
  );
  doc.text(introLines, marginL, y);
  y += introLines.length * 5.2 + 3.5;

  // 6. Daftar Poin Checklist Mekanisme Program
  const checkX = marginL + 7;
  const labelX = marginL + 14;
  const colonX = marginL + 46;
  const valueX = marginL + 49;
  const valueMaxW = rightX - valueX;

  const detailItems: Array<{ label: string; value: string; boldItalic?: boolean }> = [
    { label: "Promo", value: skp.program || skp.programType },
    { label: "Nomor TA", value: skp.taNumber || "-" },
    { label: "Mekanisme", value: skp.mechanism || "-", boldItalic: true },
    { label: "Periode", value: formatFormalSkpPeriod(skp.periodStart, skp.periodEnd) },
    { label: "Product SKU", value: "" },
  ];

  detailItems.forEach((row) => {
    drawVectorCheckmark(doc, checkX, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(17, 24, 39);
    doc.text(row.label, labelX, y);
    doc.text(":", colonX, y);

    if (row.value) {
      doc.setFont("helvetica", row.boldItalic ? "bolditalic" : "normal");
      const wrapped = doc.splitTextToSize(row.value, valueMaxW);
      doc.text(wrapped, valueX, y);
      y += Math.max(1, wrapped.length) * 5.2 + 1.2;
    } else {
      y += 4.5;
    }
  });

  // 7. Tabel Resmi Product SKU (SKU | Bar Code Inner | Bar Code Outer)
  autoTable(doc, {
    startY: y,
    margin: { left: labelX, right: marginR, bottom: 18 },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.8,
      cellPadding: { top: 2.2, right: 3, bottom: 2.2, left: 3 },
      textColor: [17, 24, 39],
      lineColor: [30, 30, 30],
      lineWidth: 0.25,
      valign: "middle",
    },
    headStyles: {
      fillColor: [217, 217, 217],
      textColor: [17, 24, 39],
      fontStyle: "bold",
      halign: "center",
      fontSize: 9,
    },
    head: [["SKU", "Bar Code Inner", "Bar Code Outer"]],
    body:
      skp.selectedSkus.length > 0
        ? skp.selectedSkus.map((s) => [s.itemName, s.barcode || "-", "-"])
        : [["Belum ada SKU dipilih", "-", "-"]],
    columnStyles: {
      0: { halign: "left" },
      1: { cellWidth: 36, halign: "center" },
      2: { cellWidth: 36, halign: "center" },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 24) + 8;

  // Pastikan bagian ketentuan klaim + tanda tangan tidak terpotong di bawah halaman
  const neededFooterBlockH = 92;
  if (y + neededFooterBlockH > pageH - 16) {
    doc.addPage();
    drawHaleonFormalLogo(doc, rightX, 20);
    y = 34;
  }

  // 8. Ketentuan Penagihan & Klaim (sesuai format surat resmi Haleon)
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);

  const claimProgramWord = (skp.programType || "program").toLowerCase();
  const claimIntro = doc.splitTextToSize(
    `Toko akan menagihkan hasil ${claimProgramWord} kepada distributor yang bekerjasama dengan melampirkan :`,
    contentW
  );
  doc.text(claimIntro, marginL, y);
  y += claimIntro.length * 5 + 2;

  const attachments = [
    "1.  SKP yang sudah di tanda tangani",
    "2.  Data sell out selama periode program",
    "3.  Kwitansi",
  ];
  attachments.forEach((line) => {
    doc.text(line, marginL + 8, y);
    y += 5.2;
  });

  y += 2;
  const termsLine1 = doc.splitTextToSize(
    "Claim yang tidak melampirkan dokumen diatas dianggap tidak valid dan tidak akan diproses.",
    contentW
  );
  doc.text(termsLine1, marginL, y);
  y += termsLine1.length * 5 + 0.5;

  const claimDeadlineVal =
    skp.claimDeadlineDays === undefined
      ? 30
      : skp.claimDeadlineDays === null || skp.claimDeadlineDays <= 0
      ? null
      : Math.floor(skp.claimDeadlineDays);
  const termsLine2 = doc.splitTextToSize(
    claimDeadlineVal !== null
      ? `Claim akan ditutup maximum ${claimDeadlineVal} hari setelah program promosi selesai.`
      : "Claim dapat diajukan setelah program promosi selesai (tanpa batas waktu penutupan klaim).",
    contentW
  );
  doc.text(termsLine2, marginL, y);
  y += termsLine2.length * 5 + 5.5;

  doc.text("Terima kasih atas perhatian dan kerjasamanya.", marginL, y);
  y += 9;

  // 9. Kota & Tanggal
  const periodYear =
    (skp.periodStart || "").slice(0, 4) || String(new Date().getFullYear());
  const dateDisplay = skp.tsSignedAt
    ? formatFormalSkpDate(skp.tsSignedAt)
    : `.................................... ${periodYear}`;
  doc.text(`${(skp.city || "SURABAYA").toUpperCase()}, ${dateDisplay}`, marginL, y);

  // 10. Menyetujui & Blok Tanda Tangan (Haleon & Pihak Toko)
  y += 9;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.text("Menyetujui,", pageW / 2, y, { align: "center" });

  const signLineY = y + 24;
  const leftCenterX = marginL + 28;
  const rightCenterX = rightX - 28;

  // Jika TS sudah menandatangani secara digital, tampilkan di atas garis Haleon
  if (skp.tsSignature) {
    doc.setFont("helvetica", "bolditalic");
    doc.setFontSize(10);
    doc.setTextColor(30, 58, 138);
    doc.text(skp.tsSignature, leftCenterX, signLineY - 7, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(skp.ts || "Territory Sales", leftCenterX, signLineY - 2.5, { align: "center" });
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text("( ________________________ )", leftCenterX, signLineY, { align: "center" });
  doc.text("( ________________________ )", rightCenterX, signLineY, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Haleon", leftCenterX, signLineY + 5.5, { align: "center" });
  doc.text("Pihak Toko", rightCenterX, signLineY + 5.5, { align: "center" });

  applyFormalLetterFooter(doc);

  return doc.output("blob");
}

export function downloadSkpPdf(skp: SkpDocument) {
  const blob = generateSkpPdfBlob(skp);
  const safeStore = sanitizeZipSegment(skp.store, "Toko");
  const safeNum = sanitizeZipSegment(skp.skpNumber, "SKP");
  triggerDownload(blob, `${safeNum}_${safeStore}.pdf`);
}

function buildSkpRekapWorkbook(skpList: SkpDocument[]) {
  const rows = skpList.map((d, idx) => ({
    No: idx + 1,
    "Nomor SKP": d.skpNumber,
    "Jenis SKP": d.programType,
    "Nama Toko": d.store,
    Kota: d.city,
    Promo: d.program,
    "Nomor TA": d.taNumber || "-",
    "Periode Mulai": d.periodStart,
    "Periode Selesai": d.periodEnd,
    "Nomor Budget": d.budgetNumber,
    "Nominal Budget": d.budgetAmount,
    TS: d.ts,
    Salesman: d.salesman,
    Status: d.status,
    "Alasan Tidak Jalan": d.notRunningReason || "-",
    "Status Klaim": d.claimStatus,
    "Nominal Klaim": d.claimAmount ?? 0,
    "Daftar SKU": d.selectedSkus.map((s) => s.itemName).join(", "),
  }));
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0 ? rows : [{ Info: "Belum ada dokumen SKP pada periode ini." }]
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap_Program_SKP");
  return wb;
}

function populateSkpZipFolder(root: JSZip, skpList: SkpDocument[]) {
  const wb = buildSkpRekapWorkbook(skpList);
  const xlsxOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  root.file("00_Rekap_Program_SKP.xlsx", xlsxOut);

  skpList.forEach((skp) => {
    const cityFolder = `Area_${sanitizeZipSegment(skp.city, "Umum")}`;
    const typeFolder = sanitizeZipSegment(skp.programType, "Program");
    const safeStore = sanitizeZipSegment(skp.store, "Toko");
    const safeNum = sanitizeZipSegment(skp.skpNumber, "SKP");
    root.file(`${cityFolder}/${typeFolder}/${safeNum}_${safeStore}.pdf`, generateSkpPdfBlob(skp));
  });
}

export async function downloadSkpZip(skpList: SkpDocument[], filterLabel?: string) {
  const zip = new JSZip();
  populateSkpZipFolder(zip, skpList);
  const blob = await zip.generateAsync({ type: "blob" });
  const suffix = filterLabel ? `_${sanitizeZipSegment(filterLabel, "Filter")}` : "";
  triggerDownload(blob, `SKP_Bundle_${new Date().toISOString().slice(0, 7)}${suffix}.zip`);
}

export function exportSkpRekapExcel(skpList: SkpDocument[]) {
  const wb = buildSkpRekapWorkbook(skpList);
  XLSX.writeFile(wb, `Rekap_Program_SKP_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportSkpRekapPdf(skpList: SkpDocument[], cityFilter = "ALL") {
  const doc = new jsPDF({ orientation: "landscape" });
  const hasSpecificCity = Boolean(cityFilter && cityFilter !== "ALL");
  const areaHeaderLabel = hasSpecificCity ? `Area ${cityFilter}` : "Semua Area";

  const jalanCount = skpList.filter((d) => d.status === "Program Jalan").length;
  const tidakJalanCount = skpList.filter((d) => d.status === "Program Tidak Jalan").length;
  const totalBudget = skpList.reduce((s, d) => s + (d.budgetAmount || 0), 0);
  const totalClaim = skpList.reduce((s, d) => s + (d.claimAmount || 0), 0);

  let y = drawPdfKpiStrip(
    doc,
    [
      { label: "Total Dokumen SKP", value: `${skpList.length} SKP`, accent: PDF_THEME.brandBlue },
      { label: "Program Jalan", value: `${jalanCount} Toko`, accent: PDF_THEME.emerald },
      { label: "Tidak Jalan", value: `${tidakJalanCount} Toko`, accent: PDF_THEME.crimson },
      { label: "Total Budget", value: currency.format(totalBudget), accent: PDF_THEME.navy },
      { label: "Total Klaim", value: currency.format(totalClaim), accent: PDF_THEME.amber },
    ],
    PDF_MARGIN.top - 1
  );

  y = drawPdfSectionHeading(doc, "Tabel Monitoring & Rekap Program SKP", y);

  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: y,
    theme: "grid",
    head: [
      ["No SKP", "Toko", "Kota", "Program", "Budget", "TS", "Salesman", "Status", "Klaim", "Nominal Klaim", "Alasan"],
    ],
    body:
      skpList.length > 0
        ? skpList.map((d) => [
            d.skpNumber,
            d.store,
            d.city,
            d.program,
            currency.format(d.budgetAmount),
            d.tsCode || d.ts,
            d.salesman,
            d.status,
            d.claimStatus,
            d.claimAmount ? currency.format(d.claimAmount) : "-",
            d.notRunningReason || "-",
          ])
        : [["-", "Belum ada data SKP", "-", "-", "-", "-", "-", "-", "-", "-", "-"]],
    bodyStyles: {
      ...DEFAULT_TABLE_STYLES.bodyStyles,
      fontSize: 7.4,
    },
    headStyles: {
      ...DEFAULT_TABLE_STYLES.headStyles,
      fontSize: 7.5,
    },
    didParseCell: buildColumnAlignHook({
      0: "left",
      1: "left",
      2: "left",
      3: "left",
      4: "right",
      5: "center",
      6: "left",
      7: "center",
      8: "center",
      9: "right",
      10: "left",
    }),
  });

  applyPdfHeaderFooter(doc, {
    title: "REKAP PROGRAM SKP",
    subtitle: "Monitoring Pelaksanaan & Klaim Toko",
    docCode: `SKP-${new Date().toISOString().slice(0, 10)}`,
    areaLabel: areaHeaderLabel,
  });

  const citySuffix = hasSpecificCity
    ? `_Area_${cityFilter.replace(/[^a-zA-Z0-9]+/g, "_")}`
    : "_Semua_Area";
  doc.save(`Rekap_Program_SKP_${new Date().toISOString().slice(0, 10)}${citySuffix}.pdf`);
}

export function downloadSkpExcelTemplate() {
  const sample = [
    {
      "Nama Toko": "Apotek Sumber Waras",
      Kota: "Surabaya",
      "Jenis Program": "Rafraksi",
      Promo: "Rafraksi Sell Out 5%",
      "Nomor TA": "TA-2026-SBY-09",
      Mekanisme: "Potongan faktur 5% minimal pembelian 10 karton",
      "Periode Mulai": "2026-10-01",
      "Periode Selesai": "2026-10-31",
      "Nomor Budget": "BG-2026-SBY-099",
      "Nominal Budget": 10000000,
      Salesman: "Mochamad Hanif Aziz",
    },
    {
      "Nama Toko": "Apotek Bintang Bali",
      Kota: "Denpasar",
      "Jenis Program": "Visibility",
      Promo: "Visibility Gondola Sensodyne",
      "Nomor TA": "TA-2026-DPS-12",
      Mekanisme: "Sewa rak display depan kasir",
      "Periode Mulai": "2026-10-01",
      "Periode Selesai": "2026-10-31",
      "Nomor Budget": "BG-2026-DPS-045",
      "Nominal Budget": 7500000,
      Salesman: "Ni Made Apri Anggreni",
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Template_Input_SKP");
  XLSX.writeFile(wb, "Template_Upload_SKP_Otomatis.xlsx");
}

function normalizeExcelDateCell(raw: any, fallback: string): string {
  if (raw == null || raw === "") return fallback;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 25000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
        d.getUTCDate()
      ).padStart(2, "0")}`;
    }
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return str || fallback;
}

export async function parseSkpExcelFile(file: File) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);

  return json
    .filter((r) => r["Nama Toko"] || r["store"] || r["nama_toko"])
    .map((r) => {
      const rawType = String(r["Jenis Program"] || r["program_type"] || "Rafraksi");
      const programType: SkpProgramType = rawType.toLowerCase().includes("promo")
        ? "Promo Fund"
        : rawType.toLowerCase().includes("visib")
        ? "Visibility"
        : rawType.toLowerCase().includes("rebate")
        ? "Rebate"
        : "Rafraksi";
      const rawAmount = String(r["Nominal Budget"] ?? r["budget_amount"] ?? 0).replace(/[^\d.-]/g, "");
      return {
        store: String(r["Nama Toko"] || r["store"] || r["nama_toko"] || ""),
        city: String(r["Kota"] || r["city"] || r["kota"] || "Surabaya"),
        programType,
        program: String(r["Promo"] || r["program"] || programType),
        taNumber: String(r["Nomor TA"] || r["ta_number"] || ""),
        mechanism: String(r["Mekanisme"] || r["mechanism"] || ""),
        periodStart: normalizeExcelDateCell(r["Periode Mulai"] ?? r["period_start"], "2026-10-01"),
        periodEnd: normalizeExcelDateCell(r["Periode Selesai"] ?? r["period_end"], "2026-10-31"),
        budgetNumber: String(r["Nomor Budget"] || r["budget_number"] || "BG-2026-NEW"),
        budgetAmount: Number(rawAmount) || 0,
        salesman: String(r["Salesman"] || r["salesman"] || "Mochamad Hanif Aziz"),
      };
    });
}

// =========================================================================
// 4. PROGRAM TRACKER EXCEL & ZIP FOTO (DENGAN LINK FOTO & FOLDER RAPI)
// =========================================================================
function buildProgramTrackerWorkbook(items: ProgramTrackerItem[], includeZipPath = false) {
  const rows = items.map((item, idx) => {
    const photoList = item.photoFiles?.length
      ? item.photoFiles
      : (item.photoKeys?.length ? item.photoKeys : item.photos).map((k, i) => ({
          id: String(i),
          key: k,
          name: item.photos[i] || `Foto_${i + 1}.jpg`,
        }));
    const cityFolder = `Area_${sanitizeZipSegment(item.city, "Umum")}`;
    const storeFolder = sanitizeZipSegment(item.store, "Toko");
    const datePrefix = sanitizeZipSegment(item.reportDate || "Tanggal", "Tgl");
    const ownerFolder = sanitizeZipSegment(item.owner, "PIC");

    const photoLinks = photoList
      .map((p, i) => {
        if (includeZipPath) {
          const safeName = sanitizeZipSegment(p.name, `Foto_${i + 1}.jpg`);
          return `${cityFolder}/${storeFolder}/${datePrefix}_${ownerFolder}/${safeName}`;
        }
        const r2Abs = getR2MediaUrl(p.key, true);
        if (r2Abs) {
          return r2Abs;
        }
        if (p.key && (p.key.startsWith("http://") || p.key.startsWith("https://"))) {
          return p.key;
        }
        return `[${p.name}] (${p.key || "cloud-foto"})`;
      })
      .join(" | ");

    return {
      No: idx + 1,
      "Tanggal Lapor": item.reportDate || "-",
      "Nama Toko": item.store,
      Kota: item.city,
      TS: item.tsName || "-",
      "Jenis Program": item.programType || "-",
      "Nama Program": item.program,
      "Nomor SKP": item.skpNumber || "-",
      Periode: item.period || "-",
      "Budget (Rp)": item.budgetAmount || 0,
      "Pelapor (PIC)": item.owner,
      Role: item.ownerRole || "-",
      "Status Verifikasi": item.verificationStatus || "Menunggu Verifikasi",
      "Diverifikasi Oleh": item.verifiedBy || "-",
      Keterangan: item.notes,
      "Jumlah Foto": photoList.length,
      "Link / Path Foto": photoLinks || "-",
      "Waktu Input": item.lastUpdated,
    };
  });
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0 ? rows : [{ Info: "Belum ada data dokumentasi program pada filter ini." }]
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Program_Tracker");
  return wb;
}

export function exportProgramTrackerExcel(items: ProgramTrackerItem[], filterLabel?: string) {
  const wb = buildProgramTrackerWorkbook(items, false);
  const suffix = filterLabel ? `_${sanitizeZipSegment(filterLabel, "Filter")}` : "";
  XLSX.writeFile(
    wb,
    `Program_Tracker_Dokumentasi_${new Date().toISOString().slice(0, 10)}${suffix}.xlsx`
  );
}

export async function downloadProgramTrackerZip(
  items: ProgramTrackerItem[],
  filterLabel?: string
) {
  const zip = new JSZip();
  const wb = buildProgramTrackerWorkbook(items, true);
  const xlsxOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  zip.file("00_Rekap_Program_Tracker.xlsx", xlsxOut);

  for (const item of items) {
    const cityFolder = `Area_${sanitizeZipSegment(item.city, "Umum")}`;
    const storeFolder = sanitizeZipSegment(item.store, "Toko");
    const datePrefix = sanitizeZipSegment(item.reportDate || "Tanggal", "Tgl");
    const ownerFolder = sanitizeZipSegment(item.owner, "PIC");
    const folderPath = `${cityFolder}/${storeFolder}/${datePrefix}_${ownerFolder}`;

    const photoList = item.photoFiles?.length
      ? item.photoFiles
      : (item.photoKeys || []).map((k, i) => ({
          id: String(i),
          key: k,
          name: item.photos[i] || `Foto_${i + 1}.jpg`,
          dataUrl: undefined as string | undefined,
        }));

    for (let i = 0; i < photoList.length; i += 1) {
      const p = photoList[i];
      const binary = await resolveMediaBinary(p.dataUrl, p.key);
      if (binary) {
        const cleanBase = sanitizeZipSegment(
          (p.name || `Foto_${i + 1}`).replace(/\.[^.]+$/, ""),
          `Foto_${i + 1}`
        );
        zip.file(`${folderPath}/${String(i + 1).padStart(2, "0")}_${cleanBase}.${binary.ext}`, binary.bytes);
      }
    }
  }

  const blob = await zip.generateAsync({ type: "blob" });
  const suffix = filterLabel ? `_${sanitizeZipSegment(filterLabel, "Filter")}` : "";
  triggerDownload(
    blob,
    `Program_Tracker_Foto_${new Date().toISOString().slice(0, 10)}${suffix}.zip`
  );
}

// =========================================================================
// 5. REPORT EXPENSES GFF BLESSCOM (EXCEL, PDF PER ORANG + FOTO, ZIP FC)
// =========================================================================
export function buildExpensesWorkbook(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string,
  fcName = "SITI FIRDAUS",
  areaCoverage = "EAST JAVA BALI NUSRA"
) {
  let running = cashAdvance;
  const rowsData: any[][] = [
    ["", "PROJECT EXPENSES REPORT GFF BLESSCOM"],
    [],
    ["", "NAME", "", fcName],
    ["", "AREA COVERAGE", "", areaCoverage],
    ["", "PERIODE", "", periodLabel],
    [],
    ["NO.", "DESCRIPTION", "POSISI", "AREA", "CLAIM AN.", "CASH ADVANCE", "NOMINAL CLAIM", "BALANCE", "STATUS"],
  ];

  let totalClaim = 0;
  claims.forEach((c, idx) => {
    const isCounted = c.status !== "Rejected";
    if (isCounted) {
      running -= c.amount;
      totalClaim += c.amount;
    }
    rowsData.push([
      idx + 1,
      c.type.toUpperCase(),
      c.position,
      c.area,
      c.employee,
      idx === 0 ? cashAdvance : "",
      c.amount,
      running,
      c.status,
    ]);
  });

  rowsData.push([]);
  rowsData.push(["", "TOTAL CLAIM", "", "", "", cashAdvance, totalClaim, cashAdvance - totalClaim, ""]);
  rowsData.push([]);
  rowsData.push(["PREPARED by", "", "", "APPROVED by", "", "APPROVED by"]);
  rowsData.push([]);
  rowsData.push([fcName, "", "", "BAYU MAKI", "", "TRADE MARKETING"]);
  rowsData.push(["FIELD COORDINATOR", "", "", "NAM", "", "MANAGEMENT"]);

  const ws = XLSX.utils.aoa_to_sheet(rowsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "PROJECT_EXPENSES");
  return wb;
}

export function exportExpensesExcel(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const wb = buildExpensesWorkbook(claims, cashAdvance, periodLabel);
  XLSX.writeFile(wb, `Project_Expenses_GFF_Blesscom_${periodLabel.replace(/\s+/g, "_")}.xlsx`);
}

export async function generatePersonalExpensePdfBlob(
  employeeName: string,
  claims: ExpenseClaim[],
  periodLabel: string
): Promise<Blob> {
  const doc = new jsPDF();
  const userClaims = claims.filter(
    (c) => c.employee.toLowerCase() === employeeName.toLowerCase()
  );
  const total = userClaims
    .filter((c) => c.status !== "Rejected")
    .reduce((s, c) => s + c.amount, 0);

  let y = drawPdfKpiStrip(
    doc,
    [
      { label: "Nama Manpower", value: employeeName, accent: PDF_THEME.brandBlue },
      { label: "Periode Klaim", value: periodLabel, accent: PDF_THEME.skyAccent },
      { label: "Jumlah Transaksi", value: `${userClaims.length} Nota`, accent: PDF_THEME.navy },
      { label: "Total Klaim Valid", value: currency.format(total), accent: PDF_THEME.emerald },
    ],
    PDF_MARGIN.top - 1
  );

  y = drawPdfSectionHeading(doc, "Rincian Transaksi Klaim Expenses", y);

  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: y,
    theme: "grid",
    head: [["No", "Tanggal", "Jenis", "Nominal", "Status", "Catatan / Bukti"]],
    body:
      userClaims.length > 0
        ? userClaims.map((c, idx) => [
            idx + 1,
            c.date,
            c.type,
            currency.format(c.amount),
            c.status,
            pdfSafeText(c.notes || c.receiptName || c.receiptPhoto || "-"),
          ])
        : [["-", "-", "-", "Rp 0", "-", "Belum ada klaim pada periode ini"]],
    foot: [["", "TOTAL KLAIM VALID", "", currency.format(total), "", `${userClaims.length} transaksi`]],
    columnStyles: {
      0: { cellWidth: 12 },
      1: { cellWidth: 24 },
      2: { cellWidth: 20 },
      3: { cellWidth: 32, fontStyle: "bold" },
      4: { cellWidth: 24 },
    },
    didParseCell: buildColumnAlignHook({
      0: "center",
      1: "center",
      2: "center",
      3: "right",
      4: "center",
      5: "left",
    }),
  });

  // Lampirkan gambar nota asli dari IndexedDB jika tersedia
  let cursorY = ((doc as any).lastAutoTable?.finalY || 100) + 10;
  let hasReceiptImage = false;
  for (let i = 0; i < userClaims.length; i++) {
    const c = userClaims[i];
    const key = c.receiptKey || c.receiptPhoto;
    const dataUrl = await fetchMediaAsDataUrl(key);
    if (dataUrl && dataUrl.startsWith("data:image/")) {
      if (!hasReceiptImage) {
        if (cursorY > 215) {
          doc.addPage();
          cursorY = PDF_MARGIN.top + 2;
        }
        cursorY = drawPdfSectionHeading(doc, "Lampiran Foto Bukti Nota Fisik", cursorY);
        hasReceiptImage = true;
      }
      if (cursorY > 215) {
        doc.addPage();
        cursorY = PDF_MARGIN.top + 2;
      }
      doc.setFillColor(...PDF_THEME.white);
      doc.setDrawColor(...PDF_THEME.border);
      doc.setLineWidth(0.25);
      doc.rect(14, cursorY, 182, 64, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(...PDF_THEME.ink);
      doc.text(
        `Nota #${i + 1} - ${c.type} (${c.date})  |  ${currency.format(c.amount)}`,
        18,
        cursorY + 6
      );
      try {
        const format = dataUrl.includes("image/png") ? "PNG" : "JPEG";
        doc.addImage(dataUrl, format, 18, cursorY + 9, 76, 50);
      } catch {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(...PDF_THEME.slateMuted);
        doc.text("[Gambar nota tersimpan]", 18, cursorY + 18);
      }
      cursorY += 68;
    }
  }

  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Prepared By (FC)",
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
      },
      {
        header: "Approved By",
        name: "Bayu Maki",
        roleLabel: "National Account Manager",
      },
      {
        header: "Approved By",
        name: "Trade Marketing",
        roleLabel: "Management",
      },
    ],
    cursorY + 4
  );

  const empArea = userClaims.find((c) => c.area)?.area;
  applyPdfHeaderFooter(doc, {
    title: "KOMPILASI NOTA EXPENSES",
    subtitle: `${employeeName} • ${periodLabel}`,
    docCode: `EXP-${periodLabel.replace(/\s+/g, "-")}`,
    areaLabel: empArea ? `Area ${empArea}` : "Semua Area",
  });

  return doc.output("blob");
}

export async function downloadPersonalExpensePdf(
  employeeName: string,
  claims: ExpenseClaim[],
  periodLabel: string
) {
  const blob = await generatePersonalExpensePdfBlob(employeeName, claims, periodLabel);
  const safeName = employeeName.replace(/[^a-zA-Z0-9]+/g, "_");
  triggerDownload(blob, `Kompilasi_Expenses_${safeName}_${periodLabel.replace(/\s+/g, "_")}.pdf`);
}

async function populateExpensesZipFolder(
  root: JSZip,
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const wb = buildExpensesWorkbook(claims, cashAdvance, periodLabel);
  const xlsxOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const safePeriod = sanitizeZipSegment(periodLabel, "Periode");
  root.file(`00_Project_Expenses_GFF_Blesscom_${safePeriod}.xlsx`, xlsxOut);

  const uniqueEmployees = Array.from(
    new Set(claims.filter((c) => c.amount > 0).map((c) => c.employee))
  );
  for (const emp of uniqueEmployees) {
    const empClaims = claims.filter(
      (c) => c.employee.toLowerCase() === emp.toLowerCase() && c.amount > 0
    );
    const empRole = empClaims[0]?.role || "MD";
    const groupFolder = empRole === "Salesman" ? "02_Salesman" : "01_Manpower_FC_MD_MDPS";
    const safeEmp = sanitizeZipSegment(emp, "Manpower");
    const personPath = `${groupFolder}/${sanitizeZipSegment(empRole, "Staff")}_${safeEmp}`;

    const pdfBlob = await generatePersonalExpensePdfBlob(emp, claims, periodLabel);
    root.file(`${personPath}/Kompilasi_Expenses_${safeEmp}.pdf`, pdfBlob);

    for (let i = 0; i < empClaims.length; i++) {
      const c = empClaims[i];
      const receiptBinary = await resolveMediaBinary(undefined, c.receiptKey || c.receiptPhoto);
      if (receiptBinary) {
        const idxStr = String(i + 1).padStart(2, "0");
        const safeDate = sanitizeZipSegment(c.date, "Tgl");
        const safeType = sanitizeZipSegment(c.type, "Nota");
        root.file(
          `${personPath}/Lampiran_Nota/Nota_${idxStr}_${safeDate}_${safeType}.${receiptBinary.ext}`,
          receiptBinary.bytes
        );
      }
    }
  }
}

export async function downloadExpensesFcZip(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const zip = new JSZip();
  await populateExpensesZipFolder(zip, claims, cashAdvance, periodLabel);
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `Rekap_Expenses_FC_${sanitizeZipSegment(periodLabel, "Periode")}.zip`);
}

export interface MonthlyBundleZipPayload {
  records: MonthlyAttendanceRecord[];
  monthLabel: string;
  year: number;
  areaFilter?: string;
  attendanceDetails?: MonthlyAttendancePdfDetails;
  leaves: LeaveRequest[];
  skps: SkpDocument[];
  expenses: ExpenseClaim[];
  cashAdvance: number;
  periodKey: string;
}

export async function downloadAllMonthlyReportsZip(payload: MonthlyBundleZipPayload) {
  const zip = new JSZip();
  const areaFilter = payload.areaFilter || "ALL";
  const areaSuffix =
    areaFilter !== "ALL" ? `_Area_${sanitizeZipSegment(areaFilter)}` : "_Semua_Area";

  // 01. Absensi Bulanan (Excel + PDF terpisah Manpower vs Salesman)
  const attFolder = zip.folder("01_Absensi_Bulanan");
  if (attFolder) {
    const attWb = buildMonthlyAttendanceWorkbook(
      payload.records,
      payload.monthLabel,
      payload.year,
      areaFilter
    );
    const attXlsx = XLSX.write(attWb, { bookType: "xlsx", type: "array" });
    attFolder.file(
      `Attendance_Rekap_${payload.monthLabel}_${payload.year}${areaSuffix}.xlsx`,
      attXlsx
    );
    const attPdfDoc = buildMonthlyAttendancePdfDoc(
      payload.records,
      payload.monthLabel,
      payload.year,
      areaFilter,
      payload.attendanceDetails
    );
    attFolder.file(
      `Attendance_Rekap_${payload.monthLabel}_${payload.year}${areaSuffix}.pdf`,
      attPdfDoc.output("blob")
    );
  }

  // 02. Dokumen Cuti, SKD, Tukar Off, Adjustment & Pembatalan (berfolder per kategori & nama)
  const leaveFolder = zip.folder("02_Dokumen_Cuti_dan_SKD");
  if (leaveFolder) {
    await populateDocumentsZipFolder(leaveFolder, payload.leaves);
  }

  // 03. Kumpulan PDF SKP Otomatis (berfolder per area/kota & jenis program)
  const skpFolder = zip.folder("03_Dokumen_SKP");
  if (skpFolder) {
    populateSkpZipFolder(skpFolder, payload.skps);
  }

  // 04. Report Expenses GFF Blesscom (berfolder Manpower vs Salesman + lampiran nota)
  const expFolder = zip.folder("04_Report_Expenses");
  if (expFolder) {
    await populateExpensesZipFolder(
      expFolder,
      payload.expenses,
      payload.cashAdvance,
      `${payload.monthLabel}_${payload.year}`
    );
  }

  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(
    blob,
    `Paket_Report_Bulanan_${sanitizeZipSegment(payload.monthLabel)}_${payload.year}.zip`
  );
}

// =========================================================================
// 6. VIOLATIONS & SELL OUT & REPORT PER ORANG
// =========================================================================
export function exportViolationsExcel(items: ViolationRecord[]) {
  const rows = items.map((v, idx) => ({
    No: idx + 1,
    ID: v.id,
    Nama: v.employee,
    Role: v.role,
    Area: v.area,
    Tanggal: v.date,
    Kategori: v.category,
    Tingkat: v.severity,
    Deskripsi: v.description,
    Bukti: v.evidenceName || v.evidence || "-",
    DicatatOleh: v.recordedBy || "FC",
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap_Pelanggaran");
  XLSX.writeFile(wb, `Rekap_Pelanggaran_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportViolationsPdf(items: ViolationRecord[]) {
  const doc = new jsPDF();

  const ringan = items.filter((v) => v.severity === "Ringan").length;
  const sedang = items.filter((v) => v.severity === "Sedang").length;
  const berat = items.filter((v) => v.severity === "Berat").length;

  let y = drawPdfKpiStrip(
    doc,
    [
      { label: "Total Catatan", value: `${items.length} Kasus`, accent: PDF_THEME.brandBlue },
      { label: "Tingkat Ringan", value: `${ringan} Kasus`, accent: PDF_THEME.skyAccent },
      { label: "Tingkat Sedang", value: `${sedang} Kasus`, accent: PDF_THEME.amber },
      { label: "Tingkat Berat", value: `${berat} Kasus`, accent: PDF_THEME.crimson },
    ],
    PDF_MARGIN.top - 1
  );

  y = drawPdfSectionHeading(doc, "Daftar Catatan Pelanggaran Kedisiplinan", y);

  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: y,
    theme: "grid",
    head: [["ID", "Manpower", "Role", "Tanggal", "Kategori", "Tingkat", "Deskripsi"]],
    body:
      items.length > 0
        ? items.map((v) => [
            v.id,
            v.employee,
            v.role,
            v.date,
            v.category,
            v.severity,
            v.description,
          ])
        : [["-", "Tidak ada catatan pelanggaran", "-", "-", "-", "-", "-"]],
    bodyStyles: {
      ...DEFAULT_TABLE_STYLES.bodyStyles,
      fontSize: 7.8,
    },
    didParseCell: buildColumnAlignHook({
      0: "center",
      1: "left",
      2: "center",
      3: "center",
      4: "center",
      5: "center",
      6: "left",
    }),
  });

  const afterY = ((doc as any).lastAutoTable?.finalY || 120) + 10;
  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Dicatat Oleh (FC)",
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
      },
      {
        header: "Mengetahui (Management)",
        name: "Head Office / HR",
        roleLabel: "GFF Blesscom",
      },
    ],
    afterY
  );

  const distinctVioAreas = Array.from(new Set(items.map((v) => v.area).filter(Boolean)));
  applyPdfHeaderFooter(doc, {
    title: "REKAP PELANGGARAN MANPOWER",
    subtitle: "Compliance & Kedisiplinan Lapangan",
    docCode: `VIO-${new Date().toISOString().slice(0, 10)}`,
    areaLabel: distinctVioAreas.length === 1 ? `Area ${distinctVioAreas[0]}` : "Semua Area",
  });

  doc.save(`Rekap_Pelanggaran_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export interface PersonalDailyCell {
  day: number;
  iso: string;
  code: "1" | "OFF" | "C" | "SKD" | "i" | "L" | "-";
  timing: "past" | "today" | "future";
  label: string;
}

export interface PersonalSummaryExport {
  employeeName: string;
  userCode: string;
  role: string;
  area: string;
  periodLabel: string;
  attendanceCount: number;
  hkTotal: number;
  targetWorkdaysMonth?: number;
  targetWorkdaysElapsed?: number;
  missingWorkdaysElapsed?: number;
  remainingWorkdaysMonth?: number;
  holidayMonthCount?: number;
  cutiMonthCount?: number;
  skdMonthCount?: number;
  offMonthCount?: number;
  dailyBreakdown?: PersonalDailyCell[];
  monthlyAttendanceLogs?: LiveAttendanceItem[];
  leaveRemaining: number;
  leaveUsed: number;
  leaves: LeaveRequest[];
  skps: SkpDocument[];
  expenses: ExpenseClaim[];
  violations: ViolationRecord[];
}

export function exportPersonalReportPdf(summary: PersonalSummaryExport) {
  const doc = new jsPDF();
  const pageHeight = doc.internal.pageSize.getHeight();
  const totalExpenses = summary.expenses.reduce((s, e) => s + e.amount, 0);
  const cutiM = summary.cutiMonthCount ?? 0;
  const skdM = summary.skdMonthCount ?? 0;
  const offM = summary.offMonthCount ?? 0;
  const holM = summary.holidayMonthCount ?? 0;
  const targetMonth = summary.targetWorkdaysMonth ?? 0;
  const targetElapsed = summary.targetWorkdaysElapsed ?? 0;
  const missingElapsed = summary.missingWorkdaysElapsed ?? 0;
  const remainingMonth = summary.remainingWorkdaysMonth ?? 0;
  const dailyBreakdown = summary.dailyBreakdown || [];
  const monthlyLogs = summary.monthlyAttendanceLogs || [];

  const skpJalan = summary.skps.filter((s) => s.status === "Program Jalan").length;
  const skpTidakJalan = summary.skps.filter((s) => s.status === "Program Tidak Jalan").length;
  const skpClaimed = summary.skps.filter((s) => s.claimStatus === "Sudah").length;

  const hkKpiText =
    targetMonth > 0 ? `${summary.hkTotal} / ${targetMonth} HK` : `${summary.hkTotal} HK`;

  let cursorY = drawPdfKpiStrip(
    doc,
    [
      { label: "Realisasi HK", value: hkKpiText, accent: PDF_THEME.emerald },
      { label: "Sisa Saldo Cuti", value: `${summary.leaveRemaining} Hari`, accent: PDF_THEME.brandBlue },
      { label: "Program SKP", value: `${summary.skps.length} SKP`, accent: PDF_THEME.skyAccent },
      { label: "Total Expenses", value: currency.format(totalExpenses), accent: PDF_THEME.amber },
    ],
    PDF_MARGIN.top - 1
  );

  const ensurePersonalSpace = (minHeight: number) => {
    if (cursorY + minHeight > pageHeight - 20) {
      doc.addPage();
      cursorY = PDF_MARGIN.top;
    }
  };

  cursorY = drawPdfSectionHeading(doc, "1. Profil & Ringkasan Kinerja Personal", cursorY);

  const targetSummaryText =
    targetMonth > 0
      ? `${summary.hkTotal} dari ${targetMonth} hari kerja sebulan (Target s/d kemarin: ${targetElapsed} HK | Hari ini & mendatang belum dihitung)`
      : `${summary.hkTotal} hari kerja (termasuk Check-in, Adjustment & Tukar Off)`;

  const rincianKehadiranText =
    targetMonth > 0
      ? `HK: ${summary.hkTotal} hr  |  Belum Absen (s/d kemarin): ${missingElapsed} hr  |  Cuti: ${cutiM} hr  |  SKD: ${skdM} hr  |  OFF: ${offM} hr  |  Libur: ${holM} hr  |  Sisa HK: ${remainingMonth} hr`
      : `HK: ${summary.hkTotal} hr  |  Cuti: ${cutiM} hr  |  SKD: ${skdM} hr  |  OFF: ${offM} hr`;

  const skpSummaryText =
    summary.skps.length > 0
      ? `${summary.skps.length} SKP (Jalan: ${skpJalan} | Tidak Jalan: ${skpTidakJalan} | Klaim Sudah: ${skpClaimed})`
      : "0 SKP";

  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: cursorY,
    theme: "grid",
    head: [["Atribut Laporan", "Nilai / Keterangan"]],
    body: [
      ["Nama Lengkap", `${pdfSafeText(summary.employeeName)} (${pdfSafeText(summary.userCode)})`],
      ["Role & Area", `${pdfSafeText(summary.role)} | ${pdfSafeText(summary.area)}`],
      ["Periode Laporan", pdfSafeText(summary.periodLabel)],
      ["Realisasi vs Target HK", targetSummaryText],
      ["Rincian Kehadiran Bulan Ini", rincianKehadiranText],
      ["Sisa Saldo Cuti Tahunan", `${summary.leaveRemaining} hari (Terpakai tahun ini: ${summary.leaveUsed} hari)`],
      ["Pengajuan Cuti / SKD / Off / Adj", `${summary.leaves.length} dokumen`],
      ["Status Program SKP", skpSummaryText],
      ["Total Klaim Expenses", currency.format(totalExpenses)],
      ["Catatan Pelanggaran", `${summary.violations.length} catatan`],
    ],
    columnStyles: {
      0: {
        cellWidth: 62,
        fontStyle: "bold",
        fillColor: PDF_THEME.bgLabel,
        textColor: PDF_THEME.navy,
      },
      1: {
        fillColor: PDF_THEME.white,
        textColor: PDF_THEME.slateDark,
      },
    },
    alternateRowStyles: {},
  });

  cursorY = ((doc as any).lastAutoTable?.finalY || 118) + 8;
  let secNo = 2;

  // ---- SECTION: REKAP ABSENSI HARIAN PERSONAL (1 - 31) ----
  if (dailyBreakdown.length > 0) {
    ensurePersonalSpace(44);
    cursorY = drawPdfSectionHeading(
      doc,
      `${secNo++}. Rekap Absensi Harian Personal (${summary.periodLabel})`,
      cursorY
    );

    const firstHalf = dailyBreakdown.slice(0, 16);
    const secondHalf = dailyBreakdown.slice(16);

    const formatCellCode = (c: PersonalDailyCell) => {
      if (c.code !== "-") return c.code;
      if (c.timing === "past") return "!";
      return "-";
    };

    const renderHalfMatrix = (slice: PersonalDailyCell[]) => {
      if (slice.length === 0) return;
      const headRow = slice.map((c) => (c.timing === "today" ? `${c.day}*` : String(c.day)));
      const bodyRow = slice.map((c) => formatCellCode(c));

      autoTable(doc, {
        ...DEFAULT_TABLE_STYLES,
        startY: cursorY,
        theme: "grid",
        head: [headRow],
        body: [bodyRow],
        headStyles: {
          ...DEFAULT_TABLE_STYLES.headStyles,
          fontSize: 7.2,
          halign: "center",
          cellPadding: { top: 2.2, right: 1, bottom: 2.2, left: 1 },
        },
        bodyStyles: {
          ...DEFAULT_TABLE_STYLES.bodyStyles,
          fontSize: 7.2,
          halign: "center",
          cellPadding: { top: 2.4, right: 1, bottom: 2.4, left: 1 },
        },
        didParseCell: (data) => {
          data.cell.styles.halign = "center";
          const cellMeta = slice[data.column.index];
          if (!cellMeta) return;
          if (data.section === "head" && cellMeta.timing === "today") {
            data.cell.styles.fillColor = [29, 78, 216];
            data.cell.styles.textColor = [255, 255, 255];
          }
          if (data.section === "body") {
            const val = String(data.cell.raw ?? "");
            if (val === "1") {
              data.cell.styles.fillColor = [236, 253, 245];
              data.cell.styles.textColor = [5, 122, 85];
              data.cell.styles.fontStyle = "bold";
            } else if (val === "C") {
              data.cell.styles.fillColor = [219, 234, 254];
              data.cell.styles.textColor = [29, 78, 216];
              data.cell.styles.fontStyle = "bold";
            } else if (val === "SKD") {
              data.cell.styles.fillColor = [254, 243, 199];
              data.cell.styles.textColor = [180, 83, 9];
              data.cell.styles.fontStyle = "bold";
            } else if (val === "L") {
              data.cell.styles.fillColor = [254, 226, 226];
              data.cell.styles.textColor = [185, 28, 28];
              data.cell.styles.fontStyle = "bold";
            } else if (val === "OFF") {
              data.cell.styles.fillColor = [241, 245, 249];
              data.cell.styles.textColor = [100, 116, 139];
              data.cell.styles.fontSize = 6.2;
            } else if (val === "!") {
              data.cell.styles.fillColor = [255, 241, 242];
              data.cell.styles.textColor = [190, 18, 60];
              data.cell.styles.fontStyle = "bold";
            } else {
              data.cell.styles.textColor = [148, 163, 184];
            }
          }
        },
      });
      cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 14) + 2.5;
    };

    renderHalfMatrix(firstHalf);
    renderHalfMatrix(secondHalf);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.1);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(
      "Keterangan: 1 = Hadir (HK)  |  C = Cuti  |  SKD = Sakit  |  OFF = Libur Mingguan  |  L = Hari Libur  |  ! = Belum Absen (s/d kemarin)  |  - = Hari ini (*) / Belum berjalan",
      14,
      cursorY + 2
    );
    cursorY += 8;
  }

  // ---- SECTION: LOG CHECK-IN BULAN INI ----
  if (monthlyLogs.length > 0) {
    ensurePersonalSpace(34);
    cursorY = drawPdfSectionHeading(
      doc,
      `${secNo++}. Riwayat Log Presensi Check-In (${summary.periodLabel})`,
      cursorY
    );
    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["Tanggal", "Jam Check-In", "Status", "Catatan"]],
      body: monthlyLogs.map((l) => [
        pdfSafeText(l.workDate || "-"),
        `${pdfSafeText(l.checkInFull || l.checkIn)} WIB`,
        pdfSafeText(l.status),
        pdfSafeText(l.note || "-"),
      ]),
      columnStyles: {
        0: { cellWidth: 26 },
        1: { cellWidth: 28, fontStyle: "bold" },
        2: { cellWidth: 24, fontStyle: "bold" },
      },
      didParseCell: buildColumnAlignHook({
        0: "center",
        1: "center",
        2: "center",
        3: "left",
      }),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 25) + 8;
  }

  // ---- SECTION: RIWAYAT CUTI, SKD, TUKAR OFF & ADJUSTMENT ----
  ensurePersonalSpace(34);
  cursorY = drawPdfSectionHeading(
    doc,
    `${secNo++}. Riwayat Cuti, SKD, Tukar Off & Adjustment`,
    cursorY
  );
  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: cursorY,
    theme: "grid",
    head: [["ID", "Jenis", "Tanggal", "Durasi", "Status"]],
    body: summary.leaves.length
      ? summary.leaves.map((l) => [l.id, l.typeLabel, pdfSafeText(l.dates), `${l.days} hr`, l.status])
      : [["-", "Tidak ada pengajuan", "-", "-", "-"]],
    didParseCell: buildColumnAlignHook({
      0: "center",
      1: "left",
      2: "center",
      3: "center",
      4: "center",
    }),
  });

  // ---- SECTION: STATUS PROGRAM SKP (JALAN / TIDAK JALAN, ALASAN & KLAIM) ----
  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 8;
  ensurePersonalSpace(34);
  cursorY = drawPdfSectionHeading(
    doc,
    `${secNo++}. Status Program SKP (Jalan / Tidak Jalan, Alasan & Klaim)`,
    cursorY
  );
  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: cursorY,
    theme: "grid",
    head: [["No SKP", "Toko & Program", "Status Program", "Alasan Tidak Jalan", "Klaim"]],
    body: summary.skps.length
      ? summary.skps.map((s) => [
          pdfSafeText(s.skpNumber),
          pdfSafeText(`${s.store} (${s.city}) - ${s.program}`),
          pdfSafeText(s.status),
          pdfSafeText(s.notRunningReason || "-"),
          s.claimStatus === "Sudah"
            ? `Sudah (${currency.format(s.claimAmount || 0)})`
            : "Belum",
        ])
      : [["-", "Belum ada program SKP terkait", "-", "-", "-"]],
    bodyStyles: {
      ...DEFAULT_TABLE_STYLES.bodyStyles,
      fontSize: 7.6,
    },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: "bold" },
      2: { cellWidth: 30 },
      4: { cellWidth: 30 },
    },
    didParseCell: buildColumnAlignHook({
      0: "left",
      1: "left",
      2: "center",
      3: "left",
      4: "center",
    }),
  });

  // ---- SECTION: RIWAYAT KLAIM EXPENSES ----
  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 8;
  ensurePersonalSpace(34);
  cursorY = drawPdfSectionHeading(doc, `${secNo++}. Riwayat Klaim Expenses`, cursorY);
  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: cursorY,
    theme: "grid",
    head: [["ID", "Tanggal", "Kategori", "Nominal", "Status"]],
    body: summary.expenses.length
      ? summary.expenses.map((e) => [e.id, e.date, e.type, currency.format(e.amount), e.status])
      : [["-", "Belum ada klaim", "-", "-", "-"]],
    didParseCell: buildColumnAlignHook({
      0: "center",
      1: "center",
      2: "center",
      3: "right",
      4: "center",
    }),
  });

  // ---- SECTION: CATATAN PELANGGARAN (JIKA ADA) ----
  if (summary.violations.length > 0) {
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 8;
    ensurePersonalSpace(34);
    cursorY = drawPdfSectionHeading(doc, `${secNo++}. Catatan Pelanggaran`, cursorY);
    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["ID", "Tanggal", "Kategori", "Tingkat", "Deskripsi"]],
      body: summary.violations.map((v) => [
        pdfSafeText(v.id),
        pdfSafeText(v.date),
        pdfSafeText(v.category),
        pdfSafeText(v.severity),
        pdfSafeText(v.description),
      ]),
      didParseCell: buildColumnAlignHook({
        0: "center",
        1: "center",
        2: "center",
        3: "center",
        4: "left",
      }),
    });
  }

  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 10;
  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Manpower Bersangkutan",
        name: summary.employeeName,
        roleLabel: summary.role,
      },
      {
        header: "Disahkan Oleh (FC)",
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
      },
    ],
    cursorY
  );

  applyPdfHeaderFooter(doc, {
    title: "LAPORAN PERSONAL MANPOWER",
    subtitle: `${summary.employeeName} | ${summary.periodLabel}`,
    docCode: summary.userCode,
    areaLabel: summary.area ? `Area ${summary.area}` : "Semua Area",
  });

  const safeName = sanitizeZipSegment(summary.employeeName, "User");
  const safePeriod = sanitizeZipSegment(summary.periodLabel, new Date().toISOString().slice(0, 7));
  doc.save(`Report_Personal_${safeName}_${safePeriod}.pdf`);
}

export function exportPersonalReportExcel(summary: PersonalSummaryExport) {
  const wb = XLSX.utils.book_new();
  const skpJalan = summary.skps.filter((s) => s.status === "Program Jalan").length;
  const skpTidakJalan = summary.skps.filter((s) => s.status === "Program Tidak Jalan").length;

  const wsSummary = XLSX.utils.json_to_sheet([
    {
      Nama: summary.employeeName,
      Kode: summary.userCode,
      Role: summary.role,
      Area: summary.area,
      Periode: summary.periodLabel,
      "Realisasi HK": summary.hkTotal,
      "Target HK Sebulan": summary.targetWorkdaysMonth ?? 0,
      "Target HK s/d Kemarin": summary.targetWorkdaysElapsed ?? 0,
      "Belum Absen (s/d Kemarin)": summary.missingWorkdaysElapsed ?? 0,
      "Sisa HK (Hari Ini & Mendatang)": summary.remainingWorkdaysMonth ?? 0,
      "Cuti Bulan Ini (Hr)": summary.cutiMonthCount ?? 0,
      "SKD Bulan Ini (Hr)": summary.skdMonthCount ?? 0,
      "OFF Bulan Ini (Hr)": summary.offMonthCount ?? 0,
      "Libur Nasional/Area (Hr)": summary.holidayMonthCount ?? 0,
      "Sisa Saldo Cuti Tahunan": summary.leaveRemaining,
      "Total Pengajuan Izin": summary.leaves.length,
      "Total SKP": summary.skps.length,
      "SKP Jalan": skpJalan,
      "SKP Tidak Jalan": skpTidakJalan,
      "Total Klaim Expenses": summary.expenses.reduce((s, e) => s + e.amount, 0),
      "Catatan Pelanggaran": summary.violations.length,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Ringkasan_Personal");

  if (summary.dailyBreakdown && summary.dailyBreakdown.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        summary.dailyBreakdown.map((d) => ({
          Tanggal: d.iso,
          Kode: d.code === "-" && d.timing === "past" ? "Belum Absen" : d.code,
          Keterangan: d.label,
          Status_Waktu:
            d.timing === "past"
              ? "Sudah Lewat"
              : d.timing === "today"
              ? "Hari Ini (Belum Dihitung Alpa)"
              : "Belum Berjalan",
        }))
      ),
      "Absensi_Harian"
    );
  }

  if (summary.monthlyAttendanceLogs && summary.monthlyAttendanceLogs.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        summary.monthlyAttendanceLogs.map((l) => ({
          Tanggal: l.workDate || "-",
          "Jam Check-In": `${l.checkInFull || l.checkIn} WIB`,
          Status: l.status,
          Area: l.area,
          Catatan: l.note || "-",
        }))
      ),
      "Log_Presensi"
    );
  }

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.skps.length > 0
        ? summary.skps.map((s) => ({
            "No SKP": s.skpNumber,
            Toko: s.store,
            Kota: s.city,
            Program: s.program,
            Periode: `${s.periodStart} s/d ${s.periodEnd}`,
            "Status Program": s.status,
            "Alasan Tidak Jalan": s.notRunningReason || "-",
            "Status Klaim": s.claimStatus,
            "Nominal Klaim": s.claimAmount ?? 0,
          }))
        : [{ Info: "Belum ada program SKP terkait." }]
    ),
    "Program_SKP"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.leaves.map((l) => ({
        ID: l.id,
        Jenis: l.typeLabel,
        Tanggal: l.dates,
        Durasi: l.days,
        Alasan: l.reason,
        Status: l.status,
      }))
    ),
    "Cuti_SKD"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.expenses.map((e) => ({
        ID: e.id,
        Tanggal: e.date,
        Kategori: e.type,
        Nominal: e.amount,
        Status: e.status,
      }))
    ),
    "Klaim_Expenses"
  );
  const safeName = sanitizeZipSegment(summary.employeeName, "User");
  const safePeriod = sanitizeZipSegment(summary.periodLabel, new Date().toISOString().slice(0, 7));
  XLSX.writeFile(wb, `Report_Personal_${safeName}_${safePeriod}.xlsx`);
}

export async function parseSellOutExcelFile(
  file: File,
  uploadedBy: string
): Promise<Omit<SellOutRecord, "id" | "createdAt">[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);

  return json
    .filter((r) => r["Nama Toko"] || r["Store"] || r["store_name"] || r["Item Name"] || r["item_name"])
    .map((r) => ({
      periodKey: String(r["Periode"] || r["period"] || "2026-09"),
      area: String(r["Area"] || r["Kota"] || r["area"] || "Surabaya"),
      storeName: String(r["Nama Toko"] || r["Store"] || r["store_name"] || "Toko"),
      barcode: String(r["Barcode"] || r["barcode"] || ""),
      itemName: String(r["Item Name"] || r["Produk"] || r["item_name"] || "Produk"),
      qty: Number(r["Qty"] || r["qty"] || 0),
      valueAmount: Number(r["Value"] || r["Nominal"] || r["value_amount"] || 0),
      uploadedBy,
      sourceFile: file.name,
    }));
}

export function exportSellOutExcel(records: SellOutRecord[]) {
  const rows = records.map((r, idx) => ({
    No: idx + 1,
    Periode: r.periodKey,
    Area: r.area,
    "Nama Toko": r.storeName,
    Barcode: r.barcode,
    "Kode SKU": r.skuId || "-",
    "Item Name": r.itemName,
    Qty: r.qty,
    "Value (Rp)": r.valueAmount,
    "Diupload Oleh": r.uploadedBy,
    "File Sumber": r.sourceFile || "-",
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Compiled_Sell_Out");
  XLSX.writeFile(wb, `Compiled_Sell_Out_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
