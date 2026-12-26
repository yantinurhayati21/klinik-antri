import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Counts, InRoomCard, SessionTabs, TicketRow } from "../components/BoardBits";
import { PageHeader } from "../components/Layout";
import { LiveIndicator } from "../components/QueueBits";
import { Card, CardHeader, EmptyState, ErrorState, PageLoader } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dayLong, minutes, timeRange, todayISO } from "../lib/format";
import { useTitle } from "../lib/hooks";
import { useQueueEvents } from "../lib/realtime";

/** The doctor's screen: who is in the room, who is next, and one big "call next" button. */
export default function RoomPage() {
  useTitle("Ruang praktik");
  const { user } = useAuth();
  const today = todayISO();
  const live = useQueueEvents(today);
  const [params, setParams] = useSearchParams();
  const sessions = useQuery({
    queryKey: ["sessions", "today", today, user?.doctor_id],
    queryFn: () => api.sessions({ from: today, days: 1, doctor_id: user!.doctor_id! }),
    enabled: !!user?.doctor_id,
  });
  const list = sessions.data ?? [];
  const fallback = list.find((s) => s.state === "running") ?? list.find((s) => s.state === "upcoming") ?? list[0];
  const selectedId = Number(params.get("sesi")) || fallback?.id || null;

  if (!user?.doctor_id) return <ErrorState message="Akun ini belum terhubung ke data dokter. Minta resepsionis menghubungkannya." />;

  return (
    <div>
      <PageHeader
        title="Ruang praktik"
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
          <EmptyState icon="calendar" title="Tidak ada jadwal praktik hari ini" />
        </Card>
      ) : (
        <>
          {list.length > 1 && <SessionTabs sessions={list} value={selectedId} onChange={(id) => setParams({ sesi: String(id) }, { replace: true })} />}
          {selectedId && <RoomBoard sessionId={selectedId} />}
        </>
      )}
    </div>
  );
}

function RoomBoard({ sessionId }: { sessionId: number }) {
  const board = useQuery({ queryKey: ["board", sessionId], queryFn: () => api.board(sessionId) });
  if (board.isPending) return <PageLoader />;
  if (board.isError) return <ErrorState message={(board.error as Error).message} onRetry={() => board.refetch()} />;
  const b = board.data;
  const waiting = b.tickets.filter((t) => t.status === "waiting");
  const later = b.tickets.filter((t) => t.status === "booked");

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        <p className="text-sm text-slate-600">
          {b.session.doctor.room} · {timeRange(b.session)} · rata-rata {minutes(b.avg_service_minutes)} per pasien
          {!b.calling_open && " · sesi ini sudah ditutup"}
        </p>
        <InRoomCard board={b} />
        <Counts board={b} />
      </div>
      <div className="space-y-5">
        <Card>
          <CardHeader title={`Berikutnya (${waiting.length})`} subtitle="Sudah di klinik, urutan panggil" />
          {waiting.length === 0 ? (
            <EmptyState icon="users" title="Belum ada pasien menunggu" />
          ) : (
            <ol aria-label="Urutan panggil" className="divide-y divide-slate-100">
              {waiting.map((t, i) => (
                <TicketRow key={t.id} t={t} index={i + 1} />
              ))}
            </ol>
          )}
        </Card>
        {later.length > 0 && (
          <Card>
            <CardHeader title={`Belum tiba (${later.length})`} subtitle="Terdaftar online, belum check-in" />
            <ul className="divide-y divide-slate-100">
              {later.slice(0, 8).map((t) => (
                <TicketRow key={t.id} t={t} showComplaint={false} />
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
