using System.Text.RegularExpressions;

namespace KlinikAntri.Application;

/// <summary>Collects field errors, then throws one 422 with all of them.</summary>
public sealed partial class Check
{
    private readonly Dictionary<string, string> _errors = [];

    public Check Text(string field, string? value, int min, int max, string label)
    {
        var v = value?.Trim() ?? "";
        if (v.Length < min) Add(field, min <= 1 ? $"{label} wajib diisi." : $"{label} minimal {min} karakter.");
        else if (v.Length > max) Add(field, $"{label} maksimal {max} karakter.");
        return this;
    }

    public Check Email(string field, string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) Add(field, "Email wajib diisi.");
        else if (!EmailRx().IsMatch(value.Trim()) || value.Length > 120) Add(field, "Format email tidak valid.");
        return this;
    }

    public Check Phone(string field, string? value, bool required = true)
    {
        var v = NormalizePhone(value);
        if (v.Length == 0) { if (required) Add(field, "Nomor HP wajib diisi."); }
        else if (!PhoneRx().IsMatch(v)) Add(field, "Nomor HP 9-15 digit, contoh 081234567890.");
        return this;
    }

    public Check Password(string field, string? value)
    {
        if (string.IsNullOrEmpty(value) || value.Length < 8) Add(field, "Kata sandi minimal 8 karakter.");
        else if (value.Length > 72) Add(field, "Kata sandi maksimal 72 karakter.");
        return this;
    }

    public Check Range(string field, int value, int min, int max, string label)
    {
        if (value < min || value > max) Add(field, $"{label} harus {min}-{max}.");
        return this;
    }

    public Check That(bool ok, string field, string message)
    {
        if (!ok) Add(field, message);
        return this;
    }

    public bool Has(string field) => _errors.ContainsKey(field);

    public void ThrowIfInvalid()
    {
        if (_errors.Count > 0) throw AppException.Invalid(_errors);
    }

    private void Add(string field, string message) => _errors.TryAdd(field, message);

    /// <summary>"0812-3456 7890" -> "081234567890"; keeps a leading +.</summary>
    public static string NormalizePhone(string? value)
    {
        var v = (value ?? "").Trim();
        var plus = v.StartsWith('+');
        var digits = new string(v.Where(char.IsAsciiDigit).ToArray());
        return digits.Length == 0 ? "" : (plus ? "+" : "") + digits;
    }

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")]
    private static partial Regex EmailRx();

    [GeneratedRegex(@"^\+?[0-9]{9,15}$")]
    private static partial Regex PhoneRx();
}
