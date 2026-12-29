import { Check, Eraser, PenTool, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  deleteUserSignature,
  fetchUserSignatures,
  findUserSignatureDataUrl,
  getUserSignaturesSync,
  uploadAndSaveUserSignature,
} from "../lib/orgConfigService";
import type { DemoAccount } from "../types";

interface InlineSignaturePickerProps {
  account: DemoAccount;
  label?: string;
  helperText?: string;
  required?: boolean;
  onSignatureChange?: (dataUrl: string | null) => void;
  onToast?: (msg: string) => void;
}

/**
 * Komponen TTD Digital Inline yang dapat langsung digunakan di:
 * - Form Pengajuan Cuti/Izin (Pemohon)
 * - Modal Persetujuan Cuti/Izin (FC)
 * - Modal Tanda Tangan Digital TS (SKP)
 * Mendukung Upload File PNG/JPG maupun Gambar TTD Langsung di Canvas, otomatis tersimpan ke profil TTD user.
 */
export function InlineSignaturePicker({
  account,
  label = "Tanda Tangan Digital",
  helperText,
  required = false,
  onSignatureChange,
  onToast,
}: InlineSignaturePickerProps) {
  const userCode = account.code || account.username || account.id;
  const [sigUrl, setSigUrl] = useState<string | null>(() =>
    findUserSignatureDataUrl({ userCode, name: account.name })
  );
  const [drawOpen, setDrawOpen] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    let active = true;
    const syncSig = () => {
      const found = findUserSignatureDataUrl({ userCode, name: account.name });
      if (active) {
        setSigUrl(found);
        onSignatureChange?.(found);
      }
    };
    syncSig();
    void fetchUserSignatures().then(() => syncSig());
    window.addEventListener("fieldforce:data-changed", syncSig);
    return () => {
      active = false;
      window.removeEventListener("fieldforce:data-changed", syncSig);
    };
  }, [userCode, account.name]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    if (!file.type.startsWith("image/")) {
      setErrorMsg("File TTD harus berupa gambar (PNG/JPG).");
      e.target.value = "";
      return;
    }
    setSaving(true);
    try {
      await uploadAndSaveUserSignature(
        {
          userCode,
          userName: account.name,
          userRole: account.role,
        },
        file,
        account.name
      );
      const updated = findUserSignatureDataUrl({ userCode, name: account.name });
      setSigUrl(updated);
      onSignatureChange?.(updated);
      setDrawOpen(false);
      onToast?.(`Tanda tangan ${account.name} berhasil disimpan & otomatis terpasang di PDF.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menyimpan gambar TTD.");
    } finally {
      setSaving(false);
      e.target.value = "";
    }
  };

  const getCanvasPoint = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): { x: number; y: number } => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setHasStroke(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const handleSaveCanvasSignature = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStroke) {
      setErrorMsg("Silakan goreskan tanda tangan Anda pada kotak terlebih dahulu.");
      return;
    }
    setErrorMsg(null);
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/png")
      );
      if (!blob) throw new Error("Gagal membuat gambar tanda tangan.");
      const safeName = account.name.replace(/[^a-zA-Z0-9_-]/g, "_") || "user";
      const file = new File([blob], `TTD_${safeName}.png`, { type: "image/png" });
      await uploadAndSaveUserSignature(
        {
          userCode,
          userName: account.name,
          userRole: account.role,
        },
        file,
        account.name
      );
      const updated = findUserSignatureDataUrl({ userCode, name: account.name });
      setSigUrl(updated);
      onSignatureChange?.(updated);
      setDrawOpen(false);
      setHasStroke(false);
      onToast?.(`Tanda tangan ${account.name} berhasil disimpan & otomatis terpasang di PDF.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menyimpan tanda tangan.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSig = async () => {
    const existing = getUserSignaturesSync().find(
      (s) =>
        s.userCode.toLowerCase() === userCode.toLowerCase() ||
        s.userName.toLowerCase() === account.name.toLowerCase()
    );
    if (!existing) return;
    setSaving(true);
    try {
      await deleteUserSignature(existing.id, account.name);
      setSigUrl(null);
      onSignatureChange?.(null);
      onToast?.("Gambar TTD dihapus.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: 12,
        border: `1px solid ${sigUrl ? "#bfdbfe" : required ? "#fcd34d" : "#e2e8f0"}`,
        background: sigUrl ? "#f8fbff" : required ? "#fffbeb" : "#f8fafc",
        marginBottom: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <div>
          <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
            {label} {required && <span style={{ color: "#dc2626" }}>*</span>}
          </strong>
          {helperText && (
            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>{helperText}</div>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }}
            onChange={(e) => void handleUploadFile(e)}
          />
          <button
            type="button"
            className="btn-table-action outline"
            disabled={saving}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} /> {sigUrl ? "Ganti Upload" : "Upload TTD"}
          </button>
          <button
            type="button"
            className={`btn-table-action ${drawOpen ? "primary" : "outline"}`}
            disabled={saving}
            onClick={() => {
              setDrawOpen((v) => !v);
              setHasStroke(false);
              setErrorMsg(null);
            }}
          >
            <PenTool size={12} /> {drawOpen ? "Tutup Canvas" : "Gambar TTD"}
          </button>
          {sigUrl && (
            <button
              type="button"
              className="btn-table-action danger"
              disabled={saving}
              onClick={() => void handleDeleteSig()}
              title="Hapus gambar TTD"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {sigUrl && !drawOpen && (
        <div className="org-sig-canvas-box" style={{ height: 76, background: "#ffffff" }}>
          <img src={sigUrl} alt={`TTD ${account.name}`} />
        </div>
      )}

      {!sigUrl && !drawOpen && (
        <div
          style={{
            fontSize: 12,
            color: required ? "#92400e" : "#64748b",
            padding: "8px 10px",
            borderRadius: 8,
            background: "#ffffff",
            border: "1px dashed #cbd5e1",
          }}
        >
          Belum ada gambar TTD untuk <strong>{account.name}</strong>. Klik{" "}
          <strong>Upload TTD</strong> (PNG/JPG) atau <strong>Gambar TTD</strong> di atas agar tanda
          tangan asli langsung tampil di dokumen PDF.
        </div>
      )}

      {drawOpen && (
        <div style={{ marginTop: 6 }}>
          <div
            style={{
              background: "#ffffff",
              border: "1.5px dashed #93c5fd",
              borderRadius: 10,
              overflow: "hidden",
              touchAction: "none",
            }}
          >
            <canvas
              ref={canvasRef}
              width={560}
              height={170}
              style={{
                width: "100%",
                height: 135,
                display: "block",
                cursor: "crosshair",
                touchAction: "none",
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginTop: 8,
              flexWrap: "wrap",
            }}
          >
            <small className="muted-text">Goreskan tanda tangan di kotak putih (bisa mouse / jari).</small>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn-table-action outline"
                disabled={saving}
                onClick={handleClearCanvas}
              >
                <Eraser size={12} /> Bersihkan
              </button>
              <button
                type="button"
                className="btn-table-action green"
                disabled={saving || !hasStroke}
                onClick={() => void handleSaveCanvasSignature()}
              >
                <Check size={12} /> {saving ? "Menyimpan..." : "Simpan TTD"}
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div style={{ marginTop: 6, fontSize: 11.5, color: "#dc2626", fontWeight: 600 }}>
          {errorMsg}
        </div>
      )}
    </div>
  );
}
