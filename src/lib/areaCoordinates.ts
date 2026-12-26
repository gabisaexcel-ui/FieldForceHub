export interface AreaGeoMeta {
  code: string;
  label: string;
  region: string;
  lng: number;
  lat: number;
}

interface AreaGeoEntry extends AreaGeoMeta {
  aliases: string[];
}

const INDONESIA_AREA_CATALOG: AreaGeoEntry[] = [
  // Regional / National Scopes
  {
    code: "EJBN",
    label: "East Java Bali Nusra",
    region: "Regional Jatim - Bali - Nusra",
    lng: 112.7521,
    lat: -7.2575,
    aliases: ["east java bali nusra", "jatim bali nusra", "ejbn", "jawa timur"],
  },
  {
    code: "NAS",
    label: "Nasional",
    region: "Head Office / Nasional",
    lng: 106.8456,
    lat: -6.2088,
    aliases: ["nasional", "national", "ho", "head office", "all"],
  },

  // Jawa Timur (Jatim 1 - 4)
  {
    code: "SBY",
    label: "Surabaya",
    region: "Kota Surabaya, Jawa Timur",
    lng: 112.7521,
    lat: -7.2575,
    aliases: ["surabaya", "sby", "jatim 1"],
  },
  {
    code: "SDA",
    label: "Sidoarjo",
    region: "Kab. Sidoarjo, Jawa Timur",
    lng: 112.7183,
    lat: -7.4478,
    aliases: ["sidoarjo", "sda"],
  },
  {
    code: "GRS",
    label: "Gresik",
    region: "Kab. Gresik, Jawa Timur",
    lng: 112.6555,
    lat: -7.1566,
    aliases: ["gresik", "grs"],
  },
  {
    code: "MJK",
    label: "Mojokerto",
    region: "Kota/Kab. Mojokerto, Jawa Timur",
    lng: 112.4338,
    lat: -7.4722,
    aliases: ["mojokerto", "mjk"],
  },
  {
    code: "MDR",
    label: "Madura",
    region: "Pulau Madura, Jawa Timur",
    lng: 113.4824,
    lat: -7.1604,
    aliases: ["madura", "pamekasan", "bangkalan", "sampang", "sumenep"],
  },
  {
    code: "LTB",
    label: "Latubo",
    region: "Lamongan - Tuban - Bojonegoro",
    lng: 112.2266,
    lat: -7.1194,
    aliases: ["latubo", "lamongan"],
  },
  {
    code: "TBN",
    label: "Tuban",
    region: "Kab. Tuban, Jawa Timur",
    lng: 112.0649,
    lat: -6.8976,
    aliases: ["tuban", "tbn"],
  },
  {
    code: "BJN",
    label: "Bojonegoro",
    region: "Kab. Bojonegoro, Jawa Timur",
    lng: 111.8817,
    lat: -7.1502,
    aliases: ["bojonegoro", "bjn"],
  },
  {
    code: "MLG",
    label: "Malang",
    region: "Kota/Kab. Malang, Jawa Timur",
    lng: 112.6326,
    lat: -7.9666,
    aliases: ["malang", "mlg", "batu", "jatim 2"],
  },
  {
    code: "PBL",
    label: "Probolinggo",
    region: "Kota/Kab. Probolinggo, Jawa Timur",
    lng: 113.2159,
    lat: -7.7543,
    aliases: ["probolinggo", "pbl"],
  },
  {
    code: "PSR",
    label: "Pasuruan",
    region: "Kota/Kab. Pasuruan, Jawa Timur",
    lng: 112.9075,
    lat: -7.6453,
    aliases: ["pasuruan", "psr"],
  },
  {
    code: "JBR",
    label: "Jember",
    region: "Kab. Jember, Jawa Timur",
    lng: 113.6995,
    lat: -8.1845,
    aliases: ["jember", "jbr", "jatim 3"],
  },
  {
    code: "BWI",
    label: "Banyuwangi",
    region: "Kab. Banyuwangi, Jawa Timur",
    lng: 114.3691,
    lat: -8.2192,
    aliases: ["banyuwangi", "bwi"],
  },
  {
    code: "LMJ",
    label: "Lumajang",
    region: "Kab. Lumajang, Jawa Timur",
    lng: 113.2248,
    lat: -8.1335,
    aliases: ["lumajang"],
  },
  {
    code: "BDW",
    label: "Bondowoso",
    region: "Kab. Bondowoso, Jawa Timur",
    lng: 113.8215,
    lat: -7.9135,
    aliases: ["bondowoso"],
  },
  {
    code: "STB",
    label: "Situbondo",
    region: "Kab. Situbondo, Jawa Timur",
    lng: 114.0098,
    lat: -7.7062,
    aliases: ["situbondo"],
  },
  {
    code: "MDN",
    label: "Madiun",
    region: "Kota/Kab. Madiun, Jawa Timur",
    lng: 111.5239,
    lat: -7.6298,
    aliases: ["madiun", "jatim 4"],
  },
  {
    code: "KDR",
    label: "Kediri",
    region: "Kota/Kab. Kediri, Jawa Timur",
    lng: 112.0119,
    lat: -7.848,
    aliases: ["kediri", "kdr"],
  },
  {
    code: "BLT",
    label: "Blitar",
    region: "Kota/Kab. Blitar, Jawa Timur",
    lng: 112.1681,
    lat: -8.0955,
    aliases: ["blitar"],
  },
  {
    code: "TLG",
    label: "Tulungagung",
    region: "Kab. Tulungagung, Jawa Timur",
    lng: 111.9025,
    lat: -8.0657,
    aliases: ["tulungagung"],
  },
  {
    code: "JBG",
    label: "Jombang",
    region: "Kab. Jombang, Jawa Timur",
    lng: 112.2331,
    lat: -7.546,
    aliases: ["jombang"],
  },
  {
    code: "NJK",
    label: "Nganjuk",
    region: "Kab. Nganjuk, Jawa Timur",
    lng: 111.9036,
    lat: -7.6051,
    aliases: ["nganjuk"],
  },
  {
    code: "PNG",
    label: "Ponorogo",
    region: "Kab. Ponorogo, Jawa Timur",
    lng: 111.4622,
    lat: -7.8686,
    aliases: ["ponorogo"],
  },
  {
    code: "NGW",
    label: "Ngawi",
    region: "Kab. Ngawi, Jawa Timur",
    lng: 111.4461,
    lat: -7.4038,
    aliases: ["ngawi"],
  },

  // Bali & Nusa Tenggara
  {
    code: "DPS",
    label: "Denpasar",
    region: "Kota Denpasar, Bali",
    lng: 115.2126,
    lat: -8.6705,
    aliases: ["denpasar", "dps", "bali", "badung", "kuta", "gianyar", "tabanan"],
  },
  {
    code: "SGR",
    label: "Singaraja",
    region: "Kab. Buleleng, Bali",
    lng: 115.0882,
    lat: -8.112,
    aliases: ["singaraja", "buleleng"],
  },
  {
    code: "MTR",
    label: "Mataram",
    region: "Kota Mataram, NTB (Lombok)",
    lng: 116.1165,
    lat: -8.5833,
    aliases: ["mataram", "mtr", "lombok", "ntb"],
  },
  {
    code: "SBW",
    label: "Sumbawa",
    region: "Kab. Sumbawa, NTB",
    lng: 117.4203,
    lat: -8.4932,
    aliases: ["sumbawa", "bima"],
  },
  {
    code: "KPG",
    label: "Kupang",
    region: "Kota Kupang, NTT",
    lng: 123.607,
    lat: -10.1772,
    aliases: ["kupang", "ntt", "flores", "maumere", "ende"],
  },

  // Jawa Tengah & DIY
  {
    code: "SMG",
    label: "Semarang",
    region: "Kota Semarang, Jawa Tengah",
    lng: 110.4203,
    lat: -6.9667,
    aliases: ["semarang", "smg"],
  },
  {
    code: "SOC",
    label: "Surakarta",
    region: "Kota Surakarta (Solo), Jawa Tengah",
    lng: 110.8243,
    lat: -7.5755,
    aliases: ["solo", "surakarta", "soc"],
  },
  {
    code: "YGY",
    label: "Yogyakarta",
    region: "DI Yogyakarta",
    lng: 110.3695,
    lat: -7.7956,
    aliases: ["yogyakarta", "jogja", "yogya", "sleman", "bantul"],
  },
  {
    code: "PKL",
    label: "Pekalongan",
    region: "Kota/Kab. Pekalongan, Jawa Tengah",
    lng: 109.6753,
    lat: -6.8898,
    aliases: ["pekalongan", "pkl"],
  },
  {
    code: "PWT",
    label: "Purwokerto",
    region: "Kab. Banyumas, Jawa Tengah",
    lng: 109.2478,
    lat: -7.4243,
    aliases: ["purwokerto", "banyumas", "pwt"],
  },
  {
    code: "TGL",
    label: "Tegal",
    region: "Kota/Kab. Tegal, Jawa Tengah",
    lng: 109.1256,
    lat: -6.8797,
    aliases: ["tegal", "brebes", "pemalang"],
  },
  {
    code: "KDS",
    label: "Kudus",
    region: "Kab. Kudus / Pati, Jawa Tengah",
    lng: 110.8405,
    lat: -6.8048,
    aliases: ["kudus", "pati", "jepara", "rembang", "blora"],
  },
  {
    code: "MGL",
    label: "Magelang",
    region: "Kota/Kab. Magelang, Jawa Tengah",
    lng: 110.2177,
    lat: -7.4797,
    aliases: ["magelang", "purworejo", "kebumen", "cilacap"],
  },

  // Jawa Barat & Jabodetabek
  {
    code: "JKT",
    label: "Jakarta",
    region: "DKI Jakarta",
    lng: 106.8456,
    lat: -6.2088,
    aliases: ["jakarta", "jkt", "jabodetabek", "dki"],
  },
  {
    code: "BDG",
    label: "Bandung",
    region: "Kota Bandung, Jawa Barat",
    lng: 107.6191,
    lat: -6.9175,
    aliases: ["bandung", "bdg", "cimahi"],
  },
  {
    code: "BKS",
    label: "Bekasi",
    region: "Kota/Kab. Bekasi, Jawa Barat",
    lng: 107.0011,
    lat: -6.2383,
    aliases: ["bekasi", "cikarang", "karawang"],
  },
  {
    code: "BGR",
    label: "Bogor",
    region: "Kota/Kab. Bogor, Jawa Barat",
    lng: 106.806,
    lat: -6.5971,
    aliases: ["bogor", "depok"],
  },
  {
    code: "TNG",
    label: "Tangerang",
    region: "Kota/Kab. Tangerang, Banten",
    lng: 106.63,
    lat: -6.1783,
    aliases: ["tangerang", "tangsel", "serang", "cilegon", "banten"],
  },
  {
    code: "CBN",
    label: "Cirebon",
    region: "Kota/Kab. Cirebon, Jawa Barat",
    lng: 108.557,
    lat: -6.732,
    aliases: ["cirebon", "indramayu", "tasikmalaya", "sukabumi"],
  },

  // Sumatra, Kalimantan, Sulawesi, Papua
  {
    code: "MDN-S",
    label: "Medan",
    region: "Kota Medan, Sumatera Utara",
    lng: 98.6722,
    lat: 3.5952,
    aliases: ["medan", "sumut"],
  },
  {
    code: "PLM",
    label: "Palembang",
    region: "Kota Palembang, Sumatera Selatan",
    lng: 104.7754,
    lat: -2.9761,
    aliases: ["palembang", "sumsel"],
  },
  {
    code: "PKU",
    label: "Pekanbaru",
    region: "Kota Pekanbaru, Riau",
    lng: 101.4478,
    lat: 0.5071,
    aliases: ["pekanbaru", "riau", "batam"],
  },
  {
    code: "PDG",
    label: "Padang",
    region: "Kota Padang, Sumatera Barat",
    lng: 100.4172,
    lat: -0.9471,
    aliases: ["padang", "sumbar"],
  },
  {
    code: "LPG",
    label: "Lampung",
    region: "Bandar Lampung, Lampung",
    lng: 105.2667,
    lat: -5.4292,
    aliases: ["lampung", "bandar lampung"],
  },
  {
    code: "MKS",
    label: "Makassar",
    region: "Kota Makassar, Sulawesi Selatan",
    lng: 119.4327,
    lat: -5.1477,
    aliases: ["makassar", "sulsel"],
  },
  {
    code: "MND",
    label: "Manado",
    region: "Kota Manado, Sulawesi Utara",
    lng: 124.8421,
    lat: 1.4748,
    aliases: ["manado", "sulut"],
  },
  {
    code: "BPN",
    label: "Balikpapan",
    region: "Kota Balikpapan, Kalimantan Timur",
    lng: 116.8529,
    lat: -1.2379,
    aliases: ["balikpapan", "samarinda", "kaltim"],
  },
  {
    code: "BJM",
    label: "Banjarmasin",
    region: "Kota Banjarmasin, Kalimantan Selatan",
    lng: 114.5908,
    lat: -3.3194,
    aliases: ["banjarmasin", "kalsel"],
  },
  {
    code: "PTK",
    label: "Pontianak",
    region: "Kota Pontianak, Kalimantan Barat",
    lng: 109.3425,
    lat: -0.0263,
    aliases: ["pontianak", "kalbar"],
  },
];

function makeFallbackCode(areaName: string): string {
  const words = areaName
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  }
  return (words[0] || "ARE").slice(0, 3).toUpperCase();
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * Mencocokkan nama area/kota manpower ke koordinat geografis Indonesia.
 * Untuk area regional yang berbagi kota (misal "East Java Bali Nusra" vs "Surabaya"),
 * koordinat digeser tipis agar kedua marker tidak saling menumpuk tepat di satu piksel.
 */
export function resolveAreaGeo(areaName: string, indexOffset = 0): AreaGeoMeta {
  const raw = (areaName || "Surabaya").trim();
  const normalized = raw
    .toLowerCase()
    .replace(/^(area|cabang|kota|kab\.?|kabupaten|wilayah)\s+/i, "")
    .trim();

  // 1. Exact alias match
  const exact = INDONESIA_AREA_CATALOG.find(
    (entry) =>
      entry.label.toLowerCase() === normalized ||
      entry.aliases.includes(normalized)
  );
  if (exact) {
    // Jika East Java Bali Nusra berdampingan dengan Surabaya, beri sedikit offset ke utara-barat agar pin terpisah rapi
    const isRegionalEjbn = exact.code === "EJBN";
    return {
      code: exact.code,
      label: raw,
      region: exact.region,
      lng: exact.lng + (isRegionalEjbn ? -0.18 : 0),
      lat: exact.lat + (isRegionalEjbn ? 0.14 : 0),
    };
  }

  // 2. Partial match
  const partial = INDONESIA_AREA_CATALOG.find(
    (entry) =>
      normalized.includes(entry.label.toLowerCase()) ||
      entry.aliases.some((a) => a.length >= 4 && normalized.includes(a))
  );
  if (partial) {
    return {
      code: partial.code,
      label: raw,
      region: partial.region,
      lng: partial.lng,
      lat: partial.lat,
    };
  }

  // 3. Deterministic fallback di sekitar Jawa Timur agar area kustom tetap tampil rapi di peta
  const h = hashString(normalized || `area-${indexOffset}`);
  const angle = ((h % 360) * Math.PI) / 180;
  const radius = 0.28 + ((h % 5) * 0.08);
  return {
    code: makeFallbackCode(raw),
    label: raw,
    region: `Area Operasional ${raw}`,
    lng: Number((112.7521 + Math.cos(angle) * radius).toFixed(4)),
    lat: Number((-7.45 + Math.sin(angle) * radius * 0.65).toFixed(4)),
  };
}

/**
 * Membuat koordinat GeoJSON Polygon heksagon di sekitar titik (lng, lat).
 */
export function buildHexagonRing(
  lng: number,
  lat: number,
  radiusKm: number
): [number, number][] {
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.max(0.25, Math.cos((lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const angle = ((60 * i - 30) * Math.PI) / 180;
    ring.push([
      Number((lng + lngDeg * Math.cos(angle)).toFixed(6)),
      Number((lat + latDeg * Math.sin(angle)).toFixed(6)),
    ]);
  }
  ring.push(ring[0]);
  return ring;
}

/**
 * Membuat koordinat GeoJSON Polygon lingkaran geografis real (dalam kilometer)
 * sehingga cakupan wilayah ikut membesar/mengecil secara akurat sesuai zoom peta.
 */
export function buildCircleRing(
  lng: number,
  lat: number,
  radiusKm: number,
  steps = 64
): [number, number][] {
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.max(0.25, Math.cos((lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([
      Number((lng + lngDeg * Math.cos(angle)).toFixed(6)),
      Number((lat + latDeg * Math.sin(angle)).toFixed(6)),
    ]);
  }
  ring.push(ring[0]);
  return ring;
}
