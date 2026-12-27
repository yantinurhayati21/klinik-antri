using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using KlinikAntri.Infrastructure;
using Npgsql;

namespace KlinikAntri.Api;

/// <summary>
/// Prepares the database at startup and keeps a public demo fresh. With
/// DEMO_RESET_DAILY on, the database is wiped once per clinic day and migrated
/// and seeded again, so visitors always find the same believable data whatever
/// the last visitor did. Never turn it on for real data: it drops every table.
/// </summary>
public sealed class DemoReset(
    IServiceProvider services,
    Func<DateOnly> today,
    Func<IServiceProvider, CancellationToken, Task> setup,
    bool daily,
    ILogger<DemoReset> log) : BackgroundService
{
    private const long LockKey = 727_001;
    private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Completes when the database is migrated and seeded.</summary>
    public Task Ready => ready.Task;

    public void MarkReady() => ready.TrySetResult();

    /// <summary>Migrates and seeds, or resets first when today's reset is still due.</summary>
    public async Task StartupAsync(CancellationToken ct = default)
    {
        try
        {
            await EnsureDatabaseExistsAsync(ct);
            await WithLockAsync(async () =>
            {
                if (daily && await IsDueAsync(ct)) await ResetAsync(ct);
                else await RunSetupAsync(ct);
            }, ct);
            MarkReady();
        }
        catch (Exception e)
        {
            ready.TrySetException(e);
            throw;
        }
    }

    /// <summary>The lock needs a database to connect to, so create a missing one before the migrations would.</summary>
    private async Task EnsureDatabaseExistsAsync(CancellationToken ct)
    {
        await using var scope = services.CreateAsyncScope();
        var creator = scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.GetService<IRelationalDatabaseCreator>();
        if (await creator.ExistsAsync(ct)) return;
        try
        {
            await creator.CreateAsync(ct);
        }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.DuplicateDatabase or PostgresErrorCodes.UniqueViolation)
        {
            // Another server starting at the same time created it.
        }
    }

    /// <summary>
    /// Holds a PostgreSQL advisory lock while <paramref name="work"/> runs, so several
    /// servers starting at once (a serverless host scales out) prepare the database one
    /// at a time. It has its own unpooled connection because a reset clears the pools,
    /// and the lock ends with the connection, so a crash cannot leave it behind.
    /// </summary>
    private async Task WithLockAsync(Func<Task> work, CancellationToken ct)
    {
        var url = ConnectionString.From(services.GetRequiredService<AppConfig>().DatabaseUrl);
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(url) { Pooling = false }.ConnectionString);
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand("SELECT pg_advisory_lock($1)", connection) { CommandTimeout = 0 };
        command.Parameters.Add(new NpgsqlParameter { Value = LockKey });
        await command.ExecuteNonQueryAsync(ct);
        await work();
    }

    /// <summary>A server that stays awake past midnight resets too.</summary>
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!daily) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(30));
        while (await timer.WaitForNextTickAsync(ct))
        {
            try
            {
                await WithLockAsync(async () =>
                {
                    if (await IsDueAsync(ct)) await ResetAsync(ct);
                }, ct);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Demo reset failed");
            }
        }
    }

    /// <summary>True when the data was last reset before today, or never.</summary>
    public async Task<bool> IsDueAsync(CancellationToken ct)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var exists = await db.Database.SqlQueryRaw<bool>("""SELECT to_regclass('public.demo_reset') IS NOT NULL AS "Value" """).SingleAsync(ct);
        if (!exists) return true;
        var last = await db.Database.SqlQueryRaw<DateOnly>("""SELECT reset_on AS "Value" FROM demo_reset WHERE id = 1""").ToListAsync(ct);
        return last.Count == 0 || last[0] != today();
    }

    public async Task ResetAsync(CancellationToken ct)
    {
        var date = today();
        log.LogInformation("Resetting demo data for {Date}", date);
        await using (var scope = services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Database.ExecuteSqlRawAsync("DROP SCHEMA public CASCADE; CREATE SCHEMA public;", ct);
        }
        // Open connections may hold state that refers to the dropped tables.
        NpgsqlConnection.ClearAllPools();
        await RunSetupAsync(ct);
        await using (var scope = services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS demo_reset (id INT PRIMARY KEY, reset_on DATE NOT NULL)", ct);
            await db.Database.ExecuteSqlRawAsync(
                "INSERT INTO demo_reset (id, reset_on) VALUES (1, {0}) ON CONFLICT (id) DO UPDATE SET reset_on = EXCLUDED.reset_on", [date], ct);
        }
    }

    private async Task RunSetupAsync(CancellationToken ct)
    {
        await using var scope = services.CreateAsyncScope();
        await setup(scope.ServiceProvider, ct);
    }
}
