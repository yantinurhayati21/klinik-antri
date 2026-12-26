using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

/// <summary>Read side: sessions, tickets, the desk board and the waiting-room screen.</summary>
public class QueryService(IAppDb db, ClinicTime clinic, TimeProvider clock)
{
    private static readonly TicketStatus[] ActiveStatuses = [TicketStatus.Booked, TicketStatus.Waiting, TicketStatus.Called, TicketStatus.Serving];

    /// <summary>Sessions from <paramref name="from"/> for <paramref name="days"/> days (public).</summary>
    public async Task<IReadOnlyList<SessionDto>> SessionsAsync(DateOnly? from, int days, int? doctorId, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var start = from ?? clinic.Today(now);
        var end = start.AddDays(Math.Clamp(days, 1, 14));
        var sessions = await db.Sessions
            .Where(s => s.Date >= start && s.Date < end && s.Doctor.Active && (doctorId == null || s.DoctorId == doctorId))
            .Include(s => s.Doctor)
            .Include(s => s.Tickets)
            .AsNoTracking()
            .ToListAsync(ct);
        return sessions
            .OrderBy(s => s.Date).ThenBy(s => s.Start).ThenBy(s => s.Doctor.Prefix)
            .Select(s => ToSessionDto(s, now))
            .ToList();
    }

    public async Task<DisplayDto> DisplayAsync(CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var today = clinic.Today(now);
        var sessions = await db.Sessions
            .Where(s => s.Date == today && s.Doctor.Active)
            .Include(s => s.Doctor)
            .Include(s => s.Tickets)
            .AsNoTracking()
            .ToListAsync(ct);

        var list = sessions
            .OrderBy(s => s.Doctor.Prefix).ThenBy(s => s.Start)
            .Select(s =>
            {
                var inRoom = QueueRules.InRoom(s.Tickets);
                var waiting = QueueRules.Waiting(s.Tickets);
                return new DisplaySession(
                    s.Id, DoctorService.Brief(s.Doctor), s.Start, s.End, BookingRules.State(s, clinic, now),
                    inRoom is null ? null : ToCall(inRoom, s),
                    waiting.Take(3).Select(t => t.Code).ToList(),
                    waiting.Count);
            })
            .ToList();

        var recent = sessions
            .SelectMany(s => s.Tickets.Where(t => t.CalledAt != null).Select(t => ToCall(t, s)))
            .OrderByDescending(c => c.CalledAt)
            .Take(6)
            .ToList();
        return new DisplayDto(today, list, recent);
    }

    public async Task<TicketDto> TicketAsync(CurrentUser user, int id, CancellationToken ct)
    {
        var sessionId = await db.Tickets.Where(t => t.Id == id).Select(t => (int?)t.SessionId).FirstOrDefaultAsync(ct);
        var session = sessionId is null ? null : await LoadSessionAsync(sessionId.Value, ct);
        var ticket = session?.Tickets.First(t => t.Id == id);
        // Someone else's ticket answers 404, so ticket ids cannot be probed.
        if (session is null || ticket is null || !(ticket.PatientId == user.Id || user.CanRun(session)))
            throw AppException.NotFound("Antrean tidak ditemukan.");
        return ToTicketDto(ticket, session, clock.GetUtcNow());
    }

    public async Task<IReadOnlyList<TicketDto>> MyTicketsAsync(CurrentUser user, bool upcoming, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var today = clinic.Today(now);
        var query = db.Tickets.Where(t => t.PatientId == user.Id);
        query = upcoming
            ? query.Where(t => t.Session.Date >= today && ActiveStatuses.Contains(t.Status))
            : query.Where(t => t.Session.Date < today || !ActiveStatuses.Contains(t.Status));
        var sessionIds = await query
            .OrderByDescending(t => t.Session.Date).ThenByDescending(t => t.Session.Start)
            .Select(t => t.SessionId)
            .Take(50)
            .ToListAsync(ct);

        var sessions = await db.Sessions
            .Where(s => sessionIds.Contains(s.Id))
            .Include(s => s.Doctor)
            .Include(s => s.Tickets)
            .AsNoTracking()
            .ToListAsync(ct);

        var tickets = sessions
            .SelectMany(s => s.Tickets.Where(t => t.PatientId == user.Id).Select(t => (Ticket: t, Session: s)))
            .Where(x => upcoming == (x.Session.Date >= today && x.Ticket.Status.IsActive()))
            .Select(x => ToTicketDto(x.Ticket, x.Session, now));
        return upcoming
            ? tickets.OrderBy(t => t.Session.Date).ThenBy(t => t.Session.Start).ToList()
            : tickets.OrderByDescending(t => t.Session.Date).ThenByDescending(t => t.Session.Start).ToList();
    }

    public async Task<SessionBoard> BoardAsync(CurrentUser user, int sessionId, CancellationToken ct)
    {
        var session = await LoadSessionAsync(sessionId, ct) ?? throw AppException.NotFound("Sesi tidak ditemukan.");
        if (!user.CanRun(session)) throw AppException.Forbidden();
        var now = clock.GetUtcNow();
        var t = session.Tickets;
        var inRoom = QueueRules.InRoom(t);
        var ordered = QueueRules.Ordered(t)
            // Active patients first in queue order, then the ones who are finished or left.
            .OrderBy(x => x.Status switch
            {
                TicketStatus.Called or TicketStatus.Serving => 0,
                TicketStatus.Waiting => 1,
                TicketStatus.Booked => 2,
                TicketStatus.Skipped => 3,
                _ => 4,
            })
            .Select(x => ToTicketDto(x, session, now))
            .ToList();
        var counts = new BoardCounts(
            t.Count(x => x.Status == TicketStatus.Booked),
            t.Count(x => x.Status == TicketStatus.Waiting),
            t.Count(x => x.Status == TicketStatus.Done),
            t.Count(x => x.Status == TicketStatus.Skipped),
            t.Count(x => x.Status == TicketStatus.Cancelled),
            t.Count(x => x.Status == TicketStatus.NoShow));
        return new SessionBoard(
            ToSessionDto(session, now),
            inRoom is null ? null : ToTicketDto(inRoom, session, now),
            ordered, counts,
            Math.Round(QueueRules.AverageServiceMinutes(t, session.Doctor.AvgServiceMinutes), 1),
            BookingRules.DeskOpen(session, clinic, now),
            BookingRules.CallingOpen(session, clinic, now));
    }

    internal Task<Session?> LoadSessionAsync(int id, CancellationToken ct) =>
        db.Sessions.Include(s => s.Doctor).Include(s => s.Tickets).AsNoTracking().FirstOrDefaultAsync(s => s.Id == id, ct);

    public SessionDto ToSessionDto(Session s, DateTimeOffset now)
    {
        var taken = BookingRules.Taken(s.Tickets);
        return new SessionDto(
            s.Id, s.Date, s.Start, s.End, DoctorService.Brief(s.Doctor),
            s.Quota, taken, Math.Max(0, s.Quota - taken), BookingRules.State(s, clinic, now),
            s.Doctor.Active && BookingRules.OnlineOpen(s, clinic, now) && taken < s.Quota,
            QueueRules.InRoom(s.Tickets)?.Code,
            s.Tickets.Count(t => t.Status == TicketStatus.Waiting));
    }

    public TicketDto ToTicketDto(Ticket t, Session s, DateTimeOffset now)
    {
        var start = clinic.StartOf(s);
        var waitingForTurn = t.Status is TicketStatus.Booked or TicketStatus.Waiting;
        return new TicketDto(
            t.Id, t.Code, t.Number, t.Status, t.Source, t.PatientName, t.Phone, t.Complaint, t.Notes, t.CallCount,
            t.CreatedAt, t.CheckedInAt, t.CalledAt, t.ServingAt, t.DoneAt, t.CancelledAt, t.CancelReason,
            new SessionSummary(s.Id, s.Date, s.Start, s.End, DoctorService.Brief(s.Doctor), BookingRules.State(s, clinic, now)),
            waitingForTurn && s.ClosedAt == null ? QueueRules.Ahead(t, s.Tickets, now >= start) : null,
            s.ClosedAt == null ? QueueRules.EstimateCall(t, s.Tickets, start, now, s.Doctor.AvgServiceMinutes) : null,
            QueueRules.InRoom(s.Tickets)?.Code);
    }

    private static DisplayCall ToCall(Ticket t, Session s) =>
        new(s.Id, t.Code, s.Doctor.Room, s.Doctor.Name, t.Status, t.CalledAt!.Value, t.CallCount);
}
