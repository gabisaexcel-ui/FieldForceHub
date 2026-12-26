import {
  ArrowRight,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  ExternalLink,
  Eye,
  Flame,
  Hexagon,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildCircleRing, buildHexagonRing, resolveAreaGeo } from "../lib/areaCoordinates";
import { getR2MediaUrl } from "../lib/mediaStorageService";
import type { DemoAccount, ViolationRecord } from "../types";

// Wajib untuk MapLibre GL v6 + Vite agar WebWorker tidak 404 di dev maupun production build
maplibregl.setWorkerUrl(maplibreWorkerUrl);

export interface ManpowerSummaryRow {
  person: DemoAccount;
  checkins: number;
  hadirDays: number;
  great: number;
  safe: number;
  alert: number;
  warning: number;
  cutiDays: number;
  skdDays: number;
  swapCount: number;
  adjDays: number;
}

type MapVisualMode = "points" | "hex" | "heatmap";
type CameraViewMode = "top" | "3d";
type AreaViolationStatus = "clean" | "violation";
type AreaSortMode = "count" | "alpha" | "violation";

interface AreaMapCluster {
  id: string;
  areaName: string;
  code: string;
  region: string;
  lng: number;
  lat: number;
  totalManpower: number;
  hadirPeople: number;
  totalCheckins: number;
  greatCount: number;
  safeCount: number;
  alertCount: number;
  warningCount: number;
  cutiDays: number;
  skdDays: number;
  violationCount: number;
  violations: ViolationRecord[];
  status: AreaViolationStatus;
  roleCounts: Record<string, number>;
  members: ManpowerSummaryRow[];
}

// OpenFreeMap Liberty: 100% gratis, tanpa API key & tanpa watermark (tampilan crisp modern)
const OPENFREEMAP_LIBERTY_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const OSM_FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    "osm-standard": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors",
    },
  },
  layers: [
    {
      id: "osm-standard-layer",
      type: "raster",
      source: "osm-standard",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

const STATUS_COLORS: Record<AreaViolationStatus, { fill: string; ring: string; label: string }> = {
  clean: { fill: "#2563eb", ring: "rgba(37, 99, 235, 0.24)", label: "Tanpa Pelanggaran" },
  violation: { fill: "#dc2626", ring: "rgba(220, 38, 38, 0.26)", label: "Ada Pelanggaran" },
};

const MODAL_PAGE_SIZE = 10;

function matchesViolationToPerson(v: ViolationRecord, p: DemoAccount): boolean {
  const vCode = (v.userCode || "").trim().toLowerCase();
  const pCode = (p.code || "").trim().toLowerCase();
  const pUser = (p.username || "").trim().toLowerCase();
  if (vCode && (vCode === pCode || vCode === pUser)) return true;
  const vName = (v.employee || "").trim().toLowerCase();
  const pName = (p.name || "").trim().toLowerCase();
  return Boolean(vName && pName && vName === pName);
}

export function ManpowerMapDashboard({
  rows,
  violations,
  periodDisplayLabel,
  onOpenPersonDetail,
}: {
  rows: ManpowerSummaryRow[];
  violations: ViolationRecord[];
  periodDisplayLabel: string;
  onOpenPersonDetail: (person: DemoAccount) => void;
}) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const fallbackAppliedRef = useRef(false);
  const clustersRef = useRef<AreaMapCluster[]>([]);
  const selectedAreaIdRef = useRef<string | null>(null);
  const handleAreaClickRef = useRef<(cluster: AreaMapCluster) => void>(() => {});

  const [styleReadyTick, setStyleReadyTick] = useState(0);
  const [mapError, setMapError] = useState<string | null>(null);
  const [visualMode, setVisualMode] = useState<MapVisualMode>("points");
  const [cameraMode, setCameraMode] = useState<CameraViewMode>("top");
  const [zoomLevel, setZoomLevel] = useState<number>(7);

  // Right list controls
  const [listSearch, setListSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | AreaViolationStatus>("ALL");
  const [sortMode, setSortMode] = useState<AreaSortMode>("count");

  // Hover (detail kecil non-blocking) vs Selected (detail lebar setelah klik)
  const [hoveredAreaId, setHoveredAreaId] = useState<string | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<{ x: number; y: number } | null>(null);
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);
  const [popupAnchor, setPopupAnchor] = useState<{ x: number; y: number } | null>(null);

  // Modal Daftar Manpower per Area
  const [modalAreaId, setModalAreaId] = useState<string | null>(null);
  const [modalSearch, setModalSearch] = useState("");
  const [modalRoleFilter, setModalRoleFilter] = useState("ALL");
  const [modalPage, setModalPage] = useState(1);

  // Modal Detail Pelanggaran per Area
  const [violationModalAreaId, setViolationModalAreaId] = useState<string | null>(null);
  const [violationSearch, setViolationSearch] = useState("");
  const [violationSeverityFilter, setViolationSeverityFilter] = useState<
    "ALL" | "Berat" | "Sedang" | "Ringan"
  >("ALL");
  const [violationPage, setViolationPage] = useState(1);

  // Kelompokkan manpower berdasarkan Area
  const clusters = useMemo<AreaMapCluster[]>(() => {
    const grouped = new Map<string, ManpowerSummaryRow[]>();
    rows.forEach((row) => {
      const rawArea = (row.person.area || "Lainnya").trim() || "Lainnya";
      const key = rawArea.toLowerCase();
      const existing = grouped.get(key) || [];
      existing.push(row);
      grouped.set(key, existing);
    });

    const list: AreaMapCluster[] = [];
    let idx = 0;
    grouped.forEach((members, key) => {
      const displayArea = (members[0]?.person.area || "Lainnya").trim();
      const geo = resolveAreaGeo(displayArea, idx++);
      let totalCheckins = 0;
      let hadirPeople = 0;
      let greatCount = 0;
      let safeCount = 0;
      let alertCount = 0;
      let warningCount = 0;
      let cutiDays = 0;
      let skdDays = 0;
      const roleCounts: Record<string, number> = {};

      members.forEach((m) => {
        totalCheckins += m.checkins;
        if (m.hadirDays > 0 || m.checkins > 0) hadirPeople += 1;
        greatCount += m.great;
        safeCount += m.safe;
        alertCount += m.alert;
        warningCount += m.warning;
        cutiDays += m.cutiDays;
        skdDays += m.skdDays;
        const r = m.person.role || "Lainnya";
        roleCounts[r] = (roleCounts[r] || 0) + 1;
      });

      const areaViolations = violations.filter(
        (v) =>
          members.some((m) => matchesViolationToPerson(v, m.person)) ||
          (v.area || "").trim().toLowerCase() === key
      );

      const status: AreaViolationStatus =
        areaViolations.length > 0 ? "violation" : "clean";

      list.push({
        id: key,
        areaName: displayArea,
        code: geo.code,
        region: geo.region,
        lng: geo.lng,
        lat: geo.lat,
        totalManpower: members.length,
        hadirPeople,
        totalCheckins,
        greatCount,
        safeCount,
        alertCount,
        warningCount,
        cutiDays,
        skdDays,
        violationCount: areaViolations.length,
        violations: areaViolations,
        status,
        roleCounts,
        members,
      });
    });

    return list.sort((a, b) => b.totalManpower - a.totalManpower || a.areaName.localeCompare(b.areaName));
  }, [rows, violations]);

  const statusCounts = useMemo(() => {
    let withViolation = 0;
    let clean = 0;
    let totalMp = 0;
    let totalViolations = 0;
    clusters.forEach((c) => {
      totalMp += c.totalManpower;
      totalViolations += c.violationCount;
      if (c.status === "violation") withViolation += 1;
      else clean += 1;
    });
    return { withViolation, clean, totalMp, totalViolations };
  }, [clusters]);

  const filteredClusters = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    const filtered = clusters.filter((c) => {
      const okStatus = statusFilter === "ALL" || c.status === statusFilter;
      const okSearch =
        !q ||
        c.areaName.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q) ||
        c.members.some((m) => m.person.name.toLowerCase().includes(q));
      return okStatus && okSearch;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === "alpha") return a.areaName.localeCompare(b.areaName);
      if (sortMode === "violation") {
        return (
          b.violationCount - a.violationCount ||
          b.totalManpower - a.totalManpower ||
          a.areaName.localeCompare(b.areaName)
        );
      }
      return b.totalManpower - a.totalManpower || a.areaName.localeCompare(b.areaName);
    });
  }, [clusters, listSearch, statusFilter, sortMode]);

  const hoveredCluster = useMemo(
    () => clusters.find((c) => c.id === hoveredAreaId) || null,
    [clusters, hoveredAreaId]
  );

  const selectedCluster = useMemo(
    () => clusters.find((c) => c.id === selectedAreaId) || null,
    [clusters, selectedAreaId]
  );

  useEffect(() => {
    clustersRef.current = clusters;
  }, [clusters]);

  useEffect(() => {
    selectedAreaIdRef.current = selectedAreaId;
  }, [selectedAreaId]);

  const clearPopup = useCallback(() => {
    setSelectedAreaId(null);
    setPopupAnchor(null);
    setHoveredAreaId(null);
    setHoverAnchor(null);
  }, []);

  // Posisi tooltip HOVER KECIL: di kanan-atas titik agar tidak menutupi titik/kursor
  const computeHoverAnchor = useCallback((cluster: AreaMapCluster | null) => {
    const map = mapRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || !cluster) {
      setHoverAnchor(null);
      return;
    }
    const pt = map.project([cluster.lng, cluster.lat]);
    const w = container.clientWidth || 640;
    const h = container.clientHeight || 490;
    const tipW = 246;
    const tipH = 112;
    const pad = 12;

    let x = pt.x + 24;
    if (x + tipW > w - pad) {
      x = Math.max(pad, pt.x - tipW - 24);
    }
    let y = pt.y - tipH - 14;
    if (y < 48) {
      y = Math.min(h - tipH - 46, pt.y - tipH / 2);
    }
    y = Math.max(pad, Math.min(h - tipH - 44, y));

    setHoverAnchor({ x: Math.round(x), y: Math.round(y) });
  }, []);

  // Posisi kartu DETAIL LEBAR (setelah klik): persis di bawah titik agar titik tetap terlihat & bisa diklik untuk unzoom!
  const computePopupAnchor = useCallback((cluster: AreaMapCluster | null) => {
    const map = mapRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || !cluster) {
      setPopupAnchor(null);
      return;
    }
    const pt = map.project([cluster.lng, cluster.lat]);
    const w = container.clientWidth || 640;
    const h = container.clientHeight || 490;
    const cardW = 304;
    const cardH = 264;
    const pad = 14;

    let x = pt.x - cardW / 2;
    x = Math.max(pad, Math.min(w - cardW - pad, x));

    // Taruh di BAWAH pin (seperti referensi) supaya pin tetap bebas diklik untuk toggle unzoom
    let y = pt.y + 30;
    if (y + cardH > h - 12) {
      // Kalau mentok bawah, taruh di samping kanan/kiri pin agar tetap tidak menutupi pin
      y = Math.max(52, Math.min(h - cardH - 14, pt.y - cardH / 2));
      if (pt.x + 34 + cardW <= w - pad) {
        x = pt.x + 34;
      } else if (pt.x - 34 - cardW >= pad) {
        x = pt.x - 34 - cardW;
      }
    }

    setPopupAnchor({ x: Math.round(x), y: Math.round(y) });
  }, []);

  const showHoverTooltip = useCallback(
    (cluster: AreaMapCluster) => {
      setHoveredAreaId(cluster.id);
      computeHoverAnchor(cluster);
    },
    [computeHoverAnchor]
  );

  const hideHoverTooltip = useCallback(() => {
    setHoveredAreaId(null);
    setHoverAnchor(null);
  }, []);

  const modalCluster = useMemo(
    () => clusters.find((c) => c.id === modalAreaId) || null,
    [clusters, modalAreaId]
  );

  const violationModalCluster = useMemo(
    () => clusters.find((c) => c.id === violationModalAreaId) || null,
    [clusters, violationModalAreaId]
  );

  const openAreaViolationsModal = (areaId: string, initialQuery = "") => {
    setViolationModalAreaId(areaId);
    setViolationSearch(initialQuery);
    setViolationSeverityFilter("ALL");
    setViolationPage(1);
  };

  useEffect(() => {
    setViolationPage(1);
  }, [violationSearch, violationSeverityFilter]);

  // Reset modal filters when switching modal area
  useEffect(() => {
    setModalSearch("");
    setModalRoleFilter("ALL");
    setModalPage(1);
  }, [modalAreaId]);

  useEffect(() => {
    setModalPage(1);
  }, [modalSearch, modalRoleFilter]);

  // Fit bounds helper
  const fitAllBounds = useCallback(
    (animate = true) => {
      const map = mapRef.current;
      if (!map) return;
      const targets = filteredClusters.length > 0 ? filteredClusters : clusters;
      if (targets.length === 0) {
        map.easeTo({
          center: [113.2, -7.7],
          zoom: 6.8,
          pitch: cameraMode === "3d" ? 50 : 0,
          bearing: cameraMode === "3d" ? -16 : 0,
          duration: animate ? 650 : 0,
        });
        return;
      }
      if (targets.length === 1) {
        map.easeTo({
          center: [targets[0].lng, targets[0].lat],
          zoom: 9.5,
          pitch: cameraMode === "3d" ? 50 : 0,
          bearing: cameraMode === "3d" ? -16 : 0,
          duration: animate ? 650 : 0,
        });
        return;
      }
      const bounds = new maplibregl.LngLatBounds();
      targets.forEach((c) => bounds.extend([c.lng, c.lat]));
      map.fitBounds(bounds, {
        padding: { top: 64, bottom: 72, left: 64, right: 64 },
        maxZoom: 10,
        duration: animate ? 700 : 0,
      });
    },
    [filteredClusters, clusters, cameraMode]
  );

  const focusAreaOnMap = useCallback(
    (cluster: AreaMapCluster) => {
      setSelectedAreaId(cluster.id);
      setHoveredAreaId(null);
      setHoverAnchor(null);
      const map = mapRef.current;
      if (!map) return;
      // Geser center sedikit ke atas (offset y negatif) supaya pin berada di bagian atas-tengah dan kartu detail lebar pas di bawahnya!
      const isRegional = cluster.code === "EJBN" || cluster.code === "NAS";
      const targetZoom = isRegional ? 8.4 : 10.2;
      map.flyTo({
        center: [cluster.lng, cluster.lat],
        zoom: Math.max(map.getZoom(), targetZoom),
        pitch: cameraMode === "3d" ? 52 : 0,
        offset: [0, -78],
        duration: 720,
        essential: true,
      });
    },
    [cameraMode]
  );

  // Klik titik/lingkaran: kalau sedang terbuka detail lebar area yang sama -> tutup & UNZOOM kembali ke seluruh wilayah!
  const handleAreaMarkerClick = useCallback(
    (cluster: AreaMapCluster) => {
      if (selectedAreaIdRef.current === cluster.id) {
        clearPopup();
        fitAllBounds(true);
        return;
      }
      focusAreaOnMap(cluster);
    },
    [clearPopup, fitAllBounds, focusAreaOnMap]
  );

  useEffect(() => {
    handleAreaClickRef.current = handleAreaMarkerClick;
  }, [handleAreaMarkerClick]);

  // Sinkronkan posisi popup & hover tooltip jika peta bergerak (flyTo / zoom)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selectedCluster) computePopupAnchor(selectedCluster);
    else setPopupAnchor(null);
    if (hoveredCluster) computeHoverAnchor(hoveredCluster);
    else setHoverAnchor(null);

    if (!selectedCluster && !hoveredCluster) return;
    const onMove = () => {
      if (selectedCluster) computePopupAnchor(selectedCluster);
      if (hoveredCluster) computeHoverAnchor(hoveredCluster);
    };
    map.on("move", onMove);
    return () => {
      map.off("move", onMove);
    };
  }, [selectedCluster, hoveredCluster, computePopupAnchor, computeHoverAnchor]);

  // Initialize MapLibre instance ditunda 120ms agar transisi masuk Dashboard selesai dulu di 60fps (tidak patah-patah!)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    let disposed = false;
    let map: maplibregl.Map | null = null;
    let ro: ResizeObserver | null = null;
    let fallbackTimer: number | null = null;
    let resizeTimer: number | null = null;

    const initTimer = window.setTimeout(() => {
      if (disposed || !mapContainerRef.current || mapRef.current) return;
      const targetEl = mapContainerRef.current;

      try {
        map = new maplibregl.Map({
          container: targetEl,
          style: OPENFREEMAP_LIBERTY_STYLE,
          center: [113.3, -7.8],
          zoom: 6.8,
          minZoom: 4,
          maxZoom: 16,
          attributionControl: { compact: true },
        });
      } catch (err) {
        setMapError(
          err instanceof Error
            ? err.message
            : "WebGL tidak tersedia pada browser ini."
        );
        return;
      }

      mapRef.current = map;
      setMapError(null);
      let loadedPrimary = false;

      const markReady = () => {
        if (disposed || !map) return;
        loadedPrimary = true;
        setStyleReadyTick((t) => t + 1);
        setZoomLevel(Number(map.getZoom().toFixed(1)));
      };

      map.on("load", markReady);
      map.on("style.load", markReady);
      map.on("zoom", () => {
        if (map) setZoomLevel(Number(map.getZoom().toFixed(1)));
      });

      // Saat peta digeser (drag/pan) -> langsung tutup detail lebar & tooltip hover
      map.on("dragstart", () => {
        clearPopup();
      });

      const getInteractiveAreaLayers = () =>
        map
          ? ["mp-radius-fill", "mp-hex-fill", "mp-hex-extrusion"].filter((id) =>
              Boolean(map!.getLayer(id))
            )
          : [];

      map.on("click", (ev) => {
        if (!map) return;
        const interactiveLayers = getInteractiveAreaLayers();
        if (interactiveLayers.length > 0) {
          const hit = map.queryRenderedFeatures(ev.point, { layers: interactiveLayers });
          if (hit.length > 0) {
            const hitId = String(hit[0].properties?.id || "");
            const found = clustersRef.current.find((c) => c.id === hitId);
            if (found) {
              handleAreaClickRef.current(found);
              return;
            }
          }
        }
        clearPopup();
      });

      // Saat kursor masuk ke area lingkaran cakupan wilayah / zona hex -> tampilkan detail KECIL (tidak blokir klik!)
      map.on("mousemove", (ev) => {
        if (!map) return;
        const interactiveLayers = getInteractiveAreaLayers();
        if (interactiveLayers.length === 0) return;
        const hit = map.queryRenderedFeatures(ev.point, { layers: interactiveLayers });
        if (hit.length > 0) {
          map.getCanvas().style.cursor = "pointer";
          const hitId = String(hit[0].properties?.id || "");
          const found = clustersRef.current.find((c) => c.id === hitId);
          if (found) {
            showHoverTooltip(found);
          }
        } else {
          map.getCanvas().style.cursor = "";
          hideHoverTooltip();
        }
      });

      map.getCanvas().addEventListener("mouseleave", () => {
        hideHoverTooltip();
      });

      // Fallback ke OpenStreetMap standar (tanpa API key) HANYA jika OpenFreeMap gagal dimuat
      fallbackTimer = window.setTimeout(() => {
        if (!loadedPrimary && !fallbackAppliedRef.current && mapRef.current) {
          fallbackAppliedRef.current = true;
          try {
            mapRef.current.setStyle(OSM_FALLBACK_STYLE);
          } catch {
            // ignore
          }
        }
      }, 6000);

      map.on("error", (ev) => {
        const status = (ev?.error as { status?: number } | undefined)?.status;
        if (
          !loadedPrimary &&
          (status === 403 || status === 404 || status === 0) &&
          !fallbackAppliedRef.current &&
          mapRef.current
        ) {
          fallbackAppliedRef.current = true;
          try {
            mapRef.current.setStyle(OSM_FALLBACK_STYLE);
          } catch {
            // ignore
          }
        }
      });

      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(() => {
          try {
            map?.resize();
          } catch {
            // ignore
          }
        });
        ro.observe(targetEl);
      }

      resizeTimer = window.setTimeout(() => {
        try {
          map?.resize();
        } catch {
          // ignore
        }
      }, 180);
    }, 120);

    return () => {
      disposed = true;
      window.clearTimeout(initTimer);
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      ro?.disconnect();
      markersRef.current.forEach((mk) => mk.remove());
      markersRef.current = [];
      if (map) {
        map.remove();
      }
      mapRef.current = null;
      setStyleReadyTick(0);
    };
  }, []);

  // Sync camera perspective (Atas vs 3D)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleReadyTick === 0) return;
    map.easeTo({
      pitch: cameraMode === "3d" ? 52 : 0,
      bearing: cameraMode === "3d" ? -16 : 0,
      duration: 550,
    });
  }, [cameraMode, styleReadyTick]);

  // Fit bounds once map is ready and clusters are loaded
  const hasAutoFitRef = useRef(false);
  useEffect(() => {
    if (styleReadyTick === 0 || clusters.length === 0 || hasAutoFitRef.current) return;
    hasAutoFitRef.current = true;
    fitAllBounds(false);
  }, [styleReadyTick, clusters.length, fitAllBounds]);

  // Sync GeoJSON layers (Radius Circles, Hexagons / 3D Extrusion, Heatmap) & HTML Markers
  const syncMapLayersAndMarkers = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeList = filteredClusters;

    // Selalu pasang HTML Markers segera dengan root wrapper TANPA CSS transform agar 100% terkunci pada koordinat peta!
    markersRef.current.forEach((mk) => mk.remove());
    markersRef.current = [];

    activeList.forEach((cluster) => {
      const root = document.createElement("div");
      root.className = "mp-map-marker-root";

      const dot = document.createElement("button");
      dot.type = "button";
      dot.dataset.areaId = cluster.id;
      const size =
        visualMode === "heatmap"
          ? 24
          : Math.min(44, Math.max(32, 28 + Math.round(Math.sqrt(cluster.totalManpower) * 4)));
      dot.className = `mp-map-marker-dot status-${cluster.status} ${
        visualMode === "heatmap" ? "is-compact" : ""
      }`;
      dot.style.width = `${size}px`;
      dot.style.height = `${size}px`;
      dot.title = `${cluster.areaName} (${cluster.totalManpower} Manpower) — Klik untuk fokus / unzoom`;
      dot.innerHTML = `<span>${cluster.totalManpower}</span>`;

      const labelTag = document.createElement("span");
      labelTag.className = "mp-map-marker-code";
      labelTag.textContent = cluster.code;

      dot.addEventListener("mouseenter", () => {
        showHoverTooltip(cluster);
      });
      dot.addEventListener("mouseleave", () => {
        hideHoverTooltip();
      });
      dot.addEventListener("click", (ev) => {
        ev.stopPropagation();
        handleAreaClickRef.current(cluster);
      });

      root.appendChild(dot);
      root.appendChild(labelTag);

      const marker = new maplibregl.Marker({ element: root, anchor: "center" })
        .setLngLat([cluster.lng, cluster.lat])
        .addTo(map);
      markersRef.current.push(marker);
    });

    if (styleReadyTick === 0) return;

    try {
      // 1. GeoJSON Points Source (untuk Heatmap)
      const pointCollection = {
        type: "FeatureCollection" as const,
        features: activeList.map((c) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [c.lng, c.lat] },
          properties: {
            id: c.id,
            areaName: c.areaName,
            code: c.code,
            count: c.totalManpower,
            status: c.status,
            color: STATUS_COLORS[c.status].fill,
          },
        })),
      };

      // 2. GeoJSON Geographic Circle Coverage Source (skala kilometer real mengikuti luas wilayah saat zoom!)
      const circleCollection = {
        type: "FeatureCollection" as const,
        features: activeList.map((c) => {
          const isRegional = c.code === "EJBN" || c.code === "NAS";
          const radiusKm = isRegional
            ? Math.min(62, Math.max(34, 32 + Math.sqrt(c.totalManpower) * 7))
            : Math.min(34, Math.max(15, 13 + Math.sqrt(c.totalManpower) * 4.5));
          return {
            type: "Feature" as const,
            geometry: {
              type: "Polygon" as const,
              coordinates: [buildCircleRing(c.lng, c.lat, radiusKm, 64)],
            },
            properties: {
              id: c.id,
              areaName: c.areaName,
              code: c.code,
              count: c.totalManpower,
              color: STATUS_COLORS[c.status].fill,
            },
          };
        }),
      };

      // 3. GeoJSON Hexagons Source
      const hexCollection = {
        type: "FeatureCollection" as const,
        features: activeList.map((c) => {
          const isRegional = c.code === "EJBN" || c.code === "NAS";
          const radiusKm = isRegional
            ? Math.min(54, Math.max(30, 28 + Math.sqrt(c.totalManpower) * 6))
            : Math.min(34, Math.max(16, 14 + Math.sqrt(c.totalManpower) * 4.5));
          return {
            type: "Feature" as const,
            geometry: {
              type: "Polygon" as const,
              coordinates: [buildHexagonRing(c.lng, c.lat, radiusKm)],
            },
            properties: {
              id: c.id,
              areaName: c.areaName,
              count: c.totalManpower,
              color: STATUS_COLORS[c.status].fill,
              height: Math.min(95000, Math.max(14000, c.totalManpower * 16000)),
            },
          };
        }),
      };

      // Upsert point source
      const ptSrc = map.getSource("mp-points-src") as maplibregl.GeoJSONSource | undefined;
      if (ptSrc) {
        ptSrc.setData(pointCollection);
      } else {
        map.addSource("mp-points-src", { type: "geojson", data: pointCollection });
      }

      // Upsert geographic circle coverage source
      const circleSrc = map.getSource("mp-circle-src") as maplibregl.GeoJSONSource | undefined;
      if (circleSrc) {
        circleSrc.setData(circleCollection);
      } else {
        map.addSource("mp-circle-src", { type: "geojson", data: circleCollection });
      }

      // Upsert hex source
      const hexSrc = map.getSource("mp-hex-src") as maplibregl.GeoJSONSource | undefined;
      if (hexSrc) {
        hexSrc.setData(hexCollection);
      } else {
        map.addSource("mp-hex-src", { type: "geojson", data: hexCollection });
      }

      // Layer A: Geographic Coverage Circle Fill & Dashed Outline (Titik Area — skalanya ikut luas wilayah!)
      if (!map.getLayer("mp-radius-fill")) {
        map.addLayer({
          id: "mp-radius-fill",
          type: "fill",
          source: "mp-circle-src",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": 0.16,
          },
        });
      }
      if (!map.getLayer("mp-radius-outline")) {
        map.addLayer({
          id: "mp-radius-outline",
          type: "line",
          source: "mp-circle-src",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 1.8,
            "line-opacity": 0.72,
            "line-dasharray": [4, 3],
          },
        });
      }

      // Layer B: Hexagon 2D Fill & Outline (Zona Hex - Atas)
      if (!map.getLayer("mp-hex-fill")) {
        map.addLayer({
          id: "mp-hex-fill",
          type: "fill",
          source: "mp-hex-src",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": 0.28,
          },
        });
      }
      if (!map.getLayer("mp-hex-outline")) {
        map.addLayer({
          id: "mp-hex-outline",
          type: "line",
          source: "mp-hex-src",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 2,
            "line-opacity": 0.85,
          },
        });
      }

      // Layer C: Hexagon 3D Extrusion (Zona Hex - 3D)
      if (!map.getLayer("mp-hex-extrusion")) {
        map.addLayer({
          id: "mp-hex-extrusion",
          type: "fill-extrusion",
          source: "mp-hex-src",
          paint: {
            "fill-extrusion-color": ["get", "color"],
            "fill-extrusion-height": ["get", "height"],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.72,
          },
        });
      }

      // Layer D: Heatmap
      if (!map.getLayer("mp-heatmap")) {
        map.addLayer({
          id: "mp-heatmap",
          type: "heatmap",
          source: "mp-points-src",
          paint: {
            "heatmap-weight": ["interpolate", ["linear"], ["get", "count"], 1, 0.35, 10, 1],
            "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 4, 0.9, 12, 1.8],
            "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 4, 34, 10, 58],
            "heatmap-opacity": 0.78,
            "heatmap-color": [
              "interpolate",
              ["linear"],
              ["heatmap-density"],
              0,
              "rgba(37,99,235,0)",
              0.25,
              "rgba(56,189,248,0.65)",
              0.5,
              "rgba(37,99,235,0.8)",
              0.75,
              "rgba(249,115,22,0.88)",
              1,
              "rgba(220,38,38,0.95)",
            ],
          },
        });
      }

      // Toggle layer visibility by visualMode & cameraMode
      const showPoints = visualMode === "points";
      const showHex2d = visualMode === "hex" && cameraMode === "top";
      const showHex3d = visualMode === "hex" && cameraMode === "3d";
      const showHeatmap = visualMode === "heatmap";

      map.setLayoutProperty("mp-radius-fill", "visibility", showPoints ? "visible" : "none");
      map.setLayoutProperty("mp-radius-outline", "visibility", showPoints ? "visible" : "none");
      map.setLayoutProperty("mp-hex-fill", "visibility", showHex2d ? "visible" : "none");
      map.setLayoutProperty("mp-hex-outline", "visibility", showHex2d ? "visible" : "none");
      map.setLayoutProperty("mp-hex-extrusion", "visibility", showHex3d ? "visible" : "none");
      map.setLayoutProperty("mp-heatmap", "visibility", showHeatmap ? "visible" : "none");
    } catch {
      // Style belum sepenuhnya siap; style.load akan memicu ulang sinkronisasi
    }
  }, [filteredClusters, visualMode, cameraMode, showHoverTooltip, hideHoverTooltip, styleReadyTick]);

  // Update highlight class marker terpilih tanpa meremount DOM marker
  useEffect(() => {
    markersRef.current.forEach((mk) => {
      const dot = mk.getElement().querySelector<HTMLElement>(".mp-map-marker-dot");
      if (!dot) return;
      dot.classList.toggle("is-selected", dot.dataset.areaId === selectedAreaId);
    });
  }, [selectedAreaId, filteredClusters, visualMode]);

  useEffect(() => {
    syncMapLayersAndMarkers();
  }, [syncMapLayersAndMarkers]);

  // Camera toolbar actions
  const handleRotate = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ bearing: map.getBearing() + delta, duration: 350 });
  };

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 280 });
  };

  const cycleSort = () => {
    setSortMode((prev) => (prev === "count" ? "alpha" : prev === "alpha" ? "violation" : "count"));
  };

  const sortLabel =
    sortMode === "count" ? "Terbanyak" : sortMode === "alpha" ? "A-Z" : "Pelanggaran";

  const visualModeLabel =
    visualMode === "points"
      ? "Titik & Radius Area"
      : visualMode === "hex"
      ? "Zona Hexagonal"
      : "Heatmap Sebaran";

  // Modal filtered & paged members
  const modalRolesInArea = useMemo(() => {
    if (!modalCluster) return [];
    return Object.entries(modalCluster.roleCounts).sort((a, b) => b[1] - a[1]);
  }, [modalCluster]);

  const modalFilteredMembers = useMemo(() => {
    if (!modalCluster) return [];
    const q = modalSearch.trim().toLowerCase();
    return modalCluster.members.filter((m) => {
      const okRole = modalRoleFilter === "ALL" || m.person.role === modalRoleFilter;
      const okSearch =
        !q ||
        m.person.name.toLowerCase().includes(q) ||
        (m.person.code || "").toLowerCase().includes(q) ||
        (m.person.position || "").toLowerCase().includes(q) ||
        (m.person.role || "").toLowerCase().includes(q);
      return okRole && okSearch;
    });
  }, [modalCluster, modalSearch, modalRoleFilter]);

  const modalTotalPages = Math.max(1, Math.ceil(modalFilteredMembers.length / MODAL_PAGE_SIZE));
  const modalSafePage = Math.min(modalPage, modalTotalPages);
  const modalPagedMembers = useMemo(() => {
    const start = (modalSafePage - 1) * MODAL_PAGE_SIZE;
    return modalFilteredMembers.slice(start, start + MODAL_PAGE_SIZE);
  }, [modalFilteredMembers, modalSafePage]);

  // Filtered & paged violations for Area Violations Modal
  const filteredAreaViolations = useMemo(() => {
    if (!violationModalCluster) return [];
    const q = violationSearch.trim().toLowerCase();
    return violationModalCluster.violations.filter((v) => {
      const okSev = violationSeverityFilter === "ALL" || v.severity === violationSeverityFilter;
      const okQ =
        !q ||
        (v.employee || "").toLowerCase().includes(q) ||
        (v.userCode || "").toLowerCase().includes(q) ||
        (v.category || "").toLowerCase().includes(q) ||
        (v.description || "").toLowerCase().includes(q) ||
        (v.date || "").includes(q);
      return okSev && okQ;
    });
  }, [violationModalCluster, violationSearch, violationSeverityFilter]);

  const violationTotalPages = Math.max(1, Math.ceil(filteredAreaViolations.length / MODAL_PAGE_SIZE));
  const violationSafePage = Math.min(violationPage, violationTotalPages);
  const pagedAreaViolations = useMemo(() => {
    const start = (violationSafePage - 1) * MODAL_PAGE_SIZE;
    return filteredAreaViolations.slice(start, start + MODAL_PAGE_SIZE);
  }, [filteredAreaViolations, violationSafePage]);

  return (
    <>
      <article className="panel mp-map-card">
        {/* Header Bar */}
        <div className="mp-map-header">
          <div className="mp-map-title-block">
            <div className="mp-map-icon-box" aria-hidden="true">
              <Crosshair size={18} />
            </div>
            <div>
              <div className="mp-map-title-line">
                <h2>Interactive Map Dashboard — Sebaran Area Manpower</h2>
                <span className="mp-map-active-pill">{clusters.length} Area Aktif</span>
              </div>
              <p className="mp-map-subtitle">
                Radius proporsional manpower • Klik titik peta atau daftar wilayah untuk fokus area &amp; lihat daftar manpower.
              </p>
            </div>
          </div>

          <div className="mp-map-toolbar">
            {/* Visual Mode Segmented */}
            <div className="mp-map-seg-group" role="group" aria-label="Mode tampilan peta">
              <button
                type="button"
                className={visualMode === "points" ? "active" : ""}
                onClick={() => setVisualMode("points")}
              >
                <Crosshair size={13} /> Titik Area
              </button>
              <button
                type="button"
                className={visualMode === "hex" ? "active" : ""}
                onClick={() => setVisualMode("hex")}
              >
                <Hexagon size={13} /> Zona Hex
              </button>
              <button
                type="button"
                className={visualMode === "heatmap" ? "active" : ""}
                onClick={() => setVisualMode("heatmap")}
              >
                <Flame size={13} /> Heatmap
              </button>
            </div>

            {/* Camera Angle Segmented */}
            <div className="mp-map-seg-group" role="group" aria-label="Sudut pandang peta">
              <button
                type="button"
                className={cameraMode === "top" ? "active" : ""}
                onClick={() => setCameraMode("top")}
              >
                Atas
              </button>
              <button
                type="button"
                className={cameraMode === "3d" ? "active" : ""}
                onClick={() => setCameraMode("3d")}
              >
                <Compass size={13} /> 3D
              </button>
            </div>

            {/* Zoom / Rotate / Fit Controls */}
            <div className="mp-map-ctrl-group" role="group" aria-label="Kontrol kamera peta">
              <button type="button" onClick={() => handleRotate(-30)} title="Putar kiri">
                <RotateCcw size={13} />
              </button>
              <button type="button" onClick={() => handleRotate(30)} title="Putar kanan">
                <RotateCw size={13} />
              </button>
              <button type="button" onClick={() => handleZoom(-1)} title="Perkecil (Zoom Out)">
                <Minus size={13} />
              </button>
              <button type="button" onClick={() => handleZoom(1)} title="Perbesar (Zoom In)">
                <Plus size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  clearPopup();
                  fitAllBounds(true);
                }}
                title="Reset tampilan seluruh area"
              >
                <Maximize2 size={13} />
              </button>
            </div>
          </div>
        </div>

        {/* Split Body: Map Canvas (Left) + Daftar Wilayah (Right) */}
        <div className="mp-map-split-body">
          {/* Left Map Canvas */}
          <div className="mp-map-canvas-wrap">
            <div ref={mapContainerRef} className="mp-map-canvas" />
            {mapError && (
              <div className="mp-map-error-box">
                <strong>Peta WebGL tidak dapat dimuat</strong>
                <span>{mapError}</span>
              </div>
            )}

            {/* Top-left Status Badge */}
            <div className="mp-map-overlay-badge">
              <strong>{visualModeLabel}</strong>
              <span className="mp-dot-sep">•</span>
              <span>Z {zoomLevel}</span>
              <span className="mp-dot-sep">•</span>
              <span>{cameraMode === "3d" ? "Tampak 3D" : "Tampak Atas"}</span>
            </div>

            {/* Tombol cepat Reset Kamera saat sedang fokus ke salah satu area */}
            {selectedCluster && (
              <button
                type="button"
                className="mp-map-reset-cam-btn"
                onClick={() => {
                  clearPopup();
                  fitAllBounds(true);
                }}
              >
                <RotateCcw size={12} /> Reset Kamera
              </button>
            )}

            {/* 1. HOVER TOOLTIP KECIL (pointer-events: none -> kursor klik TIDAK PERNAH terhalang!) */}
            {hoveredCluster && hoverAnchor && (
              <div
                className="mp-map-hover-tooltip"
                style={{ left: `${hoverAnchor.x}px`, top: `${hoverAnchor.y}px` }}
                aria-hidden="true"
              >
                <div className="mp-hover-tip-head">
                  <span className={`mp-code-chip status-${hoveredCluster.status}`}>
                    {hoveredCluster.code}
                  </span>
                  <strong className="mp-hover-tip-mp">{hoveredCluster.totalManpower} MP</strong>
                </div>
                <div className="mp-hover-tip-title">Area {hoveredCluster.areaName}</div>
                <div className="mp-hover-tip-sub">{hoveredCluster.region}</div>
                <div className="mp-hover-tip-foot">
                  <span>Hadir / Pelanggaran</span>
                  <strong>
                    <em className="ok">{hoveredCluster.hadirPeople}</em>
                    {" / "}
                    <em className={hoveredCluster.violationCount > 0 ? "bad" : "neutral"}>
                      {hoveredCluster.violationCount}
                    </em>
                  </strong>
                </div>
              </div>
            )}

            {/* 2. DETAIL LEBAR (muncul HANYA setelah titik/lingkaran/daftar diklik; klik titik lagi -> tutup & unzoom!) */}
            {selectedCluster && (
              <div
                className={`mp-map-popup-card ${popupAnchor ? "is-positioned" : ""}`}
                style={
                  popupAnchor
                    ? { left: `${popupAnchor.x}px`, top: `${popupAnchor.y}px`, bottom: "auto" }
                    : undefined
                }
                role="dialog"
                aria-label={`Info Area ${selectedCluster.areaName}`}
              >
                <div className="mp-map-popup-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className={`mp-code-chip status-${selectedCluster.status}`}>
                      {selectedCluster.code}
                    </span>
                    <span className={`mp-status-pill status-${selectedCluster.status}`}>
                      {selectedCluster.violationCount > 0
                        ? `${selectedCluster.violationCount} Pelanggaran`
                        : "Tanpa Pelanggaran"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mp-popup-close"
                    onClick={clearPopup}
                    aria-label="Tutup popup area"
                  >
                    <X size={14} />
                  </button>
                </div>

                <h3 className="mp-map-popup-title">Area {selectedCluster.areaName}</h3>
                <p className="mp-map-popup-sub">
                  <MapPin size={12} /> {selectedCluster.region}
                </p>

                <div className="mp-map-popup-stats">
                  <div className="mp-popup-stat-box blue">
                    <strong>{selectedCluster.totalManpower}</strong>
                    <span>Total MP</span>
                  </div>
                  <div className="mp-popup-stat-box green">
                    <strong>{selectedCluster.hadirPeople}</strong>
                    <span>Hadir</span>
                  </div>
                  <div className="mp-popup-stat-box amber">
                    <strong>{selectedCluster.alertCount + selectedCluster.warningCount}</strong>
                    <span>Alert/Warn</span>
                  </div>
                </div>

                <div className="mp-map-popup-roles">
                  {Object.entries(selectedCluster.roleCounts).map(([role, cnt]) => (
                    <span key={role} className="mp-role-mini-chip">
                      {role}: <strong>{cnt}</strong>
                    </span>
                  ))}
                </div>

                {/* Info Tambahan Total Pelanggaran + Tombol Buka Modal Detail Pelanggaran */}
                <div
                  className={`mp-popup-violation-bar ${
                    selectedCluster.violationCount > 0 ? "has-violation" : ""
                  }`}
                >
                  <div className="mp-popup-violation-meta">
                    <ShieldAlert size={13} />
                    <span>
                      Pelanggaran: <strong>{selectedCluster.violationCount}</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mp-popup-violation-btn"
                    onClick={() => openAreaViolationsModal(selectedCluster.id)}
                  >
                    Lihat Detail Pelanggaran
                  </button>
                </div>

                <button
                  type="button"
                  className="mp-popup-cta-btn"
                  onClick={() => setModalAreaId(selectedCluster.id)}
                >
                  <span>Lihat {selectedCluster.totalManpower} Manpower</span>
                  <ArrowRight size={14} />
                </button>
              </div>
            )}

            {/* Bottom-left Legend Pill */}
            <div className="mp-map-legend-pill">
              <span className="mp-legend-item">
                <i className="dot clean" /> Tanpa Pelanggaran
              </span>
              <span className="mp-legend-item">
                <i className="dot violation" /> Ada Pelanggaran
              </span>
            </div>
          </div>

          {/* Right Area Directory Panel */}
          <aside className="mp-map-directory">
            <div className="mp-dir-head">
              <div className="mp-dir-title">
                <Users size={14} className="text-blue" />
                <span>
                  DAFTAR WILAYAH ({filteredClusters.length}/{clusters.length})
                </span>
              </div>
              <button
                type="button"
                className="mp-dir-sort-btn"
                onClick={cycleSort}
                title="Ubah urutan wilayah"
              >
                <ArrowUpDown size={12} /> {sortLabel}
              </button>
            </div>

            <div className="mp-dir-search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Cari kode (SBY, DPS...) atau area..."
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
              />
              {listSearch && (
                <button
                  type="button"
                  className="mp-dir-clear-btn"
                  onClick={() => setListSearch("")}
                  aria-label="Hapus pencarian"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="mp-dir-filter-pills mp-dir-filter-three">
              <button
                type="button"
                className={statusFilter === "ALL" ? "active" : ""}
                onClick={() => setStatusFilter("ALL")}
              >
                Semua ({clusters.length})
              </button>
              <button
                type="button"
                className={`violation ${statusFilter === "violation" ? "active" : ""}`}
                onClick={() => setStatusFilter("violation")}
              >
                Pelanggaran ({statusCounts.withViolation})
              </button>
              <button
                type="button"
                className={`clean ${statusFilter === "clean" ? "active" : ""}`}
                onClick={() => setStatusFilter("clean")}
              >
                Bersih ({statusCounts.clean})
              </button>
            </div>

            <div className="mp-dir-list">
              {filteredClusters.length === 0 ? (
                <div className="mp-dir-empty">
                  Tidak ada wilayah yang cocok dengan pencarian/filter.
                </div>
              ) : (
                filteredClusters.map((c) => {
                  const isActive = selectedAreaId === c.id;
                  return (
                    <div
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      className={`mp-dir-item ${isActive ? "is-active" : ""}`}
                      onClick={() => handleAreaMarkerClick(c)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleAreaMarkerClick(c);
                        }
                      }}
                    >
                      <span className={`mp-status-dot status-${c.status}`} aria-hidden="true" />
                      <span className="mp-dir-code">{c.code}</span>
                      <div className="mp-dir-item-info">
                        <strong>Area {c.areaName}</strong>
                        <small>{c.region}</small>
                      </div>
                      <button
                        type="button"
                        className="mp-dir-count-box"
                        title={`Klik untuk buka daftar ${c.totalManpower} manpower di ${c.areaName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          focusAreaOnMap(c);
                          setModalAreaId(c.id);
                        }}
                      >
                        {c.totalManpower}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mp-dir-footer">
              <span>
                Total Aktif: <strong>{statusCounts.totalMp} MP</strong>
              </span>
              <span className={statusCounts.totalViolations > 0 ? "mp-footer-kritis" : ""}>
                Pelanggaran: <strong>{statusCounts.totalViolations}</strong>
              </span>
            </div>
          </aside>
        </div>
      </article>

      {/* MODAL DAFTAR MANPOWER PER AREA */}
      {modalCluster && (
        <div className="modal-backdrop" onClick={() => setModalAreaId(null)}>
          <div
            className="modal-card mp-area-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="mp-map-icon-box" aria-hidden="true">
                  <MapPin size={18} />
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0 }}>Manpower Area {modalCluster.areaName}</h3>
                    <span className={`mp-code-chip status-${modalCluster.status}`}>
                      {modalCluster.code}
                    </span>
                    <span className="mp-map-active-pill">
                      {modalCluster.totalManpower} Manpower
                    </span>
                  </div>
                  <small className="muted-text">
                    {modalCluster.region} • Periode aktif: {periodDisplayLabel}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setModalAreaId(null)}
                aria-label="Tutup daftar manpower"
              >
                <X size={18} />
              </button>
            </div>

            {/* 4 Mini Summary Cards + Strip Pelanggaran */}
            <div className="mp-area-modal-kpis">
              <div className="mp-area-kpi-card blue">
                <span>Total Manpower</span>
                <strong>{modalCluster.totalManpower} Org</strong>
              </div>
              <div className="mp-area-kpi-card green">
                <span>Aktif Hadir</span>
                <strong>{modalCluster.hadirPeople} Org</strong>
              </div>
              <div className="mp-area-kpi-card sky">
                <span>Cuti / SKD</span>
                <strong>
                  {modalCluster.cutiDays} Cuti • {modalCluster.skdDays} SKD
                </strong>
              </div>
              <div className="mp-area-kpi-card amber">
                <span>Alert / Warning</span>
                <strong>
                  {modalCluster.alertCount} Alert • {modalCluster.warningCount} Warn
                </strong>
              </div>
            </div>

            <div
              className={`mp-area-violation-banner ${
                modalCluster.violationCount > 0 ? "has-violation" : ""
              }`}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <ShieldAlert size={16} />
                <span>
                  Total Pelanggaran Area {modalCluster.areaName}:{" "}
                  <strong>{modalCluster.violationCount} Catatan</strong>
                </span>
              </div>
              <button
                type="button"
                className="mp-area-violation-btn"
                onClick={() => openAreaViolationsModal(modalCluster.id)}
              >
                Lihat Detail Pelanggaran <ArrowRight size={13} />
              </button>
            </div>

            {/* Search & Role Filter */}
            <div className="mp-area-modal-toolbar">
              <div className="search-field-rounded" style={{ flex: 1, minWidth: 200 }}>
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Cari nama, kode user, atau jabatan..."
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                />
              </div>

              <div className="mp-area-role-pills">
                <button
                  type="button"
                  className={modalRoleFilter === "ALL" ? "active" : ""}
                  onClick={() => setModalRoleFilter("ALL")}
                >
                  Semua ({modalCluster.totalManpower})
                </button>
                {modalRolesInArea.map(([role, cnt]) => (
                  <button
                    key={role}
                    type="button"
                    className={modalRoleFilter === role ? "active" : ""}
                    onClick={() => setModalRoleFilter(role)}
                  >
                    {role} ({cnt})
                  </button>
                ))}
              </div>
            </div>

            {/* Tabel Daftar Manpower */}
            <div className="table-scroll" style={{ maxHeight: 380 }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 42, textAlign: "center" }}>No</th>
                    <th>Nama Manpower</th>
                    <th>Posisi / Role</th>
                    <th>Gender</th>
                    <th style={{ textAlign: "center" }}>Hadir</th>
                    <th style={{ textAlign: "center" }}>Great / Safe</th>
                    <th style={{ textAlign: "center" }}>Alert / Warn</th>
                    <th style={{ textAlign: "center" }}>Cuti / SKD</th>
                    <th style={{ textAlign: "center" }}>Pelanggaran</th>
                    <th style={{ textAlign: "right" }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {modalPagedMembers.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: "center", padding: 28 }} className="muted-text">
                        Tidak ada manpower yang cocok dengan pencarian/filter.
                      </td>
                    </tr>
                  ) : (
                    modalPagedMembers.map((row, idx) => {
                      const personViolationCount = modalCluster.violations.filter((v) =>
                        matchesViolationToPerson(v, row.person)
                      ).length;
                      return (
                        <tr key={row.person.id || row.person.username || row.person.name}>
                          <td style={{ textAlign: "center" }}>
                            {(modalSafePage - 1) * MODAL_PAGE_SIZE + idx + 1}
                          </td>
                          <td>
                            <strong>{row.person.name}</strong>
                            <div className="muted-text" style={{ fontSize: 11 }}>
                              {row.person.code || row.person.username || "-"} • {row.person.area}
                            </div>
                          </td>
                          <td>
                            <span className="mp-role-pill">{row.person.role}</span>
                            {row.person.position && row.person.position !== row.person.role && (
                              <div className="muted-text" style={{ fontSize: 11, marginTop: 2 }}>
                                {row.person.position}
                              </div>
                            )}
                          </td>
                          <td>{row.person.gender || "Laki-laki"}</td>
                          <td style={{ textAlign: "center" }}>
                            <strong>{row.hadirDays}</strong> hr
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <span style={{ color: "#15803d", fontWeight: 700 }}>{row.great}</span>
                            <span className="muted-text"> / </span>
                            <span style={{ color: "#0284c7", fontWeight: 700 }}>{row.safe}</span>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <span style={{ color: row.alert > 0 ? "#d97706" : "#94a3b8", fontWeight: 700 }}>
                              {row.alert}
                            </span>
                            <span className="muted-text"> / </span>
                            <span style={{ color: row.warning > 0 ? "#dc2626" : "#94a3b8", fontWeight: 700 }}>
                              {row.warning}
                            </span>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <span>{row.cutiDays}</span>
                            <span className="muted-text"> / </span>
                            <span>{row.skdDays}</span>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            {personViolationCount > 0 ? (
                              <button
                                type="button"
                                className="mp-violation-count-pill"
                                onClick={() =>
                                  openAreaViolationsModal(modalCluster.id, row.person.name)
                                }
                                title={`Lihat ${personViolationCount} pelanggaran ${row.person.name}`}
                              >
                                {personViolationCount}
                              </button>
                            ) : (
                              <span className="muted-text">0</span>
                            )}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="btn-soft-action"
                              style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                              onClick={() => {
                                setModalAreaId(null);
                                onOpenPersonDetail(row.person);
                              }}
                            >
                              <Eye size={13} /> Detail
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination inside modal */}
            {modalFilteredMembers.length > 0 && (
              <div className="dash-pagination-bar" style={{ marginTop: 12 }}>
                <span className="dash-pagination-info">
                  Menampilkan{" "}
                  <strong>
                    {(modalSafePage - 1) * MODAL_PAGE_SIZE + 1}-
                    {Math.min(modalFilteredMembers.length, modalSafePage * MODAL_PAGE_SIZE)}
                  </strong>{" "}
                  dari <strong>{modalFilteredMembers.length}</strong> manpower
                </span>
                {modalTotalPages > 1 && (
                  <div className="dash-pagination-controls">
                    <button
                      type="button"
                      className="dash-page-btn"
                      disabled={modalSafePage <= 1}
                      onClick={() => setModalPage(modalSafePage - 1)}
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>
                    <button
                      type="button"
                      className="dash-page-btn"
                      disabled={modalSafePage >= modalTotalPages}
                      onClick={() => setModalPage(modalSafePage + 1)}
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL DETAIL PELANGGARAN PER AREA */}
      {violationModalCluster && (
        <div className="modal-backdrop" onClick={() => setViolationModalAreaId(null)}>
          <div
            className="modal-card mp-area-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div
                  className="mp-map-icon-box"
                  style={{
                    background: violationModalCluster.violationCount > 0 ? "#fef2f2" : "#eff6ff",
                    borderColor: violationModalCluster.violationCount > 0 ? "#fecaca" : "#dbeafe",
                    color: violationModalCluster.violationCount > 0 ? "#dc2626" : "#1d4ed8",
                  }}
                  aria-hidden="true"
                >
                  <ShieldAlert size={18} />
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0 }}>
                      Detail Pelanggaran — Area {violationModalCluster.areaName}
                    </h3>
                    <span className={`mp-code-chip status-${violationModalCluster.status}`}>
                      {violationModalCluster.code}
                    </span>
                    <span
                      className={`mp-status-pill status-${violationModalCluster.status}`}
                      style={{ fontSize: 11 }}
                    >
                      {violationModalCluster.violationCount} Catatan
                    </span>
                  </div>
                  <small className="muted-text">
                    {violationModalCluster.region} • Periode aktif: {periodDisplayLabel}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setViolationModalAreaId(null)}
                aria-label="Tutup detail pelanggaran"
              >
                <X size={18} />
              </button>
            </div>

            {/* Ringkasan Tingkat Pelanggaran */}
            <div className="mp-area-modal-kpis">
              <div className="mp-area-kpi-card red">
                <span>Total Pelanggaran</span>
                <strong>{violationModalCluster.violationCount} Catatan</strong>
              </div>
              <div className="mp-area-kpi-card amber">
                <span>Berat</span>
                <strong>
                  {violationModalCluster.violations.filter((v) => v.severity === "Berat").length}
                </strong>
              </div>
              <div className="mp-area-kpi-card sky">
                <span>Sedang</span>
                <strong>
                  {violationModalCluster.violations.filter((v) => v.severity === "Sedang").length}
                </strong>
              </div>
              <div className="mp-area-kpi-card blue">
                <span>Ringan</span>
                <strong>
                  {violationModalCluster.violations.filter((v) => v.severity === "Ringan").length}
                </strong>
              </div>
            </div>

            {/* Search & Filter Tingkat */}
            <div className="mp-area-modal-toolbar">
              <div className="search-field-rounded" style={{ flex: 1, minWidth: 200 }}>
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Cari nama manpower, kategori, atau deskripsi..."
                  value={violationSearch}
                  onChange={(e) => setViolationSearch(e.target.value)}
                />
              </div>

              <div className="mp-area-role-pills">
                {(["ALL", "Berat", "Sedang", "Ringan"] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    className={violationSeverityFilter === sev ? "active" : ""}
                    onClick={() => setViolationSeverityFilter(sev)}
                  >
                    {sev === "ALL" ? "Semua" : sev}
                  </button>
                ))}
              </div>
            </div>

            <div className="table-scroll" style={{ maxHeight: 380 }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 42, textAlign: "center" }}>No</th>
                    <th>Tanggal</th>
                    <th>Manpower</th>
                    <th>Kategori</th>
                    <th>Tingkat</th>
                    <th>Deskripsi Pelanggaran</th>
                    <th>Dicatat Oleh</th>
                    <th style={{ textAlign: "right" }}>Bukti</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedAreaViolations.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: "center", padding: 30 }} className="muted-text">
                        {violationModalCluster.violationCount === 0
                          ? `Tidak ada catatan pelanggaran pada area ${violationModalCluster.areaName} di periode ${periodDisplayLabel}.`
                          : "Tidak ada catatan pelanggaran yang cocok dengan pencarian/filter."}
                      </td>
                    </tr>
                  ) : (
                    pagedAreaViolations.map((v, idx) => {
                      const proofUrl = getR2MediaUrl(v.evidenceKey || v.evidence);
                      return (
                        <tr key={v.id || `${v.employee}-${v.date}-${idx}`}>
                          <td style={{ textAlign: "center" }}>
                            {(violationSafePage - 1) * MODAL_PAGE_SIZE + idx + 1}
                          </td>
                          <td style={{ whiteSpace: "nowrap" }}>{v.date || "-"}</td>
                          <td>
                            <strong>{v.employee}</strong>
                            <div className="muted-text" style={{ fontSize: 11 }}>
                              {v.role} {v.userCode ? `• ${v.userCode}` : ""}
                            </div>
                          </td>
                          <td>
                            <span className="mp-role-pill">{v.category}</span>
                          </td>
                          <td>
                            <span className={`mp-sev-badge sev-${v.severity.toLowerCase()}`}>
                              {v.severity}
                            </span>
                          </td>
                          <td style={{ maxWidth: 260 }}>{v.description || "-"}</td>
                          <td>{v.recordedBy || "-"}</td>
                          <td style={{ textAlign: "right" }}>
                            {proofUrl ? (
                              <a
                                href={proofUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="btn-soft-action"
                                style={{ height: 26, padding: "0 8px", fontSize: 11, textDecoration: "none" }}
                              >
                                <ExternalLink size={12} /> Lihat
                              </a>
                            ) : (
                              <span className="muted-text">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {filteredAreaViolations.length > 0 && (
              <div className="dash-pagination-bar" style={{ marginTop: 12 }}>
                <span className="dash-pagination-info">
                  Menampilkan{" "}
                  <strong>
                    {(violationSafePage - 1) * MODAL_PAGE_SIZE + 1}-
                    {Math.min(filteredAreaViolations.length, violationSafePage * MODAL_PAGE_SIZE)}
                  </strong>{" "}
                  dari <strong>{filteredAreaViolations.length}</strong> pelanggaran
                </span>
                {violationTotalPages > 1 && (
                  <div className="dash-pagination-controls">
                    <button
                      type="button"
                      className="dash-page-btn"
                      disabled={violationSafePage <= 1}
                      onClick={() => setViolationPage(violationSafePage - 1)}
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>
                    <button
                      type="button"
                      className="dash-page-btn"
                      disabled={violationSafePage >= violationTotalPages}
                      onClick={() => setViolationPage(violationSafePage + 1)}
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
