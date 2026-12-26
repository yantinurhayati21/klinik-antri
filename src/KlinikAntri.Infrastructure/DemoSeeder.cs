using KlinikAntri.Domain;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace KlinikAntri.Infrastructure;

/// <summary>
/// Fills an empty database with a believable clinic: four doctors, six weeks of
/// finished sessions (for the reports), today's sessions played out up to the
/// current time (for the live screens) and bookings for the coming days.
/// Everything is generated relative to "now" with a fixed random seed.
/// </summary>
public class DemoSeeder(AppDbContext db, IPasswordHasher<User> hasher, ClinicTime clinic, TimeProvider clock, ILogger<DemoSeeder> log)
{
    public const string Password = "demo12345";
    // Enough history that the 7- and 30-day reports have a full previous period to compare with.
    private const int HistoryDays = 100;

    private static readonly string[] FirstNames =
    [
        "Agus", "Ayu", "Bayu", "Citra", "Dimas", "Eka", "Fajar", "Gita", "Hendra", "Indah", "Joko", "Kartika", "Lukman", "Maya",
        "Nanda", "Oki", "Putri", "Rizky", "Sinta", "Taufik", "Utami", "Vina", "Wahyu", "Yuni", "Zahra", "Bambang", "Dewi", "Fitri",
    ];

    private static readonly string[] LastNames =
    [
        "Saputra", "Wulandari", "Hidayat", "Permata", "Nugroho", "Rahmawati", "Setiawan", "Anggraini", "Kurniawan", "Lestari",
        "Pratama", "Maharani", "Siregar", "Hasibuan", "Gunawan", "Susanti",
    ];

    // Complaints by clinic, so a dentist never gets "batuk pilek".
    private static readonly Dictionary<string, string[]> Complaints = new()
    {
        ["Poli Umum"] = ["Demam sejak 2 hari", "Batuk pilek", "Sakit kepala", "Kontrol tekanan darah", "Diare", "Nyeri lambung", "Kontrol gula darah", "Gatal-gatal di kulit", "Surat keterangan sehat", "", ""],
        ["Poli Gigi"] = ["Sakit gigi geraham", "Gusi bengkak", "Pembersihan karang gigi", "Tambal gigi berlubang", "Kontrol behel", "", ""],
        ["Poli Anak"] = ["Imunisasi anak", "Anak demam dan rewel", "Anak batuk pilek", "Kontrol tumbuh kembang", "Anak diare", "", ""],
    };

    private readonly Random _rng = new(20261222);

    public async Task<bool> SeedAsync(CancellationToken ct = default)
    {
        if (await db.Users.AnyAsync(ct)) return false;
        var now = clock.GetUtcNow();
        var today = clinic.Today(now);

        // Doctors and their weekly practice hours.
        var andi = Doc("dr. Andi Pratama", "Poli Umum", "Ruang 1", "A", 10);
        var rini = Doc("dr. Rini Kusumawati", "Poli Umum", "Ruang 2", "B", 10);
        var sari = Doc("drg. Sari Lestari", "Poli Gigi", "Ruang 3", "C", 20);
        var budi = Doc("dr. Budi Santoso, Sp.A", "Poli Anak", "Ruang 4", "D", 15);
        Weekly(andi, [DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday, DayOfWeek.Saturday], 8, 12, 24);
        Weekly(rini, [DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday], 16, 20, 24);
        Weekly(sari, [DayOfWeek.Monday, DayOfWeek.Wednesday, DayOfWeek.Friday], 9, 14, 14);
        Weekly(sari, [DayOfWeek.Saturday], 9, 12, 8);
        Weekly(budi, [DayOfWeek.Tuesday, DayOfWeek.Thursday, DayOfWeek.Saturday], 9, 12, 12);
        Weekly(budi, [DayOfWeek.Monday, DayOfWeek.Wednesday, DayOfWeek.Friday], 17, 20, 12);
        var doctors = new[] { andi, rini, sari, budi };
        db.Doctors.AddRange(doctors);

        // Accounts. Demo accounts share one password; generated patients get an unusable one.
        var demoHash = hasher.HashPassword(new User(), Password);
        var lockedHash = hasher.HashPassword(new User(), Guid.NewGuid().ToString());
        User Account(string name, string email, string phone, Role role, Doctor? doctor = null, string? hash = null) =>
            new() { Name = name, Email = email, Phone = phone, Role = role, Doctor = doctor, PasswordHash = hash ?? demoHash, CreatedAt = now.AddDays(-HistoryDays - 10) };

        db.Users.Add(Account("Dewi Anggraini", "resepsionis@klinikantri.test", "081200000001", Role.Receptionist));
        db.Users.AddRange(
            Account(andi.Name, "andi@klinikantri.test", "081200000011", Role.Doctor, andi),
            Account(rini.Name, "rini@klinikantri.test", "081200000012", Role.Doctor, rini),
            Account(sari.Name, "sari@klinikantri.test", "081200000013", Role.Doctor, sari),
            Account(budi.Name, "budi@klinikantri.test", "081200000014", Role.Doctor, budi));
        var rina = Account("Rina Marlina", "rina@klinikantri.test", "081234567801", Role.Patient);
        db.Users.Add(rina);

        var patients = new List<User>();
        var used = new HashSet<string>();
        while (patients.Count < 70)
        {
            var name = $"{Pick(FirstNames)} {Pick(LastNames)}";
            if (!used.Add(name)) continue;
            var email = name.ToLowerInvariant().Replace(' ', '.') + "@pasien.test";
            patients.Add(Account(name, email, $"0813{_rng.Next(10_000_000, 99_999_999)}", Role.Patient, hash: lockedHash));
        }
        db.Users.AddRange(patients);
        await db.SaveChangesAsync(ct);

        // Sessions from six weeks ago through the booking window.
        var rinaHistory = 0;
        var sessions = new List<Session>();
        for (var d = today.AddDays(-HistoryDays); d < today.AddDays(BookingRules.BookAheadDays); d = d.AddDays(1))
        {
            foreach (var doctor in doctors)
            {
                foreach (var schedule in doctor.Schedules.Where(s => s.Day == d.DayOfWeek))
                {
                    var session = new Session
                    {
                        Doctor = doctor, ScheduleId = schedule.Id, Date = d, Start = schedule.Start, End = schedule.End, Quota = schedule.Quota,
                    };
                    var withRina = d < today && rinaHistory < 4 && doctor == andi && _rng.NextDouble() < 0.15;
                    if (withRina) rinaHistory++;
                    Simulate(session, now, patients, withRina ? rina : null);
                    sessions.Add(session);
                }
            }
        }

        // Rina has a ticket today (or the next practice day), so the live ticket page has something to show.
        var forRina = sessions
            .Where(s => clinic.EndOf(s) - BookingRules.OnlineCutoff > now)
            .OrderBy(s => clinic.StartOf(s) <= now ? 0 : 1)
            .ThenBy(s => clinic.StartOf(s))
            .First();
        AddRinaToday(forRina, rina, now);

        db.Sessions.AddRange(sessions);
        await db.SaveChangesAsync(ct);
        log.LogInformation("Demo data: {Sessions} sessions, {Tickets} tickets", sessions.Count, sessions.Sum(s => s.Tickets.Count));
        return true;
    }

    private Doctor Doc(string name, string specialty, string room, string prefix, int minutes) =>
        new() { Name = name, Specialty = specialty, Room = room, Prefix = prefix, AvgServiceMinutes = minutes };

    private static void Weekly(Doctor d, DayOfWeek[] days, int from, int to, int quota)
    {
        foreach (var day in days)
            d.Schedules.Add(new Schedule { Day = day, Start = new TimeOnly(from, 0), End = new TimeOnly(to, 0), Quota = quota });
    }

    /// <summary>Plays a session out up to <paramref name="now"/>: bookings, arrivals, calls and finished exams.</summary>
    private void Simulate(Session s, DateTimeOffset now, List<User> patients, User? regular)
    {
        var start = clinic.StartOf(s);
        var end = clinic.EndOf(s);
        var length = (end - start).TotalMinutes;
        var future = now < start;
        var daysAhead = (s.Date.DayNumber - clinic.Today(now).DayNumber);

        // How full the session gets. Future sessions fill up as the day comes closer.
        var fill = future ? Math.Max(0.1, 0.75 - daysAhead * 0.11) * (0.7 + _rng.NextDouble() * 0.4) : 0.6 + _rng.NextDouble() * 0.32;
        var count = Math.Min(s.Quota, (int)Math.Round(s.Quota * fill));

        // Who comes and when: online patients book ahead, walk-ins register when they arrive.
        var plans = new List<Plan>();
        var pool = patients.OrderBy(_ => _rng.Next()).ToList();
        for (var i = 0; i < count; i++)
        {
            var online = future || _rng.NextDouble() < 0.6;
            var patient = online ? (i == 0 && regular != null ? regular : pool[i]) : null;
            var arrive = start.AddMinutes(-25 + i * (length * 0.85 / Math.Max(1, count)) + _rng.Next(-12, 13));
            if (arrive > end.AddMinutes(-10)) arrive = end.AddMinutes(-10 - _rng.Next(0, 10));
            var booked = online ? start.AddHours(-_rng.Next(2, 72)).AddMinutes(-_rng.Next(0, 60)) : arrive;
            var roll = _rng.NextDouble();
            var outcome = !online || patient == regular ? Outcome.Attends
                : roll < 0.06 ? Outcome.Cancels
                : roll < 0.14 ? Outcome.NoShow
                : roll < 0.17 ? Outcome.MissesCall
                : Outcome.Attends;
            plans.Add(new Plan(patient, online, booked, arrive, outcome));
        }

        // Numbers follow the order tickets were taken. A ticket exists only once it was taken.
        var number = 0;
        foreach (var p in plans.OrderBy(p => p.BookedAt))
        {
            if (p.BookedAt > now) continue;
            number++;
            var name = p.Patient?.Name ?? $"{Pick(FirstNames)} {Pick(LastNames)}";
            var ticket = new Ticket
            {
                Session = s, Patient = p.Patient, PatientName = name,
                Phone = p.Patient?.Phone ?? (_rng.NextDouble() < 0.8 ? $"0857{_rng.Next(10_000_000, 99_999_999)}" : ""),
                Complaint = Pick(Complaints.GetValueOrDefault(s.Doctor.Specialty, Complaints["Poli Umum"])), Number = number, Code = Ticket.FormatCode(s.Doctor.Prefix, number),
                Position = QueueRules.InitialPosition(number), Source = p.Online ? TicketSource.Online : TicketSource.WalkIn,
                Status = TicketStatus.Booked, CreatedAt = p.BookedAt,
            };
            p.Ticket = ticket;
            s.Tickets.Add(ticket);
        }
        s.LastNumber = number;

        foreach (var p in plans.Where(p => p.Ticket != null && p.Outcome == Outcome.Cancels))
        {
            var at = p.BookedAt + (start - p.BookedAt) / 2;
            if (at <= now) p.Ticket!.Cancel(at, "Dibatalkan oleh pasien");
        }

        // The doctor works through checked-in patients in number order.
        var avg = s.Doctor.AvgServiceMinutes;
        var t = start.AddMinutes(_rng.Next(0, 8));
        var queue = plans.Where(p => p.Ticket != null && p.Outcome is Outcome.Attends or Outcome.MissesCall).OrderBy(p => p.Ticket!.Number).ToList();
        foreach (var p in queue.Where(p => p.ArriveAt <= now)) p.Ticket!.CheckIn(p.ArriveAt, p.Ticket.Position);

        var pending = queue.ToList();
        while (pending.Count > 0 && t < now)
        {
            var next = pending.Where(p => p.ArriveAt <= t).OrderBy(p => p.Ticket!.Number).FirstOrDefault();
            if (next is null)
            {
                t = pending.Min(p => p.ArriveAt);
                continue;
            }
            pending.Remove(next);
            var ticket = next.Ticket!;
            if (ticket.Status != TicketStatus.Waiting) break; // arrived after "now"
            ticket.Call(t);
            if (next.Outcome == Outcome.MissesCall)
            {
                if (t.AddMinutes(2) <= now) { ticket.Recall(); ticket.Skip(); }
                t = t.AddMinutes(3);
                continue;
            }
            var serving = t.AddMinutes(_rng.Next(1, 4));
            if (serving > now) break;
            ticket.StartServing(serving);
            var done = serving.AddMinutes(Math.Max(3, avg * (0.6 + _rng.NextDouble() * 0.9)));
            if (done > now) break;
            ticket.Finish(done, "");
            t = done.AddMinutes(_rng.Next(0, 3));
        }

        if (end <= now)
        {
            foreach (var ticket in s.Tickets.Where(x => x.Status is TicketStatus.Booked or TicketStatus.Waiting or TicketStatus.Skipped))
                ticket.MarkNoShow();
            s.ClosedAt = end;
        }
    }

    private void AddRinaToday(Session s, User rina, DateTimeOffset now)
    {
        if (s.Tickets.Any(t => t.PatientId == rina.Id || t.Patient == rina)) return;
        var number = ++s.LastNumber;
        // Her number is the last one, so she took it after every other ticket (walk-ins included).
        var lastTaken = s.Tickets.Select(t => (DateTimeOffset?)t.CreatedAt).Max() ?? now.AddHours(-3);
        var taken = lastTaken.AddMinutes(1) > now.AddMinutes(-2) ? now.AddMinutes(-2) : (lastTaken.AddMinutes(1) < now.AddHours(-3) ? now.AddHours(-3) : lastTaken.AddMinutes(1));
        var ticket = new Ticket
        {
            Session = s, Patient = rina, PatientName = rina.Name, Phone = rina.Phone, Complaint = "Batuk dan tenggorokan sakit",
            Number = number, Code = Ticket.FormatCode(s.Doctor.Prefix, number), Position = QueueRules.InitialPosition(number),
            Source = TicketSource.Online, Status = TicketStatus.Booked, CreatedAt = taken,
        };
        if (s.Quota <= BookingRules.Taken(s.Tickets)) s.Quota++;
        s.Tickets.Add(ticket);
        if (clinic.StartOf(s) <= now) ticket.CheckIn(taken > now.AddMinutes(-15) ? taken : now.AddMinutes(-15), ticket.Position);
    }

    private T Pick<T>(T[] items) => items[_rng.Next(items.Length)];

    private enum Outcome { Attends, Cancels, NoShow, MissesCall }

    private sealed record Plan(User? Patient, bool Online, DateTimeOffset BookedAt, DateTimeOffset ArriveAt, Outcome Outcome)
    {
        public Ticket? Ticket { get; set; }
    }
}
