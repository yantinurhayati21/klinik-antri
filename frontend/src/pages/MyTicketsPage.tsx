import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { StatusBadge, TicketCode } from "../components/QueueBits";
import { Card, CardHeader, EmptyState, ErrorState, PageLoader } from "../components/ui";
import { api } from "../lib/api";
import { relativeDay, shortDay, time, timeRange, todayISO } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";
import type { Ticket } from "../lib/types";

export default function MyTicketsPage() {
  useTitle("Antrean saya");
  useQueueEvents(todayISO());
  const upcoming = useQuery({ queryKey: ["my-tickets", "upcoming"], queryFn: () => api.myTickets("upcoming") });
  const past = useQuery({ queryKey: ["my-tickets", "past"], queryFn: () => api.myTickets("past") });

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Antrean saya" subtitle="Nomor antrean yang masih aktif dan riwayat kunjungan." />

      <section aria-labelledby="aktif" className="mb-8">
        <h2 id="aktif" className="mb-3 text-sm font-semibold text-slate-700">
          Aktif
        </h2>
        {upcoming.isPending ? (
          <PageLoader />
        ) : upcoming.isError ? (
          <ErrorState message={(upcoming.error as Error).message} onRetry={() => upcoming.refetch()} />
        ) : upcoming.data.length === 0 ? (
          <Card>
            <EmptyState
              icon="ticket"
              title="Belum ada antrean aktif"
              text="Pilih dokter dan jam praktik untuk mengambil nomor antrean."
              action={
                <Link to="/" className="rounded-lg bg-brand-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-800">
                  Lihat jadwal dokter
                </Link>
              }
            />
          </Card>
        ) : (
          <div className="grid gap-3">
            {upcoming.data.map((t) => (
              <ActiveTicket key={t.id} t={t} />
            ))}
          </div>
        )}
      </section>

      <Card>
        <CardHeader title="Riwayat" subtitle="Kunjungan yang selesai, dibatalkan atau terlewat" />
        {past.isPending ? (
          <PageLoader />
        ) : past.isError ? (
          <div className="p-5">
            <ErrorState message={(past.error as Error).message} />
          </div>
        ) : past.data.length === 0 ? (
          <EmptyState icon="calendar" title="Belum ada riwayat" />
        ) : (
          <ul className="divide-y divide-slate-100">
            {past.data.map((t) => (
              <li key={t.id}>
                <Link to={`/antrean/${t.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-slate-50">
                  <TicketCode code={t.code} className="w-16 text-slate-900" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{t.session.doctor.name}</p>
                    <p className="text-xs text-slate-500">
                      {shortDay(t.session.date)} · {timeRange(t.session)} · {t.session.doctor.specialty}
                    </p>
                  </div>
                  <StatusBadge status={t.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ActiveTicket({ t }: { t: Ticket }) {
  return (
    <Link to={`/antrean/${t.id}`} className="group block rounded-xl bg-white p-5 ring-1 ring-slate-200 transition hover:ring-brand-600">
      <div className="flex items-center gap-5">
        <div className="grid h-16 w-24 shrink-0 place-items-center rounded-xl bg-brand-700 text-white">
          <TicketCode code={t.code} className="text-2xl" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900">{t.session.doctor.name}</p>
            <StatusBadge status={t.status} />
          </div>
          <p className="text-sm text-slate-600">
            {relativeDay(t.session.date)}, {timeRange(t.session)} · {t.session.doctor.room}
          </p>
          {t.ahead !== null && (
            <p className="mt-1 text-sm text-slate-800">
              {t.ahead === 0 ? "Kamu berikutnya" : `${t.ahead} pasien di depan kamu`}
              {t.estimated_call_at && <> · perkiraan dipanggil ±{time(t.estimated_call_at)}</>}
            </p>
          )}
        </div>
        <span className="hidden text-sm font-medium text-brand-700 group-hover:underline sm:block">Detail →</span>
      </div>
    </Link>
  );
}
