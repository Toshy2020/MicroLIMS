using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Helpers;

internal static class ClosedSampleGuard
{
    public static void EnsureOpen(SampleStatus status)
    {
        if (status.IsClosed())
            throw new BusinessRuleException(MessageCodes.SampleClosedForChanges, "This sample is closed and cannot be changed.");
    }
}
