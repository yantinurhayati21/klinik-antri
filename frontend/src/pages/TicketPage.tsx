import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LiveIndicator, StatusBadge, TicketCode } from "../components/QueueBits";
import { Button, Card, ErrorState, Field, Modal, PageLoader, Textarea, cx } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { relativeDay, time, timeRange } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";
import type { Ticket } from "../lib/types";

/** A short two-tone chime (no audio file needed). Browsers allow it after the user has interacted with the page. */
export function chime() {
  try {
    const ctx = new AudioContext();
    [880, 660].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.35);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.35 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.35 + 0.32);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.35);
      o.stop(ctx.currentTime + i * 0.35 + 0.35);
    });
  } catch {
    // Audio is a bonus; the banner is what matters.
  }
}

export default function TicketPage() {
  const id = Number(useParams().id);
  const { user } = useAuth();
  const location = useLocation();
  const justBooked = (location.state as { booked?: boolean } | null)?.booked;
  const ticket = useQuery({ queryKey: ["ticket", id], queryFn: () => api.ticket(id), enabled: Number.isFinite(id) });
  useTitle(ticket.data ? `Antrean ${ticket.data.code}` : "Antrean");

  if (ticket.isPending) return <PageLoader />;
  if (ticket.isError)
    return <ErrorState message={ticket.error instanceof ApiError && ticket.error.status === 404 ? "Antrean ini tidak ditemukan atau bukan milik kamu." : (ticket.error as Error).message} />;
  return <TicketView t={ticket.data} justBooked={!!justBooked} isOwner={user?.role === "patient"} />;
}

function TicketView({ t, justBooked, isOwner }: { t: Ticket; justBooked: boolean; isOwner: boolean }) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const live = useQueueEvents(t.session.date, (call) => {
    if (call.ticket_id !== t.id) return;
    chime();
    navigator.vibrate?.([300, 150, 300]);
  });
  const s = t.session;
  const yourTurn = t.status === "called";
  const inLine = t.status === "booked" || t.status === "waiting";

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        {isOwner ? (
          <Link to="/antrean" className="text-sm font-medium text-brand-700 hover:underline">
            ← Antrean saya
          </Link>
        ) : (
          <span />
        )}
        {s.state !== "ended" && <LiveIndicator status={live} />}
      </div>

      {justBooked && t.status === "booked" && (
        <p role="status" className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
          Nomor antrean berhasil diambil. Simpan halaman ini; posisi kamu akan berubah sendiri.
        </p>
      )}

      {yourTurn && (
        <div role="alert" className="mb-4 rounded-2xl bg-amber-400 px-5 py-5 text-amber-950 shadow-sm">
          <p className="text-lg font-bold">Giliran kamu!</p>
          <p className="mt-1">
            Silakan masuk ke <strong>{s.doctor.room}</strong> ({s.doctor.name}).
            {t.call_count > 1 && ` Ini panggilan ke-${t.call_count}.`}
          </p>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className={cx("px-6 py-6 text-center text-white", yourTurn ? "bg-amber-600" : t.status === "done" ? "bg-emerald-700" : inLine ? "bg-brand-700" : "bg-slate-600")}>
          <p className="text-sm text-white/80">Nomor antrean</p>
          <TicketCode code={t.code} className="mt-1 block text-6xl sm:text-7xl" />
          <p className="mt-2 text-sm text-white/90">
            {s.doctor.name} · {s.doctor.room}
          </p>
        </div>

        <div className="space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusBadge status={t.status} />
            <span className="text-sm text-slate-600 tabular-nums">
              {relativeDay(s.date)}, {timeRange(s)} · {s.doctor.specialty}
            </span>
          </div>

          {inLine && (
            <dl className="grid grid-cols-3 gap-3 text-center">
              <Stat label="Di depan kamu" value={t.ahead === null ? "-" : `${t.ahead}`} unit="pasien" />
              <Stat label="Perkiraan dipanggil" value={t.estimated_call_at ? `±${time(t.estimated_call_at)}` : "-"} />
              <Stat label="Sedang dilayani" value={t.now_serving ?? "-"} />
            </dl>
          )}

          <Guidance t={t} />

          <Timeline t={t} />

          {isOwner && inLine && (
            <div className="border-t border-slate-100 pt-4">
              <Button variant="secondary" onClick={() => setCancelOpen(true)}>
                Batalkan antrean
              </Button>
            </div>
          )}
        </div>
      </Card>

      {cancelOpen && <CancelDialog t={t} onClose={() => setCancelOpen(false)} />}
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-2 py-3 ring-1 ring-slate-200">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">
        {value}
        {unit && value !== "-" && <span className="ml-1 text-xs font-normal text-slate-500">{unit}</span>}
      </dd>
    </div>
  );
}

function Guidance({ t }: { t: Ticket }) {
  const text: Partial<Record<Ticket["status"], string>> = {
    booked: "Saat tiba di klinik, tunjukkan nomor ini ke resepsionis untuk check-in. Kamu baru bisa dipanggil setelah check-in. Kalau datang setelah nomormu lewat, kamu masuk setelah 2 antrean berikutnya.",
    waiting: "Kamu sudah check-in. Tetap di ruang tunggu dan perhatikan layar antrean.",
    serving: "Kamu sedang diperiksa.",
    done: t.notes ? `Pemeriksaan selesai. Catatan dokter: ${t.notes}` : "Pemeriksaan selesai. Semoga lekas sembuh!",
    skipped: "Kamu dilewati karena tidak ada saat dipanggil. Segera lapor ke resepsionis untuk kembali ke antrean.",
    cancelled: t.cancel_reason ? `Antrean dibatalkan: ${t.cancel_reason}` : "Antrean dibatalkan.",
    no_show: "Kamu tidak datang di sesi ini.",
  };
  const msg = text[t.status];
  if (!msg) return null;
  return <p className={cx("rounded-xl px-4 py-3 text-sm", t.status === "skipped" ? "bg-red-50 text-red-900 ring-1 ring-red-200" : "bg-slate-50 text-slate-700")}>{msg}</p>;
}

function Timeline({ t }: { t: Ticket }) {
  const steps = [
    { label: "Ambil antrean", at: t.created_at },
    { label: "Check-in", at: t.checked_in_at },
    { label: "Dipanggil", at: t.called_at },
    { label: "Mulai diperiksa", at: t.serving_at },
    { label: "Selesai", at: t.done_at },
  ];
  if (t.cancelled_at) steps.splice(1, 4, { label: "Dibatalkan", at: t.cancelled_at });
  return (
    <ol className="grid grid-cols-5 gap-1 text-center text-xs" aria-label="Riwayat antrean">
      {steps.map((s) => (
        <li key={s.label} className="flex flex-col items-center gap-1">
          <span className={cx("size-2.5 rounded-full", s.at ? "bg-brand-600" : "bg-slate-200")} aria-hidden="true" />
          <span className={s.at ? "font-medium text-slate-800" : "text-slate-400"}>{s.label}</span>
          <span className="text-slate-500 tabular-nums">{s.at ? time(s.at) : "–"}</span>
        </li>
      ))}
    </ol>
  );
}

function CancelDialog({ t, onClose }: { t: Ticket; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => api.cancel(t.id, reason.trim()),
    onSuccess: (updated) => {
      qc.setQueryData(["ticket", t.id], updated);
      qc.invalidateQueries({ queryKey: ["my-tickets"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Batalkan ${t.code}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Tidak jadi
          </Button>
          <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            Ya, batalkan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Tempatmu diberikan ke pasien lain. Kalau ingin datang lagi, kamu perlu mengambil nomor baru.</p>
        {cancel.error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
            {(cancel.error as Error).message}
          </p>
        )}
        <Field label="Alasan" optional>
          {(p) => <Textarea {...p} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}
