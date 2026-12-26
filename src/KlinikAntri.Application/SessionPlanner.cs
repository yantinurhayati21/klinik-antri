using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

/// <summary>
/// Turns weekly schedules into dated sessions for the booking window, and closes
/// sessions that ended. Runs at startup, every few minutes in the background, and
/// right after a doctor's schedule changes.
/// </summary>
public class SessionPlanner(IAppDb db, ClinicTime clinic, TimeProvider clock, IQueueNotifier notifier)
{
    /// <summary>Creates missing sessions from today through the booking window.</summary>
    public async Task PlanAsync(CancellationToken ct = default)
    {
        var today = clinic.Today(clock.GetUtcNow());
        var schedules = await db.Schedules.Where(s => s.Doctor.Active).AsNoTracking().ToListAsync(ct);
        for (var i = 0; i < BookingRules.BookAheadDays; i++)
        {
            var date = today.AddDays(i);
            foreach (var s in schedules.Where(s => s.Day == date.DayOfWeek))
                await db.EnsureSessionAsync(s, date, ct);
        }
    }

    /// <summary>
    /// After a doctor or schedule changed: future sessions nobody booked yet follow
    /// the new schedule (or disappear). Sessions with patients keep their times,
    /// so nobody's appointment moves without the clinic telling them.
    /// </summary>
    public async Task SyncDoctorAsync(int doctorId, CancellationToken ct = default)
    {
        var now = clock.GetUtcNow();
        var today = clinic.Today(now);
        var doctor = await db.Doctors.Include(d => d.Schedules).FirstAsync(d => d.Id == doctorId, ct);
        var sessions = await db.Sessions
            .Where(s => s.DoctorId == doctorId && s.Date >= today && s.ClosedAt == null)
            .Include(s => s.Tickets)
            .ToListAsync(ct);

        foreach (var session in sessions.Where(s => clinic.StartOf(s) > now))
        {
            var schedule = doctor.Schedules.FirstOrDefault(x => x.Id == session.ScheduleId);
            var empty = session.Tickets.Count == 0;
            if (empty && (schedule is null || !doctor.Active))
            {
                db.Sessions.Remove(session);
            }
            else if (schedule is not null)
            {
                if (empty)
                {
                    session.Start = schedule.Start;
                    session.End = schedule.End;
                }
                // Never below the patients already holding a place.
                session.Quota = Math.Max(schedule.Quota, BookingRules.Taken(session.Tickets));
            }
        }
        await db.SaveChangesAsync(ct);
        if (doctor.Active) await PlanAsync(ct);
    }

    /// <summary>
    /// Closes sessions that ended: patients who never came (booked, waiting or
    /// skipped) become no-show. A patient still in the room is left alone.
    /// </summary>
    public async Task<int> CloseEndedAsync(CancellationToken ct = default)
    {
        var now = clock.GetUtcNow();
        var today = clinic.Today(now);
        var open = await db.Sessions
            .Where(s => s.ClosedAt == null && s.Date <= today)
            .Include(s => s.Tickets)
            .ToListAsync(ct);

        var closed = 0;
        foreach (var session in open.Where(s => clinic.EndOf(s) <= now))
        {
            foreach (var t in session.Tickets.Where(t => t.Status is TicketStatus.Booked or TicketStatus.Waiting or TicketStatus.Skipped))
                t.MarkNoShow();
            session.ClosedAt = now;
            closed++;
        }
        if (closed == 0) return 0;
        await db.SaveChangesAsync(ct);
        foreach (var s in open.Where(s => s.ClosedAt == now))
            await notifier.QueueChangedAsync(s.Date, s.Id);
        return closed;
    }
}
