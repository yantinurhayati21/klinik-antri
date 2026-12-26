import { useEffect, useState } from "react";

/** The current time, updated every `ms` (for clocks and countdowns). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Puts the page title in the browser tab: "Antrean saya · KlinikAntri". */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · KlinikAntri` : "KlinikAntri";
  }, [title]);
}
