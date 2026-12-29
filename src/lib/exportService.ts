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
import {
  findUserSignatureDataUrl,
  getLetterheadConfigSync,
} from "./orgConfigService";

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

const PDF_MARGIN = { top: 37, bottom: 20, left: 14, right: 14 };

function addImageFitted(
  doc: jsPDF,
  dataUrl: string,
  boxX: number,
  boxY: number,
  maxW: number,
  maxH: number,
  align: "left" | "center" | "right" = "center"
): { w: number; h: number } | null {
  try {
    const props = doc.getImageProperties(dataUrl);
    const natW = props?.width || maxW;
    const natH = props?.height || maxH;
    const ratio = Math.min(maxW / natW, maxH / natH);
    const w = Math.max(1, natW * ratio);
    const h = Math.max(1, natH * ratio);
    const drawX =
      align === "left"
        ? boxX
        : align === "right"
        ? boxX + (maxW - w)
        : boxX + (maxW - w) / 2;
    const drawY = boxY + (maxH - h) / 2;
    const fmt = dataUrl.includes("image/png") ? "PNG" : "JPEG";
    doc.addImage(dataUrl, fmt, drawX, drawY, w, h, undefined, "FAST");
    return { w, h };
  } catch {
    return null;
  }
}

/**
 * Kop Surat Resmi Perusahaan (Logo + Nama Perusahaan + Divisi + Alamat + Telp/Email/Web + Garis Ganda Formal)
 * Dibaca otomatis dari menu Setting -> Kop Surat.
 */
function drawFormalLetterheadBand(
  doc: jsPDF,
  opts?: {
    rightTitle?: string;
    rightSubtitle?: string;
    areaLabel?: string;
    marginX?: number;
  }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = opts?.marginX ?? 14;
  const rightX = pageWidth - marginX;
  const lh = getLetterheadConfigSync();

  // Strip tipis di tepi paling atas kertas
  doc.setFillColor(...PDF_THEME.brand);
  doc.rect(0, 0, pageWidth, 1.6, "F");

  // Logo Perusahaan di kiri (jika sudah diupload di Setting)
  let textStartX = marginX;
  if (lh.logoDataUrl?.startsWith("data:image/")) {
    const placed = addImageFitted(doc, lh.logoDataUrl, marginX, 6.2, 18, 18, "center");
    if (placed) {
      textStartX = marginX + 21;
    }
  }

  // Hitung lebar maksimum teks kiri agar tidak bertabrakan dengan judul kanan
  const rightReserved = opts?.rightTitle ? 66 : 0;
  const leftMaxW = Math.max(60, rightX - textStartX - rightReserved);

  // Nama Perusahaan
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...PDF_THEME.ink);
  const companyLine =
    doc.splitTextToSize(pdfSafeText(lh.companyName).toUpperCase(), leftMaxW)[0] ||
    pdfSafeText(lh.companyName).toUpperCase();
  doc.text(companyLine, textStartX, 11.2);

  // Subjudul / Divisi + Area
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(...PDF_THEME.brand);
  const subParts = [
    lh.divisionSubtitle ? pdfSafeText(lh.divisionSubtitle) : "",
    opts?.areaLabel ? pdfSafeText(opts.areaLabel) : "",
  ].filter(Boolean);
  if (subParts.length > 0) {
    const subLine = doc.splitTextToSize(subParts.join("  |  "), leftMaxW)[0] || "";
    doc.text(subLine, textStartX, 15.3);
  }

  // Alamat & Kontak (Telp, Email, Website)
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.1);
  doc.setTextColor(...PDF_THEME.muted);
  if (lh.address) {
    const addrLine = doc.splitTextToSize(pdfSafeText(lh.address), leftMaxW)[0] || "";
    doc.text(addrLine, textStartX, 19.3);
  }
  const contactStr = [
    lh.phone ? `Telp. ${pdfSafeText(lh.phone)}` : "",
    lh.email ? `Email: ${pdfSafeText(lh.email)}` : "",
    lh.website ? `Web: ${pdfSafeText(lh.website)}` : "",
  ]
    .filter(Boolean)
    .join("  |  ");
  if (contactStr) {
    const contactLine = doc.splitTextToSize(contactStr, leftMaxW)[0] || "";
    doc.text(contactLine, textStartX, 23.1);
  }

  // Sisi Kanan: Judul Dokumen (jika diisi)
  if (opts?.rightTitle) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.2);
    doc.setTextColor(...PDF_THEME.brand);
    doc.text(pdfSafeText(opts.rightTitle).toUpperCase(), rightX, 12.2, { align: "right" });

    if (opts.rightSubtitle) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...PDF_THEME.muted);
      const subWrap = doc.splitTextToSize(pdfSafeText(opts.rightSubtitle), 64);
      doc.text(subWrap[0] || "", rightX, 16.8, { align: "right" });
    }
  }

  // Garis Ganda Kop Surat Formal (Tebal Navy + Tipis Biru)
  const ruleY = 26.8;
  doc.setDrawColor(...PDF_THEME.ruleDark);
  doc.setLineWidth(0.85);
  doc.line(marginX, ruleY, rightX, ruleY);
  doc.setDrawColor(...PDF_THEME.brandSoft);
  doc.setLineWidth(0.32);
  doc.line(marginX, ruleY + 1.3, rightX, ruleY + 1.3);

  return ruleY + 5.5;
}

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
 * Kop Dokumen & Footer formal bernuansa tema website (otomatis mengikuti Setting Kop Surat).
 */
function applyPdfHeaderFooter(doc: jsPDF, meta: PdfHeaderMeta) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const printedAt = formatPrintTimestamp();
  const copyrightYear = new Date().getFullYear();

  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);

    const rightSub = meta.docCode
      ? `${pdfSafeText(meta.subtitle)}  |  No. ${pdfSafeText(meta.docCode)}`
      : pdfSafeText(meta.subtitle);

    drawFormalLetterheadBand(doc, {
      rightTitle: meta.title,
      rightSubtitle: rightSub,
      areaLabel: meta.areaLabel || undefined,
      marginX: 14,
    });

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
  signatureImageDataUrl?: string | null;
  userCode?: string;
  roleQuery?: string;
  allowAutoSignature?: boolean;
  name: string;
  roleLabel: string;
}

/**
 * Blok Otorisasi & Tanda Tangan formal standar surat/laporan Indonesia.
 * Otomatis menampilkan GAMBAR TTD ASLI dari Setting -> TTD User jika tersedia.
 */
function drawPdfSignatureBoxes(doc: jsPDF, columns: PdfSignatureColumn[], startY: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  let y = startY;
  if (y + 46 > pageHeight - 18) {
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

    // Resolusi gambar TTD asli dari Setting (hanya jika allowAutoSignature tidak false)
    const shouldTryAuto = col.allowAutoSignature !== false;
    const imgUrl =
      col.signatureImageDataUrl ||
      (shouldTryAuto
        ? findUserSignatureDataUrl({
            userCode: col.userCode,
            name: col.name,
            role: col.roleQuery,
          })
        : null);

    // Zona gambar TTD tegas di [y+7 .. y+24], dijamin ada jarak aman 4.5mm sebelum garis nama di y+28.5
    let drewImage = false;
    if (imgUrl?.startsWith("data:image/")) {
      const boxW = Math.min(42, colWidth - 14);
      const placed = addImageFitted(doc, imgUrl, centerX - boxW / 2, y + 7, boxW, 17, "center");
      drewImage = Boolean(placed);
    }

    // Fallback ke teks digitalSignature jika belum ada gambar TTD
    if (!drewImage && col.digitalSignature) {
      const safeSig = pdfSafeText(col.digitalSignature);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.setTextColor(...PDF_THEME.brand);
      const sigLine = doc.splitTextToSize(safeSig, colWidth - 14)[0] || safeSig;
      doc.text(sigLine, centerX, y + 18, { align: "center" });
    }

    // Garis nama & jabatan bernuansa navy (jarak aman di bawah gambar TTD)
    const lineHalf = Math.min(28, colWidth * 0.34);
    const lineY = y + 28.5;
    doc.setDrawColor(...PDF_THEME.ruleDark);
    doc.setLineWidth(0.32);
    doc.line(centerX - lineHalf, lineY, centerX + lineHalf, lineY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(...PDF_THEME.ink);
    const nameLine = doc.splitTextToSize(pdfSafeText(col.name), colWidth - 6)[0] || col.name;
    doc.text(nameLine, centerX, lineY + 4.5, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(pdfSafeText(col.roleLabel), centerX, lineY + 8.5, { align: "center" });
  });

  return y + 43;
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
function formatIndoLongDate(raw?: string): string {
  const s = (raw || "").trim();
  if (!s) return "-";
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("id-ID", {
        day: "2-digit",
        month: "long",
        year: "numeric",
      });
    }
  }
  return pdfSafeText(s);
}

function formatLeavePeriodDisplay(req: LeaveRequest): string {
  if (req.startDate && req.endDate) {
    if (req.startDate.slice(0, 10) === req.endDate.slice(0, 10)) {
      return formatIndoLongDate(req.startDate);
    }
    return `${formatIndoLongDate(req.startDate)} s/d ${formatIndoLongDate(req.endDate)}`;
  }
  const parts = (req.dates || "").split(/\s*(?:s\/d|to|->|—|–)\s*/i).filter(Boolean);
  if (parts.length === 2) {
    if (parts[0].trim() === parts[1].trim()) return formatIndoLongDate(parts[0]);
    return `${formatIndoLongDate(parts[0])} s/d ${formatIndoLongDate(parts[1])}`;
  }
  return formatIndoLongDate(req.dates);
}

export function generateLeaveLetterPdfBlob(req: LeaveRequest): Blob {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 20;
  const rightX = pageW - marginX;
  const contentW = rightX - marginX;
  const lh = getLetterheadConfigSync();

  const typeMetaMap: Record<
    LeaveRequest["type"],
    {
      heading: string;
      perihal: string;
      opening: string;
      requiresEvidence: boolean;
      evidenceLabel: string;
      dateLabel: string;
      reasonLabel: string;
      showDuration: boolean;
    }
  > = {
    annual_leave: {
      heading: "SURAT PERMOHONAN CUTI TAHUNAN",
      perihal: "Permohonan Cuti Tahunan",
      opening:
        "Dengan ini mengajukan permohonan Cuti Tahunan sesuai hak cuti yang berlaku dengan rincian jadwal sebagai berikut:",
      requiresEvidence: false,
      evidenceLabel: "Lampiran Bukti",
      dateLabel: "Tanggal / Periode Cuti",
      reasonLabel: "Keperluan / Alasan Cuti",
      showDuration: true,
    },
    sick: {
      heading: "SURAT PEMBERITAHUAN IZIN SAKIT (SKD)",
      perihal: "Pemberitahuan Izin Sakit (SKD)",
      opening:
        "Dengan ini memberitahukan bahwa saya tidak dapat melaksanakan tugas operasional dikarenakan sakit dengan rincian sebagai berikut:",
      requiresEvidence: true,
      evidenceLabel: "Lampiran Surat Dokter (SKD)",
      dateLabel: "Tanggal Izin Sakit",
      reasonLabel: "Keterangan Kondisi / Diagnosa",
      showDuration: true,
    },
    off_swap: {
      heading: "SURAT PERMOHONAN TUKAR HARI LIBUR (OFF)",
      perihal: "Permohonan Tukar Jadwal Hari Libur (Off)",
      opening:
        "Dengan ini mengajukan permohonan penukaran jadwal hari libur operasional (Tukar Off) dengan rincian sebagai berikut:",
      requiresEvidence: false,
      evidenceLabel: "Lampiran Pendukung",
      dateLabel: "Jadwal Tukar Off",
      reasonLabel: "Alasan Penukaran Jadwal",
      showDuration: false,
    },
    adjustment: {
      heading: "SURAT PERMOHONAN KOREKSI ABSENSI",
      perihal: "Permohonan Koreksi Data Kehadiran (Adjustment)",
      opening:
        "Dengan ini mengajukan permohonan koreksi pencatatan kehadiran operasional (Adjustment Absensi) dengan rincian sebagai berikut:",
      requiresEvidence: true,
      evidenceLabel: "Lampiran Bukti Pendukung",
      dateLabel: "Tanggal Absensi",
      reasonLabel: "Alasan Koreksi Absensi",
      showDuration: false,
    },
    cancellation: {
      heading: "SURAT PERMOHONAN PEMBATALAN CUTI",
      perihal: "Permohonan Pembatalan Cuti",
      opening:
        "Dengan ini mengajukan permohonan pembatalan jadwal cuti yang telah diajukan sebelumnya dengan rincian sebagai berikut:",
      requiresEvidence: false,
      evidenceLabel: "Lampiran Pendukung",
      dateLabel: "Tanggal Cuti Dibatalkan",
      reasonLabel: "Alasan Pembatalan",
      showDuration: true,
    },
  };

  const meta = typeMetaMap[req.type] || typeMetaMap.annual_leave;

  // Resolusi link bukti (hanya untuk kategori yg memang butuh upload, atau bila benar-benar ada lampiran)
  const rawEvidenceLink =
    getR2MediaUrl(req.evidenceKey, true) ||
    (req.evidenceUrl && /^https?:\/\//i.test(req.evidenceUrl) ? req.evidenceUrl : null) ||
    (req.evidenceKey && /^https?:\/\//i.test(req.evidenceKey) ? req.evidenceKey : null);
  const hasAnyEvidence = Boolean(rawEvidenceLink || (req.evidenceUrl && req.evidenceUrl.trim() && req.evidenceUrl.trim() !== "-"));
  const showEvidenceRow = meta.requiresEvidence || hasAnyEvidence;

  // 1. Judul Surat Resmi di Tengah + Nomor Surat
  let y = PDF_MARGIN.top + 3;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.2);
  doc.setTextColor(...PDF_THEME.ink);
  doc.text(meta.heading, pageW / 2, y, { align: "center" });

  const headingW = Math.min(138, doc.getTextWidth(meta.heading) + 8);
  doc.setDrawColor(...PDF_THEME.ink);
  doc.setLineWidth(0.45);
  doc.line(pageW / 2 - headingW / 2, y + 1.8, pageW / 2 + headingW / 2, y + 1.8);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...PDF_THEME.muted);
  doc.text(`Nomor : ${pdfSafeText(req.id)}`, pageW / 2, y + 6.5, { align: "center" });

  // Stempel halus jika status dibatalkan atau ditolak
  if (req.status === "Cancelled" || req.status === "Rejected") {
    const stampLabel = req.status === "Cancelled" ? "DOKUMEN DIBATALKAN" : "PENGAJUAN DITOLAK";
    doc.setDrawColor(...PDF_THEME.crimson);
    doc.setFillColor(254, 242, 242);
    doc.setLineWidth(0.4);
    const stW = doc.getTextWidth(stampLabel) + 8;
    doc.roundedRect(rightX - stW, y - 3.5, stW, 6.2, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...PDF_THEME.crimson);
    doc.text(stampLabel, rightX - stW / 2, y + 0.4, { align: "center" });
  }

  // 2. Blok Perihal, Lampiran & Tujuan Surat
  y += 15;
  const metaLabelX = marginX;
  const metaColonX = marginX + 20;
  const metaValX = marginX + 23;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_THEME.text);
  doc.text("Perihal", metaLabelX, y);
  doc.text(":", metaColonX, y);
  doc.setFont("helvetica", "bold");
  doc.text(meta.perihal, metaValX, y);

  if (showEvidenceRow && hasAnyEvidence) {
    y += 5;
    doc.setFont("helvetica", "normal");
    doc.text("Lampiran", metaLabelX, y);
    doc.text(":", metaColonX, y);
    doc.text("1 (Satu) Berkas Bukti Digital", metaValX, y);
  }

  y += 9;
  doc.setFont("helvetica", "normal");
  doc.text("Kepada Yth.", marginX, y);
  y += 4.8;
  doc.setFont("helvetica", "bold");
  doc.text(`Management / Field Coordinator ${pdfSafeText(lh.companyName)}`, marginX, y);
  y += 4.8;
  doc.setFont("helvetica", "normal");
  doc.text("Di Tempat", marginX, y);

  // 3. Salam Pembuka & Identitas Pemohon (Format Surat Formal Berjajar Titik Dua)
  y += 9;
  doc.text("Dengan hormat,", marginX, y);
  y += 6;
  doc.text("Saya yang bertanda tangan di bawah ini:", marginX, y);
  y += 6.5;

  const idLabelX = marginX + 6;
  const idColonX = marginX + 46;
  const idValX = marginX + 49;

  const identityRows: Array<[string, string]> = [
    ["Nama Lengkap", pdfSafeText(req.employee)],
    ["ID / Kode Karyawan", pdfSafeText(req.userCode || "-")],
    ["Jabatan / Divisi", pdfSafeText(req.role)],
    ["Area Penugasan", pdfSafeText(req.area || "-")],
  ];

  identityRows.forEach(([lbl, val]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_THEME.muted);
    doc.text(lbl, idLabelX, y);
    doc.setTextColor(...PDF_THEME.text);
    doc.text(":", idColonX, y);
    doc.setFont("helvetica", lbl === "Nama Lengkap" ? "bold" : "normal");
    doc.text(val, idValX, y);
    y += 5.4;
  });

  // 4. Paragraf Pengantar & Kotak Rincian Permohonan (Dinamis sesuai Jenis)
  y += 4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_THEME.text);
  const openingLines = doc.splitTextToSize(meta.opening, contentW);
  doc.text(openingLines, marginX, y);
  y += openingLines.length * 4.8 + 4;

  // Susun baris rincian formal sesuai kategori
  const detailRows: Array<{
    label: string;
    value: string;
    linkUrl?: string | null;
    bold?: boolean;
  }> = [];

  if (req.type === "off_swap" && (req.swapOriginalDate || req.swapTargetDate)) {
    detailRows.push({
      label: "Jadwal Off Asli",
      value: formatIndoLongDate(req.swapOriginalDate || req.dates),
      bold: true,
    });
    detailRows.push({
      label: "Tanggal Off Pengganti",
      value: formatIndoLongDate(req.swapTargetDate || "-"),
      bold: true,
    });
  } else {
    detailRows.push({
      label: meta.dateLabel,
      value: formatLeavePeriodDisplay(req),
      bold: true,
    });
  }

  if (req.type === "adjustment" && req.adjustmentTime) {
    detailRows.push({
      label: "Jam Koreksi Absensi",
      value: `${pdfSafeText(req.adjustmentTime)} WIB`,
      bold: true,
    });
  }

  if (meta.showDuration) {
    detailRows.push({
      label: "Durasi / Lama Izin",
      value: `${req.days || 1} Hari Kerja`,
    });
  }

  detailRows.push({
    label: meta.reasonLabel,
    value: pdfSafeText(req.reason || "-"),
  });

  if (showEvidenceRow) {
    if (rawEvidenceLink) {
      detailRows.push({
        label: meta.evidenceLabel,
        value: rawEvidenceLink,
        linkUrl: rawEvidenceLink,
      });
    } else if (hasAnyEvidence) {
      detailRows.push({
        label: meta.evidenceLabel,
        value: pdfSafeText(req.evidenceUrl || "Terlampir di sistem"),
      });
    } else {
      detailRows.push({
        label: meta.evidenceLabel,
        value: "Belum dilampirkan",
      });
    }
  }

  // Hitung tinggi kotak rincian formal secara akurat
  const boxPadX = 6;
  const boxLabelW = 46;
  const boxValX = marginX + boxPadX + boxLabelW + 4;
  const boxValMaxW = rightX - boxValX - 5;

  const measuredRows = detailRows.map((r) => {
    doc.setFont("helvetica", r.bold ? "bold" : "normal");
    doc.setFontSize(r.linkUrl ? 8.4 : 9.3);
    const wrapped = doc.splitTextToSize(r.value, boxValMaxW);
    return { ...r, wrapped, rowH: Math.max(1, wrapped.length) * 4.7 + 2.4 };
  });

  const boxHeight = measuredRows.reduce((s, r) => s + r.rowH, 0) + 8;

  // Gambar kotak rincian formal elegan (latar soft ice-blue + border tipis + aksen navy di sisi kiri)
  doc.setFillColor(...PDF_THEME.stripBg);
  doc.setDrawColor(...PDF_THEME.borderStrong);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentW, boxHeight, 2, 2, "FD");
  doc.setFillColor(...PDF_THEME.ink);
  doc.rect(marginX, y, 1.4, boxHeight, "F");

  let rowY = y + 6.5;
  measuredRows.forEach((r) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...PDF_THEME.ink);
    doc.text(r.label, marginX + boxPadX, rowY);
    doc.text(":", marginX + boxPadX + boxLabelW, rowY);

    if (r.linkUrl) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      doc.setTextColor(...PDF_THEME.brand);
      r.wrapped.forEach((line: string, lineIdx: number) => {
        const ly = rowY + lineIdx * 4.5;
        doc.textWithLink(line, boxValX, ly, { url: r.linkUrl as string });
        const lw = doc.getTextWidth(line);
        doc.setDrawColor(...PDF_THEME.brand);
        doc.setLineWidth(0.2);
        doc.line(boxValX, ly + 0.7, boxValX + lw, ly + 0.7);
      });
    } else {
      doc.setFont("helvetica", r.bold ? "bold" : "normal");
      doc.setFontSize(9.3);
      doc.setTextColor(...PDF_THEME.text);
      doc.text(r.wrapped, boxValX, rowY);
    }
    rowY += r.rowH;
  });

  let finalY = y + boxHeight + 9;

  // 5. Paragraf Penutup + Kota & Tanggal
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.4);
  doc.setTextColor(...PDF_THEME.text);
  const closingLines = doc.splitTextToSize(
    "Demikian surat permohonan ini saya sampaikan dengan sebenar-benarnya. Atas perhatian, pengertian, dan persetujuan Bapak/Ibu, saya ucapkan terima kasih.",
    contentW
  );
  doc.text(closingLines, marginX, finalY);
  finalY += closingLines.length * 4.8 + 8;

  const todayId = new Date().toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.4);
  doc.text(`${pdfSafeText(req.area || "Surabaya")}, ${todayId}`, rightX, finalY, {
    align: "right",
  });
  finalY += 7;

  const fcSigned = Boolean(
    req.fcSignature ||
      req.status === "Approved" ||
      req.status === "Menunggu HO TTD" ||
      req.status === "Final Approved"
  );
  const hoSigned = req.status === "Final Approved";

  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Hormat saya (Pemohon)",
        userCode: req.userCode,
        name: req.employee,
        roleLabel: req.role,
        allowAutoSignature: true,
      },
      {
        header: "Mengetahui (Field Coordinator)",
        digitalSignature: req.fcSignature || undefined,
        roleQuery: "FC",
        name: "Siti Firdaus",
        roleLabel: "Field Coordinator",
        allowAutoSignature: fcSigned,
      },
      {
        header: "Menyetujui (Head Office)",
        roleQuery: "HO",
        name: "Management HO",
        roleLabel: pdfSafeText(lh.companyName),
        allowAutoSignature: hoSigned,
      },
    ],
    finalY
  );

  applyPdfHeaderFooter(doc, {
    title: "SURAT RESMI OPERASIONAL",
    subtitle: req.typeLabel,
    docCode: req.id,
    areaLabel: req.area ? `Area ${req.area}` : "Semua Area",
  });

  return doc.output("blob");
}

export function downloadLeaveLetterPdf(req: LeaveRequest) {
  const blob = generateLeaveLetterPdfBlob(req);
  const safeStatus = sanitizeZipSegment(req.status, "Status");
  const safeName = sanitizeZipSegment(req.employee, "User");
  const safeType = sanitizeZipSegment(req.typeLabel, "Dokumen");
  triggerDownload(blob, `${safeStatus}_${safeName}_${req.role}_${safeType}_${req.id}.pdf`);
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

  // Langsung file per kategori (tanpa folder per nama); nama file wajib memuat Status + Nama Karyawan
  for (const r of requests) {
    const categoryFolder = LEAVE_TYPE_FOLDER_MAP[r.type] || "06_Lainnya";
    const safeStatus = sanitizeZipSegment(r.status, "Status");
    const safeEmployee = sanitizeZipSegment(r.employee, "Manpower");
    const safeRole = sanitizeZipSegment(r.role, "Staff");
    const safeDateTag = sanitizeZipSegment(
      r.startDate && r.endDate && r.startDate !== r.endDate
        ? `${r.startDate}_sd_${r.endDate}`
        : r.startDate || r.swapOriginalDate || r.dates,
      "Tanggal"
    );
    const basePrefix = `${safeStatus}_${safeEmployee}_${safeRole}_${sanitizeZipSegment(r.id)}_${safeDateTag}`;

    // 1. Surat PDF sistem
    root.file(`${categoryFolder}/${basePrefix}_Surat_Pengajuan.pdf`, generateLeaveLetterPdfBlob(r));

    // 2. File hasil TTD HO jika sudah diupload (tetap diikutkan meski Cancelled)
    const hoBinary = await resolveMediaBinary(r.hoSignedFileDataUrl, r.hoSignedFileKey);
    if (hoBinary) {
      root.file(`${categoryFolder}/${basePrefix}_Hasil_TTD_HO.${hoBinary.ext}`, hoBinary.bytes);
    }

    // 3. File lampiran bukti (SKD / Adjustment) jika tersimpan (tetap diikutkan meski Cancelled)
    const evidenceBinary = await resolveMediaBinary(r.evidenceDataUrl, r.evidenceKey);
    if (evidenceBinary) {
      root.file(`${categoryFolder}/${basePrefix}_Lampiran_Bukti.${evidenceBinary.ext}`, evidenceBinary.bytes);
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

  // 1. Kop Surat Formal Perusahaan (Setting -> Kop Surat, tanpa logo Haleon)
  const afterHeadY = drawFormalLetterheadBand(doc, {
    marginX: marginL,
    areaLabel: skp.city ? `Area ${skp.city}` : undefined,
  });

  // 2. Nomor SKP (italic, rata kanan)
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9.8);
  doc.setTextColor(17, 24, 39);
  doc.text(`No SKP : ${skp.skpNumber}`, rightX, afterHeadY + 2, { align: "right" });

  // 3. Tujuan Surat
  let y = afterHeadY + 10;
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
  const neededFooterBlockH = 104;
  if (y + neededFooterBlockH > pageH - 16) {
    doc.addPage();
    y =
      drawFormalLetterheadBand(doc, {
        marginX: marginL,
        areaLabel: skp.city ? `Area ${skp.city}` : undefined,
      }) + 4;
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

  // 10. Menyetujui & Blok Tanda Tangan (Perusahaan & Pihak Toko — jarak aman anti-tumpang tindih)
  y += 9;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.2);
  doc.setTextColor(17, 24, 39);
  doc.text("Menyetujui,", pageW / 2, y, { align: "center" });

  const leftCenterX = marginL + 30;
  const rightCenterX = rightX - 30;
  const sigBoxTopY = y + 4.5;
  const sigBoxH = 17;
  // Garis tanda tangan tepat 5mm di bawah batas bawah kotak gambar TTD (dijamin tidak menimpa nama!)
  const signLineY = sigBoxTopY + sigBoxH + 5;
  const lh = getLetterheadConfigSync();

  const isSignedByTs = Boolean(skp.tsSignature || skp.tsSignedAt);
  const signerCode = skp.tsSignedByCode || skp.tsReviewerCode || skp.tsCode;
  const signerName = skp.tsSignedByName || skp.tsReviewerName || skp.ts;

  if (isSignedByTs) {
    const tsSigImg = findUserSignatureDataUrl({
      userCode: signerCode,
      name: signerName,
    });
    let drewTsImg = false;
    if (tsSigImg?.startsWith("data:image/")) {
      const placed = addImageFitted(
        doc,
        tsSigImg,
        leftCenterX - 22,
        sigBoxTopY,
        44,
        sigBoxH,
        "center"
      );
      drewTsImg = Boolean(placed);
    }
    if (!drewTsImg && skp.tsSignature) {
      doc.setFont("helvetica", "bolditalic");
      doc.setFontSize(9.5);
      doc.setTextColor(30, 58, 138);
      doc.text(skp.tsSignature, leftCenterX, sigBoxTopY + 11, { align: "center" });
    }
  }

  // Garis tanda tangan kiri & kanan
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.35);
  doc.line(leftCenterX - 27, signLineY, leftCenterX + 27, signLineY);
  doc.line(rightCenterX - 27, signLineY, rightCenterX + 27, signLineY);

  // Nama penandatangan tepat DI BAWAH garis (tidak akan pernah tertutup gambar TTD!)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(17, 24, 39);
  doc.text(
    isSignedByTs ? pdfSafeText(signerName || "Territory Sales") : "Territory Sales",
    leftCenterX,
    signLineY + 5,
    { align: "center" }
  );
  doc.text("Pihak Toko", rightCenterX, signLineY + 5, { align: "center" });

  // Jabatan / Perusahaan di baris kedua bawah garis
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.3);
  doc.setTextColor(100, 116, 139);
  const companyShort =
    doc.splitTextToSize(pdfSafeText(lh.companyName), 58)[0] || "Territory Sales";
  doc.text(companyShort, leftCenterX, signLineY + 9.5, { align: "center" });
  const storeShort = doc.splitTextToSize(pdfSafeText(skp.store || "Manajemen Toko"), 58)[0] || "";
  doc.text(storeShort, rightCenterX, signLineY + 9.5, { align: "center" });

  applyFormalLetterFooter(doc);

  return doc.output("blob");
}

export function downloadSkpPdf(skp: SkpDocument) {
  const blob = generateSkpPdfBlob(skp);
  const safeStatus = sanitizeZipSegment(skp.status, "Status");
  const safeSalesman = sanitizeZipSegment(skp.salesman, "Salesman");
  const safeStore = sanitizeZipSegment(skp.store, "Toko");
  const safeNum = sanitizeZipSegment(skp.skpNumber, "SKP");
  triggerDownload(blob, `${safeStatus}_${safeSalesman}_${safeStore}_${safeNum}.pdf`);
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
    const safeStatus = sanitizeZipSegment(skp.status, "Status");
    const safeSalesman = sanitizeZipSegment(skp.salesman, "Salesman");
    const safeStore = sanitizeZipSegment(skp.store, "Toko");
    const safeNum = sanitizeZipSegment(skp.skpNumber, "SKP");
    root.file(`${cityFolder}/${safeStatus}_${safeSalesman}_${safeStore}_${safeNum}.pdf`, generateSkpPdfBlob(skp));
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

export function downloadSkpExcelTemplate(
  salesmanAccounts?: Array<{ name: string; area?: string }>
) {
  const firstSalesman = salesmanAccounts?.[0]?.name || "Mochamad Hanif Aziz";
  const secondSalesman =
    salesmanAccounts?.find((s) => (s.area || "").toLowerCase().includes("denpasar"))?.name ||
    salesmanAccounts?.[1]?.name ||
    firstSalesman;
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
      Salesman: firstSalesman,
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
      Salesman: secondSalesman,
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
    const ownerName = sanitizeZipSegment(item.owner, "PIC");
    const safeStatus = sanitizeZipSegment(item.verificationStatus || "Menunggu_Verifikasi", "Status");
    const folderPath = `${cityFolder}/${storeFolder}`;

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
        zip.file(
          `${folderPath}/${safeStatus}_${ownerName}_${datePrefix}_${String(i + 1).padStart(2, "0")}_${cleanBase}.${binary.ext}`,
          binary.bytes
        );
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
// 5. REPORT EXPENSES GFF BLESSCOM (EXCEL REKAP PER ORANG + DETAIL, PDF PER JENIS, ZIP FC)
// =========================================================================
function normalizeExpCat(type?: string): "PARKIR" | "ATK" | "PRINT" {
  const u = (type || "").trim().toUpperCase();
  if (u === "PARKIR") return "PARKIR";
  if (u === "PRINT") return "PRINT";
  return "ATK";
}

function isExpCounted(status: ExpenseClaim["status"]): boolean {
  return status === "Approved" || status === "Proses" || status === "Selesai";
}

async function getImageDimensionsFromDataUrl(
  dataUrl: string
): Promise<{ width: number; height: number } | null> {
  if (typeof window === "undefined" || typeof Image === "undefined") return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width || 400,
        height: img.naturalHeight || img.height || 300,
      });
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function buildExpensesWorkbook(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string,
  fcName = "SITI FIRDAUS",
  areaCoverage = "EAST JAVA BALI NUSRA"
) {
  const nonDraftClaims = claims.filter((c) => c.status !== "Draft");

  // Sheet 1: Rekap Per Orang (Nama | Parkir | ATK | Print | Total)
  const byPerson = new Map<
    string,
    {
      employee: string;
      position: string;
      area: string;
      parkir: number;
      atk: number;
      print: number;
      total: number;
      pendingTotal: number;
      count: number;
    }
  >();

  nonDraftClaims.forEach((c) => {
    const key = c.employee.trim().toUpperCase();
    const cur = byPerson.get(key) || {
      employee: c.employee,
      position: c.position || c.role,
      area: c.area,
      parkir: 0,
      atk: 0,
      print: 0,
      total: 0,
      pendingTotal: 0,
      count: 0,
    };
    const cat = normalizeExpCat(c.type);
    if (isExpCounted(c.status)) {
      if (cat === "PARKIR") cur.parkir += c.amount;
      else if (cat === "PRINT") cur.print += c.amount;
      else cur.atk += c.amount;
      cur.total += c.amount;
      cur.count += 1;
    } else if (c.status === "Pending") {
      cur.pendingTotal += c.amount;
    }
    byPerson.set(key, cur);
  });

  const personList = Array.from(byPerson.values()).sort((a, b) =>
    a.employee.localeCompare(b.employee)
  );
  const sumParkir = personList.reduce((s, p) => s + p.parkir, 0);
  const sumAtk = personList.reduce((s, p) => s + p.atk, 0);
  const sumPrint = personList.reduce((s, p) => s + p.print, 0);
  const sumAll = personList.reduce((s, p) => s + p.total, 0);
  const sumCount = personList.reduce((s, p) => s + p.count, 0);

  const summaryRows: any[][] = [
    ["", "PROJECT EXPENSES REPORT GFF BLESSCOM - REKAP PER ORANG"],
    [],
    ["", "NAME", "", fcName],
    ["", "AREA COVERAGE", "", areaCoverage],
    ["", "PERIODE", "", periodLabel],
    ["", "CASH ADVANCE (PLAFON)", "", cashAdvance],
    [],
    [
      "NO.",
      "NAMA MANPOWER",
      "POSISI",
      "AREA",
      "PARKIR (Rp)",
      "ATK (Rp)",
      "PRINT (Rp)",
      "TOTAL KLAIM APPROVED (Rp)",
      "JUMLAH NOTA",
      "PENDING REVIEW (Rp)",
    ],
  ];

  personList.forEach((p, idx) => {
    summaryRows.push([
      idx + 1,
      p.employee,
      p.position,
      p.area,
      p.parkir,
      p.atk,
      p.print,
      p.total,
      p.count,
      p.pendingTotal,
    ]);
  });

  summaryRows.push([]);
  summaryRows.push([
    "",
    "TOTAL KESELURUHAN",
    "",
    "",
    sumParkir,
    sumAtk,
    sumPrint,
    sumAll,
    sumCount,
    personList.reduce((s, p) => s + p.pendingTotal, 0),
  ]);
  summaryRows.push(["", "CASH ADVANCE (PLAFON)", "", "", "", "", "", cashAdvance]);
  summaryRows.push(["", "SISA BALANCE (KAS)", "", "", "", "", "", cashAdvance - sumAll]);
  summaryRows.push([]);
  summaryRows.push(["PREPARED by", "", "", "APPROVED by", "", "", "APPROVED by"]);
  summaryRows.push([]);
  summaryRows.push([fcName, "", "", "BAYU MAKI", "", "", "TRADE MARKETING"]);
  summaryRows.push(["FIELD COORDINATOR", "", "", "NAM", "", "", "MANAGEMENT"]);

  // Sheet 2: Detail Transaksi Per Nota
  let running = cashAdvance;
  const detailRows: any[][] = [
    ["", "DETAIL TRANSAKSI EXPENSES PER NOTA - GFF BLESSCOM"],
    [],
    ["", "PERIODE", "", periodLabel],
    [],
    [
      "NO.",
      "ID KLAIM",
      "TANGGAL",
      "JENIS",
      "POSISI",
      "AREA",
      "CLAIM AN.",
      "KETERANGAN",
      "CASH ADVANCE",
      "NOMINAL CLAIM",
      "BALANCE",
      "STATUS",
      "LINK NOTA",
      "LINK BUKTI TF",
    ],
  ];

  let totalApproved = 0;
  const chronoNonDraft = nonDraftClaims.slice().sort((a, b) => {
    const toIso = (s?: string) => {
      const t = (s || "").trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
      const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : t;
    };
    const da = toIso(a.date);
    const db = toIso(b.date);
    if (da !== db) return da.localeCompare(db);
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });

  chronoNonDraft.forEach((c, idx) => {
    const counted = isExpCounted(c.status);
    if (counted) {
      running -= c.amount;
      totalApproved += c.amount;
    }
    const receiptLink =
      getR2MediaUrl(c.receiptKey, true) || c.receiptName || c.receiptPhoto || "-";
    const tfLink =
      getR2MediaUrl(c.transferProofKey, true) || c.transferProofName || c.transferProof || "-";

    detailRows.push([
      idx + 1,
      c.id,
      c.date,
      normalizeExpCat(c.type),
      c.position,
      c.area,
      c.employee,
      c.notes || "-",
      idx === 0 ? cashAdvance : "",
      c.amount,
      running,
      c.status,
      receiptLink,
      tfLink,
    ]);
  });

  detailRows.push([]);
  detailRows.push([
    "",
    "",
    "",
    "TOTAL APPROVED",
    "",
    "",
    "",
    "",
    cashAdvance,
    totalApproved,
    cashAdvance - totalApproved,
    "",
  ]);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), "Rekap_Per_Orang");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detailRows), "Detail_Per_Nota");
  return wb;
}

export function exportExpensesExcel(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const wb = buildExpensesWorkbook(claims, cashAdvance, periodLabel);
  XLSX.writeFile(
    wb,
    `Rekap_Expenses_GFF_Blesscom_${sanitizeZipSegment(periodLabel, "Periode")}.xlsx`
  );
}

export async function generatePersonalExpensePdfBlob(
  employeeName: string,
  claims: ExpenseClaim[],
  periodLabel: string
): Promise<Blob> {
  const doc = new jsPDF();
  // Hanya tampilkan nota yang sudah Approved / Valid (Approved, Proses, Selesai) — abaikan Rejected, Pending, Draft
  const validClaims = claims
    .filter(
      (c) =>
        c.employee.toLowerCase() === employeeName.toLowerCase() &&
        isExpCounted(c.status)
    )
    .slice()
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  const grouped: Record<"ATK" | "PARKIR" | "PRINT", ExpenseClaim[]> = {
    ATK: validClaims.filter((c) => normalizeExpCat(c.type) === "ATK"),
    PARKIR: validClaims.filter((c) => normalizeExpCat(c.type) === "PARKIR"),
    PRINT: validClaims.filter((c) => normalizeExpCat(c.type) === "PRINT"),
  };

  const sumByCat = (cat: "ATK" | "PARKIR" | "PRINT") =>
    grouped[cat].reduce((s, c) => s + c.amount, 0);

  const totalAtk = sumByCat("ATK");
  const totalParkir = sumByCat("PARKIR");
  const totalPrint = sumByCat("PRINT");
  const grandTotal = totalAtk + totalParkir + totalPrint;

  const cleanNoteLabel = (c: ExpenseClaim) => {
    const rawNote = (c.notes || "").trim();
    if (rawNote && !rawNote.startsWith("/api/media/") && !rawNote.startsWith("media://")) {
      return pdfSafeText(rawNote);
    }
    const rawName = (c.receiptName || "").trim();
    if (rawName && !rawName.startsWith("/api/media/") && !rawName.startsWith("media://")) {
      return pdfSafeText(rawName);
    }
    return "-";
  };

  let y = drawPdfKpiStrip(
    doc,
    [
      { label: "Nama Manpower", value: employeeName, accent: PDF_THEME.brandBlue },
      { label: "Periode Klaim", value: periodLabel, accent: PDF_THEME.skyAccent },
      { label: "Total Nota Approved", value: `${validClaims.length} Nota`, accent: PDF_THEME.navy },
      { label: "Total Klaim Valid", value: currency.format(grandTotal), accent: PDF_THEME.emerald },
    ],
    PDF_MARGIN.top - 1
  );

  // Ringkasan Total per Jenis (ATK, PARKIR, PRINT) — khusus nota Approved / Valid
  y = drawPdfSectionHeading(doc, "Ringkasan Klaim Approved per Jenis (ATK, Parkir & Print)", y);
  autoTable(doc, {
    ...DEFAULT_TABLE_STYLES,
    startY: y,
    theme: "grid",
    head: [["Jenis Klaim", "Jumlah Nota Approved", "Total Nominal Valid"]],
    body: [
      ["ATK", `${grouped.ATK.length} nota`, currency.format(totalAtk)],
      ["PARKIR", `${grouped.PARKIR.length} nota`, currency.format(totalParkir)],
      ["PRINT", `${grouped.PRINT.length} nota`, currency.format(totalPrint)],
    ],
    foot: [
      ["TOTAL KESELURUHAN", `${validClaims.length} nota`, currency.format(grandTotal)],
    ],
    didParseCell: buildColumnAlignHook({
      0: "left",
      1: "center",
      2: "right",
    }),
  });

  let cursorY = ((doc as any).lastAutoTable?.finalY || 110) + 8;

  // Kumpulan Nota & Lampiran Foto (hanya Approved / Valid), foto diperkecil rapi 2 kolom
  const orderedCats: Array<{ key: "ATK" | "PARKIR" | "PRINT"; title: string }> = [
    { key: "ATK", title: "Kumpulan Nota Approved - Kategori ATK" },
    { key: "PARKIR", title: "Kumpulan Nota Approved - Kategori PARKIR" },
    { key: "PRINT", title: "Kumpulan Nota Approved - Kategori PRINT" },
  ];

  for (const catDef of orderedCats) {
    const catList = grouped[catDef.key];
    if (catList.length === 0) continue;
    const catSum = sumByCat(catDef.key);

    if (cursorY > 235) {
      doc.addPage();
      cursorY = PDF_MARGIN.top + 2;
    }
    cursorY = drawPdfSectionHeading(
      doc,
      `${catDef.title} (${catList.length} Nota - Total: ${currency.format(catSum)})`,
      cursorY
    );

    autoTable(doc, {
      ...DEFAULT_TABLE_STYLES,
      startY: cursorY,
      theme: "grid",
      head: [["No", "ID", "Tanggal", "Nominal", "Status", "Catatan / Nama Nota"]],
      body: catList.map((c, idx) => [
        idx + 1,
        c.id,
        c.date,
        currency.format(c.amount),
        c.status,
        cleanNoteLabel(c),
      ]),
      foot: [["", "", `SUBTOTAL ${catDef.key}`, currency.format(catSum), "", `${catList.length} nota`]],
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 22 },
        2: { cellWidth: 23 },
        3: { cellWidth: 30, fontStyle: "bold" },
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

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 6;

    // Siapkan lampiran foto nota kategori ini (diperkecil ringkas & disusun grid 3 kolom)
    const photoCards: Array<{
      claim: ExpenseClaim;
      idx: number;
      dataUrl: string;
      drawW: number;
      drawH: number;
    }> = [];

    const colsPerRow = 3;
    const cardGap = 4;
    const cardW = (182 - cardGap * (colsPerRow - 1)) / colsPerRow; // 58mm per kartu
    const maxImgW = 51;
    const maxImgH = 29;

    for (let i = 0; i < catList.length; i += 1) {
      const c = catList[i];
      const key = c.receiptKey || c.receiptPhoto;
      const dataUrl = await fetchMediaAsDataUrl(key);
      if (!dataUrl || !dataUrl.startsWith("data:image/")) continue;

      const dims = await getImageDimensionsFromDataUrl(dataUrl);
      let drawW = 36;
      let drawH = 26;
      if (dims && dims.width > 0 && dims.height > 0) {
        const ratio = dims.width / dims.height;
        if (maxImgW / maxImgH > ratio) {
          drawH = maxImgH;
          drawW = Math.max(12, maxImgH * ratio);
        } else {
          drawW = maxImgW;
          drawH = Math.max(12, maxImgW / ratio);
        }
      }
      photoCards.push({ claim: c, idx: i + 1, dataUrl, drawW, drawH });
    }

    for (let p = 0; p < photoCards.length; p += colsPerRow) {
      const rowItems = photoCards.slice(p, p + colsPerRow);
      const rowImgH = Math.max(...rowItems.map((item) => item.drawH));
      const boxH = rowImgH + 14.5;

      if (cursorY + boxH > 272) {
        doc.addPage();
        cursorY = PDF_MARGIN.top + 2;
      }

      rowItems.forEach((item, colIdx) => {
        const boxX = 14 + colIdx * (cardW + cardGap);
        doc.setFillColor(...PDF_THEME.white);
        doc.setDrawColor(...PDF_THEME.border);
        doc.setLineWidth(0.22);
        doc.roundedRect(boxX, cursorY, cardW, boxH, 1.4, 1.4, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.8);
        doc.setTextColor(...PDF_THEME.ink);
        doc.text(pdfSafeText(`#${item.idx} ${item.claim.id}`), boxX + 3, cursorY + 4.8);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.3);
        doc.setTextColor(...PDF_THEME.slateMuted);
        doc.text(
          pdfSafeText(`${item.claim.date} | ${currency.format(item.claim.amount)}`),
          boxX + 3,
          cursorY + 8.4
        );

        const imgX = boxX + (cardW - item.drawW) / 2;
        const imgY = cursorY + 10.2 + (rowImgH - item.drawH) / 2;
        try {
          const format = item.dataUrl.includes("image/png") ? "PNG" : "JPEG";
          doc.addImage(item.dataUrl, format, imgX, imgY, item.drawW, item.drawH);
        } catch {
          doc.setFont("helvetica", "italic");
          doc.setFontSize(6.5);
          doc.setTextColor(...PDF_THEME.slateMuted);
          doc.text("[Gambar nota]", boxX + 3, cursorY + 18);
        }
      });

      cursorY += boxH + 3.5;
    }
    cursorY += 3;
  }

  if (cursorY > 235) {
    doc.addPage();
    cursorY = PDF_MARGIN.top + 4;
  }

  drawPdfSignatureBoxes(
    doc,
    [
      {
        header: "Prepared By (FC)",
        roleQuery: "FC",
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
    cursorY + 2
  );

  const empArea = validClaims.find((c) => c.area)?.area;
  applyPdfHeaderFooter(doc, {
    title: "KOMPILASI NOTA EXPENSES (ATK, PARKIR & PRINT)",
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
  const safeName = sanitizeZipSegment(employeeName, "Manpower");
  const safePeriod = sanitizeZipSegment(periodLabel, "Periode");
  triggerDownload(blob, `Rekap_Expenses_${safeName}_${safePeriod}.pdf`);
}

async function populateExpensesZipFolder(
  root: JSZip,
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const nonDraft = claims.filter((c) => c.status !== "Draft");
  const wb = buildExpensesWorkbook(nonDraft, cashAdvance, periodLabel);
  const xlsxOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const safePeriod = sanitizeZipSegment(periodLabel, "Periode");
  root.file(`00_Rekap_Expenses_GFF_${safePeriod}.xlsx`, xlsxOut);

  const uniqueEmployees = Array.from(
    new Set(nonDraft.filter((c) => c.amount > 0).map((c) => c.employee))
  );
  for (const emp of uniqueEmployees) {
    const empClaims = nonDraft.filter(
      (c) => c.employee.toLowerCase() === emp.toLowerCase() && c.amount > 0
    );
    const safeEmp = sanitizeZipSegment(emp, "Manpower");
    const pdfBlob = await generatePersonalExpensePdfBlob(emp, nonDraft, periodLabel);
    // Langsung file PDF per orang (tanpa folder per nama)
    root.file(`01_PDF_Per_Orang/Rekap_Expenses_${safeEmp}_${safePeriod}.pdf`, pdfBlob);

    for (let i = 0; i < empClaims.length; i++) {
      const c = empClaims[i];
      const receiptBinary = await resolveMediaBinary(undefined, c.receiptKey || c.receiptPhoto);
      if (receiptBinary) {
        const safeStatus = sanitizeZipSegment(c.status, "Status");
        const safeDate = sanitizeZipSegment(c.date, "Tgl");
        const safeType = sanitizeZipSegment(normalizeExpCat(c.type), "Nota");
        root.file(
          `02_Lampiran_Nota/${safeStatus}_${safeEmp}_${safeType}_${safeDate}_${sanitizeZipSegment(c.id)}.${receiptBinary.ext}`,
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
