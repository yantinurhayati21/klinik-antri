import { statusLabel, stateLabel } from "../lib/format";
import type { LiveStatus } from "../lib/realtime";
import type { SessionState, TicketStatus } from "../lib/types";
import { Badge, cx } from "./ui";

const statusTone: Record<TicketStatus, "neutral" | "green" | "amber" | "red" | "blue"> = {
  booked: "neutral",
  waiting: "blue",
  called: "amber",
  serving: "amber",
  done: "green",
  skipped: "red",
  cancelled: "neutral",
  no_show: "red",
};

/** Ticket status: colour plus text, never colour alone. */
export function StatusBadge({ status }: { status: TicketStatus }) {
  return <Badge tone={statusTone[status]}>{statusLabel[status]}</Badge>;
}

export function SessionStateBadge({ state }: { state: SessionState }) {
  return (
    <Badge tone={state === "running" ? "green" : "neutral"}>
      {state === "running" && <span className="size-1.5 rounded-full bg-emerald-600" aria-hidden="true" />}
      {stateLabel[state]}
    </Badge>
  );
}

/** Small "live" indicator for screens that update by themselves. */
export function LiveIndicator({ status, className }: { status: LiveStatus; className?: string }) {
  const label = status === "live" ? "Langsung" : status === "connecting" ? "Menghubungkan" : "Terputus, mencoba menyambung lagi";
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-xs font-medium", status === "live" ? "text-emerald-700" : "text-slate-500", className)} role="status">
      <span className="relative flex size-2" aria-hidden="true">
        {status === "live" && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
        <span className={cx("relative inline-flex size-2 rounded-full", status === "live" ? "bg-emerald-500" : status === "connecting" ? "bg-amber-400" : "bg-slate-400")} />
      </span>
      {label}
    </span>
  );
}

/** A ticket number as printed: big, monospaced digits. */
export function TicketCode({ code, className }: { code: string; className?: string }) {
  return <span className={cx("font-semibold tracking-tight whitespace-nowrap tabular-nums", className)}>{code}</span>;
}
