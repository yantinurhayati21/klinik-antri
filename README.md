# KlinikAntri

**Online queue for a small clinic.** Patients take a number from home and watch their place move in real time. The receptionist checks them in, the doctor calls the next patient with one button, and the waiting-room TV shows and reads out every call.

Built with **ASP.NET Core 10 + SignalR, PostgreSQL, React + TypeScript**, and tested at four levels: domain unit tests, API integration tests on a real PostgreSQL (including concurrency), Postman contract tests and Playwright end-to-end tests that drive three browsers at once.

![Waiting-room screen](docs/screenshots/01-display.png)

| Patient's ticket (live) | Receptionist desk |
|---|---|
| ![Ticket](docs/screenshots/02-ticket.png) | ![Desk](docs/screenshots/04-desk.png) |
| **Doctor's room** | **Reports** |
| ![Room](docs/screenshots/05-room.png) | ![Reports](docs/screenshots/06-reports.png) |

## The flow

```
Patient                    Receptionist               Doctor                    Waiting-room TV
───────                    ────────────               ──────                    ───────────────
takes number B-014  ──►    sees "not checked in"
(online, up to 7 days)
arrives at the clinic ──►  Check-in ───────────────►  B-014 in "next" list
"2 patients ahead,                                    Call next ──────────────►  B-014 → Ruang 2
 called ±16.40"                                                                  (flash + voice)
"Your turn! Ruang 2" ◄──────────────────────────────  Start exam
                                                      Finish + note ─────────►  patient sees the note
```

- **Patient:** schedule of every doctor for 7 days, take a number (with an optional complaint), a live ticket page: place in line, estimated call time, who is being served, a "Your turn!" banner with a chime and vibration, cancel.
- **Receptionist:** today's sessions, check-in, walk-in patients (they join the line at once), send a returning patient back into the line, cancel with a reason, doctors and weekly schedules, reports.
- **Doctor:** who is in the room, the next patients, call / recall / start / skip / finish with a note for the patient.
- **Waiting-room screen** (`/layar`, no sign-in): the latest call large, every doctor's current and next numbers, previous calls, and an optional Indonesian voice announcement ("Nomor antrean, B 14. Silakan ke Ruang 2.") using the browser's speech synthesis. It never shows names, only numbers.

## Queue rules

| Rule | Why |
|---|---|
| `booked → waiting → called → serving → done`, plus `skipped`, `cancelled`, `no_show`. Every move is a method on the `Ticket` entity that refuses invalid transitions. | One place decides what can happen; the API maps a refusal to `409 invalid_transition`. |
| Only checked-in patients are called. | Patients booked online but still at home must not hold up the line. |
| A skipped patient who comes back goes **after the next two** waiting patients; so does someone who checks in after their number has passed. | Fair to the people who waited, without sending the patient to the end. |
| Estimate = place in line × average of the last 5 exams that day (after 3), otherwise the doctor's planned minutes, rounded up to 5 minutes. | It adapts to the doctor's real pace during the day. |
| Online booking: up to 7 days ahead, closes 30 minutes before the session ends. Walk-ins and check-in open 60 minutes before the session starts. | |
| Max 3 active tickets per patient, one per session. Quota counts every ticket that is not cancelled. Numbers are never reused. | A cancelled B-007 never becomes someone else's B-007. |
| Sessions that end close automatically; anyone still booked or waiting becomes `no_show`. | Reports count no-shows correctly. |

## How it stays correct under load

Two receptionists pressing *Check-in*, a doctor double-clicking *Call next*, 25 patients booking the last places at the same second: every queue change runs in a transaction that first locks the session row (`SELECT … FOR UPDATE`), so changes to one session happen one after another while other sessions are unaffected. A patient-level advisory lock (always taken before the session lock, so there is no deadlock) keeps the 3-ticket limit right when one patient books five sessions at once. Two database constraints are the backstop: a unique `(session_id, number)` and a partial unique index allowing one active ticket per patient per session.

The concurrency tests were checked by **mutation**: with the session lock removed, the quota test fails (numbers repeat and the unique index rejects bookings) and the double-click test fails (two patients called at once). With the lock back, both pass. See [docs/TEST_PLAN.md](docs/TEST_PLAN.md) for the story of the double-click test that could not fail at first.

## Real time

SignalR hub at `/hubs/queue`. Screens join a group per day (`day:2026-12-22`) and receive two events: `queue_changed {session_id}` and `ticket_called {code, room, doctor_name, …}`. Events carry no patient data: clients refetch what they are allowed to see through the normal REST API, so permissions live in one place. The client shares one connection between all components, reconnects automatically and, when SignalR's own retries give up, keeps trying every 15 seconds (a waiting-room TV runs all day), rejoins its groups and refetches what it missed. It shows *Langsung / Menghubungkan / Terputus* and refreshes every 60 seconds as a safety net.

## Testing

| Level | Tool | Count | What it covers |
|---|---|---|---|
| Domain unit | xUnit | 35 | Ticket transitions, ordering, return position, estimates, booking windows, clinic time zone |
| API integration | xUnit + `WebApplicationFactory` + PostgreSQL (Testcontainers or a given DB) | 35 | Auth, roles, rate limit, schedules → sessions, the whole visit, concurrency (25 parallel bookings, 8 parallel *Call next*), closing, reports, SignalR events |
| API contract | Postman + Newman | 27 requests / 33 assertions | Status codes, error format, permissions, privacy of the public screen |
| End-to-end | Playwright (TypeScript) | 13, plus 2 smoke tests on a phone | Patient, receptionist, doctor and TV in separate browsers: the ticket page updates live through check-in, call and exam |

Time-dependent rules (booking windows, the 60-minute desk, closing at the end of a session, 7-day tokens) are tested by moving a test clock (`TimeProvider`), not by waiting. Test plan, cases and the defects found: **[docs/TEST_PLAN.md](docs/TEST_PLAN.md)**.

## Architecture

```
src/
  KlinikAntri.Domain          entities, queue rules, clinic time; no dependencies
  KlinikAntri.Application     use cases (QueueService, SessionPlanner, ReportService…), DTOs, validation
  KlinikAntri.Infrastructure  EF Core + PostgreSQL, migrations, demo seeder
  KlinikAntri.Api             Minimal API endpoints, JWT, SignalR hub, background jobs, error handling
tests/
  KlinikAntri.Domain.Tests    unit tests
  KlinikAntri.Api.Tests       integration tests against PostgreSQL
frontend/                     React 19 + TypeScript + Vite, TanStack Query, Tailwind CSS, @microsoft/signalr
  e2e/                        Playwright tests
docs/                         test plan, Postman collection, screenshots
```

- **Clinic time:** all dates and opening rules use `CLINIC_TIMEZONE` (default `Asia/Jakarta`), independent of the server's zone; timestamps are stored as `timestamptz`.
- **Sessions** are rows created from the weekly schedules for the next 7 days by a background job. A schedule change moves future sessions nobody has booked yet; sessions with patients keep their hours.
- **Errors** always look like `{"error": {"code", "message", "fields"}}`, with Indonesian messages ready to show.
- **Security:** JWT (7 days), passwords hashed with ASP.NET Identity's `PasswordHasher`, rate-limited sign-in and sign-up, a patient asking for someone else's ticket gets `404` (ids cannot be probed), the public screen and SignalR events carry no names.

## Run it locally

Requirements: Docker, Node 24 (and the .NET 10 SDK to run the tests).

```bash
# 1. Database + API (migrates and creates the demo clinic on first start)
docker compose -p klinikantri up -d --build
# API: http://localhost:8083   API docs: http://localhost:8083/docs

# 2. Frontend
cd frontend
npm install
npm run dev
# http://localhost:5176
```

Demo accounts (password `demo12345`):

| Role | Email |
|---|---|
| Patient (has a ticket today or on the next practice day) | `rina@klinikantri.test` |
| Receptionist | `resepsionis@klinikantri.test` |
| Doctors | `andi@`, `rini@`, `sari@`, `budi@klinikantri.test` |

The demo data simulates 100 days of history relative to the moment it is created, so today's sessions are already in progress when you open it.

### Run the tests

```bash
# .NET unit + integration tests. Uses TEST_DATABASE_URL if set, otherwise starts PostgreSQL with Testcontainers.
dotnet test KlinikAntri.slnx
# or against the compose database:
TEST_DATABASE_URL=postgres://klinikantri:klinikantri@localhost:5436/klinikantri_test dotnet test KlinikAntri.slnx

# Playwright (needs the API running; PW_CHANNEL=msedge uses the installed Edge)
cd frontend && npx playwright test

# Postman collection
npx newman run docs/KlinikAntri.postman_collection.json
```

## API

Interactive docs (Scalar) at `/docs`, OpenAPI document at `/openapi/v1.json`.

| | Endpoint | Who |
|---|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | everyone |
| Schedule | `GET /api/doctors`, `GET /api/sessions?from&days&doctor_id` | everyone |
| Screen | `GET /api/display`, hub `/hubs/queue` | everyone (no names) |
| Tickets | `POST /api/tickets`, `GET /api/tickets/mine`, `GET /api/tickets/{id}`, `POST /api/tickets/{id}/cancel` | patient (own) / staff |
| Desk | `POST /api/tickets/{id}/check-in`, `…/requeue`, `POST /api/sessions/{id}/walk-in` | receptionist |
| Room | `GET /api/sessions/{id}/board`, `POST /api/sessions/{id}/call-next`, `POST /api/tickets/{id}/recall`, `…/start`, `…/finish`, `…/skip` | doctor (own sessions) / receptionist |
| Admin | `POST/PUT /api/doctors`, `POST/PUT/DELETE /api/doctors/{id}/schedules/{sid}`, `GET /api/reports/summary` | receptionist |

### Configuration

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | `postgres://user:pass@host:port/db` or a Npgsql connection string |
| `JWT_SECRET` | — | at least 32 characters |
| `CORS_ORIGINS` | `http://localhost:5176` | comma-separated |
| `CLINIC_TIMEZONE` | `Asia/Jakarta` | |
| `SEED_DEMO` | `false` | create the demo clinic when the database is empty |
| `DEMO_RESET_DAILY` | `false` | Public demo only: **erases** the database and seeds it again on the first start of each day |
| `AUTH_RATE_LIMIT` | `20` | sign-in/sign-up attempts per minute per IP |
| `PORT` | `8083` | |

## Deploy (free tiers)

- **Database:** Neon or Supabase PostgreSQL → `DATABASE_URL`.
- **API:** Render (Docker, uses the root `Dockerfile`), set the variables above. Render's free plan supports WebSockets; SignalR falls back to long polling if needed.
- **Frontend:** Vercel, root `frontend/`, set `VITE_API_URL` to the API's URL (REST and the hub share it). `vercel.json` handles client-side routes.
- **Demo data:** `SEED_DEMO=true` and `DEMO_RESET_DAILY=true`. The database is **erased** and seeded again on the first start of each day, so visitors always find clean data.
- **Rate limit:** behind the host's proxy visitors can share one IP address, so raise `AUTH_RATE_LIMIT` (for example `100`).
- **Warm-up (optional):** set the GitHub Actions variable `DEMO_API_URL` to the API's URL. [`demo-warmup.yml`](.github/workflows/demo-warmup.yml) then wakes the API once after midnight (WIB), so the daily reset is done before anyone visits.

Free Render services sleep after 15 quiet minutes. The first visit then takes about a minute, and the frontend says so while it waits.

## What I learned / decisions

- **Lock the parent row, not the table.** Locking the session row serialises exactly the changes that compete (one session's queue) and nothing else. Unique constraints alone would keep the data valid but turn races into errors for users.
- **A concurrency test is only worth something if it can fail.** My first double-click test passed even with the lock removed. Raising it from 3 to 8 simultaneous presses made it fail reliably without the lock; only then did its green mean anything.
- **Push "something changed", then fetch.** Sending full data through SignalR would mean a second set of permission rules. Small events plus REST refetches keep one source of truth.
- **Test clocks must be able to go backwards.** `FakeTimeProvider` only moves forward; tests that jump between days needed a small settable clock, and token validation had to check expiry against the same clock.
