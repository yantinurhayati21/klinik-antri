using System.Threading.RateLimiting;
using KlinikAntri.Api;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using KlinikAntri.Infrastructure;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
var config = AppConfig.From(builder.Configuration);
if (config.Port is { } port) builder.WebHost.UseUrls($"http://0.0.0.0:{port}");

var services = builder.Services;
services.AddSingleton(config);
services.TryAddSingleton(TimeProvider.System);
services.AddSingleton(ClinicTime.FromId(config.TimeZone));
services.AddSingleton(sp => new DemoReset(
    sp,
    () => sp.GetRequiredService<ClinicTime>().Today(sp.GetRequiredService<TimeProvider>().GetUtcNow()),
    async (scope, ct) =>
    {
        await scope.GetRequiredService<AppDbContext>().Database.MigrateAsync(ct);
        if (config.SeedDemo) await scope.GetRequiredService<DemoSeeder>().SeedAsync(ct);
        await scope.GetRequiredService<SessionPlanner>().PlanAsync(ct);
    },
    config.DemoResetDaily,
    sp.GetRequiredService<ILogger<DemoReset>>()));
services.AddHostedService(sp => sp.GetRequiredService<DemoReset>());
services.AddApplication();
services.AddInfrastructure(ConnectionString.From(config.DatabaseUrl));
services.AddSingleton<ITokenService, JwtTokenService>();
services.AddScoped<IQueueNotifier, SignalRQueueNotifier>();
if (config.BackgroundJobs) services.AddHostedService<QueueJobs>();

services.Configure<JsonOptions>(o => Json.Configure(o.SerializerOptions));
services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);
services.AddSignalR().AddJsonProtocol(o => Json.Configure(o.PayloadSerializerOptions));
services.AddExceptionHandler<ApiExceptionHandler>();
services.AddProblemDetails();
services.AddOpenApi();

services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme).Configure<TimeProvider>((o, clock) =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidIssuer = "klinikantri",
        ValidAudience = "klinikantri",
        IssuerSigningKey = JwtTokenService.Key(config),
        NameClaimType = "name",
        RoleClaimType = "role",
        ClockSkew = TimeSpan.FromMinutes(1),
        // Expiry is checked against the app's clock (TimeProvider), so tests can move time.
        // Tokens are always issued for "now", so there is no not-before to check.
        LifetimeValidator = (_, expires, _, p) => expires is { } e && clock.GetUtcNow().UtcDateTime < e + p.ClockSkew,
    };
    // Same error body as the rest of the API instead of an empty 401/403.
    o.Events = new JwtBearerEvents
    {
        OnChallenge = async ctx =>
        {
            ctx.HandleResponse();
            await ApiExceptionHandler.WriteAsync(ctx.HttpContext, 401, "unauthorized", "Silakan masuk terlebih dahulu.");
        },
        OnForbidden = ctx => ApiExceptionHandler.WriteAsync(ctx.HttpContext, 403, "forbidden", "Kamu tidak punya akses ke halaman ini."),
    };
});
services.AddAuthorizationBuilder()
    .AddPolicy(Policies.Receptionist, p => p.RequireRole(Roles.Receptionist))
    .AddPolicy(Policies.Staff, p => p.RequireRole(Roles.Receptionist, Roles.Doctor));

services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(config.CorsOrigins).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));

// Slows down password guessing: N sign-in or sign-up attempts per minute per IP.
services.AddRateLimiter(o =>
{
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = config.AuthRequestsPerMinute, Window = TimeSpan.FromMinutes(1) }));
    o.OnRejected = (ctx, _) => new ValueTask(ApiExceptionHandler.WriteAsync(ctx.HttpContext, 429, "too_many_requests",
        "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi."));
});

var app = builder.Build();
var database = app.Services.GetRequiredService<DemoReset>();
if (!config.MigrateOnStart) database.MarkReady();

// Until the database is migrated and seeded every request gets a 503.
app.Use(async (ctx, next) =>
{
    if (database.Ready.IsCompletedSuccessfully)
    {
        await next(ctx);
        return;
    }
    ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
    ctx.Response.Headers.RetryAfter = "5";
    await ctx.Response.WriteAsJsonAsync(new { status = "starting" });
});

app.UseExceptionHandler();
app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapOpenApi();
app.MapScalarApiReference("/docs", o => o.WithTitle("KlinikAntri API"));
app.MapGet("/", () => Results.Redirect("/docs")).ExcludeFromDescription();
app.MapGet("/healthz", async (AppDbContext db, CancellationToken ct) =>
    await db.Database.CanConnectAsync(ct) ? Results.Ok(new { status = "ok" }) : Results.StatusCode(503)).ExcludeFromDescription();
app.MapApi();
app.MapHub<QueueHub>("/hubs/queue");

// Listen first: a serverless host gives up on a server that does not accept
// connections within seconds, and a daily reset can take longer.
await app.StartAsync();
if (config.MigrateOnStart) await database.StartupAsync(app.Lifetime.ApplicationStopping);
await app.WaitForShutdownAsync();

public static class Policies
{
    public const string Receptionist = "receptionist";
    public const string Staff = "staff";
}

public partial class Program;

