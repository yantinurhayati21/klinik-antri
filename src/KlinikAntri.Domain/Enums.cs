namespace KlinikAntri.Domain;

public enum Role
{
    Patient,
    Receptionist,
    Doctor,
}

/// <summary>
/// A ticket's life: booked (online, not at the clinic yet) -> waiting (checked in)
/// -> called (shown on the screen) -> serving (in the exam room) -> done.
/// Side exits: skipped (called but did not come), cancelled, no_show (never came).
/// </summary>
public enum TicketStatus
{
    Booked,
    Waiting,
    Called,
    Serving,
    Done,
    Skipped,
    Cancelled,
    NoShow,
}

public enum TicketSource
{
    Online,
    WalkIn,
}

public static class TicketStatusExtensions
{
    /// <summary>Still holds a place in the session (counts toward the quota).</summary>
    public static bool IsActive(this TicketStatus s) =>
        s is TicketStatus.Booked or TicketStatus.Waiting or TicketStatus.Called or TicketStatus.Serving;

    /// <summary>In front of the doctor right now.</summary>
    public static bool IsInRoom(this TicketStatus s) => s is TicketStatus.Called or TicketStatus.Serving;

    public static string Label(this TicketStatus s) => s switch
    {
        TicketStatus.Booked => "terdaftar (belum check-in)",
        TicketStatus.Waiting => "menunggu",
        TicketStatus.Called => "dipanggil",
        TicketStatus.Serving => "sedang diperiksa",
        TicketStatus.Done => "selesai",
        TicketStatus.Skipped => "dilewati",
        TicketStatus.Cancelled => "dibatalkan",
        TicketStatus.NoShow => "tidak datang",
        _ => s.ToString(),
    };
}
