import { expect, test } from "@playwright/test";
import { PATIENT, RECEPTIONIST, signIn, uid } from "./helpers";

test("smoke: guests see the doctors' schedule for 7 days", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Jadwal dokter" })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(7);
  await expect(page.getByRole("tab", { selected: true })).toContainText("Hari ini");
  // Seeded doctors.
  await page.getByRole("tab").nth(1).click();
  await expect(page.getByText("dr. Andi Pratama").or(page.getByText("Tidak ada jadwal praktik"))).toBeVisible();
});

test("smoke: the waiting-room screen opens without signing in", async ({ page }) => {
  await page.goto("/layar");
  await expect(page.getByText("Nomor antrean").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Aktifkan suara" })).toBeVisible();
});

test("taking a number as a guest asks to sign in and keeps the chosen session", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 3 }).first().or(page.getByText("Tidak ada jadwal praktik"))).toBeVisible();
  const take = page.getByRole("button", { name: /^Ambil antrean / }).and(page.locator(":enabled")).first();
  test.skip((await take.count()) === 0, "No session open for online booking today.");
  await take.click();
  await expect(page).toHaveURL(/\/masuk/);
  await expect(page.getByText("Sesi yang kamu pilih tetap tersimpan")).toBeVisible();

  // A brand-new patient signs up from there and lands back on the booking dialog.
  await page.getByRole("link", { name: "Daftar" }).click();
  const id = uid();
  await page.getByLabel("Nama lengkap").fill(`Pasien ${id}`);
  await page.getByLabel("Email").fill(`e2e-${id.toLowerCase()}@test.local`);
  await page.getByLabel("Nomor HP").fill(`0813${String(Date.now()).slice(-8)}`);
  await page.getByLabel("Kata sandi").fill("password123");
  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Ambil nomor antrean" })).toBeVisible();
});

test("registration explains each wrong field", async ({ page }) => {
  await page.goto("/daftar");
  await page.getByLabel("Email").fill("bukan-email");
  await page.getByLabel("Nomor HP").fill("123");
  await page.getByLabel("Kata sandi").fill("pendek");
  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  await expect(page.getByLabel("Nama lengkap")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Nomor HP")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Kata sandi")).toHaveAttribute("aria-invalid", "true");
});

test("a wrong password says so without saying which part was wrong", async ({ page }) => {
  await page.goto("/masuk");
  await page.getByLabel("Email").fill(PATIENT.email);
  await page.getByLabel("Kata sandi").fill("salah-sekali");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Email atau kata sandi salah");
});

test("each role lands on its own home, and patients cannot open staff pages", async ({ page }) => {
  await signIn(page, RECEPTIONIST);
  await expect(page).toHaveURL(/\/petugas$/);
  await page.getByRole("button", { name: "Keluar" }).click();

  await signIn(page, PATIENT);
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/petugas/laporan");
  await expect(page).not.toHaveURL(/\/petugas/);
});

test("reports show the period's numbers, also as a table", async ({ page }) => {
  await signIn(page, RECEPTIONIST);
  await page.getByRole("link", { name: "Laporan" }).click();
  await expect(page.getByText("Pasien dilayani").first()).toBeVisible();
  await page.getByRole("button", { name: "7 hari" }).click();
  await expect(page).toHaveURL(/hari=7/);

  // The first chart on the page is "Pasien dilayani per hari".
  await page.getByRole("button", { name: "Tabel" }).first().click();
  await expect(page.getByRole("table", { name: "Pasien dilayani per hari" }).locator("tbody tr")).toHaveCount(7);
});

test("a schedule that overlaps another on the same day is refused", async ({ page }) => {
  await signIn(page, RECEPTIONIST);
  await page.getByRole("link", { name: "Dokter & jadwal" }).click();
  // dr. Andi practises Monday 08:00–12:00 in the demo data.
  const card = page.locator("div.rounded-xl", { has: page.getByRole("heading", { name: "dr. Andi Pratama" }) });
  await card.getByRole("button", { name: "+ Tambah jadwal" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Hari").selectOption("monday");
  await dialog.getByLabel("Mulai").fill("11:00");
  await dialog.getByLabel("Selesai").fill("13:00");
  await dialog.getByRole("button", { name: "Simpan" }).click();
  await expect(dialog.getByText(/Bentrok dengan jadwal 08:00-12:00/)).toBeVisible();
});
