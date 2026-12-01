using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Shared.Exceptions;

// Thrown when an operation cannot complete due to a temporary/transient
// dependency failure (e.g. database deadlock, serialization conflict, or
// connection timeout) and the caller should retry. ExceptionMiddleware maps
// this to HTTP 503 Service Unavailable.
public class ServiceUnavailableException : Exception, ICodedMessage
{
    public string? Code { get; }
    public IReadOnlyDictionary<string, string>? Parameters { get; }

    public ServiceUnavailableException(string? code, string? englishMessage, IReadOnlyDictionary<string, string>? parameters = null)
        : base(englishMessage)
    {
        Code = code;
        Parameters = parameters;
    }
}
