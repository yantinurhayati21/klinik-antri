import { useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { LiveIndicator, SessionStateBadge, TicketCode } from "../components/QueueBits";
import { Avatar, Button, Card, EmptyState, ErrorState, Field, Modal, PageLoader, Textarea, cx } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { addDays, dayLong, relativeDay, shortDay, timeRange, todayISO, weekdayShort } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";
import type { Session, Ticket } from "../lib/types";

const DAYS = 7;

export default function HomePage() {
  useTitle("Jadwal dokter");
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const today = todayISO();
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i));
  const day = days.includes(params.get("hari") ?? "") ? params.get("hari")! : today;
  const poli = params.get("poli") ?? "";
  const live = useQueueEvents(today);

  const sessions = useQuery({ queryKey: ["sessions", "week", today], queryFn: () => api.sessions({ from: today, days: DAYS }) });
  const mine = useQuery({ queryKey: ["my-tickets", "upcoming"], queryFn: () => api.myTickets("upcoming"), enabled: user?.role === "patient" });
  const mineBySession = new Map((mine.data ?? []).map((t) => [t.session.id, t]));

  const all = sessions.data ?? [];
  const specialties = [...new Set(all.map((s) => s.doctor.specialty))].sort();
  // Running sessions first, then the ones still to come, finished ones last.
  const order = { running: 0, upcoming: 1, ended: 2 } as const;
  const list = all.filter((s) => s.date === day && (!poli || s.doctor.specialty === poli)).sort((a, b) => order[a.state] - order[b.state] || a.start.localeCompare(b.start));
  const perDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of all) if (s.online_open) m.set(s.date, (m.get(s.date) ?? 0) + 1);
    return m;
  }, [all]);

  // ?sesi=ID opens the booking dialog (also after signing in from a guest click).
  const chosenId = Number(params.get("sesi")) || null;
  const chosen = chosenId ? all.find((s) => s.id === chosenId) : undefined;
  const setParam = (k: string, v: string | null) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );

  function take(s: Session) {
    if (!user) {
      navigate("/masuk", { state: { from: `/?hari=${s.date}&sesi=${s.id}` } });
      return;
    }
    setParam("sesi", String(s.id));
  }

  return (
    <div>
      <PageHeader
        title="Jadwal dokter"
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            Ambil nomor antrean online sampai 30 menit sebelum sesi selesai, lalu check-in di resepsionis saat tiba.
            <LiveIndicator status={live} />
          </span>
        }
      />

      <div className="mb-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Pilih hari">
          {days.map((d) => (
            <button
              key={d}
              role="tab"
              aria-selected={d === day}
              onClick={() => setParam("hari", d === today ? null : d)}
              className={cx(
                "flex min-w-18 shrink-0 flex-col items-center rounded-xl px-3 py-2 text-sm ring-1 transition-colors",
                d === day ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-200 hover:ring-brand-600",
              )}
            >
              <span className={cx("text-xs", d === day ? "text-brand-100" : "text-slate-500")}>{d === today ? "Hari ini" : weekdayShort(d)}</span>
              <span className="font-semibold">{shortDay(d)}</span>
              <span className={cx("text-[11px]", d === day ? "text-brand-100" : "text-slate-500")}>{perDay.get(d) ? `${perDay.get(d)} sesi buka` : "penuh/libur"}</span>
            </button>
          ))}
        </div>
        {specialties.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter poli">
            {["", ...specialties].map((p) => (
              <button
                key={p || "all"}
                aria-pressed={poli === p}
                onClick={() => setParam("poli", p || null)}
                className={cx("rounded-full px-3 py-1 text-sm ring-1", poli === p ? "bg-brand-50 font-medium text-brand-800 ring-brand-600" : "bg-white text-slate-600 ring-slate-200 hover:text-slate-900")}
              >
                {p || "Semua poli"}
              </button>
            ))}
          </div>
        )}
      </div>

      <h2 className="mb-3 text-sm font-semibold text-slate-700">{dayLong(day)}</h2>
      {sessions.isPending ? (
        <PageLoader />
      ) : sessions.isError ? (
        <ErrorState message={(sessions.error as Error).message} onRetry={() => sessions.refetch()} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon="calendar" title="Tidak ada jadwal praktik" text={poli ? `Tidak ada ${poli} di hari ini. Coba hari lain atau poli lain.` : "Klinik tutup di hari ini. Pilih hari lain."} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((s) => (
            <SessionCard key={s.id} s={s} mine={mineBySession.get(s.id)} canBook={!user || user.role === "patient"} onTake={() => take(s)} />
          ))}
        </div>
      )}

      {/* Already queued in this session (e.g. back from signing in): show that ticket instead. */}
      {chosen && user?.role === "patient" && mineBySession.has(chosen.id) && <Navigate to={`/antrean/${mineBySession.get(chosen.id)!.id}`} replace />}
      {chosen && user?.role === "patient" && mine.isSuccess && !mineBySession.has(chosen.id) && (
        <BookDialog
          session={chosen}
          onClose={() => setParam("sesi", null)}
          onBooked={(t) => navigate(`/antrean/${t.id}`, { state: { booked: true, back: location.pathname + location.search } })}
        />
      )}
    </div>
  );
}

function SessionCard({ s, mine, canBook, onTake }: { s: Session; mine?: Ticket; canBook: boolean; onTake: () => void }) {
  const full = s.remaining === 0;
  const ratio = s.quota ? s.taken / s.quota : 0;
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start gap-3">
        <Avatar name={s.doctor.name} id={s.doctor.id} size="md" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold text-slate-900">{s.doctor.name}</h3>
          <p className="text-sm text-slate-600">
            {s.doctor.specialty} · {s.doctor.room}
          </p>
        </div>
        <SessionStateBadge state={s.state} />
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-slate-500">Jam praktik</dt>
          <dd className="font-medium text-slate-900 tabular-nums">{timeRange(s)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">{s.state === "running" ? "Sedang dilayani" : "Kode antrean"}</dt>
          <dd className="font-medium text-slate-900">{s.state === "running" ? (s.now_serving ?? "Belum ada") : `${s.doctor.prefix}-xxx`}</dd>
        </div>
      </dl>

      <div className="mt-4">
        <div className="flex justify-between text-xs text-slate-600">
          <span>
            Terisi {s.taken} dari {s.quota}
          </span>
          {s.state !== "ended" && <span className={cx("font-medium", full ? "text-red-700" : s.remaining <= 3 ? "text-amber-800" : "text-slate-700")}>{full ? "Kuota penuh" : `Sisa ${s.remaining}`}</span>}
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          <div className={cx("h-full rounded-full", full ? "bg-red-500" : "bg-brand-600")} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
        {mine ? (
          <>
            <span className="text-sm text-slate-700">
              Antrean kamu <TicketCode code={mine.code} className="text-brand-800" />
            </span>
            <Link to={`/antrean/${mine.id}`} className="rounded-lg px-3 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-600 hover:bg-brand-50">
              Lihat antrean
            </Link>
          </>
        ) : (
          <>
            <span className="text-xs text-slate-500">
              {s.online_open ? (s.waiting > 0 ? `${s.waiting} pasien menunggu di klinik` : "Pendaftaran online buka") : s.state === "ended" ? "Sesi sudah selesai" : full ? "Kuota sudah penuh" : "Pendaftaran online ditutup"}
            </span>
            {canBook && (
              <Button onClick={onTake} disabled={!s.online_open} aria-label={`Ambil antrean ${s.doctor.name}, ${relativeDay(s.date)} ${timeRange(s)}`}>
                Ambil antrean
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function BookDialog({ session: s, onClose, onBooked }: { session: Session; onClose: () => void; onBooked: (t: Ticket) => void }) {
  const qc = useQueryClient();
  const [complaint, setComplaint] = useState("");
  const book = useMutation({
    mutationFn: () => api.book(s.id, complaint.trim()),
    onSuccess: (t) => {
      qc.setQueryData(["ticket", t.id], t);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["my-tickets"] });
      onBooked(t);
    },
  });
  const err = book.error instanceof ApiError ? book.error : null;


  return (
    <Modal
      open
      onClose={onClose}
      title="Ambil nomor antrean"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button loading={book.isPending} disabled={!s.online_open} onClick={() => book.mutate()}>
            Ambil antrean
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <p className="font-semibold text-slate-900">{s.doctor.name}</p>
          <p className="text-sm text-slate-600">
            {s.doctor.specialty} · {s.doctor.room}
          </p>
          <p className="mt-2 text-sm text-slate-800">
            {relativeDay(s.date)}, {timeRange(s)} · sisa {s.remaining} dari {s.quota}
          </p>
        </div>
        {err && !err.fields.complaint && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
            {err.message}
          </p>
        )}
        <Field label="Keluhan" optional error={err?.fields.complaint} hint="Membantu dokter bersiap, contoh: demam sejak 2 hari.">
          {(p) => <Textarea {...p} maxLength={300} value={complaint} onChange={(e) => setComplaint(e.target.value)} />}
        </Field>
        <p className="text-xs text-slate-500">Nomor antrean berlaku setelah kamu check-in di resepsionis. Datang paling lambat saat estimasi jam dipanggil.</p>
      </div>
    </Modal>
  );
}
