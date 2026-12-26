using KlinikAntri.Domain;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace KlinikAntri.Application;

public class AuthService(IAppDb db, IPasswordHasher<User> hasher, ITokenService tokens, TimeProvider clock)
{
    public async Task<AuthResponse> RegisterAsync(RegisterInput input, CancellationToken ct)
    {
        new Check()
            .Text("name", input.Name, 2, 80, "Nama")
            .Email("email", input.Email)
            .Phone("phone", input.Phone)
            .Password("password", input.Password)
            .ThrowIfInvalid();

        var email = input.Email!.Trim().ToLowerInvariant();
        if (await db.Users.AnyAsync(u => u.Email == email, ct))
            throw new AppException(409, "email_taken", "Email ini sudah terdaftar. Silakan masuk.",
                new Dictionary<string, string> { ["email"] = "Email ini sudah terdaftar." });

        var user = new User
        {
            Name = input.Name!.Trim(),
            Email = email,
            Phone = Check.NormalizePhone(input.Phone),
            Role = Role.Patient,
            CreatedAt = clock.GetUtcNow(),
        };
        user.PasswordHash = hasher.HashPassword(user, input.Password!);
        db.Users.Add(user);
        await db.SaveChangesAsync(ct);
        return new AuthResponse(tokens.Issue(user), UserDto.From(user));
    }

    public async Task<AuthResponse> LoginAsync(LoginInput input, CancellationToken ct)
    {
        var email = input.Email?.Trim().ToLowerInvariant() ?? "";
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email, ct);
        var result = user is null || string.IsNullOrEmpty(input.Password)
            ? PasswordVerificationResult.Failed
            : hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password);
        if (result == PasswordVerificationResult.Failed)
            throw new AppException(401, "invalid_credentials", "Email atau kata sandi salah.");

        if (result == PasswordVerificationResult.SuccessRehashNeeded)
        {
            user!.PasswordHash = hasher.HashPassword(user, input.Password!);
            await db.SaveChangesAsync(ct);
        }
        return new AuthResponse(tokens.Issue(user!), UserDto.From(user!));
    }

    public async Task<UserDto> MeAsync(int id, CancellationToken ct)
    {
        var user = await db.Users.FindAsync([id], ct) ?? throw new AppException(401, "unauthorized", "Sesi kamu sudah berakhir. Silakan masuk lagi.");
        return UserDto.From(user);
    }
}
