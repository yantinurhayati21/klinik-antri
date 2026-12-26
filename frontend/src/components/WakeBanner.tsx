import { useEffect, useState } from "react";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

/**
 * The public demo runs on free hosting, which puts the API to sleep after
 * 15 quiet minutes; the first request then waits about a minute. Instead of a
 * silent spinner, say so, and say again when the server is ready.
 * Shows nothing when the API answers within a couple of seconds.
 */
export function WakeBanner({ path, waking, ready }: { path: string; waking: string; ready: string }) {
  const [state, setState] = useState<"checking" | "waking" | "ready" | "hidden">("checking");

  useEffect(() => {
    let stopped = false;
    let slow = false;
    const timer = setTimeout(() => {
      slow = true;
      if (!stopped) setState("waking");
    }, 2500);
    (async () => {
      for (let i = 0; i < 200 && !stopped; i++) {
        try {
          const res = await fetch(BASE + path, { cache: "no-store" });
          // A dev server answers unknown paths with index.html; only the API answers JSON.
          if (res.ok && res.headers.get("content-type")?.includes("json")) {
            clearTimeout(timer);
            if (stopped) return;
            if (!slow) return setState("hidden");
            setState("ready");
            setTimeout(() => !stopped && setState("hidden"), 4000);
            return;
          }
        } catch {
          // Not up yet: the platform is still starting the server.
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [path]);

  if (state === "checking" || state === "hidden") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-24 z-[100] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-full bg-slate-900 px-5 py-3 text-sm text-white shadow-lg md:bottom-6"
    >
      {state === "waking" ? (
        <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden="true" />
      ) : (
        <span className="size-2.5 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />
      )}
      <span>{state === "waking" ? waking : ready}</span>
    </div>
  );
}
