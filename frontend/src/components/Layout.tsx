import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { homeFor, useAuth } from "../lib/auth";
import type { Role } from "../lib/types";
import { Avatar, cx } from "./ui";

type NavItem = { to: string; label: string; end?: boolean; external?: boolean };

const screen: NavItem = { to: "/layar", label: "Layar antrean", external: true };
const nav: Record<Role | "guest", NavItem[]> = {
  guest: [{ to: "/", label: "Jadwal dokter", end: true }, screen],
  patient: [
    { to: "/", label: "Jadwal dokter", end: true },
    { to: "/antrean", label: "Antrean saya" },
  ],
  receptionist: [
    { to: "/petugas", label: "Antrean hari ini", end: true },
    { to: "/petugas/dokter", label: "Dokter & jadwal" },
    { to: "/petugas/laporan", label: "Laporan" },
    screen,
  ],
  doctor: [{ to: "/ruang", label: "Ruang praktik" }, screen],
};

const roleBadge: Partial<Record<Role, string>> = { receptionist: "Resepsionis", doctor: "Dokter" };

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("flex items-center gap-2 font-semibold tracking-tight text-slate-900", className)}>
      <span className="grid size-8 place-items-center rounded-lg bg-brand-700 text-white" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="size-5" fill="currentColor">
          <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z" />
        </svg>
      </span>
      KlinikAntri
    </span>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const items = nav[user?.role ?? "guest"];
  const badge = user && roleBadge[user.role];

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Lewati ke konten
      </a>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <Link to={user ? homeFor(user.role) : "/"} aria-label="KlinikAntri, beranda">
            <Logo />
          </Link>
          <nav aria-label="Menu utama" className="hidden h-full items-stretch gap-1 md:flex">
            {items.map((n) => (
              <Item key={n.to} {...n} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {badge && <span className="hidden rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800 ring-1 ring-brand-200 sm:inline">{badge}</span>}
            {user ? (
              <>
                <span className="hidden items-center gap-2 text-sm text-slate-700 sm:flex">
                  <Avatar name={user.name} id={user.id} />
                  <span className="max-w-44 truncate">{user.name}</span>
                </span>
                <button
                  onClick={() => {
                    logout();
                    navigate("/");
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  Keluar
                </button>
              </>
            ) : (
              <>
                <Link to="/masuk" state={{ from: location.pathname + location.search }} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
                  Masuk
                </Link>
                <Link to="/daftar" state={{ from: location.pathname + location.search }} className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800">
                  Daftar
                </Link>
              </>
            )}
          </div>
        </div>
        {items.length > 1 && (
          <nav aria-label="Menu utama" className="flex gap-1 overflow-x-auto border-t border-slate-100 px-2 md:hidden">
            {items.map((n) => (
              <Item key={n.to} {...n} />
            ))}
          </nav>
        )}
      </header>
      <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
}

const itemClass = "flex items-center gap-1 border-b-2 px-3 py-3 text-sm font-medium whitespace-nowrap md:py-0";

function Item({ to, label, end, external }: NavItem) {
  if (external)
    return (
      <a href={to} target="_blank" rel="noreferrer" className={cx(itemClass, "border-transparent text-slate-600 hover:text-slate-900")}>
        {label}
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
        </svg>
        <span className="sr-only">(tab baru)</span>
      </a>
    );
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cx(itemClass, isActive ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-slate-900")}
    >
      {label}
    </NavLink>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <div className="mt-1 text-sm text-slate-600">{subtitle}</div>}
      </div>
      {action}
    </div>
  );
}
