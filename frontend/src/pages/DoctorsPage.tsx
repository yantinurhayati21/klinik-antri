import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorBanner } from "../components/BoardBits";
import { PageHeader } from "../components/Layout";
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageLoader, Select } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { clock, weekdayLabel, weekdays } from "../lib/format";
import { useTitle } from "../lib/hooks";
import type { Doctor, DoctorInput, Schedule, ScheduleInput } from "../lib/types";

type Dialog =
  | { kind: "doctor"; doctor?: Doctor }
  | { kind: "schedule"; doctor: Doctor; schedule?: Schedule }
  | { kind: "delete"; doctor: Doctor; schedule: Schedule };

export default function DoctorsPage() {
  useTitle("Dokter & jadwal");
  const doctors = useQuery({ queryKey: ["doctors", "all"], queryFn: () => api.doctors(true) });
  const [dialog, setDialog] = useState<Dialog | null>(null);

  return (
    <div>
      <PageHeader
        title="Dokter & jadwal"
        subtitle="Jadwal mingguan membentuk sesi praktik 7 hari ke depan. Sesi yang sudah ada pasiennya tidak ikut berubah."
        action={<Button onClick={() => setDialog({ kind: "doctor" })}>+ Tambah dokter</Button>}
      />
      {doctors.isPending ? (
        <PageLoader />
      ) : doctors.isError ? (
        <ErrorState message={(doctors.error as Error).message} onRetry={() => doctors.refetch()} />
      ) : doctors.data.length === 0 ? (
        <Card>
          <EmptyState icon="users" title="Belum ada dokter" action={<Button onClick={() => setDialog({ kind: "doctor" })}>Tambah dokter</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {doctors.data.map((d) => (
            <Card key={d.id} className="p-5">
              <div className="flex items-start gap-3">
                <Avatar name={d.name} id={d.id} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-slate-900">{d.name}</h2>
                    {!d.active && <Badge tone="red">Nonaktif</Badge>}
                  </div>
                  <p className="text-sm text-slate-600">
                    {d.specialty} · {d.room} · kode <strong>{d.prefix}</strong> · ±{d.avg_service_minutes} menit/pasien
                  </p>
                  <p className="text-xs text-slate-500">{d.account_email ? `Akun: ${d.account_email}` : "Belum punya akun login"}</p>
                </div>
                <Button variant="secondary" onClick={() => setDialog({ kind: "doctor", doctor: d })}>
                  Ubah
                </Button>
              </div>

              <table className="mt-4 w-full text-sm">
                <caption className="sr-only">Jadwal praktik {d.name}</caption>
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1.5 font-medium">Hari</th>
                    <th className="py-1.5 font-medium">Jam</th>
                    <th className="py-1.5 text-right font-medium">Kuota</th>
                    <th className="py-1.5">
                      <span className="sr-only">Aksi</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.schedules.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-3 text-slate-500">
                        Belum ada jadwal.
                      </td>
                    </tr>
                  )}
                  {d.schedules.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2">{weekdayLabel[s.day]}</td>
                      <td className="py-2 tabular-nums">
                        {clock(s.start)}–{clock(s.end)}
                      </td>
                      <td className="py-2 text-right tabular-nums">{s.quota}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <button className="rounded px-2 py-1 text-brand-700 hover:bg-brand-50" onClick={() => setDialog({ kind: "schedule", doctor: d, schedule: s })} aria-label={`Ubah jadwal ${weekdayLabel[s.day]}`}>
                          Ubah
                        </button>
                        <button className="rounded px-2 py-1 text-red-700 hover:bg-red-50" onClick={() => setDialog({ kind: "delete", doctor: d, schedule: s })} aria-label={`Hapus jadwal ${weekdayLabel[s.day]}`}>
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Button variant="ghost" className="mt-2 px-2 text-brand-700" onClick={() => setDialog({ kind: "schedule", doctor: d })}>
                + Tambah jadwal
              </Button>
            </Card>
          ))}
        </div>
      )}

      {dialog?.kind === "doctor" && <DoctorDialog doctor={dialog.doctor} onClose={() => setDialog(null)} />}
      {dialog?.kind === "schedule" && <ScheduleDialog doctor={dialog.doctor} schedule={dialog.schedule} onClose={() => setDialog(null)} />}
      {dialog?.kind === "delete" && <DeleteScheduleDialog doctor={dialog.doctor} schedule={dialog.schedule} onClose={() => setDialog(null)} />}
    </div>
  );
}

function useSave<T>(fn: (input: T) => Promise<unknown>, onClose: () => void) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["doctors"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      onClose();
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  return { m, err, fields: err?.fields ?? {} };
}

function DoctorDialog({ doctor, onClose }: { doctor?: Doctor; onClose: () => void }) {
  const [f, setF] = useState<DoctorInput>(
    doctor
      ? { name: doctor.name, specialty: doctor.specialty, room: doctor.room, prefix: doctor.prefix, avg_service_minutes: doctor.avg_service_minutes, active: doctor.active }
      : { name: "", specialty: "Poli Umum", room: "", prefix: "", avg_service_minutes: 10, active: true, account_email: "", account_password: "" },
  );
  const { m, err, fields } = useSave((x: DoctorInput) => (doctor ? api.updateDoctor(doctor.id, x) : api.createDoctor(x)), onClose);
  const set = (k: keyof DoctorInput) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.type === "number" ? Number(e.target.value) : e.target.value }));

  return (
    <Modal
      open
      onClose={onClose}
      title={doctor ? `Ubah ${doctor.name}` : "Tambah dokter"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="doctor-form" loading={m.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form
        id="doctor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate(f);
        }}
      >
        {err && !Object.keys(fields).length && <ErrorBanner message={err.message} />}
        <Field label="Nama dokter" error={fields.name}>{(p) => <Input {...p} value={f.name} onChange={set("name")} placeholder="dr. Nama Lengkap" />}</Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Poli" error={fields.specialty}>{(p) => <Input {...p} value={f.specialty} onChange={set("specialty")} />}</Field>
          <Field label="Ruang" error={fields.room}>{(p) => <Input {...p} value={f.room} onChange={set("room")} placeholder="Ruang 5" />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Kode antrean" error={fields.prefix} hint="Satu huruf, contoh E">
            {(p) => <Input {...p} maxLength={1} value={f.prefix} onChange={(e) => setF((x) => ({ ...x, prefix: e.target.value.toUpperCase() }))} />}
          </Field>
          <Field label="Menit per pasien" error={fields.avg_service_minutes} hint="Untuk estimasi awal">
            {(p) => <Input {...p} type="number" min={3} max={60} value={f.avg_service_minutes} onChange={set("avg_service_minutes")} />}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={f.active} onChange={(e) => setF((x) => ({ ...x, active: e.target.checked }))} className="size-4 accent-brand-700" />
          Aktif (tampil di jadwal dan bisa menerima antrean)
        </label>
        {!doctor && (
          <fieldset className="space-y-4 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
            <legend className="px-1 text-sm font-medium text-slate-700">Akun login dokter (opsional)</legend>
            <Field label="Email" optional error={fields.account_email}>{(p) => <Input {...p} type="email" value={f.account_email} onChange={set("account_email")} />}</Field>
            <Field label="Kata sandi awal" optional error={fields.account_password}>{(p) => <Input {...p} type="password" autoComplete="new-password" value={f.account_password} onChange={set("account_password")} />}</Field>
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

function ScheduleDialog({ doctor, schedule, onClose }: { doctor: Doctor; schedule?: Schedule; onClose: () => void }) {
  const [f, setF] = useState<ScheduleInput>(schedule ? { day: schedule.day, start: schedule.start, end: schedule.end, quota: schedule.quota } : { day: "monday", start: "08:00", end: "12:00", quota: 20 });
  const { m, err, fields } = useSave((x: ScheduleInput) => (schedule ? api.updateSchedule(doctor.id, schedule.id, x) : api.addSchedule(doctor.id, x)), onClose);
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      title={schedule ? "Ubah jadwal" : `Jadwal baru · ${doctor.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="schedule-form" loading={m.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form
        id="schedule-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate(f);
        }}
      >
        {err && !Object.keys(fields).length && <ErrorBanner message={err.message} />}
        <Field label="Hari" error={fields.day}>
          {(p) => (
            <Select {...p} value={f.day} onChange={(e) => setF((x) => ({ ...x, day: e.target.value as ScheduleInput["day"] }))}>
              {weekdays.map((d) => (
                <option key={d} value={d}>
                  {weekdayLabel[d]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Mulai" error={fields.start}>{(p) => <Input {...p} type="time" step={900} value={f.start} onChange={(e) => setF((x) => ({ ...x, start: e.target.value }))} />}</Field>
          <Field label="Selesai" error={fields.end}>{(p) => <Input {...p} type="time" step={900} value={f.end} onChange={(e) => setF((x) => ({ ...x, end: e.target.value }))} />}</Field>
        </div>
        <Field label="Kuota pasien" error={fields.quota}>{(p) => <Input {...p} type="number" min={1} max={100} value={f.quota} onChange={(e) => setF((x) => ({ ...x, quota: Number(e.target.value) }))} />}</Field>
        {schedule && <p className="text-xs text-slate-500">Sesi yang sudah punya pasien tetap memakai jam lama; kuotanya tidak turun di bawah jumlah pasien yang terdaftar.</p>}
      </form>
    </Modal>
  );
}

function DeleteScheduleDialog({ doctor, schedule, onClose }: { doctor: Doctor; schedule: Schedule; onClose: () => void }) {
  const { m, err } = useSave(() => api.deleteSchedule(doctor.id, schedule.id), onClose);
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      title="Hapus jadwal?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button variant="danger" loading={m.isPending} onClick={() => m.mutate(undefined)}>
            Hapus jadwal
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Jadwal {weekdayLabel[schedule.day]} {clock(schedule.start)}–{clock(schedule.end)} untuk {doctor.name} dihapus. Sesi mendatang yang belum ada pasiennya ikut hilang; sesi yang sudah ada pasiennya tetap berjalan.
      </p>
      {err && <ErrorBanner message={err.message} />}
    </Modal>
  );
}
