import { bookViaApi, checkInViaApi, expect, freshSession, makePatient, requireClinicHours, RECEPTIONIST, test, TEST_DOCTOR } from "./helpers";

test.describe("queue, end to end", () => {
  test.beforeEach(() => requireClinicHours());

  test("a patient's ticket follows check-in, the call and the exam live, without reloading", async ({ as, request }) => {
    const { sessionId } = await freshSession(request);
    const patient = await makePatient(request);

    // Patient books from the schedule.
    const p = await as(patient);
    await p.goto("/");
    await p.getByRole("button", { name: new RegExp(`^Ambil antrean ${TEST_DOCTOR.name}, Hari ini`) }).click();
    const dialog = p.getByRole("dialog", { name: "Ambil nomor antrean" });
    await dialog.getByLabel("Keluhan").fill("Demam sejak kemarin");
    await dialog.getByRole("button", { name: "Ambil antrean" }).click();
    await expect(p).toHaveURL(/\/antrean\/\d+$/);
    await expect(p.getByRole("status").filter({ hasText: "berhasil diambil" })).toBeVisible();
    const code = (await p.locator("main").getByText(/^Z-\d{3}$/).first().textContent())!.trim();
    await expect(p.getByText("Belum check-in")).toBeVisible();
    await expect(p.getByText("Langsung")).toBeVisible(); // realtime connected

    // The waiting-room screen, open on a TV.
    const tv = await as(null);
    await tv.goto("/layar");

    // Receptionist checks the patient in at the desk.
    const desk = await as(RECEPTIONIST);
    await desk.goto(`/petugas?sesi=${sessionId}`);
    await desk.getByRole("button", { name: `Check-in ${code} ${patient.name}` }).click();
    await expect(desk.getByRole("heading", { name: "Menunggu dipanggil (1)" })).toBeVisible();

    // ...and the patient's page changes on its own.
    await expect(p.getByText("Menunggu", { exact: true })).toBeVisible();
    await expect(p.getByText("Kamu sudah check-in")).toBeVisible();

    // The doctor calls the next patient.
    const doc = await as(TEST_DOCTOR);
    await expect(doc).toHaveURL(/\/ruang/);
    await doc.getByRole("button", { name: "Panggil berikutnya" }).click();
    await expect(doc.getByRole("button", { name: "Panggil ulang" })).toBeVisible();

    await expect(p.getByRole("alert").filter({ hasText: "Giliran kamu!" })).toContainText("Ruang Uji");
    await expect(tv.locator("section[aria-live]")).toContainText(code);
    await expect(tv.locator("section[aria-live]")).toContainText("Silakan ke Ruang Uji");

    // Exam: start, then finish with a note the patient can read.
    await doc.getByRole("button", { name: "Pasien masuk, mulai periksa" }).click();
    await expect(p.getByText("Sedang diperiksa", { exact: true })).toBeVisible();
    await doc.getByLabel(/Catatan untuk pasien/).fill("Minum obat 3x sehari, kontrol 3 hari lagi");
    await doc.getByRole("button", { name: "Selesai periksa" }).click();
    await expect(doc.getByText("Ruang periksa kosong")).toBeVisible();
    await expect(p.getByText("Catatan dokter: Minum obat 3x sehari, kontrol 3 hari lagi")).toBeVisible();
  });

  test("a patient who missed the call goes back in line after the next two", async ({ as, request }) => {
    const { sessionId, staffToken } = await freshSession(request);
    const people = [];
    for (let i = 0; i < 4; i++) {
      const pt = await makePatient(request);
      const t = await bookViaApi(request, pt.token, sessionId);
      await checkInViaApi(request, staffToken, t.id);
      people.push({ ...pt, ...t });
    }
    const [late, second, third, fourth] = people;

    const doc = await as(TEST_DOCTOR);
    await doc.getByRole("button", { name: "Panggil berikutnya" }).click();
    await expect(doc.getByText(late!.code, { exact: true }).first()).toBeVisible();
    await doc.getByRole("button", { name: "Lewati (tidak datang)" }).click();
    await expect(doc.getByText("Ruang periksa kosong")).toBeVisible();

    // The patient turns up at the desk later.
    const desk = await as(RECEPTIONIST);
    await desk.goto(`/petugas?sesi=${sessionId}`);
    const skipped = desk.locator("li", { hasText: late!.name });
    await skipped.getByRole("button", { name: "Kembalikan ke antrean" }).click();

    const waiting = desk.getByRole("list", { name: "Urutan panggil" }).getByRole("listitem");
    await expect(waiting).toHaveCount(4);
    await expect(waiting.nth(0)).toContainText(second!.code);
    await expect(waiting.nth(1)).toContainText(third!.code);
    await expect(waiting.nth(2)).toContainText(late!.code);
    await expect(waiting.nth(3)).toContainText(fourth!.code);
  });

  test("the receptionist registers a walk-in, who goes straight into the waiting list", async ({ as, request }) => {
    const { sessionId } = await freshSession(request);
    const desk = await as(RECEPTIONIST);
    await desk.goto(`/petugas?sesi=${sessionId}`);
    await desk.getByRole("button", { name: "+ Daftarkan walk-in" }).click();

    const dialog = desk.getByRole("dialog");
    await dialog.getByRole("button", { name: "Beri nomor antrean" }).click();
    await expect(dialog.getByLabel("Nama pasien")).toHaveAttribute("aria-invalid", "true");

    await dialog.getByLabel("Nama pasien").fill("Pak Walk-in Uji");
    await dialog.getByLabel("Nomor HP").fill("081299990000");
    await dialog.getByRole("button", { name: "Beri nomor antrean" }).click();
    await expect(desk.getByRole("status").filter({ hasText: "Pak Walk-in Uji" })).toContainText(/Nomor Z-\d{3}/);
    await expect(desk.getByRole("list", { name: "Urutan panggil" }).getByRole("listitem").filter({ hasText: "Pak Walk-in Uji" })).toContainText("Walk-in");
  });

  test("cancelling needs a reason, and the patient sees it", async ({ as, request }) => {
    const { sessionId } = await freshSession(request);
    const patient = await makePatient(request);
    const t = await bookViaApi(request, patient.token, sessionId);

    const desk = await as(RECEPTIONIST);
    await desk.goto(`/petugas?sesi=${sessionId}`);
    await desk.locator("li", { hasText: patient.name }).getByRole("button", { name: "Batalkan" }).click();
    const dialog = desk.getByRole("dialog", { name: `Batalkan ${t.code}?` });
    await dialog.getByRole("button", { name: "Batalkan antrean" }).click();
    await expect(dialog.getByLabel("Alasan")).toHaveAttribute("aria-invalid", "true");
    await dialog.getByLabel("Alasan").fill("Pasien minta ganti hari");
    await dialog.getByRole("button", { name: "Batalkan antrean" }).click();
    await expect(dialog).toBeHidden();

    const p = await as(patient);
    await p.goto(`/antrean/${t.id}`);
    await expect(p.getByText("Antrean dibatalkan: Pasien minta ganti hari")).toBeVisible();
  });

  test("a patient cancels their own ticket and can take a new number", async ({ as, request }) => {
    const { sessionId } = await freshSession(request);
    const patient = await makePatient(request);
    const t = await bookViaApi(request, patient.token, sessionId);

    const p = await as(patient);
    // Opening the same session again leads to the ticket they already have.
    await p.goto(`/?sesi=${sessionId}`);
    await expect(p).toHaveURL(new RegExp(`/antrean/${t.id}$`));

    await p.getByRole("button", { name: "Batalkan antrean" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Ya, batalkan" }).click();
    await expect(p.getByText("Dibatalkan", { exact: true }).first()).toBeVisible();

    await p.goto(`/?sesi=${sessionId}`);
    await p.getByRole("dialog", { name: "Ambil nomor antrean" }).getByRole("button", { name: "Ambil antrean" }).click();
    await expect(p).toHaveURL(/\/antrean\/\d+$/);
    await expect(p).not.toHaveURL(new RegExp(`/antrean/${t.id}$`));
  });
});
