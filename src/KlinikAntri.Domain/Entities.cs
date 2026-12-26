namespace KlinikAntri.Domain;

public class User
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public Role Role { get; set; }

    /// <summary>For doctor accounts: the doctor they practise as.</summary>
    public int? DoctorId { get; set; }
    public Doctor? Doctor { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}

public class Doctor
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Specialty { get; set; } = "";
    public string Room { get; set; } = "";

    /// <summary>Letter in front of ticket numbers, e.g. "A" for A-007.</summary>
    public string Prefix { get; set; } = "";

    /// <summary>Planned minutes per patient, used for estimates until real data exists.</summary>
    public int AvgServiceMinutes { get; set; } = 10;

    public bool Active { get; set; } = true;
    public List<Schedule> Schedules { get; set; } = [];
}

/// <summary>A weekly practice slot, e.g. Monday 08:00-12:00, 24 patients.</summary>
public class Schedule
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public Doctor Doctor { get; set; } = null!;
    public DayOfWeek Day { get; set; }
    public TimeOnly Start { get; set; }
    public TimeOnly End { get; set; }
    public int Quota { get; set; }
}

/// <summary>
/// One practice session on a real date, created from a <see cref="Schedule"/>.
/// It copies the schedule's times and quota, so editing a schedule later does
/// not change sessions patients already booked into.
/// </summary>
public class Session
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public Doctor Doctor { get; set; } = null!;
    public int? ScheduleId { get; set; }
    public DateOnly Date { get; set; }
    public TimeOnly Start { get; set; }
    public TimeOnly End { get; set; }
    public int Quota { get; set; }

    /// <summary>Highest ticket number handed out. Numbers are never reused, even after a cancel.</summary>
    public int LastNumber { get; set; }

    /// <summary>Set when the session ended and unfinished tickets were marked no-show.</summary>
    public DateTimeOffset? ClosedAt { get; set; }

    public List<Ticket> Tickets { get; set; } = [];
}

public class Ticket
{
    public int Id { get; set; }
    public int SessionId { get; set; }
    public Session Session { get; set; } = null!;

    /// <summary>The patient's account. Null for walk-ins registered at the desk.</summary>
    public int? PatientId { get; set; }
    public User? Patient { get; set; }

    public string PatientName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Complaint { get; set; } = "";
    public string Notes { get; set; } = "";

    public int Number { get; set; }
    public string Code { get; set; } = "";

    /// <summary>Order in the queue. Starts at Number * 1000 so patients can be moved between others.</summary>
    public int Position { get; set; }

    public TicketSource Source { get; set; }
    public TicketStatus Status { get; set; }
    public int CallCount { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? CheckedInAt { get; set; }
    public DateTimeOffset? CalledAt { get; set; }
    public DateTimeOffset? ServingAt { get; set; }
    public DateTimeOffset? DoneAt { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public string CancelReason { get; set; } = "";

    public static string FormatCode(string prefix, int number) => $"{prefix}-{number:000}";

    public void CheckIn(DateTimeOffset now, int position)
    {
        Require("check-in", TicketStatus.Booked);
        Status = TicketStatus.Waiting;
        CheckedInAt = now;
        Position = position;
    }

    public void Call(DateTimeOffset now)
    {
        Require("dipanggil", TicketStatus.Waiting);
        Status = TicketStatus.Called;
        CalledAt = now;
        CallCount++;
    }

    public void Recall()
    {
        Require("dipanggil ulang", TicketStatus.Called);
        CallCount++;
    }

    public void StartServing(DateTimeOffset now)
    {
        Require("mulai diperiksa", TicketStatus.Called);
        Status = TicketStatus.Serving;
        ServingAt = now;
    }

    public void Finish(DateTimeOffset now, string notes)
    {
        Require("diselesaikan", TicketStatus.Serving);
        Status = TicketStatus.Done;
        DoneAt = now;
        Notes = notes;
    }

    public void Skip()
    {
        Require("dilewati", TicketStatus.Called);
        Status = TicketStatus.Skipped;
    }

    /// <summary>A skipped patient came back to the desk: back into the queue at <paramref name="position"/>.</summary>
    public void Requeue(int position)
    {
        Require("dikembalikan ke antrean", TicketStatus.Skipped);
        Status = TicketStatus.Waiting;
        Position = position;
    }

    public void Cancel(DateTimeOffset now, string reason)
    {
        Require("dibatalkan", TicketStatus.Booked, TicketStatus.Waiting);
        Status = TicketStatus.Cancelled;
        CancelledAt = now;
        CancelReason = reason;
    }

    public void MarkNoShow()
    {
        Require("ditandai tidak datang", TicketStatus.Booked, TicketStatus.Waiting, TicketStatus.Skipped);
        Status = TicketStatus.NoShow;
    }

    private void Require(string action, params TicketStatus[] allowed)
    {
        if (!allowed.Contains(Status))
            throw new DomainException("invalid_transition", $"Antrean {Code} sedang {Status.Label()}, tidak bisa {action}.");
    }
}
