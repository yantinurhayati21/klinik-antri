namespace KlinikAntri.Domain;

/// <summary>
/// How the queue is ordered and how long a patient will wait. Pure functions
/// over a session's tickets, so every rule is unit-tested without a database.
/// </summary>
public static class QueueRules
{
    /// <summary>Gap between neighbours, so a patient can be placed between two others.</summary>
    public const int PositionStep = 1000;

    /// <summary>A patient who missed their turn goes after this many waiting patients.</summary>
    public const int ReturnAfter = 2;

    public static int InitialPosition(int number) => number * PositionStep;

    /// <summary>Queue order: position, then number to break ties.</summary>
    public static IEnumerable<Ticket> Ordered(IEnumerable<Ticket> tickets) =>
        tickets.OrderBy(t => t.Position).ThenBy(t => t.Number);

    public static IReadOnlyList<Ticket> Waiting(IEnumerable<Ticket> tickets) =>
        Ordered(tickets.Where(t => t.Status == TicketStatus.Waiting)).ToList();

    /// <summary>The ticket in front of the doctor (called or being examined), if any.</summary>
    public static Ticket? InRoom(IEnumerable<Ticket> tickets) =>
        tickets.Where(t => t.Status.IsInRoom()).OrderBy(t => t.CalledAt).FirstOrDefault();

    /// <summary>Who the doctor calls next: the first checked-in patient in queue order.</summary>
    public static Ticket? NextToCall(IEnumerable<Ticket> tickets) => Waiting(tickets).FirstOrDefault();

    /// <summary>
    /// Position for a patient joining the waiting line out of turn (late arrival or
    /// returning after being skipped): after the next <see cref="ReturnAfter"/>
    /// waiting patients, so nobody who is already waiting is pushed back further.
    /// </summary>
    public static int ReturnPosition(IEnumerable<Ticket> tickets, int excludeId)
    {
        var waiting = Waiting(tickets.Where(t => t.Id != excludeId));
        if (waiting.Count == 0)
            return MaxPosition(tickets) + PositionStep;
        if (waiting.Count <= ReturnAfter)
            return waiting[^1].Position + PositionStep;
        var before = waiting[ReturnAfter - 1].Position;
        var after = waiting[ReturnAfter].Position;
        return before + Math.Max(1, (after - before) / 2);
    }

    /// <summary>
    /// Position when a booked patient checks in. On time: their own number.
    /// If their number has already been passed (someone after them was called),
    /// they would jump the line, so they join like a returning patient instead.
    /// </summary>
    public static int CheckInPosition(Ticket ticket, IEnumerable<Ticket> tickets)
    {
        var all = tickets.ToList();
        var lastCalled = all.Where(t => t.CalledAt != null).Select(t => (int?)t.Position).Max();
        if (lastCalled is null || ticket.Position > lastCalled)
            return ticket.Position;
        return ReturnPosition(all, ticket.Id);
    }

    /// <summary>
    /// Minutes per patient. Uses the last five patients the doctor finished in this
    /// session once there are at least three, otherwise the doctor's planned time.
    /// </summary>
    public static double AverageServiceMinutes(IEnumerable<Ticket> tickets, int plannedMinutes)
    {
        var recent = tickets
            .Where(t => t.Status == TicketStatus.Done && t.ServingAt != null && t.DoneAt != null)
            .OrderByDescending(t => t.DoneAt)
            .Take(5)
            .Select(t => (t.DoneAt!.Value - t.ServingAt!.Value).TotalMinutes)
            .ToList();
        if (recent.Count < 3) return plannedMinutes;
        return Math.Clamp(recent.Average(), 3, 60);
    }

    /// <summary>Patients the doctor will see before <paramref name="ticket"/>.</summary>
    public static int Ahead(Ticket ticket, IEnumerable<Ticket> tickets, bool sessionStarted)
    {
        // Before the session starts, everyone with a lower number is expected to come.
        // Once it runs, only patients who are actually here (checked in) count.
        return tickets.Count(t =>
            t.Id != ticket.Id &&
            (t.Status == TicketStatus.Waiting || (!sessionStarted && t.Status == TicketStatus.Booked)) &&
            (t.Position < ticket.Position || (t.Position == ticket.Position && t.Number < ticket.Number)));
    }

    /// <summary>
    /// Estimated time the patient is called, rounded up to 5 minutes. Null once the
    /// patient was called, finished or left the queue.
    /// </summary>
    public static DateTimeOffset? EstimateCall(
        Ticket ticket, IReadOnlyCollection<Ticket> tickets, DateTimeOffset sessionStart, DateTimeOffset now, int plannedMinutes)
    {
        if (ticket.Status is not (TicketStatus.Booked or TicketStatus.Waiting)) return null;

        var avg = AverageServiceMinutes(tickets, plannedMinutes);
        var started = now >= sessionStart;
        var ahead = Ahead(ticket, tickets, started);

        // Time left for the patient in the room now.
        var inRoom = InRoom(tickets);
        var current = inRoom switch
        {
            null => 0,
            { Status: TicketStatus.Serving, ServingAt: { } since } => Math.Max(0, avg - (now - since).TotalMinutes),
            _ => avg,
        };

        var from = started ? now : sessionStart;
        var eta = from.AddMinutes(current + ahead * avg);
        return RoundUp(eta, TimeSpan.FromMinutes(5));
    }

    private static DateTimeOffset RoundUp(DateTimeOffset t, TimeSpan step)
    {
        var ticks = (t.UtcTicks + step.Ticks - 1) / step.Ticks * step.Ticks;
        return new DateTimeOffset(ticks, TimeSpan.Zero);
    }

    private static int MaxPosition(IEnumerable<Ticket> tickets) =>
        tickets.Select(t => t.Position).DefaultIfEmpty(0).Max();
}
