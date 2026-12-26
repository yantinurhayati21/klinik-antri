# KlinikAntri test plan

## 1. Scope

| In scope | Out of scope |
|---|---|
| Sign up, sign in, roles (patient / receptionist / doctor), rate limit | Medical records, prescriptions, billing (not built) |
| Doctors and weekly schedules → sessions for the next 7 days | SMS / WhatsApp notifications (not built) |
| Online booking: windows, quota, limits per patient, concurrency | Load testing beyond the concurrency tests |
| Desk: check-in, walk-ins, cancel with reason, return to the line | Cross-browser beyond Chromium/Edge |
| Room: call next, recall, skip, start, finish with notes | Text-to-speech quality (depends on the browser's voices) |
| Real time: ticket page, desk, room and waiting-room screen update without reload | |
| Closing sessions, no-shows, reports | |
| API validation, error format, permissions, privacy of public data | |
| Responsive layout (desktop 1280px+, TV 1600px+, phone 375–390px) | |

**Main risks**, which get the most tests: two patients with the same number or more patients than the quota, two patients called at once (double click, two screens), a patient called who has not arrived, someone seeing another patient's ticket or name, a screen that silently stops updating, and rules that depend on the clinic's time zone (booking windows, desk opening, end of session).

## 2. Approach

| Level | Tool | Location | Runs in CI |
|---|---|---|---|
| Unit (domain rules) | xUnit | `tests/KlinikAntri.Domain.Tests` | Yes |
| API integration (real PostgreSQL) | xUnit, `WebApplicationFactory`, Testcontainers | `tests/KlinikAntri.Api.Tests` | Yes (service container) |
| API contract / negative | Postman + Newman | `docs/KlinikAntri.postman_collection.json` | Yes |
| End-to-end UI | Playwright (TypeScript) | `frontend/e2e/` | Yes |
| Exploratory | Manual, desktop + TV + phone | — | — |

- **Time** is a dependency: the API uses `TimeProvider`, and integration tests use a settable clock to jump to "07:15 on Monday" or "12:01, after the session ended" instead of waiting.
- **Concurrency** is tested with real parallel HTTP requests against PostgreSQL, and each concurrency test was checked by mutation (remove the lock → the test must fail).
- **E2E** tests use their own doctor ("dr. Uji Otomatis", every day 06:00–22:00) and empty its queue before each test, so they do not depend on the demo data and can run again without a reset. Several people are simulated with separate browser contexts (patient, receptionist, doctor, TV). Queue tests skip themselves outside 05:05–21:25 clinic time, when that doctor's session is closed.
- **Postman** registers its own patients and cancels the ticket it takes, so it can be repeated.

**Entry criteria:** API and database start cleanly, migrations applied, demo data seeded.
**Exit criteria:** all automated tests pass, no open Critical/High defects, no vulnerable NuGet packages.

## 3. Test cases

### Sign up, sign in and roles
| ID | Case | Expected | Automated |
|---|---|---|---|
| AUTH-01 | Wrong password / unknown email | Same answer: 401 "Email atau kata sandi salah." | API, E2E, Postman |
| AUTH-02 | Register with every field wrong | 422, one message per field | API, E2E, Postman |
| AUTH-03 | Email already used, other letter case | 409 `email_taken` | API, Postman |
| AUTH-04 | Register sending `role: receptionist` | Ignored, account is a patient | Postman |
| AUTH-05 | No token / expired token (after 7 days) | 401 with the JSON error body | API, Postman |
| AUTH-06 | Patient opens staff endpoints / pages | 403 / redirected | API, E2E, Postman |
| AUTH-07 | More than N sign-in attempts per minute | 429 | API |
| AUTH-08 | Each role signs in | Patient → schedule, receptionist → desk, doctor → room | E2E |
| AUTH-09 | Guest takes a number | Asked to sign in, comes back to the same session's dialog after signing up | E2E |

### Doctors, schedules and sessions
| ID | Case | Expected | Automated |
|---|---|---|---|
| SCH-01 | New schedule | Sessions for the next 7 days appear | API |
| SCH-02 | Overlapping schedule on the same day | 422 "Bentrok dengan jadwal 08:00-12:00…" | API, E2E |
| SCH-03 | Two active doctors with the same ticket letter | 422 on `prefix` | API, Postman |
| SCH-04 | Hours changed | Only future sessions nobody booked move | API |
| SCH-05 | Schedule outside 06:00–22:00, end before start, quota outside 1–100 | 422 on exactly the wrong field | API |

### Booking
| ID | Case | Expected | Automated |
|---|---|---|---|
| BOOK-01 | Patient takes a number | 201, `B-014`, place in line, estimate | API, E2E, Postman |
| BOOK-02 | Same session twice | 409 `already_booked`; in the UI, opening the session again leads to the ticket | API, E2E, Postman |
| BOOK-03 | Fourth active ticket | 409 `too_many_tickets` | API |
| BOOK-04 | Less than 30 minutes before the session ends | 409 `booking_closed` | API |
| BOOK-05 | Staff try to take an online number | 403 (they use walk-in) | API, Postman |
| BOOK-06 | **25 patients book the last 10 places at once** | Exactly 10 succeed, numbers 1–10 with no repeat, the rest 409 `session_full` | API |
| BOOK-07 | **One patient books 5 sessions at once** | Exactly 3 succeed | API |
| BOOK-08 | Patient cancels | Place freed, number not reused; cancelling twice → 409 | API, E2E, Postman |
| BOOK-09 | Another patient opens the ticket | 404 (not 403, ids cannot be probed) | API, Postman |

### Desk and room
| ID | Case | Expected | Automated |
|---|---|---|---|
| Q-01 | Full visit: check-in → call → start → finish with a note | Statuses and times recorded; the patient sees the note | API, E2E |
| Q-02 | **The patient's page follows check-in, call and exam live** | Updates without reload; "Giliran kamu!" with the room; the TV shows the code | E2E (4 browsers) |
| Q-03 | Call next with only booked (not checked-in) patients | 409 `queue_empty` | API |
| Q-04 | Call next while someone is in the room | 409 `patient_in_room` "B-004 masih diperiksa…" | API |
| Q-05 | **8 simultaneous presses of Call next** | One patient called | API |
| Q-06 | Skipped patient returns | Goes after the next two waiting patients | API, E2E |
| Q-07 | Walk-in before the desk opens / after | 409 `desk_closed` / waiting at once, at the end of the line | API, E2E |
| Q-08 | Walk-in form empty | Name marked invalid | E2E |
| Q-09 | Receptionist cancels without a reason | Reason marked invalid; with a reason, the patient sees it | E2E |
| Q-10 | A doctor acts on another doctor's session | 403 | API |
| Q-11 | Session ends | Closed; booked/waiting become `no_show`; calling refused | API |

### Real time, screens and reports
| ID | Case | Expected | Automated |
|---|---|---|---|
| RT-01 | Screen watching today receives `ticket_called` | Code, room and doctor; **no patient name** | API (SignalR client) |
| RT-02 | Public display endpoint | No names or phone numbers in the response | Postman |
| RT-03 | API down for 20 s, then for 85 s (longer than the automatic reconnect), then back | Indicator *Menghubungkan* → *Terputus, mencoba menyambung lagi* → *Langsung* within 15 s; the next call reaches the TV (groups rejoined) | Manual |
| REP-01 | Report after a closed session | Done, no-shows, average exam 12 min, no-show rate | API |
| REP-02 | Previous period has no data | No "vs previous period" comparison shown | API, manual |
| REP-03 | Range over 92 days / a date that is not a date | 422 / 400 `bad_request` | Postman |
| REP-04 | Chart as a table | One row per day | E2E |

## 4. Defects found during development

| ID | Severity | Found by | Description | Status |
|---|---|---|---|---|
| D-01 | High | NuGet audit (build warning as error) | `Microsoft.Bcl.Cryptography` 10.0.2, pulled in by the JWT libraries, had a known vulnerability (NU1903). Enabled central transitive pinning and pinned the patched 10.0.16. CI now fails on any vulnerable package. | Fixed |
| D-02 | Critical | Manual smoke test of the Docker image | The API crashed on start-up in Docker: Npgsql's EF provider pulled an older `Microsoft.EntityFrameworkCore.Relational` than EF Core itself (method not found). Tests had passed because the test project resolved a different version. Pinned Relational to the same version as EF Core. | Fixed |
| D-03 | Medium | Integration tests (28 failing together, passing alone) | The rate-limit tests have their own API factory, which reset the shared test database while the other tests were running in parallel. Factories now share one test collection, only one resets the database, and test parallelism is off for the API tests. | Fixed |
| D-04 | Medium | Mutation check of the tests | **A test that could not fail:** "double click on Call next calls one patient" still passed with the session lock removed — 3 simultaneous presses rarely overlapped. Raised to 8: without the lock it failed 2 of 3 runs (two patients called), with the lock it passed every run. The quota test failed correctly without the lock (only 4 of 10 bookings succeeded, the rest hit the unique index). | Fixed |
| D-05 | Low | Integration tests | Tokens created after the test clock jumped back were rejected: token validation used the system clock while the app used `TimeProvider`, and `FakeTimeProvider` cannot go backwards. Validation now checks expiry against the same `TimeProvider`; tests use a small settable clock. | Fixed |
| D-06 | Low | Running the tests with Testcontainers | "Cannot drop the currently open database" when the fixture tried to reset a freshly started container. The reset is skipped for a new container. | Fixed |
| D-07 | Medium | Code review of the realtime client | Each component that used live updates registered its own reconnect handlers, and two components starting at once could call `start()` twice ("connection is not in the Disconnected state"). One shared connection now registers its handlers once and shares a single start promise. | Fixed |
| D-08 | Medium | Manual, reports page | "+99% vs previous period": the demo data started 45 days ago, so the previous 30 days were half empty. The API now returns no comparison when the clinic has no data for the whole previous period (test REP-02), and the demo history is 100 days. | Fixed |
| D-09 | Low | Manual, waiting-room screen at 1024px | Ticket codes wrapped onto two lines ("B-" / "008") and the doctor cards were squeezed. Codes never wrap now; the two-column layout starts at 1280px; running sessions are listed first. | Fixed |
| D-10 | Low | Manual, desk | Demo data gave general practitioners dental complaints ("Pembersihan karang gigi"). Complaints are now picked per clinic. | Fixed |
| D-11 | Low | Writing E2E AUTH-01 | Mixed wording: the API said "Email atau **password** salah" while the form says "Kata sandi". Messages now use "kata sandi" everywhere. | Fixed |
| D-12 | Low | E2E (flaky, wrong page in the failure snapshot) | Browser contexts opened for the receptionist, doctor and TV were never closed, so their live connections piled up through the run: the suite took 3 minutes and a failure showed a page from an earlier test. A Playwright fixture now closes every context after each test: 1.5 minutes, stable in repeated runs. | Fixed |
| D-13 | Low | Manual, schedule | Day tabs showed "Rab," with a stray comma (taken from a formatted date). Uses a short weekday name now. | Fixed |
| D-14 | High | Manual, RT-03 (API stopped for 85 s) | SignalR's automatic reconnect stops after its last delay (about 67 s in total). After a longer outage the waiting-room TV stayed *Terputus* forever and only refreshed once a minute, so calls appeared up to a minute late, without the flash or voice. The client now keeps restarting the connection every 15 seconds while a screen is listening, rejoins its day groups and refetches what it missed. Verified: back to *Langsung* within 15 s and the next call reached the TV. | Fixed |
| D-15 | Low | Exploratory API testing (SCH-05) | A schedule ending at 23:00 reported the error on `start`, so the form marked the start time instead of the end time. Start and end limits are now reported on their own fields; covered by a 5-case API test. | Fixed |

## 5. Results (last run)

| Suite | Result |
|---|---|
| Domain unit tests | 35 / 35 passed |
| API integration tests (PostgreSQL 17) | 35 / 35 passed; concurrency tests 8 / 8 repeated runs, no deadlocks in the database log |
| Postman / Newman | 27 requests, 33 / 33 assertions passed |
| Playwright | 15 / 15 passed (13 desktop + 2 phone smoke), twice in a row |
| Frontend build | `tsc --noEmit` and `vite build` clean |
