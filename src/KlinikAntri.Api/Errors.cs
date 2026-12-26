using System.Text.Json;
using System.Text.Json.Serialization;
using KlinikAntri.Application;
using KlinikAntri.Domain;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace KlinikAntri.Api;

/// <summary>Every error leaves the API as <c>{"error": {"code", "message", "fields"}}</c>.</summary>
public sealed class ApiExceptionHandler(ILogger<ApiExceptionHandler> log) : IExceptionHandler
{
    private static readonly Dictionary<string, string> NoFields = [];

    public async ValueTask<bool> TryHandleAsync(HttpContext ctx, Exception ex, CancellationToken ct)
    {
        var (status, code, message, fields) = ex switch
        {
            AppException a => (a.Status, a.Code, a.Message, a.Fields),
            DomainException d => (409, d.Code, d.Message, NoFields),
            BadHttpRequestException => (400, "bad_request", "Format permintaan tidak valid.", NoFields),
            // A unique index caught what the service checks missed (a race). Never a 500.
            DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } } =>
                (409, "conflict", "Data ini baru saja diubah orang lain. Muat ulang lalu coba lagi.", NoFields),
            _ => (500, "internal", "Terjadi kesalahan di server. Coba lagi sebentar lagi.", NoFields),
        };
        if (status >= 500) log.LogError(ex, "Unhandled error on {Method} {Path}", ctx.Request.Method, ctx.Request.Path);
        await WriteAsync(ctx, status, code, message, fields);
        return true;
    }

    public static Task WriteAsync(HttpContext ctx, int status, string code, string message, IReadOnlyDictionary<string, string>? fields = null)
    {
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { error = new { code, message, fields = fields ?? NoFields } }, Json.Options);
    }
}

public static class Json
{
    public static readonly JsonSerializerOptions Options = Configure(new JsonSerializerOptions(JsonSerializerDefaults.Web));

    public static JsonSerializerOptions Configure(JsonSerializerOptions o)
    {
        o.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower;
        o.DictionaryKeyPolicy = null;
        if (!o.Converters.Any(c => c is JsonStringEnumConverter))
            o.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower));
        if (!o.Converters.Any(c => c is ClockTimeConverter))
            o.Converters.Add(new ClockTimeConverter());
        return o;
    }
}

/// <summary>Times of day as "08:00" rather than "08:00:00".</summary>
public sealed class ClockTimeConverter : JsonConverter<TimeOnly>
{
    public override TimeOnly Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        TimeOnly.TryParse(reader.GetString(), out var t) ? t : throw new JsonException("Format jam harus HH:mm.");

    public override void Write(Utf8JsonWriter writer, TimeOnly value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToString("HH:mm"));
}
