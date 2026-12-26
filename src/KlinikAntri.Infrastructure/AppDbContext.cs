using System.Text.RegularExpressions;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace KlinikAntri.Infrastructure;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options), IAppDb
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public DbSet<Schedule> Schedules => Set<Schedule>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Ticket> Tickets => Set<Ticket>();

    public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default) => Database.BeginTransactionAsync(ct);

    public Task LockSessionAsync(int sessionId, CancellationToken ct = default) =>
        Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM sessions WHERE id = {sessionId} FOR UPDATE", ct);

    // Key space 1 = patients. The two-key form keeps it apart from other advisory locks.
    public Task LockPatientAsync(int patientId, CancellationToken ct = default) =>
        Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(1, {patientId})", ct);

    public Task EnsureSessionAsync(Schedule s, DateOnly date, CancellationToken ct = default) =>
        Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO sessions (doctor_id, schedule_id, date, start_time, end_time, quota, last_number)
            VALUES ({s.DoctorId}, {s.Id}, {date}, {s.Start}, {s.End}, {s.Quota}, 0)
            ON CONFLICT (schedule_id, date) DO NOTHING
            """, ct);

    protected override void ConfigureConventions(ModelConfigurationBuilder b)
    {
        // Enums are stored as readable text ("no_show"), the same spelling the API uses.
        b.Properties<Role>().HaveConversion<SnakeEnumConverter<Role>>().HaveMaxLength(20);
        b.Properties<TicketStatus>().HaveConversion<SnakeEnumConverter<TicketStatus>>().HaveMaxLength(20);
        b.Properties<TicketSource>().HaveConversion<SnakeEnumConverter<TicketSource>>().HaveMaxLength(20);
    }

    protected override void OnModelCreating(ModelBuilder m)
    {
        m.Entity<User>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Email).HasMaxLength(120);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.HasIndex(x => x.Email).IsUnique();
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(x => x.DoctorId).IsUnique().HasFilter("doctor_id IS NOT NULL");
        });

        m.Entity<Doctor>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Specialty).HasMaxLength(60);
            e.Property(x => x.Room).HasMaxLength(30);
            e.Property(x => x.Prefix).HasMaxLength(1);
            // Two active doctors with the same letter would print identical ticket codes.
            e.HasIndex(x => x.Prefix).IsUnique().HasFilter("active");
        });

        m.Entity<Schedule>(e =>
        {
            e.Property(x => x.Start).HasColumnName("start_time");
            e.Property(x => x.End).HasColumnName("end_time");
            e.HasOne(x => x.Doctor).WithMany(d => d.Schedules).HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_schedules_time", "end_time > start_time");
                t.HasCheckConstraint("ck_schedules_quota", "quota BETWEEN 1 AND 100");
            });
        });

        m.Entity<Session>(e =>
        {
            e.Property(x => x.Start).HasColumnName("start_time");
            e.Property(x => x.End).HasColumnName("end_time");
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Schedule>().WithMany().HasForeignKey(x => x.ScheduleId).OnDelete(DeleteBehavior.SetNull);
            // One session per schedule per day, even if two planners run at once.
            e.HasIndex(x => new { x.ScheduleId, x.Date }).IsUnique();
            e.HasIndex(x => x.Date);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_sessions_time", "end_time > start_time");
                t.HasCheckConstraint("ck_sessions_quota", "quota > 0");
            });
        });

        m.Entity<Ticket>(e =>
        {
            e.Property(x => x.PatientName).HasMaxLength(80);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Complaint).HasMaxLength(300);
            e.Property(x => x.Notes).HasMaxLength(500);
            e.Property(x => x.Code).HasMaxLength(10);
            e.Property(x => x.CancelReason).HasMaxLength(200);
            e.HasOne(x => x.Session).WithMany(s => s.Tickets).HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.SetNull);

            // Backstops for the rules the service enforces under the session lock:
            // no duplicate numbers, and one active ticket per patient per session.
            e.HasIndex(x => new { x.SessionId, x.Number }).IsUnique();
            e.HasIndex(x => new { x.SessionId, x.PatientId })
                .IsUnique()
                .HasFilter("patient_id IS NOT NULL AND status IN ('booked', 'waiting', 'called', 'serving')")
                .HasDatabaseName("ux_tickets_one_active_per_patient");
            e.HasIndex(x => x.PatientId);
            e.ToTable(t => t.HasCheckConstraint("ck_tickets_number", "number > 0"));
        });
    }
}

/// <summary>Stores enum values as snake_case text: NoShow &lt;-&gt; "no_show".</summary>
public partial class SnakeEnumConverter<T>() : ValueConverter<T, string>(v => ToText(v), s => FromText(s))
    where T : struct, Enum
{
    public static string ToText(T v) => SnakeRx().Replace(v.ToString(), "$1_$2").ToLowerInvariant();

    public static T FromText(string s) => Enum.Parse<T>(s.Replace("_", ""), ignoreCase: true);

    [GeneratedRegex("([a-z0-9])([A-Z])")]
    private static partial Regex SnakeRx();
}
