import { AlertTriangle, FileSpreadsheet, Plus, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { appAlert, appConfirm } from "../AppDialog";
import { canReviewOperational } from "../../lib/access";
import { exportSellOutExcel, parseSellOutExcelFile } from "../../lib/exportService";
import {
  addSellOutRecordsBatch,
  clearSellOutPeriod,
  fetchMasterSkus,
  fetchSellOutRecords,
  getAreaOptions,
} from "../../lib/masterDataService";
import type { DemoAccount, SellOutRecord, SkuItem } from "../../types";
import { SearchableSelect } from "../SearchableSelect";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function SellOutModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const isSupervisor = canReviewOperational(account);
  const [records, setRecords] = useState<SellOutRecord[]>([]);
  const [skus, setSkus] = useState<SkuItem[]>([]);
  const [periodFilter, setPeriodFilter] = useState("ALL");
  const [areaFilter, setAreaFilter] = useState("ALL");
  const [modalOpen, setModalOpen] = useState(false);

  const [periodKey, setPeriodKey] = useState(() => new Date().toISOString().slice(0, 7));
  const [area, setArea] = useState(account.area || "Surabaya");
  const [storeName, setStoreName] = useState("");
  const [selectedSkuId, setSelectedSkuId] = useState("SKU-001");
  const [qty, setQty] = useState(10);
  const [valueAmount, setValueAmount] = useState(650000);

  const loadData = useCallback(async () => {
    const [recs, masterSkus] = await Promise.all([fetchSellOutRecords(), fetchMasterSkus()]);
    setRecords(recs);
    setSkus(masterSkus);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let totalAdded = 0;
    for (const file of files) {
      try {
        const parsed = await parseSellOutExcelFile(file, account.name);
        if (parsed.length > 0) {
          const enriched = parsed.map((row) => {
            const matchedSku = skus.find(
              (s) =>
                s.itemName.toLowerCase() === row.itemName.toLowerCase() ||
                (row.barcode && s.barcode === row.barcode)
            );
            return {
              ...row,
              skuId: matchedSku?.id,
            };
          });
          const next = await addSellOutRecordsBatch(enriched, account.name);
          setRecords(next);
          totalAdded += enriched.length;
        }
      } catch {
        onToast(`Gagal membaca file ${file.name}`);
      }
    }
    if (totalAdded > 0) {
      onToast(`${totalAdded} baris data sell out berhasil dikompilasi!`);
    } else {
      await appAlert({
        tone: "warning",
        title: "Data Excel Tidak Valid",
        message:
          "Tidak ada baris valid terbaca. Pastikan file memiliki kolom: Periode, Area, Nama Toko, Item Name, Qty, dan Value.",
      });
    }
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const sku = skus.find((s) => s.id === selectedSkuId);
    const next = await addSellOutRecordsBatch(
      [
        {
          periodKey,
          area,
          storeName,
          barcode: sku?.barcode || "",
          skuId: sku?.id,
          itemName: sku?.itemName || "Produk",
          qty: Number(qty),
          valueAmount: Number(valueAmount),
          uploadedBy: account.name,
          sourceFile: "Input Manual",
        },
      ],
      account.name
    );
    setRecords(next);
    setModalOpen(false);
    setStoreName("");
    onToast("Data sell out berhasil ditambahkan ke kompilasi!");
  };

  const areasList = useMemo(
    () => Array.from(new Set(records.map((r) => r.area).filter(Boolean))).sort(),
    [records]
  );

  const periodsList = useMemo(
    () => Array.from(new Set(records.map((r) => r.periodKey).filter(Boolean))).sort(),
    [records]
  );

  const filtered = useMemo(() => {
    return records.filter((r) => {
      const okPeriod = periodFilter === "ALL" || r.periodKey === periodFilter;
      const okArea = areaFilter === "ALL" || r.area === areaFilter;
      return okPeriod && okArea;
    });
  }, [records, periodFilter, areaFilter]);

  // Deteksi duplikasi (period + storeName + itemName)
  const duplicateKeys = useMemo(() => {
    const counts = new Map<string, number>();
    filtered.forEach((r) => {
      const k = `${r.periodKey}|${r.storeName.toLowerCase()}|${r.itemName.toLowerCase()}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    const dupSet = new Set<string>();
    counts.forEach((c, k) => {
      if (c > 1) dupSet.add(k);
    });
    return dupSet;
  }, [filtered]);

  const totals = useMemo(() => {
    const totalQty = filtered.reduce((s, r) => s + r.qty, 0);
    const totalValue = filtered.reduce((s, r) => s + r.valueAmount, 0);
    const stores = new Set(filtered.map((r) => r.storeName.toLowerCase())).size;
    return { totalQty, totalValue, stores };
  }, [filtered]);

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">PROGRAM • COMPILE DATA SELL OUT</span>
          <h1 className="module-title">Kompilasi Data Sell Out</h1>
          <p className="module-desc">
            Gabungkan laporan sell out multi-file Excel/CSV per area & periode, validasi duplikasi otomatis, dan export hasil kompilasi.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <label className="btn-soft-action" style={{ cursor: "pointer" }}>
            <Upload size={15} /> Upload Excel/CSV Sell Out
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              multiple
              onChange={handleFileUpload}
              style={{ display: "none" }}
            />
          </label>
          <button
            className="btn-soft-action"
            onClick={() => {
              exportSellOutExcel(filtered);
              onToast("Compiled Data Sell Out (.xlsx) berhasil didownload!");
            }}
          >
            <FileSpreadsheet size={15} /> Export Compiled (.xlsx)
          </button>
          <button className="btn-primary-action" onClick={() => setModalOpen(true)}>
            <Plus size={15} /> Input Sell Out
          </button>
        </div>
      </div>

      <section className="triad-summary-bar">
        <div>
          <strong>{filtered.length} Baris</strong>
          <span>Total Data Terkompilasi</span>
        </div>
        <div>
          <strong>{totals.totalQty.toLocaleString("id-ID")} Unit</strong>
          <span>Total Qty Sell Out</span>
        </div>
        <div>
          <strong>{currency.format(totals.totalValue)}</strong>
          <span>Total Value Sell Out ({totals.stores} Toko)</span>
        </div>
        <div>
          <strong className={duplicateKeys.size > 0 ? "text-coral" : "text-green"}>
            {duplicateKeys.size} Duplikat
          </strong>
          <span>Validasi Duplikasi Toko+Produk</span>
        </div>
      </section>

      <div className="table-controls-bar">
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <div style={{ minWidth: 165 }}>
            <SearchableSelect
              compact
              clearable
              value={periodFilter}
              onChange={setPeriodFilter}
              placeholder="Cari periode..."
              options={[
                { value: "ALL", label: "Semua Periode" },
                ...periodsList.map((p) => ({ value: p, label: `Periode ${p}` })),
              ]}
            />
          </div>

          <div style={{ minWidth: 175 }}>
            <SearchableSelect
              compact
              clearable
              value={areaFilter}
              onChange={setAreaFilter}
              placeholder="Cari area..."
              options={[
                { value: "ALL", label: "Semua Area" },
                ...areasList.map((a) => ({ value: a, label: a })),
              ]}
            />
          </div>
        </div>

        {isSupervisor && periodFilter !== "ALL" && (
          <button
            className="btn-table-action danger"
            onClick={async () => {
              const ok = await appConfirm({
                tone: "danger",
                title: `Hapus Data Sell Out ${periodFilter}?`,
                message: `Seluruh baris data Sell Out pada periode ${periodFilter} akan dihapus permanen.`,
                confirmLabel: "Ya, Bersihkan",
              });
              if (!ok) return;
              const next = await clearSellOutPeriod(periodFilter, account.name);
              setRecords(next);
              onToast(`Data Sell Out periode ${periodFilter} dibersihkan.`);
            }}
          >
            <Trash2 size={12} /> Bersihkan Periode {periodFilter}
          </button>
        )}
      </div>

      <article className="panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Periode</th>
                <th>Area</th>
                <th>Nama Toko</th>
                <th>Barcode / SKU</th>
                <th>Item Name</th>
                <th>Qty</th>
                <th>Value (Rp)</th>
                <th>Sumber / Validasi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                    Belum ada data sell out. Klik <strong>"Upload Excel/CSV Sell Out"</strong> atau <strong>"Input Sell Out"</strong> untuk mulai.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const k = `${r.periodKey}|${r.storeName.toLowerCase()}|${r.itemName.toLowerCase()}`;
                  const isDup = duplicateKeys.has(k);
                  return (
                    <tr key={r.id}>
                      <td><strong>{r.periodKey}</strong></td>
                      <td>{r.area}</td>
                      <td><strong>{r.storeName}</strong></td>
                      <td className="muted-text">{r.barcode || r.skuId || "—"}</td>
                      <td>{r.itemName}</td>
                      <td><strong>{r.qty}</strong></td>
                      <td><strong>{currency.format(r.valueAmount)}</strong></td>
                      <td>
                        <small
                        className="muted-text cell-file-truncate"
                        title={r.sourceFile || r.uploadedBy}
                      >
                        {r.sourceFile || r.uploadedBy}
                      </small>
                        {isDup && (
                          <div className="text-coral" style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
                            <AlertTriangle size={12} /> Potensi Duplikat
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </article>

      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Input Data Sell Out Manual</h3>
              <button className="close-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleManualAdd}>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Periode (YYYY-MM):</label>
                  <input value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} required />
                </div>
                <div className="input-group">
                  <label>Area / Kota:</label>
                  <SearchableSelect
                    value={area}
                    onChange={setArea}
                    placeholder="Cari area / kota..."
                    options={getAreaOptions([area, account.area]).map((a) => ({
                      value: a,
                      label: a,
                    }))}
                  />
                </div>
              </div>
              <div className="input-group">
                <label>Nama Toko:</label>
                <input
                  placeholder="Contoh: Apotek Sehat Surabaya"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Produk (Master SKU):</label>
                <SearchableSelect
                  value={selectedSkuId}
                  onChange={setSelectedSkuId}
                  placeholder="Cari nama produk atau barcode SKU..."
                  options={skus.map((s) => ({
                    value: s.id,
                    label: s.itemName,
                    sublabel: `Barcode: ${s.barcode}`,
                  }))}
                />
              </div>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Qty (Unit):</label>
                  <input
                    type="number"
                    min={1}
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    required
                  />
                </div>
                <div className="input-group">
                  <label>Value Sell Out (Rp):</label>
                  <input
                    type="number"
                    min={0}
                    value={valueAmount}
                    onChange={(e) => setValueAmount(Number(e.target.value))}
                    required
                  />
                </div>
              </div>
              <div className="modal-foot">
                <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  Simpan ke Kompilasi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
