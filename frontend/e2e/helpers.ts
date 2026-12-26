import { expect, test as base, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// Demo accounts created by the API seed (src/KlinikAntri.Infrastructure/DemoSeeder.cs).
export const RECEPTIONIST = { email: "resepsionis@klinikantri.test", password: "demo12345" };
export const PATIENT = { email: "rina@klinikantri.test", password: "demo12345" };

// A doctor only the E2E tests use: practices every day 06:00–22:00, so there is
// always a session "today" to queue in. Created on first run, reused afterwards.
export const TEST_DOCTOR = {
  name: "dr. Uji Otomatis",
  prefix: "Z",
  email: "e2e-dokter@klinikantri.test",
  password: "password123",
};

const API = process.env.E2E_API_URL ?? "http://localhost:8083";
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

export const uid = () => (Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36)).toUpperCase().slice(-7);

/** Today in the clinic's time zone, YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

/**
 * The test doctor's session closes for online booking at 21:30 and ends at 22:00
 * clinic time; queue tests cannot run after that. Skip rather than fail.
 */
export function requireClinicHours() {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number);
  const minutes = h! * 60 + m!;
  base.skip(minutes < 5 * 60 + 5 || minutes > 21 * 60 + 25, "Queue tests need clinic time between 05:05 and 21:25 (Asia/Jakarta).");
}

export async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto("/masuk");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Kata sandi").fill(who.password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).not.toHaveURL(/\/masuk/);
}

type Who = { email: string; password: string };

/**
 * `as(who)` opens a page in its own browser context, signed in as `who` (or
 * signed out with `as(null)`), so several people can be on screen at once.
 * Every context is closed after the test, which also ends its live connection.
 */
export const test = base.extend<{ as: (who: Who | null) => Promise<Page> }>({
  as: async ({ browser }, use) => {
    const opened: BrowserContext[] = [];
    await use(async (who) => {
      const ctx = await browser.newContext();
      opened.push(ctx);
      const page = await ctx.newPage();
      if (who) await signIn(page, who);
      return page;
    });
    await Promise.all(opened.map((c) => c.close()));
  },
});
export { expect };

export async function token(request: APIRequestContext, who: { email: string; password: string }) {
  const res = await request.post(`${API}/api/auth/login`, { data: who });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).token as string;
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** A new patient account, registered through the API. */
export async function makePatient(request: APIRequestContext) {
  const id = uid();
  const creds = { email: `e2e-${id.toLowerCase()}@test.local`, password: "password123" };
  const res = await request.post(`${API}/api/auth/register`, {
    data: { name: `Pasien ${id}`, phone: `0813${String(Date.now()).slice(-8)}`, ...creds },
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = await res.json();
  return { ...creds, name: body.user.name as string, token: body.token as string };
}

/**
 * Today's session of the test doctor, with its queue emptied: anyone in the room
 * is finished or skipped, and anyone still waiting or booked is cancelled. So
 * "call next" in a test calls the patient that test put in the queue.
 */
export async function freshSession(request: APIRequestContext) {
  const staff = await token(request, RECEPTIONIST);
  const doctors = (await (await request.get(`${API}/api/doctors?all=true`, { headers: auth(staff) })).json()) as { id: number; name: string; active: boolean }[];
  let doctor = doctors.find((d) => d.name === TEST_DOCTOR.name);
  if (!doctor) {
    const res = await request.post(`${API}/api/doctors`, {
      headers: auth(staff),
      data: { name: TEST_DOCTOR.name, specialty: "Poli Umum", room: "Ruang Uji", prefix: TEST_DOCTOR.prefix, avg_service_minutes: 10, active: true, account_email: TEST_DOCTOR.email, account_password: TEST_DOCTOR.password },
    });
    expect(res.status(), await res.text()).toBe(201);
    doctor = await res.json();
    for (const day of WEEKDAYS) {
      const s = await request.post(`${API}/api/doctors/${doctor!.id}/schedules`, { headers: auth(staff), data: { day, start: "06:00", end: "22:00", quota: 100 } });
      expect(s.status(), await s.text()).toBe(201);
    }
  }

  const sessions = (await (await request.get(`${API}/api/sessions?from=${today()}&days=1&doctor_id=${doctor!.id}`)).json()) as { id: number }[];
  expect(sessions.length, "the test doctor has a session today").toBe(1);
  const session = sessions[0]!;

  const board = await (await request.get(`${API}/api/sessions/${session.id}/board`, { headers: auth(staff) })).json();
  if (board.in_room?.status === "called") await request.post(`${API}/api/tickets/${board.in_room.id}/skip`, { headers: auth(staff) });
  if (board.in_room?.status === "serving") await request.post(`${API}/api/tickets/${board.in_room.id}/finish`, { headers: auth(staff), data: { notes: "" } });
  for (const t of board.tickets as { id: number; status: string }[]) {
    if (t.status === "booked" || t.status === "waiting") await request.post(`${API}/api/tickets/${t.id}/cancel`, { headers: auth(staff), data: { reason: "Dibersihkan oleh tes E2E" } });
  }
  return { sessionId: session.id, doctorId: doctor!.id, staffToken: staff };
}

export async function bookViaApi(request: APIRequestContext, patientToken: string, sessionId: number) {
  const res = await request.post(`${API}/api/tickets`, { headers: auth(patientToken), data: { session_id: sessionId, complaint: "" } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: number; code: string };
}

export async function checkInViaApi(request: APIRequestContext, staffToken: string, ticketId: number) {
  const res = await request.post(`${API}/api/tickets/${ticketId}/check-in`, { headers: auth(staffToken) });
  expect(res.status(), await res.text()).toBe(200);
}
