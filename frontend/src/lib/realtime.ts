import { useEffect, useRef, useSyncExternalStore } from "react";
import { HttpTransportType, HubConnectionBuilder, HubConnectionState, LogLevel, type HubConnection } from "@microsoft/signalr";
import { useQueryClient } from "@tanstack/react-query";
import { API_BASE } from "./api";
import type { CallAnnouncement } from "./types";

export type LiveStatus = "connecting" | "live" | "offline";

// One connection for the whole app, shared by every screen that listens.
let connection: HubConnection | null = null;
let status: LiveStatus = "connecting";
const statusListeners = new Set<() => void>();
const refreshers = new Set<() => void>();
const watchers = new Map<string, number>();

function setStatus(s: LiveStatus) {
  status = s;
  statusListeners.forEach((l) => l());
}

function hub() {
  if (connection) return connection;
  const c = new HubConnectionBuilder()
    // Straight to WebSockets: the usual negotiate request and the connection after it
    // may reach two different servers when the host runs more than one.
    .withUrl(`${API_BASE}/hubs/queue`, { skipNegotiation: true, transport: HttpTransportType.WebSockets })
    .withAutomaticReconnect([0, 2000, 5000, 10000, 20000, 30000])
    .configureLogging(LogLevel.Warning)
    .build();
  c.onreconnecting(() => setStatus("connecting"));
  c.onreconnected(() => {
    setStatus("live");
    // The server forgot our groups, and we may have missed events while away.
    for (const day of watchers.keys()) c.invoke("WatchDay", day).catch(() => {});
    refreshers.forEach((r) => r());
  });
  // Automatic reconnect gives up after its last delay. A waiting-room TV runs all
  // day, so after that keep trying every 15 seconds for as long as someone listens.
  c.onclose(() => {
    setStatus("offline");
    scheduleRestart();
  });
  connection = c;
  return c;
}

let starting: Promise<void> | null = null;
let restartTimer: ReturnType<typeof setTimeout> | null = null;

/** Starts the connection if needed; two screens mounting at once share one start(). */
async function ensureConnected() {
  const c = hub();
  try {
    if (c.state === HubConnectionState.Disconnected) starting = c.start().finally(() => (starting = null));
    if (starting) await starting;
    return c.state === HubConnectionState.Connected;
  } catch {
    setStatus("offline");
    scheduleRestart();
    return false;
  }
}

function scheduleRestart() {
  if (restartTimer || watchers.size === 0) return;
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    if (watchers.size === 0 || !(await ensureConnected())) return;
    for (const day of watchers.keys()) await hub().invoke("WatchDay", day).catch(() => {});
    setStatus("live");
    refreshers.forEach((r) => r()); // catch up on what happened while offline
  }, 15_000);
}

async function watch(day: string) {
  if (!(await ensureConnected()) || !watchers.has(day)) return;
  try {
    await hub().invoke("WatchDay", day);
    setStatus("live");
  } catch {
    // The connection dropped in between; onclose / reconnect takes it from here.
  }
}
/** Whether live updates are flowing (for a small "Live" indicator). */
export function useLiveStatus() {
  return useSyncExternalStore(
    (cb) => {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    () => status,
  );
}

/**
 * Listens to queue events for one clinic day. Any change refreshes the cached
 * queue data (sessions, boards, tickets, the screen); the REST API then decides
 * what this user may see. `onCall` fires when a ticket is called.
 */
export function useQueueEvents(day: string, onCall?: (c: CallAnnouncement) => void) {
  const qc = useQueryClient();
  const callRef = useRef(onCall);
  useEffect(() => {
    callRef.current = onCall;
  });

  useEffect(() => {
    const c = hub();
    const refresh = () => {
      for (const key of ["sessions", "board", "ticket", "my-tickets", "display"]) qc.invalidateQueries({ queryKey: [key] });
    };
    const called = (a: CallAnnouncement) => callRef.current?.(a);
    c.on("queue_changed", refresh);
    c.on("ticket_called", called);
    refreshers.add(refresh);
    watchers.set(day, (watchers.get(day) ?? 0) + 1);
    watch(day);

    // Safety net: refresh every minute even if a push was missed.
    const timer = setInterval(refresh, 60_000);
    return () => {
      clearInterval(timer);
      c.off("queue_changed", refresh);
      c.off("ticket_called", called);
      refreshers.delete(refresh);
      const n = (watchers.get(day) ?? 1) - 1;
      if (n > 0) watchers.set(day, n);
      else {
        watchers.delete(day);
        if (c.state === HubConnectionState.Connected) c.invoke("UnwatchDay", day).catch(() => {});
      }
    };
  }, [day, qc]);

  return useLiveStatus();
}
