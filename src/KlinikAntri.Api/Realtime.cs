using KlinikAntri.Application;
using Microsoft.AspNetCore.SignalR;

namespace KlinikAntri.Api;

/// <summary>
/// Live updates for the waiting-room screen, the desk, the doctor and the
/// patient's ticket page. Clients watch one day; events only say *what* changed
/// (a session id, a ticket code) and clients reload the data through the REST
/// API, which checks who may see it. So the hub can stay open to everyone.
/// </summary>
public class QueueHub : Hub
{
    public static string Group(DateOnly date) => $"day:{date:yyyy-MM-dd}";

    public async Task WatchDay(string date)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", out var d))
            throw new HubException("Tanggal harus berformat YYYY-MM-DD.");
        await Groups.AddToGroupAsync(Context.ConnectionId, Group(d));
    }

    public async Task UnwatchDay(string date)
    {
        if (DateOnly.TryParseExact(date, "yyyy-MM-dd", out var d))
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, Group(d));
    }
}

public record QueueChanged(int SessionId);

public sealed class SignalRQueueNotifier(IHubContext<QueueHub> hub, ILogger<SignalRQueueNotifier> log) : IQueueNotifier
{
    public Task QueueChangedAsync(DateOnly date, int sessionId) =>
        Send(date, "queue_changed", new QueueChanged(sessionId));

    public Task TicketCalledAsync(DateOnly date, CallAnnouncement call) =>
        Send(date, "ticket_called", call);

    private async Task Send(DateOnly date, string method, object payload)
    {
        // A failed push must never fail the request: the change is already saved
        // and screens also refresh on their own every minute.
        try
        {
            await hub.Clients.Group(QueueHub.Group(date)).SendAsync(method, payload);
        }
        catch (Exception e)
        {
            log.LogWarning(e, "Could not push {Method}", method);
        }
    }
}

/// <summary>Plans upcoming sessions and closes finished ones, once a minute.</summary>
public sealed class QueueJobs(IServiceScopeFactory scopes, TimeProvider clock, DemoReset database, ILogger<QueueJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await database.Ready.WaitAsync(stoppingToken); // the tables may not exist yet
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1), clock);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var planner = scope.ServiceProvider.GetRequiredService<SessionPlanner>();
                await planner.PlanAsync(stoppingToken);
                var closed = await planner.CloseEndedAsync(stoppingToken);
                if (closed > 0) log.LogInformation("Closed {Count} ended sessions", closed);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Queue job failed");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
