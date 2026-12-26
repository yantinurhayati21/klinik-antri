import type { SessionState, TicketStatus, Weekday } from "./types";

// The clinic's timezone. Timestamps from the API are UTC and are shown in clinic time.
export const CLINIC_TZ = "Asia/Jakarta";

const idr = new Intl.NumberFormat("id-ID");
export const number = (v: number) => idr.format(v);
export const percent = (v: number) => `${Math.round(v * 100)}%`;
export const minutes = (v: number | null | undefined) => (v == null ? "-" : `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(v)} mnt`);

const timeFmt = new Intl.DateTimeFormat("id-ID", { timeZone: CLINIC_TZ, hour: "2-digit", minute: "2-digit" });
const isoFmt = new Intl.DateTimeFormat("en-CA", { timeZone: CLINIC_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** "08.15" in clinic time. */
export const time = (iso: string) => timeFmt.format(new Date(iso));

/** API "08:00" -> "08.00" (Indonesian style). */
export const clock = (hhmm: string) => hhmm.replace(":", ".");
export const timeRange = (s: { start: string; end: string }) => `${clock(s.start)}–${clock(s.end)}`;

/** Today's date at the clinic as YYYY-MM-DD. */
export const todayISO = () => isoFmt.format(new Date());

export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const utcDay = (date: string) => new Date(`${date}T12:00:00Z`);

/** "2026-12-22" -> "22 Des" (or "Sel 22" with weekday). */
export function shortDay(date: string, withWeekday = false) {
  return new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", day: "numeric", ...(withWeekday ? { weekday: "short" } : { month: "short" }) }).format(utcDay(date));
}

/** "Rab" */
export const weekdayShort = (date: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "short" }).format(utcDay(date));

/** "Selasa, 22 Desember" */
export const dayLong = (date: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(utcDay(date));

/** "Hari ini", "Besok" or "Kamis, 24 Des". */
export function relativeDay(date: string) {
  const today = todayISO();
  if (date === today) return "Hari ini";
  if (date === addDays(today, 1)) return "Besok";
  return new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" }).format(utcDay(date));
}

export const weekdayLabel: Record<Weekday, string> = {
  monday: "Senin",
  tuesday: "Selasa",
  wednesday: "Rabu",
  thursday: "Kamis",
  friday: "Jumat",
  saturday: "Sabtu",
  sunday: "Minggu",
};
export const weekdays: Weekday[] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

export const statusLabel: Record<TicketStatus, string> = {
  booked: "Belum check-in",
  waiting: "Menunggu",
  called: "Dipanggil",
  serving: "Sedang diperiksa",
  done: "Selesai",
  skipped: "Dilewati",
  cancelled: "Dibatalkan",
  no_show: "Tidak datang",
};

export const stateLabel: Record<SessionState, string> = { upcoming: "Akan datang", running: "Berlangsung", ended: "Selesai" };

/** Spoken form for the announcement: "A-007" -> "A, nol, nol, tujuh" reads badly; "A tujuh" reads well. */
export function spokenCode(code: string) {
  const [letter, num] = code.split("-");
  return `${letter} ${Number(num)}`;
}

export function initials(name: string) {
  return name
    .replace(/^(dr|drg)\.\s*/i, "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}
