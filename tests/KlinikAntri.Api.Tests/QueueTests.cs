using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;

namespace KlinikAntri.Api.Tests;

[Collection("api")]
public class BookingTests(ApiFactory api)
{
    private static readonly DateTimeOffset Monday = ApiFactory.Monday0730;

    [Fact]
    public async Task Patient_books_and_gets_a_number_place_and_estimate()
    {
        api.SetTime(Monday.AddHours(-12)); // Sunday evening
        var d = await api.NewDoctorAsync(minutes: 10);
        var session = await api.SessionAsync(d, 1); // Monday 08:00
        var (first, _) = await api.NewPatientAsync();
        var (second, _) = await api.NewPatientAsync();

        var a = await (await api.Client(first).Post("/api/tickets", new { session_id = session.Id, complaint = "Demam" })).Read<TicketDto>();
        var b = await (await api.Client(second).Post("/api/tickets", new { session_id = session.Id })).Read<TicketDto>();

        Assert.Equal($"{d.Doctor.Prefix}-001", a.Code);
        Assert.Equal(TicketStatus.Booked, a.Status);
        Assert.Equal(1, b.Ahead);
        // One patient ahead at 10 minutes each: called around 08:10.
        Assert.Equal(new DateTimeOffset(2027, 1, 4, 8, 10, 0, TimeSpan.FromHours(7)), b.EstimatedCallAt);
    }

    [Fact]
    public async Task One_ticket_per_patient_per_session()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var s = await api.SessionAsync(d);
        var (p, _) = await api.NewPatientAsync();
        (await api.Client(p).Post("/api/tickets", new { session_id = s.Id })).EnsureSuccessStatusCode();
        var again = await api.Client(p).Post("/api/tickets", new { session_id = s.Id });
        Assert.Equal("already_booked", await again.Error(HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task A_patient_holds_at_most_three_active_tickets()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var (p, _) = await api.NewPatientAsync();
        for (var day = 0; day < 3; day++)
            (await api.Client(p).Post("/api/tickets", new { session_id = (await api.SessionAsync(d, day)).Id })).EnsureSuccessStatusCode();
        var fourth = await api.Client(p).Post("/api/tickets", new { session_id = (await api.SessionAsync(d, 3)).Id });
        Assert.Equal("too_many_tickets", await fourth.Error(HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task Online_booking_closes_30_minutes_before_the_session_ends()
    {
        var d = await api.NewDoctorAsync(start: "08:00", end: "12:00");
        api.SetTime(Monday);
        var s = await api.SessionAsync(d);
        var (p, _) = await api.NewPatientAsync();
        api.SetTime(new DateTimeOffset(2027, 1, 4, 11, 30, 0, TimeSpan.FromHours(7)));
        var res = await api.Client(p).Post("/api/tickets", new { session_id = s.Id });
        Assert.Equal("booking_closed", await res.Error(HttpStatusCode.Conflict));
        api.SetTime(Monday);
    }

    [Fact]
    public async Task Staff_register_patients_as_walk_ins_not_online()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var s = await api.SessionAsync(d);
        var res = await api.Client(d.Token).Post("/api/tickets", new { session_id = s.Id });
        Assert.Equal("forbidden", await res.Error(HttpStatusCode.Forbidden));
    }

    /// <summary>
    /// 25 patients press "Ambil antrean" at the same moment for a session with 10
    /// places. Exactly 10 get a number, the numbers are 1-10 with no gaps or
    /// duplicates, and everyone else is told the session is full.
    /// </summary>
    [Fact]
    public async Task Simultaneous_bookings_never_exceed_the_quota_or_repeat_a_number()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync(quota: 10);
        var s = await api.SessionAsync(d);
        var patients = new List<string>();
        for (var i = 0; i < 25; i++) patients.Add((await api.NewPatientAsync()).Token);

        using var go = new ManualResetEventSlim();
        var tasks = patients.Select(token => Task.Run(async () =>
        {
            var client = api.Client(token);
            go.Wait();
            return await client.Post("/api/tickets", new { session_id = s.Id });
        })).ToList();
        go.Set();
        var results = await Task.WhenAll(tasks);

        var ok = results.Where(r => r.StatusCode == HttpStatusCode.Created).ToList();
        Assert.Equal(10, ok.Count);
        Assert.All(results.Except(ok), r => Assert.Equal(HttpStatusCode.Conflict, r.StatusCode));
        foreach (var r in results.Except(ok)) Assert.Equal("session_full", await r.Error(HttpStatusCode.Conflict));

        var numbers = new List<int>();
        foreach (var r in ok) numbers.Add((await r.Read<TicketDto>()).Number);
        Assert.Equal(Enumerable.Range(1, 10), numbers.Order());
        Assert.Equal(0, (await api.SessionAsync(d)).Remaining);
    }

    /// <summary>The same patient fires five bookings into five sessions at once: only three may succeed.</summary>
    [Fact]
    public async Task Simultaneous_bookings_by_one_patient_respect_the_three_ticket_limit()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var (p, _) = await api.NewPatientAsync();
        var sessions = new List<SessionDto>();
        for (var day = 0; day < 5; day++) sessions.Add(await api.SessionAsync(d, day));

        using var go = new ManualResetEventSlim();
        var tasks = sessions.Select(s => Task.Run(async () =>
        {
            var client = api.Client(p);
            go.Wait();
            return await client.Post("/api/tickets", new { session_id = s.Id });
        })).ToList();
        go.Set();
        var results = await Task.WhenAll(tasks);

        Assert.Equal(3, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(2, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task Patients_cancel_their_own_ticket_and_free_the_place()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync(quota: 1);
        var s = await api.SessionAsync(d);
        var (owner, _) = await api.NewPatientAsync();
        var (other, _) = await api.NewPatientAsync();
        var t = await (await api.Client(owner).Post("/api/tickets", new { session_id = s.Id })).Read<TicketDto>();

        var notMine = await api.Client(other).Post($"/api/tickets/{t.Id}/cancel", new { reason = "" });
        Assert.Equal(HttpStatusCode.NotFound, notMine.StatusCode);

        var cancelled = await (await api.Client(owner).Post($"/api/tickets/{t.Id}/cancel", new { reason = "Sudah sembuh" })).Read<TicketDto>();
        Assert.Equal(TicketStatus.Cancelled, cancelled.Status);

        // The place is free again, and the next number is 2 (numbers are never reused).
        var next = await (await api.Client(other).Post("/api/tickets", new { session_id = s.Id })).Read<TicketDto>();
        Assert.Equal(2, next.Number);
    }

    [Fact]
    public async Task Someone_elses_ticket_is_not_found()
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var s = await api.SessionAsync(d);
        var (owner, _) = await api.NewPatientAsync();
        var (other, _) = await api.NewPatientAsync();
        var t = await (await api.Client(owner).Post("/api/tickets", new { session_id = s.Id })).Read<TicketDto>();
        Assert.Equal(HttpStatusCode.NotFound, (await api.Client(other).GetAsync($"/api/tickets/{t.Id}")).StatusCode);
    }
}

[Collection("api")]
public class CallingTests(ApiFactory api)
{
    private static readonly DateTimeOffset Monday = ApiFactory.Monday0730;
    private static DateTimeOffset At(int hour, int minute = 0) => new(2027, 1, 4, hour, minute, 0, TimeSpan.FromHours(7));

    private async Task<(TestDoctor Doctor, SessionDto Session, List<TicketDto> Tickets)> QueueAsync(int patients, bool checkIn = true)
    {
        api.SetTime(Monday);
        var d = await api.NewDoctorAsync();
        var s = await api.SessionAsync(d);
        var tickets = new List<TicketDto>();
        for (var i = 0; i < patients; i++)
        {
            var (p, _) = await api.NewPatientAsync();
            var t = await (await api.Client(p).Post("/api/tickets", new { session_id = s.Id })).Read<TicketDto>();
            if (checkIn) t = await (await api.Client(api.ReceptionistToken).Post($"/api/tickets/{t.Id}/check-in")).Read<TicketDto>();
            tickets.Add(t);
        }
        return (d, s, tickets);
    }

    [Fact]
    public async Task Full_visit_from_check_in_to_done()
    {
        var (d, s, tickets) = await QueueAsync(2);
        var doctor = api.Client(d.Token);
        api.SetTime(At(8, 2));

        var called = await (await doctor.Post($"/api/sessions/{s.Id}/call-next")).Read<TicketDto>();
        Assert.Equal(tickets[0].Id, called.Id);
        Assert.Equal(TicketStatus.Called, called.Status);

        var display = await api.Client().GetFromJsonAsync<DisplayDto>("/api/display", Json.Options);
        var screen = display!.Sessions.Single(x => x.Id == s.Id);
        Assert.Equal(called.Code, screen.Current!.Code);
        Assert.Equal([tickets[1].Code], screen.Next);

        await doctor.Post($"/api/tickets/{called.Id}/start");
        api.SetTime(At(8, 14));
        var done = await (await doctor.Post($"/api/tickets/{called.Id}/finish", new { notes = "Istirahat 3 hari" })).Read<TicketDto>();
        Assert.Equal(TicketStatus.Done, done.Status);

        var board = await doctor.GetFromJsonAsync<SessionBoard>($"/api/sessions/{s.Id}/board", Json.Options);
        Assert.Null(board!.InRoom);
        Assert.Equal(1, board.Counts.Done);
        Assert.Equal(1, board.Counts.Waiting);
    }

    [Fact]
    public async Task Patients_must_check_in_before_they_can_be_called()
    {
        var (d, s, _) = await QueueAsync(1, checkIn: false);
        api.SetTime(At(8));
        var res = await api.Client(d.Token).Post($"/api/sessions/{s.Id}/call-next");
        Assert.Equal("queue_empty", await res.Error(HttpStatusCode.Conflict));
    }

    /// <summary>
    /// The doctor double-clicks "Panggil berikutnya" (or the desk presses it at
    /// the same time). Only one patient may be called; the other press is told
    /// someone is still in the room, so no patient is called and then forgotten.
    /// </summary>
    [Fact]
    public async Task Double_click_on_call_next_calls_one_patient()
    {
        var (d, s, _) = await QueueAsync(3);
        api.SetTime(At(8));

        using var go = new ManualResetEventSlim();
        // Several presses at once from the doctor and the desk.
        var presses = Enumerable.Range(0, 8).Select(i => i % 2 == 0 ? d.Token : api.ReceptionistToken).Select(token => Task.Run(async () =>
        {
            var client = api.Client(token);
            go.Wait();
            return await client.Post($"/api/sessions/{s.Id}/call-next");
        })).ToList();
        go.Set();
        var results = await Task.WhenAll(presses);

        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        foreach (var r in results.Where(r => r.StatusCode != HttpStatusCode.OK))
            Assert.Equal("patient_in_room", await r.Error(HttpStatusCode.Conflict));

        var board = await api.Client(d.Token).GetFromJsonAsync<SessionBoard>($"/api/sessions/{s.Id}/board", Json.Options);
        Assert.Single(board!.Tickets, t => t.Status == TicketStatus.Called);
        Assert.Equal(2, board.Counts.Waiting);
    }

    [Fact]
    public async Task Skipped_patient_who_returns_goes_after_the_next_two()
    {
        var (d, s, t) = await QueueAsync(5);
        var doctor = api.Client(d.Token);
        api.SetTime(At(8));

        var first = await (await doctor.Post($"/api/sessions/{s.Id}/call-next")).Read<TicketDto>();
        await doctor.Post($"/api/tickets/{first.Id}/recall");
        var skipped = await (await doctor.Post($"/api/tickets/{first.Id}/skip")).Read<TicketDto>();
        Assert.Equal(TicketStatus.Skipped, skipped.Status);
        Assert.Equal(2, skipped.CallCount);

        await api.Client(api.ReceptionistToken).Post($"/api/tickets/{first.Id}/requeue");
        var board = await doctor.GetFromJsonAsync<SessionBoard>($"/api/sessions/{s.Id}/board", Json.Options);
        var waiting = board!.Tickets.Where(x => x.Status == TicketStatus.Waiting).Select(x => x.Number);
        Assert.Equal([2, 3, 1, 4, 5], waiting);
    }

    [Fact]
    public async Task Doctors_run_only_their_own_sessions()
    {
        var (_, s, _) = await QueueAsync(1);
        var otherDoctor = await api.NewDoctorAsync();
        api.SetTime(At(8));
        var res = await api.Client(otherDoctor.Token).Post($"/api/sessions/{s.Id}/call-next");
        Assert.Equal("forbidden", await res.Error(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task Walk_ins_open_an_hour_before_and_join_the_line_at_once()
    {
        api.SetTime(At(6, 30));
        var d = await api.NewDoctorAsync();
        var s = await api.SessionAsync(d);
        var desk = api.Client(api.ReceptionistToken);

        var early = await desk.Post($"/api/sessions/{s.Id}/walk-in", new { patient_name = "Pak Darmo", phone = "", complaint = "" });
        Assert.Equal("desk_closed", await early.Error(HttpStatusCode.Conflict));

        api.SetTime(At(7, 15));
        var t = await (await desk.Post($"/api/sessions/{s.Id}/walk-in", new { patient_name = "Pak Darmo", phone = "0812 1111 2222", complaint = "Pusing" })).Read<TicketDto>();
        Assert.Equal(TicketStatus.Waiting, t.Status);
        Assert.Equal(TicketSource.WalkIn, t.Source);
        Assert.Equal("081211112222", t.Phone);
    }

    [Fact]
    public async Task Ended_sessions_close_and_absent_patients_become_no_show()
    {
        var (d, s, tickets) = await QueueAsync(3, checkIn: false);
        var desk = api.Client(api.ReceptionistToken);
        api.SetTime(At(8));
        await desk.Post($"/api/tickets/{tickets[0].Id}/check-in");
        var doctor = api.Client(d.Token);
        var called = await (await doctor.Post($"/api/sessions/{s.Id}/call-next")).Read<TicketDto>();
        await doctor.Post($"/api/tickets/{called.Id}/start");
        api.SetTime(At(8, 12));
        await doctor.Post($"/api/tickets/{called.Id}/finish", new { notes = "" });

        api.SetTime(At(12, 1));
        await api.RunPlannerAsync(p => p.CloseEndedAsync());

        var board = await doctor.GetFromJsonAsync<SessionBoard>($"/api/sessions/{s.Id}/board", Json.Options);
        Assert.Equal(1, board!.Counts.Done);
        Assert.Equal(2, board.Counts.NoShow);
        Assert.False(board.CallingOpen);

        var report = await desk.GetFromJsonAsync<ReportDto>($"/api/reports/summary?from=2027-01-04&to=2027-01-04&doctor_id={d.Doctor.Id}", Json.Options);
        Assert.Equal(1, report!.Totals.Done);
        Assert.Equal(2, report.Totals.NoShow);
        Assert.Equal(12, report.Totals.AvgServiceMinutes); // started 08:00, finished 08:12
        Assert.Equal(0.6667, report.Totals.NoShowRate);
        api.SetTime(Monday);
    }

    [Fact]
    public async Task Reports_compare_only_with_a_period_the_clinic_has_data_for()
    {
        await QueueAsync(1);
        var desk = api.Client(api.ReceptionistToken);

        // Long before any session existed: no "previous period" to compare with.
        var early = await desk.GetFromJsonAsync<ReportDto>("/api/reports/summary?from=2001-03-01&to=2001-03-30", Json.Options);
        Assert.Null(early!.Previous);

        // Later than every session: the previous 30 days are fully covered.
        var later = await desk.GetFromJsonAsync<ReportDto>("/api/reports/summary?from=2031-03-01&to=2031-03-30", Json.Options);
        Assert.NotNull(later!.Previous);
    }

    [Fact]
    public async Task Screens_hear_about_calls_without_patient_names()
    {
        var (d, s, tickets) = await QueueAsync(1);
        api.SetTime(At(8));

        var calls = new ConcurrentQueue<CallAnnouncement>();
        var changes = new ConcurrentQueue<int>();
        var server = api.Server;
        await using var hub = new HubConnectionBuilder()
            .WithUrl(new Uri(server.BaseAddress, "/hubs/queue"), o =>
            {
                o.Transports = HttpTransportType.LongPolling;
                o.HttpMessageHandlerFactory = _ => server.CreateHandler();
            })
            .AddJsonProtocol(o => Json.Configure(o.PayloadSerializerOptions))
            .Build();
        hub.On<CallAnnouncement>("ticket_called", c => calls.Enqueue(c));
        hub.On<QueueChanged>("queue_changed", c => changes.Enqueue(c.SessionId));
        await hub.StartAsync();
        await hub.InvokeAsync("WatchDay", "2027-01-04");

        await api.Client(d.Token).Post($"/api/sessions/{s.Id}/call-next");

        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (calls.IsEmpty && DateTime.UtcNow < deadline) await Task.Delay(50);
        Assert.True(calls.TryDequeue(out var call), "No ticket_called event received");
        Assert.Equal(tickets[0].Code, call.Code);
        Assert.Equal(d.Doctor.Room, call.Room);
        Assert.Contains(s.Id, changes);
        // The payload type has no field for the patient's name at all.
        Assert.DoesNotContain(typeof(CallAnnouncement).GetProperties(), p => p.Name.Contains("Patient"));
    }
}


