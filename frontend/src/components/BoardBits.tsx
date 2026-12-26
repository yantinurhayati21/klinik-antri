import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { time, timeRange } from "../lib/format";
import type { Board, Session, Ticket } from "../lib/types";
import { StatusBadge, TicketCode } from "./QueueBits";
import { Badge, Button, cx } from "./ui";

/**
 * A queue action (call, check in, finish...). On success the board is refreshed;
 * on a refusal the API's message is shown, e.g. "A-004 masih diperiksa".
 */
export function useQueueAction<A extends unknown[]>(fn: (...args: A) => Promise<Ticket>, onDone?: (t: Ticket) => void) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const m = useMutation({
    mutationFn: (args: A) => fn(...args),
    onMutate: () => setError(""),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["board"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      onDone?.(t);
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : "Gagal. Coba lagi.");
      qc.invalidateQueries({ queryKey: ["board"] });
    },
  });
  return { run: (...args: A) => m.mutate(args), pending: m.isPending, error, clearError: () => setError("") };
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200">
      <span>{message}</span>
      {onClose && (
        <button onClick={onClose} className="text-red-700 hover:text-red-900" aria-label="Tutup pesan">
          ✕
        </button>
      )}
    </div>
  );
}

/** Tabs to pick one of today's sessions. */
export function SessionTabs({ sessions, value, onChange }: { sessions: Session[]; value: number | null; onChange: (id: number) => void }) {
  return (
    <div className="-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Sesi praktik hari ini">
      {sessions.map((s) => (
        <button
          key={s.id}
          role="tab"
          aria-selected={s.id === value}
          onClick={() => onChange(s.id)}
          className={cx(
            "flex shrink-0 items-center gap-3 rounded-xl px-4 py-2.5 text-left ring-1 transition-colors",
            s.id === value ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-200 hover:ring-brand-600",
          )}
        >
          <span className={cx("grid size-8 place-items-center rounded-lg text-sm font-bold", s.id === value ? "bg-white/15" : "bg-brand-50 text-brand-800")}>{s.doctor.prefix}</span>
          <span>
            <span className="block text-sm font-semibold">{s.doctor.name}</span>
            <span className={cx("block text-xs", s.id === value ? "text-brand-100" : "text-slate-500")}>
              {timeRange(s)} · {s.waiting} menunggu
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function Counts({ board }: { board: Board }) {
  const c = board.counts;
  const items = [
    ["Menunggu", c.waiting],
    ["Belum check-in", c.booked],
    ["Selesai", c.done],
    ["Dilewati", c.skipped],
    ["Tidak datang", c.no_show],
  ] as const;
  return (
    <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {items.map(([label, v]) => (
        <div key={label} className="rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-200">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="text-xl font-semibold text-slate-900 tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One patient row in a board list. */
export function TicketRow({ t, index, children, showComplaint = true }: { t: Ticket; index?: number; children?: ReactNode; showComplaint?: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap">
      {index !== undefined && <span className="w-5 text-right text-xs text-slate-400 tabular-nums">{index}</span>}
      <TicketCode code={t.code} className="w-14 text-slate-900" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
          <span className="truncate">{t.patient_name}</span>
          {t.source === "walk_in" && <Badge>Walk-in</Badge>}
        </p>
        <p className="truncate text-xs text-slate-500">
          {[t.phone, showComplaint && t.complaint, t.checked_in_at && `check-in ${time(t.checked_in_at)}`].filter(Boolean).join(" · ") || "—"}
        </p>
      </div>
      <StatusBadge status={t.status} />
      {children && <div className="flex shrink-0 gap-2">{children}</div>}
    </li>
  );
}

/** The patient in front of the doctor, with the doctor's actions. */
export function InRoomCard({ board, compact }: { board: Board; compact?: boolean }) {
  const [notes, setNotes] = useState("");
  const t = board.in_room;
  const sid = board.session.id;
  const next = useQueueAction(() => api.callNext(sid));
  const recall = useQueueAction((id: number) => api.recall(id));
  const start = useQueueAction((id: number) => api.start(id));
  const skip = useQueueAction((id: number) => api.skip(id));
  const finish = useQueueAction((id: number, n: string) => api.finish(id, n), () => setNotes(""));
  const error = next.error || recall.error || start.error || skip.error || finish.error;
  const firstWaiting = board.tickets.find((x) => x.status === "waiting");

  return (
    <div className="space-y-3">
      <div className={cx("rounded-2xl p-5 ring-1", t ? (t.status === "called" ? "bg-amber-50 ring-amber-200" : "bg-brand-50 ring-brand-200") : "bg-white ring-slate-200")}>
        {t ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{t.status === "called" ? `Dipanggil ${t.call_count}x · ${time(t.called_at!)}` : `Diperiksa sejak ${time(t.serving_at!)}`}</p>
                <TicketCode code={t.code} className={cx("block text-slate-900", compact ? "text-4xl" : "text-5xl")} />
                <p className="mt-1 font-medium text-slate-900">{t.patient_name}</p>
                {t.complaint && <p className="text-sm text-slate-600">Keluhan: {t.complaint}</p>}
              </div>
              <StatusBadge status={t.status} />
            </div>
            {t.status === "called" ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button loading={start.pending} onClick={() => start.run(t.id)}>
                  Pasien masuk, mulai periksa
                </Button>
                <Button variant="secondary" loading={recall.pending} onClick={() => recall.run(t.id)}>
                  Panggil ulang
                </Button>
                <Button variant="ghost" loading={skip.pending} onClick={() => skip.run(t.id)}>
                  Lewati (tidak datang)
                </Button>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                <label htmlFor="notes" className="block text-sm font-medium text-slate-700">
                  Catatan untuk pasien <span className="font-normal text-slate-500">(opsional)</span>
                </label>
                <textarea id="notes" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} className="block w-full rounded-lg border-0 px-3 py-2 text-sm ring-1 ring-slate-300 focus:ring-2 focus:ring-brand-600 focus:outline-none" placeholder="Contoh: kontrol lagi 1 minggu" />
                <Button loading={finish.pending} onClick={() => finish.run(t.id, notes)}>
                  Selesai periksa
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900">Ruang periksa kosong</p>
              <p className="text-sm text-slate-600">{firstWaiting ? `Berikutnya: ${firstWaiting.code} · ${firstWaiting.patient_name}` : "Belum ada pasien yang check-in."}</p>
            </div>
            <Button className="px-5 py-3 text-base" loading={next.pending} disabled={!board.calling_open || !firstWaiting} onClick={() => next.run()}>
              Panggil berikutnya
            </Button>
          </div>
        )}
      </div>
      <ErrorBanner message={error} onClose={() => [next, recall, start, skip, finish].forEach((a) => a.clearError())} />
    </div>
  );
}
