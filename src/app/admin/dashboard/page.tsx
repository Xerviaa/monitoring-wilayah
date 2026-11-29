'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { geoMercator, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import baliGeoJson from '@/data/bali-regencies.json';
import { supabase, type BaliRegencyRow } from '@/lib/supabase';
import '@/app/dashboard.css';

const DASHBOARD_CONFIG = {
  appTitle: 'Sebaran kapal ber-SCPIB',
  provinceLabel: 'Provinsi Bali',
  unitLabel: 'kapal',
  pointLegendLabel: 'Titik lokasi / pelabuhan',
  lowLabel: 'sedikit',
  highLabel: '250+ kapal',
};

const BALI_REGENCIES = [
  'Kab. Badung',
  'Kab. Bangli',
  'Kab. Buleleng',
  'Kab. Gianyar',
  'Kab. Jembrana',
  'Kab. Karangasem',
  'Kab. Klungkung',
  'Kab. Tabanan',
  'Kota Denpasar',
];

const ADMIN_STORAGE_KEY = 'bali_scpb_admin_session';
const ADMIN_WELCOME_KEY = 'bali_scpb_admin_welcome';

const SVG_WIDTH = 660;
const SVG_HEIGHT = 320;
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const ZOOM_STEP = 0.5;

interface GeoFeatureItem {
  type: 'Feature';
  properties?: Record<string, unknown>;
  geometry: GeoPermissibleObjects;
}

interface GeoCollectionData {
  type: 'FeatureCollection';
  features?: GeoFeatureItem[];
}

function getRegionKey(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes('jembrana')) return 'jembrana';
  if (lower.includes('buleleng')) return 'buleleng';
  if (lower.includes('bangli')) return 'bangli';
  if (lower.includes('karangasem')) return 'karangasem';
  if (lower.includes('tabanan')) return 'tabanan';
  if (lower.includes('gianyar')) return 'gianyar';
  if (lower.includes('badung')) return 'badung';
  if (lower.includes('denpasar')) return 'denpasar';
  if (lower.includes('klungkung')) return 'klungkung';
  return lower.replace(/[^a-z0-9]+/g, '-');
}

function normalizeRegencyOption(raw: string): string {
  const key = getRegionKey(raw);
  const found = BALI_REGENCIES.find((opt) => getRegionKey(opt) === key);
  return found || '';
}

function extractFeatureLabel(props?: Record<string, unknown>): string {
  if (!props) return 'Wilayah Bali';
  const candidates = [
    props.NAME_2,
    props.name_2,
    props.kabkot,
    props.KABKOT,
    props.WADMKK,
    props.NAME,
    props.name,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return 'Wilayah Bali';
}

function getOceanBlueShade(count: number): string {
  if (count >= 80) return '#0369a1';
  if (count >= 40) return '#0284c7';
  if (count >= 15) return '#0ea5e9';
  if (count > 0) return '#38bdf8';
  return '#24334a';
}

function parseCoordinate(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function isValidBaliCoords(
  lat: number | null | undefined,
  lon: number | null | undefined
): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return lat >= -9.2 && lat <= -7.8 && lon >= 114.0 && lon <= 116.0;
}

function buildGoogleMapsUrl(row: BaliRegencyRow): string | null {
  if (isValidBaliCoords(row.latitude, row.longitude)) {
    return `https://www.google.com/maps/search/?api=1&query=${row.latitude},${row.longitude}`;
  }
  const queryParts = [row.notes, row.address, row.regency_name, 'Bali']
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  if (queryParts.length === 0) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    queryParts.join(', ')
  )}`;
}

export default function AdminDashboardPage() {
  const router = useRouter();

  const [rows, setRows] = useState<BaliRegencyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [welcomeModalOpen, setWelcomeModalOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<BaliRegencyRow | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterRegencyKey, setFilterRegencyKey] = useState<string>('all');
  const [expandedRegionKey, setExpandedRegionKey] = useState<string | null>(null);
  const [pageSizePerGroup, setPageSizePerGroup] = useState<number>(5);

  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const movedDistanceRef = useRef(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [regencyName, setRegencyName] = useState('');
  const [vesselCount, setVesselCount] = useState('0');
  const [address, setAddress] = useState('');
  const [latitudeInput, setLatitudeInput] = useState('');
  const [longitudeInput, setLongitudeInput] = useState('');
  const [companyName, setCompanyName] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<BaliRegencyRow | null>(null);

  useEffect(() => {
    try {
      const active = window.sessionStorage.getItem(ADMIN_STORAGE_KEY) === 'true';
      setIsAuthorized(active);
      if (!active) {
        router.replace('/user/dashboard');
        return;
      }
      if (window.sessionStorage.getItem(ADMIN_WELCOME_KEY) === 'true') {
        window.sessionStorage.removeItem(ADMIN_WELCOME_KEY);
        setWelcomeModalOpen(true);
      }
    } catch {
      router.replace('/user/dashboard');
    } finally {
      setSessionChecked(true);
    }
  }, [router]);

  useEffect(() => {
    if (!welcomeModalOpen) return;
    const timer = window.setTimeout(() => {
      setWelcomeModalOpen(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [welcomeModalOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWelcomeModalOpen(false);
        setModalOpen(false);
        setDeleteTarget(null);
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const { data, error } = await supabase
      .from('bali_regency_data')
      .select('*')
      .order('vessel_count', { ascending: false });

    if (error) {
      setErrorMsg(error.message);
    } else {
      setRows(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const handleLogoutAdmin = () => {
    try {
      window.sessionStorage.removeItem(ADMIN_STORAGE_KEY);
      window.sessionStorage.removeItem(ADMIN_WELCOME_KEY);
    } catch {
      // Abaikan jika browser memblokir storage
    }
    setIsAuthorized(false);
    setWelcomeModalOpen(false);
    setModalOpen(false);
    setDeleteTarget(null);
    router.push('/user/dashboard');
  };

  const handleZoomIn = () => {
    setZoomScale((prev) => Math.min(MAX_ZOOM, Number((prev + ZOOM_STEP).toFixed(2))));
  };

  const handleZoomOut = () => {
    setZoomScale((prev) => {
      const next = Math.max(MIN_ZOOM, Number((prev - ZOOM_STEP).toFixed(2)));
      if (next === MIN_ZOOM) {
        setPanOffset({ x: 0, y: 0 });
      }
      return next;
    });
  };

  const handleResetZoom = () => {
    setZoomScale(MIN_ZOOM);
    setPanOffset({ x: 0, y: 0 });
    dragOriginRef.current = null;
    setIsDragging(false);
  };

  const handleMapPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (zoomScale <= MIN_ZOOM) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    movedDistanceRef.current = 0;
    dragOriginRef.current = {
      x: e.clientX - panOffset.x,
      y: e.clientY - panOffset.y,
    };
    setIsDragging(true);
  };

  const handleMapPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragOriginRef.current) return;
    const nextX = e.clientX - dragOriginRef.current.x;
    const nextY = e.clientY - dragOriginRef.current.y;
    movedDistanceRef.current = Math.hypot(nextX - panOffset.x, nextY - panOffset.y);
    setPanOffset({ x: nextX, y: nextY });
  };

  const handleMapPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragOriginRef.current = null;
    setIsDragging(false);
  };

  const wasDragged = () => movedDistanceRef.current > 5;

  const grandTotal = useMemo(
    () => rows.reduce((sum, r) => sum + (Number(r.vessel_count) || 0), 0),
    [rows]
  );

  const countByKey = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of rows) {
      const key = getRegionKey(r.regency_name);
      map[key] = (map[key] || 0) + (Number(r.vessel_count) || 0);
    }
    return map;
  }, [rows]);

  const regencySummaryList = useMemo(() => {
    const totalsByRegency: Record<
      string,
      { key: string; label: string; count: number; firstRowId: string | null }
    > = {};

    for (const reg of BALI_REGENCIES) {
      const key = getRegionKey(reg);
      totalsByRegency[key] = {
        key,
        label: reg,
        count: 0,
        firstRowId: null,
      };
    }

    for (const r of rows) {
      const key = getRegionKey(r.regency_name);
      const existing = totalsByRegency[key];
      const val = Number(r.vessel_count) || 0;
      if (existing) {
        existing.count += val;
        if (!existing.firstRowId) existing.firstRowId = r.id;
      } else {
        totalsByRegency[key] = {
          key,
          label: r.regency_name,
          count: val,
          firstRowId: r.id,
        };
      }
    }

    return Object.values(totalsByRegency).sort((a, b) => b.count - a.count);
  }, [rows]);

  const activeRegions = useMemo(
    () => regencySummaryList.filter((item) => item.count > 0).length,
    [regencySummaryList]
  );

  const groupedEntries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filteredRows = rows.filter((r) => {
      const key = getRegionKey(r.regency_name);
      if (filterRegencyKey !== 'all' && key !== filterRegencyKey) return false;
      if (!query) return true;
      const haystack = [
        r.notes || '',
        r.regency_name || '',
        r.address || '',
        r.latitude !== null && r.latitude !== undefined ? String(r.latitude) : '',
        r.longitude !== null && r.longitude !== undefined ? String(r.longitude) : '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });

    const groupsMap: Record<
      string,
      {
        key: string;
        regencyName: string;
        totalVessels: number;
        items: BaliRegencyRow[];
      }
    > = {};

    for (const reg of BALI_REGENCIES) {
      const key = getRegionKey(reg);
      if (filterRegencyKey !== 'all' && key !== filterRegencyKey) continue;
      groupsMap[key] = {
        key,
        regencyName: reg,
        totalVessels: 0,
        items: [],
      };
    }

    for (const r of filteredRows) {
      const key = getRegionKey(r.regency_name);
      if (!groupsMap[key]) {
        groupsMap[key] = {
          key,
          regencyName: r.regency_name,
          totalVessels: 0,
          items: [],
        };
      }
      groupsMap[key].items.push(r);
      groupsMap[key].totalVessels += Number(r.vessel_count) || 0;
    }

    return Object.values(groupsMap)
      .filter((g) => g.items.length > 0 || (!query && filterRegencyKey === 'all'))
      .sort((a, b) => b.totalVessels - a.totalVessels);
  }, [rows, searchQuery, filterRegencyKey]);

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return;
    const matchRow = rows.find((r) => {
      const key = getRegionKey(r.regency_name);
      if (filterRegencyKey !== 'all' && key !== filterRegencyKey) return false;
      const haystack = [r.notes || '', r.regency_name || '', r.address || '']
        .join(' ')
        .toLowerCase();
      return haystack.includes(trimmed);
    });
    if (matchRow) {
      setExpandedRegionKey(getRegionKey(matchRow.regency_name));
    }
  };

  const toggleGroupExpand = (key: string) => {
    setExpandedRegionKey((prev) => (prev === key ? null : key));
  };

  const geoRenderData = useMemo(() => {
    const collection = baliGeoJson as unknown as GeoCollectionData;
    const features = Array.isArray(collection?.features) ? collection.features : [];

    if (features.length === 0) {
      return {
        shapes: [] as Array<{ key: string; label: string; d: string }>,
        centroids: {} as Record<string, [number, number]>,
        projectPoint: null as ((lon: number, lat: number) => [number, number] | null) | null,
      };
    }

    const featureCollectionObj: GeoPermissibleObjects = {
      type: 'FeatureCollection',
      features,
    } as unknown as GeoPermissibleObjects;

    const projection = geoMercator().fitSize(
      [SVG_WIDTH, SVG_HEIGHT],
      featureCollectionObj
    );
    const pathGenerator = geoPath().projection(projection);

    const shapes: Array<{ key: string; label: string; d: string }> = [];
    const centroids: Record<string, [number, number]> = {};

    for (const feature of features) {
      const label = extractFeatureLabel(feature.properties);
      const key = getRegionKey(label);
      const d = pathGenerator(feature.geometry) || '';

      if (d) {
        shapes.push({ key, label, d });
      }

      if (!centroids[key]) {
        const c = pathGenerator.centroid(feature.geometry);
        if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
          centroids[key] = [c[0], c[1]];
        }
      }
    }

    const projectPoint = (lon: number, lat: number): [number, number] | null => {
      const pt = projection([lon, lat]);
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
      return [pt[0], pt[1]];
    };

    return { shapes, centroids, projectPoint };
  }, []);

  const mapMarkers = useMemo(() => {
    const markers: Array<{
      row: BaliRegencyRow;
      x: number;
      y: number;
      isExactCoord: boolean;
    }> = [];

    for (const r of rows) {
      const hasCoords =
        isValidBaliCoords(r.latitude, r.longitude) && !!geoRenderData.projectPoint;

      if (!hasCoords && r.vessel_count <= 0) continue;

      let pos: [number, number] | null = null;
      if (hasCoords && geoRenderData.projectPoint) {
        pos = geoRenderData.projectPoint(r.longitude!, r.latitude!);
      }
      if (!pos) {
        const key = getRegionKey(r.regency_name);
        pos = geoRenderData.centroids[key] || null;
      }
      if (!pos) continue;

      markers.push({
        row: r,
        x: pos[0],
        y: pos[1],
        isExactCoord: hasCoords,
      });
    }

    return markers;
  }, [rows, geoRenderData]);

  const handleOpenAdd = () => {
    setEditId(null);
    setRegencyName('');
    setVesselCount('0');
    setAddress('');
    setLatitudeInput('');
    setLongitudeInput('');
    setCompanyName('');
    setModalOpen(true);
  };

  const handleOpenEdit = (row: BaliRegencyRow) => {
    setEditId(row.id);
    setRegencyName(normalizeRegencyOption(row.regency_name));
    setVesselCount(String(row.vessel_count));
    setAddress(row.address || '');
    setLatitudeInput(
      row.latitude !== null && row.latitude !== undefined ? String(row.latitude) : ''
    );
    setLongitudeInput(
      row.longitude !== null && row.longitude !== undefined ? String(row.longitude) : ''
    );
    setCompanyName(row.notes || '');
    setModalOpen(true);
  };

  const handleLatitudeChange = (val: string) => {
    const pairMatch = val.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (pairMatch) {
      setLatitudeInput(pairMatch[1]);
      setLongitudeInput(pairMatch[2]);
      return;
    }
    setLatitudeInput(val);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = regencyName.trim();
    const cleanCount = Math.max(0, Number.parseInt(vesselCount, 10) || 0);
    if (!cleanName) return;

    const parsedLat = parseCoordinate(latitudeInput);
    const parsedLon = parseCoordinate(longitudeInput);

    if (latitudeInput.trim() && parsedLat === null) {
      setErrorMsg('Format Latitude tidak valid. Contoh: -8.6500');
      return;
    }
    if (longitudeInput.trim() && parsedLon === null) {
      setErrorMsg('Format Longitude tidak valid. Contoh: 115.2167');
      return;
    }

    setSaving(true);
    setErrorMsg(null);

    const payload = {
      regency_name: cleanName,
      vessel_count: cleanCount,
      location_label: 'Provinsi Bali',
      address: address.trim() || null,
      latitude: parsedLat,
      longitude: parsedLon,
      notes: companyName.trim(),
      updated_at: new Date().toISOString(),
    };

    const res = editId
      ? await supabase.from('bali_regency_data').update(payload).eq('id', editId)
      : await supabase.from('bali_regency_data').insert(payload);

    setSaving(false);

    if (res.error) {
      setErrorMsg(res.error.message);
      return;
    }

    setExpandedRegionKey(getRegionKey(cleanName));
    setModalOpen(false);
    await fetchRows();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setErrorMsg(null);

    const { error } = await supabase
      .from('bali_regency_data')
      .delete()
      .eq('id', deleteTarget.id);

    setSaving(false);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    if (selectedId === deleteTarget.id) setSelectedId(null);
    setDeleteTarget(null);
    await fetchRows();
  };

  if (!sessionChecked || !isAuthorized) {
    return null;
  }

  const selectedRow = rows.find((r) => r.id === selectedId) || null;
  const svgTransform = `translate(${SVG_WIDTH / 2 + panOffset.x}, ${
    SVG_HEIGHT / 2 + panOffset.y
  }) scale(${zoomScale}) translate(${-SVG_WIDTH / 2}, ${-SVG_HEIGHT / 2})`;
  const detailShrinkFactor = Math.pow(zoomScale, 1.15);

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* SIDEBAR ADMIN */}
      <aside className={`app-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-title">Sistem Monitoring Wilayah</div>
          <div className="sidebar-brand-sub">{DASHBOARD_CONFIG.provinceLabel}</div>
        </div>

        <div>
          <div className="sidebar-section-label">MENU ADMIN</div>
          <nav className="sidebar-nav">
            <button
              type="button"
              onClick={() => {
                setSidebarOpen(false);
                router.push('/admin/dashboard');
              }}
              className="sidebar-item sidebar-item-active"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="sidebar-item-icon"
              >
                <rect x="3" y="3" width="7" height="18" rx="1.5" />
                <rect x="14" y="3" width="7" height="8" rx="1.5" />
                <rect x="14" y="15" width="7" height="6" rx="1.5" />
              </svg>
              <span>Dashboard Admin</span>
            </button>
          </nav>
        </div>
      </aside>

      {/* MAIN CONTENT ADMIN */}
      <main className="dash-page">
        <div className="dash-container">
          <div className="dash-header">
            <div className="dash-title-group">
              <button
                type="button"
                aria-label="Buka Menu"
                onClick={() => setSidebarOpen((prev) => !prev)}
                className="mobile-menu-btn"
              >
                ☰
              </button>
              <span className="dash-accent-bar" />
              <div>
                <div className="dash-title-row">
                  <h1 className="dash-title">{DASHBOARD_CONFIG.appTitle}</h1>
                  <span className="role-badge role-badge-admin">
                    Halaman Admin • Kelola Data
                  </span>
                </div>
                <p className="dash-subtitle">
                  Fokus {DASHBOARD_CONFIG.provinceLabel} • Mode admin aktif: bisa tambah, edit, dan hapus data
                </p>
              </div>
            </div>

            <div className="dash-actions">
              {selectedId && (
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="btn btn-secondary"
                >
                  Reset Pilihan
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenAdd}
                className="btn btn-primary"
              >
                + Tambah Data
              </button>
              <button
                type="button"
                onClick={handleLogoutAdmin}
                className="btn btn-secondary"
              >
                Keluar Admin
              </button>
            </div>
          </div>

          {errorMsg && <div className="error-banner">{errorMsg}</div>}

          <section className="main-card">
            <div className="card-header">
              <div className="card-title-wrap">
                <div className="card-icon">🗺️</div>
                <h2 className="card-title">
                  {DASHBOARD_CONFIG.appTitle} — {DASHBOARD_CONFIG.provinceLabel}
                </h2>
              </div>

              <div className="summary-pill">
                <span>{DASHBOARD_CONFIG.provinceLabel}</span>
                <span>•</span>
                <span className="summary-pill-count">
                  {grandTotal.toLocaleString('id-ID')} {DASHBOARD_CONFIG.unitLabel}
                </span>
                <span>•</span>
                <span className="summary-pill-active">{activeRegions} wilayah aktif</span>
              </div>
            </div>

            <div className="content-grid">
              <div className="map-panel" style={{ position: 'relative' }}>
                {hoveredRow && (
                  <div className="map-tooltip">
                    <div className="map-tooltip-name">
                      {hoveredRow.notes ? hoveredRow.notes : hoveredRow.regency_name}
                    </div>
                    {hoveredRow.notes && (
                      <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                        {hoveredRow.regency_name}
                      </div>
                    )}
                    <div className="map-tooltip-count">
                      {hoveredRow.vessel_count.toLocaleString('id-ID')}{' '}
                      {DASHBOARD_CONFIG.unitLabel}
                    </div>
                    {hoveredRow.address && (
                      <div style={{ fontSize: '0.72rem', color: '#cbd5e1', marginTop: '2px' }}>
                        {hoveredRow.address}
                      </div>
                    )}
                    {isValidBaliCoords(hoveredRow.latitude, hoveredRow.longitude) && (
                      <div style={{ fontSize: '0.7rem', color: '#5eead4', marginTop: '2px' }}>
                        {hoveredRow.latitude}, {hoveredRow.longitude}
                      </div>
                    )}
                  </div>
                )}

                <svg
                  viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                  className="map-svg"
                  style={{
                    cursor:
                      zoomScale > MIN_ZOOM
                        ? isDragging
                          ? 'grabbing'
                          : 'grab'
                        : 'default',
                    touchAction: 'none',
                    userSelect: 'none',
                  }}
                  onPointerDown={handleMapPointerDown}
                  onPointerMove={handleMapPointerMove}
                  onPointerUp={handleMapPointerUp}
                  onPointerCancel={handleMapPointerUp}
                >
                  <g
                    transform={svgTransform}
                    style={{ transition: isDragging ? 'none' : 'transform 0.12s ease-out' }}
                  >
                    <g
                      stroke="#0e1522"
                      strokeWidth={1.5 / Math.sqrt(zoomScale)}
                      strokeLinejoin="round"
                    >
                      {geoRenderData.shapes.map((shape, idx) => {
                        const val = countByKey[shape.key] ?? 0;
                        const matchRow =
                          rows.find((r) => getRegionKey(r.regency_name) === shape.key) ||
                          null;
                        const isSelected = matchRow && selectedId === matchRow.id;
                        return (
                          <path
                            key={`${shape.key}-${idx}`}
                            d={shape.d}
                            fill={getOceanBlueShade(val)}
                            opacity={selectedId && !isSelected ? 0.45 : 1}
                            style={{ cursor: 'pointer', transition: 'opacity 0.15s ease' }}
                            onClick={() => {
                              if (wasDragged() || !matchRow) return;
                              setSelectedId(selectedId === matchRow.id ? null : matchRow.id);
                            }}
                            onMouseEnter={() => {
                              if (matchRow) {
                                setHoveredRow(matchRow);
                              } else {
                                setHoveredRow({
                                  id: shape.key,
                                  regency_name: shape.label,
                                  vessel_count: val,
                                  location_label: 'Provinsi Bali',
                                  notes: '',
                                  updated_at: '',
                                });
                              }
                            }}
                            onMouseLeave={() => setHoveredRow(null)}
                          />
                        );
                      })}
                    </g>

                    {mapMarkers.map(({ row: r, x, y, isExactCoord }) => {
                      const active = selectedId === r.id;
                      const baseRadius = active ? 8 : isExactCoord ? 6 : 5.5;
                      const markerRadius = Math.max(1.2, baseRadius / detailShrinkFactor);
                      return (
                        <g
                          key={r.id}
                          transform={`translate(${x}, ${y})`}
                          style={{ cursor: 'pointer' }}
                          onClick={() => {
                            if (wasDragged()) return;
                            setSelectedId(active ? null : r.id);
                          }}
                          onMouseEnter={() => setHoveredRow(r)}
                          onMouseLeave={() => setHoveredRow(null)}
                        >
                          <circle
                            r={markerRadius}
                            fill="#2dd4bf"
                            stroke="#0e1522"
                            strokeWidth={Math.max(0.35, 1.8 / detailShrinkFactor)}
                          />
                        </g>
                      );
                    })}
                  </g>
                </svg>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    marginTop: '0.5rem',
                    marginBottom: '0.25rem',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      backgroundColor: 'rgba(15, 23, 42, 0.92)',
                      border: '1px solid rgba(148, 163, 184, 0.25)',
                      borderRadius: '0.5rem',
                      padding: '0.25rem',
                    }}
                  >
                    <button
                      type="button"
                      title="Zoom Out"
                      aria-label="Zoom Out"
                      onClick={handleZoomOut}
                      disabled={zoomScale <= MIN_ZOOM}
                      className="btn-mini btn-mini-edit"
                      style={{ opacity: zoomScale <= MIN_ZOOM ? 0.4 : 1 }}
                    >
                      −
                    </button>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        color: '#e2e8f0',
                        minWidth: '2.5rem',
                        textAlign: 'center',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {Math.round(zoomScale * 100)}%
                    </span>
                    <button
                      type="button"
                      title="Zoom In"
                      aria-label="Zoom In"
                      onClick={handleZoomIn}
                      disabled={zoomScale >= MAX_ZOOM}
                      className="btn-mini btn-mini-edit"
                      style={{ opacity: zoomScale >= MAX_ZOOM ? 0.4 : 1 }}
                    >
                      +
                    </button>
                    {zoomScale > MIN_ZOOM && (
                      <button
                        type="button"
                        title="Reset Zoom"
                        onClick={handleResetZoom}
                        className="btn-mini btn-mini-delete"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {zoomScale > MIN_ZOOM && (
                    <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                      Tarik peta ke segala arah untuk menggeser
                    </span>
                  )}
                </div>

                <div className="map-legend">
                  <div className="legend-scale">
                    <span>{DASHBOARD_CONFIG.lowLabel}</span>
                    <span className="legend-swatch" style={{ backgroundColor: '#24334a' }} />
                    <span className="legend-swatch" style={{ backgroundColor: '#38bdf8' }} />
                    <span className="legend-swatch" style={{ backgroundColor: '#0ea5e9' }} />
                    <span className="legend-swatch" style={{ backgroundColor: '#0284c7' }} />
                    <span className="legend-swatch" style={{ backgroundColor: '#0369a1' }} />
                    <span>{DASHBOARD_CONFIG.highLabel}</span>
                  </div>

                  <div className="legend-scale">
                    <span className="legend-dot" />
                    <span>{DASHBOARD_CONFIG.pointLegendLabel}</span>
                  </div>
                </div>
              </div>

              <div className="list-panel">
                <div className="regency-list">
                  {loading ? (
                    <div
                      style={{
                        textAlign: 'center',
                        padding: '2rem',
                        fontSize: '0.8rem',
                        color: '#94a3b8',
                      }}
                    >
                      Memuat data...
                    </div>
                  ) : (
                    regencySummaryList.map((regItem, idx) => {
                      const active =
                        !!regItem.firstRowId && selectedId === regItem.firstRowId;
                      return (
                        <div
                          key={regItem.label}
                          onClick={() => {
                            if (!regItem.firstRowId) return;
                            setSelectedId(active ? null : regItem.firstRowId);
                          }}
                          className={`regency-item ${active ? 'active' : ''}`}
                          style={{
                            cursor: regItem.firstRowId ? 'pointer' : 'default',
                          }}
                        >
                          <div className="regency-left">
                            <span className="regency-rank">{idx + 1}</span>
                            <span className="regency-name">{regItem.label}</span>
                          </div>

                          <div className="regency-right">
                            <span className="regency-count">
                              {regItem.count.toLocaleString('id-ID')}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="main-card" style={{ marginTop: '1.25rem' }}>
            <div className="card-header">
              <div className="card-title-wrap">
                <div className="card-icon">📋</div>
                <h2 className="card-title">Kelola Data Lokasi & Perusahaan per Wilayah</h2>
              </div>

              <div className="summary-pill">
                <span>{rows.length} data tersimpan</span>
                {selectedRow && (
                  <>
                    <span>•</span>
                    <span className="summary-pill-active">
                      Dipilih: {selectedRow.notes || selectedRow.regency_name}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div style={{ padding: '0 1.25rem 1.25rem' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.6rem',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '0.9rem',
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', flex: 1 }}>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    placeholder="Cari nama PT / alamat / koordinat..."
                    className="form-input"
                    style={{ maxWidth: '260px', padding: '0.42rem 0.7rem', fontSize: '0.78rem' }}
                  />

                  <select
                    value={filterRegencyKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFilterRegencyKey(val);
                      setExpandedRegionKey(val !== 'all' ? val : null);
                    }}
                    className="form-input"
                    style={{ maxWidth: '200px', padding: '0.42rem 0.7rem', fontSize: '0.78rem' }}
                  >
                    <option value="all" style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}>
                      Semua Kabupaten / Kota
                    </option>
                    {BALI_REGENCIES.map((reg) => (
                      <option
                        key={reg}
                        value={getRegionKey(reg)}
                        style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
                      >
                        {reg}
                      </option>
                    ))}
                  </select>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontSize: '0.75rem',
                    color: '#94a3b8',
                  }}
                >
                  <span>Tampil awal / wilayah:</span>
                  <select
                    value={pageSizePerGroup}
                    onChange={(e) => setPageSizePerGroup(Number(e.target.value))}
                    className="form-input"
                    style={{ width: 'auto', padding: '0.32rem 0.5rem', fontSize: '0.75rem' }}
                  >
                    <option value={5} style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}>
                      5
                    </option>
                    <option value={10} style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}>
                      10
                    </option>
                    <option value={25} style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}>
                      25
                    </option>
                  </select>
                </div>
              </div>

              {loading ? (
                <div
                  style={{
                    padding: '1.5rem',
                    textAlign: 'center',
                    color: '#94a3b8',
                    fontSize: '0.8rem',
                  }}
                >
                  Memuat data...
                </div>
              ) : groupedEntries.length === 0 ? (
                <div
                  style={{
                    padding: '1.5rem',
                    textAlign: 'center',
                    color: '#94a3b8',
                    fontSize: '0.8rem',
                  }}
                >
                  Tidak ada data yang cocok dengan filter.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                  {groupedEntries.map((group) => {
                    const isExpanded = expandedRegionKey === group.key;
                    const visibleItems = group.items.slice(0, pageSizePerGroup);
                    const hiddenCount = Math.max(0, group.items.length - visibleItems.length);

                    return (
                      <div
                        key={group.key}
                        style={{
                          border: '1px solid rgba(148, 163, 184, 0.16)',
                          borderRadius: '0.65rem',
                          backgroundColor: 'rgba(15, 23, 42, 0.55)',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => toggleGroupExpand(group.key)}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '0.75rem',
                            padding: '0.65rem 0.9rem',
                            background: isExpanded
                              ? 'rgba(56, 189, 248, 0.14)'
                              : 'rgba(30, 41, 59, 0.55)',
                            border: 'none',
                            color: '#f8fafc',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <span
                              style={{
                                fontSize: '0.75rem',
                                color: '#38bdf8',
                                width: '1rem',
                                display: 'inline-block',
                              }}
                            >
                              {isExpanded ? '▼' : '▶'}
                            </span>
                            <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                              {group.regencyName}
                            </span>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                color: '#94a3b8',
                                backgroundColor: 'rgba(15, 23, 42, 0.7)',
                                padding: '0.15rem 0.5rem',
                                borderRadius: '999px',
                              }}
                            >
                              {group.items.length} entri
                            </span>
                          </div>

                          <div
                            style={{
                              fontSize: '0.8rem',
                              fontWeight: 700,
                              color: '#5eead4',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {group.totalVessels.toLocaleString('id-ID')} {DASHBOARD_CONFIG.unitLabel}
                          </div>
                        </button>

                        {isExpanded && (
                          <div style={{ overflowX: 'auto', padding: '0.35rem 0.75rem 0.75rem' }}>
                            {group.items.length === 0 ? (
                              <div
                                style={{
                                  padding: '0.7rem',
                                  fontSize: '0.76rem',
                                  color: '#64748b',
                                  textAlign: 'center',
                                }}
                              >
                                Belum ada data perusahaan di {group.regencyName}.
                              </div>
                            ) : (
                              <>
                                <table
                                  style={{
                                    width: '100%',
                                    borderCollapse: 'collapse',
                                    fontSize: '0.78rem',
                                    color: '#e2e8f0',
                                  }}
                                >
                                  <thead>
                                    <tr
                                      style={{
                                        borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                                        textAlign: 'left',
                                        color: '#94a3b8',
                                      }}
                                    >
                                      <th style={{ padding: '0.5rem 0.5rem', width: '2.5rem' }}>#</th>
                                      <th style={{ padding: '0.5rem 0.5rem' }}>Nama Tempat / PT</th>
                                      <th style={{ padding: '0.5rem 0.5rem' }}>Alamat / Lokasi</th>
                                      <th style={{ padding: '0.5rem 0.5rem' }}>Koordinat (Lat, Lon)</th>
                                      <th style={{ padding: '0.5rem 0.5rem', textAlign: 'right' }}>
                                        Jumlah ({DASHBOARD_CONFIG.unitLabel})
                                      </th>
                                      <th style={{ padding: '0.5rem 0.5rem', textAlign: 'right' }}>
                                        Peta
                                      </th>
                                      <th style={{ padding: '0.5rem 0.5rem', textAlign: 'right' }}>
                                        Aksi
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {visibleItems.map((item, idx) => {
                                      const isRowSelected = selectedId === item.id;
                                      const hasCoord = isValidBaliCoords(
                                        item.latitude,
                                        item.longitude
                                      );
                                      const mapsUrl = buildGoogleMapsUrl(item);
                                      return (
                                        <tr
                                          key={item.id}
                                          onClick={() =>
                                            setSelectedId(isRowSelected ? null : item.id)
                                          }
                                          style={{
                                            borderBottom:
                                              '1px solid rgba(148, 163, 184, 0.08)',
                                            backgroundColor: isRowSelected
                                              ? 'rgba(45, 212, 191, 0.12)'
                                              : 'transparent',
                                            cursor: 'pointer',
                                          }}
                                        >
                                          <td style={{ padding: '0.55rem 0.5rem', color: '#94a3b8' }}>
                                            {idx + 1}
                                          </td>
                                          <td style={{ padding: '0.55rem 0.5rem', fontWeight: 600 }}>
                                            {item.notes || '-'}
                                          </td>
                                          <td style={{ padding: '0.55rem 0.5rem', color: '#cbd5e1' }}>
                                            {item.address || '-'}
                                          </td>
                                          <td
                                            style={{
                                              padding: '0.55rem 0.5rem',
                                              color: hasCoord ? '#5eead4' : '#64748b',
                                              fontVariantNumeric: 'tabular-nums',
                                              whiteSpace: 'nowrap',
                                            }}
                                          >
                                            {hasCoord
                                              ? `${item.latitude}, ${item.longitude}`
                                              : '-'}
                                          </td>
                                          <td
                                            style={{
                                              padding: '0.55rem 0.5rem',
                                              textAlign: 'right',
                                              fontWeight: 700,
                                              fontVariantNumeric: 'tabular-nums',
                                            }}
                                          >
                                            {item.vessel_count.toLocaleString('id-ID')}
                                          </td>
                                          <td
                                            style={{
                                              padding: '0.55rem 0.5rem',
                                              textAlign: 'right',
                                              whiteSpace: 'nowrap',
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            {mapsUrl ? (
                                              <a
                                                href={mapsUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="btn-mini btn-mini-edit"
                                                style={{
                                                  display: 'inline-block',
                                                  textDecoration: 'none',
                                                }}
                                              >
                                                Buka Maps
                                              </a>
                                            ) : (
                                              <span style={{ color: '#64748b' }}>-</span>
                                            )}
                                          </td>
                                          <td
                                            style={{
                                              padding: '0.55rem 0.5rem',
                                              textAlign: 'right',
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <div
                                              style={{
                                                display: 'inline-flex',
                                                gap: '0.3rem',
                                              }}
                                            >
                                              <button
                                                type="button"
                                                onClick={() => handleOpenEdit(item)}
                                                className="btn-mini btn-mini-edit"
                                              >
                                                Edit
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setDeleteTarget(item)}
                                                className="btn-mini btn-mini-delete"
                                              >
                                                Hapus
                                              </button>
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>

                                {hiddenCount > 0 && (
                                  <div
                                    style={{
                                      marginTop: '0.5rem',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      fontSize: '0.73rem',
                                      color: '#94a3b8',
                                    }}
                                  >
                                    <span>
                                      Menampilkan {visibleItems.length} dari {group.items.length}{' '}
                                      data di {group.regencyName}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setPageSizePerGroup((n) => n + 25)}
                                      className="btn-mini btn-mini-edit"
                                    >
                                      Tampilkan Semua
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* POP-UP SAMBUTAN DI HALAMAN ADMIN (TANPA TOMBOL TAMBAHAN) */}
        {welcomeModalOpen && (
          <div onClick={() => setWelcomeModalOpen(false)} className="modal-backdrop">
            <div onClick={(e) => e.stopPropagation()} className="modal-card">
              <div className="modal-header">
                <div className="modal-header-left">
                  <div className="modal-icon">👋</div>
                  <div>
                    <h3 className="modal-title">Selamat Datang, Admin!</h3>
                    <p className="modal-desc">
                      Autentikasi PIN berhasil • {DASHBOARD_CONFIG.appTitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setWelcomeModalOpen(false)}
                  className="modal-close"
                >
                  ×
                </button>
              </div>

              <p
                className="modal-desc"
                style={{ color: '#e2e8f0', lineHeight: 1.6, marginBottom: '0.25rem' }}
              >
                Halo Admin, silakan kelola data sebaran kapal di{' '}
                <strong>{DASHBOARD_CONFIG.provinceLabel}</strong> (tambah, edit, dan hapus data per
                kabupaten/kota).
              </p>
            </div>
          </div>
        )}

        {/* POP-UP TAMBAH / EDIT DATA */}
        {modalOpen && (
          <div className="modal-backdrop">
            <div className="modal-card modal-card-wide">
              <div className="modal-header">
                <div>
                  <h3 className="modal-title">
                    {editId ? 'Edit Data Wilayah Bali' : 'Tambah Data Wilayah Bali'}
                  </h3>
                  <p className="modal-desc">Simpan nama perusahaan/tempat, alamat, dan koordinat</p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="modal-close"
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleSave} className="form-stack">
                <div>
                  <label className="form-label">Nama Tempat / Perusahaan / PT</label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Contoh: PT. Samudera Bali / Pelabuhan Benoa"
                    className="form-input"
                  />
                </div>

                <div>
                  <label className="form-label">Kabupaten / Kota</label>
                  <select
                    required
                    value={regencyName}
                    onChange={(e) => setRegencyName(e.target.value)}
                    className="form-input"
                  >
                    <option value="" disabled style={{ backgroundColor: '#0f172a', color: '#94a3b8' }}>
                      -- Pilih Kabupaten / Kota --
                    </option>
                    {BALI_REGENCIES.map((reg) => (
                      <option
                        key={reg}
                        value={reg}
                        style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
                      >
                        {reg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="form-label">
                    Jumlah ({DASHBOARD_CONFIG.unitLabel})
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={vesselCount}
                    onChange={(e) => setVesselCount(e.target.value)}
                    className="form-input"
                  />
                </div>

                <div>
                  <label className="form-label">Alamat / Lokasi Pelabuhan</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Contoh: Jl. Raya Pelabuhan Benoa, Denpasar Selatan"
                    className="form-input"
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div>
                    <label className="form-label">Latitude (Lintang)</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={latitudeInput}
                      onChange={(e) => handleLatitudeChange(e.target.value)}
                      placeholder="Contoh: -8.7467"
                      className="form-input"
                    />
                  </div>

                  <div>
                    <label className="form-label">Longitude (Bujur)</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={longitudeInput}
                      onChange={(e) => setLongitudeInput(e.target.value)}
                      placeholder="Contoh: 115.2167"
                      className="form-input"
                    />
                  </div>
                </div>

                <div className="modal-footer">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="btn btn-secondary"
                  >
                    Batal
                  </button>
                  <button type="submit" disabled={saving} className="btn btn-primary">
                    {saving ? 'Menyimpan...' : 'Simpan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* POP-UP HAPUS DATA */}
        {deleteTarget && (
          <div onClick={() => setDeleteTarget(null)} className="modal-backdrop">
            <div onClick={(e) => e.stopPropagation()} className="modal-card">
              <div className="modal-header">
                <h3 className="modal-title">Hapus Data?</h3>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="modal-close"
                >
                  ×
                </button>
              </div>
              <p className="modal-desc" style={{ color: '#e2e8f0', lineHeight: 1.5 }}>
                Hapus data{' '}
                <strong>
                  {deleteTarget.notes
                    ? `${deleteTarget.notes} (${deleteTarget.regency_name})`
                    : deleteTarget.regency_name}
                </strong>{' '}
                ({deleteTarget.vessel_count.toLocaleString('id-ID')} {DASHBOARD_CONFIG.unitLabel})?
              </p>
              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="btn btn-secondary"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleConfirmDelete}
                  className="btn btn-danger"
                >
                  {saving ? 'Menghapus...' : 'Hapus'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}