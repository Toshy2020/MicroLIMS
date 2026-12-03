using System.Globalization;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class WebhookEventWriter(IMicroLimsDbContext db, PublicApiScope scope, TimeProvider time) : IFinalDecisionHook
{
    public const string SampleApproved = "sample.approved";
    public const string SampleRejected = "sample.rejected";
    public const string OosOpened = "oos.opened";
    public const string OosConcluded = "oos.concluded";
    public const string RevisionEffective = "document.revision.effective";
    public const string DeviationOpened = "deviation.opened";
    public const string DeviationClosed = "deviation.closed";
    public const string CapaOpened = "capa.opened";
    public const string CapaClosed = "capa.closed";

    private static readonly IReadOnlyDictionary<string, PublicApiResource> Resources =
        new Dictionary<string, PublicApiResource>(StringComparer.Ordinal)
        {
            [SampleApproved] = PublicApiResource.Samples,
            [SampleRejected] = PublicApiResource.Samples,
            [OosOpened] = PublicApiResource.Quality,
            [OosConcluded] = PublicApiResource.Quality,
            [RevisionEffective] = PublicApiResource.Documents,
            [DeviationOpened] = PublicApiResource.Quality,
            [DeviationClosed] = PublicApiResource.Quality,
            [CapaOpened] = PublicApiResource.Quality,
            [CapaClosed] = PublicApiResource.Quality
        };

    public static bool IsSupported(string? eventType) => eventType is not null && Resources.ContainsKey(eventType);

    public Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? archived, CancellationToken ct = default) =>
        WriteAsync(sample.Status == SampleStatus.Approved ? SampleApproved : SampleRejected,
            nameof(Sample), sample.Id, sample.ReferenceNumber, sample.LabSectionId, sample.CustomerId, ct);

    public async Task<bool> CanDeliverAsync(IntegrationOutboxMessage message, PublicApiPrincipal principal, CancellationToken ct = default)
    {
        if (!Resources.TryGetValue(message.Type, out var resource))
            return false;

        using var json = JsonDocument.Parse(message.PayloadJson);
        if (!json.RootElement.TryGetProperty("recordId", out var id) || !id.TryGetInt32(out var recordId))
            return false;

        if (resource == PublicApiResource.Samples)
            return await scope.ApplySamples(db.Samples.AsNoTracking(), principal).AnyAsync(s => s.Id == recordId, ct);

        var sections = scope.AllowedSections(principal, resource);
        if (resource == PublicApiResource.Documents)
            return await CoversRecordAsync(principal, resource, recordId, null, ct);

        if (message.Type is OosOpened or OosConcluded)
            return await db.OosInvestigations.AsNoTracking().AnyAsync(i => i.Id == recordId
                && i.Kind == OosInvestigationKind.Oos && sections.Any(s => s == null || s == i.SectionId), ct);

        return await db.QualityRecords.AsNoTracking().AnyAsync(r => r.Id == recordId
            && sections.Any(s => s == null || s == r.SectionId), ct);
    }

    private Task<bool> CoversRecordAsync(PublicApiPrincipal principal, PublicApiResource resource,
        int recordId, int? sectionId, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, resource);
        if (resource != PublicApiResource.Documents)
            return sections.AnyAsync(id => id == null || id == sectionId, ct);

        return db.DocumentRevisions.AsNoTracking().AnyAsync(r => r.Id == recordId
            && r.DocumentMaster.RecordStatus == DocumentRecordStatus.Active
            && sections.Any(id => id == null || id == r.DocumentMaster.SectionId
                || r.DocumentMaster.Sections.Any(link => link.SectionId == id)), ct);
    }

    public async Task WriteAsync(string eventType, string recordType, int recordId, string recordNumber,
        int? sectionId, int? customerId, CancellationToken ct = default)
    {
        if (db.Database.IsRelational() && db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Webhook events require the originating transaction.");

        var resource = Resources[eventType];
        var isSample = resource == PublicApiResource.Samples;
        var subscriptions = await db.WebhookSubscriptions.AsNoTracking()
            .Where(s => s.IsActive && s.PausedAtUtc == null && s.Events.Contains(eventType)
                && s.Account.IsActive && s.Account.Kind == IntegrationClientKind.ServiceAccount
                && (s.Account.AccountType == ServiceAccountType.Internal
                    || (isSample && customerId != null && s.Account.AccountType == ServiceAccountType.Customer
                        && s.Account.CustomerId == customerId))
                && s.Account.Scopes.Any(grant => grant.Resource == resource))
            .Select(s => new { s.Id, s.AccountId, s.Account.AccountType, s.Account.CustomerId })
            .ToListAsync(ct);

        var now = time.GetUtcNow().UtcDateTime;
        foreach (var subscription in subscriptions)
        {
            var principal = new PublicApiPrincipal(subscription.AccountId, 0,
                subscription.AccountType!.Value, subscription.CustomerId);
            var allowed = isSample
                ? await scope.ApplySamples(db.Samples.AsNoTracking(), principal).AnyAsync(s => s.Id == recordId
                    && s.Status == (eventType == SampleApproved ? SampleStatus.Approved : SampleStatus.Rejected), ct)
                : await CoversRecordAsync(principal, resource, recordId, sectionId, ct);

            if (!allowed)
                continue;

            var deliveryId = Guid.NewGuid();
            db.IntegrationOutboxMessages.Add(new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Webhook,
                WebhookSubscriptionId = subscription.Id,
                OrderingKey = subscription.Id.ToString(CultureInfo.InvariantCulture),
                Type = eventType,
                MessageGuid = deliveryId,
                PayloadJson = JsonSerializer.Serialize(new { @event = eventType, recordType, recordNumber, recordId, occurredAtUtc = now, deliveryId }),
                Status = IntegrationOutboxStatus.Pending,
                CreatedAtUtc = now,
                NextAttemptAtUtc = now
            });
        }
    }
}
