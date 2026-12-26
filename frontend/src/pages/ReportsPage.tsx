import { useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BarChart } from "../components/BarChart";
import { PageHeader } from "../components/Layout";
import { Card, CardHeader, ErrorState, PageLoader, Select, cx } from "../components/ui";
import { api } from "../lib/api";
import { addDays, dayLong, minutes, number, percent, shortDay, todayISO } from "../lib/format";
import { useTitle } from "../lib/hooks";
import type { ReportTotals } from "../lib/types";

const RANGES = [7, 30, 90] as const;

export default function ReportsPage() {
  useTitle("Laporan");
  const [params, setParams] = useSearchParams();
  const days = RANGES.find((r) => String(r) === params.get("hari")) ?? 30;
  const doctorId = Number(params.get("dokter")) || undefined;
  const to = todayISO();
  const from = addDays(to, -(days - 1));
  const report = useQuery({ queryKey: ["report", from, to, doctorId], queryFn: () => api.report(from, to, doctorId), placeholderData: keepPreviousData });
  const doctors = useQuery({ queryKey: ["doctors", "all"], queryFn: () => api.doctors(true) });
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );

  const r = report.data;
  return (
    <div>
      <PageHeader
        title="Laporan"
        subtitle={`${dayLong(from)} – ${dayLong(to)}` + (r && !r.previous ? " · belum ada data lengkap untuk periode sebelumnya" : `, dibanding ${days} hari sebelumnya`)}
        action={
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <Select aria-label="Dokter" value={doctorId ?? ""} onChange={(e) => set("dokter", e.target.value || null)} className="w-auto! min-w-48">
              <option value="">Semua dokter</option>
              {doctors.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <div className="inline-flex rounded-lg bg-white p-0.5 text-sm ring-1 ring-slate-200" role="group" aria-label="Rentang">
              {RANGES.map((n) => (
                <button key={n} aria-pressed={days === n} onClick={() => set("hari", n === 30 ? null : String(n))} className={cx("rounded-md px-3 py-1.5 font-medium", days === n ? "bg-brand-700 text-white" : "text-slate-600 hover:text-slate-900")}>
                  {n} hari
                </button>
              ))}
            </div>
          </div>
        }
      />

      {!r ? (
        report.isError ? <ErrorState message={(report.error as Error).message} onRetry={() => report.refetch()} /> : <PageLoader />
      ) : (
        <div className={cx("space-y-5 transition-opacity", report.isFetching && "opacity-60")}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Pasien dilayani" value={number(r.totals.done)} change={delta(r.totals.done, r.previous?.done)} good="up" />
            <Tile label="Rata-rata waktu tunggu" hint="check-in sampai dipanggil" value={minutes(r.totals.avg_wait_minutes)} change={delta(r.totals.avg_wait_minutes, r.previous?.avg_wait_minutes)} good="down" />
            <Tile label="Rata-rata waktu periksa" value={minutes(r.totals.avg_service_minutes)} change={delta(r.totals.avg_service_minutes, r.previous?.avg_service_minutes)} />
            <Tile label="Tidak datang" hint="dari pasien yang terdaftar" value={percent(r.totals.no_show_rate)} change={r.previous ? pointDelta(r.totals.no_show_rate, r.previous.no_show_rate) : null} good="down" />
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader title="Pasien dilayani per hari" subtitle={channelLine(r.totals)} />
              <div className="p-5 pt-3">
                <BarChart
                  label="Pasien dilayani per hari"
                  valueName="Dilayani"
                  format={(v) => number(v)}
                  bars={r.days.map((d) => ({
                    key: d.date,
                    label: shortDay(d.date, days <= 7),
                    title: dayLong(d.date),
                    value: d.done,
                    details: [
                      ["Tidak datang", number(d.no_show)],
                      ["Tunggu rata-rata", minutes(d.avg_wait_minutes)],
                    ],
                  }))}
                />
              </div>
            </Card>
            <Card>
              <CardHeader title="Rata-rata waktu tunggu per hari" subtitle="Dari check-in sampai dipanggil, dalam menit" />
              <div className="p-5 pt-3">
                <BarChart
                  label="Rata-rata waktu tunggu per hari"
                  valueName="Tunggu"
                  format={(v) => `${Math.round(v)}`}
                  bars={r.days.map((d) => ({ key: d.date, label: shortDay(d.date, days <= 7), title: dayLong(d.date), value: d.avg_wait_minutes, details: [["Dilayani", number(d.done)]] }))}
                />
              </div>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader title="Per dokter" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Dokter</th>
                      <th className="px-3 py-2.5 text-right font-medium">Dilayani</th>
                      <th className="px-3 py-2.5 text-right font-medium">Tidak datang</th>
                      <th className="px-3 py-2.5 text-right font-medium">Tunggu</th>
                      <th className="px-5 py-2.5 text-right font-medium">Periksa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {r.doctors.map((d) => (
                      <tr key={d.doctor.id}>
                        <td className="px-5 py-2.5">
                          <span className="font-medium text-slate-900">{d.doctor.name}</span>
                          <span className="block text-xs text-slate-500">{d.doctor.specialty}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right">{number(d.done)}</td>
                        <td className="px-3 py-2.5 text-right">{number(d.no_show)}</td>
                        <td className="px-3 py-2.5 text-right">{minutes(d.avg_wait_minutes)}</td>
                        <td className="px-5 py-2.5 text-right">{minutes(d.avg_service_minutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card>
              <CardHeader title="Check-in per jam" subtitle="Kapan resepsionis paling sibuk" />
              <div className="p-5 pt-3">
                <BarChart
                  label="Jumlah check-in per jam"
                  valueName="Check-in"
                  format={(v) => number(v)}
                  bars={r.hours.map((h) => ({ key: String(h.hour), label: String(h.hour).padStart(2, "0"), title: `${String(h.hour).padStart(2, "0")}.00–${String(h.hour + 1).padStart(2, "0")}.00`, value: h.check_ins }))}
                />
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function channelLine(t: ReportTotals) {
  const total = t.online + t.walk_in;
  return total ? `${percent(t.online / total)} daftar online, ${percent(t.walk_in / total)} walk-in` : "Belum ada data";
}

type Change = { text: string; dir: "up" | "down" | "flat" } | null;

function delta(now: number | null, before: number | null | undefined): Change {
  if (now == null || before == null || before === 0) return null;
  const d = (now - before) / before;
  if (Math.abs(d) < 0.005) return { text: "sama", dir: "flat" };
  return { text: `${d > 0 ? "+" : "−"}${Math.abs(Math.round(d * 100))}%`, dir: d > 0 ? "up" : "down" };
}

/** Change of a rate in percentage points: 8% -> 6% is "−2 poin". */
function pointDelta(now: number, before: number): Change {
  const d = Math.round((now - before) * 100);
  if (d === 0) return { text: "sama", dir: "flat" };
  return { text: `${d > 0 ? "+" : "−"}${Math.abs(d)} poin`, dir: d > 0 ? "up" : "down" };
}

/** A headline number with its change against the previous period; the arrow and words carry the meaning, not colour alone. */
function Tile({ label, value, change, good, hint }: { label: string; value: string; change: Change; good?: "up" | "down"; hint?: string }) {
  const tone = !change || change.dir === "flat" || !good ? "text-slate-600" : change.dir === good ? "text-emerald-700" : "text-red-700";
  return (
    <Card className="p-4">
      <p className="text-sm text-slate-600">{label}</p>
      {hint && <p className="text-xs text-slate-400">{hint}</p>}
      <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">{value}</p>
      {change && (
        <p className={cx("mt-1 text-xs font-medium", tone)}>
          {change.dir === "up" ? "▲" : change.dir === "down" ? "▼" : "•"} {change.text} <span className="font-normal text-slate-500">vs periode sebelumnya</span>
        </p>
      )}
    </Card>
  );
}
