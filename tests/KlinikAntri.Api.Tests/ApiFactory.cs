using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using KlinikAntri.Api;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using KlinikAntri.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Testcontainers.PostgreSql;

namespace KlinikAntri.Api.Tests;

/// <summary>
/// The real API on an in-memory server, against a real PostgreSQL:
/// TEST_DATABASE_URL if set (docker compose / CI service), otherwise a
/// throwaway Testcontainers instance. The clock is fake, so tests can say
/// "it is Monday 07:30" and move time forward.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string Password = "rahasia123";

    /// <summary>Monday 4 January 2027, 07:30 in Jakarta.</summary>
    public static readonly DateTimeOffset Monday0730 = new(2027, 1, 4, 7, 30, 0, TimeSpan.FromHours(7));

    private PostgreSqlContainer? _container;
    private string _connection = "";
    private int _letter;
    private int _users;

    public TestClock Clock { get; } = new(Monday0730.ToUniversalTime());
    public int AuthLimit { get; init; } = 1000;

    /// <summary>Drop and recreate the database first. Off for extra servers that share it.</summary>
    public bool ResetDatabase { get; init; } = true;
    public string ReceptionistToken { get; private set; } = "";

    public async Task InitializeAsync()
    {
        var url = Environment.GetEnvironmentVariable("TEST_DATABASE_URL");
        if (string.IsNullOrEmpty(url))
        {
            _container = new PostgreSqlBuilder("postgres:17-alpine").Build();
            await _container.StartAsync();
            _connection = _container.GetConnectionString();
        }
        else
        {
            _connection = ConnectionString.From(url);
        }

        // Fresh schema for every run (a new container is already empty); the app applies the migrations when it starts.
        var options = KlinikAntri.Infrastructure.DependencyInjection.Configure(new DbContextOptionsBuilder<AppDbContext>(), _connection).Options;
        if (ResetDatabase && _container is null)
        {
            await using var db = new AppDbContext((DbContextOptions<AppDbContext>)options);
            await db.Database.EnsureDeletedAsync();
        }
        _ = Server;
        await Services.GetRequiredService<DemoReset>().Ready; // the server listens before the database is migrated

        await using var scope = Services.CreateAsyncScope();
        var ctx = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasher<User>>();
        var desk = new User { Name = "Resepsionis Tes", Email = $"desk.{Guid.NewGuid():N}@test.local", Role = Role.Receptionist, CreatedAt = Clock.GetUtcNow() };
        desk.PasswordHash = hasher.HashPassword(desk, Password);
        ctx.Users.Add(desk);
        await ctx.SaveChangesAsync();
        ReceptionistToken = (await LoginAsync(desk.Email)).Token;
    }

    async Task IAsyncLifetime.DisposeAsync()
    {
        await base.DisposeAsync();
        if (_container != null) await _container.DisposeAsync();
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("DATABASE_URL", _connection);
        builder.UseSetting("JWT_SECRET", "integration-test-secret-0123456789abcdef");
        builder.UseSetting("SEED_DEMO", "false");
        builder.UseSetting("BACKGROUND_JOBS", "false");
        builder.UseSetting("AUTH_RATE_LIMIT", AuthLimit.ToString());
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(Clock);
        });
    }

    public void SetTime(DateTimeOffset local) => Clock.Now = local.ToUniversalTime();

    public HttpClient Client(string? token = null)
    {
        var c = CreateClient();
        if (token != null) c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return c;
    }

    public async Task<AuthResponse> LoginAsync(string email, string password = Password)
    {
        var res = await CreateClient().PostAsJsonAsync("/api/auth/login", new { email, password });
        return await res.Read<AuthResponse>();
    }

    public async Task<(string Token, UserDto User)> NewPatientAsync(string? name = null)
    {
        var n = Interlocked.Increment(ref _users);
        var res = await CreateClient().PostAsJsonAsync("/api/auth/register",
            new { name = name ?? $"Pasien {n}", email = $"pasien{n}@test.local", phone = $"0812000{n:00000}", password = Password });
        var auth = await res.Read<AuthResponse>();
        return (auth.Token, auth.User);
    }

    /// <summary>A doctor practising every day 08:00-12:00 (unless told otherwise), with a login.</summary>
    public async Task<TestDoctor> NewDoctorAsync(int quota = 20, string start = "08:00", string end = "12:00", int minutes = 10)
    {
        var letter = (char)('A' + Interlocked.Increment(ref _letter) - 1);
        var desk = Client(ReceptionistToken);
        var email = $"dokter.{char.ToLowerInvariant(letter)}@test.local";
        var doctor = await (await desk.PostAsJsonAsync("/api/doctors", new
        {
            name = $"dr. Tes {letter}", specialty = "Poli Umum", room = $"Ruang {letter}", prefix = letter.ToString(),
            avg_service_minutes = minutes, active = true, account_email = email, account_password = Password,
        })).Read<DoctorDto>();
        foreach (var day in Enum.GetValues<DayOfWeek>())
            (await desk.PostAsJsonAsync($"/api/doctors/{doctor.Id}/schedules", new { day, start, end, quota })).EnsureSuccessStatusCode();
        var token = (await LoginAsync(email)).Token;
        return new TestDoctor(doctor, token);
    }

    public async Task<SessionDto> SessionAsync(TestDoctor d, int daysFromToday = 0)
    {
        var sessions = await CreateClient().GetFromJsonAsync<List<SessionDto>>($"/api/sessions?doctor_id={d.Doctor.Id}&days=7", Json.Options);
        var today = DateOnly.FromDateTime(Clock.GetUtcNow().ToOffset(TimeSpan.FromHours(7)).DateTime);
        return sessions!.Single(s => s.Date == today.AddDays(daysFromToday));
    }

    public async Task RunPlannerAsync(Func<SessionPlanner, Task> action)
    {
        await using var scope = Services.CreateAsyncScope();
        await action(scope.ServiceProvider.GetRequiredService<SessionPlanner>());
    }
}

public record TestDoctor(DoctorDto Doctor, string Token);

/// <summary>A clock each test sets to the moment it needs, forwards or backwards.</summary>
public sealed class TestClock(DateTimeOffset start) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = start;
    public override DateTimeOffset GetUtcNow() => Now;
}

// One database for all tests, so test classes run one after another.
[CollectionDefinition("api")]
public class ApiCollection : ICollectionFixture<ApiFactory>;

public static class HttpExtensions
{
    public static async Task<T> Read<T>(this HttpResponseMessage res)
    {
        if (!res.IsSuccessStatusCode)
            throw new HttpRequestException($"{(int)res.StatusCode} {await res.Content.ReadAsStringAsync()}");
        return (await res.Content.ReadFromJsonAsync<T>(Json.Options))!;
    }

    /// <summary>Asserts the status and returns the error code from the standard error body.</summary>
    public static async Task<string> Error(this HttpResponseMessage res, HttpStatusCode status)
    {
        var body = await res.Content.ReadAsStringAsync();
        Assert.True(res.StatusCode == status, $"Expected {(int)status}, got {(int)res.StatusCode}: {body}");
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.GetProperty("error").GetProperty("code").GetString()!;
    }

    public static async Task<Dictionary<string, string>> Fields(this HttpResponseMessage res)
    {
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("error").GetProperty("fields").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetString()!);
    }

    public static Task<HttpResponseMessage> Post(this HttpClient c, string url, object? body = null) =>
        c.PostAsJsonAsync(url, body ?? new { }, Json.Options);
}





