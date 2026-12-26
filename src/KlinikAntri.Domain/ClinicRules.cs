namespace KlinikAntri.Domain;

/// <summary>
/// Converts between UTC instants and the clinic's local date and time. Sessions
/// are stored as local date + time (what the clinic prints on its board); every
/// timestamp is stored in UTC.
/// </summary>
public sealed class ClinicTime(TimeZoneInfo zone)
{
    public TimeZoneInfo Zone { get; } = zone;

    public static ClinicTime FromId(string id) => new(TimeZoneInfo.FindSystemTimeZoneById(id));

    public DateTimeOffset ToLocal(DateTimeOffset instant) => TimeZoneInfo.ConvertTime(instant, Zone);

    public DateOnly Today(DateTimeOffset now) => DateOnly.FromDateTime(ToLocal(now).DateTime);

    public DateTimeOffset At(DateOnly date, TimeOnly time)
    {
        var local = date.ToDateTime(time, DateTimeKind.Unspecified);
        return new DateTimeOffset(local, Zone.GetUtcOffset(local)).ToUniversalTime();
    }

    public DateTimeOffset StartOf(Session s) => At(s.Date, s.Start);

    public DateTimeOffset EndOf(Session s) => At(s.Date, s.End);
}

public enum SessionState
{
    Upcoming,
    Running,
    Ended,
}

/// <summary>When patients may book, check in and be called.</summary>
public static class BookingRules
{
    /// <summary>Online booking opens this many days ahead (today included).</summary>
    public const int BookAheadDays = 7;

    /// <summary>Online booking closes this long before the session ends.</summary>
    public static readonly TimeSpan OnlineCutoff = TimeSpan.FromMinutes(30);

    /// <summary>The desk opens check-in and walk-ins this long before a session starts.</summary>
    public static readonly TimeSpan DeskOpensBefore = TimeSpan.FromMinutes(60);

    /// <summary>Upcoming tickets one patient may hold at the same time.</summary>
    public const int MaxActivePerPatient = 3;

    public static SessionState State(Session s, ClinicTime clinic, DateTimeOffset now)
    {
        if (now < clinic.StartOf(s)) return SessionState.Upcoming;
        return now < clinic.EndOf(s) ? SessionState.Running : SessionState.Ended;
    }

    public static bool OnlineOpen(Session s, ClinicTime clinic, DateTimeOffset now)
    {
        var today = clinic.Today(now);
        return s.Date <= today.AddDays(BookAheadDays - 1) && now < clinic.EndOf(s) - OnlineCutoff;
    }

    /// <summary>The desk can check patients in and register walk-ins.</summary>
    public static bool DeskOpen(Session s, ClinicTime clinic, DateTimeOffset now) =>
        now >= clinic.StartOf(s) - DeskOpensBefore && now < clinic.EndOf(s);

    /// <summary>The doctor can call patients: on the session's day, until it is closed.</summary>
    public static bool CallingOpen(Session s, ClinicTime clinic, DateTimeOffset now) =>
        s.ClosedAt == null && clinic.Today(now) == s.Date;

    /// <summary>Tickets still counted against the quota.</summary>
    public static int Taken(IEnumerable<Ticket> tickets) => tickets.Count(t => t.Status != TicketStatus.Cancelled);
}
