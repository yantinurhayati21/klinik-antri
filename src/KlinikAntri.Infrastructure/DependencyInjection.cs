using KlinikAntri.Application;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Microsoft.Extensions.DependencyInjection;

namespace KlinikAntri.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, string connectionString)
    {
        services.AddDbContext<AppDbContext>(o => Configure(o, connectionString));
        services.AddScoped<IAppDb>(sp => sp.GetRequiredService<AppDbContext>());
        services.AddScoped<DemoSeeder>();
        return services;
    }

    public static DbContextOptionsBuilder Configure(DbContextOptionsBuilder o, string connectionString) =>
        o.UseNpgsql(connectionString, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations"))
            .UseSnakeCaseNamingConvention();
}

/// <summary>Used by "dotnet ef migrations add" only.</summary>
public class DesignTimeFactory : IDesignTimeDbContextFactory<AppDbContext>
{
    public AppDbContext CreateDbContext(string[] args)
    {
        var cs = Environment.GetEnvironmentVariable("DATABASE_URL") ?? "Host=localhost;Port=5436;Database=klinikantri;Username=klinikantri;Password=klinikantri";
        var o = new DbContextOptionsBuilder<AppDbContext>();
        DependencyInjection.Configure(o, ConnectionString.From(cs));
        return new AppDbContext(o.Options);
    }
}

public static class ConnectionString
{
    /// <summary>Accepts a postgres:// URL (Render, Neon, Supabase) or a key=value connection string.</summary>
    public static string From(string value)
    {
        if (!value.StartsWith("postgres://") && !value.StartsWith("postgresql://")) return value;
        var uri = new Uri(value);
        var userInfo = Uri.UnescapeDataString(uri.UserInfo).Split(':', 2);
        var query = System.Web.HttpUtility.ParseQueryString(uri.Query);
        var parts = new List<string>
        {
            $"Host={uri.Host}",
            $"Port={(uri.Port > 0 ? uri.Port : 5432)}",
            $"Database={uri.AbsolutePath.TrimStart('/')}",
            $"Username={userInfo[0]}",
        };
        if (userInfo.Length > 1) parts.Add($"Password={userInfo[1]}");
        var ssl = query["sslmode"];
        if (!string.IsNullOrEmpty(ssl)) parts.Add($"SSL Mode={ssl}");
        return string.Join(';', parts);
    }
}
