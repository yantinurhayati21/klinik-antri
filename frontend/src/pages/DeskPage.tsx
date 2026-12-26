import { useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Counts, ErrorBanner, InRoomCard, SessionTabs, TicketRow, useQueueAction } from "../components/BoardBits";
import { PageHeader } from "../components/Layout";
import { LiveIndicator } from "../components/QueueBits";
import { Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Modal, PageLoader, Textarea } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { dayLong, minutes, timeRange, todayISO } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";
import type { Board, Ticket } from "../lib/types";

export default function DeskPage() {
  useTitle("Antrean hari ini");
  const today = todayISO();
  const live = useQueueEvents(today);
  const [params, setParams] = useSearchParams();
  const sessions = useQuery({ queryKey: ["sessions", "today", today], queryFn: () => api.sessions({ from: today, days: 1 }) });
  const list = sessions.data ?? [];
  // Default: the first running session, else the next one, else the first.
  const fallback = list.find((s) => s.state === "running") ?? list.find((s) => s.state === "upcoming") ?? list[0];
  const selectedId = Number(params.get("sesi")) || fallback?.id || null;

  return (
    <div>
      <PageHeader
        title="Antrean hari ini"
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3">
            {dayLong(today)} <LiveIndicator status={live} />
          </span>
        }
      />
      {sessions.isPending ? (
        <PageLoader />
      ) : sessions.isError ? (
        <ErrorState message={(sessions.error as Error).message} onRetry={() => sessions.refetch()} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon="calendar" title="Tidak ada sesi praktik hari ini" text="Atur jadwal dokter di menu Dokter & jadwal." />
        </Card>
      ) : (
        <>
          <SessionTabs sessions={list} value={selectedId} onChange={(id) => setParams({ sesi: String(id) }, { replace: true })} />
          {selectedId && <DeskBoard sessionId={selectedId} />}
        </>
      )}
    </div>
  );
}

function DeskBoard({ sessionId }: { sessionId: number }) {
  const board = useQuery({ queryKey: ["board", sessionId], queryFn: () => api.board(sessionId) });
  const [walkIn, setWalkIn] = useState(false);
  const [cancelling, setCancelling] = useState<Ticket | null>(null);
  const [q, setQ] = useState("");
  const [created, setCreated] = useState<Ticket | null>(null);
  const checkIn = useQueueAction((id: number) => api.checkIn(id));
  const requeue = useQueueAction((id: number) => api.requeue(id));

  if (board.isPending) return <PageLoader />;
  if (board.isError) return <ErrorState message={(board.error as Error).message} onRetry={() => board.refetch()} />;
  const b = board.data;
  const match = (t: Ticket) => !q || t.code.toLowerCase().includes(q.toLowerCase()) || t.patient_name.toLowerCase().includes(q.toLowerCase());
  const waiting = b.tickets.filter((t) => t.status === "waiting");
  const booked = b.tickets.filter((t) => t.status === "booked" && match(t));
  const skipped = b.tickets.filter((t) => t.status === "skipped" && match(t));
  const finished = b.tickets.filter((t) => ["done", "cancelled", "no_show"].includes(t.status) && match(t));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          {b.session.doctor.name} · {b.session.doctor.room} · {timeRange(b.session)} · kuota {b.session.taken}/{b.session.quota} · rata-rata {minutes(b.avg_service_minutes)} per pasien
        </p>
        <Button onClick={() => setWalkIn(true)} disabled={!b.desk_open || b.session.remaining === 0} title={!b.desk_open ? "Dibuka 60 menit sebelum sesi" : undefined}>
          + Daftarkan walk-in
        </Button>
      </div>

      {created && (
        <p role="status" className="flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
          <span>
            Nomor <strong className="tabular-nums">{created.code}</strong> untuk {created.patient_name}. Pasien langsung masuk antrean.
          </span>
          <button onClick={() => setCreated(null)} aria-label="Tutup pesan">
            ✕
          </button>
        </p>
      )}
      <ErrorBanner message={checkIn.error || requeue.error} onClose={() => (checkIn.clearError(), requeue.clearError())} />

      <Counts board={b} />
      <InRoomCard board={b} compact />

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title={`Menunggu dipanggil (${waiting.length})`} subtitle="Urutan panggil" />
          {waiting.length === 0 ? (
            <EmptyState icon="users" title="Belum ada yang menunggu" text="Pasien masuk ke sini setelah check-in." />
          ) : (
            <ol aria-label="Urutan panggil" className="divide-y divide-slate-100">
              {waiting.map((t, i) => (
                <TicketRow key={t.id} t={t} index={i + 1}>
                  <Button variant="ghost" className="px-2 text-red-700" onClick={() => setCancelling(t)}>
                    Batalkan
                  </Button>
                </TicketRow>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader
            title={`Belum check-in (${b.counts.booked})`}
            subtitle="Pasien online yang belum tiba"
            action={<Input aria-label="Cari kode atau nama" placeholder="Cari kode / nama" value={q} onChange={(e) => setQ(e.target.value)} className="w-44! shrink-0" />}
          />
          {booked.length === 0 ? (
            <EmptyState icon="search" title={q ? "Tidak ditemukan" : "Semua sudah check-in"} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {booked.map((t) => (
                <TicketRow key={t.id} t={t}>
                  <Button onClick={() => checkIn.run(t.id)} disabled={!b.desk_open || checkIn.pending} aria-label={`Check-in ${t.code} ${t.patient_name}`}>
                    Check-in
                  </Button>
                  <Button variant="ghost" className="px-2 text-red-700" onClick={() => setCancelling(t)}>
                    Batalkan
                  </Button>
                </TicketRow>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {skipped.length > 0 && (
        <Card>
          <CardHeader title={`Dilewati (${skipped.length})`} subtitle="Tidak ada saat dipanggil. Kalau pasien datang, kembalikan ke antrean: ia masuk setelah 2 pasien berikutnya." />
          <ul className="divide-y divide-slate-100">
            {skipped.map((t) => (
              <TicketRow key={t.id} t={t}>
                <Button variant="secondary" onClick={() => requeue.run(t.id)} disabled={!b.calling_open || requeue.pending}>
                  Kembalikan ke antrean
                </Button>
              </TicketRow>
            ))}
          </ul>
        </Card>
      )}

      {finished.length > 0 && (
        <details className="rounded-xl bg-white ring-1 ring-slate-200">
          <summary className="cursor-pointer px-5 py-3.5 text-sm font-semibold text-slate-900">Selesai, dibatalkan dan tidak datang ({finished.length})</summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {finished.map((t) => (
              <TicketRow key={t.id} t={t} />
            ))}
          </ul>
        </details>
      )}

      {walkIn && <WalkInDialog board={b} onClose={() => setWalkIn(false)} onCreated={(t) => (setCreated(t), setWalkIn(false))} />}
      {cancelling && <CancelDialog t={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

function WalkInDialog({ board, onClose, onCreated }: { board: Board; onClose: () => void; onCreated: (t: Ticket) => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ patient_name: "", phone: "", complaint: "" });
  const m = useMutation({
    mutationFn: () => api.walkIn(board.session.id, form),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["board"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      onCreated(t);
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Modal
      open
      onClose={onClose}
      title={`Walk-in · ${board.session.doctor.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="walkin" loading={m.isPending}>
            Beri nomor antrean
          </Button>
        </>
      }
    >
      <form
        id="walkin"
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {err && !Object.keys(err.fields).length && <ErrorBanner message={err.message} />}
        <Field label="Nama pasien" error={err?.fields.patient_name}>
          {(p) => <Input {...p} autoFocus value={form.patient_name} onChange={set("patient_name")} />}
        </Field>
        <Field label="Nomor HP" optional error={err?.fields.phone}>
          {(p) => <Input {...p} type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} />}
        </Field>
        <Field label="Keluhan" optional error={err?.fields.complaint}>
          {(p) => <Textarea {...p} rows={2} maxLength={300} value={form.complaint} onChange={set("complaint")} />}
        </Field>
        <p className="text-xs text-slate-500">Pasien walk-in langsung berstatus menunggu, di urutan paling akhir. Sisa kuota: {board.session.remaining}.</p>
      </form>
    </Modal>
  );
}

function CancelDialog({ t, onClose }: { t: Ticket; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: () => api.cancel(t.id, reason.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["board"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      onClose();
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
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
          <Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>
            Batalkan antrean
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          {t.patient_name} akan dikeluarkan dari antrean dan kuotanya dilepas. Pasien bisa melihat alasan di halaman antreannya.
        </p>
        {err && !err.fields.reason && <ErrorBanner message={err.message} />}
        <Field label="Alasan" error={err?.fields.reason}>
          {(p) => <Textarea {...p} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: pasien pulang, ganti hari" />}
        </Field>
      </div>
    </Modal>
  );
}
