using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Shared.Exceptions;

// Thrown when a request collides with a change another request made at the same moment (for example two
// identical ticks sent in parallel). Nothing was written for this request. ExceptionMiddleware maps it to
// HTTP 409 with the message code, so the caller can reload and try again.
public class CodedConflictException : InvalidOperationException, ICodedMessage
{
    public string? Code { get; }
    public IReadOnlyDictionary<string, string>? Parameters { get; }

    public CodedConflictException(string code, string englishMessage, IReadOnlyDictionary<string, string>? parameters = null, Exception? innerException = null)
        : base(englishMessage, innerException)
    {
        Code = code;
        Parameters = parameters;
    }
}
