namespace KlinikAntri.Domain;

/// <summary>A business rule was broken. The API answers 409 with <see cref="Code"/>.</summary>
public class DomainException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}
