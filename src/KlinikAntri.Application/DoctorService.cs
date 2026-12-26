using KlinikAntri.Domain;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

public class DoctorService(IAppDb db, SessionPlanner planner, IPasswordHasher<User> hasher, TimeProvider clock)
{
    /// <summary>Practice hours a schedule must fit in.</summary>
    public static readonly TimeOnly EarliestStart = new(6, 0);
    public static readonly TimeOnly LatestEnd = new(22, 0);

    public async Task<IReadOnlyList<DoctorDto>> ListAsync(bool includeInactive, CancellationToken ct)
    {
        var doctors = await db.Doctors
            .Where(d => includeInactive || d.Active)
            .Include(d => d.Schedules)
            .OrderBy(d => d.Prefix)
            .AsNoTracking()
            .ToListAsync(ct);
        var accounts = includeInactive
            ? await db.Users.Where(u => u.DoctorId != null).ToDictionaryAsync(u => u.DoctorId!.Value, u => u.Email, ct)
            : [];
        return doctors.Select(d => ToDto(d, accounts.GetValueOrDefault(d.Id))).ToList();
    }

    public async Task<DoctorDto> CreateAsync(DoctorInput input, CancellationToken ct)
    {
        var check = Validate(input);
        var wantsAccount = !string.IsNullOrWhiteSpace(input.AccountEmail);
        if (wantsAccount) check.Email("account_email", input.AccountEmail).Password("account_password", input.AccountPassword);
        await CheckPrefixFree(check, input, null, ct);
        var email = input.AccountEmail?.Trim().ToLowerInvariant();
        if (wantsAccount && !check.Has("account_email"))
            check.That(!await db.Users.AnyAsync(u => u.Email == email, ct), "account_email", "Email ini sudah dipakai akun lain.");
        check.ThrowIfInvalid();

        var doctor = new Doctor();
        Apply(doctor, input);
        db.Doctors.Add(doctor);
        if (wantsAccount)
        {
            var user = new User { Name = doctor.Name, Email = email!, Role = Role.Doctor, Doctor = doctor, CreatedAt = clock.GetUtcNow() };
            user.PasswordHash = hasher.HashPassword(user, input.AccountPassword!);
            db.Users.Add(user);
        }
        await db.SaveChangesAsync(ct);
        return ToDto(doctor, email);
    }

    public async Task<DoctorDto> UpdateAsync(int id, DoctorInput input, CancellationToken ct)
    {
        var doctor = await db.Doctors.Include(d => d.Schedules).FirstOrDefaultAsync(d => d.Id == id, ct)
                     ?? throw AppException.NotFound("Dokter tidak ditemukan.");
        var check = Validate(input);
        await CheckPrefixFree(check, input, id, ct);
        check.ThrowIfInvalid();

        Apply(doctor, input);
        await db.SaveChangesAsync(ct);
        await planner.SyncDoctorAsync(id, ct);
        return ToDto(doctor, await db.Users.Where(u => u.DoctorId == id).Select(u => u.Email).FirstOrDefaultAsync(ct));
    }

    public async Task<ScheduleDto> AddScheduleAsync(int doctorId, ScheduleInput input, CancellationToken ct)
    {
        var doctor = await db.Doctors.Include(d => d.Schedules).FirstOrDefaultAsync(d => d.Id == doctorId, ct)
                     ?? throw AppException.NotFound("Dokter tidak ditemukan.");
        var (start, end) = ValidateSchedule(input, doctor.Schedules, null);
        var schedule = new Schedule { DoctorId = doctorId, Day = input.Day, Start = start, End = end, Quota = input.Quota };
        db.Schedules.Add(schedule);
        await db.SaveChangesAsync(ct);
        await planner.SyncDoctorAsync(doctorId, ct);
        return ToDto(schedule);
    }

    public async Task<ScheduleDto> UpdateScheduleAsync(int doctorId, int scheduleId, ScheduleInput input, CancellationToken ct)
    {
        var doctor = await db.Doctors.Include(d => d.Schedules).FirstOrDefaultAsync(d => d.Id == doctorId, ct)
                     ?? throw AppException.NotFound("Dokter tidak ditemukan.");
        var schedule = doctor.Schedules.FirstOrDefault(s => s.Id == scheduleId) ?? throw AppException.NotFound("Jadwal tidak ditemukan.");
        var (start, end) = ValidateSchedule(input, doctor.Schedules, scheduleId);
        schedule.Day = input.Day;
        schedule.Start = start;
        schedule.End = end;
        schedule.Quota = input.Quota;
        await db.SaveChangesAsync(ct);
        await planner.SyncDoctorAsync(doctorId, ct);
        return ToDto(schedule);
    }

    public async Task DeleteScheduleAsync(int doctorId, int scheduleId, CancellationToken ct)
    {
        var schedule = await db.Schedules.FirstOrDefaultAsync(s => s.Id == scheduleId && s.DoctorId == doctorId, ct)
                       ?? throw AppException.NotFound("Jadwal tidak ditemukan.");
        db.Schedules.Remove(schedule); // sessions that already have patients stay (schedule_id is set to null)
        await db.SaveChangesAsync(ct);
        await planner.SyncDoctorAsync(doctorId, ct);
    }

    private static Check Validate(DoctorInput input) =>
        new Check()
            .Text("name", input.Name, 3, 80, "Nama dokter")
            .Text("specialty", input.Specialty, 2, 60, "Poli")
            .Text("room", input.Room, 1, 30, "Ruang")
            .That(input.Prefix?.Trim().Length == 1 && char.IsAsciiLetter(input.Prefix.Trim()[0]), "prefix", "Kode antrean harus satu huruf, contoh A.")
            .Range("avg_service_minutes", input.AvgServiceMinutes, 3, 60, "Waktu per pasien (menit)");

    private async Task CheckPrefixFree(Check check, DoctorInput input, int? selfId, CancellationToken ct)
    {
        if (check.Has("prefix")) return;
        var prefix = input.Prefix!.Trim().ToUpperInvariant();
        var taken = await db.Doctors.AnyAsync(d => d.Prefix == prefix && d.Active && d.Id != selfId, ct);
        check.That(!taken || !input.Active, "prefix", $"Kode {prefix} sudah dipakai dokter lain.");
    }

    private static void Apply(Doctor d, DoctorInput input)
    {
        d.Name = input.Name!.Trim();
        d.Specialty = input.Specialty!.Trim();
        d.Room = input.Room!.Trim();
        d.Prefix = input.Prefix!.Trim().ToUpperInvariant();
        d.AvgServiceMinutes = input.AvgServiceMinutes;
        d.Active = input.Active;
    }

    private static (TimeOnly Start, TimeOnly End) ValidateSchedule(ScheduleInput input, IEnumerable<Schedule> existing, int? selfId)
    {
        var check = new Check();
        var okStart = TimeOnly.TryParse(input.Start, out var start);
        var okEnd = TimeOnly.TryParse(input.End, out var end);
        check.That(Enum.IsDefined(input.Day), "day", "Pilih hari praktik.")
            .That(okStart, "start", "Isi jam mulai, contoh 08:00.")
            .That(okEnd, "end", "Isi jam selesai, contoh 12:00.")
            .Range("quota", input.Quota, 1, 100, "Kuota pasien");
        if (okStart && okEnd)
        {
            check.That(end > start, "end", "Jam selesai harus setelah jam mulai.")
                .That(start >= EarliestStart, "start", "Jam praktik paling awal 06:00.")
                .That(end <= LatestEnd, "end", "Jam praktik paling lambat sampai 22:00.");
            var clash = existing.FirstOrDefault(s => s.Id != selfId && s.Day == input.Day && s.Start < end && start < s.End);
            if (clash != null) check.That(false, "start", $"Bentrok dengan jadwal {clash.Start:HH\\:mm}-{clash.End:HH\\:mm} di hari yang sama.");
        }
        check.ThrowIfInvalid();
        return (start, end);
    }

    public static DoctorDto ToDto(Doctor d, string? accountEmail) =>
        new(d.Id, d.Name, d.Specialty, d.Room, d.Prefix, d.AvgServiceMinutes, d.Active, accountEmail,
            d.Schedules.OrderBy(s => ((int)s.Day + 6) % 7).ThenBy(s => s.Start).Select(ToDto).ToList());

    private static ScheduleDto ToDto(Schedule s) => new(s.Id, s.Day, s.Start, s.End, s.Quota);

    public static DoctorBrief Brief(Doctor d) => new(d.Id, d.Name, d.Specialty, d.Room, d.Prefix);
}
