import type { AuthResponse, Board, Display, Doctor, DoctorInput, Report, Schedule, ScheduleInput, Session, Ticket, User } from "./types";

export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const TOKEN_KEY = "klinikantri.token";

/** Error thrown for any failed request. `fields` has per-field messages. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

let token: string | null = localStorage.getItem(TOKEN_KEY);
let onUnauthorized: (() => void) | null = null;

export function setToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export const hasToken = () => token !== null;

/** Called when the API rejects our token, so the app can sign the user out. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(API_BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "network", "Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.");
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, e?.code ?? "error", e?.message ?? res.statusText, e?.fields ?? {});
  }
  return data as T;
}

function query(params: object): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "" && v !== false) qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

const post = <T>(path: string, body: unknown = {}) => request<T>("POST", path, body);

export const api = {
  login: (email: string, password: string) => post<AuthResponse>("/api/auth/login", { email, password }),
  register: (u: { name: string; email: string; phone: string; password: string }) => post<AuthResponse>("/api/auth/register", u),
  me: () => request<User>("GET", "/api/auth/me"),

  doctors: (all = false) => request<Doctor[]>("GET", `/api/doctors${query({ all })}`),
  createDoctor: (d: DoctorInput) => post<Doctor>("/api/doctors", d),
  updateDoctor: (id: number, d: DoctorInput) => request<Doctor>("PUT", `/api/doctors/${id}`, d),
  addSchedule: (doctorId: number, s: ScheduleInput) => post<Schedule>(`/api/doctors/${doctorId}/schedules`, s),
  updateSchedule: (doctorId: number, id: number, s: ScheduleInput) => request<Schedule>("PUT", `/api/doctors/${doctorId}/schedules/${id}`, s),
  deleteSchedule: (doctorId: number, id: number) => request<void>("DELETE", `/api/doctors/${doctorId}/schedules/${id}`),

  sessions: (p: { from?: string; days?: number; doctor_id?: number } = {}) => request<Session[]>("GET", `/api/sessions${query(p)}`),
  board: (sessionId: number) => request<Board>("GET", `/api/sessions/${sessionId}/board`),
  walkIn: (sessionId: number, w: { patient_name: string; phone: string; complaint: string }) => post<Ticket>(`/api/sessions/${sessionId}/walk-in`, w),
  callNext: (sessionId: number) => post<Ticket>(`/api/sessions/${sessionId}/call-next`),
  display: () => request<Display>("GET", "/api/display"),

  book: (sessionId: number, complaint: string) => post<Ticket>("/api/tickets", { session_id: sessionId, complaint }),
  myTickets: (scope: "upcoming" | "past") => request<Ticket[]>("GET", `/api/tickets/mine${query({ scope })}`),
  ticket: (id: number) => request<Ticket>("GET", `/api/tickets/${id}`),
  cancel: (id: number, reason: string) => post<Ticket>(`/api/tickets/${id}/cancel`, { reason }),
  checkIn: (id: number) => post<Ticket>(`/api/tickets/${id}/check-in`),
  requeue: (id: number) => post<Ticket>(`/api/tickets/${id}/requeue`),
  recall: (id: number) => post<Ticket>(`/api/tickets/${id}/recall`),
  start: (id: number) => post<Ticket>(`/api/tickets/${id}/start`),
  finish: (id: number, notes: string) => post<Ticket>(`/api/tickets/${id}/finish`, { notes }),
  skip: (id: number) => post<Ticket>(`/api/tickets/${id}/skip`),

  report: (from: string, to: string, doctorId?: number) => request<Report>("GET", `/api/reports/summary${query({ from, to, doctor_id: doctorId })}`),
};
