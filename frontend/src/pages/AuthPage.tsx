import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useTitle } from "../lib/hooks";
import { Logo } from "../components/Layout";
import { Button, Field, Input } from "../components/ui";

// Public demo accounts created by the API's demo seed (DemoSeeder.cs).
const DEMO = [
  { role: "Pasien", email: "rina@klinikantri.test", note: "Ambil antrean, pantau giliran secara langsung" },
  { role: "Resepsionis", email: "resepsionis@klinikantri.test", note: "Check-in, pasien walk-in, jadwal dokter, laporan" },
  { role: "Dokter", email: "andi@klinikantri.test", note: "dr. Andi · panggil pasien, mulai dan selesai periksa" },
];
const DEMO_PASSWORD = "demo12345";

type Form = { name: string; email: string; phone: string; password: string };

export default function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { login, register } = useAuth();
  const location = useLocation();
  const isLogin = mode === "login";
  useTitle(isLogin ? "Masuk" : "Daftar");
  const [form, setForm] = useState<Form>({ name: "", email: "", phone: "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Bumped on each rejected submit; focus moves only after the errors are rendered.
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    if (failed) formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [failed]);
  const fromBooking = (location.state as { from?: string } | null)?.from?.includes("sesi=");

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      // GuestOnly in App redirects as soon as the user is set.
      await fn();
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setErrors(err.fields);
        setFailed((n) => n + 1);
      } else setError(err instanceof ApiError ? err.message : "Gagal. Coba lagi.");
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (isLogin) {
      if (!form.email.trim() || !form.password) return setError("Isi email dan kata sandi.");
      void run(() => login(form.email.trim(), form.password));
    } else {
      void run(() => register(form));
    }
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <section className="relative hidden overflow-hidden bg-brand-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <Link to="/" className="relative z-10 flex items-center gap-2.5 text-lg font-semibold">
          <Logo className="text-white [&>span]:bg-white/15" />
        </Link>
        {/* A queue ticket as a quiet background shape. */}
        <svg className="absolute -right-16 bottom-16 w-[420px] text-white/10" viewBox="0 0 200 120" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
          <path d="M10 20a10 10 0 0 0 10-10h160a10 10 0 0 0 10 10v20a20 20 0 0 0 0 40v20a10 10 0 0 0-10 10H20a10 10 0 0 0-10-10V80a20 20 0 0 0 0-40Z" />
          <path d="M130 12v96" strokeDasharray="4 5" />
          <text x="40" y="72" fill="currentColor" stroke="none" fontSize="34" fontWeight="700">A-007</text>
        </svg>
        <div className="relative z-10 max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">Ambil antrean dari rumah, datang saat giliranmu dekat.</h2>
          <p className="mt-4 text-brand-100">Pilih dokter dan jam praktik, dapatkan nomor antrean, lalu pantau berapa pasien lagi sebelum kamu. Tidak perlu menunggu berjam-jam di ruang tunggu.</p>
          <ul className="mt-8 space-y-3 text-sm text-brand-50">
            {["Nomor antrean dan estimasi jam dipanggil", "Posisi antrean berubah langsung tanpa refresh", "Kuota per sesi, tidak ada nomor ganda", "Batalkan sendiri kalau berhalangan"].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-brand-200" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m5 12 5 5L20 7" />
                </svg>
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative z-10 text-xs text-brand-200">Proyek portofolio · ASP.NET Core, SignalR, PostgreSQL, React, TypeScript</p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <Link to="/" className="mb-8 inline-block lg:hidden">
            <Logo />
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">{isLogin ? "Masuk" : "Buat akun pasien"}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {fromBooking ? "Masuk dulu untuk mengambil nomor antrean. Sesi yang kamu pilih tetap tersimpan." : isLogin ? "Masuk untuk mengambil dan memantau antrean." : "Gratis, cukup nama, email, dan nomor HP."}
          </p>

          <form ref={formRef} onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            {error && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
                {error}
              </p>
            )}
            {!isLogin && <Field label="Nama lengkap" error={errors.name}>{(p) => <Input {...p} autoComplete="name" value={form.name} onChange={set("name")} />}</Field>}
            <Field label="Email" error={errors.email}>{(p) => <Input {...p} type="email" autoComplete={isLogin ? "username" : "email"} value={form.email} onChange={set("email")} />}</Field>
            {!isLogin && (
              <Field label="Nomor HP" error={errors.phone} hint="Dipakai klinik untuk menghubungi kamu, contoh 081234567890">
                {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} />}
              </Field>
            )}
            <Field label="Kata sandi" error={errors.password} hint={isLogin ? undefined : "Minimal 8 karakter"}>
              {(p) => <Input {...p} type="password" autoComplete={isLogin ? "current-password" : "new-password"} value={form.password} onChange={set("password")} />}
            </Field>
            <Button type="submit" loading={busy} className="w-full py-2.5">
              {isLogin ? "Masuk" : "Daftar"}
            </Button>
          </form>

          <p className="mt-4 text-center text-sm text-slate-600">
            {isLogin ? "Belum punya akun? " : "Sudah punya akun? "}
            <Link to={isLogin ? "/daftar" : "/masuk"} state={location.state} className="font-medium text-brand-700 underline-offset-2 hover:underline">
              {isLogin ? "Daftar" : "Masuk"}
            </Link>
          </p>

          {isLogin && (
            <div className="mt-8 rounded-xl bg-white p-4 ring-1 ring-slate-200">
              <p className="text-sm font-medium text-slate-900">Coba akun demo</p>
              <p className="mt-0.5 text-xs text-slate-500">Kata sandi semua akun demo: {DEMO_PASSWORD}</p>
              <div className="mt-3 grid gap-2">
                {DEMO.map((d) => (
                  <button
                    key={d.email}
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => login(d.email, DEMO_PASSWORD))}
                    className="rounded-lg px-3 py-2 text-left ring-1 ring-slate-200 transition-colors hover:bg-brand-50 hover:ring-brand-600 disabled:opacity-60"
                  >
                    <span className="block text-sm font-medium text-slate-900">Masuk sebagai {d.role}</span>
                    <span className="block text-xs text-slate-500">{d.note}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
