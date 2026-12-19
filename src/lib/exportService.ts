import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { getMediaLocally } from "./mediaStorageService";
import type {
  ExpenseClaim,
  LeaveRequest,
  MonthlyAttendanceRecord,
  ProgramTrackerItem,
  SellOutRecord,
  SkpDocument,
  SkpProgramType,
  ViolationRecord,
} from "../types";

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

export function exportMonthlyAttendanceExcel(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number
) {
  const wb = XLSX.utils.book_new();
  const mdGroup = records.filter((r) => r.role === "MD" || r.role === "MDPS" || r.role === "FC");
  const salesGroup = records.filter((r) => r.role === "Salesman");

  const ws1 = XLSX.utils.aoa_to_sheet([
    ["Month", "", monthLabel],
    ["Year", "", year],
    [],
    ...buildAttendanceSheetRows(mdGroup.length ? mdGroup : records, 31),
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, "Rekap_MD_MDPS_FC");

  const ws2 = XLSX.utils.aoa_to_sheet([
    ["Month", "", monthLabel],
    ["Year", "", year],
    [],
    ...buildAttendanceSheetRows(salesGroup, 31),
  ]);
  XLSX.utils.book_append_sheet(wb, ws2, "Rekap_Salesman");

  XLSX.writeFile(wb, `Attendance_Rekap_${monthLabel}_${year}.xlsx`);
}

export function exportMonthlyAttendancePdf(
  records: MonthlyAttendanceRecord[],
  monthLabel: string,
  year: number
) {
  const doc = new jsPDF({ orientation: "landscape" });
  doc.setFontSize(14);
  doc.text(`REKAP ABSENSI BULANAN - ${monthLabel.toUpperCase()} ${year}`, 14, 15);
  doc.setFontSize(9);
  doc.text("FieldForce Hub • GFF Blesscom East Java Bali Nusra", 14, 21);

  autoTable(doc, {
    startY: 26,
    head: [["No", "Nama Manpower", "Role", "Area", "HK", "DRC", "CUTI", "OFF", "SKD", "Total"]],
    body: records.map((r, idx) => [
      idx + 1,
      r.name,
      r.role,
      r.area,
      r.hk,
      r.drc,
      r.cuti,
      r.off,
      r.s,
      r.total,
    ]),
    styles: { fontSize: 8 },
  });
  doc.save(`Attendance_Rekap_${monthLabel}_${year}.pdf`);
}

// =========================================================================
// 2. LEAVE / SKD / ADJUSTMENT PDF & EXCEL & ZIP
// =========================================================================
export function generateLeaveLetterPdfBlob(req: LeaveRequest): Blob {
  const doc = new jsPDF();
  doc.setFontSize(15);
  doc.text("SURAT PENGAJUAN OPERASIONAL LAPANGAN", 105, 18, { align: "center" });
  doc.setFontSize(10);
  doc.text("GFF Blesscom • Area East Java Bali Nusra", 105, 24, { align: "center" });
  doc.line(14, 28, 196, 28);

  autoTable(doc, {
    startY: 34,
    theme: "grid",
    head: [["Atribut Dokumen", "Keterangan"]],
    body: [
      ["Nomor Pengajuan", req.id],
      ["Jenis Pengajuan", req.typeLabel],
      ["Nama Manpower", req.employee],
      ["Role / Jabatan", req.role],
      ["Area Penugasan", req.area],
      ["Tanggal / Periode", req.dates],
      ["Jumlah Hari", `${req.days} hari`],
      ["Alasan", req.reason],
      ["Status Saat Ini", req.status],
      ["Lampiran Bukti", req.evidenceUrl || "-"],
    ],
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 140;
  doc.setFontSize(10);
  doc.text("Otorisasi & Tanda Tangan:", 14, finalY + 14);

  autoTable(doc, {
    startY: finalY + 18,
    head: [["Pemohon", "Field Coordinator (FC)", "Head Office (HO - Manual)"]],
    body: [
      [
        `\n\n\n${req.employee}\n(${req.role})`,
        `\n${req.fcSignature || "(Menunggu Review)"}\n\nSiti Firdaus\n(Field Coordinator)`,
        `\n${req.hoSignatureUploaded ? "[SCAN TTD HO TERUPLOAD]" : "(TTD Basah / Manual)"}\n\nManagement HO\n(GFF Blesscom)`,
      ],
    ],
    styles: { halign: "center", minCellHeight: 28 },
  });

  return doc.output("blob");
}

export function downloadLeaveLetterPdf(req: LeaveRequest) {
  const blob = generateLeaveLetterPdfBlob(req);
  const safeName = req.employee.replace(/[^a-zA-Z0-9]+/g, "_");
  triggerDownload(blob, `${req.typeLabel.replace(/\s+/g, "_")}_${req.role}_${safeName}_${req.id}.pdf`);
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

export async function downloadDocumentsZip(requests: LeaveRequest[]) {
  const zip = new JSZip();
  requests.forEach((r) => {
    const safeName = r.employee.replace(/[^a-zA-Z0-9]+/g, "_");
    const fileName = `${r.typeLabel.replace(/\s+/g, "_")}_${r.role}_${safeName}_${r.id}.pdf`;
    zip.file(fileName, generateLeaveLetterPdfBlob(r));
  });
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `Dokumen_Cuti_SKD_${new Date().toISOString().slice(0, 10)}.zip`);
}

// =========================================================================
// 3. SKP OTOMATIS: PDF, ZIP, TEMPLATE EXCEL, PARSER, REKAP EXCEL/PDF
// =========================================================================
export function generateSkpPdfBlob(skp: SkpDocument): Blob {
  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.text("SURAT KESEPAKATAN PROGRAM (SKP)", 105, 18, { align: "center" });
  doc.setFontSize(10);
  doc.text(`Jenis SKP: ${skp.programType.toUpperCase()} • Nomor: ${skp.skpNumber}`, 105, 25, {
    align: "center",
  });
  doc.line(14, 29, 196, 29);

  autoTable(doc, {
    startY: 34,
    theme: "grid",
    head: [["Field SKP", "Detail Program"]],
    body: [
      ["Nomor SKP", skp.skpNumber],
      ["Nama Toko", skp.store],
      ["Nama Kota", skp.city],
      ["Jenis Program", skp.programType],
      ["Promo", skp.program],
      ["Nomor TA", skp.taNumber || "-"],
      ["Mekanisme", skp.mechanism || "-"],
      ["Periode", `${skp.periodStart} s/d ${skp.periodEnd}`],
      ["Nomor Budget", skp.budgetNumber],
      ["Nominal Budget", currency.format(skp.budgetAmount)],
      ["Territory Sales (TS)", skp.ts],
      ["Salesman PIC", skp.salesman],
      ["Status Dokumen", skp.status],
    ],
    styles: { fontSize: 9 },
  });

  const afterInfoY = (doc as any).lastAutoTable?.finalY || 135;
  doc.setFontSize(10);
  doc.text("Daftar Produk SKU Terpilih:", 14, afterInfoY + 10);

  autoTable(doc, {
    startY: afterInfoY + 13,
    head: [["No", "Barcode", "Item Name"]],
    body:
      skp.selectedSkus.length > 0
        ? skp.selectedSkus.map((s, idx) => [idx + 1, s.barcode, s.itemName])
        : [["-", "-", "Belum ada SKU dipilih"]],
    styles: { fontSize: 8.5 },
  });

  const signY = (doc as any).lastAutoTable?.finalY || 195;
  autoTable(doc, {
    startY: signY + 10,
    head: [["Disiapkan Oleh (FC)", "Menyetujui (Territory Sales)", "Pelaksana (Salesman)"]],
    body: [
      [
        "\n\nSiti Firdaus\n(Field Coordinator)",
        `\n${skp.tsSignature ? `[TTD DIGITAL: ${skp.tsSignature}]` : "(Belum TTD TS)"}\n\n${skp.ts}`,
        `\n\n${skp.salesman}\n(Salesman PIC)`,
      ],
    ],
    styles: { halign: "center", minCellHeight: 24, fontSize: 8.5 },
  });

  return doc.output("blob");
}

export function downloadSkpPdf(skp: SkpDocument) {
  const blob = generateSkpPdfBlob(skp);
  const safeStore = skp.store.replace(/[^a-zA-Z0-9]+/g, "_");
  triggerDownload(blob, `${skp.skpNumber}_${safeStore}.pdf`);
}

export async function downloadSkpZip(skpList: SkpDocument[]) {
  const zip = new JSZip();
  skpList.forEach((skp) => {
    const safeStore = skp.store.replace(/[^a-zA-Z0-9]+/g, "_");
    zip.file(`${skp.skpNumber}_${safeStore}.pdf`, generateSkpPdfBlob(skp));
  });
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `SKP_Bundle_${new Date().toISOString().slice(0, 7)}.zip`);
}

export function exportSkpRekapExcel(skpList: SkpDocument[]) {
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
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap_Program_SKP");
  XLSX.writeFile(wb, `Rekap_Program_SKP_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportSkpRekapPdf(skpList: SkpDocument[]) {
  const doc = new jsPDF({ orientation: "landscape" });
  doc.setFontSize(14);
  doc.text("DASHBOARD REKAP PROGRAM SKP", 14, 15);
  autoTable(doc, {
    startY: 22,
    head: [
      ["No SKP", "Toko", "Kota", "Program", "Budget", "TS", "Salesman", "Status", "Klaim", "Nominal Klaim", "Alasan"],
    ],
    body: skpList.map((d) => [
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
    ]),
    styles: { fontSize: 7.5 },
  });
  doc.save(`Rekap_Program_SKP_${new Date().toISOString().slice(0, 10)}.pdf`);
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
      return {
        store: String(r["Nama Toko"] || r["store"] || r["nama_toko"] || ""),
        city: String(r["Kota"] || r["city"] || r["kota"] || "Surabaya"),
        programType,
        program: String(r["Promo"] || r["program"] || programType),
        taNumber: String(r["Nomor TA"] || r["ta_number"] || ""),
        mechanism: String(r["Mekanisme"] || r["mechanism"] || ""),
        periodStart: String(r["Periode Mulai"] || r["period_start"] || "2026-10-01"),
        periodEnd: String(r["Periode Selesai"] || r["period_end"] || "2026-10-31"),
        budgetNumber: String(r["Nomor Budget"] || r["budget_number"] || "BG-2026-NEW"),
        budgetAmount: Number(r["Nominal Budget"] || r["budget_amount"] || 0),
        salesman: String(r["Salesman"] || r["salesman"] || "Mochamad Hanif Aziz"),
      };
    });
}

// =========================================================================
// 4. PROGRAM TRACKER EXCEL (DENGAN LINK FOTO)
// =========================================================================
export function exportProgramTrackerExcel(items: ProgramTrackerItem[]) {
  const rows = items.map((item, idx) => ({
    No: idx + 1,
    ID: item.id,
    "Nama Toko": item.store,
    Kota: item.city,
    Program: item.program,
    Periode: item.period || "-",
    "Budget (Rp)": item.budgetAmount || 0,
    TS: item.tsName || "-",
    "Manpower PIC": item.owner,
    Role: item.ownerRole || "-",
    "Status Verifikasi": item.verificationStatus || "Menunggu Verifikasi",
    Keterangan: item.notes,
    "Link Foto": (item.photoKeys?.length ? item.photoKeys : item.photos).join(" | "),
    "Terakhir Diperbarui": item.lastUpdated,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Program_Tracker");
  XLSX.writeFile(wb, `Program_Tracker_Dokumentasi_${new Date().toISOString().slice(0, 10)}.xlsx`);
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

  doc.setFontSize(14);
  doc.text("KOMPILASI NOTA KLAIM EXPENSES PER ORANG", 105, 16, { align: "center" });
  doc.setFontSize(10);
  doc.text(`Nama: ${employeeName} • Periode: ${periodLabel}`, 14, 25);
  doc.text(`Total Klaim: ${currency.format(total)} (${userClaims.length} transaksi)`, 14, 31);

  autoTable(doc, {
    startY: 36,
    head: [["No", "Tanggal", "Jenis", "Nominal", "Status", "Catatan / Bukti"]],
    body: userClaims.map((c, idx) => [
      idx + 1,
      c.date,
      c.type,
      currency.format(c.amount),
      c.status,
      c.notes || c.receiptName || c.receiptPhoto || "-",
    ]),
    styles: { fontSize: 8.5 },
  });

  // Lampirkan gambar nota asli dari IndexedDB jika tersedia
  let cursorY = ((doc as any).lastAutoTable?.finalY || 90) + 12;
  for (let i = 0; i < userClaims.length; i++) {
    const c = userClaims[i];
    const key = c.receiptKey || c.receiptPhoto;
    const dataUrl = await getMediaLocally(key);
    if (dataUrl && dataUrl.startsWith("data:image/")) {
      if (cursorY > 220) {
        doc.addPage();
        cursorY = 20;
      }
      doc.setFontSize(9);
      doc.text(
        `Lampiran Nota #${i + 1}: ${c.type} (${c.date}) - ${currency.format(c.amount)}`,
        14,
        cursorY
      );
      try {
        const format = dataUrl.includes("image/png") ? "PNG" : "JPEG";
        doc.addImage(dataUrl, format, 14, cursorY + 4, 80, 55);
      } catch {
        doc.text("[Gambar nota tersimpan]", 14, cursorY + 8);
      }
      cursorY += 66;
    }
  }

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

export async function downloadExpensesFcZip(
  claims: ExpenseClaim[],
  cashAdvance: number,
  periodLabel: string
) {
  const zip = new JSZip();
  const wb = buildExpensesWorkbook(claims, cashAdvance, periodLabel);
  const xlsxOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  zip.file(`Project_Expenses_GFF_Blesscom_${periodLabel.replace(/\s+/g, "_")}.xlsx`, xlsxOut);

  const uniqueEmployees = Array.from(
    new Set(claims.filter((c) => c.amount > 0).map((c) => c.employee))
  );
  for (const emp of uniqueEmployees) {
    const pdfBlob = await generatePersonalExpensePdfBlob(emp, claims, periodLabel);
    const safeEmp = emp.replace(/[^a-zA-Z0-9]+/g, "_");
    zip.file(`PDF_Per_Orang/${safeEmp}.pdf`, pdfBlob);
  }

  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `Rekap_Expenses_FC_${periodLabel.replace(/\s+/g, "_")}.zip`);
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
  doc.setFontSize(14);
  doc.text("REKAP PELANGGARAN MANPOWER", 14, 16);
  autoTable(doc, {
    startY: 22,
    head: [["ID", "Manpower", "Role", "Tanggal", "Kategori", "Tingkat", "Deskripsi"]],
    body: items.map((v) => [
      v.id,
      v.employee,
      v.role,
      v.date,
      v.category,
      v.severity,
      v.description,
    ]),
    styles: { fontSize: 8 },
  });
  doc.save(`Rekap_Pelanggaran_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export interface PersonalSummaryExport {
  employeeName: string;
  userCode: string;
  role: string;
  area: string;
  periodLabel: string;
  attendanceCount: number;
  hkTotal: number;
  leaveRemaining: number;
  leaveUsed: number;
  leaves: LeaveRequest[];
  skps: SkpDocument[];
  expenses: ExpenseClaim[];
  violations: ViolationRecord[];
}

export function exportPersonalReportPdf(summary: PersonalSummaryExport) {
  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.text("LAPORAN PERSONAL MANPOWER (REPORT PER ORANG)", 105, 16, { align: "center" });
  doc.setFontSize(10);
  doc.text(
    `${summary.employeeName} (${summary.userCode}) • ${summary.role} • Area ${summary.area}`,
    105,
    23,
    { align: "center" }
  );

  autoTable(doc, {
    startY: 30,
    head: [["Ringkasan", "Nilai"]],
    body: [
      ["Periode", summary.periodLabel],
      ["Check-in / Hari Kerja (HK)", `${summary.attendanceCount} check-in / ${summary.hkTotal} HK`],
      ["Sisa Saldo Cuti Tahunan", `${summary.leaveRemaining} hari (Terpakai: ${summary.leaveUsed} hari)`],
      ["Total Pengajuan Cuti / SKD / Tukar Off", `${summary.leaves.length} dokumen`],
      ["Program SKP Terkait", `${summary.skps.length} SKP`],
      [
        "Total Klaim Expenses",
        currency.format(summary.expenses.reduce((s, e) => s + e.amount, 0)),
      ],
      ["Catatan Pelanggaran", `${summary.violations.length} catatan`],
    ],
  });

  const y1 = ((doc as any).lastAutoTable?.finalY || 100) + 10;
  doc.text("Riwayat Cuti / SKD / Adjustment:", 14, y1);
  autoTable(doc, {
    startY: y1 + 3,
    head: [["ID", "Jenis", "Tanggal", "Durasi", "Status"]],
    body: summary.leaves.length
      ? summary.leaves.map((l) => [l.id, l.typeLabel, l.dates, `${l.days} hr`, l.status])
      : [["-", "Tidak ada pengajuan", "-", "-", "-"]],
    styles: { fontSize: 8 },
  });

  const y2 = ((doc as any).lastAutoTable?.finalY || 150) + 10;
  doc.text("Riwayat Klaim Expenses:", 14, y2);
  autoTable(doc, {
    startY: y2 + 3,
    head: [["ID", "Tanggal", "Kategori", "Nominal", "Status"]],
    body: summary.expenses.length
      ? summary.expenses.map((e) => [e.id, e.date, e.type, currency.format(e.amount), e.status])
      : [["-", "Belum ada klaim", "-", "-", "-"]],
    styles: { fontSize: 8 },
  });

  const safeName = summary.employeeName.replace(/[^a-zA-Z0-9]+/g, "_");
  doc.save(`Report_Personal_${safeName}.pdf`);
}

export function exportPersonalReportExcel(summary: PersonalSummaryExport) {
  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet([
    {
      Nama: summary.employeeName,
      Kode: summary.userCode,
      Role: summary.role,
      Area: summary.area,
      "Hari Kerja (HK)": summary.hkTotal,
      "Sisa Saldo Cuti": summary.leaveRemaining,
      "Total Pengajuan Izin": summary.leaves.length,
      "Total SKP": summary.skps.length,
      "Total Klaim Expenses": summary.expenses.reduce((s, e) => s + e.amount, 0),
      "Catatan Pelanggaran": summary.violations.length,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Ringkasan_Personal");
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
  const safeName = summary.employeeName.replace(/[^a-zA-Z0-9]+/g, "_");
  XLSX.writeFile(wb, `Report_Personal_${safeName}.xlsx`);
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
