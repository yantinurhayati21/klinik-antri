using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

/// <summary>Clinic performance: waiting time, service time and no-shows over a date range.</summary>
public class ReportService(IAppDb db, ClinicTime clinic)
{
    public const int MaxDays = 92;

    private record Row(int DoctorId, DateOnly Date, TicketStatus Status, TicketSource Source,
        DateTimeOffset? CheckedInAt, DateTimeOffset? CalledAt, DateTimeOffset? ServingAt, DateTimeOffset? DoneAt);

    public async Task<ReportDto> SummaryAsync(DateOnly from, DateOnly to, int? doctorId, CancellationToken ct)
    {
        var check = new Check().That(to >= from, "to", "Tanggal akhir harus setelah tanggal awal.");
        check.That(to.DayNumber - from.DayNumber < MaxDays, "to", $"Rentang laporan maksimal {MaxDays} hari.");
        check.ThrowIfInvalid();

        var days = to.DayNumber - from.DayNumber + 1;
        var prevFrom = from.AddDays(-days);
        var rows = await db.Tickets
            .Where(t => t.Session.Date >= prevFrom && t.Session.Date <= to && (doctorId == null || t.Session.DoctorId == doctorId))
            .Select(t => new Row(t.Session.DoctorId, t.Session.Date, t.Status, t.Source, t.CheckedInAt, t.CalledAt, t.ServingAt, t.DoneAt))
            .ToListAsync(ct);
        var current = rows.Where(r => r.Date >= from).ToList();
        var previous = rows.Where(r => r.Date < from).ToList();

        var doctors = await db.Doctors.Where(d => doctorId == null || d.Id == doctorId).AsNoTracking().ToListAsync(ct);
        var byDoctor = doctors
            .Select(d => (Doctor: d, Rows: current.Where(r => r.DoctorId == d.Id).ToList()))
            .Where(x => x.Rows.Count > 0 || x.Doctor.Active)
            .OrderBy(x => x.Doctor.Prefix)
            .Select(x => new ReportDoctor(DoctorService.Brief(x.Doctor),
                x.Rows.Count(r => r.Status == TicketStatus.Done),
                x.Rows.Count(r => r.Status == TicketStatus.NoShow),
                AvgWait(x.Rows), AvgService(x.Rows)))
            .ToList();

        var series = Enumerable.Range(0, days)
            .Select(i => from.AddDays(i))
            .Select(d =>
            {
                var day = current.Where(r => r.Date == d).ToList();
                return new ReportDay(d, day.Count(r => r.Status == TicketStatus.Done), day.Count(r => r.Status == TicketStatus.NoShow), AvgWait(day));
            })
            .ToList();

        var hours = Enumerable.Range(6, 16)
            .Select(h => new ReportHour(h, current.Count(r => r.CheckedInAt is { } c && clinic.ToLocal(c).Hour == h)))
            .ToList();

        // Compare only against a period the clinic has full data for: "+99%" against a half-empty month misleads.
        var firstDay = await db.Sessions.MinAsync(s => (DateOnly?)s.Date, ct);
        var comparable = firstDay is { } f && f <= prevFrom;

        return new ReportDto(from, to, Totals(current), comparable ? Totals(previous) : null, series, byDoctor, hours);
    }

    private static ReportTotals Totals(List<Row> rows)
    {
        var done = rows.Count(r => r.Status == TicketStatus.Done);
        var noShow = rows.Count(r => r.Status == TicketStatus.NoShow);
        return new ReportTotals(
            rows.Count, done, noShow,
            rows.Count(r => r.Status == TicketStatus.Cancelled),
            rows.Count(r => r.Source == TicketSource.Online),
            rows.Count(r => r.Source == TicketSource.WalkIn),
            AvgWait(rows), AvgService(rows),
            done + noShow == 0 ? 0 : Math.Round((double)noShow / (done + noShow), 4));
    }

    /// <summary>Minutes from check-in to being called.</summary>
    private static double? AvgWait(IEnumerable<Row> rows) =>
        Avg(rows.Where(r => r.CheckedInAt != null && r.CalledAt != null).Select(r => (r.CalledAt!.Value - r.CheckedInAt!.Value).TotalMinutes));

    /// <summary>Minutes in the exam room.</summary>
    private static double? AvgService(IEnumerable<Row> rows) =>
        Avg(rows.Where(r => r.Status == TicketStatus.Done && r.ServingAt != null && r.DoneAt != null).Select(r => (r.DoneAt!.Value - r.ServingAt!.Value).TotalMinutes));

    private static double? Avg(IEnumerable<double> values)
    {
        var list = values.ToList();
        return list.Count == 0 ? null : Math.Round(list.Average(), 1);
    }
}
