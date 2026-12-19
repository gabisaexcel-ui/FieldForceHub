import {
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  FileText,
  Filter,
  ShoppingBag,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canReviewOperational, scopeLabel } from "../../lib/access";
import { fetchTodayAttendance, type LiveAttendanceItem } from "../../lib/attendanceService";
import { fetchAllAccounts } from "../../lib/authService";
import { fetchExpenses, getCashAdvance } from "../../lib/expenseService";
import { computeLeaveBalance, fetchLeaveRequests } from "../../lib/leaveService";
import { fetchProgramItems } from "../../lib/programTrackerService";
import { fetchSkpDocuments } from "../../lib/skpService";
import { fetchViolations } from "../../lib/violationService";
import type {
  DemoAccount,
  ExpenseClaim,
  LeaveRequest,
  ModuleKey,
  ProgramTrackerItem,
  SkpDocument,
  ViolationRecord,
} from "../../types";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function DashboardModule({
  account,
  onToast,
  onNavigate,
}: {
  account: DemoAccount;
  onToast: (message: string) => void;
  onNavigate?: (key: ModuleKey) => void;
}) {
  const isSupervisor = canReviewOperational(account) || account.role === "TS" || account.role === "KAM";
  const currentPeriodLabel = useMemo(
    () =>
      new Date().toLocaleDateString("id-ID", { month: "short", year: "numeric" }).replace(" ", "-"),
    []
  );
  const [filterPeriod, setFilterPeriod] = useState(currentPeriodLabel);
  const [areaFilter, setAreaFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [filterDropdown, setFilterDropdown] = useState(false);

  const [manpowerList, setManpowerList] = useState<DemoAccount[]>([]);
  const [todayAttendance, setTodayAttendance] = useState<LiveAttendanceItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [skps, setSkps] = useState<SkpDocument[]>([]);
  const [expenses, setExpenses] = useState<ExpenseClaim[]>([]);
  const [programs, setPrograms] = useState<ProgramTrackerItem[]>([]);
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [cashAdvance, setCashAdvance] = useState<number>(2000000);

  const loadAll = useCallback(async () => {
    const [accs, att, lv, sk, ex, pr, vi] = await Promise.all([
      fetchAllAccounts(),
      fetchTodayAttendance(),
      fetchLeaveRequests(),
      fetchSkpDocuments(),
      fetchExpenses(),
      fetchProgramItems(),
      fetchViolations(),
    ]);
    setManpowerList(accs);
    setTodayAttendance(att);
    setLeaves(lv);
    setSkps(sk);
    setExpenses(ex);
    setPrograms(pr);
    setViolations(vi);
    setCashAdvance(getCashAdvance());
  }, []);

  useEffect(() => {
    void loadAll();
    const onSync = () => void loadAll();
    window.addEventListener("fieldforce:data-changed", onSync);
    window.addEventListener("fieldforce:attendance-updated", onSync);
    return () => {
      window.removeEventListener("fieldforce:data-changed", onSync);
      window.removeEventListener("fieldforce:attendance-updated", onSync);
    };
  }, [loadAll]);

  const areasList = useMemo(
    () => Array.from(new Set(manpowerList.map((m) => m.area).filter(Boolean))).sort(),
    [manpowerList]
  );

  const filteredManpower = useMemo(() => {
    return manpowerList.filter((m) => {
      const okArea = areaFilter === "ALL" || m.area.toLowerCase().includes(areaFilter.toLowerCase());
      const okRole = roleFilter === "ALL" || m.role === roleFilter;
      return okArea && okRole;
    });
  }, [manpowerList, areaFilter, roleFilter]);

  const filteredAttendance = useMemo(() => {
    return todayAttendance.filter((a) => {
      const okArea = areaFilter === "ALL" || a.area.toLowerCase().includes(areaFilter.toLowerCase());
      const okRole = roleFilter === "ALL" || a.role === roleFilter;
      return okArea && okRole;
    });
  }, [todayAttendance, areaFilter, roleFilter]);

  const totalClaimUsed = useMemo(
    () =>
      expenses
        .filter((e) => e.status !== "Rejected")
        .reduce((sum, e) => sum + (e.amount || 0), 0),
    [expenses]
  );
  const remainingCash = cashAdvance - totalClaimUsed;

  const pendingFcLeaves = leaves.filter((l) => l.status === "FC Review").length;
  const waitingHoLeaves = leaves.filter((l) => l.status === "Menunggu HO TTD").length;
  const waitingTsSkp = skps.filter((s) => s.status === "Menunggu TTD TS").length;
  const waitingFcSkp = skps.filter(
    (s) => s.status === "Draft FC" || s.status === "Pengajuan Toko Baru" || s.status === "Menunggu Verifikasi FC"
  ).length;
  const pendingExpenses = expenses.filter((e) => e.status === "Pending").length;
  const unverifiedPrograms = programs.filter((p) => p.verificationStatus !== "Terverifikasi").length;

  const myBalance = useMemo(
    () => computeLeaveBalance(account.name, account.code || account.username, leaves),
    [account.name, account.code, account.username, leaves]
  );

  const myTodayCheckin = useMemo(
    () =>
      todayAttendance.find(
        (a) =>
          (account.code && a.userCode === account.code) ||
          a.name.toLowerCase() === account.name.toLowerCase()
      ),
    [todayAttendance, account]
  );

  const recentFeed = useMemo(() => {
    const items: { initials: string; name: string; action: string; status: string; time: string; tone: string }[] = [];
    leaves.slice(0, 2).forEach((l) =>
      items.push({
        initials: l.employee.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase(),
        name: l.employee,
        action: `${l.typeLabel} (${l.dates})`,
        status: l.status,
        time: l.updatedAt,
        tone: "blue",
      })
    );
    expenses
      .filter((e) => e.amount > 0)
      .slice(0, 2)
      .forEach((e) =>
        items.push({
          initials: e.employee.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase(),
          name: e.employee,
          action: `Klaim ${e.type} ${currency.format(e.amount)}`,
          status: e.status,
          time: e.date,
          tone: "green",
        })
      );
    skps.slice(0, 1).forEach((s) =>
      items.push({
        initials: "SK",
        name: s.store,
        action: `${s.skpNumber} • ${s.program}`,
        status: s.status,
        time: s.city,
        tone: "purple",
      })
    );
    return items.slice(0, 5);
  }, [leaves, expenses, skps]);

  const attPct = filteredManpower.length
    ? Math.round((filteredAttendance.length / filteredManpower.length) * 100)
    : 0;

  return (
    <div className="dashboard-view-container">
      {/* Header */}
      <div className="dashboard-header-row">
        <div>
          <h1 className="dashboard-title">Dashboard Overview</h1>
          <p className="dashboard-subtitle">
            {scopeLabel(account)} • Monitoring Operasional Terpadu
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          {isSupervisor && (
            <>
              <div className="filter-pill-inline">
                <Filter size={13} />
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  aria-label="Filter Role"
                >
                  <option value="ALL">Semua Role</option>
                  <option value="FC">FC</option>
                  <option value="MD">MD</option>
                  <option value="MDPS">MDPS</option>
                  <option value="Salesman">Salesman</option>
                </select>
              </div>

              <div className="filter-pill-inline">
                <select
                  value={areaFilter}
                  onChange={(e) => setAreaFilter(e.target.value)}
                  aria-label="Filter Area"
                >
                  <option value="ALL">Semua Area</option>
                  {areasList.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="period-filter-wrapper">
            <button
              className="filter-pill-dropdown-btn"
              onClick={() => setFilterDropdown((prev) => !prev)}
            >
              <span>Filter {filterPeriod}</span>
              <ChevronDown size={14} />
            </button>
            {filterDropdown && (
              <div className="filter-dropdown-menu">
                {[currentPeriodLabel, "Okt-2026", "Nov-2026", "Des-2026"].filter(
                  (v, i, arr) => arr.indexOf(v) === i
                ).map((p) => (
                  <button
                    key={p}
                    className={`filter-dropdown-item ${filterPeriod === p ? "active" : ""}`}
                    onClick={() => {
                      setFilterPeriod(p);
                      setFilterDropdown(false);
                      onToast(`Periode dashboard diganti ke ${p}`);
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Personal Quick Status Strip for All Roles */}
      <article className="panel personal-quick-strip">
        <div className="personal-strip-item">
          <small>Status Check-in Hari Ini ({account.name})</small>
          <strong>
            {myTodayCheckin
              ? `${myTodayCheckin.status} (${myTodayCheckin.checkIn} WIB)`
              : "Belum Check-in Hari Ini"}
          </strong>
        </div>
        <div className="personal-strip-item">
          <small>Sisa Saldo Cuti Tahunan</small>
          <strong>{myBalance.remaining} Hari (Max 2 hr/bln)</strong>
        </div>
        <div className="personal-strip-item">
          <small>Catatan Pelanggaran Personal</small>
          <strong>
            {
              violations.filter(
                (v) => v.employee.toLowerCase() === account.name.toLowerCase()
              ).length
            }{" "}
            Catatan
          </strong>
        </div>
        <div className="personal-strip-actions">
          <button className="btn-soft-action" onClick={() => onNavigate?.("attendance")}>
            <CalendarDays size={14} /> Presensi
          </button>
          <button className="btn-primary-action" onClick={() => onNavigate?.("reports")}>
            <FileText size={14} /> Report Per Orang
          </button>
        </div>
      </article>

      {/* 3 Stat Cards Row */}
      <section className="stat-cards-triad" aria-label="Statistik utama">
        <article className="triad-card">
          <div className="triad-icon-circle blue">
            <Users size={20} />
          </div>
          <div className="triad-content">
            <div className="triad-value-row">
              <strong className="triad-number">{filteredManpower.length}</strong>
              <span className="triad-badge-delta green">
                <ArrowUpRight size={12} /> {filterPeriod}
              </span>
            </div>
            <span className="triad-label">Total Manpower Terdaftar</span>
          </div>
          <div className="mini-bars-graphic blue">
            <span style={{ height: "45%" }} />
            <span style={{ height: "65%" }} />
            <span style={{ height: "55%" }} />
            <span style={{ height: "85%" }} />
            <span style={{ height: "75%" }} />
            <span style={{ height: "95%" }} />
            <span style={{ height: "80%" }} />
          </div>
        </article>

        <article className="triad-card">
          <div className="triad-icon-circle coral">
            <ShoppingBag size={20} />
          </div>
          <div className="triad-content">
            <div className="triad-value-row">
              <strong className="triad-number">{filteredAttendance.length}</strong>
              <span className="triad-badge-delta green">
                <ArrowUpRight size={12} /> {attPct}%
              </span>
            </div>
            <span className="triad-label">Check-in Hari Ini (Live)</span>
          </div>
          <div className="mini-bars-graphic coral">
            <span style={{ height: "55%" }} />
            <span style={{ height: "75%" }} />
            <span style={{ height: "60%" }} />
            <span style={{ height: "90%" }} />
            <span style={{ height: "80%" }} />
            <span style={{ height: "100%" }} />
            <span style={{ height: "85%" }} />
          </div>
        </article>

        <article className="triad-card">
          <div className="triad-icon-circle mint">
            <CircleDollarSign size={20} />
          </div>
          <div className="triad-content">
            <div className="triad-value-row">
              <strong className="triad-number">{currency.format(totalClaimUsed)}</strong>
              <span className="triad-badge-delta green">
                <ArrowUpRight size={12} /> {remainingCash >= 0 ? "Plafon Aman" : "Over Plafon"}
              </span>
            </div>
            <span className="triad-label">
              Expenses Terpakai (Sisa {currency.format(remainingCash)})
            </span>
          </div>
          <div className="mini-bars-graphic mint">
            <span style={{ height: "35%" }} />
            <span style={{ height: "50%" }} />
            <span style={{ height: "65%" }} />
            <span style={{ height: "45%" }} />
            <span style={{ height: "80%" }} />
            <span style={{ height: "75%" }} />
            <span style={{ height: "90%" }} />
          </div>
        </article>
      </section>

      {/* Hero Chart */}
      <article className="panel hero-chart-panel">
        <div className="panel-top-row">
          <div>
            <h2 className="panel-title">Visualisasi Data Operasional</h2>
            <small className="panel-subtext">
              Ringkasan Kehadiran, Program SKP ({skps.filter((s) => s.status === "Program Jalan").length} Jalan /{" "}
              {skps.length} Total), & Dokumentasi Foto ({programs.length} Toko)
            </small>
          </div>
          <div className="chart-legend-tags">
            <span className="legend-tag">
              <i className="dot blue" /> Hadir
            </span>
            <span className="legend-tag">
              <i className="dot mint" /> Program Berjalan
            </span>
          </div>
        </div>

        <div className="hero-svg-chart-container">
          <svg viewBox="0 0 880 220" preserveAspectRatio="none" className="wave-chart-svg">
            <defs>
              <linearGradient id="blueGlowGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#258fe5" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#258fe5" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            {[40, 90, 140, 180].map((y) => (
              <line key={y} x1="0" y1={y} x2="880" y2={y} stroke="#edf2f8" strokeWidth="1" />
            ))}
            <path
              d="M0,165 C70,160 120,80 190,140 C260,200 330,85 410,130 C490,175 560,40 640,110 C720,180 790,60 880,75 L880,220 L0,220 Z"
              fill="url(#blueGlowGradient)"
            />
            <path
              d="M0,165 C70,160 120,80 190,140 C260,200 330,85 410,130 C490,175 560,40 640,110 C720,180 790,60 880,75"
              fill="none"
              stroke="#268fe5"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </svg>
          <div className="chart-horizontal-days">
            <span>Senin</span>
            <span>Selasa</span>
            <span>Rabu</span>
            <span>Kamis</span>
            <span>Jumat</span>
            <span>Sabtu</span>
            <span>Minggu</span>
          </div>
        </div>
      </article>

      {/* Bottom Dual Grid: Recent Activities & Actionable Tasks */}
      <section className="dashboard-bottom-dual-grid">
        <article className="panel activities-panel">
          <div className="panel-top-row">
            <h2 className="panel-title">Aktivitas Terbaru (Live)</h2>
            <button className="text-link-btn" onClick={() => onNavigate?.("reports")}>
              Report Personal <ChevronRight size={14} />
            </button>
          </div>

          <div className="activities-table-styled">
            <div className="act-header-row">
              <span>Pengguna / Toko</span>
              <span>Status</span>
              <span>Waktu / Area</span>
            </div>
            {recentFeed.length === 0 ? (
              <div className="muted-text" style={{ padding: "24px 12px", textAlign: "center", fontSize: 13 }}>
                Belum ada aktivitas operasional. Mulai coba dari Presensi, Cuti & Izin, SKP, Program Tracker, atau Expenses.
              </div>
            ) : (
              recentFeed.map((act, idx) => (
                <div className="act-data-row" key={`${act.name}-${idx}`}>
                  <div className="act-user-col">
                    <div className={`avatar-circle mini ${act.tone}`}>{act.initials}</div>
                    <div className="act-user-text">
                      <strong>{act.name}</strong>
                      <small>{act.action}</small>
                    </div>
                  </div>
                  <div className="act-status-col">
                    <span className={`status-pill ${act.tone}`}>{act.status}</span>
                  </div>
                  <div className="act-time-col">
                    <time>{act.time}</time>
                  </div>
                </div>
              ))
            )}
          </div>
        </article>

        <article className="panel tasks-panel">
          <div className="panel-top-row">
            <h2 className="panel-title">Antrean Tugas & Approval</h2>
            <span className="tasks-count-badge">Live</span>
          </div>

          <div className="tasks-checklist">
            <button className="task-item-btn" onClick={() => onNavigate?.("leave")}>
              <div className="check-circle-icon green">
                <Check size={14} />
              </div>
              <div className="task-text-info">
                <strong>Review Cuti, SKD, Tukar Off & Adjustment</strong>
                <small>
                  {pendingFcLeaves} menunggu review FC • {waitingHoLeaves} menunggu TTD HO
                </small>
              </div>
              <ChevronRight size={15} className="task-arrow" />
            </button>

            <button className="task-item-btn" onClick={() => onNavigate?.("skp")}>
              <div className="check-circle-icon blue">
                <Check size={14} />
              </div>
              <div className="task-text-info">
                <strong>SKP Otomatis & Tanda Tangan TS</strong>
                <small>
                  {waitingTsSkp} SKP menunggu TTD TS • {waitingFcSkp} menunggu aksi FC
                </small>
              </div>
              <ChevronRight size={15} className="task-arrow" />
            </button>

            <button className="task-item-btn" onClick={() => onNavigate?.("expenses")}>
              <div className="check-circle-icon orange">
                <Check size={14} />
              </div>
              <div className="task-text-info">
                <strong>Approval Nota & Pencairan Expenses</strong>
                <small>
                  {pendingExpenses} nota Pending approval • Sisa kas {currency.format(remainingCash)}
                </small>
              </div>
              <ChevronRight size={15} className="task-arrow" />
            </button>

            <button className="task-item-btn" onClick={() => onNavigate?.("programs")}>
              <div className="check-circle-icon red">
                <Clock3 size={14} />
              </div>
              <div className="task-text-info">
                <strong>Verifikasi Dokumentasi Foto Program</strong>
                <small>{unverifiedPrograms} dokumentasi toko menunggu verifikasi FC</small>
              </div>
              <ChevronRight size={15} className="task-arrow" />
            </button>
          </div>
        </article>
      </section>
    </div>
  );
}
