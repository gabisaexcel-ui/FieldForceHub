interface DaySheetLoaderProps {
  label?: string;
  size?: "sm" | "md" | "lg";
  fullscreen?: boolean;
  pageCenter?: boolean;
  showCopyright?: boolean;
}

export function DaySheetLoader({
  label = "Memuat...",
  size = "lg",
  fullscreen = false,
  pageCenter = false,
  showCopyright = true,
}: DaySheetLoaderProps) {
  // Ukuran sama persis dengan boot splash (128px / 96px) agar 0% lompat/berpindah posisi!
  const dim = size === "sm" ? 86 : size === "md" ? 112 : 128;
  const imgSize = size === "sm" ? 64 : size === "md" ? 84 : 96;

  return (
    <div
      className={`ds-loader-wrap ${fullscreen ? "is-fullscreen" : ""} ${
        pageCenter ? "is-page-center" : ""
      } size-${size}`}
      role="status"
      aria-live="polite"
    >
      <div
        className="ds-loader-orbit-stage"
        style={{ width: dim, height: dim }}
        aria-hidden="true"
      >
        <span className="ds-loader-ring-track" />
        <span className="ds-loader-ring-arc" />
        <div
          className="ds-loader-logo-medallion"
          style={{ width: imgSize, height: imgSize }}
        >
          <img src="/daysheet-logo.png" alt="DaySheet" />
        </div>
      </div>

      {label && <span className="ds-loader-label">{label}</span>}
      {showCopyright && (
        <a
          href="https://daysheet.id"
          target="_blank"
          rel="noopener noreferrer"
          className="ds-loader-copyright"
        >
          &copy; daysheet.id 2026
        </a>
      )}
    </div>
  );
}
