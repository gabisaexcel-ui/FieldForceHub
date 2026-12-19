import { Calendar, MapPin, PackageSearch, Plus, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteCityTsMapping,
  deleteHoliday,
  deleteMasterSku,
  fetchCityTsMappings,
  fetchHolidays,
  fetchMasterSkus,
  saveCityTsMapping,
  saveHoliday,
  saveMasterSku,
} from "../../lib/masterDataService";
import type { CityTsMapping, DemoAccount, HolidayItem, SkuItem } from "../../types";

export function MasterDataModule({
  account,
  onToast,
}: {
  account: DemoAccount;
  onToast: (m: string) => void;
}) {
  const [tab, setTab] = useState<"sku" | "holiday" | "city-ts">("sku");
  const [skus, setSkus] = useState<SkuItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [mappings, setMappings] = useState<CityTsMapping[]>([]);
  const [skuSearch, setSkuSearch] = useState("");

  // Add SKU Modal
  const [skuModal, setSkuModal] = useState(false);
  const [skuBarcode, setSkuBarcode] = useState("");
  const [skuName, setSkuName] = useState("");

  // Add Holiday Form
  const [holDate, setHolDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [holName, setHolName] = useState("");
  const [holScope, setHolScope] = useState<"Nasional" | "Area">("Nasional");
  const [holArea, setHolArea] = useState("Surabaya");

  // Add City -> TS Mapping Form
  const [mapCity, setMapCity] = useState("");
  const [mapTsCode, setMapTsCode] = useState("TS1");
  const [mapTsName, setMapTsName] = useState("TS Surabaya & Sekitar (TS1)");

  const loadData = useCallback(async () => {
    const [s, h, m] = await Promise.all([
      fetchMasterSkus(),
      fetchHolidays(),
      fetchCityTsMappings(),
    ]);
    setSkus(s);
    setHolidays(h);
    setMappings(m);
  }, []);

  useEffect(() => {
    void loadData();
    const sync = () => void loadData();
    window.addEventListener("fieldforce:data-changed", sync);
    return () => window.removeEventListener("fieldforce:data-changed", sync);
  }, [loadData]);

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return skus;
    return skus.filter(
      (s) =>
        s.itemName.toLowerCase().includes(q) ||
        s.barcode.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [skus, skuSearch]);

  const handleAddSku = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextNum = String(skus.length + 1).padStart(3, "0");
    const next = await saveMasterSku(
      {
        id: `SKU-${nextNum}-${Date.now().toString().slice(-3)}`,
        barcode: skuBarcode.trim(),
        itemName: skuName.trim().toUpperCase(),
        brand: skuName.trim().split(" ")[0].toUpperCase(),
        active: true,
      },
      account.name
    );
    setSkus(next);
    setSkuModal(false);
    setSkuBarcode("");
    setSkuName("");
    onToast("Produk SKU baru ditambahkan ke Master Data!");
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holName.trim()) return;
    const next = await saveHoliday(
      {
        date: holDate,
        name: holName.trim(),
        scope: holScope,
        areaCode: holScope === "Area" ? holArea : undefined,
      },
      account.name
    );
    setHolidays(next);
    setHolName("");
    onToast("Hari libur tersimpan dan otomatis menandai Rekap Absensi!");
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapCity.trim()) return;
    const next = await saveCityTsMapping(
      {
        city: mapCity.trim(),
        tsCode: mapTsCode,
        tsName: mapTsName,
      },
      account.name
    );
    setMappings(next);
    setMapCity("");
    onToast(`Mapping Kota ${mapCity} → ${mapTsName} tersimpan!`);
  };

  return (
    <div className="module-container">
      <div className="module-header-row">
        <div>
          <span className="eyebrow-tag">ADMINISTRASI • MASTER DATA</span>
          <h1 className="module-title">Master Data Sistem</h1>
          <p className="module-desc">
            Kelola Master SKU ({skus.length} Produk), Holiday Setting (Nasional & Area), dan Mapping Kota → Territory Sales (TS).
          </p>
        </div>

        <div className="role-tabs-segmented">
          <button className={tab === "sku" ? "active" : ""} onClick={() => setTab("sku")}>
            <PackageSearch size={14} /> Master SKU ({skus.length})
          </button>
          <button className={tab === "holiday" ? "active" : ""} onClick={() => setTab("holiday")}>
            <Calendar size={14} /> Holiday Setting ({holidays.length})
          </button>
          <button className={tab === "city-ts" ? "active" : ""} onClick={() => setTab("city-ts")}>
            <MapPin size={14} /> Mapping Kota → TS ({mappings.length})
          </button>
        </div>
      </div>

      {tab === "sku" && (
        <>
          <div className="table-controls-bar">
            <div className="search-field-rounded">
              <Search size={15} />
              <input
                placeholder="Cari barcode atau nama produk SKU..."
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
              />
            </div>
            <button className="btn-primary-action" onClick={() => setSkuModal(true)}>
              <Plus size={15} /> Tambah SKU Produk
            </button>
          </div>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Daftar Master SKU Produk</h2>
              <span className="count-pill">{filteredSkus.length} Item</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID SKU</th>
                    <th>Barcode</th>
                    <th>Item Name</th>
                    <th>Brand</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSkus.map((s) => (
                    <tr key={s.id}>
                      <td><strong>{s.id}</strong></td>
                      <td><code>{s.barcode}</code></td>
                      <td><strong>{s.itemName}</strong></td>
                      <td>{s.brand || s.itemName.split(" ")[0]}</td>
                      <td>
                        <button
                          className="btn-table-action danger"
                          onClick={async () => {
                            if (!window.confirm(`Hapus SKU ${s.itemName}?`)) return;
                            const next = await deleteMasterSku(s.id, account.name);
                            setSkus(next);
                            onToast("SKU dihapus.");
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}

      {tab === "holiday" && (
        <div className="dashboard-bottom-dual-grid">
          <article className="panel">
            <h2 className="panel-title" style={{ marginBottom: 12 }}>
              Tambah Holiday Nasional / Area
            </h2>
            <p className="muted-text" style={{ marginBottom: 14 }}>
              Hari libur yang ditambahkan otomatis menandai kalender Rekap Absensi, perhitungan HK, dan validasi cuti.
            </p>
            <form onSubmit={handleAddHoliday}>
              <div className="input-group">
                <label>Tanggal Libur:</label>
                <input
                  type="date"
                  value={holDate}
                  onChange={(e) => setHolDate(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Nama Hari Libur:</label>
                <input
                  placeholder="Contoh: Hari Raya Nyepi / Libur Nasional"
                  value={holName}
                  onChange={(e) => setHolName(e.target.value)}
                  required
                />
              </div>
              <div className="input-row-dual">
                <div className="input-group">
                  <label>Cakupan:</label>
                  <select
                    value={holScope}
                    onChange={(e) => setHolScope(e.target.value as "Nasional" | "Area")}
                  >
                    <option value="Nasional">Nasional</option>
                    <option value="Area">Khusus Area</option>
                  </select>
                </div>
                {holScope === "Area" && (
                  <div className="input-group">
                    <label>Area Terdampak:</label>
                    <input value={holArea} onChange={(e) => setHolArea(e.target.value)} />
                  </div>
                )}
              </div>
              <button type="submit" className="btn-primary-action">
                <Plus size={14} /> Simpan Hari Libur
              </button>
            </form>
          </article>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Daftar Holiday Aktif</h2>
              <span className="count-pill">{holidays.length}</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Keterangan</th>
                    <th>Cakupan</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {holidays.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: "center", padding: 24 }} className="muted-text">
                        Belum ada hari libur tersimpan. Tambahkan lewat form di samping.
                      </td>
                    </tr>
                  ) : (
                    holidays.map((h) => (
                      <tr key={h.id}>
                        <td><strong>{h.date}</strong></td>
                        <td>{h.name}</td>
                        <td>{h.scope}{h.areaCode ? ` (${h.areaCode})` : ""}</td>
                        <td>
                          <button
                            className="btn-table-action danger"
                            onClick={async () => {
                              const next = await deleteHoliday(h.id, account.name);
                              setHolidays(next);
                              onToast("Hari libur dihapus.");
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </article>
        </div>
      )}

      {tab === "city-ts" && (
        <div className="dashboard-bottom-dual-grid">
          <article className="panel">
            <h2 className="panel-title" style={{ marginBottom: 12 }}>
              Tambah Mapping Kota → TS
            </h2>
            <p className="muted-text" style={{ marginBottom: 14 }}>
              Digunakan oleh SKP Otomatis & Tambah Toko untuk memilih TS penanggungjawab secara otomatis berdasarkan kota toko.
            </p>
            <form onSubmit={handleAddMapping}>
              <div className="input-group">
                <label>Nama Kota:</label>
                <input
                  placeholder="Contoh: Pasuruan"
                  value={mapCity}
                  onChange={(e) => setMapCity(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Kode TS:</label>
                <select
                  value={mapTsCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setMapTsCode(code);
                    const names: Record<string, string> = {
                      TS1: "TS Surabaya & Sekitar (TS1)",
                      TS2: "TS Malang & Sekitar (TS2)",
                      TS3: "TS Jember & Banyuwangi (TS3)",
                      TS4: "TS Madiun & Kediri (TS4)",
                      TS5: "TS Bali & Nusra (TS5)",
                    };
                    setMapTsName(names[code] || code);
                  }}
                >
                  <option value="TS1">TS1 — Surabaya & Sekitar</option>
                  <option value="TS2">TS2 — Malang & Sekitar</option>
                  <option value="TS3">TS3 — Jember & Banyuwangi</option>
                  <option value="TS4">TS4 — Madiun & Kediri</option>
                  <option value="TS5">TS5 — Bali & Nusra</option>
                </select>
              </div>
              <div className="input-group">
                <label>Nama TS:</label>
                <input value={mapTsName} onChange={(e) => setMapTsName(e.target.value)} required />
              </div>
              <button type="submit" className="btn-primary-action">
                <Plus size={14} /> Simpan Mapping
              </button>
            </form>
          </article>

          <article className="panel">
            <div className="panel-top-row">
              <h2 className="panel-title">Tabel Mapping Kota → TS</h2>
              <span className="count-pill">{mappings.length} Kota</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Kota</th>
                    <th>Kode TS</th>
                    <th>Territory Sales</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.city}</strong></td>
                      <td><code>{m.tsCode}</code></td>
                      <td>{m.tsName}</td>
                      <td>
                        <button
                          className="btn-table-action danger"
                          onClick={async () => {
                            const next = await deleteCityTsMapping(m.id);
                            setMappings(next);
                            onToast("Mapping dihapus.");
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </div>
      )}

      {skuModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-head">
              <h3>Tambah Master SKU Baru</h3>
              <button className="close-btn" onClick={() => setSkuModal(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddSku}>
              <div className="input-group">
                <label>Barcode:</label>
                <input
                  placeholder="899..."
                  value={skuBarcode}
                  onChange={(e) => setSkuBarcode(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Item Name:</label>
                <input
                  placeholder="Contoh: PANADOL EXTRA 10S"
                  value={skuName}
                  onChange={(e) => setSkuName(e.target.value)}
                  required
                />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn-secondary" onClick={() => setSkuModal(false)}>
                  Batal
                </button>
                <button type="submit" className="btn-primary-action">
                  Simpan SKU
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
