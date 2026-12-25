import { ChevronLeft, ChevronRight } from "lucide-react";
import { SearchableSelect } from "./SearchableSelect";

export const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50] as const;

interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  itemLabel?: string;
}

export function TablePagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = "data",
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(totalItems, safePage * pageSize);

  // Jendela halaman maksimal 5 halaman per blok: 1..5, lalu ... 6..10 ..., dst.
  const WINDOW_SIZE = 5;
  const blockStart = Math.floor((safePage - 1) / WINDOW_SIZE) * WINDOW_SIZE + 1;
  const blockEnd = Math.min(totalPages, blockStart + WINDOW_SIZE - 1);
  const pageNumbers: number[] = [];
  for (let p = blockStart; p <= blockEnd; p += 1) {
    pageNumbers.push(p);
  }
  const hasPrevBlock = blockStart > 1;
  const hasNextBlock = blockEnd < totalPages;

  return (
    <div className="tbl-pagination-bar">
      <div className="tbl-pagination-left">
        <span className="tbl-pagination-info">
          {totalItems === 0 ? (
            <>Menampilkan <strong>0</strong> {itemLabel}</>
          ) : (
            <>
              Menampilkan <strong>{startIndex}</strong> - <strong>{endIndex}</strong> dari{" "}
              <strong>{totalItems}</strong> {itemLabel}
            </>
          )}
        </span>

        <div className="tbl-pagesize-wrap">
          <span className="tbl-pagesize-label">Tampilkan:</span>
          <div style={{ width: 92 }}>
            <SearchableSelect
              compact
              value={String(pageSize)}
              onChange={(val) => {
                const parsed = Number(val) || 10;
                onPageSizeChange(parsed);
                onPageChange(1);
              }}
              placeholder="10"
              options={PAGE_SIZE_OPTIONS.map((n) => ({
                value: String(n),
                label: `${n} baris`,
              }))}
            />
          </div>
        </div>
      </div>

      <div className="tbl-pagination-controls" role="navigation" aria-label="Navigasi halaman tabel">
        <button
          type="button"
          className="tbl-page-btn nav"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          title="Halaman sebelumnya"
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft size={14} />
        </button>

        {hasPrevBlock && (
          <button
            type="button"
            className="tbl-page-btn ellipsis"
            onClick={() => onPageChange(blockStart - 1)}
            title={`Ke halaman ${blockStart - 1}`}
          >
            ...
          </button>
        )}

        {pageNumbers.map((num) => (
          <button
            key={num}
            type="button"
            className={`tbl-page-btn num ${num === safePage ? "active" : ""}`}
            onClick={() => onPageChange(num)}
            aria-current={num === safePage ? "page" : undefined}
          >
            {num}
          </button>
        ))}

        {hasNextBlock && (
          <button
            type="button"
            className="tbl-page-btn ellipsis"
            onClick={() => onPageChange(blockEnd + 1)}
            title={`Ke halaman ${blockEnd + 1}`}
          >
            ...
          </button>
        )}

        <button
          type="button"
          className="tbl-page-btn nav"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          title="Halaman berikutnya"
          aria-label="Halaman berikutnya"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
