using System.Security.Claims;
using System.Text;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using KlinikAntri.Infrastructure;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace KlinikAntri.Api;

public sealed class JwtTokenService(AppConfig config, TimeProvider clock) : ITokenService
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(7);

    public static SymmetricSecurityKey Key(AppConfig config) => new(Encoding.UTF8.GetBytes(config.JwtSecret));

    public string Issue(User user)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var claims = new List<Claim>
        {
            new("sub", user.Id.ToString()),
            new("name", user.Name),
            new("role", SnakeEnumConverter<Role>.ToText(user.Role)),
        };
        if (user.DoctorId is { } d) claims.Add(new Claim("doctor_id", d.ToString()));

        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(claims),
            IssuedAt = now,
            NotBefore = now,
            Expires = now + Lifetime,
            Issuer = "klinikantri",
            Audience = "klinikantri",
            SigningCredentials = new SigningCredentials(Key(config), SecurityAlgorithms.HmacSha256),
        });
    }
}

public static class ClaimsExtensions
{
    /// <summary>The signed-in user. Only called on endpoints that require authentication.</summary>
    public static CurrentUser Current(this ClaimsPrincipal p)
    {
        var id = int.Parse(p.FindFirstValue("sub")!);
        var role = SnakeEnumConverter<Role>.FromText(p.FindFirstValue("role")!);
        int? doctor = int.TryParse(p.FindFirstValue("doctor_id"), out var d) ? d : null;
        return new CurrentUser(id, role, doctor);
    }
}

public static class Roles
{
    public const string Patient = "patient";
    public const string Receptionist = "receptionist";
    public const string Doctor = "doctor";
}
