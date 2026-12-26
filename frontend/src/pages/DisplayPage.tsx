import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { LiveIndicator, TicketCode } from "../components/QueueBits";
import { Spinner, cx } from "../components/ui";
import { api } from "../lib/api";
import { CLINIC_TZ, dayLong, spokenCode, time, timeRange, todayISO } from "../lib/format";
import { useNow, useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";
import type { CallAnnouncement } from "../lib/types";
import { chime } from "./TicketPage";

const ORDER = { running: 0, upcoming: 1, ended: 2 } as const;
const clockFmt = new Intl.DateTimeFormat("id-ID", { timeZone: CLINIC_TZ, hour: "2-digit", minute: "2-digit" });

/** Reads the call out loud in Indonesian: "Nomor antrean, A 7. Silakan ke Ruang 1." */
function announce(c: CallAnnouncement) {
  chime();
  const synth = window.speechSynthesis;
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(`Nomor antrean, ${spokenCode(c.code)}. Silakan ke ${c.room}.`);
  u.lang = "id-ID";
  u.rate = 0.9;
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("id"));
  if (voice) u.voice = voice;
  // Let the chime finish first.
  setTimeout(() => synth.speak(u), 800);
}

/**
 * The waiting-room screen: runs full screen on a TV. Shows what each doctor is
 * doing and flashes + announces every call. No patient names, only codes.
 */
export default function DisplayPage() {
  useTitle("Layar antrean");
  const today = todayISO();
  const now = useNow(10_000);
  const [sound, setSound] = useState(false);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const [flash, setFlash] = useState<{ code: string; key: number } | null>(null);

  const display = useQuery({ queryKey: ["display"], queryFn: api.display, refetchInterval: 60_000 });
  const live = useQueueEvents(today, (c) => {
    setFlash({ code: c.code, key: Date.now() });
    if (soundRef.current) announce(c);
  });

  const d = display.data;
  const latest = d?.recent_calls[0];

  return (
    <div className="flex min-h-dvh flex-col bg-slate-950 text-white">
      <header className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-4 lg:px-10">
        <Link to="/" className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-brand-600" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="size-6" fill="currentColor">
              <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z" />
            </svg>
          </span>
          <span>
            <span className="block text-xl font-semibold">KlinikAntri</span>
            <span className="block text-sm text-slate-400">{dayLong(today)}</span>
          </span>
        </Link>
        <div className="flex items-center gap-5">
          <LiveIndicator status={live} className="text-slate-300" />
          <button
            onClick={() => {
              const next = !sound;
              setSound(next);
              // Browsers only allow audio after a click: say a word now to unlock it.
              if (next && window.speechSynthesis) window.speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance("Suara aktif"), { lang: "id-ID" }));
            }}
            aria-pressed={sound}
            className={cx("rounded-lg px-3 py-2 text-sm font-medium ring-1", sound ? "bg-brand-600 ring-brand-500" : "ring-white/20 hover:bg-white/10")}
          >
            {sound ? "Suara: aktif" : "Aktifkan suara"}
          </button>
          <span className="text-4xl font-semibold tabular-nums" aria-label="Jam sekarang">
            {clockFmt.format(now)}
          </span>
        </div>
      </header>

      {!d ? (
        <div className="grid flex-1 place-items-center text-slate-400">{display.isError ? "Tidak bisa memuat antrean. Mencoba lagi..." : <Spinner className="size-8" />}</div>
      ) : (
        <main className="grid flex-1 gap-6 p-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:p-10">
          <section
            key={flash?.key}
            aria-live="assertive"
            className={cx("flex flex-col items-center justify-center rounded-3xl bg-brand-700 p-8 text-center", flash && "call-flash")}
          >
            <p className="text-2xl text-brand-100">Nomor antrean</p>
            {latest ? (
              <>
                <TicketCode code={latest.code} className="my-4 block text-[clamp(5rem,11vw,11rem)] leading-none whitespace-nowrap" />
                <p className="text-3xl font-semibold">Silakan ke {latest.room}</p>
                <p className="mt-2 text-xl text-brand-100">{latest.doctor_name}</p>
              </>
            ) : (
              <p className="my-10 text-3xl text-brand-100">Belum ada panggilan hari ini</p>
            )}
          </section>

          <section aria-label="Antrean per dokter" className="grid content-start gap-4 sm:grid-cols-2">
            {d.sessions.length === 0 && <p className="text-xl text-slate-400">Tidak ada jadwal praktik hari ini.</p>}
            {[...d.sessions].sort((a, b) => ORDER[a.state] - ORDER[b.state]).map((s) => (
              <div key={s.id} className={cx("rounded-2xl p-5 ring-1", s.state === "running" ? "bg-white/5 ring-white/15" : "bg-white/[0.02] ring-white/10")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold">{s.doctor.name}</p>
                    <p className="text-sm text-slate-400">
                      {s.doctor.specialty} · {s.doctor.room} · {timeRange(s)}
                    </p>
                  </div>
                  <span className={cx("rounded-full px-2.5 py-1 text-xs font-medium", s.state === "running" ? "bg-emerald-500/15 text-emerald-300" : "bg-white/10 text-slate-300")}>
                    {s.state === "running" ? "Berlangsung" : s.state === "upcoming" ? `Mulai ${s.start.replace(":", ".")}` : "Selesai"}
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                  <div>
                    <p className="text-xs tracking-wide text-slate-400 uppercase">{s.current?.status === "serving" ? "Sedang diperiksa" : "Dipanggil"}</p>
                    <TicketCode code={s.current?.code ?? "—"} className={cx("text-5xl whitespace-nowrap", s.current && flash?.code === s.current.code ? "text-amber-300" : "text-white")} />
                  </div>
                  <div className="text-right">
                    <p className="text-xs tracking-wide text-slate-400 uppercase">Berikutnya</p>
                    <p className="flex flex-wrap justify-end gap-x-3 text-xl font-medium text-slate-200 tabular-nums">{s.next.length ? s.next.map((c) => <span key={c} className="whitespace-nowrap">{c}</span>) : "—"}</p>
                    <p className="text-sm text-slate-400">{s.waiting} menunggu</p>
                  </div>
                </div>
              </div>
            ))}
          </section>
        </main>
      )}

      {d && d.recent_calls.length > 1 && (
        <footer className="flex items-center gap-6 overflow-hidden border-t border-white/10 px-6 py-4 lg:px-10">
          <span className="shrink-0 text-sm text-slate-400">Panggilan sebelumnya</span>
          <ul className="flex gap-6">
            {d.recent_calls.slice(1).map((c) => (
              <li key={`${c.session_id}-${c.code}`} className="flex shrink-0 items-baseline gap-2">
                <TicketCode code={c.code} className="text-2xl" />
                <span className="text-sm text-slate-400">
                  {c.room} · {time(c.called_at)}
                </span>
              </li>
            ))}
          </ul>
        </footer>
      )}
    </div>
  );
}
