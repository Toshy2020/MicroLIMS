using System.Data.Common;
using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using MicroLIMS.Application.Helpers;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ErpCorrectionPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    [PostgresFact]
    public async Task Customer_filter_is_in_the_query_and_counts_match()
    {
        var section = await _scenarios.SectionAsync();
        var approved = await _scenarios.InTestingAsync(section);
        var rejected = await _scenarios.InTestingAsync(section);
        var pending = await _scenarios.InTestingAsync(section);
        var other = await _scenarios.InTestingAsync(section);
        var unassigned = await _scenarios.InTestingAsync(section);
        var ids = new[] { approved.Sample.Id, rejected.Sample.Id, pending.Sample.Id, other.Sample.Id, unassigned.Sample.Id };
        var customer = await CreateCustomerAsync();
        var otherCustomer = await CreateCustomerAsync();
        await using (var arrange = fixture.CreateDbContext(Clock))
        {
            var rows = await arrange.Samples.Where(s => ids.Contains(s.Id)).ToDictionaryAsync(s => s.Id);
            rows[approved.Sample.Id].CustomerId = customer.Id;
            rows[approved.Sample.Id].Status = SampleStatus.Approved;
            rows[rejected.Sample.Id].CustomerId = customer.Id;
            rows[rejected.Sample.Id].Status = SampleStatus.Rejected;
            rows[pending.Sample.Id].CustomerId = customer.Id;
            rows[other.Sample.Id].CustomerId = otherCustomer.Id;
            rows[other.Sample.Id].Status = SampleStatus.Approved;
            rows[unassigned.Sample.Id].Status = SampleStatus.Approved;
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext(Clock);
        var query = act.Samples.AsNoTracking().Where(s => ids.Contains(s.Id));
        var principal = new PublicApiPrincipal(1, 1, ServiceAccountType.Customer, customer.Id);
        var scoped = PublicApiCustomerScope.Apply(query, principal);
        var sql = scoped.Select(s => s.Id).ToQueryString();
        var count = await scoped.CountAsync();
        var seen = await scoped.OrderBy(s => s.Id).Take(10).Select(s => s.Id).ToArrayAsync();
        Assert.Contains("WHERE", sql);
        Assert.Contains("""."CustomerId" =""", sql);
        Assert.Contains("""."Status" """, sql);
        Assert.Equal(2, count);
        Assert.Equal(new[] { approved.Sample.Id, rejected.Sample.Id }.Order(), seen);
        Assert.Equal(5, await PublicApiCustomerScope.Apply(query,
            principal with { AccountType = ServiceAccountType.Internal, CustomerId = null }).CountAsync());
        Assert.Equal(0, await PublicApiCustomerScope.Apply(query, principal with { CustomerId = null }).CountAsync());
    }

    [PostgresFact]
    public async Task Customer_change_before_decision_requires_reason_and_records_old_and_new_values()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.InTestingAsync(section);
        var customer = await CreateCustomerAsync();

        await using (var rejected = fixture.CreateDbContext(Clock))
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SampleCustomers(rejected).ChangeAsync(seed.Sample.Id, new(customer.Id, " "), reviewer.Id, null));
            Assert.Equal(MessageCodes.SampleCorrectionReasonRequired, error.Code);
        }

        const string reason = "Customer confirmed by intake";
        await using (var act = fixture.CreateDbContext(Clock))
            await SampleCustomers(act).ChangeAsync(seed.Sample.Id, new(customer.Id, reason), reviewer.Id, null);

        await using var verify = fixture.CreateDbContext(Clock);
        await AssertCustomerChangeAsync(verify, seed.Sample.Id, customer.Id, reviewer.Id, reason, SampleStatus.InTesting);
    }

    [PostgresFact]
    public async Task Non_SAP_customer_change_after_decision_requires_section_head_and_reason()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        var customer = await CreateCustomerAsync();
        await using (var arrange = fixture.CreateDbContext(Clock))
            await DecideAsync(arrange, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Reject);

        const string reason = "Correct the contract giver";
        await using (var rejected = fixture.CreateDbContext(Clock))
        {
            var error = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SampleCustomers(rejected).ChangeAsync(seed.Sample.Id, new(customer.Id, reason), reviewer.Id, null));
            Assert.Equal(MessageCodes.CustomerChangeSectionHeadRequired, error.Code);
        }

        await using (var act = fixture.CreateDbContext(Clock))
            await SampleCustomers(act).ChangeAsync(seed.Sample.Id, new(customer.Id, reason), head.Id, null);

        await using var verify = fixture.CreateDbContext(Clock);
        await AssertCustomerChangeAsync(verify, seed.Sample.Id, customer.Id, head.Id, reason, SampleStatus.Rejected);
        Assert.False(await verify.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityId == seed.Sample.Id &&
            s.EntityType == ReviewEntityTypes.Sample && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved));
    }

    [PostgresFact]
    public async Task Customer_change_after_SAP_decision_requires_QA_and_preserves_archived_certificate()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        var originalCustomer = await CreateCustomerAsync();
        var customer = await CreateCustomerAsync();
        var storage = new InMemoryFileStorageService();
        await using (var assign = fixture.CreateDbContext(Clock))
            await SampleCustomers(assign).ChangeAsync(seed.Sample.Id,
                new(originalCustomer.Id, "Assign the original contract giver"), head.Id, null);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");
        await using (var decide = fixture.CreateDbContext(Clock))
            await DecideAsync(decide, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve, storage);

        ArchivedRecord archive;
        uint signedVersion;
        await using (var snapshot = fixture.CreateDbContext(Clock))
        {
            archive = await snapshot.ArchivedRecords.AsNoTracking().SingleAsync(a =>
                a.EntityType == ReviewEntityTypes.Sample && a.EntityId == seed.Sample.Id);
            signedVersion = await snapshot.Samples.AsNoTracking().Where(s => s.Id == seed.Sample.Id)
                .Select(s => s.Version).SingleAsync();
        }

        Assert.Equal(originalCustomer.Id, archive.CustomerId);
        var archivedBytes = await storage.ReadAsync(archive.StoragePath);

        const string reason = "Correct the contract giver";
        SampleCustomerOutcome requested;
        await using (var submitDb = fixture.CreateDbContext(Clock))
        {
            submitDb.ExpectedVersion = signedVersion;
            requested = await SampleCustomers(submitDb).ChangeAsync(seed.Sample.Id, new(customer.Id, reason), head.Id, "127.0.0.1");
        }
        Assert.True(requested.Waiting);
        Assert.NotNull(requested.Request);
        await using (var whileWaiting = fixture.CreateDbContext(Clock))
        {
            var sample = await whileWaiting.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            Assert.Equal(signedVersion, sample.Version);
            Assert.Equal(originalCustomer.Id, sample.CustomerId);
        }

        const string qaReason = "QA verified the contract";
        await using (var act = fixture.CreateDbContext(Clock))
        {
            await SignatureRequests(act).SignAsync(new SignRequestCommand(
                requested.Request!.Id, requested.Request.Version, qa.Id, ActionGuardScenarios.Password, qaReason, "127.0.0.1"));
        }

        await using var verify = fixture.CreateDbContext(Clock);
        var persisted = await AssertCustomerChangeAsync(verify, seed.Sample.Id, customer.Id, head.Id, reason, SampleStatus.Approved, originalCustomer.Id);
        Assert.NotEqual(signedVersion, persisted.Version);
        var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s =>
            s.EntityType == nameof(SignatureRequest) && s.EntityId == requested.Request!.Id &&
            s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved);
        Assert.Equal(qa.Id, signature.UserId);
        Assert.Equal(ActionGuardScenarios.Now, signature.SignedAt);
        Assert.Contains($"[CustomerChange] (req #{requested.Request!.Id}, v{signedVersion}) {qaReason}", signature.Comment);
        var trail = await new ElectronicSignatureService(verify, Clock)
            .GetTrailAsync(ReviewEntityTypes.Sample, seed.Sample.Id);
        Assert.Equal("I approve this change to the ERP-linked sample after its final decision.",
            Assert.Single(trail, s => s.Meaning == nameof(SignatureMeaning.ErpCorrectionApproved)).MeaningText);
        var approvalAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.SampleId == seed.Sample.Id && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode);
        Assert.Equal(qa.Id, approvalAudit.UserId);
        Assert.Equal(qaReason, approvalAudit.Reason);
        var frozen = await verify.ArchivedRecords.AsNoTracking().SingleAsync(a =>
            a.EntityType == ReviewEntityTypes.Sample && a.EntityId == seed.Sample.Id);
        Assert.Equal(archive.Id, frozen.Id);
        Assert.Equal(archive.StoragePath, frozen.StoragePath);
        Assert.Equal(archive.ContentSha256, frozen.ContentSha256);
        Assert.Equal(originalCustomer.Id, frozen.CustomerId);
        Assert.Equal(archivedBytes, await storage.ReadAsync(frozen.StoragePath));

        var keys = new PublicV1PostgresTests(fixture);
        (PublicApiResource, int?)[] grants = [(PublicApiResource.Certificates, null), (PublicApiResource.Samples, null)];
        var a = await keys.KeyAsync(grants, ServiceAccountType.Customer, originalCustomer.Id);
        var b = await keys.KeyAsync(grants, ServiceAccountType.Customer, customer.Id);
        var (app, client) = await new ErpClientAndSchemaPostgresTests(fixture).StartHostAsync(Clock,
            configureServices: services => services.Replace(ServiceDescriptor.Singleton<IFileStorageService>(storage)));
        await using var host = app;
        using var http = client;
        var sampleRoute = $"/samples/{persisted.ReferenceNumber}";
        using var detailA = await PublicV1PostgresTests.SendAsync(http, a, sampleRoute);
        using var detailB = await PublicV1PostgresTests.SendAsync(http, b, sampleRoute);
        Assert.Equal(HttpStatusCode.NotFound, detailA.StatusCode);
        Assert.Equal(HttpStatusCode.OK, detailB.StatusCode);
        using var certificateA = await PublicV1PostgresTests.SendAsync(http, a, $"{sampleRoute}/certificate");
        using var certificateB = await PublicV1PostgresTests.SendAsync(http, b, $"{sampleRoute}/certificate");
        Assert.Equal(HttpStatusCode.OK, certificateA.StatusCode);
        Assert.Equal(archivedBytes, await certificateA.Content.ReadAsByteArrayAsync());
        Assert.Equal(HttpStatusCode.NotFound, certificateB.StatusCode);
    }

    [PostgresFact]
    public async Task Single_sample_read_names_a_retired_customer_only_for_those_who_may_change_it_in_its_section()
    {
        var section = await _scenarios.SectionAsync();
        var otherSection = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var outsider = await _scenarios.HeadAsync(otherSection);
        var seed = await _scenarios.InTestingAsync(section);
        var customer = await CreateCustomerAsync();
        await using (var arrange = fixture.CreateDbContext(Clock))
        {
            (await arrange.Samples.SingleAsync(s => s.Id == seed.Sample.Id)).CustomerId = customer.Id;
            (await arrange.Customers.SingleAsync(c => c.Id == customer.Id)).IsActive = false;
            await arrange.SaveChangesAsync();
            // The certificate setting stays off: this read does not depend on it.
            Assert.False(await arrange.SystemSettings.AsNoTracking()
                .AnyAsync(x => x.Key == MicroLIMS.Application.Services.SystemSettings.SystemSettingKeys.CertificatesShowCustomer && x.Value == "true"));
        }

        async Task<IActionResult> ReadAsync(int userId, params string[] permissions)
        {
            await using var db = fixture.CreateDbContext(Clock);
            var claims = permissions.Select(p => new Claim("permission", p))
                .Append(new Claim(ClaimTypes.NameIdentifier, userId.ToString()));
            var controller = new TestingWorkspaceController(new TestingWorkspaceService(db, new UserSectionScopeService(db)))
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(claims, "test")) }
                }
            };
            return await controller.GetOne(seed.Sample.Id);
        }
        static SampleDto Dto(IActionResult result) =>
            Assert.IsType<SampleDto>(Assert.IsType<ApiResponse<object>>(Assert.IsType<OkObjectResult>(result).Value).Data);

        var allowed = Dto(await ReadAsync(head.Id, PermissionConstants.SamplesCorrect));
        Assert.Equal(customer.Code, allowed.CustomerCode);
        Assert.Equal(customer.Name, allowed.CustomerName);

        var without = Dto(await ReadAsync(head.Id));
        Assert.Null(without.CustomerCode);
        Assert.Null(without.CustomerName);

        Assert.IsType<NotFoundObjectResult>(await ReadAsync(outsider.Id, PermissionConstants.SamplesCorrect));
    }

    private async Task<Customer> CreateCustomerAsync()
    {
        await using var arrange = fixture.CreateDbContext(Clock);
        var customer = new Customer { Code = $"C-{Guid.NewGuid():N}".ToUpperInvariant(), Name = "Customer" };
        arrange.Customers.Add(customer);
        await arrange.SaveChangesAsync();
        return customer;
    }

    private static SampleCustomerService SampleCustomers(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), SignatureRequests(db));

    private static async Task<Sample> AssertCustomerChangeAsync(MicroLimsDbContext db,
        int sampleId, int customerId, int userId, string reason, SampleStatus status, int? previousCustomerId = null)
    {
        var sample = await db.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal(customerId, sample.CustomerId);
        Assert.Equal(status, sample.Status);
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.SampleId == sampleId && a.EntityName == nameof(Sample) && a.Action == "Update" && a.Reason == reason);
        Assert.Equal(userId, audit.UserId);
        Assert.Equal(ActionGuardScenarios.Now, audit.Timestamp);
        using var previous = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
        using var current = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
        var previousCustomer = previous.RootElement.GetProperty(nameof(Sample.CustomerId));
        if (previousCustomerId is int expectedPrevious)
            Assert.Equal(expectedPrevious, previousCustomer.GetInt32());
        else
            Assert.Equal(JsonValueKind.Null, previousCustomer.ValueKind);
        Assert.Equal(customerId, current.RootElement.GetProperty(nameof(Sample.CustomerId)).GetInt32());
        return sample;
    }

    [PostgresFact]
    public Task Every_post_decision_change_path_requires_qa_approval() =>
        PostgresCases.RunAsync(["VoidApproved", "VoidRejected", "ReopenApproved"], async path =>
        {
            var section1 = await _scenarios.SectionAsync();
            var section2 = await _scenarios.SectionAsync();
            var reviewer = await _scenarios.ReviewerAsync(section1);
            var head = await _scenarios.HeadAsync(section1, section2);
            var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
            await SeedMappedResultAsync(section1, seed.Orders[0]);
            var targetStatus = path == "VoidRejected" ? SampleStatus.Rejected : SampleStatus.Approved;
            var decision = path == "VoidRejected" ? ApprovalDecision.Reject : ApprovalDecision.Approve;
            await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, targetStatus, targetStatus == SampleStatus.Approved ? "A" : "R");

            await using (var decideDb = fixture.CreateDbContext(Clock))
                await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, decision);

            await using (var actDb = fixture.CreateDbContext(Clock))
            {
                SignatureRequestDto? request;
                if (path == "ReopenApproved")
                {
                    var added = await AddLaboratory(actDb).AddAsync(seed.Sample.Id, section2.Id, head.Id, ActionGuardScenarios.Password,
                        "Add lab without QA", "127.0.0.1");
                    Assert.True(added.Waiting);
                    request = added.Request;
                }
                else
                {
                    var outcome = await SampleCorrection(actDb).VoidAsync(seed.Sample.Id, "Void without QA", ActionGuardScenarios.Password,
                        head.Id, "127.0.0.1");
                    Assert.True(outcome.Waiting);
                    request = outcome.Request;
                }
                Assert.Equal(SignatureRequestStatus.Waiting, request!.Status);
            }

            await using var assertDb = fixture.CreateDbContext(Clock);
            var persisted = await assertDb.Samples.AsNoTracking()
                .Include(s => s.TestOrders)
                .SingleAsync(s => s.Id == seed.Sample.Id);
            Assert.Equal(targetStatus, persisted.Status);
            Assert.Single(persisted.TestOrders);
            Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
                .Where(t => t.SampleId == seed.Sample.Id).ToListAsync());
            Assert.False(await assertDb.ElectronicSignatures.AsNoTracking()
                .AnyAsync(s => s.EntityId == seed.Sample.Id && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved));
            var messages = await MessagesAsync(assertDb, seed.Sample.Id);
            Assert.Equal(3, messages.Count);
            // A waiting request holds the sample's SAP messages, in the requester's name, until QA decides.
            Assert.All(messages, m =>
            {
                Assert.Equal(IntegrationOutboxStatus.Held, m.Status);
                Assert.Equal(head.Id, m.HeldByUserId);
                Assert.StartsWith("Pending QA request #", m.HeldReason);
            });
        });

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-006")]
    public async Task Void_with_qa_approval_holds_undelivered_outbox_creates_one_task_and_audits()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        var lot = await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        long deliveredId;
        long sendingId;
        long failedId;
        long pendingId;
        uint versionBeforeVoid;
        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var sample = await arrangeDb.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            versionBeforeVoid = sample.Version;

            var rows = await arrangeDb.IntegrationOutboxMessages
                .Where(m => m.SampleId == seed.Sample.Id)
                .OrderBy(m => m.Id)
                .ToListAsync();
            // UsageDecision -> Delivered (must stay immutable)
            rows[0].Status = IntegrationOutboxStatus.Delivered;
            rows[0].DeliveredAtUtc = ActionGuardScenarios.Now;
            deliveredId = rows[0].Id;
            // Results -> Sending (picked up by agent; must become Held and clear pickup)
            rows[1].Status = IntegrationOutboxStatus.Sending;
            rows[1].PickedUpByAgentCode = "AGENT-01";
            rows[1].PickedUpAtUtc = ActionGuardScenarios.Now;
            sendingId = rows[1].Id;
            // Certificate -> Failed (must become Held)
            rows[2].Status = IntegrationOutboxStatus.Failed;
            rows[2].LastError = "timeout";
            failedId = rows[2].Id;

            // Configuration-held row for the same sample (void must take ownership).
            var extraPending = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp,
                OrderingKey = lot,
                InspectionLotNumber = lot,
                SampleId = seed.Sample.Id,
                Type = "Results",
                PayloadJson = "{}",
                MessageGuid = Guid.NewGuid(),
                Status = IntegrationOutboxStatus.Held,
                HeldReason = "Configuration hold",
                CreatedAtUtc = ActionGuardScenarios.Now,
                NextAttemptAtUtc = ActionGuardScenarios.Now
            };
            arrangeDb.IntegrationOutboxMessages.Add(extraPending);
            await arrangeDb.SaveChangesAsync();
            pendingId = extraPending.Id;
        }

        SampleVoidOutcome voidOutcome;
        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            voidOutcome = await SampleCorrection(actDb).VoidAsync(
                seed.Sample.Id,
                "Container damaged in retention",
                ActionGuardScenarios.Password,
                head.Id,
                "10.0.0.5");
        }
        Assert.True(voidOutcome.Waiting);
        Assert.NotNull(voidOutcome.Request);
        var voidReqId = voidOutcome.Request!.Id;
        await using (var signDb = fixture.CreateDbContext(Clock))
        {
            await SignatureRequests(signDb).SignAsync(new SignRequestCommand(
                voidReqId, voidOutcome.Request.Version, qa.Id, ActionGuardScenarios.Password, "QA approves voiding", "10.0.0.6"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var persistedSample = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
        Assert.Equal(SampleStatus.Voided, persistedSample.Status);

        var qaSig = await assertDb.ElectronicSignatures.AsNoTracking()
            .SingleAsync(s => s.EntityType == nameof(SignatureRequest)
                && s.EntityId == voidReqId
                && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved);
        Assert.Equal(qa.Id, qaSig.UserId);
        Assert.Contains($"v{versionBeforeVoid}", qaSig.Comment ?? "");
        Assert.Contains("Void", qaSig.Comment ?? "");

        var voidSig = await assertDb.ElectronicSignatures.AsNoTracking()
            .SingleAsync(s => s.EntityType == nameof(SignatureRequest)
                && s.EntityId == voidReqId
                && s.MeaningOfSignature == SignatureMeaning.SampleVoidRequested);
        Assert.Equal(head.Id, voidSig.UserId);

        var outbox = await assertDb.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.SampleId == seed.Sample.Id)
            .ToDictionaryAsync(m => m.Id);
        Assert.Equal(IntegrationOutboxStatus.Delivered, outbox[deliveredId].Status);
        Assert.Null(outbox[deliveredId].HeldByUserId);

        foreach (var heldId in new[] { sendingId, failedId, pendingId })
        {
            Assert.Equal(IntegrationOutboxStatus.Held, outbox[heldId].Status);
            Assert.Equal(qa.Id, outbox[heldId].HeldByUserId);
            Assert.Contains("QA approves voiding", outbox[heldId].HeldReason ?? "");
            Assert.Null(outbox[heldId].PickedUpByAgentCode);
            Assert.Null(outbox[heldId].PickedUpAtUtc);
        }

        var task = await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .SingleAsync(t => t.SampleId == seed.Sample.Id);
        Assert.Equal(lot, task.InspectionLotNumber);
        Assert.Equal(qa.Id, task.CreatedByUserId);
        Assert.StartsWith("QA approves voiding", task.Reason);
        var possibleDelivery = FormattableString.Invariant($"{sendingId} (Results)");
        Assert.Contains(possibleDelivery, task.Reason);
        Assert.Contains("may already have been delivered", task.Reason);
        Assert.Null(task.ClosedAtUtc);

        var qaAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.SampleId == seed.Sample.Id && a.ActionCode == "ERP_POST_DECISION_CORRECTION_APPROVED");
        Assert.Equal(qa.Id, qaAudit.UserId);
        var deliveryChange = await assertDb.AuditEventChanges.AsNoTracking().SingleAsync(c =>
            c.AuditLogId == qaAudit.Id && c.FieldName == "PossibleDelivery");
        Assert.Contains(possibleDelivery, deliveryChange.NewValue);

        await using (var closeDb = fixture.CreateDbContext(Clock))
            await ErpCorrection(closeDb).CloseManualCorrectionTaskAsync(task.Id, qa.Id, "SAP corrected");

        await using (var releaseDb = fixture.CreateDbContext(Clock))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(releaseDb).ReleaseHeldOutboxMessageAsync(pendingId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Try releasing the voided sample", null));
            Assert.Equal(MessageCodes.ErpOutboxReleaseSampleNotDecided, refused.Code);
        }

        Assert.Equal(IntegrationOutboxStatus.Held, await assertDb.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.Id == pendingId).Select(m => m.Status).SingleAsync());
        Assert.False(await assertDb.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
            s.EntityType == nameof(IntegrationOutboxMessage) && s.EntityId == pendingId
            && s.MeaningOfSignature == SignatureMeaning.ErpHeldMessageReleased));

        var voidAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.SampleId == seed.Sample.Id && a.ActionCode == SampleCorrectionService.VoidedActionCode);
        Assert.Equal(head.Id, voidAudit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-006")]
    public async Task Reopen_with_qa_approval_holds_outbox_creates_task_and_redecision_writes_no_new_outbox_rows()
    {
        var section1 = await _scenarios.SectionAsync();
        var section2 = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section1);
        var reviewer2 = await _scenarios.ReviewerAsync(section2);
        var head = await _scenarios.HeadAsync(section1, section2);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
        await SeedMappedResultAsync(section1, seed.Orders[0]);
        await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, ApprovalDecision.Approve);

        await using (var reopenDb = fixture.CreateDbContext(Clock))
        {
            await AddLabSignedAsync(reopenDb, seed.Sample.Id, section2.Id, head, qa, "Add micro lab", "QA approves adding lab");
        }

        await using (var verifyReopen = fixture.CreateDbContext(Clock))
        {
            var reopened = await verifyReopen.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            Assert.Equal(SampleStatus.InTesting, reopened.Status);
            var messages = await MessagesAsync(verifyReopen, seed.Sample.Id);
            Assert.Equal(3, messages.Count);
            Assert.All(messages, m =>
            {
                Assert.Equal(IntegrationOutboxStatus.Held, m.Status);
                Assert.Equal(qa.Id, m.HeldByUserId);
            });
            Assert.Single(await verifyReopen.ErpManualCorrectionTasks.AsNoTracking()
                .Where(t => t.SampleId == seed.Sample.Id && t.ClosedAtUtc == null).ToListAsync());
        }

        // Complete second section and re-decide -> must NOT create new outbox rows.
        var analyst2 = await _scenarios.AnalystAsync(section2);
        int order2Id;
        await using (var prepSecondDecision = fixture.CreateDbContext(Clock))
        {
            var order2 = await prepSecondDecision.TestOrders
                .SingleAsync(o => o.SampleId == seed.Sample.Id && o.SectionId == section2.Id);
            order2Id = order2.Id;
            order2.Status = ApprovalStatus.Reviewed;
            order2.CurrentStep = WorkflowStep.Reviewed;
            var signoff2 = await prepSecondDecision.SampleSectionSignoffs
                .SingleAsync(s => s.SampleId == seed.Sample.Id && s.SectionId == section2.Id);
            signoff2.Status = SectionSignoffStatus.UnderApproval;
            signoff2.ReviewedByUserId = reviewer2.Id;
            signoff2.ReviewedAt = ActionGuardScenarios.Now;
            var sample = await prepSecondDecision.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
            sample.Status = SampleStatus.UnderApproval;
            await prepSecondDecision.SaveChangesAsync();
        }
        await _scenarios.AnalysisAsync(order2Id, analyst2);

        await using (var reDecideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(reDecideDb, seed.Sample.Id, head.Id, section2.Id, ApprovalDecision.Approve);

        await using var finalAssert = fixture.CreateDbContext(Clock);
        var finalSample = await finalAssert.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
        Assert.Equal(SampleStatus.Approved, finalSample.Status);
        var finalMessages = await MessagesAsync(finalAssert, seed.Sample.Id);
        Assert.Equal(3, finalMessages.Count);
    }

    [PostgresFact]
    public async Task Second_post_decision_change_does_not_duplicate_open_manual_task()
    {
        var section1 = await _scenarios.SectionAsync();
        var section2 = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section1);
        var head = await _scenarios.HeadAsync(section1, section2);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
        await SeedMappedResultAsync(section1, seed.Orders[0]);
        await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, ApprovalDecision.Approve);

        // 1st post-decision change: reopen
        await using (var reopenDb = fixture.CreateDbContext(Clock))
        {
            await AddLabSignedAsync(reopenDb, seed.Sample.Id, section2.Id, head, qa, "Add lab", "First QA approval");
        }

        // 2nd post-decision change (while InTesting, UsageDecision outbox row already exists -> gate still queues request!): void
        SampleVoidOutcome voidOutcome;
        await using (var voidSubmit = fixture.CreateDbContext(Clock))
        {
            voidOutcome = await SampleCorrection(voidSubmit).VoidAsync(seed.Sample.Id, "Void after reopen", ActionGuardScenarios.Password,
                head.Id, "10.0.0.7");
        }
        Assert.True(voidOutcome.Waiting);
        Assert.NotNull(voidOutcome.Request);

        await using (var voidSign = fixture.CreateDbContext(Clock))
        {
            await SignatureRequests(voidSign).SignAsync(new SignRequestCommand(
                voidOutcome.Request!.Id, voidOutcome.Request.Version, qa.Id, ActionGuardScenarios.Password, "Second QA approval", "10.0.0.7"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var openTasks = await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == seed.Sample.Id && t.ClosedAtUtc == null)
            .ToListAsync();
        Assert.Single(openTasks);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-006")]
    public async Task Qa_self_approval_original_approver_non_qa_signer_wrong_password_and_stale_version_refused()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var admin = await _scenarios.UserAsync(RoleType.SystemAdministrator, []);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        // 1. Self-approval (qaUser == requester)
        SampleVoidOutcome selfReq;
        await using (var selfSubmit = fixture.CreateDbContext(Clock))
            selfReq = await SampleCorrection(selfSubmit).VoidAsync(seed.Sample.Id, "Self void", ActionGuardScenarios.Password, qa.Id, "10.0.0.8");
        Assert.True(selfReq.Waiting);
        await using (var selfSign = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SignatureRequests(selfSign).SignAsync(new SignRequestCommand(
                    selfReq.Request!.Id, selfReq.Request.Version, qa.Id, ActionGuardScenarios.Password, "Self approve", "10.0.0.8")));
            Assert.Equal(MessageCodes.SignatureRequestSelfDecisionRefused, ex.Code);
        }
        await using (var withdrawSelf = fixture.CreateDbContext(Clock))
            await SignatureRequests(withdrawSelf).WithdrawAsync(new RefuseOrWithdrawCommand(
                selfReq.Request!.Id, selfReq.Request.Version, qa.Id, "Cleanup"));

        // The original approver is in place before the request is made, so the request stays current.
        var qaOriginalApprover = await CreateQaWithErpApprovalAsync();
        await using (var origSetup = fixture.CreateDbContext(Clock))
        {
            var s = await origSetup.Samples.Include(x => x.SectionSignoffs).SingleAsync(x => x.Id == seed.Sample.Id);
            s.ApprovedByUserId = qaOriginalApprover.Id;
            await origSetup.SaveChangesAsync();
        }
        // Submit a void request by head for the remaining signer checks.
        SampleVoidOutcome headReq;
        await using (var headSubmit = fixture.CreateDbContext(Clock))
            headReq = await SampleCorrection(headSubmit).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password, head.Id, "10.0.0.8");
        Assert.True(headReq.Waiting);

        // 2. Non-QA signer (SectionHead and SystemAdministrator)
        foreach (var nonQa in new[] { head, admin })
        {
            await using var nonQaDb = fixture.CreateDbContext(Clock);
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SignatureRequests(nonQaDb).SignAsync(new SignRequestCommand(
                    headReq.Request!.Id, headReq.Request.Version, nonQa.Id, ActionGuardScenarios.Password, "Not QA", "10.0.0.8")));
            // The head is the requester; the administrator simply lacks the permission.
            Assert.Equal(nonQa.Id == head.Id
                ? MessageCodes.SignatureRequestSelfDecisionRefused
                : MessageCodes.SignatureRequestUnauthorized, ex.Code);
        }

        // 3. Original approver holding Erp.ApproveCorrection (role-change loophole)
        await using (var origDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SignatureRequests(origDb).SignAsync(new SignRequestCommand(
                    headReq.Request!.Id, headReq.Request.Version, qaOriginalApprover.Id, ActionGuardScenarios.Password, "Was approver", "10.0.0.8")));
            Assert.Equal(MessageCodes.SignatureRequestOriginalApproverRefused, ex.Code);
        }

        // 4. Wrong QA password -> SignatureVerificationException + SignatureFailed logged, nothing mutated
        await using (var wrongPwDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                SignatureRequests(wrongPwDb).SignAsync(new SignRequestCommand(
                    headReq.Request!.Id, headReq.Request.Version, qa.Id, "WrongPassword!99", "Wrong password", "10.0.0.8")));
        }

        await using (var checkWrongPw = fixture.CreateDbContext(Clock))
        {
            Assert.True(await checkWrongPw.AuditLogs.AsNoTracking()
                .AnyAsync(a => a.UserId == qa.Id && a.Action == "SignatureFailed"));
            Assert.Equal(SampleStatus.Approved, await checkWrongPw.Samples.AsNoTracking()
                .Where(s => s.Id == seed.Sample.Id).Select(s => s.Status).SingleAsync());
        }

        // 5. Stale request version -> DbUpdateConcurrencyException
        await using (var staleDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                SignatureRequests(staleDb).SignAsync(new SignRequestCommand(
                    headReq.Request!.Id, 999999999u, qa.Id, ActionGuardScenarios.Password, "Stale version", "10.0.0.8")));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.Equal(SampleStatus.Approved, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == seed.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == seed.Sample.Id).ToListAsync());
    }

    [PostgresFact]
    public async Task Non_sap_and_pre_decision_sap_samples_bypass_gate()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);

        // A legacy lot number without an ExpectedSample link does not make the sample SAP-linked.
        var nonSap = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, nonSap.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        await using (var arrangeNonSap = fixture.CreateDbContext(Clock))
        {
            var sample = await arrangeNonSap.Samples.SingleAsync(s => s.Id == nonSap.Sample.Id);
            Assert.Null(sample.ExpectedSampleId);
            sample.InspectionLotNumber = $"LEGACY-{sample.Id}";
            await arrangeNonSap.SaveChangesAsync();
        }

        await using (var voidNonSap = fixture.CreateDbContext(Clock))
        {
            var r = await SampleCorrection(voidNonSap).VoidAsync(nonSap.Sample.Id, "Non-SAP void", ActionGuardScenarios.Password,
                head.Id, "10.0.0.9");
            Assert.False(r.Waiting);
        }

        // Pre-decision SAP-linked sample (InTesting)
        var preSap = await _scenarios.SampleAsync(section, SampleStatus.InTesting, ApprovalStatus.Pending,
            WorkflowStep.Waiting, SectionSignoffStatus.InTesting);
        await LinkAsync(preSap.Sample.Id, SampleStatus.Approved, "A");

        await using (var voidPreSap = fixture.CreateDbContext(Clock))
        {
            var r = await SampleCorrection(voidPreSap).VoidAsync(preSap.Sample.Id, "Pre-decision SAP void", ActionGuardScenarios.Password,
                head.Id, "10.0.0.9");
            Assert.False(r.Waiting);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == nonSap.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == preSap.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == nonSap.Sample.Id || t.SampleId == preSap.Sample.Id).ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-007")]
    public async Task Held_message_release_requires_qa_signature_and_refuses_open_task_or_missing_certificate()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var admin = await _scenarios.UserAsync(RoleType.SystemAdministrator, []);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve, new FailingStorage());

        // Prepare a QA-owned hold on a still-decided sample to exercise release itself.
        // The final-decision hook already held the incomplete certificate.
        await using (var holdDb = fixture.CreateDbContext(Clock))
            await HoldAsync(holdDb, seed.Sample.Id, head.Id, qa);

        long usageDecisionId;
        long certificateId;
        int taskId;
        await using (var readDb = fixture.CreateDbContext(Clock))
        {
            var msgs = await MessagesAsync(readDb, seed.Sample.Id);
            usageDecisionId = msgs[0].Id;
            certificateId = msgs[2].Id;
            taskId = (await readDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == seed.Sample.Id)).Id;
        }

        // 1. Non-QA caller refused
        foreach (var nonQa in new[] { head, admin })
        {
            await using var nonQaDb = fixture.CreateDbContext(Clock);
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                ErpCorrection(nonQaDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, nonQa.Id, nonQa.Username,
                    ActionGuardScenarios.Password, "Not QA", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpCorrectionApproverUnauthorized, ex.Code);
        }

        // 2. Refused while an open manual correction task exists
        await using (var openTaskDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(openTaskDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Try release with open task", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxReleaseOpenTaskExists, ex.Code);
        }

        // Close manual correction task
        await using (var closeTaskDb = fixture.CreateDbContext(Clock))
            await ErpCorrection(closeTaskDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Corrected in SAP manually");

        // 3. Refused for Certificate with missing attachment
        await using (var certDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(certDb).ReleaseHeldOutboxMessageAsync(certificateId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Try release missing cert", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxReleaseCertificateIncomplete, ex.Code);
        }

        // 4. Wrong QA password refused
        await using (var wrongPwDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                ErpCorrection(wrongPwDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    "WrongPassword!99", "Wrong pw", "10.0.0.10"));
        }

        // 5. Valid QA release with e-signature succeeds
        await using (var releaseDb = fixture.CreateDbContext(Clock))
        {
            var dto = await ErpCorrection(releaseDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                ActionGuardScenarios.Password, "SAP verified, release message", "10.0.0.10");
            Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
            Assert.False(dto.PayloadRebuilt);
        }

        // 6. Releasing a non-Held message (now Pending) is refused
        await using (var notHeldDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(notHeldDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Release again", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxNotHeld, ex.Code);
        }

        await using (var assertDb = fixture.CreateDbContext(Clock))
        {
            var released = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == usageDecisionId);
            Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
            Assert.Null(released.HeldByUserId);
            Assert.Null(released.HeldReason);

            var sig = await assertDb.ElectronicSignatures.AsNoTracking()
                .SingleAsync(s => s.EntityType == nameof(IntegrationOutboxMessage)
                    && s.EntityId == (int)usageDecisionId
                    && s.MeaningOfSignature == SignatureMeaning.ErpHeldMessageReleased);
            Assert.Equal(qa.Id, sig.UserId);
            var trail = await new ElectronicSignatureService(assertDb, Clock)
                .GetTrailAsync(nameof(IntegrationOutboxMessage), (int)usageDecisionId);
            Assert.Equal("I approve releasing this held ERP message for delivery.", Assert.Single(trail).MeaningText);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.ActionCode == "ERP_OUTBOX_HOLD_RELEASED" && a.EntityId == usageDecisionId.ToString());
            Assert.Equal(qa.Id, audit.UserId);
        }

        // 7. Dispatcher claims & delivers the released row
        var transport = new StubErpTransport();
        await using (var dispatchDb = fixture.CreateDbContext(Clock))
        {
            var dispatcher = new IntegrationOutboxDispatcher(
                dispatchDb,
                new StubChannelRouter(transport),
                new InMemoryFileStorageService(),
                new AuditEventService(dispatchDb, new DatabaseSequenceHelper(dispatchDb), Clock),
                new ConfigurationBuilder().Build(),
                new LabClock(Clock, LabClock.Default.LabTimeZone));
            await dispatcher.DispatchBatchAsync(100);
        }

        await using var afterDispatch = fixture.CreateDbContext(Clock);
        var delivered = await afterDispatch.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == usageDecisionId);
        Assert.Equal(IntegrationOutboxStatus.Delivered, delivered.Status);
        Assert.Contains(usageDecisionId, transport.SentIds);

        await using var lateDb = fixture.CreateDbContext(Clock);
        var late = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            ErpCorrection(lateDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                ActionGuardScenarios.Password, "Release after delivery", null));
        Assert.Equal(MessageCodes.ErpOutboxNotHeld, late.Code);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-007")]
    public async Task Held_message_rebuild_on_release_refuses_while_unmapped_and_succeeds_after_mapping_fixed()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await _scenarios.AnalysisAsync(seed.Orders[0].Id, analyst);
        await LinkWithoutDecisionMappingAsync(seed.Sample.Id);

        // Temporarily deactivate any Approved decision mapping so UsageDecision is held by ErpFinalDecisionHook
        List<int> deactivatedDecisionIds;
        await using (var prepDb = fixture.CreateDbContext(Clock))
        {
            var active = await prepDb.ErpDecisionMappings
                .Where(m => m.Decision == nameof(SampleStatus.Approved) && m.IsActive)
                .ToListAsync();
            deactivatedDecisionIds = active.Select(m => m.Id).ToList();
            foreach (var m in active)
                m.IsActive = false;
            await prepDb.SaveChangesAsync();
        }

        try
        {
            await using (var decideDb = fixture.CreateDbContext(Clock))
                await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

            long decisionMsgId;
            long resultsMsgId;
            await using (var readDb = fixture.CreateDbContext(Clock))
            {
                var msgs = await MessagesAsync(readDb, seed.Sample.Id);
                Assert.Equal(IntegrationOutboxStatus.Held, msgs[0].Status);
                Assert.Null(msgs[0].HeldByUserId);
                Assert.Equal(IntegrationOutboxStatus.Held, msgs[1].Status);
                Assert.Null(msgs[1].HeldByUserId);
                decisionMsgId = msgs[0].Id;
                resultsMsgId = msgs[1].Id;
            }

            // Still unmapped -> release MUST be refused with same hold code
            await using (var refuseDecisionDb = fixture.CreateDbContext(Clock))
            {
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    ErpCorrection(refuseDecisionDb).ReleaseHeldOutboxMessageAsync(decisionMsgId, qa.Id, qa.Username,
                        ActionGuardScenarios.Password, "Try before mapping", "10.0.0.11"));
                Assert.Equal(MessageCodes.ErpDecisionMappingMissing, ex.Code);
            }
            await using (var refuseResultsDb = fixture.CreateDbContext(Clock))
            {
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    ErpCorrection(refuseResultsDb).ReleaseHeldOutboxMessageAsync(resultsMsgId, qa.Id, qa.Username,
                        ActionGuardScenarios.Password, "Try before mapping", "10.0.0.11"));
                Assert.Equal(MessageCodes.ErpResultsNoMappedResults, ex.Code);
            }

            // Fix both mappings
            await using (var fixDb = fixture.CreateDbContext(Clock))
            {
                if (deactivatedDecisionIds.Count > 0)
                {
                    var existing = await fixDb.ErpDecisionMappings
                        .FirstAsync(m => m.Id == deactivatedDecisionIds[0]);
                    existing.IsActive = true;
                    existing.SapCode = "A-FIXED";
                }
                else
                {
                    fixDb.ErpDecisionMappings.Add(new ErpDecisionMapping
                    {
                        Decision = nameof(SampleStatus.Approved),
                        SapCode = "A-FIXED",
                        IsActive = true
                    });
                }
                fixDb.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
                {
                    TestCode = seed.Orders[0].TestCode,
                    ParameterName = "Result",
                    Characteristic = "CH-REBUILT",
                    IsActive = true
                });
                await fixDb.SaveChangesAsync();
            }

            // Release both -> rebuilds payload from recorded data through current mapping
            await using (var relDecisionDb = fixture.CreateDbContext(Clock))
            {
                var dto = await ErpCorrection(relDecisionDb).ReleaseHeldOutboxMessageAsync(decisionMsgId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Decision mapping fixed", "10.0.0.11");
                Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
                Assert.True(dto.PayloadRebuilt);
            }
            await using (var relResultsDb = fixture.CreateDbContext(Clock))
            {
                var dto = await ErpCorrection(relResultsDb).ReleaseHeldOutboxMessageAsync(resultsMsgId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Characteristic mapping fixed", "10.0.0.11");
                Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
                Assert.True(dto.PayloadRebuilt);
            }

            await using var assertDb = fixture.CreateDbContext(Clock);
            var rebuiltDecision = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == decisionMsgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, rebuiltDecision.Status);
            using (var doc = JsonDocument.Parse(rebuiltDecision.PayloadJson))
                Assert.Equal("A-FIXED", doc.RootElement.GetProperty("decisionCode").GetString());

            var rebuiltResults = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == resultsMsgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, rebuiltResults.Status);
            using (var doc = JsonDocument.Parse(rebuiltResults.PayloadJson))
            {
                var item = Assert.Single(doc.RootElement.GetProperty("results").EnumerateArray());
                Assert.Equal("CH-REBUILT", item.GetProperty("characteristic").GetString());
                Assert.Equal("2.5", item.GetProperty("value").GetString());
            }
        }
        finally
        {
            if (deactivatedDecisionIds.Count > 0)
            {
                await using var restoreDb = fixture.CreateDbContext(Clock);
                foreach (var id in deactivatedDecisionIds)
                {
                    var m = await restoreDb.ErpDecisionMappings.SingleOrDefaultAsync(x => x.Id == id);
                    if (m is not null) m.IsActive = true;
                }
                await restoreDb.SaveChangesAsync();
            }
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-006")]
    public async Task Manual_correction_task_closed_by_qa_with_comment_and_guards_enforced()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        SampleVoidOutcome voidTaskOutcome;
        await using (var voidDb = fixture.CreateDbContext(Clock))
        {
            voidTaskOutcome = await SampleCorrection(voidDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password, head.Id, "10.0.0.12");
        }
        await using (var signTaskDb = fixture.CreateDbContext(Clock))
        {
            await SignatureRequests(signTaskDb).SignAsync(new SignRequestCommand(
                voidTaskOutcome.Request!.Id, voidTaskOutcome.Request.Version, qa.Id, ActionGuardScenarios.Password, "Need manual SAP update", "10.0.0.12"));
        }

        int taskId;
        uint taskVersion;
        await using (var readDb = fixture.CreateDbContext(Clock))
        {
            var task = await readDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == seed.Sample.Id);
            taskId = task.Id;
            taskVersion = task.Version;
        }

        // Non-QA refused
        await using (var nonQaDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                ErpCorrection(nonQaDb).CloseManualCorrectionTaskAsync(taskId, head.Id, "Head closing"));
            Assert.Equal(MessageCodes.ErpCorrectionApproverUnauthorized, ex.Code);
        }

        // Blank comment refused
        await using (var blankDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(blankDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "   "));
            Assert.Equal(MessageCodes.ErpManualTaskCloseCommentRequired, ex.Code);
        }

        // Stale version refused
        await using (var staleDb = fixture.CreateDbContext(Clock))
        {
            staleDb.ExpectedVersion = taskVersion + 100u;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                ErpCorrection(staleDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Stale close"));
        }

        // Valid close by QA
        await using (var closeDb = fixture.CreateDbContext(Clock))
        {
            closeDb.ExpectedVersion = taskVersion;
            var dto = await ErpCorrection(closeDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Updated UD in SAP QA32");
            Assert.Equal(qa.Id, dto.ClosedByUserId);
            Assert.Equal("Updated UD in SAP QA32", dto.ClosedComment);
            Assert.NotNull(dto.ClosedAtUtc);
        }

        // Double close refused
        await using (var doubleDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(doubleDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Close twice"));
            Assert.Equal(MessageCodes.ErpManualTaskAlreadyClosed, ex.Code);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var closed = await assertDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.Id == taskId);
        Assert.Equal(qa.Id, closed.ClosedByUserId);
        Assert.Equal("Updated UD in SAP QA32", closed.ClosedComment);
        Assert.NotNull(closed.ClosedAtUtc);
        Assert.True(await assertDb.AuditLogs.AsNoTracking()
            .AnyAsync(a => a.ActionCode == "ERP_MANUAL_CORRECTION_TASK_CLOSED" && a.EntityId == taskId.ToString() && a.UserId == qa.Id));
    }

    [PostgresFact]
    public async Task Correction_waiting_on_agent_confirmation_preserves_delivery()
    {
        var (sampleId, actor, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Sending);
        var waiting = new CommandRendezvous(sql => sql.Contains("\"IntegrationOutboxMessages\"")
            && (sql.Contains("FOR UPDATE") || sql.Contains("UPDATE \"IntegrationOutboxMessages\"")), 1);

        await using var agentDb = fixture.CreateDbContext(Clock);
        await using var deliveryTransaction = await agentDb.Database.BeginTransactionAsync();
        var message = await agentDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
        await OutboundAgent(agentDb).ConfirmWrittenAsync(message.MessageGuid, "ERP-TEST");

        await using var actDb = fixture.CreateDbContext(waiting);
        var correcting = VoidAsync(actDb, sampleId, actor, qa);
        var committed = false;
        try
        {
            await WaitForRendezvousAsync(waiting, correcting);
            await deliveryTransaction.CommitAsync();
            committed = true;
            waiting.Resume();
            await correcting.WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally
        {
            waiting.Resume();
            if (!committed)
                await deliveryTransaction.RollbackAsync();
            await DrainAsync(correcting);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var delivered = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
        Assert.Equal(IntegrationOutboxStatus.Delivered, delivered.Status);
        Assert.Equal(ActionGuardScenarios.Now, delivered.DeliveredAtUtc);
        Assert.Null(delivered.HeldByUserId);
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId).Select(s => s.Status).SingleAsync());
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == "ERP_OUTBOX_AGENT_CONFIRMED" && a.EntityId == outboxId.ToString()));
        var correction = await assertDb.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.SampleId == sampleId && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode);
        Assert.Equal(qa.Id, correction.UserId);
        var holdChange = await assertDb.AuditEventChanges.AsNoTracking().SingleAsync(c =>
            c.AuditLogId == correction.Id && c.FieldName == "HeldMessageIds");
        Assert.Equal("none", holdChange.NewValue);
    }

    [PostgresFact]
    public async Task Agent_confirmation_waiting_on_correction_cannot_overwrite_hold()
    {
        var (sampleId, actor, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Sending);
        Guid messageGuid;
        await using (var arrangeDb = fixture.CreateDbContext(Clock))
            messageGuid = await arrangeDb.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Id == outboxId).Select(m => m.MessageGuid).SingleAsync();

        var waiting = new CommandRendezvous(sql => sql.Contains("UPDATE \"IntegrationOutboxMessages\""), 1);
        await using var agentDb = fixture.CreateDbContext(waiting);
        var confirming = OutboundAgent(agentDb).ConfirmWrittenAsync(messageGuid, "ERP-TEST");
        try
        {
            await WaitForRendezvousAsync(waiting, confirming);
            await using var actDb = fixture.CreateDbContext(Clock);
            await VoidAsync(actDb, sampleId, actor, qa);
        }
        catch
        {
            waiting.Resume();
            await DrainAsync(confirming);
            throw;
        }
        finally
        {
            waiting.Resume();
        }

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => confirming.WaitAsync(TimeSpan.FromSeconds(30)));
        Assert.Equal(MessageCodes.ErpOutboxNotAwaitingAgent, refused.Code);
        await using var assertDb = fixture.CreateDbContext(Clock);
        var held = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
        Assert.Equal(IntegrationOutboxStatus.Held, held.Status);
        Assert.Equal(qa.Id, held.HeldByUserId);
        Assert.Null(held.DeliveredAtUtc);
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == "ERP_OUTBOX_AGENT_CONFIRMED" && a.EntityId == outboxId.ToString()));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.SampleId == sampleId
            && a.UserId == qa.Id && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode));
    }

    [PostgresFact]
    public async Task Concurrent_releases_commit_one_signature_and_one_audit()
    {
        var (sampleId, _, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Held);
        var barrier = new CommandRendezvous(sql => sql.Contains("\"Samples\"") && sql.Contains("FOR UPDATE"), 2);
        await using var firstDb = fixture.CreateDbContext(barrier);
        await using var secondDb = fixture.CreateDbContext(barrier);
        var first = ReleaseAsync(firstDb);
        var second = ReleaseAsync(secondDb);
        string?[] results;
        try
        {
            await WaitForRendezvousAsync(barrier, first, second);
            barrier.Resume();
            results = await Task.WhenAll(first, second).WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally
        {
            barrier.Resume();
            await DrainAsync(first, second);
        }
        Assert.Single(results, code => code is null);
        Assert.Single(results, code => code == MessageCodes.ErpOutboxNotHeld);

        await using var assertDb = fixture.CreateDbContext(Clock);
        var released = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
        Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
        Assert.Equal(0, released.Attempts);
        Assert.Equal(ActionGuardScenarios.Now, released.NextAttemptAtUtc);
        Assert.Null(released.HeldByUserId);
        Assert.Null(released.HeldReason);
        Assert.Equal(qa.Id, (await assertDb.ElectronicSignatures.AsNoTracking().SingleAsync(s =>
            s.EntityType == nameof(IntegrationOutboxMessage) && s.EntityId == outboxId
            && s.MeaningOfSignature == SignatureMeaning.ErpHeldMessageReleased)).UserId);
        var audit = await assertDb.AuditLogs.AsNoTracking().SingleAsync(a => a.SampleId == sampleId
            && a.ActionCode == ErpCorrectionService.HoldReleasedActionCode && a.EntityId == outboxId.ToString());
        Assert.Equal(qa.Id, audit.UserId);
        var statusChange = await assertDb.AuditEventChanges.AsNoTracking().SingleAsync(c =>
            c.AuditLogId == audit.Id && c.FieldName == "Status");
        Assert.Equal("Held", statusChange.PreviousValue);
        Assert.Equal("Pending", statusChange.NewValue);

        async Task<string?> ReleaseAsync(MicroLimsDbContext db)
        {
            try
            {
                await ErpCorrection(db).ReleaseHeldOutboxMessageAsync(outboxId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Release verified hold", null);
                return null;
            }
            catch (BusinessRuleException ex)
            {
                return ex.Code;
            }
        }
    }

    [PostgresFact]
    public async Task Concurrent_correction_approvals_share_one_open_task()
    {
        var (sampleId, actor, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Pending);
        var customer = await CreateCustomerAsync();
        SignatureRequestDto customerRequest;
        SignatureRequestDto voidRequest;
        await using (var submitDb = fixture.CreateDbContext(Clock))
            customerRequest = (await SampleCustomers(submitDb).ChangeAsync(sampleId, new(customer.Id, "Correction"), actor.Id, null)).Request!;
        await using (var submitDb = fixture.CreateDbContext(Clock))
            voidRequest = (await SampleCorrection(submitDb).VoidAsync(sampleId, "Void as well", ActionGuardScenarios.Password, actor.Id, null)).Request!;
        var barrier = new CommandRendezvous(sql => sql.Contains("\"Samples\"") && sql.Contains("FOR UPDATE"), 2);
        await using var firstDb = fixture.CreateDbContext(barrier);
        await using var secondDb = fixture.CreateDbContext(barrier);

        async Task<bool> SignAsync(MicroLimsDbContext db, SignatureRequestDto request)
        {
            try
            {
                await SignatureRequests(db).SignAsync(new SignRequestCommand(
                    request.Id, request.Version, qa.Id, ActionGuardScenarios.Password, "QA approved"));
                return true;
            }
            catch (Exception ex) when (ex is BusinessRuleException or CodedConflictException or DbUpdateConcurrencyException)
            {
                return false;
            }
        }

        var first = SignAsync(firstDb, customerRequest);
        var second = SignAsync(secondDb, voidRequest);
        bool[] applied;
        try
        {
            await WaitForRendezvousAsync(barrier, first, second);
            barrier.Resume();
            applied = await Task.WhenAll(first, second).WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally
        {
            barrier.Resume();
            await DrainAsync(first, second);
        }

        Assert.Single(applied, wasApplied => wasApplied);
        await using (var assertDb = fixture.CreateDbContext(Clock))
        {
            var task = await assertDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == sampleId);
            Assert.Equal(qa.Id, task.CreatedByUserId);
            Assert.Null(task.ClosedAtUtc);
            var held = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
            Assert.Equal(IntegrationOutboxStatus.Held, held.Status);
            Assert.Equal(qa.Id, held.HeldByUserId);
            Assert.Equal(1, await assertDb.SignaturesOfSample(sampleId).CountAsync(s => s.UserId == qa.Id
                && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved));
            Assert.Equal(1, await assertDb.AuditLogs.AsNoTracking().CountAsync(a =>
                a.SampleId == sampleId && a.UserId == qa.Id && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode));
        }

        // The database holds the rule too. Shown on a sample whose correction did not void it (a voided one takes no writes).
        var (openSampleId, openActor, openQa, _) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Pending);
        await using (var holdDb = fixture.CreateDbContext(Clock))
            await HoldAsync(holdDb, openSampleId, openActor.Id, openQa);

        await using var duplicateDb = fixture.CreateDbContext(Clock);
        duplicateDb.ErpManualCorrectionTasks.Add(new ErpManualCorrectionTask
        {
            SampleId = openSampleId, CreatedByUserId = openQa.Id, CreatedAtUtc = ActionGuardScenarios.Now, Reason = "Duplicate"
        });
        var rejected = await Assert.ThrowsAsync<DbUpdateException>(() => duplicateDb.SaveChangesAsync());
        Assert.Equal("UX_ErpManualCorrectionTasks_OpenSample",
            Assert.IsType<Npgsql.PostgresException>(rejected.InnerException).ConstraintName);
    }

    [PostgresFact]
    public async Task Concurrent_void_requests_commit_one_correction()
    {
        var (sampleId, actor, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Pending);
        // G88: the void takes the per-sample advisory lock as its first statement; both voids meet there, the second then waits.
        var barrier = new CommandRendezvous(sql => sql.Contains("pg_advisory_xact_lock(@p0, @p1)"), 2);
        await using var firstDb = fixture.CreateDbContext(barrier);
        await using var secondDb = fixture.CreateDbContext(barrier);
        var first = TryVoidAsync(firstDb);
        var second = TryVoidAsync(secondDb);
        bool[] committed;
        try
        {
            await WaitForRendezvousAsync(barrier, first, second);
            barrier.Resume();
            committed = await Task.WhenAll(first, second).WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally
        {
            barrier.Resume();
            await DrainAsync(first, second);
        }
        Assert.Single(committed, value => value);
        Assert.Single(committed, value => !value);

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId).Select(s => s.Status).SingleAsync());
        Assert.Equal(qa.Id, await assertDb.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.Id == outboxId && m.Status == IntegrationOutboxStatus.Held)
            .Select(m => m.HeldByUserId).SingleAsync());
        Assert.Equal(qa.Id, (await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .SingleAsync(t => t.SampleId == sampleId && t.ClosedAtUtc == null)).CreatedByUserId);
        Assert.Equal(qa.Id, (await assertDb.ElectronicSignatures.AsNoTracking().SingleAsync(s =>
            s.EntityType == nameof(SignatureRequest)
            && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved
            && assertDb.SignatureRequests.Any(r => r.Id == s.EntityId && r.SampleId == sampleId))).UserId);
        Assert.Equal(qa.Id, (await assertDb.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.SampleId == sampleId && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode)).UserId);

        async Task<bool> TryVoidAsync(MicroLimsDbContext db)
        {
            try
            {
                await VoidAsync(db, sampleId, actor, qa);
                return true;
            }
            catch (BusinessRuleException ex) when (ex.Code is MessageCodes.SignatureRequestAlreadyWaiting or MessageCodes.SignatureRequestNotWaiting || ex.Message == "Sample is already voided.")
            {
                return false;
            }
        }
    }

    [PostgresFact]
    public async Task Historical_approval_signature_excludes_the_original_approver_after_reopen()
    {
        var section = await _scenarios.SectionAsync();
        var secondLab = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var originalApprover = await _scenarios.HeadAsync(section);
        var actor = await _scenarios.HeadAsync(section, secondLab);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        var sampleId = seed.Sample.Id;
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAndEnsureItemForSecondLabAsync(sampleId, secondLab, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, sampleId, originalApprover.Id, section.Id, ApprovalDecision.Approve);
        await using (var reopenDb = fixture.CreateDbContext(Clock))
            await AddLabSignedAsync(reopenDb, sampleId, secondLab.Id, actor, qa, "Add lab", "Reopen for testing");

        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var user = await arrangeDb.Users.SingleAsync(u => u.Id == originalApprover.Id);
            user.RoleId = qa.RoleId;
            // Simulate current sign-off attribution no longer identifying the original signer.
            var originalSignoff = await arrangeDb.SampleSectionSignoffs.SingleAsync(s =>
                s.SampleId == sampleId && s.SectionId == section.Id);
            originalSignoff.ApprovedByUserId = null;
            await arrangeDb.SaveChangesAsync();
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => VoidAsync(actDb, sampleId, actor, originalApprover));
            Assert.Equal(MessageCodes.SignatureRequestOriginalApproverRefused, ex.Code);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var sample = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal(SampleStatus.InTesting, sample.Status);
        Assert.Null(sample.ApprovedByUserId);
        Assert.True(await assertDb.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == ReviewEntityTypes.Sample
            && s.EntityId == sampleId && s.UserId == originalApprover.Id && s.MeaningOfSignature == SignatureMeaning.Approved));
        var correction = await assertDb.SignaturesOfSample(sampleId).AsNoTracking()
            .SingleAsync(s => s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved);
        Assert.Equal(qa.Id, correction.UserId);
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.SampleId == sampleId && a.ActionCode == SampleCorrectionService.VoidedActionCode));
    }

    [PostgresFact]
    public async Task Acting_password_failure_rolls_back_valid_qa_approval()
    {
        var (sampleId, actor, qa, outboxId) = await ArrangeCorrectionAsync(IntegrationOutboxStatus.Pending);
        uint originalVersion;
        await using (var arrangeDb = fixture.CreateDbContext(Clock))
            originalVersion = await arrangeDb.Samples.AsNoTracking().Where(s => s.Id == sampleId).Select(s => s.Version).SingleAsync();

        await using (var actDb = fixture.CreateDbContext(Clock))
            await Assert.ThrowsAsync<SignatureVerificationException>(() => VoidAsync(actDb, sampleId, actor, qa, "Wrong acting password"));

        await using var assertDb = fixture.CreateDbContext(Clock);
        var sample = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal(SampleStatus.Approved, sample.Status);
        Assert.Equal(originalVersion, sample.Version);
        var message = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == outboxId);
        Assert.Equal(IntegrationOutboxStatus.Pending, message.Status);
        Assert.Null(message.HeldByUserId);
        Assert.Null(message.HeldReason);
        Assert.False(await assertDb.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.SampleId == sampleId));
        Assert.False(await assertDb.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
            s.EntityType == ReviewEntityTypes.Sample && s.EntityId == sampleId
            && (s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved || s.MeaningOfSignature == SignatureMeaning.SampleVoided)));
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.SampleId == sampleId
            && (a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode || a.ActionCode == SampleCorrectionService.VoidedActionCode)));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.UserId == actor.Id
            && a.EntityId == $"Sample:{sampleId}" && a.Action == "SignatureFailed"));
    }

    private async Task<(int SampleId, User Actor, User Qa, long OutboxId)> ArrangeCorrectionAsync(IntegrationOutboxStatus status)
    {
        var section = await _scenarios.SectionAsync();
        var actor = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.SampleAsync(section, SampleStatus.Approved, ApprovalStatus.Approved,
            WorkflowStep.Approved, SectionSignoffStatus.Approved);
        var lot = await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using var arrangeDb = fixture.CreateDbContext(Clock);
        var message = new IntegrationOutboxMessage
        {
            Channel = IntegrationOutboxChannel.Erp,
            SampleId = seed.Sample.Id,
            OrderingKey = lot,
            InspectionLotNumber = lot,
            Type = "UsageDecision",
            PayloadJson = """{"decisionCode":"A"}""",
            MessageGuid = Guid.NewGuid(),
            Status = status,
            Attempts = 1,
            HeldByUserId = status == IntegrationOutboxStatus.Held ? qa.Id : null,
            HeldReason = status == IntegrationOutboxStatus.Held ? "QA hold" : null,
            PickedUpByAgentCode = status == IntegrationOutboxStatus.Sending ? "ERP-TEST" : null,
            PickedUpAtUtc = status == IntegrationOutboxStatus.Sending ? ActionGuardScenarios.Now : null,
            CreatedAtUtc = ActionGuardScenarios.Now,
            NextAttemptAtUtc = ActionGuardScenarios.Now.AddMinutes(1)
        };
        arrangeDb.IntegrationOutboxMessages.Add(message);
        await arrangeDb.SaveChangesAsync();
        return (seed.Sample.Id, actor, qa, message.Id);
    }

    // A QA-signed correction of the decided sample: a customer change the Section Head asks for and QA signs.
    private async Task HoldAsync(MicroLimsDbContext db, int sampleId, int actorId, User qa)
    {
        var customer = await CreateCustomerAsync();
        var outcome = await SampleCustomers(db).ChangeAsync(sampleId, new(customer.Id, "Correction"), actorId, null);
        await SignatureRequests(db).SignAsync(new SignRequestCommand(
            outcome.Request!.Id, outcome.Request.Version, qa.Id, ActionGuardScenarios.Password, "QA approved hold"));
    }

    private async Task AddLabSignedAsync(MicroLimsDbContext db, int sampleId, int sectionId, User actor, User qa,
        string reason, string qaReason)
    {
        // Adding a laboratory needs Samples.Receive (the endpoint's policy), checked again when QA signs.
        await GrantAsync(actor, PermissionConstants.SamplesReceive);
        var outcome = await AddLaboratory(db).AddAsync(sampleId, sectionId, actor.Id, ActionGuardScenarios.Password, reason, null);
        Assert.True(outcome.Waiting);
        await SignatureRequests(db).SignAsync(new SignRequestCommand(
            outcome.Request!.Id, outcome.Request.Version, qa.Id, ActionGuardScenarios.Password, qaReason));
    }

    private static async Task VoidAsync(MicroLimsDbContext db, int sampleId, User actor, User qa,
        string password = ActionGuardScenarios.Password)
    {
        var outcome = await SampleCorrection(db).VoidAsync(sampleId, "Void for correction", password, actor.Id, null);
        if (outcome.Waiting)
        {
            await SignatureRequests(db).SignAsync(new SignRequestCommand(
                outcome.Request!.Id, outcome.Request.Version, qa.Id, ActionGuardScenarios.Password, "QA approved void"));
        }
    }

    private static async Task WaitForRendezvousAsync(CommandRendezvous rendezvous, params Task[] participants)
    {
        var completed = await Task.WhenAny([rendezvous.Arrived, .. participants]).WaitAsync(TimeSpan.FromSeconds(30));
        if (completed != rendezvous.Arrived)
            await completed;
        await rendezvous.Arrived.WaitAsync(TimeSpan.FromSeconds(30));
    }

    private static async Task DrainAsync(params Task[] tasks)
    {
        try
        {
            await Task.WhenAll(tasks).WaitAsync(TimeSpan.FromSeconds(10));
        }
        catch
        {
            // Faults are observed by the main test flow; draining prevents disposing a DbContext mid-command.
        }
    }

    private sealed class CommandRendezvous(Func<string, bool> matches, int participants) : DbCommandInterceptor
    {
        private readonly TaskCompletionSource _arrived = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource _resume = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _remaining = participants;

        public Task Arrived => _arrived.Task;
        public void Resume() => _resume.TrySetResult();

        private async Task PauseAsync(DbCommand command, CancellationToken ct)
        {
            if (!matches(command.CommandText))
                return;
            if (Interlocked.Decrement(ref _remaining) == 0)
                _arrived.TrySetResult();
            await _resume.Task.WaitAsync(TimeSpan.FromSeconds(30), ct);
        }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            await PauseAsync(command, cancellationToken);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            await PauseAsync(command, cancellationToken);
            return result;
        }
    }

    // --- Helpers ---

    private async Task<User> CreateQaWithErpApprovalAsync()
    {
        var qa = await _scenarios.UserAsync(RoleType.Qa, []);
        await GrantAsync(qa, PermissionConstants.ErpApproveCorrection);
        return qa;
    }

    private async Task GrantAsync(User user, string code)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var perm = await db.Permissions.SingleAsync(p => p.Code == code);
        if (!await db.RolePermissions.AnyAsync(rp => rp.RoleId == user.RoleId && rp.PermissionId == perm.Id))
        {
            db.RolePermissions.Add(new RolePermission { RoleId = user.RoleId, PermissionId = perm.Id });
            await db.SaveChangesAsync();
        }
    }

    private static SignatureRequestService SignatureRequests(MicroLimsDbContext db) =>
        TestServiceFactory.SignatureRequests(db, Clock);

    private static SampleCorrectionService SampleCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock), Clock,
            signatureRequests: SignatureRequests(db));

    private static AddLaboratoryService AddLaboratory(MicroLimsDbContext db) =>
        new(db, TestServiceFactory.ReviewGate(db), SignatureRequests(db));

    private static ErpOutboundAgentService OutboundAgent(MicroLimsDbContext db)
    {
        var storage = new InMemoryFileStorageService();
        var audit = new AuditEventService(db, new DatabaseSequenceHelper(db), Clock);
        var config = new ConfigurationBuilder().Build();
        var clock = new LabClock(Clock, LabClock.Default.LabTimeZone);
        var dispatcher = new IntegrationOutboxDispatcher(db, new StubChannelRouter(new StubErpTransport()),
            storage, audit, config, clock);
        return new ErpOutboundAgentService(db, dispatcher, storage, audit, config, clock);
    }

    private static ErpCorrectionService ErpCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock), new PermissionService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock),
            new ErpDecisionPayloadBuilder(db, TestServiceFactory.SampleSummary(db, Clock), Clock), Clock);

    private static ErpFinalDecisionHook ErpHook(MicroLimsDbContext db) =>
        new(db, TestServiceFactory.SampleSummary(db, Clock), new NotificationPublisher(db, Clock), Clock);

    private static SampleApprovalService Approval(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, TestServiceFactory.ReviewGate(db), TestServiceFactory.SampleSummary(db, Clock),
            TestServiceFactory.Archive(db, storage), TestServiceFactory.ResultProjection(db),
            new ReferenceNumberGenerator(db, Clock), new UserSectionScopeService(db),
            new SegregationOfDutiesGuard(db), new TestOrderOutcomeService(db),
            new OosGate(db, new OosOpeningRule(db)), Clock,
            finalDecisionHooks: [ErpHook(db)]);

    private static Task DecideAsync(MicroLimsDbContext db, int sampleId, int headId, int sectionId,
        ApprovalDecision decision, IFileStorageService? storage = null) =>
        Approval(db, storage).DecideAsync(sampleId, headId, ActionGuardScenarios.Password,
            decision, "Final decision", null, sectionId: sectionId);

    private async Task SeedMappedResultAsync(DocumentSection section, TestOrder order, string characteristic = "CH-1")
    {
        var analyst = await _scenarios.AnalystAsync(section);
        await _scenarios.AnalysisAsync(order.Id, analyst);
        await using var arrange = fixture.CreateDbContext(Clock);
        arrange.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
        {
            TestCode = order.TestCode, ParameterName = "Result", Characteristic = characteristic
        });
        await arrange.SaveChangesAsync();
    }

    private async Task<string> LinkAsync(int sampleId, SampleStatus decision, string code)
    {
        await using var arrange = fixture.CreateDbContext(Clock);
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        sample.ExpectedSample = new ExpectedSample
        {
            Item = new Item { Code = lot, Name = "ERP item", IsActive = true },
            InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        var decisionName = decision.ToString();
        if (!await arrange.ErpDecisionMappings.AnyAsync(m => m.Decision == decisionName && m.IsActive))
            arrange.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = decisionName, SapCode = code, IsActive = true });
        await arrange.SaveChangesAsync();
        return lot;
    }

    private async Task LinkWithoutDecisionMappingAsync(int sampleId)
    {
        await using var arrange = fixture.CreateDbContext(Clock);
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        sample.ExpectedSample = new ExpectedSample
        {
            Item = new Item { Code = lot, Name = "ERP item", IsActive = true },
            InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        await arrange.SaveChangesAsync();
    }

    private async Task LinkAndEnsureItemForSecondLabAsync(int sampleId, DocumentSection section2, SampleStatus decision, string code)
    {
        var testCode2 = await _scenarios.TestDefinitionAsync(section2, WorkflowType.Measurement);
        await using var arrange = fixture.CreateDbContext(Clock);
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        var item = new Item
        {
            Code = lot,
            Name = "ERP multi-lab item",
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        item.AssignedTests.Add(new SampleTest { TestCode = testCode2, DisplayName = testCode2 });
        arrange.Items.Add(item);
        await arrange.SaveChangesAsync();

        sample.ItemId = item.Id;
        sample.Grade = "USP";
        sample.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id,
            InspectionLotNumber = lot,
            Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id,
            CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        arrange.Specifications.Add(new Specification { ItemId = item.Id, TestCode = testCode2, Grade = "USP" });
        var decisionName = decision.ToString();
        if (!await arrange.ErpDecisionMappings.AnyAsync(m => m.Decision == decisionName && m.IsActive))
            arrange.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = decisionName, SapCode = code, IsActive = true });
        await arrange.SaveChangesAsync();
    }

    private static Task<List<IntegrationOutboxMessage>> MessagesAsync(MicroLimsDbContext db, int sampleId) =>
        db.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == sampleId)
            .OrderBy(m => m.Id)
            .ToListAsync();

    private sealed class FailingStorage : IFileStorageService
    {
        public Task<string> SaveAsync(string fileName, byte[] content) =>
            throw new IOException("Simulated storage outage");
        public Task<byte[]> ReadAsync(string path) =>
            throw new IOException("Simulated storage outage");
    }

    private sealed class StubErpTransport : IIntegrationOutboxTransport
    {
        public List<long> SentIds { get; } = [];
        public Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default)
        {
            SentIds.Add(message.Id);
            return Task.FromResult(new DeliveryResult(Succeeded: true, HttpStatusCode: 200));
        }
    }

    private sealed class StubChannelRouter(IIntegrationOutboxTransport transport) : IIntegrationChannelRouter
    {
        public IIntegrationOutboxTransport Resolve(IntegrationOutboxChannel channel) => transport;
    }
}
