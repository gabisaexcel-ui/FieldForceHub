import { useEffect, useState } from "react";

export function formatRupiahDigits(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const clean = Math.max(0, Math.round(value));
  return clean.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function parseRupiahDigits(raw: string): number | null {
  const digits = raw.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? num : null;
}

interface RupiahInputProps {
  value: number | null | undefined;
  onChange: (value: number) => void;
  onChangeNullable?: (value: number | null) => void;
  allowEmpty?: boolean;
  placeholder?: string;
  readOnly?: boolean;
  required?: boolean;
  min?: number;
  className?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
}

export function RupiahInput({
  value,
  onChange,
  onChangeNullable,
  allowEmpty = false,
  placeholder = "0",
  readOnly = false,
  required = false,
  min,
  className = "",
  autoFocus = false,
  onEnter,
}: RupiahInputProps) {
  const [text, setText] = useState<string>(() =>
    value === null || value === undefined || (allowEmpty && value === 0)
      ? ""
      : formatRupiahDigits(value)
  );
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (focused) return;
    if (value === null || value === undefined) {
      setText("");
    } else if (allowEmpty && value === 0) {
      setText("");
    } else {
      setText(formatRupiahDigits(value));
    }
  }, [value, focused, allowEmpty]);

  return (
    <div
      className={`rp-input-wrap ${readOnly ? "readonly" : ""} ${
        focused ? "focused" : ""
      } ${className}`}
    >
      <span className="rp-input-prefix">Rp</span>
      <input
        type="text"
        inputMode="numeric"
        autoFocus={autoFocus}
        readOnly={readOnly}
        required={required}
        placeholder={placeholder}
        value={text}
        onFocus={(e) => {
          setFocused(true);
          if (text === "0") {
            setText("");
          } else {
            // Select all on focus when default value so typing replaces cleanly
            const target = e.currentTarget;
            requestAnimationFrame(() => target.select());
          }
        }}
        onBlur={() => {
          setFocused(false);
          const parsed = parseRupiahDigits(text);
          if (parsed === null) {
            if (allowEmpty) {
              setText("");
              onChangeNullable?.(null);
              onChange(0);
            } else {
              const fallback = min !== undefined ? min : 0;
              setText(fallback > 0 ? formatRupiahDigits(fallback) : "0");
              onChange(fallback);
              onChangeNullable?.(fallback);
            }
          } else {
            const clamped = min !== undefined && parsed < min ? min : parsed;
            setText(formatRupiahDigits(clamped));
            onChange(clamped);
            onChangeNullable?.(clamped);
          }
        }}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
          if (!digits) {
            setText("");
            onChangeNullable?.(null);
            onChange(0);
            return;
          }
          const num = Number(digits);
          setText(formatRupiahDigits(num));
          onChange(num);
          onChangeNullable?.(num);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
    </div>
  );
}

interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  placeholder?: string;
  suffix?: string;
  readOnly?: boolean;
  required?: boolean;
  style?: React.CSSProperties;
  className?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  placeholder = "0",
  suffix,
  readOnly = false,
  required = false,
  style,
  className = "",
  autoFocus = false,
  onEnter,
}: NumberInputProps) {
  const [text, setText] = useState<string>(() =>
    Number.isFinite(value) ? String(value) : ""
  );
  const [focused, setFocused] = useState(false);

  // Sync external updates (e.g., preset buttons like H-1 Jam / H-2 Jam / Bebas)
  useEffect(() => {
    const parsedLocal = text === "" ? null : Number(text);
    if (!focused || (parsedLocal !== null && parsedLocal !== value)) {
      setText(Number.isFinite(value) ? String(value) : "");
    }
  }, [value, focused]);

  return (
    <div
      className={`num-input-wrap ${suffix ? "has-suffix" : ""} ${
        readOnly ? "readonly" : ""
      } ${focused ? "focused" : ""} ${className}`}
      style={style}
    >
      <input
        type="text"
        inputMode="numeric"
        autoFocus={autoFocus}
        readOnly={readOnly}
        required={required}
        placeholder={placeholder}
        value={text}
        onFocus={(e) => {
          setFocused(true);
          if (text === "0") {
            setText("");
          } else {
            const target = e.currentTarget;
            requestAnimationFrame(() => target.select());
          }
        }}
        onBlur={() => {
          setFocused(false);
          const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
          if (!digits) {
            const fallback = min !== undefined ? min : 0;
            setText(String(fallback));
            onChange(fallback);
            return;
          }
          let num = Number(digits);
          if (min !== undefined && num < min) num = min;
          if (max !== undefined && num > max) num = max;
          setText(String(num));
          onChange(num);
        }}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
          setText(digits);
          if (!digits) {
            return;
          }
          let num = Number(digits);
          if (max !== undefined && num > max) {
            num = max;
            setText(String(num));
          }
          onChange(num);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
      {suffix && <span className="num-input-suffix">{suffix}</span>}
    </div>
  );
}
