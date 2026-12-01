using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Interfaces;

public interface IFinalDecisionHook
{
    Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct);
}
