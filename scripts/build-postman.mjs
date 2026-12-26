// Builds docs/KlinikAntri.postman_collection.json from the list below.
// Run: node scripts/build-postman.mjs   (then: npx newman run docs/KlinikAntri.postman_collection.json)
import { writeFileSync } from "node:fs";

const json = { key: "Content-Type", value: "application/json" };
const bearer = (v) => ({ key: "Authorization", value: `Bearer {{${v}}}` });

/** One request: name, method, path, optional token variable, body, pre-request and test lines. */
function req({ name, method = "GET", path, token, body, pre, tests }) {
  const header = [];
  if (body !== undefined) header.push(json);
  if (token) header.push(bearer(token));
  const url = path.startsWith("{{") ? path : `{{baseUrl}}${path}`;
  const item = { name, request: { method, header, url }, event: [] };
  if (body !== undefined) item.request.body = { mode: "raw", raw: typeof body === "string" ? body : JSON.stringify(body) };
  if (pre) item.event.push({ listen: "prerequest", script: { exec: pre } });
  item.event.push({ listen: "test", script: { exec: tests } });
  return item;
}

const errorIs = (status, code) => [
  `pm.test('${status} ${code}', () => {`,
  `  pm.response.to.have.status(${status});`,
  `  pm.expect(pm.response.json().error.code).to.eql('${code}');`,
  "});",
];

const items = [
  req({
    name: "Health",
    path: "{{host}}/healthz",
    tests: ["pm.test('200 ok', () => { pm.response.to.have.status(200); pm.expect(pm.response.json().status).to.eql('ok'); });"],
  }),
  req({
    name: "Waiting-room display (public) - codes only, no patient names",
    path: "/display",
    tests: [
      "const d = pm.response.json();",
      "pm.test('200 with today\\'s sessions and recent calls', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(d.sessions).to.be.an('array');",
      "  pm.expect(d.recent_calls).to.be.an('array');",
      "});",
      "pm.test('no names or phone numbers on a public screen', () => {",
      "  const raw = pm.response.text();",
      "  pm.expect(raw).to.not.include('patient_name');",
      "  pm.expect(raw).to.not.include('phone');",
      "});",
    ],
  }),
  req({
    name: "Sessions for the next 7 days (public)",
    path: "/sessions?days=7",
    tests: [
      "const list = pm.response.json();",
      "pm.test('200, each session within its quota', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(list.length).to.be.above(0);",
      "  list.forEach(s => pm.expect(s.taken).to.be.at.most(s.quota));",
      "});",
      "// A session this run can book: open online, with room left, not the E2E test doctor's.",
      "const open = list.find(s => s.online_open && s.remaining > 1 && s.doctor.prefix !== 'Z');",
      "pm.test('at least one session is open for online booking', () => pm.expect(open).to.be.ok);",
      "pm.collectionVariables.set('sessionId', open.id);",
      "pm.collectionVariables.set('prefix', open.doctor.prefix);",
    ],
  }),
  req({
    name: "Login - wrong password is rejected",
    method: "POST",
    path: "/auth/login",
    body: { email: "resepsionis@klinikantri.test", password: "salah12345" },
    tests: [...errorIs(401, "invalid_credentials"), "pm.test('same message for unknown email or wrong password', () => pm.expect(pm.response.json().error.message).to.eql('Email atau kata sandi salah.'));"],
  }),
  req({
    name: "Login - receptionist",
    method: "POST",
    path: "/auth/login",
    body: { email: "resepsionis@klinikantri.test", password: "demo12345" },
    tests: [
      "pm.test('200 with a token', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(pm.response.json().user.role).to.eql('receptionist');",
      "});",
      "pm.collectionVariables.set('staffToken', pm.response.json().token);",
    ],
  }),
  req({
    name: "Register - new patient",
    method: "POST",
    path: "/auth/register",
    body: '{"name":"Pasien Postman","email":"{{email}}","phone":"081211112222","password":"password123"}',
    pre: ["pm.collectionVariables.set('email', `postman-${Date.now()}@test.local`);"],
    tests: [
      "const b = pm.response.json();",
      "pm.test('200, signed in as a patient', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(b.user.role).to.eql('patient');",
      "  pm.expect(b.token).to.be.a('string');",
      "});",
      "pm.test('no password hash in the response', () => pm.expect(pm.response.text()).to.not.match(/hash/i));",
      "pm.collectionVariables.set('patientToken', b.token);",
    ],
  }),
  req({
    name: "Register - same email in other case is refused",
    method: "POST",
    path: "/auth/register",
    body: '{"name":"Pasien Kembar","email":"{{emailUpper}}","phone":"081211113333","password":"password123"}',
    pre: ["pm.collectionVariables.set('emailUpper', pm.collectionVariables.get('email').toUpperCase());"],
    tests: errorIs(409, "email_taken"),
  }),
  req({
    name: "Register - cannot choose a role",
    method: "POST",
    path: "/auth/register",
    body: '{"name":"Calon Petugas","email":"{{email2}}","phone":"081211114444","password":"password123","role":"receptionist"}',
    pre: ["pm.collectionVariables.set('email2', `postman2-${Date.now()}@test.local`);"],
    tests: [
      "pm.test('the extra field is ignored: still a patient', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(pm.response.json().user.role).to.eql('patient');",
      "});",
      "pm.collectionVariables.set('otherPatientToken', pm.response.json().token);",
    ],
  }),
  req({
    name: "Register - every wrong field is named - 422",
    method: "POST",
    path: "/auth/register",
    body: { name: "", email: "bukan-email", phone: "12", password: "pendek" },
    tests: [
      ...errorIs(422, "validation"),
      "pm.test('fields name, email, phone and password', () => pm.expect(pm.response.json().error.fields).to.have.all.keys('name', 'email', 'phone', 'password'));",
    ],
  }),
  req({ name: "No token - 401", path: "/tickets/mine", tests: errorIs(401, "unauthorized") }),
  req({ name: "Patient cannot open a session board - 403", path: "/sessions/{{sessionId}}/board", token: "patientToken", tests: errorIs(403, "forbidden") }),
  req({
    name: "Patient cannot add a doctor - 403",
    method: "POST",
    path: "/doctors",
    token: "patientToken",
    body: { name: "dr. Palsu", specialty: "Poli Umum", room: "Ruang 9", prefix: "X", avg_service_minutes: 10, active: true },
    tests: errorIs(403, "forbidden"),
  }),
  req({
    name: "Doctor with a two-letter code - 422",
    method: "POST",
    path: "/doctors",
    token: "staffToken",
    body: { name: "dr. Uji", specialty: "Poli Umum", room: "Ruang 9", prefix: "AB", avg_service_minutes: 10, active: true },
    tests: [...errorIs(422, "validation"), "pm.test('prefix is named', () => pm.expect(pm.response.json().error.fields).to.have.property('prefix'));"],
  }),
  req({
    name: "Staff cannot take an online number - 403",
    method: "POST",
    path: "/tickets",
    token: "staffToken",
    body: '{"session_id":{{sessionId}},"complaint":""}',
    tests: errorIs(403, "forbidden"),
  }),
  req({
    name: "Booking - session that does not exist - 404",
    method: "POST",
    path: "/tickets",
    token: "patientToken",
    body: { session_id: 99999999, complaint: "" },
    tests: errorIs(404, "not_found"),
  }),
  req({
    name: "Booking - patient takes a number",
    method: "POST",
    path: "/tickets",
    token: "patientToken",
    body: '{"session_id":{{sessionId}},"complaint":"Batuk pilek"}',
    tests: [
      "const t = pm.response.json();",
      "pm.test('201, booked, with the doctor\\'s code', () => {",
      "  pm.response.to.have.status(201);",
      "  pm.expect(t.status).to.eql('booked');",
      "  pm.expect(t.code).to.match(new RegExp(`^${pm.collectionVariables.get('prefix')}-\\\\d{3}$`));",
      "  pm.expect(t.ahead).to.be.a('number');",
      "});",
      "pm.collectionVariables.set('ticketId', t.id);",
    ],
  }),
  req({
    name: "Booking - same session twice - 409",
    method: "POST",
    path: "/tickets",
    token: "patientToken",
    body: '{"session_id":{{sessionId}},"complaint":""}',
    tests: errorIs(409, "already_booked"),
  }),
  req({
    name: "Ticket - the owner sees it",
    path: "/tickets/{{ticketId}}",
    token: "patientToken",
    tests: ["pm.test('200', () => { pm.response.to.have.status(200); pm.expect(pm.response.json().complaint).to.eql('Batuk pilek'); });"],
  }),
  req({
    name: "Ticket - another patient gets 404, not 403",
    path: "/tickets/{{ticketId}}",
    token: "otherPatientToken",
    tests: [...errorIs(404, "not_found"), "// 404 rather than 403, so ticket ids cannot be probed."],
  }),
  req({
    name: "My tickets - upcoming",
    path: "/tickets/mine?scope=upcoming",
    token: "patientToken",
    tests: ["pm.test('200, contains the new ticket', () => {", "  pm.response.to.have.status(200);", "  pm.expect(pm.response.json().map(t => t.id)).to.include(pm.collectionVariables.get('ticketId'));", "});"],
  }),
  req({ name: "Patient cannot check themselves in - 403", method: "POST", path: "/tickets/{{ticketId}}/check-in", token: "patientToken", tests: errorIs(403, "forbidden") }),
  req({
    name: "Patient cancels",
    method: "POST",
    path: "/tickets/{{ticketId}}/cancel",
    token: "patientToken",
    body: { reason: "Sudah sembuh" },
    tests: ["pm.test('200, cancelled', () => { pm.response.to.have.status(200); pm.expect(pm.response.json().status).to.eql('cancelled'); });"],
  }),
  req({ name: "Cancelling twice - 409", method: "POST", path: "/tickets/{{ticketId}}/cancel", token: "patientToken", body: { reason: "" }, tests: errorIs(409, "invalid_transition") }),
  req({
    name: "Report summary - last 30 days",
    path: "/reports/summary?from={{from30}}&to={{today}}",
    token: "staffToken",
    pre: [
      "// The Postman sandbox has no Intl: Jakarta is UTC+7 all year.",
      "const d = (n) => new Date(Date.now() + 7 * 3600000 - n * 86400000).toISOString().slice(0, 10);",
      "pm.collectionVariables.set('today', d(0));",
      "pm.collectionVariables.set('from30', d(29));",
      "pm.collectionVariables.set('from100', d(99));",
    ],
    tests: [
      "const r = pm.response.json();",
      "pm.test('200, one row per day and per doctor', () => {",
      "  pm.response.to.have.status(200);",
      "  pm.expect(r.days).to.have.length(30);",
      "  pm.expect(r.doctors.length).to.be.above(0);",
      "  pm.expect(r.totals.no_show_rate).to.be.within(0, 1);",
      "});",
    ],
  }),
  req({ name: "Report with a date that is not a date - 400", path: "/reports/summary?from=kemarin&to={{today}}", token: "staffToken", tests: errorIs(400, "bad_request") }),
  req({ name: "Report longer than 92 days - 422", path: "/reports/summary?from={{from100}}&to={{today}}", token: "staffToken", tests: errorIs(422, "validation") }),
  req({ name: "Patient cannot read reports - 403", path: "/reports/summary?from={{from30}}&to={{today}}", token: "patientToken", tests: errorIs(403, "forbidden") }),
];

const vars = ["staffToken", "patientToken", "otherPatientToken", "email", "emailUpper", "email2", "sessionId", "prefix", "ticketId", "today", "from30", "from100"];
const collection = {
  info: {
    name: "KlinikAntri API",
    description:
      "Contract tests for the KlinikAntri API. Run in order (Collection Runner or `npx newman run docs/KlinikAntri.postman_collection.json`). Needs the API running with the demo data (SEED_DEMO=true). Each run registers its own patients and cancels the ticket it takes, so it can be repeated. Generated by scripts/build-postman.mjs.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [{ key: "host", value: "http://localhost:8083" }, { key: "baseUrl", value: "{{host}}/api" }, ...vars.map((key) => ({ key, value: "" }))],
  item: items,
};

writeFileSync(new URL("../docs/KlinikAntri.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2) + "\n");
console.log(`${items.length} requests written.`);
