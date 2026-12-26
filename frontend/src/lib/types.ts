// Mirrors the API's JSON (snake_case). Times are UTC ISO strings; dates are YYYY-MM-DD; times of day are "HH:mm".

export type Role = "patient" | "receptionist" | "doctor";
export type TicketStatus = "booked" | "waiting" | "called" | "serving" | "done" | "skipped" | "cancelled" | "no_show";
export type TicketSource = "online" | "walk_in";
export type SessionState = "upcoming" | "running" | "ended";
export type Weekday = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";

export interface User {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: Role;
  doctor_id: number | null;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface Schedule {
  id: number;
  day: Weekday;
  start: string;
  end: string;
  quota: number;
}

export interface Doctor {
  id: number;
  name: string;
  specialty: string;
  room: string;
  prefix: string;
  avg_service_minutes: number;
  active: boolean;
  account_email: string | null;
  schedules: Schedule[];
}

export interface DoctorInput {
  name: string;
  specialty: string;
  room: string;
  prefix: string;
  avg_service_minutes: number;
  active: boolean;
  account_email?: string;
  account_password?: string;
}

export interface ScheduleInput {
  day: Weekday;
  start: string;
  end: string;
  quota: number;
}

export interface DoctorBrief {
  id: number;
  name: string;
  specialty: string;
  room: string;
  prefix: string;
}

export interface Session {
  id: number;
  date: string;
  start: string;
  end: string;
  doctor: DoctorBrief;
  quota: number;
  taken: number;
  remaining: number;
  state: SessionState;
  online_open: boolean;
  now_serving: string | null;
  waiting: number;
}

export interface SessionSummary {
  id: number;
  date: string;
  start: string;
  end: string;
  doctor: DoctorBrief;
  state: SessionState;
}

export interface Ticket {
  id: number;
  code: string;
  number: number;
  status: TicketStatus;
  source: TicketSource;
  patient_name: string;
  phone: string;
  complaint: string;
  notes: string;
  call_count: number;
  created_at: string;
  checked_in_at: string | null;
  called_at: string | null;
  serving_at: string | null;
  done_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
  session: SessionSummary;
  ahead: number | null;
  estimated_call_at: string | null;
  now_serving: string | null;
}

export interface Board {
  session: Session;
  in_room: Ticket | null;
  tickets: Ticket[];
  counts: { booked: number; waiting: number; done: number; skipped: number; cancelled: number; no_show: number };
  avg_service_minutes: number;
  desk_open: boolean;
  calling_open: boolean;
}

export interface DisplayCall {
  session_id: number;
  code: string;
  room: string;
  doctor_name: string;
  status: TicketStatus;
  called_at: string;
  call_count: number;
}

export interface Display {
  date: string;
  sessions: {
    id: number;
    doctor: DoctorBrief;
    start: string;
    end: string;
    state: SessionState;
    current: DisplayCall | null;
    next: string[];
    waiting: number;
  }[];
  recent_calls: DisplayCall[];
}

export interface CallAnnouncement {
  session_id: number;
  ticket_id: number;
  code: string;
  room: string;
  doctor_name: string;
  call_count: number;
}

export interface ReportTotals {
  tickets: number;
  done: number;
  no_show: number;
  cancelled: number;
  online: number;
  walk_in: number;
  avg_wait_minutes: number | null;
  avg_service_minutes: number | null;
  no_show_rate: number;
}

export interface Report {
  from: string;
  to: string;
  totals: ReportTotals;
  /** Null when the clinic has no data for the whole previous period. */
  previous: ReportTotals | null;
  days: { date: string; done: number; no_show: number; avg_wait_minutes: number | null }[];
  doctors: { doctor: DoctorBrief; done: number; no_show: number; avg_wait_minutes: number | null; avg_service_minutes: number | null }[];
  hours: { hour: number; check_ins: number }[];
}
