# Cara menjalankan KlinikAntri di komputer sendiri

Panduan ini untuk Windows (PowerShell). Total waktu pertama kali sekitar 5–10 menit (download image Docker dan paket npm). Setelah itu cukup 1–2 menit.

## 1. Yang perlu terpasang

| Aplikasi | Untuk apa | Cek dengan |
|---|---|---|
| Docker Desktop | Menjalankan database PostgreSQL dan API | `docker -v` |
| Node.js 24 | Menjalankan frontend (React) | `node -v` |
| .NET 10 SDK *(opsional)* | Hanya untuk menjalankan test backend | `dotnet --version` |

Pastikan **Docker Desktop sudah dibuka dan statusnya "Engine running"** (ikon paus di taskbar tidak berkedip) sebelum lanjut.

## 2. Jalankan database + API

Buka PowerShell, lalu:

```powershell
cd D:\PREPARE\klinik-antri
docker compose -p klinikantri up -d --build
```

Perintah ini:
- membuat database PostgreSQL di port **5436**,
- membangun dan menjalankan API ASP.NET Core di port **8083**,
- pada start pertama: membuat tabel (migrasi) dan mengisi **data demo** (4 dokter, ±100 hari riwayat, antrean hari ini sedang berjalan).

Tunggu sampai API siap (biasanya 10–30 detik), lalu cek:

```powershell
Invoke-RestMethod http://localhost:8083/healthz
```

Hasilnya harus `status: ok`. Dokumentasi API interaktif ada di http://localhost:8083/docs

## 3. Jalankan frontend

Buka **jendela PowerShell kedua** (yang pertama boleh ditutup, Docker tetap jalan):

```powershell
cd D:\PREPARE\klinik-antri\frontend
npm install
npm run dev
```

`npm install` cukup sekali (atau setelah `package.json` berubah). Biarkan jendela ini terbuka selama aplikasi dipakai.

Buka di browser: **http://localhost:5176**

## 4. Akun demo

Semua kata sandi: `demo12345`. Di halaman **Masuk** juga ada tombol akun demo, jadi tidak perlu mengetik.

| Peran | Email | Halaman awal |
|---|---|---|
| Pasien | `rina@klinikantri.test` | Jadwal dokter, Antrean saya |
| Resepsionis | `resepsionis@klinikantri.test` | Antrean hari ini (check-in, walk-in), Dokter & jadwal, Laporan |
| Dokter | `andi@`, `rini@`, `sari@`, `budi@klinikantri.test` | Ruang praktik |
| Layar TV | tanpa login | http://localhost:5176/layar |

## 5. Mencoba alur lengkap (demo realtime)

Paling seru dicoba dengan **3 jendela browser berdampingan**. Pakai jendela biasa + jendela Incognito/InPrivate + browser lain, karena login disimpan per browser.

1. **Layar TV:** buka http://localhost:5176/layar, klik **Aktifkan suara** supaya panggilan dibacakan.
2. **Pasien:** masuk sebagai Rina → *Antrean saya* → buka tiketnya. Terlihat jumlah pasien di depan dan perkiraan jam dipanggil.
3. **Resepsionis:** masuk → *Antrean hari ini* → pilih sesi dokter yang **Berlangsung** → klik **Check-in** pada pasien yang belum check-in, atau **+ Daftarkan walk-in**.
4. **Dokter:** masuk sebagai dokter yang sesinya sedang berlangsung (lihat di halaman Jadwal dokter) → **Panggil berikutnya** → **Pasien masuk, mulai periksa** → isi catatan → **Selesai periksa**.

Perhatikan: halaman pasien dan layar TV berubah sendiri tanpa di-refresh. Saat nomor pasien dipanggil, muncul banner **"Giliran kamu!"**.

### Jadwal dokter di data demo

| Dokter (kode) | Hari | Jam |
|---|---|---|
| dr. Andi Pratama, Poli Umum (A) | Senin–Sabtu | 08.00–12.00 |
| dr. Rini Kusumawati, Poli Umum (B) | Senin–Jumat | 16.00–20.00 |
| drg. Sari Lestari, Poli Gigi (C) | Senin, Rabu, Jumat / Sabtu | 09.00–14.00 / 09.00–12.00 |
| dr. Budi Santoso, Sp.A, Poli Anak (D) | Selasa, Kamis, Sabtu / Senin, Rabu, Jumat | 09.00–12.00 / 17.00–20.00 |

Klinik tutup hari Minggu. Untuk mencoba panggilan dokter, pilih waktu saat ada sesi yang **Berlangsung** (check-in dan walk-in dibuka 60 menit sebelum sesi). Di luar jam itu, pasien tetap bisa mengambil antrean untuk hari lain (sampai 7 hari ke depan).

> Antrean demo dibuat relatif terhadap jam saat database pertama kali dibuat. Kalau database dibuat hari ini, antrean yang sedang berlangsung sudah setengah jalan (ada yang menunggu, ada yang sedang diperiksa). Kalau database dibuat di hari sebelumnya, pasien hari ini sudah terdaftar tapi belum ada yang check-in: kamu bisa mulai sendiri dari check-in, atau lakukan *Mengulang dari awal* (bagian 7) untuk antrean yang sedang berjalan.

## 6. Mematikan

- Frontend: di jendela `npm run dev`, tekan `Ctrl + C`.
- Database + API (data tetap tersimpan):

```powershell
cd D:\PREPARE\klinik-antri
docker compose -p klinikantri stop
```

Besok cukup `docker compose -p klinikantri start` lalu `npm run dev` lagi.

## 7. Mengulang dari awal (data demo baru)

Hapus database dan buat ulang. Ini **menghapus semua data** di database KlinikAntri, termasuk antrean yang kamu buat saat mencoba:

```powershell
cd D:\PREPARE\klinik-antri
docker compose -p klinikantri down -v
docker compose -p klinikantri up -d --build
```

Lakukan ini juga sebelum demo/rekaman layar, supaya antrean hari ini segar dan dokter uji dari test E2E ("dr. Uji Otomatis") tidak ikut tampil.

## 8. Menjalankan test (opsional)

```powershell
cd D:\PREPARE\klinik-antri

# Test backend (unit + integration). Pakai database test dari docker compose:
$env:TEST_DATABASE_URL = "postgres://klinikantri:klinikantri@localhost:5436/klinikantri_test"
dotnet test KlinikAntri.slnx

# Postman / Newman (API harus jalan)
npx newman run docs/KlinikAntri.postman_collection.json

# Playwright E2E (API harus jalan; pakai Edge yang sudah terpasang)
cd frontend
$env:PW_CHANNEL = "msedge"
npx playwright test
```

Catatan: test antrean di Playwright otomatis dilewati di luar jam 05.05–21.25 WIB, karena sesi dokter uji sudah tutup.

## 9. Kalau ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Docker Desktop belum dibuka. Buka Docker Desktop, tunggu "Engine running", ulangi perintah. |
| `port is already allocated` (5436 atau 8083) | Port dipakai aplikasi lain. Matikan aplikasinya, atau cek `docker ps` apakah container lama masih jalan. |
| `Port 5176 is in use` saat `npm run dev` | Masih ada `npm run dev` lain yang terbuka. Tutup jendela itu atau tekan `Ctrl + C` di sana. |
| Halaman terbuka tapi muncul "Tidak bisa terhubung ke server" | API belum siap/mati. Cek `Invoke-RestMethod http://localhost:8083/healthz` dan log: `docker compose -p klinikantri logs api --tail 50`. |
| Indikator di pojok menunjukkan "Terputus" | Koneksi realtime ke API putus. Akan tersambung sendiri dalam ±15 detik setelah API hidup lagi. |
| Tidak bisa login dengan akun demo | Database dibuat tanpa data demo atau sudah diubah. Lakukan *Mengulang dari awal* (bagian 7). |
| Log API menampilkan "Failed executing DbCommand ... __ef_migrations" saat start pertama | Normal: tabel riwayat migrasi memang belum ada saat itu, lalu dibuat otomatis. |

## Ringkasan port

| Layanan | Alamat |
|---|---|
| Frontend | http://localhost:5176 |
| API | http://localhost:8083 (docs: /docs) |
| PostgreSQL | localhost:5436, user/pass/db `klinikantri` |
