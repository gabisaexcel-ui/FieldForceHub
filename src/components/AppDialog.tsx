import { AlertTriangle, CheckCircle2, HelpCircle, Info, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NumberInput, RupiahInput } from "./NumericInput";

export type DialogTone = "info" | "warning" | "danger" | "error" | "success";

interface BaseDialogRequest {
  title: string;
  message: string;
  tone?: DialogTone;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
}

interface AlertDialogRequest extends BaseDialogRequest {
  kind: "alert";
  resolve: () => void;
}

interface ConfirmDialogRequest extends BaseDialogRequest {
  kind: "confirm";
  resolve: (accepted: boolean) => void;
}

interface PromptDialogRequest extends BaseDialogRequest {
  kind: "prompt";
  defaultValue?: string;
  placeholder?: string;
  inputType?: "text" | "number" | "textarea" | "rupiah";
  required?: boolean;
  resolve: (value: string | null) => void;
}

type DialogRequest = AlertDialogRequest | ConfirmDialogRequest | PromptDialogRequest;

type DialogListener = (req: DialogRequest) => void;

const listeners = new Set<DialogListener>();

function enqueueDialog(req: DialogRequest) {
  if (listeners.size === 0) {
    // Fallback jika host belum mounted
    if (req.kind === "alert") req.resolve();
    else if (req.kind === "confirm") req.resolve(false);
    else req.resolve(null);
    return;
  }
  listeners.forEach((fn) => fn(req));
}

export function appAlert(
  options: Omit<BaseDialogRequest, "cancelLabel"> | string
): Promise<void> {
  const normalized: Omit<BaseDialogRequest, "cancelLabel"> =
    typeof options === "string"
      ? { title: "Informasi", message: options, tone: "warning" }
      : options;
  return new Promise<void>((resolve) => {
    enqueueDialog({
      kind: "alert",
      tone: "info",
      confirmLabel: "Mengerti",
      ...normalized,
      resolve,
    });
  });
}

export function appConfirm(options: BaseDialogRequest): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    enqueueDialog({
      kind: "confirm",
      tone: "warning",
      confirmLabel: "Ya, Lanjutkan",
      cancelLabel: "Batal",
      ...options,
      resolve,
    });
  });
}

export function appPrompt(
  options: BaseDialogRequest & {
    defaultValue?: string;
    placeholder?: string;
    inputType?: "text" | "number" | "textarea" | "rupiah";
    required?: boolean;
  }
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    enqueueDialog({
      kind: "prompt",
      tone: "info",
      confirmLabel: "Simpan",
      cancelLabel: "Batal",
      ...options,
      resolve,
    });
  });
}

export function AppDialogHost() {
  const [queue, setQueue] = useState<DialogRequest[]>([]);
  const [inputVal, setInputVal] = useState("");
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const handler: DialogListener = (req) => {
      setQueue((prev) => [...prev, req]);
    };
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  const current = queue[0] || null;

  useEffect(() => {
    if (!current) return;
    if (current.kind === "prompt") {
      setInputVal(current.defaultValue ?? "");
      const t = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
  }, [current]);

  const dismiss = (accepted: boolean) => {
    if (!current) return;
    setQueue((prev) => prev.slice(1));
    if (current.kind === "alert") {
      current.resolve();
    } else if (current.kind === "confirm") {
      current.resolve(accepted);
    } else {
      current.resolve(accepted ? inputVal : null);
    }
  };

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!current) return null;

  const tone = current.tone || "info";
  const isDanger = tone === "danger" || tone === "error";

  const renderIcon = () => {
    if (tone === "danger" || tone === "error") return <ShieldAlert size={22} />;
    if (tone === "warning") return <AlertTriangle size={22} />;
    if (tone === "success") return <CheckCircle2 size={22} />;
    if (current.kind === "confirm") return <HelpCircle size={22} />;
    return <Info size={22} />;
  };

  return createPortal(
    <div
      className="modal-backdrop app-dialog-backdrop"
      onClick={() => dismiss(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-dialog-title"
    >
      <div
        className={`modal-card app-dialog-card tone-${tone}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="app-dialog-header">
          <div className={`app-dialog-icon-badge tone-${tone}`}>{renderIcon()}</div>
          <div className="app-dialog-head-text">
            <h3 id="app-dialog-title">{current.title}</h3>
            <p>{current.message}</p>
          </div>
          <button
            type="button"
            className="close-btn"
            onClick={() => dismiss(false)}
            aria-label="Tutup dialog"
          >
            <X size={17} />
          </button>
        </div>

        {current.details && current.details.length > 0 && (
          <ul className="app-dialog-details">
            {current.details.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}

        {current.kind === "prompt" && (
          <div className="input-group" style={{ marginBottom: 4 }}>
            {current.inputType === "textarea" ? (
              <textarea
                ref={(el) => {
                  inputRef.current = el;
                }}
                rows={3}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                placeholder={current.placeholder || "Ketik di sini..."}
              />
            ) : current.inputType === "rupiah" ? (
              <RupiahInput
                autoFocus
                value={inputVal ? Number(inputVal) : 0}
                onChange={(num) => setInputVal(String(num))}
                placeholder={current.placeholder || "0"}
                onEnter={() => {
                  if (!current.required || inputVal.trim()) dismiss(true);
                }}
              />
            ) : current.inputType === "number" ? (
              <NumberInput
                autoFocus
                value={inputVal ? Number(inputVal) : 0}
                onChange={(num) => setInputVal(String(num))}
                placeholder={current.placeholder || "0"}
                onEnter={() => {
                  if (!current.required || inputVal.trim()) dismiss(true);
                }}
              />
            ) : (
              <input
                ref={(el) => {
                  inputRef.current = el;
                }}
                type={current.inputType || "text"}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                placeholder={current.placeholder || "Ketik di sini..."}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!current.required || inputVal.trim()) dismiss(true);
                  }
                }}
              />
            )}
          </div>
        )}

        <div className="app-dialog-actions">
          {current.kind !== "alert" && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => dismiss(false)}
            >
              {current.cancelLabel || "Batal"}
            </button>
          )}
          <button
            type="button"
            className={`btn-primary-action ${isDanger ? "danger" : ""}`}
            disabled={current.kind === "prompt" && current.required && !inputVal.trim()}
            onClick={() => dismiss(true)}
          >
            {current.confirmLabel || (current.kind === "alert" ? "Mengerti" : "Ya, Lanjutkan")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
