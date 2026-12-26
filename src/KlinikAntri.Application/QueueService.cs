using KlinikAntri.Domain;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

/// <summary>
/// Every change to a queue: booking, walk-in, check-in, calling and finishing.
/// Each one runs in a transaction that first locks the session row, so two
/// requests for the same session never interleave.
/// </summary>
public class QueueService(IAppDb db, ClinicTime clinic, TimeProvider clock, IQueueNotifier notifier, QueryService queries)
{
    private static readonly TicketStatus[] ActiveStatuses = [TicketStatus.Booked, TicketStatus.Waiting, TicketStatus.Called, TicketStatus.Serving];

    public async Task<TicketDto> BookAsync(CurrentUser user, BookInput input, CancellationToken ct)
    {
        if (!user.IsPatient)
            throw AppException.Forbidden("Antrean online hanya untuk akun pasien. Petugas mendaftarkan pasien lewat menu walk-in.");
        new Check().Text("complaint", input.Complaint, 0, 300, "Keluhan").ThrowIfInvalid();
        var patient = await db.Users.FindAsync([user.Id], ct) ?? throw AppException.Forbidden();

        return await InSessionAsync(input.SessionId, lockPatient: user.Id, ct: ct, action: async (session, now) =>
        {
            if (!session.Doctor.Active || !BookingRules.OnlineOpen(session, clinic, now))
                throw AppException.Conflict("booking_closed", "Pendaftaran online untuk sesi ini sudah ditutup. Silakan daftar langsung di resepsionis.");
            if (session.Tickets.Any(t => t.PatientId == user.Id && t.Status.IsActive()))
                throw AppException.Conflict("already_booked", "Kamu sudah punya antrean di sesi ini.");

            var today = clinic.Today(now);
            var active = await db.Tickets.CountAsync(t => t.PatientId == user.Id && t.Session.Date >= today && ActiveStatuses.Contains(t.Status), ct);
            if (active >= BookingRules.MaxActivePerPatient)
                throw AppException.Conflict("too_many_tickets", $"Kamu sudah punya {BookingRules.MaxActivePerPatient} antrean aktif. Batalkan salah satu dulu.");

            return Issue(session, now, TicketSource.Online, patient.Name, patient.Phone, input.Complaint, patient.Id);
        });
    }

    public async Task<TicketDto> WalkInAsync(CurrentUser user, int sessionId, WalkInInput input, CancellationToken ct)
    {
        if (!user.IsReceptionist) throw AppException.Forbidden();
        new Check()
            .Text("patient_name", input.PatientName, 2, 80, "Nama pasien")
            .Phone("phone", input.Phone, required: false)
            .Text("complaint", input.Complaint, 0, 300, "Keluhan")
            .ThrowIfInvalid();

        return await InSessionAsync(sessionId, ct: ct, action: (session, now) =>
        {
            if (!BookingRules.DeskOpen(session, clinic, now))
                throw AppException.Conflict("desk_closed", "Pendaftaran untuk sesi ini belum dibuka atau sudah ditutup.");
            var ticket = Issue(session, now, TicketSource.WalkIn, input.PatientName!.Trim(), Check.NormalizePhone(input.Phone), input.Complaint, null);
            // Walk-ins are at the clinic already: straight into the waiting line.
            ticket.CheckIn(now, ticket.Position);
            return Task.FromResult(ticket);
        });
    }

    public Task<TicketDto> CheckInAsync(CurrentUser user, int ticketId, CancellationToken ct)
    {
        if (!user.IsReceptionist) throw AppException.Forbidden();
        return OnTicketAsync(ticketId, ct, (ticket, session, now) =>
        {
            if (!BookingRules.DeskOpen(session, clinic, now))
                throw AppException.Conflict("desk_closed", "Check-in dibuka 60 menit sebelum sesi dimulai sampai sesi selesai.");
            ticket.CheckIn(now, QueueRules.CheckInPosition(ticket, session.Tickets));
        });
    }

    /// <summary>
    /// Calls the next checked-in patient. Refused while a patient is still in the
    /// room, so a double click (or the doctor and the desk pressing at the same
    /// time) cannot call two patients and leave one of them unseen.
    /// </summary>
    public async Task<TicketDto> CallNextAsync(CurrentUser user, int sessionId, CancellationToken ct)
    {
        Ticket? called = null;
        var dto = await InSessionAsync(sessionId, ct: ct, action: (session, now) =>
        {
            if (!user.CanRun(session)) throw AppException.Forbidden();
            if (!BookingRules.CallingOpen(session, clinic, now))
                throw AppException.Conflict("calling_closed", "Pemanggilan hanya bisa di hari sesi berlangsung.");
            var inRoom = QueueRules.InRoom(session.Tickets);
            if (inRoom != null)
                throw AppException.Conflict("patient_in_room", $"{inRoom.Code} masih {inRoom.Status.Label()}. Selesaikan atau lewati dulu.");
            called = QueueRules.NextToCall(session.Tickets)
                     ?? throw AppException.Conflict("queue_empty", "Belum ada pasien yang menunggu. Pasien harus check-in dulu di resepsionis.");
            called.Call(now);
            return Task.FromResult(called);
        });
        await AnnounceAsync(called!);
        return dto;
    }

    public async Task<TicketDto> RecallAsync(CurrentUser user, int ticketId, CancellationToken ct)
    {
        Ticket? ticket = null;
        var dto = await OnTicketAsync(ticketId, ct, (t, session, _) =>
        {
            if (!user.CanRun(session)) throw AppException.Forbidden();
            t.Recall();
            ticket = t;
        });
        await AnnounceAsync(ticket!);
        return dto;
    }

    public Task<TicketDto> StartAsync(CurrentUser user, int ticketId, CancellationToken ct) =>
        OnTicketAsync(ticketId, ct, (t, session, now) =>
        {
            if (!user.CanRun(session)) throw AppException.Forbidden();
            t.StartServing(now);
        });

    public Task<TicketDto> FinishAsync(CurrentUser user, int ticketId, FinishInput input, CancellationToken ct)
    {
        new Check().Text("notes", input.Notes, 0, 500, "Catatan").ThrowIfInvalid();
        return OnTicketAsync(ticketId, ct, (t, session, now) =>
        {
            if (!user.CanRun(session)) throw AppException.Forbidden();
            t.Finish(now, input.Notes?.Trim() ?? "");
        });
    }

    public Task<TicketDto> SkipAsync(CurrentUser user, int ticketId, CancellationToken ct) =>
        OnTicketAsync(ticketId, ct, (t, session, _) =>
        {
            if (!user.CanRun(session)) throw AppException.Forbidden();
            t.Skip();
        });

    /// <summary>A skipped patient came back to the desk.</summary>
    public Task<TicketDto> RequeueAsync(CurrentUser user, int ticketId, CancellationToken ct)
    {
        if (!user.IsReceptionist) throw AppException.Forbidden();
        return OnTicketAsync(ticketId, ct, (t, session, now) =>
        {
            if (!BookingRules.CallingOpen(session, clinic, now))
                throw AppException.Conflict("calling_closed", "Sesi ini sudah ditutup.");
            t.Requeue(QueueRules.ReturnPosition(session.Tickets, t.Id));
        });
    }

    public Task<TicketDto> CancelAsync(CurrentUser user, int ticketId, CancelInput input, CancellationToken ct)
    {
        var reason = input.Reason?.Trim() ?? "";
        if (user.IsReceptionist)
            new Check().Text("reason", reason, 3, 200, "Alasan").ThrowIfInvalid();
        else
            new Check().Text("reason", reason, 0, 200, "Alasan").ThrowIfInvalid();

        return OnTicketAsync(ticketId, ct, (t, _, now) =>
        {
            var own = user.IsPatient && t.PatientId == user.Id;
            if (!own && !user.IsReceptionist) throw AppException.NotFound("Antrean tidak ditemukan.");
            t.Cancel(now, reason.Length > 0 ? reason : "Dibatalkan oleh pasien");
        });
    }

    private Ticket Issue(Session session, DateTimeOffset now, TicketSource source, string name, string phone, string? complaint, int? patientId)
    {
        if (BookingRules.Taken(session.Tickets) >= session.Quota)
            throw AppException.Conflict("session_full", "Kuota sesi ini sudah penuh. Pilih sesi atau dokter lain.");
        var number = ++session.LastNumber;
        var ticket = new Ticket
        {
            Session = session,
            PatientId = patientId,
            PatientName = name,
            Phone = phone,
            Complaint = complaint?.Trim() ?? "",
            Number = number,
            Code = Ticket.FormatCode(session.Doctor.Prefix, number),
            Position = QueueRules.InitialPosition(number),
            Source = source,
            Status = TicketStatus.Booked,
            CreatedAt = now,
        };
        session.Tickets.Add(ticket);
        return ticket;
    }

    private async Task<TicketDto> OnTicketAsync(int ticketId, CancellationToken ct, Action<Ticket, Session, DateTimeOffset> change)
    {
        var sessionId = await db.Tickets.Where(t => t.Id == ticketId).Select(t => (int?)t.SessionId).FirstOrDefaultAsync(ct)
                        ?? throw AppException.NotFound("Antrean tidak ditemukan.");
        return await InSessionAsync(sessionId, ct: ct, action: (session, now) =>
        {
            var ticket = session.Tickets.First(t => t.Id == ticketId);
            change(ticket, session, now);
            return Task.FromResult(ticket);
        });
    }

    private async Task<TicketDto> InSessionAsync(int sessionId, Func<Session, DateTimeOffset, Task<Ticket>> action, CancellationToken ct, int? lockPatient = null)
    {
        Session session;
        Ticket ticket;
        DateTimeOffset now;
        await using (var tx = await db.BeginTransactionAsync(ct))
        {
            // Lock order is always patient, then session (never the other way round),
            // so two transactions can never wait on each other.
            if (lockPatient is { } patientId) await db.LockPatientAsync(patientId, ct);
            await db.LockSessionAsync(sessionId, ct);
            session = await db.Sessions.Include(s => s.Doctor).Include(s => s.Tickets)
                          .FirstOrDefaultAsync(s => s.Id == sessionId, ct)
                      ?? throw AppException.NotFound("Sesi tidak ditemukan.");
            now = clock.GetUtcNow();
            try
            {
                ticket = await action(session, now);
            }
            catch (DomainException e)
            {
                throw AppException.Conflict(e.Code, e.Message);
            }
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        await notifier.QueueChangedAsync(session.Date, session.Id);
        return queries.ToTicketDto(ticket, session, now);
    }

    private Task AnnounceAsync(Ticket t) =>
        notifier.TicketCalledAsync(t.Session.Date,
            new CallAnnouncement(t.SessionId, t.Id, t.Code, t.Session.Doctor.Room, t.Session.Doctor.Name, t.CallCount));
}


