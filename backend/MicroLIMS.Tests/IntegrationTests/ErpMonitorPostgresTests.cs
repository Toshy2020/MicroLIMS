using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using MicroLIMS.API.Controllers.Erp;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Infrastructure.Erp;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class ErpMonitorPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Now = new(2026, 12, 2, 8, 0, 0, DateTimeKind.Utc);

    private sealed class FixedClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [PostgresFact]
    public async Task ListsFilterBeforePagingAndPayloadOmitsUnknownFields()
    {
        var lot = Guid.NewGuid().ToString("N");
        long outboxId;
        long samplelessOutboxId;
        long resultsOutboxId;
        long inboxId;
        int sampleId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var cause = new CauseOfTesting { Name = $"ERP monitor {lot[..8]}", IsActive = true };
            var item = new Item { Code = lot, Name = "ERP monitor item", Category = SampleCategory.RawMaterial };
            arrange.CausesOfTesting.Add(cause);
            arrange.Items.Add(item);
            await arrange.SaveChangesAsync();

            var sample = new Sample
            {
                ReferenceNumber = lot[..20],
                LabSectionId = fixture.SeededSectionId,
                ReceivedByUserId = fixture.SeededUserId,
                CauseOfTestingId = cause.Id,
                ItemId = item.Id,
            };
            arrange.Samples.Add(sample);
            await arrange.SaveChangesAsync();
            sampleId = sample.Id;

            arrange.ExpectedSamples.Add(new ExpectedSample
            {
                InspectionLotNumber = lot, Origin = "01", ItemId = item.Id, BatchNumber = "B1", Plant = "1000",
                Status = ExpectedSampleStatus.Received, SampleId = sampleId,
                SectionIdsJson = JsonSerializer.Serialize(new[] { fixture.SeededSectionId }), CreatedAtUtc = Now,
            });
            var matching = Outbox(lot);
            matching.SampleId = sampleId;
            matching.PayloadJson = JsonSerializer.Serialize(new
            {
                inspectionLotNumber = lot,
                decisionCode = "A",
                authorization = "Bearer top-secret-token"
            });
            var webhook = Outbox(lot);
            webhook.Channel = IntegrationOutboxChannel.Webhook;
            webhook.SampleId = sampleId;
            var old = Outbox(lot);
            old.CreatedAtUtc = Now.AddDays(-2);
            old.SampleId = sampleId;
            var pending = Outbox(lot);
            pending.Status = IntegrationOutboxStatus.Pending;
            pending.SampleId = sampleId;
            var otherType = Outbox(lot);
            otherType.SampleId = sampleId;
            otherType.Type = "Results";
            otherType.PayloadJson = JsonSerializer.Serialize(new
            {
                inspectionLotNumber = lot,
                clientSecret = "must-never-leak",
                Results = new[]
                {
                    new { characteristic = "PH", value = "7.0", unit = "pH", specLimit = "6.5-7.5", conformance = "Pass", password = "secret-row-password" }
                }
            });
            var sampleless = Outbox(lot);
            arrange.IntegrationOutboxMessages.AddRange(matching, webhook, old, pending, otherType, sampleless);
            var inbound = new IntegrationInboxMessage
            {
                ExternalMessageId = lot, Type = ErpInboxService.TypeInspectionLot, Transport = IntegrationTransport.Rest,
                ReceivedAtUtc = Now, Status = IntegrationInboxStatus.Refused,
                PayloadJson = JsonSerializer.Serialize(new { InspectionLotNumber = lot, apiKey = "must-not-display", password = "secret-inbound-password" }),
            };
            arrange.IntegrationInboxMessages.Add(inbound);
            await arrange.SaveChangesAsync();
            inboxId = inbound.Id;
            outboxId = matching.Id;
            resultsOutboxId = otherType.Id;
            samplelessOutboxId = sampleless.Id;
        }

        await using (var act = fixture.CreateDbContext())
        {
            var monitor = new ErpMonitorService(act, new StubSectionScope(_ => [fixture.SeededSectionId]));
            var filter = new ErpMonitorFilter("UsageDecision", lot, sampleId, Now.AddHours(-1), Now.AddHours(1), PageSize: 200);
            var outbound = await monitor.ListOutboxAsync(fixture.SeededUserId, filter, IntegrationOutboxStatus.Failed);
            var inboundPage = await monitor.ListInboxAsync(fixture.SeededUserId,
                filter with { Type = ErpInboxService.TypeInspectionLot, PageSize = 0 }, IntegrationInboxStatus.Refused);
            var inboxPayload = await monitor.GetPayloadAsync(true, inboxId, fixture.SeededUserId);
            var outboxPayload = await monitor.GetPayloadAsync(false, outboxId, fixture.SeededUserId);
            var resultsPayload = await monitor.GetPayloadAsync(false, resultsOutboxId, fixture.SeededUserId);

            Assert.Equal(100, outbound.PageSize);
            Assert.Equal(1, outbound.TotalCount);
            Assert.Equal(outboxId, Assert.Single(outbound.Items).Id);
            Assert.Equal(25, inboundPage.PageSize);
            Assert.Equal(1, inboundPage.TotalCount);
            Assert.Equal(inboxId, Assert.Single(inboundPage.Items).Id);

            Assert.Contains(lot, inboxPayload.PayloadJson);
            Assert.DoesNotContain("must-not-display", inboxPayload.PayloadJson);
            Assert.DoesNotContain("secret-inbound-password", inboxPayload.PayloadJson);
            Assert.Contains(lot, outboxPayload.PayloadJson);
            Assert.DoesNotContain("top-secret-token", outboxPayload.PayloadJson);
            Assert.Contains("PH", resultsPayload.PayloadJson);
            Assert.DoesNotContain("must-never-leak", resultsPayload.PayloadJson);
            Assert.DoesNotContain("secret-row-password", resultsPayload.PayloadJson);
        }

        await using (var outsiderAct = fixture.CreateDbContext())
        {
            var outsider = new ErpMonitorService(outsiderAct, new StubSectionScope(_ => []));
            var filter = new ErpMonitorFilter("UsageDecision", lot, sampleId, Now.AddHours(-1), Now.AddHours(1));
            Assert.Empty((await outsider.ListOutboxAsync(fixture.SeededUserId, filter, null)).Items);
            Assert.Empty((await outsider.ListInboxAsync(fixture.SeededUserId, new ErpMonitorFilter(ErpInboxService.TypeInspectionLot, lot, null, null, null), null)).Items);

            var inboxEx = await Assert.ThrowsAsync<NotFoundException>(() => outsider.GetPayloadAsync(true, inboxId, fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpInboxMessageNotFound, inboxEx.Code);

            var outboxEx = await Assert.ThrowsAsync<NotFoundException>(() => outsider.GetPayloadAsync(false, outboxId, fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpOutboxMessageNotFound, outboxEx.Code);

            var samplelessEx = await Assert.ThrowsAsync<NotFoundException>(() => outsider.GetPayloadAsync(false, samplelessOutboxId, fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpOutboxMessageNotFound, samplelessEx.Code);
        }
    }

    [PostgresFact]
    public async Task ConcurrentRetryHasOneWinnerAndOneAttributableAudit()
    {
        long id;
        long pendingId;
        long heldId;
        long deliveredId;
        var clock = new FixedClock();
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var lot = Guid.NewGuid().ToString("N");
            var failed = Outbox(lot);
            var pending = Outbox(lot);
            pending.Status = IntegrationOutboxStatus.Pending;
            var held = Outbox(lot);
            held.Status = IntegrationOutboxStatus.Held;
            held.HeldReason = "Configuration missing";
            var delivered = Outbox(lot);
            delivered.Status = IntegrationOutboxStatus.Delivered;
            delivered.DeliveredAtUtc = Now;
            arrange.IntegrationOutboxMessages.AddRange(failed, pending, held, delivered);
            await arrange.SaveChangesAsync();
            id = failed.Id;
            pendingId = pending.Id;
            heldId = held.Id;
            deliveredId = delivered.Id;
        }

        var arrived = 0;
        var startGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<bool> RetryAsync()
        {
            await using var act = fixture.CreateDbContext(clock);
            if (Interlocked.Increment(ref arrived) == 2)
                startGate.TrySetResult();
            await startGate.Task.WaitAsync(TimeSpan.FromSeconds(10));
            try
            {
                await Dispatcher(act, clock).ManualRetryAsync(id, fixture.SeededUserId);
                return true;
            }
            catch (BusinessRuleException failure)
            {
                Assert.Equal(MessageCodes.ErpOutboxNotFailed, failure.Code);
                return false;
            }
        }

        var outcomes = await Task.WhenAll(Task.Run(RetryAsync), Task.Run(RetryAsync)).WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Single(outcomes, won => won);
        Assert.Single(outcomes, won => !won);

        foreach (var nonFailedId in new[] { pendingId, heldId, deliveredId })
        {
            await using var act = fixture.CreateDbContext(clock);
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Dispatcher(act, clock).ManualRetryAsync(nonFailedId, fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpOutboxNotFailed, refusal.Code);
        }

        await using var verify = fixture.CreateDbContext(clock);
        var persisted = await verify.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == id);
        Assert.Equal(IntegrationOutboxStatus.Pending, persisted.Status);
        Assert.Equal(0, persisted.Attempts);
        Assert.Equal(Now, persisted.NextAttemptAtUtc);
        Assert.Null(persisted.LastError);
        Assert.Null(persisted.PickedUpAtUtc);
        Assert.Null(persisted.PickedUpByAgentCode);

        var recordId = id.ToString();
        var audit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.EntityId == recordId && a.ActionCode == "ERP_OUTBOX_MANUAL_RETRY");
        Assert.Equal(nameof(IntegrationOutboxMessage), audit.EntityName);
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Equal("ERP_OUTBOX_MANUAL_RETRY", audit.Action);
        Assert.Equal(Now, audit.Timestamp);
        Assert.Contains(audit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Failed" && c.NewValue == "Pending");
        Assert.Contains(audit.Changes, c => c.FieldName == "Attempts" && c.PreviousValue == "3" && c.NewValue == "0");

        var nonFailedIds = new[] { pendingId.ToString(), heldId.ToString(), deliveredId.ToString() };
        Assert.Empty(await verify.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(IntegrationOutboxMessage) && nonFailedIds.Contains(a.EntityId) && a.ActionCode == "ERP_OUTBOX_MANUAL_RETRY")
            .ToListAsync());
    }

    [PostgresFact]
    public async Task ReprocessDoesNotRepeatAnAlreadyProcessedMessage()
    {
        var clock = new FixedClock();
        var lot = Guid.NewGuid().ToString("N");
        long inboxId;
        int expectedId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var item = new Item { Code = lot, Name = "ERP cancel item", Category = SampleCategory.RawMaterial };
            arrange.Items.Add(item);
            var expected = new ExpectedSample
            {
                InspectionLotNumber = lot, Origin = "01", Item = item, BatchNumber = "B1", Plant = "1000",
                Status = ExpectedSampleStatus.Expected, CreatedAtUtc = Now,
            };
            arrange.ExpectedSamples.Add(expected);
            var message = new IntegrationInboxMessage
            {
                ExternalMessageId = lot, Type = ErpInboxService.TypeInspectionLotCancelled,
                Transport = IntegrationTransport.Rest, Status = IntegrationInboxStatus.Refused, ReceivedAtUtc = Now,
                PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lot, reason = "Cancelled by SAP" }),
            };
            arrange.IntegrationInboxMessages.Add(message);
            await arrange.SaveChangesAsync();
            inboxId = message.Id;
            expectedId = expected.Id;
        }
        await using (var act = fixture.CreateDbContext(clock))
        {
            var receipt = await Inbox(act, clock).ReprocessAsync(inboxId, fixture.SeededUserId);
            Assert.True(receipt.Accepted);
        }
        await using (var retry = fixture.CreateDbContext(clock))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => Inbox(retry, clock)
                .ReprocessAsync(inboxId, fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpInboxNotRefused, refusal.Code);
        }
        await using var verify = fixture.CreateDbContext(clock);
        var expectedRow = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == expectedId);
        Assert.Equal(ExpectedSampleStatus.Cancelled, expectedRow.Status);
        Assert.Equal(Now, expectedRow.CancelledAtUtc);
        var inboxRow = await verify.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxId);
        Assert.Equal(IntegrationInboxStatus.Processed, inboxRow.Status);
        Assert.Equal(expectedId, inboxRow.ResultId);
        Assert.Equal(Now, inboxRow.ProcessedAtUtc);
        var recordId = inboxId.ToString();
        var audit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.EntityId == recordId && a.ActionCode == "ERP_INBOX_REPROCESSED");
        Assert.Equal(nameof(IntegrationInboxMessage), audit.EntityName);
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Equal("ERP_INBOX_REPROCESSED", audit.Action);
        Assert.Equal(Now, audit.Timestamp);
        Assert.Contains(audit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Refused" && c.NewValue == "Processed");
    }

    [PostgresFact]
    public async Task ConcurrentReprocessHasOneWinnerAndSingleAudit()
    {
        var clock = new FixedClock();
        var lot = Guid.NewGuid().ToString("N");
        long inboxId;
        int expectedId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var item = new Item { Code = lot, Name = "ERP concurrent cancel item", Category = SampleCategory.RawMaterial };
            arrange.Items.Add(item);
            var expected = new ExpectedSample
            {
                InspectionLotNumber = lot, Origin = "01", Item = item, BatchNumber = "B1", Plant = "1000",
                Status = ExpectedSampleStatus.Expected, CreatedAtUtc = Now,
            };
            arrange.ExpectedSamples.Add(expected);
            var message = new IntegrationInboxMessage
            {
                ExternalMessageId = lot, Type = ErpInboxService.TypeInspectionLotCancelled,
                Transport = IntegrationTransport.Rest, Status = IntegrationInboxStatus.Refused, ReceivedAtUtc = Now,
                PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lot, reason = "Concurrent SAP cancel" }),
            };
            arrange.IntegrationInboxMessages.Add(message);
            await arrange.SaveChangesAsync();
            inboxId = message.Id;
            expectedId = expected.Id;
        }

        var arrived = 0;
        var startGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<bool> ReprocessAsync()
        {
            await using var act = fixture.CreateDbContext(clock);
            if (Interlocked.Increment(ref arrived) == 2)
                startGate.TrySetResult();
            await startGate.Task.WaitAsync(TimeSpan.FromSeconds(10));
            try
            {
                var receipt = await Inbox(act, clock).ReprocessAsync(inboxId, fixture.SeededUserId);
                Assert.True(receipt.Accepted);
                return true;
            }
            catch (BusinessRuleException refusal)
            {
                Assert.True(
                    refusal.Code is MessageCodes.ErpInboxReprocessChanged or MessageCodes.ErpInboxNotRefused,
                    $"Unexpected refusal code: {refusal.Code}");
                return false;
            }
        }

        var outcomes = await Task.WhenAll(Task.Run(ReprocessAsync), Task.Run(ReprocessAsync)).WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Single(outcomes, won => won);
        Assert.Single(outcomes, won => !won);

        await using var verify = fixture.CreateDbContext(clock);
        var expectedRow = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == expectedId);
        Assert.Equal(ExpectedSampleStatus.Cancelled, expectedRow.Status);
        var inboxRow = await verify.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxId);
        Assert.Equal(IntegrationInboxStatus.Processed, inboxRow.Status);
        var recordId = inboxId.ToString();
        var audit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.EntityId == recordId && a.ActionCode == "ERP_INBOX_REPROCESSED");
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Contains(audit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Refused" && c.NewValue == "Processed");
    }

    [PostgresFact]
    public async Task MonitorAndActionsEnforcePermissionsAndSectionScopeOverHttp()
    {
        var clock = new FixedClock();
        var tag = Guid.NewGuid().ToString("N")[..12];
        var lotA = $"LOTA-{tag}";
        var lotB = $"LOTB-{tag}";
        int sectionBId;
        int sampleAId;
        int sampleBId;
        long inboxAId;
        long inboxBId;
        long outboxAId;
        long outboxBId;
        long heldOutboxBId;
        long samplelessOutboxId;
        int taskBId;

        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var sectionB = new DocumentSection
            {
                DepartmentId = fixture.SeededDepartmentId,
                Name = $"ERP Scope B {tag}",
                Code = $"EB{tag[..6]}".ToUpperInvariant(),
                IsActive = true
            };
            var cause = new CauseOfTesting { Name = $"ERP HTTP {tag}", IsActive = true };
            var itemA = new Item { Code = $"IA-{tag}", Name = "Item A", Category = SampleCategory.RawMaterial };
            var itemB = new Item { Code = $"IB-{tag}", Name = "Item B", Category = SampleCategory.RawMaterial };
            arrange.DocumentSections.Add(sectionB);
            arrange.CausesOfTesting.Add(cause);
            arrange.Items.AddRange(itemA, itemB);
            await arrange.SaveChangesAsync();
            sectionBId = sectionB.Id;

            var sampleA = new Sample
            {
                ReferenceNumber = $"SA-{tag}",
                LabSectionId = fixture.SeededSectionId,
                ReceivedByUserId = fixture.SeededUserId,
                CauseOfTestingId = cause.Id,
                ItemId = itemA.Id,
            };
            var sampleB = new Sample
            {
                ReferenceNumber = $"SB-{tag}",
                LabSectionId = sectionBId,
                ReceivedByUserId = fixture.SeededUserId,
                CauseOfTestingId = cause.Id,
                ItemId = itemB.Id,
            };
            arrange.Samples.AddRange(sampleA, sampleB);
            await arrange.SaveChangesAsync();
            sampleAId = sampleA.Id;
            sampleBId = sampleB.Id;

            var expA = new ExpectedSample
            {
                InspectionLotNumber = lotA, Origin = "01", ItemId = itemA.Id, BatchNumber = "BA", Plant = "1000",
                Status = ExpectedSampleStatus.Received, SampleId = sampleAId,
                SectionIdsJson = JsonSerializer.Serialize(new[] { fixture.SeededSectionId }), CreatedAtUtc = Now,
            };
            var expB = new ExpectedSample
            {
                InspectionLotNumber = lotB, Origin = "01", ItemId = itemB.Id, BatchNumber = "BB", Plant = "2000",
                Status = ExpectedSampleStatus.Expected, SampleId = sampleBId,
                SectionIdsJson = JsonSerializer.Serialize(new[] { sectionBId }), CreatedAtUtc = Now,
            };
            arrange.ExpectedSamples.AddRange(expA, expB);
            await arrange.SaveChangesAsync();

            var inboxA = new IntegrationInboxMessage
            {
                ExternalMessageId = $"IN-A-{tag}", Type = ErpInboxService.TypeInspectionLot, Transport = IntegrationTransport.Rest,
                ReceivedAtUtc = Now, Status = IntegrationInboxStatus.Refused,
                PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lotA, apiKey = "secret-a" }),
            };
            var inboxB = new IntegrationInboxMessage
            {
                ExternalMessageId = $"IN-B-{tag}", Type = ErpInboxService.TypeInspectionLotCancelled, Transport = IntegrationTransport.Rest,
                ReceivedAtUtc = Now, Status = IntegrationInboxStatus.Refused,
                PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lotB, reason = "SAP cancel B", apiKey = "secret-b" }),
            };
            arrange.IntegrationInboxMessages.AddRange(inboxA, inboxB);

            var outboxA = Outbox(lotA);
            outboxA.SampleId = sampleAId;
            outboxA.PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lotA, decisionCode = "A", token = "secret-out-a" });
            var outboxB = Outbox(lotB);
            outboxB.SampleId = sampleBId;
            outboxB.PayloadJson = JsonSerializer.Serialize(new { inspectionLotNumber = lotB, decisionCode = "A", token = "secret-out-b" });
            var heldOutboxB = Outbox(lotB);
            heldOutboxB.SampleId = sampleBId;
            heldOutboxB.Status = IntegrationOutboxStatus.Held;
            heldOutboxB.HeldReason = "Missing mapping";
            var samplelessOutbox = Outbox($"NOLOT-{tag}");
            arrange.IntegrationOutboxMessages.AddRange(outboxA, outboxB, heldOutboxB, samplelessOutbox);

            var taskB = new ErpManualCorrectionTask
            {
                SampleId = sampleBId,
                InspectionLotNumber = lotB,
                CreatedAtUtc = Now,
                CreatedByUserId = fixture.SeededUserId,
                Reason = "Post-decision correction"
            };
            arrange.ErpManualCorrectionTasks.Add(taskB);

            await arrange.SaveChangesAsync();
            inboxAId = inboxA.Id;
            inboxBId = inboxB.Id;
            outboxAId = outboxA.Id;
            outboxBId = outboxB.Id;
            heldOutboxBId = heldOutboxB.Id;
            samplelessOutboxId = samplelessOutbox.Id;
            taskBId = taskB.Id;
        }

        await using var host = await StartHostAsync(clock);
        var (headAToken, _) = await IssueTokenAsync(
            host.App, RoleType.SectionHead, [PermissionConstants.ErpMonitor], sectionId: fixture.SeededSectionId);
        var (scopedOpsAToken, _) = await IssueTokenAsync(
            host.App, RoleType.SectionHead,
            [PermissionConstants.ErpMonitor, PermissionConstants.ErpConfigure, PermissionConstants.ErpApproveCorrection],
            sectionId: fixture.SeededSectionId);
        var (adminToken, adminId) = await IssueTokenAsync(
            host.App, RoleType.SystemAdministrator, PermissionConstants.SystemAdministratorGrants, sectionId: null);

        // 1. Section Head A can read in-scope Section A monitor endpoints (payload redacts secrets).
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/inbox/{inboxAId}/payload", headAToken))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var body = await resp.Content.ReadAsStringAsync();
            Assert.Contains(lotA, body);
            Assert.DoesNotContain("secret-a", body);
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/outbox/{outboxAId}/payload", headAToken))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var body = await resp.Content.ReadAsStringAsync();
            Assert.Contains(lotA, body);
            Assert.DoesNotContain("secret-out-a", body);
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/samples/{sampleAId}/unmapped-results", headAToken))
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        // 2. Section Head MUST NOT be able to retry, reprocess, release-hold, or close manual correction tasks.
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/outbox/{outboxAId}/retry", headAToken))
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/inbox/{inboxAId}/reprocess", headAToken))
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/outbox/{heldOutboxBId}/release-hold", headAToken,
            new { qaUsername = "x", qaPassword = "y", reason = "test" }))
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/manual-correction-tasks/{taskBId}/close", headAToken,
            new { comment = "test" }))
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);

        // 3. Out-of-scope Section B reads by ID are refused for Section Head A (and sampleless outbox is hidden).
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/inbox/{inboxBId}/payload", headAToken))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpInboxMessageNotFound, await resp.Content.ReadAsStringAsync());
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/outbox/{outboxBId}/payload", headAToken))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpOutboxMessageNotFound, await resp.Content.ReadAsStringAsync());
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/outbox/{samplelessOutboxId}/payload", headAToken))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpOutboxMessageNotFound, await resp.Content.ReadAsStringAsync());
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, $"/api/erp/samples/{sampleBId}/unmapped-results", headAToken))
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        using (var resp = await SendAsync(host.Client, HttpMethod.Get, "/api/erp/manual-correction-tasks", headAToken))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.DoesNotContain(lotB, await resp.Content.ReadAsStringAsync());
        }

        // 4. Even with Erp.Configure / Erp.ApproveCorrection, a section-scoped user cannot mutate out-of-scope Section B records.
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/inbox/{inboxBId}/reprocess", scopedOpsAToken))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpInboxMessageNotFound, await resp.Content.ReadAsStringAsync());
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/outbox/{outboxBId}/retry", scopedOpsAToken))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpOutboxMessageNotFound, await resp.Content.ReadAsStringAsync());
        }
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/manual-correction-tasks/{taskBId}/close", scopedOpsAToken,
            new { comment = "Out of scope" }))
        {
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
            Assert.Contains(MessageCodes.ErpManualTaskNotFound, await resp.Content.ReadAsStringAsync());
        }

        // Verify refused actions did not mutate DB state or create audit rows.
        await using (var assertUnchanged = fixture.CreateDbContext(clock))
        {
            Assert.Equal(IntegrationOutboxStatus.Failed,
                (await assertUnchanged.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxBId)).Status);
            Assert.Equal(IntegrationInboxStatus.Refused,
                (await assertUnchanged.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxBId)).Status);
            var outboxIds = new[] { outboxAId.ToString(), outboxBId.ToString() };
            var inboxIds = new[] { inboxAId.ToString(), inboxBId.ToString() };
            Assert.Empty(await assertUnchanged.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(IntegrationOutboxMessage) && outboxIds.Contains(a.EntityId) && a.ActionCode == "ERP_OUTBOX_MANUAL_RETRY")
                .ToListAsync());
            Assert.Empty(await assertUnchanged.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(IntegrationInboxMessage) && inboxIds.Contains(a.EntityId) && a.ActionCode == "ERP_INBOX_REPROCESSED")
                .ToListAsync());
        }

        // 5. SystemAdministrator (Erp.Configure + Sections.ViewAll) succeeds on retry and reprocess with attributable audits.
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/outbox/{outboxBId}/retry", adminToken))
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        using (var resp = await SendAsync(host.Client, HttpMethod.Post, $"/api/erp/inbox/{inboxBId}/reprocess", adminToken))
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var verify = fixture.CreateDbContext(clock);
        var retried = await verify.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxBId);
        Assert.Equal(IntegrationOutboxStatus.Pending, retried.Status);
        Assert.Equal(0, retried.Attempts);

        var reprocessed = await verify.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxBId);
        Assert.Equal(IntegrationInboxStatus.Processed, reprocessed.Status);

        var retryAudit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.EntityName == nameof(IntegrationOutboxMessage) && a.EntityId == outboxBId.ToString() && a.ActionCode == "ERP_OUTBOX_MANUAL_RETRY");
        Assert.Equal(adminId, retryAudit.UserId);
        Assert.Contains(retryAudit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Failed" && c.NewValue == "Pending");

        var reprocessAudit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage) && a.EntityId == inboxBId.ToString() && a.ActionCode == "ERP_INBOX_REPROCESSED");
        Assert.Equal(adminId, reprocessAudit.UserId);
        Assert.Contains(reprocessAudit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Refused" && c.NewValue == "Processed");
    }

    private sealed class TestApiHost(WebApplication app, HttpClient client) : IAsyncDisposable
    {
        public WebApplication App { get; } = app;
        public HttpClient Client { get; } = client;

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await App.StopAsync();
            await App.DisposeAsync();
        }
    }

    private async Task<TestApiHost> StartHostAsync(TimeProvider clock)
    {
        var cs = fixture.TestConnectionString!;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();

        var signingKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = signingKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));

        var frameworkHostedServices = builder.Services
            .Where(d => d.ServiceType == typeof(IHostedService))
            .ToHashSet();
        builder.Services.AddApplicationServices(builder.Configuration);
        for (var i = builder.Services.Count - 1; i >= 0; i--)
        {
            var descriptor = builder.Services[i];
            if (descriptor.ServiceType == typeof(IHostedService) && !frameworkHostedServices.Contains(descriptor))
                builder.Services.RemoveAt(i);
        }

        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.Replace(ServiceDescriptor.Singleton<ILabClock>(_ => new LabClock(clock, TimeZoneInfo.Utc)));

        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAgentAuthentication();
        builder.Services.AddMicroLimsClientAuthentication();
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
        {
            options.Filters.Add<ValidationFilter>();
            options.Filters.Add<MustChangePasswordFilter>();
        })
        .AddApplicationPart(typeof(ErpMonitorController).Assembly)
        .AddJsonOptions(options => ApiJsonOptions.Configure(options.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.MapControllers();
        await app.StartAsync();

        return new TestApiHost(app, app.GetTestClient());
    }

    private async Task<(string Token, int UserId)> IssueTokenAsync(
        WebApplication app,
        RoleType roleType,
        IEnumerable<string> permissionCodes,
        int? sectionId)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int roleId;
        int permVersion;
        int userId;
        var codes = permissionCodes.Distinct().ToArray();

        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var role = new Role
            {
                Name = $"ERP-MON-{roleType}-{uid}",
                Type = roleType,
                IsSystemRole = false,
                IsActive = true
            };
            arrangeDb.Roles.Add(role);
            await arrangeDb.SaveChangesAsync();

            var permIds = await arrangeDb.Permissions
                .Where(p => codes.Contains(p.Code))
                .Select(p => p.Id)
                .ToListAsync();
            foreach (var permId in permIds)
                arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
            await arrangeDb.SaveChangesAsync();

            roleId = role.Id;
            permVersion = role.PermissionVersion;

            var user = new User
            {
                FullName = $"ERP Mon {roleType} {uid}",
                Username = $"erp_mon_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("ErpMon123!"),
                RoleId = roleId,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();
            userId = user.Id;

            if (sectionId.HasValue)
            {
                arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
                {
                    UserId = userId,
                    DepartmentId = fixture.SeededDepartmentId,
                    SectionId = sectionId.Value
                });
                await arrangeDb.SaveChangesAsync();
            }
        }

        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(roleId);
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return (tokenService.IssueToken(userId.ToString(), roleType.ToString(), perms, roleId, permVersion), userId);
    }

    private static async Task<HttpResponseMessage> SendAsync(
        HttpClient client, HttpMethod method, string url, string token, object? body = null)
    {
        using var req = new HttpRequestMessage(method, url);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
            req.Content = JsonContent.Create(body);
        return await client.SendAsync(req);
    }

    private static IntegrationOutboxMessage Outbox(string lot) => new()
    {
        OrderingKey = lot, InspectionLotNumber = lot, Channel = IntegrationOutboxChannel.Erp, Type = "UsageDecision",
        Status = IntegrationOutboxStatus.Failed, MessageGuid = Guid.NewGuid(), Attempts = 3, PayloadJson = "{}",
        CreatedAtUtc = Now, NextAttemptAtUtc = Now, LastError = "Failed", PickedUpByAgentCode = "agent",
        PickedUpAtUtc = Now,
    };

    private static IntegrationOutboxDispatcher Dispatcher(MicroLimsDbContext db, TimeProvider time)
    {
        var config = new ConfigurationBuilder().Build();
        var router = new IntegrationChannelRouter(config, new RestErpTransport(new HttpClient(), config), new AgentFileErpTransport());
        return new IntegrationOutboxDispatcher(db, router, new UnusedStorage(),
            new AuditEventService(db, new DatabaseSequenceHelper(db), time), config, new LabClock(time, TimeZoneInfo.Utc));
    }

    private static ErpInboxService Inbox(MicroLimsDbContext db, TimeProvider time)
    {
        var clock = new LabClock(time, TimeZoneInfo.Utc);
        return new ErpInboxService(db, new AuditEventService(db, new DatabaseSequenceHelper(db), time), clock,
            new NotificationPublisher(db, time, config: null, clock: clock),
            new NotificationRecipients(db, new SegregationOfDutiesGuard(db)));
    }

    private sealed class UnusedStorage : MicroLIMS.Application.Abstractions.Storage.IFileStorageService
    {
        public Task<string> SaveAsync(byte[] content, string folder, string fileName) => throw new NotSupportedException();
        public Task<string> SaveAsync(string storageKey, byte[] content) => throw new NotSupportedException();
        public Task<byte[]> ReadAsync(string storageKey) => throw new NotSupportedException();
        public Task DeleteAsync(string storageKey) => throw new NotSupportedException();
    }
}
