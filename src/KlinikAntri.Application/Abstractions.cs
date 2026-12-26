using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace KlinikAntri.Application;

/// <summary>The database as the use cases see it. Implemented with EF Core + PostgreSQL in Infrastructure.</summary>
public interface IAppDb
{
    DbSet<User> Users { get; }
    DbSet<Doctor> Doctors { get; }
    DbSet<Schedule> Schedules { get; }
    DbSet<Session> Sessions { get; }
    DbSet<Ticket> Tickets { get; }

    Task<int> SaveChangesAsync(CancellationToken ct = default);
    Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default);

    /// <summary>
    /// Locks one session row until the transaction ends (SELECT ... FOR UPDATE).
    /// Every change to a session's queue takes this lock first, so ticket numbers,
    /// the quota and "call next" are decided one request at a time per session.
    /// </summary>
    Task LockSessionAsync(int sessionId, CancellationToken ct = default);

    /// <summary>
    /// Serialises one patient's bookings (pg_advisory_xact_lock), so two bookings
    /// into different sessions at the same moment cannot both pass the
    /// "at most 3 active tickets" check. Always taken before the session lock.
    /// </summary>
    Task LockPatientAsync(int patientId, CancellationToken ct = default);

    /// <summary>Creates the session for a schedule and date unless it exists (INSERT ... ON CONFLICT DO NOTHING).</summary>
    Task EnsureSessionAsync(Schedule schedule, DateOnly date, CancellationToken ct = default);
}

/// <summary>Pushes "something changed" signals to screens. Signals carry no patient data.</summary>
public interface IQueueNotifier
{
    Task QueueChangedAsync(DateOnly date, int sessionId);
    Task TicketCalledAsync(DateOnly date, CallAnnouncement call);
}

public record CallAnnouncement(int SessionId, int TicketId, string Code, string Room, string DoctorName, int CallCount);

public interface ITokenService
{
    string Issue(User user);
}

/// <summary>The signed-in user, taken from the JWT.</summary>
public record CurrentUser(int Id, Role Role, int? DoctorId)
{
    public bool IsReceptionist => Role == Role.Receptionist;
    public bool IsPatient => Role == Role.Patient;
    public bool IsStaff => Role is Role.Receptionist or Role.Doctor;

    /// <summary>Receptionists run every session; a doctor runs only their own.</summary>
    public bool CanRun(Session s) => IsReceptionist || (Role == Role.Doctor && DoctorId == s.DoctorId);
}

/// <summary>An error the API turns into <c>{"error": {code, message, fields}}</c> with <see cref="Status"/>.</summary>
public class AppException(int status, string code, string message, IReadOnlyDictionary<string, string>? fields = null)
    : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
    public IReadOnlyDictionary<string, string> Fields { get; } = fields ?? new Dictionary<string, string>();

    public static AppException NotFound(string message) => new(404, "not_found", message);
    public static AppException Forbidden(string message = "Kamu tidak punya akses untuk tindakan ini.") => new(403, "forbidden", message);
    public static AppException Conflict(string code, string message) => new(409, code, message);
    public static AppException Invalid(IReadOnlyDictionary<string, string> fields) =>
        new(422, "validation", "Periksa kembali isian yang ditandai.", fields);
}
