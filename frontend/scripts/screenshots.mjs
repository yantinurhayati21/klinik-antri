// Takes clean, same-size screenshots for the README and the portfolio.
// Needs the API (with fresh demo data) and the dev server running, ideally while
// a demo session is running (e.g. dr. Rini, 16.00–20.00), so the boards are busy.
// Usage: node scripts/screenshots.mjs   (set PW_CHANNEL=msedge to use the installed Edge)
// Read-only: it signs in and looks, it does not change the queue.
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const base = process.env.E2E_BASE_URL ?? "http://localhost:5176";
const out = fileURLToPath(new URL("../../docs/screenshots/", import.meta.url));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Jakarta", locale: "id-ID" });
const page = await context.newPage();
const shot = (name, opts = {}) => page.screenshot({ path: `${out}${name}.png`, ...opts });
const settle = async () => {
  await page.waitForLoadState("networkidle").catch(() => {}); // SignalR keeps a request open
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
};
async function signIn(email) {
  await page.goto(`${base}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill("demo12345");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/masuk"));
}
const signOut = () => page.getByRole("button", { name: "Keluar" }).click();

// The waiting-room screen on a TV.
await page.goto(`${base}/layar`);
await page.getByText("Panggilan sebelumnya").waitFor();
await settle();
await shot("01-display");

// Patient: their live ticket, then the schedule.
await signIn("rina@klinikantri.test");
await page.goto(`${base}/antrean`);
await page.getByRole("link", { name: /Detail/ }).first().click();
await page.getByText("Nomor antrean").first().waitFor();
await settle();
await shot("02-ticket");

await page.goto(`${base}/`);
await page.getByRole("heading", { level: 3 }).first().waitFor();
await settle();
await shot("03-schedule");
await signOut();

// Receptionist: today's desk, reports, doctors.
await signIn("resepsionis@klinikantri.test");
await page.getByText("Belum check-in").first().waitFor();
await settle();
await shot("04-desk");

await page.goto(`${base}/petugas/laporan`);
await page.getByRole("heading", { name: "Per dokter" }).waitFor();
await settle();
await shot("06-reports", { fullPage: true });

await page.goto(`${base}/petugas/dokter`);
await page.getByRole("button", { name: "+ Tambah jadwal" }).first().waitFor();
await settle();
await shot("07-doctors");
await signOut();

// Doctor: the exam room.
await signIn("rini@klinikantri.test");
await page.getByText(/Ruang periksa kosong|Diperiksa sejak|Dipanggil \d/).first().waitFor();
await settle();
await shot("05-room");
await signOut();

// Phone: the patient's ticket.
await page.setViewportSize({ width: 390, height: 844 });
await signIn("rina@klinikantri.test");
await page.goto(`${base}/antrean`);
await page.getByRole("link", { name: /Detail|Kamu berikutnya|pasien di depan/ }).first().click();
await page.getByText("Nomor antrean").first().waitFor();
await settle();
await shot("08-mobile-ticket");

await browser.close();
console.log(`Saved screenshots to ${out}`);
