using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;
using Scenario = MicroLIMS.Tests.IntegrationTests.RetentionDisposalScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RET-006")]
public sealed class RetentionDisposalPostgresTests(PostgresTestFixture fixture)
{
    private const string RequestReason = "Scheduled disposal";
    private const string ApprovalReason = "Reviewed disposal list";

    [PostgresFact]
    public async Task Due_list_is_inclusive_and_section_scoped_and_requests_are_paged()
    {
        var w = await Scenario.SeedAsync(fixture);
        var due = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var later = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var unknown = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var disposed = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var elsewhere = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture, section: w.OtherSection), section: w.OtherSection);
        await using (var arrange = fixture.CreateDbContext())
        {
            var ids = new[] { due.Id, later.Id, disposed.Id, elsewhere.Id };
            var rows = await arrange.RetainedSamples.Where(r => ids.Contains(r.Id)).ToListAsync();
            foreach (var row in rows)
                row.RetentionEndDate = Scenario.Clock.LabToday.AddDays(row.Id == later.Id ? 1 : 0);
            rows.Single(r => r.Id == disposed.Id).Status = RetainedSampleStatus.Disposed;
            rows.Single(r => r.Id == due.Id).Status = RetainedSampleStatus.Out;
            await arrange.SaveChangesAsync();
        }
        var first = await CreateAsync(w, due.Id);
        var newest = await CreateAsync(w, unknown.Id);
        await using (var act = fixture.CreateDbContext())
        {
            var listed = await Scenario.Disposal(act).DueAsync(w.Head);
            Assert.Equal(due.Id, Assert.Single(listed).Id);
            Assert.Equal(elsewhere.Id, Assert.Single(await Scenario.Disposal(act).DueAsync(w.Outsider)).Id);
            var page = await Scenario.Disposal(act).ListAsync(w.Head, -1, 101);
            Assert.Equal(1, page.Page);
            Assert.Equal(100, page.PageSize);
            Assert.Equal(2, page.TotalCount);
            Assert.Equal(new[] { newest.Summary.Id, first.Summary.Id }, page.Items.Select(i => i.Id));
            Assert.Empty((await Scenario.Disposal(act).ListAsync(w.Outsider, 1, 50)).Items);
            Assert.Empty((await Scenario.Disposal(act).ListAsync(w.Head, int.MaxValue, 50)).Items);
        }
    }

    [PostgresFact]
    public async Task Open_OOS_investigation_blocks_add_and_names_record()
    {
        var (w, sampleId, retained) = await SampleAsync();
        string number = Scenario.Unique("OOS");
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = number, Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.AwaitingRetest,
                SampleId = sampleId, SectionId = w.Section, OpenedByUserId = w.Head,
                OpenedAtUtc = Scenario.Now.UtcDateTime, TemplateSnapshotJson = "{}"
            });
            await arrange.SaveChangesAsync();
        }
        await AssertBlockedAddAsync(w, retained.Id, number);
    }

    [PostgresFact]
    public async Task Open_sample_linked_deviation_blocks_add_and_names_record()
    {
        var (w, sampleId, retained) = await SampleAsync();
        var number = await AddQualityAsync(w, sampleId, QualityRecordType.Deviation, linked: true);
        await AssertBlockedAddAsync(w, retained.Id, number);
    }

    [PostgresFact]
    public async Task Open_sample_linked_complaint_blocks_add_and_names_record()
    {
        var (w, sampleId, retained) = await SampleAsync();
        var number = await AddQualityAsync(w, sampleId, QualityRecordType.Complaint, linked: true);
        await AssertBlockedAddAsync(w, retained.Id, number);
    }

    [PostgresFact]
    public async Task Open_complaint_matching_item_and_batch_ignoring_case_and_whitespace_blocks_add()
    {
        var (w, sampleId, retained) = await SampleAsync();
        var number = await AddQualityAsync(w, sampleId, QualityRecordType.Complaint, lot: " a B\t-1\r\n2\u00A03 ");
        await AssertBlockedAddAsync(w, retained.Id, number);
    }

    [PostgresFact]
    public async Task Closed_quality_record_and_same_item_complaint_for_other_batch_do_not_block()
    {
        var (w, sampleId, retained) = await SampleAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = Scenario.Unique("OOS"), Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.Concluded,
                SampleId = sampleId, SectionId = w.Section, OpenedByUserId = w.Head,
                OpenedAtUtc = Scenario.Now.UtcDateTime, TemplateSnapshotJson = "{}"
            });
            await arrange.SaveChangesAsync();
        }
        await AddQualityAsync(w, sampleId, QualityRecordType.Deviation, linked: true, closed: true);
        await AddQualityAsync(w, sampleId, QualityRecordType.Complaint, linked: true, lot: Scenario.Batch, closed: true);
        await AddQualityAsync(w, sampleId, QualityRecordType.Complaint, lot: "AB-124");
        var draft = await CreateAsync(w);
        DisposalRequestDetailDto edited;
        await using (var act = fixture.CreateDbContext())
            edited = await Scenario.Disposal(act).AddItemsAsync(draft.Summary.Id, [retained.Id], draft.Summary.Version, w.Head);
        Assert.NotEqual(draft.Summary.Version, edited.Summary.Version);
        await using var verify = fixture.CreateDbContext();
        var item = await verify.DisposalRequestItems.AsNoTracking().SingleAsync(i => i.RequestId == draft.Summary.Id);
        Assert.Equal(retained.Id, item.RetainedSampleId);
        await AssertItemAuditAsync(verify, edited, retained.Id, w.Head, "Create", null, null);
    }

    [PostgresFact]
    public async Task Request_and_approval_verify_password_and_persist_versioned_signatures_and_manifestation()
    {
        var (w, _, retained) = await SampleAsync();
        var draft = await CreateAsync(w, retained.Id);
        var requested = await RequestAsync(w, draft);
        await using (var forbidden = fixture.CreateDbContext())
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Scenario.Disposal(forbidden)
                .ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason), requested.Summary.Version, w.Head));
        var approved = await ApproveAsync(w, requested);
        var id = draft.Summary.Id;
        await using var verify = fixture.CreateDbContext();
        var detail = await Scenario.Disposal(verify).GetAsync(id, w.Qa);
        var entry = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == id);
        Assert.Equal(DisposalRequestStatus.Approved, entry.Status);
        Assert.Equal(approved.Summary.Version, entry.Version);
        Assert.Equal(w.Head, entry.RequestedByUserId);
        Assert.Equal(w.Qa, entry.ApprovedByUserId);
        Assert.Equal(2, detail.Signatures.Count);
        Assert.True(await verify.Permissions.AsNoTracking().Where(p => p.Code == PermissionConstants.RetentionApproveDisposal)
            .Select(p => p.IsEnforced).SingleAsync());
        await AssertSignatureAsync(verify, detail, SignatureMeaning.DisposalRequested, w.Head,
            draft.Summary.Version, RequestReason, entry.RequestSignatureId);
        await AssertSignatureAsync(verify, detail, SignatureMeaning.DisposalApproved, w.Qa,
            requested.Summary.Version, ApprovalReason, entry.ApprovalSignatureId);
        await AssertRequestAuditAsync(verify, id, w.Head, DisposalRequestStatus.Draft, DisposalRequestStatus.Requested, RequestReason);
        await AssertRequestAuditAsync(verify, id, w.Qa, DisposalRequestStatus.Requested, DisposalRequestStatus.Approved, ApprovalReason);
        var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == retained.Id);
        Assert.Equal(RetainedSampleStatus.DisposalRequested, row.Status);
        await RetentionAuditAssert.UpdatedAsync(verify, nameof(RetainedSample), row.Id, w.Head, "Status",
            (int)RetainedSampleStatus.InStorage, (int)RetainedSampleStatus.DisposalRequested);
        var evt = await verify.RetainedSampleEvents.AsNoTracking().SingleAsync(e => e.RetainedSampleId == row.Id
            && e.Kind == RetainedSampleEventKind.DisposalRequested);
        Assert.Equal(id, evt.DisposalAuthorizationId);
        Assert.Equal(w.Head, evt.ActorUserId);
        Assert.Equal(Scenario.Now.UtcDateTime, evt.OccurredAtUtc);
        await RetentionAuditAssert.CreatedAsync(verify, nameof(RetainedSampleEvent), evt.Id, w.Head, "Reason", RequestReason);
    }

    [PostgresFact]
    public async Task Approver_from_outside_the_section_reads_what_each_item_is()
    {
        var w = await Scenario.SeedAsync(fixture);
        var first = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var second = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var otherBatch = Scenario.Unique("LOT");
        await using (var arrange = fixture.CreateDbContext())
        {
            var location = new StorageLocation
            {
                Code = Scenario.Unique("ROOM"), Name = Scenario.Unique("Room"), Level = StorageLevel.Room, SectionId = w.Section,
                CreatedByUserId = w.Head, CreatedAtUtc = Scenario.Now.UtcDateTime
            };
            arrange.StorageLocations.Add(location);
            await arrange.SaveChangesAsync();
            var stored = await arrange.RetainedSamples.SingleAsync(r => r.Id == first.Id);
            stored.LocationId = location.Id;
            stored.Position = "A1";
            stored.RemainingQuantity = 3.25m;
            stored.RetentionEndDate = new DateOnly(2026, 11, 30);
            (await arrange.RetainedSamples.SingleAsync(r => r.Id == second.Id)).RetentionEndDate = null;
            (await arrange.Samples.SingleAsync(s => s.Id == second.SampleId)).BatchNumber = otherBatch;
            await arrange.SaveChangesAsync();
        }
        var requested = await RequestAsync(w, await CreateAsync(w, first.Id, second.Id));

        await using var act = fixture.CreateDbContext();
        var items = (await Scenario.Disposal(act).GetAsync(requested.Summary.Id, w.Qa)).Items;

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(2, items.Count);
        foreach (var expected in new[] { first, second })
        {
            var row = await verify.RetainedSamples.AsNoTracking().Include(r => r.Location)
                .Include(r => r.Sample!).ThenInclude(s => s.Item).SingleAsync(r => r.Id == expected.Id);
            var item = Assert.Single(items, i => i.RetainedSampleId == expected.Id);
            Assert.Equal(
                (row.Number, row.Sample!.ReferenceNumber, row.Sample.Item!.Name, row.Sample.BatchNumber, row.RemainingQuantity,
                    row.Unit, row.RetentionEndDate, row.Location?.Code, row.Position),
                (item.Number, item.SampleReferenceNumber, item.ItemName, item.BatchNumber, item.RemainingQuantity,
                    item.Unit, item.RetentionEndDate, item.LocationCode, item.Position));
        }
        var known = items.Single(i => i.RetainedSampleId == first.Id);
        Assert.Equal(3.25m, known.RemainingQuantity);
        Assert.Equal(new DateOnly(2026, 11, 30), known.RetentionEndDate);
        Assert.NotNull(known.LocationCode);
        Assert.Equal("A1", known.Position);
        Assert.Equal(otherBatch, items.Single(i => i.RetainedSampleId == second.Id).BatchNumber);
    }

    [PostgresFact]
    public async Task Draft_item_transferred_to_another_section_does_not_show_its_new_storage()
    {
        var (w, _, retained) = await SampleAsync();
        var draft = await CreateAsync(w, retained.Id);
        await using (var arrange = fixture.CreateDbContext())
        {
            var elsewhere = new StorageLocation
            {
                Code = Scenario.Unique("ROOM"), Name = Scenario.Unique("Room"), Level = StorageLevel.Room, SectionId = w.OtherSection,
                CreatedByUserId = w.Head, CreatedAtUtc = Scenario.Now.UtcDateTime
            };
            arrange.StorageLocations.Add(elsewhere);
            await arrange.SaveChangesAsync();
            var row = await arrange.RetainedSamples.SingleAsync(r => r.Id == retained.Id);
            (row.SectionId, row.LocationId, row.Position) = (w.OtherSection, elsewhere.Id, "B2");
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        var item = Assert.Single((await Scenario.Disposal(act).GetAsync(draft.Summary.Id, w.Head)).Items);

        Assert.Equal(retained.Number, item.Number);
        Assert.Null(item.LocationCode);
        Assert.Null(item.Position);
    }

    [PostgresFact]
    public async Task Wrong_password_leaves_draft_and_requested_states_intact()
    {
        var (w, _, retained) = await SampleAsync();
        var draft = await CreateAsync(w, retained.Id);
        var id = draft.Summary.Id;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(MessageCodes.RetentionDisposalSignatureRefused, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).RequestAsync(id, new("wrong", RequestReason), draft.Summary.Version, w.Head))).Code);
        await AssertUnchangedAsync(draft, retained.Id, RetainedSampleStatus.InStorage, expectedUpdates: 0, signatureCount: 0);
        var requested = await RequestAsync(w, draft);
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(MessageCodes.RetentionDisposalSignatureRefused, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).ApproveAsync(id, new("wrong", ApprovalReason, [new(retained.Id, "Keep available")]),
                    requested.Summary.Version, w.Qa))).Code);
        await AssertUnchangedAsync(requested, retained.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 1, signatureCount: 1);
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(2, await verify.AuditLogs.AsNoTracking().CountAsync(a => a.Action == "SignatureFailed"
            && a.EntityId == $"DisposalRequest:{id}" && (a.UserId == w.Head || a.UserId == w.Qa)));
    }

    [PostgresFact]
    public async Task Requester_cannot_approve()
    {
        var (w, _, retained) = await SampleAsync();
        var requested = await RequestAsync(w, await CreateAsync(w, retained.Id));
        await using (var arrange = fixture.CreateDbContext())
        {
            // Even if the original requester subsequently becomes a QA approver.
            var requester = await arrange.Users.SingleAsync(u => u.Id == w.Head);
            requester.RoleId = await arrange.Users.AsNoTracking().Where(u => u.Id == w.Qa).Select(u => u.RoleId).SingleAsync();
            await arrange.SaveChangesAsync();
        }
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(MessageCodes.RetentionDisposalSelfApproval, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason),
                    requested.Summary.Version, w.Head))).Code);
        await AssertUnchangedAsync(requested, retained.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 1, signatureCount: 1);
    }

    [PostgresFact]
    public async Task QA_removes_item_with_reason_and_restores_checked_out_status()
    {
        var (w, _, retained) = await SampleAsync();
        await using (var move = fixture.CreateDbContext(Scenario.Time))
            await TestServiceFactory.Custody(move, Scenario.Time).MoveAsync(retained.Id, RetainedSampleEventKind.TakenOut,
                new(Reason: "Examining package"), retained.Version, w.Head);
        var requested = await RequestAsync(w, await CreateAsync(w, retained.Id));
        await using (var refused = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(MessageCodes.RetentionReasonRequired, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(refused).ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason, [new(retained.Id, "")]),
                    requested.Summary.Version, w.Qa))).Code);
        const string reason = "Hold for planned inspection";
        var closed = await ApproveAsync(w, requested, [new(retained.Id, reason)]);
        Assert.Equal(DisposalRequestStatus.Closed, closed.Summary.Status);
        await using var verify = fixture.CreateDbContext();
        var item = await verify.DisposalRequestItems.AsNoTracking().SingleAsync(i => i.RequestId == closed.Summary.Id);
        Assert.Equal(reason, item.RemovedReason);
        Assert.Null(item.DisposedAtUtc);
        var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == retained.Id);
        Assert.Equal(RetainedSampleStatus.Out, row.Status);
        Assert.Equal(w.Head, row.LastCheckedOutByUserId);
        var approvalSig = Assert.Single(closed.Signatures, s => s.Meaning == SignatureMeaning.DisposalApproved);
        Assert.Contains($"#{retained.Id}={JsonSerializer.Serialize(reason)}", approvalSig.Comment);
        await AssertItemAuditAsync(verify, closed, retained.Id, w.Qa, "Update", "RemovedReason", reason);
        await AssertRequestAuditAsync(verify, closed.Summary.Id, w.Qa, DisposalRequestStatus.Requested, DisposalRequestStatus.Closed, ApprovalReason);
    }

    [PostgresFact]
    public async Task Qa_without_membership_approves_any_section_and_qa_without_view_all_is_refused()
    {
        var w = await Scenario.SeedAsync(fixture);
        var qaWithoutViewAll = await Scenario.AddQaWithoutViewAllAsync(fixture);
        var first = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture, section: w.OtherSection), section: w.OtherSection);
        var second = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture, section: w.OtherSection), section: w.OtherSection);
        DisposalRequestDetailDto requested;
        await using (var arrange = fixture.CreateDbContext(Scenario.Time))
        {
            var service = Scenario.Disposal(arrange);
            var draft = await service.CreateAsync(new(w.OtherSection, [first.Id, second.Id]), w.Outsider);
            requested = await service.RequestAsync(draft.Summary.Id, new(Scenario.Password, RequestReason), draft.Summary.Version, w.Outsider);
        }

        await using (var refused = fixture.CreateDbContext(Scenario.Time))
            await Assert.ThrowsAsync<NotFoundException>(() => Scenario.Disposal(refused)
                .ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason), requested.Summary.Version, qaWithoutViewAll));
        await AssertUnchangedAsync(requested, first.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 1, signatureCount: 1);

        const string removalReason = "Keep one reserve unit";
        DisposalRequestDetailDto approved;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            approved = await Scenario.Disposal(act).ApproveAsync(requested.Summary.Id,
                new(Scenario.Password, ApprovalReason, [new(first.Id, removalReason)]), requested.Summary.Version, w.Qa);

        Assert.Equal(DisposalRequestStatus.Approved, approved.Summary.Status);
        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.UserOrgMemberships.AsNoTracking().AnyAsync(m => m.UserId == w.Qa));
        var entry = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == approved.Summary.Id);
        Assert.Equal(w.Qa, entry.ApprovedByUserId);
        Assert.Equal(RetainedSampleStatus.InStorage, (await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == first.Id)).Status);
        Assert.Equal(RetainedSampleStatus.DisposalRequested, (await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == second.Id)).Status);
        var removedItem = await verify.DisposalRequestItems.AsNoTracking()
            .SingleAsync(i => i.RequestId == approved.Summary.Id && i.RetainedSampleId == first.Id);
        Assert.Equal(removalReason, removedItem.RemovedReason);
        await AssertRequestAuditAsync(verify, approved.Summary.Id, w.Qa, DisposalRequestStatus.Requested, DisposalRequestStatus.Approved, ApprovalReason);
    }

    [PostgresFact]
    public async Task Creator_and_item_adder_cannot_approve()
    {
        var w = await Scenario.SeedAsync(fixture);
        var creator = await Scenario.AddSectionHeadAsync(fixture, w.Section);
        var adder = await Scenario.AddSectionHeadAsync(fixture, w.Section);
        var retained = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));

        DisposalRequestDetailDto draft;
        await using (var createDb = fixture.CreateDbContext(Scenario.Time))
            draft = await Scenario.Disposal(createDb).CreateAsync(new(w.Section), creator);
        DisposalRequestDetailDto withItem;
        await using (var addDb = fixture.CreateDbContext(Scenario.Time))
            withItem = await Scenario.Disposal(addDb).AddItemsAsync(draft.Summary.Id, [retained.Id], draft.Summary.Version, adder);
        DisposalRequestDetailDto requested;
        await using (var reqDb = fixture.CreateDbContext(Scenario.Time))
            requested = await Scenario.Disposal(reqDb).RequestAsync(withItem.Summary.Id, new(Scenario.Password, RequestReason),
                withItem.Summary.Version, w.Head);

        await using (var promoteDb = fixture.CreateDbContext())
        {
            var qaRoleId = await promoteDb.Users.AsNoTracking().Where(u => u.Id == w.Qa).Select(u => u.RoleId).SingleAsync();
            foreach (var user in await promoteDb.Users.Where(u => u.Id == creator || u.Id == adder).ToListAsync())
                user.RoleId = qaRoleId;
            await promoteDb.SaveChangesAsync();
        }

        foreach (var conflictingActor in new[] { creator, adder })
        {
            await using var act = fixture.CreateDbContext(Scenario.Time);
            Assert.Equal(MessageCodes.RetentionDisposalSelfApproval, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason),
                    requested.Summary.Version, conflictingActor))).Code);
        }
        await AssertUnchangedAsync(requested, retained.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 2, signatureCount: 1);

        var approved = await ApproveAsync(w, requested);
        await using var verify = fixture.CreateDbContext();
        var savedRequest = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == approved.Summary.Id);
        Assert.Equal(creator, savedRequest.CreatedByUserId);
        Assert.Equal(w.Head, savedRequest.RequestedByUserId);
        Assert.Equal(w.Qa, savedRequest.ApprovedByUserId);
        var savedItem = await verify.DisposalRequestItems.AsNoTracking()
            .SingleAsync(i => i.RequestId == approved.Summary.Id && i.RetainedSampleId == retained.Id);
        Assert.Equal(adder, savedItem.AddedByUserId);
    }

    [PostgresFact]
    public async Task Disposal_tables_reject_tampering_delete_and_truncate_while_service_transitions_succeed()
    {
        var w = await Scenario.SeedAsync(fixture);
        var first = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var second = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var extra = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var cancelSample = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));

        var draftOnly = await CreateAsync(w);
        await AssertSqlRejectsAsync($"""DELETE FROM "DisposalRequests" WHERE "Id" = {draftOnly.Summary.Id}""");

        var cancelledReq = await RequestAsync(w, await CreateAsync(w, cancelSample.Id));
        await using (var cancelDb = fixture.CreateDbContext(Scenario.Time))
            await Scenario.Disposal(cancelDb).CancelAsync(cancelledReq.Summary.Id, "Hold batch", cancelledReq.Summary.Version, w.Head);
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "Status" = 1 WHERE "Id" = {cancelledReq.Summary.Id}""");

        var draft = await CreateAsync(w, first.Id, second.Id);
        var requested = await RequestAsync(w, draft);
        var id = requested.Summary.Id;

        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "RequestedByUserId" = {w.Qa} WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "RequestSignatureId" = NULL WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "Status" = 1 WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""DELETE FROM "DisposalRequests" WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""INSERT INTO "DisposalRequestItems" ("RequestId", "RetainedSampleId", "AddedByUserId") VALUES ({id}, {extra.Id}, {w.Head})""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequestItems" SET "PreviousStatus" = 2 WHERE "RequestId" = {id} AND "RetainedSampleId" = {first.Id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequestItems" SET "RemovedReason" = 'Tampered' WHERE "RequestId" = {id} AND "RetainedSampleId" = {first.Id}""");
        await AssertSqlRejectsAsync($"""DELETE FROM "DisposalRequestItems" WHERE "RequestId" = {id} AND "RetainedSampleId" = {first.Id}""");

        const string removalReason = "Keep first for stability";
        var approved = await ApproveAsync(w, requested, [new(first.Id, removalReason)]);

        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "ApprovedByUserId" = {w.Head} WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "ApprovalSignatureId" = NULL WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequestItems" SET "RemovedReason" = 'Altered' WHERE "RequestId" = {id} AND "RetainedSampleId" = {first.Id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequestItems" SET "RemovedReason" = 'Sneaky' WHERE "RequestId" = {id} AND "RetainedSampleId" = {second.Id}""");

        DisposalRequestDetailDto closed;
        await using (var disposeDb = fixture.CreateDbContext(Scenario.Time))
            closed = await Scenario.Disposal(disposeDb).DisposeItemAsync(id, new("Incineration", RetainedSampleId: second.Id),
                approved.Summary.Version, w.Head);
        Assert.Equal(DisposalRequestStatus.Closed, closed.Summary.Status);

        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequests" SET "Status" = 3 WHERE "Id" = {id}""");
        await AssertSqlRejectsAsync($"""UPDATE "DisposalRequestItems" SET "Method" = 'Altered' WHERE "RequestId" = {id} AND "RetainedSampleId" = {second.Id}""");
        await AssertSqlRejectsAsync($"""DELETE FROM "DisposalRequestItems" WHERE "RequestId" = {id} AND "RetainedSampleId" = {second.Id}""");
        await AssertSqlRejectsAsync("""TRUNCATE TABLE "DisposalRequestItems" CASCADE""");
        await AssertSqlRejectsAsync("""TRUNCATE TABLE "DisposalRequests" CASCADE""");

        await using var verify = fixture.CreateDbContext();
        var req = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == id);
        Assert.Equal(DisposalRequestStatus.Closed, req.Status);
        Assert.Equal(w.Head, req.RequestedByUserId);
        Assert.Equal(w.Qa, req.ApprovedByUserId);
        var keptRemoved = await verify.DisposalRequestItems.AsNoTracking()
            .SingleAsync(i => i.RequestId == id && i.RetainedSampleId == first.Id);
        Assert.Equal(removalReason, keptRemoved.RemovedReason);
        var disposedItem = await verify.DisposalRequestItems.AsNoTracking()
            .SingleAsync(i => i.RequestId == id && i.RetainedSampleId == second.Id);
        Assert.Equal("Incineration", disposedItem.Method);
    }

    private async Task AssertSqlRejectsAsync(FormattableString sql)
    {
        await using var db = fixture.CreateDbContext();
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync(sql));
    }

    private async Task AssertSqlRejectsAsync(string sql)
    {
        await using var db = fixture.CreateDbContext();
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(sql));
    }

    [PostgresFact]
    public async Task Dispose_before_approval_is_refused_without_side_effects()
    {
        var (w, _, retained) = await SampleAsync();
        var requested = await RequestAsync(w, await CreateAsync(w, retained.Id));
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(MessageCodes.RetentionDisposalState, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).DisposeItemAsync(requested.Summary.Id, new("Incineration", RetainedSampleId: retained.Id),
                    requested.Summary.Version, w.Head))).Code);
        await AssertUnchangedAsync(requested, retained.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 1, signatureCount: 1);
    }

    [PostgresFact]
    public async Task Link_added_after_approval_blocks_disposal_scan()
    {
        var (w, sampleId, retained) = await SampleAsync();
        var approved = await ApproveAsync(w, await RequestAsync(w, await CreateAsync(w, retained.Id)));
        var number = await AddQualityAsync(w, sampleId, QualityRecordType.Complaint, lot: "ab - 123");
        await using (var act = fixture.CreateDbContext(Scenario.Time))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).DisposeItemAsync(approved.Summary.Id, new("Incineration", Scan: $"RS:{retained.Number}"),
                    approved.Summary.Version, w.Head));
            AssertBlockingRecord(refusal, number);
        }
        await AssertUnchangedAsync(approved, retained.Id, RetainedSampleStatus.DisposalRequested, expectedUpdates: 2, signatureCount: 2);
    }

    [PostgresFact]
    public async Task Disposal_closes_when_complete_preserves_record_and_frees_storage_position()
    {
        var w = await Scenario.SeedAsync(fixture);
        var sampleId = await w.AddSampleAsync(fixture);
        int boxId;
        await using (var arrange = fixture.CreateDbContext(Scenario.Time))
            boxId = (await TestServiceFactory.StorageLocation(arrange, Scenario.Time)
                .CreateAsync(new(Scenario.Unique("BOX"), "Box", StorageLevel.Box, GridRows: 1, GridColumns: 1, SectionId: w.Section), w.Head)).Id;
        var retained = await w.RegisterAsync(fixture, sampleId, box: boxId, position: "A1");
        var second = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var approved = await ApproveAsync(w, await RequestAsync(w, await CreateAsync(w, retained.Id, second.Id)));
        DisposalRequestDetailDto partial;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            partial = await Scenario.Disposal(act).DisposeItemAsync(approved.Summary.Id, new("Incineration", Scan: $"RS:{retained.Number}"),
                approved.Summary.Version, w.Head);
        Assert.NotEqual(approved.Summary.Version, partial.Summary.Version);
        Assert.Equal(DisposalRequestStatus.Approved, partial.Summary.Status);
        DisposalRequestDetailDto closed;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
        {
            await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => Scenario.Disposal(act)
                .DisposeItemAsync(partial.Summary.Id, new("Incineration", RetainedSampleId: second.Id), approved.Summary.Version, w.Head));
            closed = await Scenario.Disposal(act).DisposeItemAsync(partial.Summary.Id, new("Incineration", RetainedSampleId: second.Id),
                partial.Summary.Version, w.Head);
        }
        var replacement = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture), box: boxId, position: "A1");
        await using (var delete = fixture.CreateDbContext())
        {
            delete.RetainedSamples.Remove(await delete.RetainedSamples.SingleAsync(r => r.Id == retained.Id));
            await Assert.ThrowsAsync<DbUpdateException>(() => delete.SaveChangesAsync());
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(DisposalRequestStatus.Closed, (await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == closed.Summary.Id)).Status);
        Assert.NotEqual(retained.Id, replacement.Id);
        foreach (var id in new[] { retained.Id, second.Id })
        {
            var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == id);
            Assert.Equal(RetainedSampleStatus.Disposed, row.Status);
            var item = await verify.DisposalRequestItems.AsNoTracking().SingleAsync(i => i.RequestId == closed.Summary.Id && i.RetainedSampleId == id);
            Assert.Equal("Incineration", item.Method);
            Assert.Equal(Scenario.Now.UtcDateTime, item.DisposedAtUtc);
            Assert.Equal(w.Head, item.DisposedByUserId);
            var evt = await verify.RetainedSampleEvents.AsNoTracking().SingleAsync(e => e.RetainedSampleId == id && e.Kind == RetainedSampleEventKind.Disposed);
            Assert.Equal(w.Head, evt.ActorUserId);
            Assert.Equal(Scenario.Now.UtcDateTime, evt.OccurredAtUtc);
            Assert.Equal(closed.Summary.Id, evt.DisposalAuthorizationId);
            await RetentionAuditAssert.CreatedAsync(verify, nameof(RetainedSampleEvent), evt.Id, w.Head, "Kind", (int)RetainedSampleEventKind.Disposed);
            await AssertItemAuditAsync(verify, closed, id, w.Head, "Update", "Method", "Incineration");
        }
        await AssertRequestAuditAsync(verify, closed.Summary.Id, w.Head, DisposalRequestStatus.Approved,
            DisposalRequestStatus.Closed, "All disposal items are complete.");
    }

    [PostgresFact]
    public async Task Wrong_section_and_stale_version_are_refused_for_existing_requests()
    {
        var (w, _, retained) = await SampleAsync();
        var draft = await CreateAsync(w, retained.Id);
        var id = draft.Summary.Id;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
        {
            var service = Scenario.Disposal(act);
            await Assert.ThrowsAsync<NotFoundException>(() => service.GetAsync(id, w.Outsider));
            await Assert.ThrowsAsync<NotFoundException>(() => service.RequestAsync(id, new(Scenario.Password, RequestReason), draft.Summary.Version, w.Outsider));
            await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
                service.RequestAsync(id, new(Scenario.Password, RequestReason), draft.Summary.Version - 1, w.Head));
        }
        await AssertUnchangedAsync(draft, retained.Id, RetainedSampleStatus.InStorage, expectedUpdates: 0, signatureCount: 0);
    }

    [PostgresFact]
    public async Task Draft_removal_and_cancellation_of_requested_disposal_are_audited()
    {
        var (w, _, retained) = await SampleAsync();
        var spare = await w.RegisterAsync(fixture, await w.AddSampleAsync(fixture));
        var draft = await CreateAsync(w, retained.Id, spare.Id);
        DisposalRequestDetailDto trimmed;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            trimmed = await Scenario.Disposal(act).RemoveItemAsync(draft.Summary.Id, spare.Id, draft.Summary.Version, w.Head);
        Assert.NotEqual(draft.Summary.Version, trimmed.Summary.Version);
        Assert.Equal(retained.Id, Assert.Single(trimmed.Items).RetainedSampleId);
        var requested = await RequestAsync(w, trimmed);
        const string reason = "Retain pending inventory reconciliation";
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            await Scenario.Disposal(act).CancelAsync(requested.Summary.Id, reason, requested.Summary.Version, w.Head);
        await using var verify = fixture.CreateDbContext();
        var persisted = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == draft.Summary.Id);
        Assert.Equal(DisposalRequestStatus.Cancelled, persisted.Status);
        Assert.NotNull(persisted.RequestSignatureId);
        Assert.Equal(RetainedSampleStatus.InStorage, (await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == retained.Id)).Status);
        Assert.False(await verify.DisposalRequestItems.AsNoTracking().AnyAsync(i => i.RequestId == persisted.Id && i.RetainedSampleId == spare.Id));
        var deletion = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(DisposalRequestItem)
            && a.EntityId == $"{persisted.Id}:{spare.Id}" && a.Action == "Delete");
        Assert.Equal(w.Head, deletion.UserId);
        Assert.Contains($"\"RetainedSampleId\":{spare.Id}", deletion.PreviousValue);
        Assert.Null(deletion.NewValue);
        await AssertRequestAuditAsync(verify, persisted.Id, w.Head, DisposalRequestStatus.Requested, DisposalRequestStatus.Cancelled, reason);
    }

    private async Task<(Scenario World, int SampleId, RetainedSampleSummaryDto Retained)> SampleAsync()
    {
        var w = await Scenario.SeedAsync(fixture);
        var sampleId = await w.AddSampleAsync(fixture);
        return (w, sampleId, await w.RegisterAsync(fixture, sampleId));
    }

    private async Task<DisposalRequestDetailDto> CreateAsync(Scenario w, params int[] retainedIds)
    {
        DisposalRequestDetailDto draft;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            draft = await Scenario.Disposal(act).CreateAsync(new(w.Section, retainedIds), w.Head);
        await using var verify = fixture.CreateDbContext();
        Assert.Matches($"^DR-{Scenario.Clock.LabToday.Year}-[0-9]{{4,}}$", draft.Summary.Number);
        await RetentionAuditAssert.CreatedAsync(verify, nameof(DisposalRequest), draft.Summary.Id, w.Head, "Status", (int)DisposalRequestStatus.Draft);
        foreach (var id in retainedIds)
            await AssertItemAuditAsync(verify, draft, id, w.Head, "Create", null, null);
        return draft;
    }

    private async Task<DisposalRequestDetailDto> RequestAsync(Scenario w, DisposalRequestDetailDto draft)
    {
        await using var act = fixture.CreateDbContext(Scenario.Time);
        return await Scenario.Disposal(act).RequestAsync(draft.Summary.Id, new(Scenario.Password, RequestReason), draft.Summary.Version, w.Head);
    }

    private async Task<DisposalRequestDetailDto> ApproveAsync(Scenario w, DisposalRequestDetailDto requested,
        IReadOnlyList<DisposalRemoval>? removals = null)
    {
        await using var act = fixture.CreateDbContext(Scenario.Time);
        return await Scenario.Disposal(act).ApproveAsync(requested.Summary.Id, new(Scenario.Password, ApprovalReason, removals),
            requested.Summary.Version, w.Qa);
    }

    private async Task AssertBlockedAddAsync(Scenario w, int retainedId, string number)
    {
        var draft = await CreateAsync(w);
        await using (var act = fixture.CreateDbContext(Scenario.Time))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Scenario.Disposal(act).AddItemsAsync(draft.Summary.Id, [retainedId], draft.Summary.Version, w.Head));
            AssertBlockingRecord(refusal, number);
        }
        await using (var verify = fixture.CreateDbContext())
        {
            Assert.False(await verify.DisposalRequestItems.AsNoTracking().AnyAsync(i => i.RequestId == draft.Summary.Id));
            Assert.Equal(draft.Summary.Version, await verify.DisposalRequests.AsNoTracking()
                .Where(r => r.Id == draft.Summary.Id).Select(r => r.Version).SingleAsync());
            Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(DisposalRequestItem)
                && a.EntityId == $"{draft.Summary.Id}:{retainedId}"));
        }
    }

    private static void AssertBlockingRecord(BusinessRuleException refusal, string number)
    {
        Assert.Equal(MessageCodes.RetentionDisposalLinked, refusal.Code);
        Assert.Contains(number, refusal.Message);
        Assert.Equal(number, refusal.Parameters?["record"]);
    }

    private async Task<string> AddQualityAsync(Scenario w, int sampleId, QualityRecordType type, bool linked = false,
        string? lot = null, bool closed = false)
    {
        await using var db = fixture.CreateDbContext();
        var row = new QualityRecord
        {
            Number = Scenario.Unique("Q"), Title = "Retention evidence", Description = "Disposal link check", Type = type,
            SectionId = w.Section, RaisedByUserId = w.Head, RaisedAtUtc = Scenario.Now.UtcDateTime
        };
        if (type == QualityRecordType.Deviation)
            row.DeviationDetail = new()
            {
                Status = closed ? QualityDeviationStatus.Closed : QualityDeviationStatus.Approved,
                OccurredAtUtc = Scenario.Now.UtcDateTime
            };
        else
            row.ComplaintDetail = new()
            {
                Status = closed ? ComplaintStatus.Closed : ComplaintStatus.Concluded, ItemId = w.Item, LotText = lot,
                ReceivedOn = Scenario.Clock.LabToday, Source = "Customer", ComplaintText = "Batch concern"
            };
        if (linked)
            row.Links.Add(new() { TargetType = QualityLinkTargetType.Sample, TargetId = sampleId, AddedByUserId = w.Head, AddedAtUtc = Scenario.Now.UtcDateTime });
        db.QualityRecords.Add(row);
        await db.SaveChangesAsync();
        return row.Number;
    }

    private async Task AssertUnchangedAsync(DisposalRequestDetailDto state, int retainedId, RetainedSampleStatus sampleStatus,
        int expectedUpdates, int signatureCount)
    {
        var id = state.Summary.Id;
        await using var verify = fixture.CreateDbContext();
        var request = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == id);
        Assert.Equal(state.Summary.Status, request.Status);
        Assert.Equal(state.Summary.Version, request.Version);
        Assert.Equal(sampleStatus, await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == retainedId).Select(r => r.Status).SingleAsync());
        var item = await verify.DisposalRequestItems.AsNoTracking().SingleAsync(i => i.RequestId == id && i.RetainedSampleId == retainedId);
        Assert.Null(item.Method);
        Assert.Null(item.RemovedReason);
        Assert.Equal(expectedUpdates, await verify.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == nameof(DisposalRequest)
            && a.EntityId == id.ToString() && a.Action == "Update"));
        Assert.Equal(signatureCount, await verify.ElectronicSignatures.AsNoTracking().CountAsync(
            s => s.EntityType == nameof(DisposalRequest) && s.EntityId == id));
        Assert.False(await verify.RetainedSampleEvents.AsNoTracking().AnyAsync(e => e.RetainedSampleId == retainedId && e.Kind == RetainedSampleEventKind.Disposed));
    }

    private static async Task AssertSignatureAsync(MicroLimsDbContext verify, DisposalRequestDetailDto detail,
        SignatureMeaning meaning, int actor, uint version, string reason, int? signatureId)
    {
        var manifestation = Assert.Single(detail.Signatures, s => s.Meaning == meaning);
        var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == signatureId);
        Assert.Equal(signature.Id, manifestation.Id);
        Assert.Equal(actor, signature.UserId);
        Assert.Equal(detail.Summary.Id, signature.EntityId);
        Assert.Equal(nameof(DisposalRequest), signature.EntityType);
        Assert.Equal(meaning, signature.MeaningOfSignature);
        Assert.Equal($"(v{version}) {reason}", manifestation.Comment);
        Assert.Equal(await verify.Users.AsNoTracking().Where(u => u.Id == actor).Select(u => u.FullName).SingleAsync(), manifestation.Signer);
        Assert.Equal(Scenario.Now, manifestation.SignedAtUtc);
        Assert.Equal(TimeSpan.Zero, manifestation.SignedAtUtc.Offset);
        Assert.Equal(meaning == SignatureMeaning.DisposalRequested ? "I request the disposal of the listed samples." : "I approve the disposal of the listed samples.", manifestation.MeaningText);
        await RetentionAuditAssert.CreatedAsync(verify, nameof(ElectronicSignature), signature.Id, actor, "MeaningOfSignature", (int)meaning);
    }

    private static async Task AssertItemAuditAsync(MicroLimsDbContext verify, DisposalRequestDetailDto request,
        int retainedId, int actor, string action, string? field, string? expected)
    {
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(DisposalRequestItem)
            && a.EntityId == $"{request.Summary.Id}:{retainedId}" && a.UserId == actor && a.Action == action
            && (field == null || a.Reason == expected));
        if (field is null)
        {
            Assert.Null(audit.PreviousValue);
            Assert.Contains($"\"RetainedSampleId\":{retainedId}", audit.NewValue);
        }
        else
        {
            RetentionAuditAssert.Values(audit, field, null, expected);
        }
    }

    private static async Task AssertRequestAuditAsync(MicroLimsDbContext verify, int requestId, int actor,
        DisposalRequestStatus oldStatus, DisposalRequestStatus newStatus, string reason)
    {
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(DisposalRequest)
            && a.EntityId == requestId.ToString() && a.Action == "Update" && a.Reason == reason);
        Assert.Equal(actor, audit.UserId);
        RetentionAuditAssert.Values(audit, "Status", (int)oldStatus, (int)newStatus);
    }
}
