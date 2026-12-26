namespace KlinikAntri.Api;

/// <summary>Settings read from environment variables (or appsettings for local runs).</summary>
public sealed record AppConfig(
    string DatabaseUrl,
    string JwtSecret,
    string[] CorsOrigins,
    string TimeZone,
    bool SeedDemo,
    bool MigrateOnStart,
    bool DemoResetDaily,
    bool BackgroundJobs,
    int AuthRequestsPerMinute,
    int? Port)
{
    public static AppConfig From(IConfiguration c)
    {
        string Required(string key) =>
            c[key] is { Length: > 0 } v ? v : throw new InvalidOperationException($"Environment variable {key} is required.");
        bool Flag(string key, bool fallback) => c[key] is { Length: > 0 } v ? v is "1" or "true" or "True" : fallback;

        var secret = Required("JWT_SECRET");
        if (secret.Length < 32) throw new InvalidOperationException("JWT_SECRET must be at least 32 characters.");

        return new AppConfig(
            Required("DATABASE_URL"),
            secret,
            (c["CORS_ORIGINS"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
            c["CLINIC_TIMEZONE"] is { Length: > 0 } tz ? tz : "Asia/Jakarta",
            Flag("SEED_DEMO", false),
            Flag("MIGRATE_ON_START", true),
            Flag("DEMO_RESET_DAILY", false),
            Flag("BACKGROUND_JOBS", true),
            int.TryParse(c["AUTH_RATE_LIMIT"], out var limit) && limit > 0 ? limit : 20,
            int.TryParse(c["PORT"], out var port) ? port : null);
    }
}
