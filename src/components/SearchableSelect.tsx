import { Check, ChevronDown, Search, X } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  clearable?: boolean;
  clearValue?: string;
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  id?: string;
  icon?: React.ReactNode;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Cari pilihan...",
  emptyLabel = "Pilih...",
  disabled = false,
  clearable = false,
  clearValue = "ALL",
  compact = false,
  className = "",
  style,
  ariaLabel,
  id,
  icon,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [popoverRect, setPopoverRect] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estimatedHeight = Math.min(280, Math.max(120, options.length * 40 + 52));
    const openUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const width = Math.max(rect.width, 220);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);

    setPopoverRect({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      width,
      openUp,
    });
  }, [options.length]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    updatePosition();
    const timer = setTimeout(() => inputRef.current?.focus(), 20);

    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onReposition = () => updatePosition();

    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updatePosition]);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q)
    );
  }, [options, query]);

  const handleSelect = (val: string) => {
    onChange(val);
    setOpen(false);
  };

  return (
    <div
      className={`searchable-select-wrap ${compact ? "compact" : ""} ${className}`}
      style={style}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className={`searchable-select-trigger ${compact ? "compact" : ""} ${open ? "open" : ""}`}
        onClick={() => !disabled && setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
      >
        {icon && <span className="ss-lead-icon">{icon}</span>}
        <span className="ss-trigger-label">
          {selectedOption ? (
            <>
              <strong title={selectedOption.label}>{selectedOption.label}</strong>
              {selectedOption.badge && (
                <span className="ss-inline-role">{selectedOption.badge}</span>
              )}
            </>
          ) : (
            <span className="muted-text">{emptyLabel}</span>
          )}
        </span>
        {clearable && !disabled && value !== clearValue && (
          <span
            role="button"
            tabIndex={0}
            className="ss-clear-btn"
            aria-label="Reset pilihan"
            onClick={(e) => {
              e.stopPropagation();
              onChange(clearValue);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange(clearValue);
              }
            }}
          >
            <X size={12} />
          </span>
        )}
        <ChevronDown size={14} className={`ss-chevron ${open ? "rotated" : ""}`} />
      </button>

      {open &&
        popoverRect &&
        createPortal(
          <div
            ref={popoverRef}
            className={`searchable-select-popover ss-portal-popover ${popoverRect.openUp ? "open-up" : ""}`}
            role="listbox"
            style={{
              position: "fixed",
              top: popoverRect.top,
              left: popoverRect.left,
              width: popoverRect.width,
              transform: popoverRect.openUp ? "translateY(-100%)" : undefined,
            }}
          >
            <div className="ss-search-box">
              <Search size={14} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filtered.length > 0) {
                    e.preventDefault();
                    handleSelect(filtered[0].value);
                  }
                }}
                placeholder={placeholder}
              />
              {query && (
                <button
                  type="button"
                  className="ss-query-clear"
                  onClick={() => setQuery("")}
                  aria-label="Bersihkan pencarian"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="ss-options-list">
              {filtered.length === 0 ? (
                <div className="ss-empty-state">
                  Tidak ada pilihan yang cocok dengan "{query}".
                </div>
              ) : (
                filtered.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={`${opt.value}-${opt.label}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`ss-option-item ${isSelected ? "active" : ""}`}
                      onClick={() => handleSelect(opt.value)}
                    >
                      <div className="ss-opt-text">
                        <strong>{opt.label}</strong>
                        {opt.sublabel && <small>{opt.sublabel}</small>}
                      </div>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        {opt.badge && (
                          <span className={`role-tag-pill ${opt.badge.toLowerCase()}`}>
                            {opt.badge}
                          </span>
                        )}
                        {isSelected && <Check size={14} className="text-blue" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

interface SearchableMultiSelectProps {
  options: SearchableOption[];
  values: string[];
  onChange: (values: string[]) => void;
  allLabel: string;
  pluralNoun: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  icon?: React.ReactNode;
}

export function SearchableMultiSelect({
  options,
  values,
  onChange,
  allLabel,
  pluralNoun,
  placeholder = "Cari pilihan...",
  disabled = false,
  compact = false,
  className = "",
  style,
  ariaLabel,
  icon,
}: SearchableMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [popoverRect, setPopoverRect] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estimatedHeight = Math.min(310, Math.max(150, options.length * 40 + 88));
    const openUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const width = Math.max(rect.width, 250);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);

    setPopoverRect({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      width,
      openUp,
    });
  }, [options.length]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    updatePosition();
    const timer = setTimeout(() => inputRef.current?.focus(), 20);

    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onReposition = () => updatePosition();

    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updatePosition]);

  const selectedSet = useMemo(() => new Set(values), [values]);

  const selectedOptions = useMemo(
    () => options.filter((o) => selectedSet.has(o.value)),
    [options, selectedSet]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q)
    );
  }, [options, query]);

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(values.filter((v) => v !== val));
    } else {
      onChange([...values, val]);
    }
  };

  const tooltipText =
    selectedOptions.length > 0
      ? selectedOptions.map((o) => o.label).join(", ")
      : allLabel;

  return (
    <div
      className={`searchable-select-wrap ${compact ? "compact" : ""} ${className}`}
      style={style}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={`searchable-select-trigger ${compact ? "compact" : ""} ${open ? "open" : ""}`}
        onClick={() => !disabled && setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        title={tooltipText}
      >
        {icon && <span className="ss-lead-icon">{icon}</span>}
        <span className="ss-trigger-label">
          {selectedOptions.length === 0 ? (
            <strong>{allLabel}</strong>
          ) : selectedOptions.length === 1 ? (
            <>
              <strong>{selectedOptions[0].label}</strong>
              {selectedOptions[0].badge && (
                <span className="ss-inline-role">{selectedOptions[0].badge}</span>
              )}
            </>
          ) : (
            <strong>
              {selectedOptions.length} {pluralNoun} dipilih
            </strong>
          )}
        </span>
        {!disabled && values.length > 0 && (
          <span
            role="button"
            tabIndex={0}
            className="ss-clear-btn"
            aria-label="Reset pilihan"
            onClick={(e) => {
              e.stopPropagation();
              onChange([]);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange([]);
              }
            }}
          >
            <X size={12} />
          </span>
        )}
        <ChevronDown size={14} className={`ss-chevron ${open ? "rotated" : ""}`} />
      </button>

      {open &&
        popoverRect &&
        createPortal(
          <div
            ref={popoverRef}
            className={`searchable-select-popover ss-portal-popover ${popoverRect.openUp ? "open-up" : ""}`}
            role="listbox"
            aria-multiselectable="true"
            style={{
              position: "fixed",
              top: popoverRect.top,
              left: popoverRect.left,
              width: popoverRect.width,
              transform: popoverRect.openUp ? "translateY(-100%)" : undefined,
            }}
          >
            <div className="ss-search-box">
              <Search size={14} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={placeholder}
              />
              {query && (
                <button
                  type="button"
                  className="ss-query-clear"
                  onClick={() => setQuery("")}
                  aria-label="Bersihkan pencarian"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="ss-multi-bar">
              <span>
                {values.length === 0
                  ? allLabel
                  : `${values.length} ${pluralNoun} terpilih`}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                {values.length > 0 && (
                  <button
                    type="button"
                    className="ss-multi-bar-btn"
                    onClick={() => onChange([])}
                  >
                    Semua
                  </button>
                )}
                <button
                  type="button"
                  className="ss-multi-bar-btn primary"
                  onClick={() => setOpen(false)}
                >
                  Selesai
                </button>
              </div>
            </div>

            <div className="ss-options-list">
              {filtered.length === 0 ? (
                <div className="ss-empty-state">
                  Tidak ada pilihan yang cocok dengan "{query}".
                </div>
              ) : (
                filtered.map((opt) => {
                  const isSelected = selectedSet.has(opt.value);
                  return (
                    <button
                      key={`${opt.value}-${opt.label}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`ss-option-item ss-multi-option ${isSelected ? "active" : ""}`}
                      onClick={() => toggleValue(opt.value)}
                    >
                      <span className="ss-multi-row-left">
                        <span className={`ss-multi-checkbox ${isSelected ? "checked" : ""}`}>
                          {isSelected && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className="ss-opt-text">
                          <strong>{opt.label}</strong>
                          {opt.sublabel && <small>{opt.sublabel}</small>}
                        </span>
                      </span>
                      {opt.badge && (
                        <span className="ss-opt-badge">{opt.badge}</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
