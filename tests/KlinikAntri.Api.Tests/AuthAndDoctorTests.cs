using System.Net;
using System.Net.Http.Json;
using KlinikAntri.Application;

namespace KlinikAntri.Api.Tests;

[Collection("api")]
public class AuthTests(ApiFactory api)
{
    [Fact]
    public async Task Register_then_sign_in_and_read_profile()
    {
        api.SetTime(ApiFactory.Monday0730);
        var res = await api.Client().Post("/api/auth/register",
            new { name = "Siti Aminah", email = "Siti.Aminah@Test.local", phone = "0812-3456-7890", password = "rahasia123" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var auth = await res.Read<AuthResponse>();
        Assert.Equal("siti.aminah@test.local", auth.User.Email); // stored lower-case
        Assert.Equal("081234567890", auth.User.Phone);           // normalised

        var login = await api.LoginAsync("SITI.AMINAH@test.local", "rahasia123");
        var me = await api.Client(login.Token).GetFromJsonAsync<UserDto>("/api/auth/me", Json.Options);
        Assert.Equal("Siti Aminah", me!.Name);
    }

    [Fact]
    public async Task Register_reports_every_invalid_field_at_once()
    {
        var res = await api.Client().Post("/api/auth/register", new { name = "S", email = "bukan-email", phone = "12", password = "pendek" });
        Assert.Equal("validation", await res.Error(HttpStatusCode.UnprocessableEntity));
        var fields = await res.Fields();
        Assert.Equal(["email", "name", "password", "phone"], fields.Keys.Order());
    }

    [Fact]
    public async Task Duplicate_email_is_refused()
    {
        var (_, user) = await api.NewPatientAsync();
        var res = await api.Client().Post("/api/auth/register", new { name = "Lain", email = user.Email, phone = "081299990000", password = "rahasia123" });
        Assert.Equal("email_taken", await res.Error(HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task Wrong_password_and_unknown_email_get_the_same_answer()
    {
        var (_, user) = await api.NewPatientAsync();
        var wrong = await api.Client().Post("/api/auth/login", new { email = user.Email, password = "salah12345" });
        var unknown = await api.Client().Post("/api/auth/login", new { email = "tidak.ada@test.local", password = "salah12345" });
        Assert.Equal("invalid_credentials", await wrong.Error(HttpStatusCode.Unauthorized));
        Assert.Equal("invalid_credentials", await unknown.Error(HttpStatusCode.Unauthorized));
    }

    [Fact]
    public async Task Protected_endpoints_answer_401_with_the_error_body()
    {
        var res = await api.Client().GetAsync("/api/tickets/mine");
        Assert.Equal("unauthorized", await res.Error(HttpStatusCode.Unauthorized));
    }

    [Fact]
    public async Task Tokens_expire_after_seven_days()
    {
        api.SetTime(ApiFactory.Monday0730);
        var (token, _) = await api.NewPatientAsync();
        api.SetTime(ApiFactory.Monday0730.AddDays(7).AddMinutes(2));
        var res = await api.Client(token).GetAsync("/api/auth/me");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        api.SetTime(ApiFactory.Monday0730);
    }

    [Fact]
    public async Task Patients_cannot_open_staff_endpoints()
    {
        var (token, _) = await api.NewPatientAsync();
        var res = await api.Client(token).GetAsync("/api/reports/summary?from=2027-01-01&to=2027-01-07");
        Assert.Equal("forbidden", await res.Error(HttpStatusCode.Forbidden));
    }
}

/// <summary>Separate server with a tiny limit, so the other tests are not throttled.</summary>
[Collection("api")]
public class RateLimitTests : IAsyncLifetime
{
    private readonly ApiFactory _api = new() { AuthLimit = 3, ResetDatabase = false };

    public Task InitializeAsync() => _api.InitializeAsync();
    public Task DisposeAsync() => ((IAsyncLifetime)_api).DisposeAsync();

    [Fact]
    public async Task Sign_in_attempts_are_limited_per_minute()
    {
        // The fixture already used one attempt to sign in the receptionist.
        var client = _api.Client();
        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 4; i++)
            codes.Add((await client.Post("/api/auth/login", new { email = "x@test.local", password = "salah12345" })).StatusCode);

        Assert.Equal([HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests], codes);
        var res = await client.Post("/api/auth/login", new { email = "x@test.local", password = "salah12345" });
        Assert.Equal("too_many_requests", await res.Error(HttpStatusCode.TooManyRequests));
    }
}

[Collection("api")]
public class DoctorTests(ApiFactory api)
{
    [Fact]
    public async Task New_schedule_creates_sessions_for_the_booking_window()
    {
        api.SetTime(ApiFactory.Monday0730);
        var d = await api.NewDoctorAsync(quota: 15);
        var sessions = await api.Client().GetFromJsonAsync<List<SessionDto>>($"/api/sessions?doctor_id={d.Doctor.Id}&days=14", Json.Options);

        // Every day for the next 7 days (today included), nothing beyond.
        Assert.Equal(7, sessions!.Count);
        Assert.All(sessions, s => Assert.Equal(15, s.Remaining));
        Assert.Equal(new DateOnly(2027, 1, 4), sessions[0].Date);
    }

    [Fact]
    public async Task Overlapping_schedules_on_the_same_day_are_refused()
    {
        var d = await api.NewDoctorAsync(start: "08:00", end: "12:00");
        var res = await api.Client(api.ReceptionistToken).Post($"/api/doctors/{d.Doctor.Id}/schedules",
            new { day = "monday", start = "11:00", end = "14:00", quota = 10 });
        Assert.Equal("validation", await res.Error(HttpStatusCode.UnprocessableEntity));
        Assert.Contains("Bentrok", (await res.Fields())["start"]);
    }

    private static TestDoctor? _scheduleDoctor;

    [Theory]
    [InlineData("05:30", "07:00", 10, "start")]
    [InlineData("20:00", "23:00", 10, "end")] // the field that is wrong, so the form marks the right input
    [InlineData("15:00", "14:00", 10, "end")]
    [InlineData("13:00", "15:00", 0, "quota")]
    [InlineData("13:00", "15:00", 101, "quota")]
    public async Task Schedule_hours_and_quota_are_checked(string start, string end, int quota, string field)
    {
        // Every case is refused, so one doctor serves them all (ticket letters are limited to A-Z).
        var d = _scheduleDoctor ??= await api.NewDoctorAsync(start: "08:00", end: "12:00");
        var res = await api.Client(api.ReceptionistToken).Post($"/api/doctors/{d.Doctor.Id}/schedules",
            new { day = "monday", start, end, quota });
        Assert.Equal("validation", await res.Error(HttpStatusCode.UnprocessableEntity));
        Assert.Equal([field], (await res.Fields()).Keys);
    }

    [Fact]
    public async Task Two_active_doctors_cannot_share_a_ticket_letter()
    {
        var d = await api.NewDoctorAsync();
        var res = await api.Client(api.ReceptionistToken).Post("/api/doctors",
            new { name = "dr. Kembar", specialty = "Poli Umum", room = "Ruang 9", prefix = d.Doctor.Prefix, avg_service_minutes = 10, active = true });
        Assert.Contains("sudah dipakai", (await res.Fields())["prefix"]);
    }

    [Fact]
    public async Task Changing_hours_moves_only_sessions_nobody_booked()
    {
        api.SetTime(ApiFactory.Monday0730);
        var d = await api.NewDoctorAsync(start: "08:00", end: "12:00");
        var tomorrow = await api.SessionAsync(d, 1);
        var (patient, _) = await api.NewPatientAsync();
        (await api.Client(patient).Post("/api/tickets", new { session_id = tomorrow.Id })).EnsureSuccessStatusCode();

        var schedules = (await api.Client().GetFromJsonAsync<List<DoctorDto>>("/api/doctors", Json.Options))!
            .Single(x => x.Id == d.Doctor.Id).Schedules;
        var tuesday = schedules.Single(s => s.Day == DayOfWeek.Tuesday);
        var wednesday = schedules.Single(s => s.Day == DayOfWeek.Wednesday);
        var desk = api.Client(api.ReceptionistToken);
        (await desk.PutAsJsonAsync($"/api/doctors/{d.Doctor.Id}/schedules/{tuesday.Id}", new { day = "tuesday", start = "13:00", end = "16:00", quota = 20 }, Json.Options)).EnsureSuccessStatusCode();
        (await desk.PutAsJsonAsync($"/api/doctors/{d.Doctor.Id}/schedules/{wednesday.Id}", new { day = "wednesday", start = "13:00", end = "16:00", quota = 20 }, Json.Options)).EnsureSuccessStatusCode();

        var booked = await api.SessionAsync(d, 1); // Tuesday: has a patient, keeps 08:00
        var empty = await api.SessionAsync(d, 2);  // Wednesday: nobody yet, moves to 13:00
        Assert.Equal(new TimeOnly(8, 0), booked.Start);
        Assert.Equal(new TimeOnly(13, 0), empty.Start);
    }
}

