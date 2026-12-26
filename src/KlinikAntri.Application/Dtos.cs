using KlinikAntri.Domain;

namespace KlinikAntri.Application;

// JSON names are snake_case (set in the API), e.g. PatientName -> patient_name.

public record UserDto(int Id, string Name, string Email, string Phone, Role Role, int? DoctorId)
{
    public static UserDto From(User u) => new(u.Id, u.Name, u.Email, u.Phone, u.Role, u.DoctorId);
}

public record AuthResponse(string Token, UserDto User);
public record RegisterInput(string? Name, string? Email, string? Phone, string? Password);
public record LoginInput(string? Email, string? Password);

public record ScheduleDto(int Id, DayOfWeek Day, TimeOnly Start, TimeOnly End, int Quota);

public record DoctorDto(
    int Id, string Name, string Specialty, string Room, string Prefix, int AvgServiceMinutes, bool Active,
    string? AccountEmail, IReadOnlyList<ScheduleDto> Schedules);

public record DoctorInput(
    string? Name, string? Specialty, string? Room, string? Prefix, int AvgServiceMinutes, bool Active,
    string? AccountEmail = null, string? AccountPassword = null);

public record ScheduleInput(DayOfWeek Day, string? Start, string? End, int Quota);

public record DoctorBrief(int Id, string Name, string Specialty, string Room, string Prefix);

/// <summary>A session as patients see it when choosing where to queue.</summary>
public record SessionDto(
    int Id, DateOnly Date, TimeOnly Start, TimeOnly End, DoctorBrief Doctor,
    int Quota, int Taken, int Remaining, SessionState State, bool OnlineOpen,
    string? NowServing, int Waiting);

public record SessionSummary(int Id, DateOnly Date, TimeOnly Start, TimeOnly End, DoctorBrief Doctor, SessionState State);

public record TicketDto(
    int Id, string Code, int Number, TicketStatus Status, TicketSource Source,
    string PatientName, string Phone, string Complaint, string Notes, int CallCount,
    DateTimeOffset CreatedAt, DateTimeOffset? CheckedInAt, DateTimeOffset? CalledAt,
    DateTimeOffset? ServingAt, DateTimeOffset? DoneAt, DateTimeOffset? CancelledAt, string CancelReason,
    SessionSummary Session,
    /// <summary>Patients the doctor sees before this one (only while booked or waiting).</summary>
    int? Ahead,
    DateTimeOffset? EstimatedCallAt,
    string? NowServing);

/// <summary>A session's full queue for the desk and the doctor.</summary>
public record SessionBoard(
    SessionDto Session, TicketDto? InRoom, IReadOnlyList<TicketDto> Tickets,
    BoardCounts Counts, double AvgServiceMinutes, bool DeskOpen, bool CallingOpen);

public record BoardCounts(int Booked, int Waiting, int Done, int Skipped, int Cancelled, int NoShow);

public record WalkInInput(string? PatientName, string? Phone, string? Complaint);
public record BookInput(int SessionId, string? Complaint);
public record CancelInput(string? Reason);
public record FinishInput(string? Notes);

/// <summary>The waiting-room screen. Ticket codes and rooms only, no names.</summary>
public record DisplayDto(DateOnly Date, IReadOnlyList<DisplaySession> Sessions, IReadOnlyList<DisplayCall> RecentCalls);

public record DisplaySession(
    int Id, DoctorBrief Doctor, TimeOnly Start, TimeOnly End, SessionState State,
    DisplayCall? Current, IReadOnlyList<string> Next, int Waiting);

public record DisplayCall(int SessionId, string Code, string Room, string DoctorName, TicketStatus Status, DateTimeOffset CalledAt, int CallCount);

public record ReportDto(
    DateOnly From, DateOnly To, ReportTotals Totals, ReportTotals? Previous,
    IReadOnlyList<ReportDay> Days, IReadOnlyList<ReportDoctor> Doctors, IReadOnlyList<ReportHour> Hours);

public record ReportTotals(
    int Tickets, int Done, int NoShow, int Cancelled, int Online, int WalkIn,
    double? AvgWaitMinutes, double? AvgServiceMinutes, double NoShowRate);

public record ReportDay(DateOnly Date, int Done, int NoShow, double? AvgWaitMinutes);
public record ReportDoctor(DoctorBrief Doctor, int Done, int NoShow, double? AvgWaitMinutes, double? AvgServiceMinutes);

/// <summary>Patients checked in per hour of the day, to plan desk staffing.</summary>
public record ReportHour(int Hour, int CheckIns);
