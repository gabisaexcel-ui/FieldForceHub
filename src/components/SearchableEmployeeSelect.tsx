import { ChevronDown, Search, User, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface EmployeeOption {
  value: string;
  label: string;
  sublabel?: string;
  role?: string;
}

interface SearchableEmployeeSelectProps {
  options: EmployeeOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  allLabel?: string;
}

export function SearchableEmployeeSelect({
  options,
  value,
  onChange,
  placeholder = "Cari nama karyawan...",
  allLabel = "Semua Karyawan",
}: SearchableEmployeeSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
    }
  }, [open]);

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
        (o.role && o.role.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q)
    );
  }, [options, query]);

  return (
    <div className="searchable-select-wrap" ref={containerRef}>
      <button
        type="button"
        className={`searchable-select-trigger ${open ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <User size={14} className="ss-lead-icon" />
        <span className="ss-trigger-label">
          {selectedOption ? (
            <>
              <strong>{selectedOption.label}</strong>
              {selectedOption.role && (
                <span className="ss-inline-role">{selectedOption.role}</span>
              )}
            </>
          ) : (
            <span>{allLabel}</span>
          )}
        </span>
        {value !== "ALL" && (
          <span
            role="button"
            tabIndex={0}
            className="ss-clear-btn"
            aria-label="Hapus pilihan karyawan"
            onClick={(e) => {
              e.stopPropagation();
              onChange("ALL");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange("ALL");
              }
            }}
          >
            <X size={12} />
          </span>
        )}
        <ChevronDown size={14} className={`ss-chevron ${open ? "rotated" : ""}`} />
      </button>

      {open && (
        <div className="searchable-select-popover" role="listbox">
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

          <div className="ss-options-list">
            <button
              type="button"
              role="option"
              aria-selected={value === "ALL"}
              className={`ss-option-item ${value === "ALL" ? "active" : ""}`}
              onClick={() => {
                onChange("ALL");
                setOpen(false);
              }}
            >
              <div>
                <strong>{allLabel}</strong>
                <small>{options.length} personil terdaftar</small>
              </div>
            </button>

            {filtered.length === 0 ? (
              <div className="ss-empty-state">
                Tidak ada karyawan yang cocok dengan "{query}".
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`ss-option-item ${isSelected ? "active" : ""}`}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                  >
                    <div className="ss-opt-text">
                      <strong>{opt.label}</strong>
                      {opt.sublabel && <small>{opt.sublabel}</small>}
                    </div>
                    {opt.role && (
                      <span className={`role-tag-pill ${opt.role.toLowerCase()}`}>
                        {opt.role}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
