import { useEffect, useRef, useState } from "react";
import { cx } from "./ui";

export interface Bar {
  key: string;
  /** Short axis label, e.g. "22 Des" or "08". */
  label: string;
  /** Full label for the tooltip and the table, e.g. "Selasa, 22 Desember". */
  title: string;
  value: number | null;
  /** Extra tooltip / table rows. */
  details?: [string, string][];
}

const H = 200;
const PAD = { top: 12, right: 8, bottom: 26, left: 40 };

/** Round axis maximum and step: 0 / 5 / 10 / 15. */
function niceScale(max: number) {
  if (max <= 0) return { top: 4, step: 1 };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { top: Math.ceil(max / step) * step, step };
}

/**
 * Single-series column chart: one hue, no legend, recessive grid, rounded data
 * ends on a square baseline. Hover or focus a column for its tooltip; "Tabel"
 * shows the same numbers as a table (for screen readers and exact values).
 */
export function BarChart({ bars, format, label, valueName }: { bars: Bar[]; format: (v: number) => string; label: string; valueName: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const values = bars.map((b) => b.value ?? 0);
  const { top, step } = niceScale(Math.max(0, ...values));
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, bars.length);
  const barW = Math.max(3, Math.min(26, band * 0.62));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const labelEvery = bars.length > 16 ? Math.ceil(bars.length / 8) : 1;
  const best = values.indexOf(Math.max(...values));
  const a = active !== null ? bars[active] : undefined;

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" role="group" aria-label="Tampilan">
          {[false, true].map((t) => (
            <button
              key={String(t)}
              type="button"
              aria-pressed={table === t}
              onClick={() => setTable(t)}
              className={cx("rounded-md px-2.5 py-1", table === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
            >
              {t ? "Tabel" : "Grafik"}
            </button>
          ))}
        </div>
      </div>

      {table ? (
        <div className="max-h-[240px] overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{label}</caption>
            <thead className="sticky top-0 bg-white text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 font-medium">Waktu</th>
                <th className="py-2 text-right font-medium">{valueName}</th>
                {bars[0]?.details?.map(([k]) => (
                  <th key={k} className="py-2 text-right font-medium">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {bars.map((b) => (
                <tr key={b.key}>
                  <td className="py-1.5">{b.title}</td>
                  <td className="py-1.5 text-right">{b.value === null ? "-" : format(b.value)}</td>
                  {b.details?.map(([k, v]) => (
                    <td key={k} className="py-1.5 text-right">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="relative" onMouseLeave={() => setActive(null)}>
          <svg
            width={width}
            height={H}
            role="img"
            aria-label={`${label}. Tertinggi: ${bars[best] ? `${bars[best].title}, ${format(values[best]!)}` : "-"}.`}
            className="block overflow-visible"
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-slate-200)" strokeWidth={1} shapeRendering="crispEdges" />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px] tabular-nums">
                  {format(t)}
                </text>
              </g>
            ))}
            {bars.map((b, i) => {
              const cx0 = PAD.left + band * i + band / 2;
              const h = b.value ? Math.max(0, PAD.top + plotH - y(b.value)) : 0;
              const x = cx0 - barW / 2;
              const r = Math.min(4, h, barW / 2);
              const yTop = PAD.top + plotH - h;
              const base = PAD.top + plotH;
              const path = h > 0 ? `M${x},${base} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + barW - r} Q${x + barW},${yTop} ${x + barW},${yTop + r} V${base} Z` : "";
              return (
                <g key={b.key}>
                  {path && <path d={path} fill={active === i ? "var(--color-brand-800)" : "var(--color-brand-600)"} />}
                  {i % labelEvery === 0 && (
                    <text x={cx0} y={H - 7} textAnchor="middle" className={cx("text-[11px]", active === i ? "fill-slate-900 font-medium" : "fill-slate-500")}>
                      {b.label}
                    </text>
                  )}
                  {/* Hit target: the whole band, bigger than the bar. */}
                  <rect
                    x={PAD.left + band * i}
                    y={PAD.top}
                    width={band}
                    height={plotH}
                    fill="transparent"
                    tabIndex={0}
                    role="graphics-symbol"
                    aria-label={`${b.title}: ${b.value === null ? "tidak ada data" : format(b.value)}`}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="cursor-default outline-none focus-visible:stroke-brand-600 focus-visible:stroke-2"
                  />
                </g>
              );
            })}
            <line x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="var(--color-slate-300)" strokeWidth={1} shapeRendering="crispEdges" />
          </svg>

          {a && active !== null && (
            <div
              className="pointer-events-none absolute z-10 w-48 rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200"
              style={{ left: Math.min(Math.max(0, PAD.left + band * active + band / 2 - 96), width - 192), top: Math.max(0, y(a.value ?? 0) - 84) }}
              role="status"
            >
              <p className="font-medium text-slate-900">{a.title}</p>
              <dl className="mt-1 space-y-0.5 tabular-nums">
                <div className="flex justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-slate-600">
                    <span className="size-2 rounded-sm bg-brand-600" aria-hidden="true" />
                    {valueName}
                  </dt>
                  <dd className="font-semibold text-slate-900">{a.value === null ? "-" : format(a.value)}</dd>
                </div>
                {a.details?.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-slate-600">{k}</dt>
                    <dd className="text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
