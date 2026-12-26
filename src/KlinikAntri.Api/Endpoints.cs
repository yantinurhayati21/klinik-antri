using KlinikAntri.Application;
using Microsoft.AspNetCore.Mvc;

namespace KlinikAntri.Api;

public static class Endpoints
{
    public static void MapApi(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        var auth = api.MapGroup("/auth").WithTags("Auth");
        auth.MapPost("/register", (RegisterInput input, AuthService s, CancellationToken ct) => s.RegisterAsync(input, ct))
            .RequireRateLimiting("auth");
        auth.MapPost("/login", (LoginInput input, AuthService s, CancellationToken ct) => s.LoginAsync(input, ct))
            .RequireRateLimiting("auth");
        auth.MapGet("/me", (HttpContext h, AuthService s, CancellationToken ct) => s.MeAsync(h.User.Current().Id, ct))
            .RequireAuthorization();

        // Doctors and their weekly schedules.
        var doctors = api.MapGroup("/doctors").WithTags("Doctors");
        doctors.MapGet("/", ([FromQuery] bool? all, HttpContext h, DoctorService s, CancellationToken ct) =>
            s.ListAsync(all == true && h.User.IsInRole(Roles.Receptionist), ct));
        var manage = doctors.MapGroup("/").RequireAuthorization(Policies.Receptionist);
        manage.MapPost("/", async (DoctorInput input, DoctorService s, CancellationToken ct) =>
            Results.Created((string?)null, await s.CreateAsync(input, ct)));
        manage.MapPut("/{id:int}", (int id, DoctorInput input, DoctorService s, CancellationToken ct) => s.UpdateAsync(id, input, ct));
        manage.MapPost("/{id:int}/schedules", async (int id, ScheduleInput input, DoctorService s, CancellationToken ct) =>
            Results.Created((string?)null, await s.AddScheduleAsync(id, input, ct)));
        manage.MapPut("/{id:int}/schedules/{scheduleId:int}", (int id, int scheduleId, ScheduleInput input, DoctorService s, CancellationToken ct) =>
            s.UpdateScheduleAsync(id, scheduleId, input, ct));
        manage.MapDelete("/{id:int}/schedules/{scheduleId:int}", async (int id, int scheduleId, DoctorService s, CancellationToken ct) =>
        {
            await s.DeleteScheduleAsync(id, scheduleId, ct);
            return Results.NoContent();
        });

        // Sessions: public list for booking; board and actions for staff.
        var sessions = api.MapGroup("/sessions").WithTags("Sessions");
        sessions.MapGet("/", ([FromQuery] DateOnly? from, [FromQuery] int? days, [FromQuery(Name = "doctor_id")] int? doctorId, QueryService q, CancellationToken ct) =>
            q.SessionsAsync(from, days ?? 7, doctorId, ct));
        sessions.MapGet("/{id:int}/board", (int id, HttpContext h, QueryService q, CancellationToken ct) => q.BoardAsync(h.User.Current(), id, ct))
            .RequireAuthorization(Policies.Staff);
        sessions.MapPost("/{id:int}/walk-in", async (int id, WalkInInput input, HttpContext h, QueueService s, CancellationToken ct) =>
                Results.Created((string?)null, await s.WalkInAsync(h.User.Current(), id, input, ct)))
            .RequireAuthorization(Policies.Receptionist);
        sessions.MapPost("/{id:int}/call-next", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.CallNextAsync(h.User.Current(), id, ct))
            .RequireAuthorization(Policies.Staff);

        api.MapGet("/display", (QueryService q, CancellationToken ct) => q.DisplayAsync(ct)).WithTags("Display");

        // Tickets.
        var tickets = api.MapGroup("/tickets").WithTags("Tickets").RequireAuthorization();
        tickets.MapPost("/", async (BookInput input, HttpContext h, QueueService s, CancellationToken ct) =>
            Results.Created((string?)null, await s.BookAsync(h.User.Current(), input, ct)));
        tickets.MapGet("/mine", ([FromQuery] string? scope, HttpContext h, QueryService q, CancellationToken ct) =>
            q.MyTicketsAsync(h.User.Current(), scope != "past", ct));
        tickets.MapGet("/{id:int}", (int id, HttpContext h, QueryService q, CancellationToken ct) => q.TicketAsync(h.User.Current(), id, ct));
        tickets.MapPost("/{id:int}/cancel", (int id, CancelInput input, HttpContext h, QueueService s, CancellationToken ct) =>
            s.CancelAsync(h.User.Current(), id, input, ct));
        tickets.MapPost("/{id:int}/check-in", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.CheckInAsync(h.User.Current(), id, ct));
        tickets.MapPost("/{id:int}/requeue", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.RequeueAsync(h.User.Current(), id, ct));
        tickets.MapPost("/{id:int}/recall", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.RecallAsync(h.User.Current(), id, ct));
        tickets.MapPost("/{id:int}/start", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.StartAsync(h.User.Current(), id, ct));
        tickets.MapPost("/{id:int}/finish", (int id, FinishInput input, HttpContext h, QueueService s, CancellationToken ct) =>
            s.FinishAsync(h.User.Current(), id, input, ct));
        tickets.MapPost("/{id:int}/skip", (int id, HttpContext h, QueueService s, CancellationToken ct) => s.SkipAsync(h.User.Current(), id, ct));

        api.MapGet("/reports/summary", ([FromQuery] DateOnly from, [FromQuery] DateOnly to, [FromQuery(Name = "doctor_id")] int? doctorId,
                ReportService r, CancellationToken ct) => r.SummaryAsync(from, to, doctorId, ct))
            .WithTags("Reports")
            .RequireAuthorization(Policies.Receptionist);
    }
}

