using KlinikAntri.Domain;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;

namespace KlinikAntri.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddSingleton<IPasswordHasher<User>, PasswordHasher<User>>();
        services.AddScoped<AuthService>();
        services.AddScoped<DoctorService>();
        services.AddScoped<SessionPlanner>();
        services.AddScoped<QueryService>();
        services.AddScoped<QueueService>();
        services.AddScoped<ReportService>();
        return services;
    }
}
