using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MicroLIMS.Application.Services.Stability;

public interface IStabilityNotifier
{
    Task NotifyAsync(int deviationId, CancellationToken ct = default);
}

public sealed class StabilityNotifier(IServiceScopeFactory scopes) : IStabilityNotifier
{
    public async Task NotifyAsync(int deviationId, CancellationToken ct = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>();
        var recipients = scope.ServiceProvider.GetRequiredService<NotificationRecipients>();
        var publisher = scope.ServiceProvider.GetRequiredService<INotificationPublisher>();
        var record = await db.QualityRecords.AsNoTracking().Where(r => r.Id == deviationId)
            .Select(r => new { r.Id, r.Number, r.Title, r.SectionId }).SingleOrDefaultAsync(ct);
        if (record?.SectionId is not int sectionId) return;

        var viewers = await recipients.PermissionHoldersAsync(PermissionConstants.StabilityView, ct);
        var managers = await recipients.PermissionHoldersAsync(PermissionConstants.StabilityApprove, ct);
        var heads = await recipients.RoleInSectionAsync(RoleType.SectionHead, sectionId, ct);
        var qa = await db.Users.AsNoTracking()
            .Where(u => viewers.Contains(u.Id) && u.Role != null && u.Role.Type == RoleType.Qa)
            .Select(u => u.Id).ToListAsync(ct);
        await publisher.PublishAsync(new NotificationRequest("QualityRecordRaised",
            heads.Concat(managers).Concat(qa).Distinct().ToArray(),
            $"Deviation {record.Number}: {record.Title}", "quality-record", record.Id, sectionId,
            $"stability:deviation:{record.Id}"), ct);
        await db.SaveChangesAsync(ct);
    }
}
