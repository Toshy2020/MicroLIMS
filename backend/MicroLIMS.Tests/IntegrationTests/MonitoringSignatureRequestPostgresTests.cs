using System.Data.Common;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Services.MyWork;
using MicroLIMS.Application.Services.MyWork.Sources;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The monitoring plan's two signed changes as requests: a window change and a deviation closure take effect only
// when a second person signs them on their own screen.
public class MonitoringSignatureRequestPostgresTests(PostgresTestFixture fixture) : IClassFixture<PostgresTestFixture>
{
    private const string Password = "Fixture-only-monitoring-password!";
    // Sunday 25 Oct 2026, 09:00 in Cairo; the second person signs a day later.
    private static readonly FixedTimeProvider Asked = new(new DateTimeOffset(2026, 10, 25, 6, 0, 0, TimeSpan.Zero));
    private static readonly FixedTimeProvider Signed = new(new DateTimeOffset(2026, 10, 26, 7, 30, 0, TimeSpan.Zero));
    private static readonly DateOnly WindowStart = new(2026, 11, 1);
    private static readonly DateOnly WindowEnd = new(2026, 11, 5);
    private static readonly DateOnly Target = new(2026, 11, 3);

    private sealed record World(int Requester, string RequesterName, int Signer, int Reader, int Outsider, int ManageOnly,
        int Room, int Config, int Revision);

    // ---- window change ----

    [PostgresFact]
    [Trait("Requirement", "FS-MON-012")]
    public async Task Window_change_waits_for_the_second_person_and_keeps_both_signatures()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var version = (await OccurrenceAsync(id)).Version;

        var request = await ChangeAsync(w, id, new DateOnly(2026, 11, 4), new DateOnly(2026, 11, 8));

        var unchanged = await OccurrenceAsync(id);
        Assert.Equal((Target, WindowEnd, version), (unchanged.TargetDate!.Value, unchanged.WindowEnd, unchanged.Version));
        Assert.Equal((SignatureRequestStatus.Waiting, SignatureRequestKind.MonitoringWindowChange, (long)version),
            (request.Status, request.Kind, request.ExpectedVersion));
        Assert.Equal(("2026-11-03", "2026-11-04"), request.Changes.Where(c => c.Field == "targetDate").Select(c => (c.OldValue!, c.NewValue!)).Single());
        Assert.Equal("2026-11-08", request.Changes.Single(c => c.Field == "windowEnd").NewValue);
        await using (var assert = fixture.CreateDbContext())
        {
            Assert.False(await assert.MonitoringOccurrenceEvents.AsNoTracking().AnyAsync(e => e.MonitoringOccurrenceId == id));
            var first = await assert.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == request.FirstSignatureId);
            Assert.Equal((w.Requester, SignatureMeaning.MonitoringOccurrenceWindowChangeRequested, nameof(SignatureRequest), request.Id),
                (first.UserId, first.MeaningOfSignature, first.EntityType, first.EntityId));
        }

        await SignAsync(w, request, w.Signer);

        var changed = await OccurrenceAsync(id);
        Assert.Equal((new DateOnly(2026, 11, 4), new DateOnly(2026, 11, 8), WindowEnd),
            (changed.TargetDate!.Value, changed.WindowEnd, changed.OriginalWindowEnd));
        await using var verify = fixture.CreateDbContext();
        var signed = await verify.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
        Assert.Equal((SignatureRequestStatus.Signed, (int?)w.Signer, (DateTime?)Signed.GetUtcNow().UtcDateTime),
            (signed.Status, signed.DecidedByUserId, signed.DecidedAtUtc));
        var second = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == signed.SecondSignatureId);
        Assert.Equal((w.Signer, SignatureMeaning.MonitoringOccurrenceWindowChanged), (second.UserId, second.MeaningOfSignature));
        var events = await verify.MonitoringOccurrenceEvents.AsNoTracking()
            .Where(e => e.MonitoringOccurrenceId == id).OrderBy(e => e.Id).ToListAsync();
        Assert.Equal([OccurrenceEventType.TargetDateChanged, OccurrenceEventType.WindowExtended], events.Select(e => e.EventType));
        Assert.All(events, e => Assert.Equal((w.Requester, signed.FirstSignatureId, signed.SecondSignatureId, "Room busy that week"),
            (e.PerformedByUserId!.Value, e.ElectronicSignatureId, e.SecondElectronicSignatureId, e.Reason)));
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(MonitoringOccurrence)
            && a.EntityId == id.ToString() && a.Action == "Update");
        Assert.Equal(w.Requester, audit.UserId);
        Assert.Contains("2026-11-05", audit.PreviousValue);
        Assert.Contains("2026-11-08", audit.NewValue);

        await using var read = fixture.CreateDbContext(Signed);
        var detail = await Occurrences(read, Signed).GetDetailAsync(w.Reader, id);
        var shown = detail.Events.First();
        Assert.Equal((w.RequesterName, true), (shown.PerformedBy, shown.Signed));
        await using var names = fixture.CreateDbContext();
        Assert.Equal((await names.Users.AsNoTracking().SingleAsync(u => u.Id == w.Signer)).Username, shown.SecondSigner);
        var room = await names.Rooms.AsNoTracking().Include(r => r.Department).SingleAsync(r => r.Id == w.Room);
        Assert.Equal((room.Name, room.Department!.Name, "TAMC"),
            (detail.Summary.Target, detail.Summary.Group, detail.Items.Single().Label));
        Assert.Null(detail.Summary.Waiting);
    }

    [PostgresFact]
    public async Task Window_change_is_refused_at_once_when_it_breaks_a_rule()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);

        await RefusedAsync(MessageCodes.MonitoringWindowUnchanged, () => ChangeAsync(w, id, null, WindowEnd));
        await RefusedAsync(MessageCodes.MonitoringTargetDateOutsideWindow, () => ChangeAsync(w, id, new DateOnly(2026, 11, 10), WindowEnd));
        await RefusedAsync(MessageCodes.MonitoringWindowEndBeforeStart, () => ChangeAsync(w, id, null, new DateOnly(2026, 10, 10)));
        await RefusedAsync(MessageCodes.MonitoringWindowEndNotWorkingDay, () => ChangeAsync(w, id, null, new DateOnly(2026, 11, 7)));
        await RefusedAsync(MessageCodes.MonitoringReasonTooShort, () => ChangeAsync(w, id, null, new DateOnly(2026, 11, 8), "no"));
        await Assert.ThrowsAsync<SignatureVerificationException>(() =>
            ChangeAsync(w, id, null, new DateOnly(2026, 11, 8), password: "wrong-password"));

        await using var assert = fixture.CreateDbContext();
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.RequestedByUserId == w.Requester));
    }

    [PostgresFact]
    public async Task Window_change_only_one_waits_and_only_another_approver_signs_it()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));

        await RefusedAsync(MessageCodes.SignatureRequestAlreadyWaiting, () => ChangeAsync(w, id, null, new DateOnly(2026, 11, 9)));
        await RefusedAsync(MessageCodes.SignatureRequestSelfDecisionRefused, () => SignAsync(w, request, w.Requester));
        await Assert.ThrowsAnyAsync<Exception>(() => SignAsync(w, request, w.ManageOnly));
        await Assert.ThrowsAsync<SignatureVerificationException>(() => SignAsync(w, request, w.Signer, "wrong-password"));

        Assert.Equal(WindowEnd, (await OccurrenceAsync(id)).WindowEnd);
        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(request.Id));
    }

    [PostgresFact]
    public async Task Window_change_signing_rechecks_the_requester_and_the_calendar()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W46", new DateOnly(2026, 11, 8), new DateOnly(2026, 11, 12), new DateOnly(2026, 11, 10));
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 16));

        // The new end became a holiday after the request.
        await using (var db = fixture.CreateDbContext())
        {
            db.LabCalendarDates.Add(new LabCalendarDate { Date = new DateOnly(2026, 11, 16) });
            await db.SaveChangesAsync();
        }
        await RefusedAsync(MessageCodes.MonitoringWindowEndNotWorkingDay, () => SignAsync(w, request, w.Signer));
        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(request.Id));

        await using (var db = fixture.CreateDbContext())
        {
            db.LabCalendarDates.RemoveRange(db.LabCalendarDates.Where(d => d.Date == new DateOnly(2026, 11, 16)));
            (await db.Users.SingleAsync(u => u.Id == w.Requester)).IsActive = false;
            await db.SaveChangesAsync();
        }
        await Assert.ThrowsAnyAsync<Exception>(() => SignAsync(w, request, w.Signer));

        Assert.Equal(new DateOnly(2026, 11, 12), (await OccurrenceAsync(id)).WindowEnd);
        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(request.Id));
        await using var assert = fixture.CreateDbContext();
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.UserId == w.Signer));
    }

    [PostgresFact]
    public async Task Signing_is_refused_when_the_requester_lost_the_permission_they_asked_with()
    {
        var w = await ArrangeAsync();
        var window = await ChangeAsync(w, await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target),
            null, new DateOnly(2026, 11, 8));
        var closure = await CloseAsync(w, DeviationClosure.Justified, await AddDeviationAsync(w, "2026-W40"));
        await using (var db = fixture.CreateDbContext())
        {
            // The requester keeps an active account that may only read the plan.
            var viewer = await db.Users.AsNoTracking().Where(u => u.Id == w.Reader).Select(u => u.RoleId).SingleAsync();
            (await db.Users.SingleAsync(u => u.Id == w.Requester)).RoleId = viewer;
            await db.SaveChangesAsync();
        }

        await RefusedAsync(MessageCodes.SignatureRequestRequesterIneligible, () => SignAsync(w, window, w.Signer));
        await RefusedAsync(MessageCodes.SignatureRequestRequesterIneligible, () => SignAsync(w, closure, w.Signer));

        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(window.Id));
        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(closure.Id));
    }

    [PostgresFact]
    public async Task A_water_window_change_is_read_only_within_the_readers_laboratory()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        await using (var db = fixture.CreateDbContext())
        {
            var section = new DocumentSection { Name = TestData.Unique("water_lab"), Code = TestData.Unique("WL") };
            section.Department = new DocumentDepartment { Code = TestData.Unique("WD"), Name = TestData.Unique("water_dept") };
            db.DocumentSections.Add(section);
            await db.SaveChangesAsync();
            var occurrence = await db.MonitoringOccurrences.SingleAsync(o => o.Id == id);
            occurrence.Category = MonitoringCategory.Water;
            occurrence.LabSectionId = section.Id;
            await db.SaveChangesAsync();
        }
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));

        await using var read = fixture.CreateDbContext(Asked);
        var service = TestServiceFactory.SignatureRequests(read, Asked);
        // The reader belongs to no laboratory, so the water record and its request are not theirs to read.
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.GetByIdAsync(request.Id, w.Reader));
        Assert.DoesNotContain((await service.ListAsync(w.Reader, pageSize: 100)).Items, r => r.Id == request.Id);
        // Requester and eligible signer still do.
        Assert.Equal(request.Id, (await service.GetByIdAsync(request.Id, w.Signer)).Id);
        Assert.Equal(request.Id, (await service.GetByIdAsync(request.Id, w.Requester)).Id);
    }

    [PostgresFact]
    public async Task Window_change_of_a_changed_occurrence_is_outdated_at_signing()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));
        await using (var db = fixture.CreateDbContext())
        {
            (await db.MonitoringOccurrences.SingleAsync(o => o.Id == id)).TargetDate = new DateOnly(2026, 11, 4);
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(w, request, w.Signer));

        Assert.Equal(SignatureRequestStatus.Outdated, await StatusAsync(request.Id));
        Assert.Equal(WindowEnd, (await OccurrenceAsync(id)).WindowEnd);
    }

    [PostgresFact]
    public async Task Skipping_an_occurrence_ends_its_waiting_window_change()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));

        await using (var db = Act(w.Requester, Asked))
            await Occurrences(db, Asked).SkipAsync(id, new SkipOccurrenceRequest("Room closed for works", Password), w.Requester, null);

        await AssertEndedAsync(request.Id, w.Requester, "The occurrence was skipped.");
    }

    [PostgresFact]
    public async Task A_new_plan_revision_ends_the_waiting_window_change_of_what_it_retires()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2027-W10", new DateOnly(2027, 3, 7), new DateOnly(2027, 3, 11), new DateOnly(2027, 3, 9));
        int draft;
        await using (var db = fixture.CreateDbContext())
        {
            // Nothing in the master data asks for this room any more, so revision 2 retires its occurrence.
            var approved = new MonitoringPlanRevision { Year = 2027, RevisionNumber = 1, Status = PlanRevisionStatus.Approved,
                EffectiveFrom = new DateOnly(2027, 1, 1), GeneratedByUserId = w.Requester, GeneratedAt = Asked.GetUtcNow().UtcDateTime };
            var next = new MonitoringPlanRevision { Year = 2027, RevisionNumber = 2, Status = PlanRevisionStatus.Draft,
                EffectiveFrom = new DateOnly(2027, 1, 1), GeneratedByUserId = w.Requester, GeneratedAt = Asked.GetUtcNow().UtcDateTime };
            db.AddRange(approved, next);
            await db.SaveChangesAsync();
            (await db.MonitoringOccurrences.SingleAsync(o => o.Id == id)).CreatedByRevisionId = approved.Id;
            await db.SaveChangesAsync();
            draft = next.Id;
        }
        var request = await ChangeAsync(w, id, null, new DateOnly(2027, 3, 14));

        await using (var db = Act(w.Signer, Asked))
        {
            var plan = new MonitoringPlanService(db, Clock(Asked), new ElectronicSignatureService(db, Asked),
                new UserSectionScopeService(db), TestServiceFactory.SignatureRequests(db, Asked));
            await plan.ApproveAsync(draft, new ApprovePlanRequest(Password, "Room removed from the plan"), w.Signer, null);
        }

        await AssertEndedAsync(request.Id, w.Signer, "The occurrence was retired by a new plan revision.");
        Assert.Equal(OccurrenceExceptionState.Retired, (await OccurrenceAsync(id)).ExceptionState);
    }

    [PostgresFact]
    public async Task A_waiting_window_change_does_not_stop_the_missed_work_scan()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W40", new DateOnly(2026, 9, 27), new DateOnly(2026, 10, 1), null);
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 1));

        await using (var db = fixture.CreateDbContext(Asked))
            await Deviations(db, Asked).DetectAsync();
        await SignAsync(w, request, w.Signer);

        await using var assert = fixture.CreateDbContext();
        var deviation = await assert.MonitoringDeviations.AsNoTracking().SingleAsync(d => d.MonitoringOccurrenceId == id);
        Assert.Equal(DeviationStatus.Open, deviation.Status);
        Assert.Equal(new DateOnly(2026, 11, 1), (await OccurrenceAsync(id)).WindowEnd);
    }

    // ---- reading ----

    [PostgresFact]
    public async Task A_waiting_change_is_read_by_the_record_readers_and_shown_on_the_record()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var missed = await AddDeviationAsync(w, "2026-W40");
        var window = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));
        var closure = await CloseAsync(w, DeviationClosure.Justified, missed);

        foreach (var request in new[] { window, closure })
        {
            foreach (var user in new[] { w.Requester, w.Signer, w.Reader })
            {
                await using var db = fixture.CreateDbContext(Asked);
                var service = TestServiceFactory.SignatureRequests(db, Asked);
                Assert.Equal(request.Id, (await service.GetByIdAsync(request.Id, user)).Id);
                Assert.Contains((await service.ListAsync(user, pageSize: 100)).Items, r => r.Id == request.Id);
                Assert.Equal(request.Id, Assert.Single(await service.ForRecordAsync(request.EntityType, request.EntityId, user)).Id);
            }
            await using var outsiderDb = fixture.CreateDbContext(Asked);
            var outsider = TestServiceFactory.SignatureRequests(outsiderDb, Asked);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => outsider.GetByIdAsync(request.Id, w.Outsider));
            Assert.DoesNotContain((await outsider.ListAsync(w.Outsider, pageSize: 100)).Items, r => r.Id == request.Id);
            Assert.Empty(await outsider.ForRecordAsync(request.EntityType, request.EntityId, w.Outsider));
        }

        await using var read = fixture.CreateDbContext(Asked);
        var expected = (window.Id, SignatureRequestKind.MonitoringWindowChange, w.RequesterName, Asked.GetUtcNow().UtcDateTime);
        var detail = (await Occurrences(read, Asked).GetDetailAsync(w.Reader, id)).Summary.Waiting!;
        Assert.Equal(expected, (detail.RequestId, detail.Kind, detail.RequestedBy, detail.RequestedAtUtc));
        var listed = (await Occurrences(read, Asked).GetCalendarAsync(w.Reader, WindowStart, WindowEnd, null, false))
            .Single(o => o.Id == id);
        Assert.Equal(window.Id, listed.Waiting!.RequestId);
        var row = (await Deviations(read, Asked).ListAsync(DeviationStatus.Open, null)).Items.Single(d => d.Id == missed);
        Assert.Equal((closure.Id, SignatureRequestKind.MonitoringDeviationClose), (row.Waiting!.RequestId, row.Waiting.Kind));
    }

    [PostgresFact]
    public async Task The_waiting_notice_costs_the_same_queries_for_one_record_or_many()
    {
        var w = await ArrangeAsync();
        var first = await AddDeviationAsync(w, "2026-W38");
        await ChangeAsync(w, (await DeviationAsync(first)).MonitoringOccurrenceId, null, new DateOnly(2026, 11, 8));
        await CloseAsync(w, DeviationClosure.Justified, first);
        var one = await CountDeviationListAsync();
        var second = await AddDeviationAsync(w, "2026-W39");
        await CloseAsync(w, DeviationClosure.Justified, second);
        var third = await AddDeviationAsync(w, "2026-W37");
        await CloseAsync(w, DeviationClosure.Justified, third);

        Assert.Equal(one, await CountDeviationListAsync());
    }

    // ---- what the screens read ----

    [PostgresFact]
    public async Task The_request_says_what_will_change_and_who_may_act()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var missed = await AddDeviationAsync(w, "2026-W40");
        var window = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));
        var closure = await CloseAsync(w, DeviationClosure.Justified, missed);

        Assert.Equal((false, false, true, "MonitoringApprover", w.RequesterName),
            (window.CanSign, window.CanRefuse, window.CanWithdraw, window.RequiredSigner, window.RequestedByName));
        Assert.Equal((nameof(SignatureMeaning.MonitoringOccurrenceWindowChanged),
                "I change the window or target date of this monitoring occurrence."),
            (window.SecondSignatureMeaning, window.SecondSignatureMeaningText));
        Assert.Equal(["target", "period", "windowStart", "targetDate", "windowEnd"], window.Changes.Select(c => c.Field));
        var end = window.Changes.Single(c => c.Field == "windowEnd");
        Assert.Equal(("2026-11-05", "2026-11-08"), (end.OldValue, end.NewValue));
        Assert.Equal(["closure", "deviations"], closure.Changes.Select(c => c.Field));
        Assert.Equal(nameof(DeviationClosure.Justified), closure.Changes[0].NewValue);
        Assert.Equal([(await DeviationAsync(missed)).Number], closure.Changes[1].Items!);

        foreach (var (user, expected) in new[] { (w.Signer, (true, true, false)), (w.Reader, (false, false, false)),
                     (w.Requester, (false, false, true)) })
        {
            await using var db = fixture.CreateDbContext(Asked);
            var service = TestServiceFactory.SignatureRequests(db, Asked);
            var one = await service.GetByIdAsync(window.Id, user);
            var listed = (await service.ListAsync(user, pageSize: 100)).Items.Single(r => r.Id == window.Id);
            Assert.Equal(expected, (one.CanSign, one.CanRefuse, one.CanWithdraw));
            Assert.Equal(expected, (listed.CanSign, listed.CanRefuse, listed.CanWithdraw));
        }
    }

    [PostgresFact]
    public async Task The_request_list_costs_the_same_queries_for_one_request_or_many()
    {
        var w = await ArrangeAsync();
        async Task<int> CountAsync()
        {
            var counter = new CommandCounter();
            await using var db = fixture.CreateDbContext(counter);
            await TestServiceFactory.SignatureRequests(db, Asked).ListAsync(w.Requester, pageSize: 100);
            return counter.Count;
        }
        await CloseAsync(w, DeviationClosure.Justified, await AddDeviationAsync(w, "2026-W38"));
        var one = await CountAsync();
        await CloseAsync(w, DeviationClosure.Justified, await AddDeviationAsync(w, "2026-W39"));
        await ChangeAsync(w, await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target), null, new DateOnly(2026, 11, 8));

        Assert.Equal(one, await CountAsync());
    }

    [PostgresFact]
    public async Task My_work_shows_each_waiting_request_to_its_signers_and_requester()
    {
        var w = await ArrangeAsync();
        var id = await AddOccurrenceAsync(w, "2026-W45", WindowStart, WindowEnd, Target);
        var request = await ChangeAsync(w, id, null, new DateOnly(2026, 11, 8));

        var signer = Assert.Single(await RowsAsync(w.Signer, Asked), r => r.Target.SignatureRequestId == request.Id);
        Assert.Equal(("signatureRequests", "signature-request", request.SubjectSummary, "Sign: monitoring window change",
                $"Requested by {w.RequesterName}"),
            (signer.GroupKey, signer.Target.Type, signer.Identifier, signer.Title, signer.Context));
        var requester = Assert.Single(await RowsAsync(w.Requester, Asked), r => r.Target.SignatureRequestId == request.Id);
        Assert.Equal(("Your request: monitoring window change", "Waiting for a second approver"), (requester.Title, requester.Context));
        Assert.Empty(await RowsAsync(w.Reader, Asked));
        Assert.Empty(await RowsAsync(w.ManageOnly, Asked));

        await RefuseAsync(w, request, "Keep the planned week");

        Assert.DoesNotContain(await RowsAsync(w.Signer, Signed), r => r.Target.SignatureRequestId == request.Id);
        var refused = Assert.Single(await RowsAsync(w.Requester, Signed), r => r.Target.SignatureRequestId == request.Id);
        Assert.Equal("Refused: Keep the planned week", refused.Context);
        // Refused and outdated rows leave the list after fourteen days.
        Assert.Single(await RowsAsync(w.Requester, new FixedTimeProvider(Signed.GetUtcNow().AddDays(14).AddMinutes(-1))),
            r => r.Target.SignatureRequestId == request.Id);
        Assert.DoesNotContain(await RowsAsync(w.Requester, new FixedTimeProvider(Signed.GetUtcNow().AddDays(14).AddMinutes(1))),
            r => r.Target.SignatureRequestId == request.Id);
    }

    private async Task RefuseAsync(World w, SignatureRequestDto request, string reason)
    {
        await using var db = Act(w.Signer, Signed);
        var version = (await db.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id)).Version;
        await TestServiceFactory.SignatureRequests(db, Signed).RefuseAsync(new RefuseOrWithdrawCommand(request.Id, version, w.Signer, reason));
    }

    private async Task<IReadOnlyList<MyWorkItem>> RowsAsync(int user, TimeProvider time)
    {
        await using var db = fixture.CreateDbContext(time);
        var errors = new RecordingErrors();
        var service = new MyWorkService(db, new UserSectionScopeService(db), Clock(time), new Settings(), errors,
            [new SignatureRequestsSource(db)]);
        var response = await service.GetAsync(user, null);
        Assert.Empty(response.UnavailableSources);
        var rows = response.Groups.SelectMany(g => g.Items).ToList();
        var summary = await service.GetSummaryAsync(user);
        Assert.Equal(response.Groups.Sum(g => g.Count), summary.Total);
        Assert.Equal(rows.Count, summary.Total);
        return rows;
    }

    private sealed class Settings : ISystemSettingsReader
    {
        public Task<int> GetIntAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(7);
        public Task<bool> GetBoolAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<string> GetStringAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(string.Empty);
    }

    private sealed class RecordingErrors : IErrorCaptureService
    {
        public Task CaptureAsync(ErrorCaptureRequest request, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException(request.Message);
    }

    // ---- deviation closure ----

    [PostgresFact]
    [Trait("Requirement", "FS-MON-010")]
    public async Task Closure_waits_and_then_closes_every_chosen_deviation_under_one_pair()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");

        var request = await CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, a, b);

        foreach (var id in new[] { a, b })
        {
            var open = await DeviationAsync(id);
            Assert.Equal((DeviationStatus.Open, (int?)null, (int?)null, (DateTime?)null),
                (open.Status, open.ClosureSignatureId, open.ClosureSecondSignatureId, open.ClosedAt));
        }
        await using (var assert = fixture.CreateDbContext())
        {
            var targets = await assert.SignatureRequestTargets.AsNoTracking().Where(t => t.SignatureRequestId == request.Id).ToListAsync();
            Assert.Equal([a, b], targets.Select(t => t.EntityId).Order());
            Assert.Equal(SignatureMeaning.MonitoringDeviationClosureRequested,
                (await assert.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == request.FirstSignatureId)).MeaningOfSignature);
        }

        await SignAsync(w, request, w.Signer);

        await using var verify = fixture.CreateDbContext();
        var signed = await verify.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
        var second = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == signed.SecondSignatureId);
        Assert.Equal((w.Signer, SignatureMeaning.MonitoringDeviationClosed), (second.UserId, second.MeaningOfSignature));
        foreach (var id in new[] { a, b })
        {
            var closed = await DeviationAsync(id);
            Assert.Equal(
                (DeviationStatus.Closed, (DeviationClosure?)DeviationClosure.NotApplicableBeforeGoLive, (int?)w.Requester,
                    (DateTime?)Signed.GetUtcNow().UtcDateTime, signed.FirstSignatureId, signed.SecondSignatureId, "Before the plan went live"),
                (closed.Status, closed.Closure, closed.ClosedByUserId, closed.ClosedAt, closed.ClosureSignatureId,
                    closed.ClosureSecondSignatureId, closed.ClosureReason));
            Assert.Equal(OccurrenceExceptionState.Skipped, (await OccurrenceAsync(closed.MonitoringOccurrenceId)).ExceptionState);
            var skipped = await verify.MonitoringOccurrenceEvents.AsNoTracking()
                .SingleAsync(e => e.MonitoringOccurrenceId == closed.MonitoringOccurrenceId);
            Assert.Equal((OccurrenceEventType.Skipped, (int?)w.Requester, signed.FirstSignatureId, signed.SecondSignatureId),
                (skipped.EventType, skipped.PerformedByUserId, skipped.ElectronicSignatureId, skipped.SecondElectronicSignatureId));
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(x => x.EntityName == nameof(MonitoringDeviation)
                && x.EntityId == id.ToString() && x.Action == "Update" && x.UserId > 0);
            Assert.Equal(w.Requester, audit.UserId);
        }
    }

    [PostgresFact]
    public async Task A_justified_closure_leaves_the_occurrence_alone_and_takes_it_off_the_due_list()
    {
        var w = await ArrangeAsync();
        var id = await AddDeviationAsync(w, "2026-W40");
        var occurrence = (await DeviationAsync(id)).MonitoringOccurrenceId;
        async Task<bool> DueAsync()
        {
            await using var db = fixture.CreateDbContext(Signed);
            return (await Occurrences(db, Signed).GetDueAsync(w.Requester, null)).Items.Any(i => i.Id == occurrence);
        }
        var request = await CloseAsync(w, DeviationClosure.Justified, id);
        Assert.True(await DueAsync());

        await SignAsync(w, request, w.Signer);

        Assert.Equal(OccurrenceExceptionState.None, (await OccurrenceAsync(occurrence)).ExceptionState);
        Assert.False(await DueAsync());
    }

    [PostgresFact]
    public async Task An_excursion_is_closed_only_as_investigated()
    {
        var w = await ArrangeAsync();
        var occurrence = await AddOccurrenceAsync(w, "2026-W42", new DateOnly(2026, 10, 18), new DateOnly(2026, 10, 22), null);
        await StartTestAsync(w, occurrence, ResultStatus.OutOfSpecification);
        await using (var db = fixture.CreateDbContext(Asked))
            await Deviations(db, Asked).DetectAsync();
        int id;
        await using (var read = fixture.CreateDbContext())
            id = (await read.MonitoringDeviations.AsNoTracking().SingleAsync(d => d.MonitoringOccurrenceId == occurrence)).Id;

        await RefusedAsync(MessageCodes.MonitoringDeviationClosureNotAllowed,
            () => CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, id));
        await SignAsync(w, await CloseAsync(w, DeviationClosure.Investigated, "Resampled, within limits", id), w.Signer);

        Assert.Equal((DeviationStatus.Closed, (DeviationClosure?)DeviationClosure.Investigated),
            ((await DeviationAsync(id)).Status, (await DeviationAsync(id)).Closure));
    }

    [PostgresFact]
    public async Task A_not_applicable_closure_is_not_accepted_once_a_test_was_started()
    {
        var w = await ArrangeAsync();
        var id = await AddDeviationAsync(w, "2026-W40");
        await StartTestAsync(w, (await DeviationAsync(id)).MonitoringOccurrenceId);

        await RefusedAsync(MessageCodes.MonitoringDeviationTestAlreadyStarted,
            () => CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, id));

        await using var assert = fixture.CreateDbContext();
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.RequestedByUserId == w.Requester));
    }

    [PostgresFact]
    public async Task Closure_is_refused_at_once_when_it_breaks_a_rule_or_overlaps_a_waiting_one()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");

        await RefusedAsync(MessageCodes.MonitoringReasonTooShort, () => CloseAsync(w, DeviationClosure.Justified, "no", a));
        await RefusedAsync(MessageCodes.MonitoringChooseAtLeastOneDeviation, () => CloseAsync(w, DeviationClosure.Justified, "Explained", []));
        await RefusedAsync(MessageCodes.MonitoringDeviationClosureNotAllowed, () => CloseAsync(w, DeviationClosure.Investigated, a));

        var waiting = await CloseAsync(w, DeviationClosure.Justified, a);
        var overlap = await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(w, DeviationClosure.Justified, b, a));
        Assert.Equal(MessageCodes.MonitoringDeviationAwaitingSignature, overlap.Code);
        Assert.Contains((await DeviationAsync(a)).Number, overlap.Message);

        await SignAsync(w, waiting, w.Signer);
        await RefusedAsync(MessageCodes.MonitoringDeviationAlreadyClosed, () => CloseAsync(w, DeviationClosure.Justified, a));
        Assert.Equal(DeviationStatus.Open, (await DeviationAsync(b)).Status);
    }

    [PostgresFact]
    public async Task Closure_signing_closes_all_or_none_when_a_test_was_started_after_the_request()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");
        var request = await CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, a, b);
        await StartTestAsync(w, (await DeviationAsync(b)).MonitoringOccurrenceId);

        await RefusedAsync(MessageCodes.MonitoringDeviationTestAlreadyStarted, () => SignAsync(w, request, w.Signer));

        Assert.Equal(DeviationStatus.Open, (await DeviationAsync(a)).Status);
        Assert.Equal(SignatureRequestStatus.Waiting, await StatusAsync(request.Id));
        await using var assert = fixture.CreateDbContext();
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.UserId == w.Signer));
    }

    [PostgresFact]
    public async Task Closure_from_a_stale_list_is_a_conflict_and_writes_nothing()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");
        var shown = await CurrentAsync([a, b]);
        await using (var db = fixture.CreateDbContext())
        {
            (await db.MonitoringDeviations.SingleAsync(d => d.Id == b)).DueDate = new DateOnly(2027, 1, 1);
            await db.SaveChangesAsync();
        }
        int signatures;
        await using (var db = fixture.CreateDbContext())
            signatures = await db.ElectronicSignatures.AsNoTracking().CountAsync(s => s.UserId == w.Requester);

        await using (var db = Act(w.Requester, Asked))
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => Deviations(db, Asked).CloseAsync(
                new CloseDeviationsRequest(shown, DeviationClosure.Justified, "Explained", Password), w.Requester, null));

        await using var assert = fixture.CreateDbContext();
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.RequestedByUserId == w.Requester));
        Assert.False(await assert.SignatureRequestTargets.AsNoTracking().AnyAsync(t =>
            t.EntityType == nameof(MonitoringDeviation) && (t.EntityId == a || t.EntityId == b)));
        Assert.Equal(signatures, await assert.ElectronicSignatures.AsNoTracking().CountAsync(s => s.UserId == w.Requester));
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(l => l.UserId == w.Requester
            && l.ActionCode == SignatureRequestService.SubmittedActionCode));
    }

    [PostgresFact]
    public async Task Closure_with_the_listed_versions_waits_with_those_versions_on_its_targets()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");
        List<DeviationToClose> shown;
        await using (var db = fixture.CreateDbContext(Asked))
            shown = (await Deviations(db, Asked).ListAsync(DeviationStatus.Open, null)).Items
                .Where(d => d.Id == a || d.Id == b).Select(d => new DeviationToClose(d.Id, d.Version)).ToList();

        int requestId;
        await using (var db = Act(w.Requester, Asked))
            requestId = (await Deviations(db, Asked).CloseAsync(
                new CloseDeviationsRequest(shown, DeviationClosure.Justified, "Explained", Password), w.Requester, null)).Id;

        await using var assert = fixture.CreateDbContext();
        var targets = await assert.SignatureRequestTargets.AsNoTracking()
            .Where(t => t.SignatureRequestId == requestId).OrderBy(t => t.EntityId).ToListAsync();
        Assert.Equal(shown.OrderBy(d => d.Id).Select(d => (d.Id, d.Version)),
            targets.Select(t => (t.EntityId, (uint)t.ExpectedVersion)));
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(l => l.UserId == w.Requester
            && l.ActionCode == SignatureRequestService.SubmittedActionCode && l.EntityId == requestId.ToString()));
    }

    [PostgresFact]
    public async Task Closure_of_a_changed_deviation_is_outdated_and_closes_nothing()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");
        var request = await CloseAsync(w, DeviationClosure.Justified, a, b);
        await using (var db = fixture.CreateDbContext())
        {
            (await db.MonitoringDeviations.SingleAsync(d => d.Id == b)).DueDate = new DateOnly(2027, 1, 1);
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(w, request, w.Signer));

        Assert.Equal(SignatureRequestStatus.Outdated, await StatusAsync(request.Id));
        Assert.Equal(DeviationStatus.Open, (await DeviationAsync(a)).Status);
    }

    [PostgresFact]
    public async Task Skipping_ends_a_waiting_not_applicable_closure_but_not_a_justified_one()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var b = await AddDeviationAsync(w, "2026-W39");
        var notApplicable = await CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, a);
        var justified = await CloseAsync(w, DeviationClosure.Justified, b);

        foreach (var id in new[] { a, b })
        {
            await using var db = Act(w.Requester, Asked);
            await Occurrences(db, Asked).SkipAsync((await DeviationAsync(id)).MonitoringOccurrenceId,
                new SkipOccurrenceRequest("Room closed for works", Password), w.Requester, null);
        }

        await AssertEndedAsync(notApplicable.Id, w.Requester, "The occurrence was skipped.");
        await SignAsync(w, justified, w.Signer);
        Assert.Equal(DeviationStatus.Closed, (await DeviationAsync(b)).Status);
    }

    [PostgresFact]
    public async Task Signing_a_not_applicable_closure_ends_the_window_change_of_the_skipped_occurrence()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var window = await ChangeAsync(w, (await DeviationAsync(a)).MonitoringOccurrenceId, null, new DateOnly(2026, 11, 8));
        var closure = await CloseAsync(w, DeviationClosure.NotApplicableBeforeGoLive, a);

        await SignAsync(w, closure, w.Signer);

        Assert.Equal(SignatureRequestStatus.Signed, await StatusAsync(closure.Id));
        await AssertEndedAsync(window.Id, w.Signer, "The occurrence was skipped.");
    }

    // ---- signature trails ----

    [PostgresFact]
    public async Task Deviation_signature_trail_shows_request_signatures_only_to_readers_of_the_monitoring_record()
    {
        var w = await ArrangeAsync();
        var a = await AddDeviationAsync(w, "2026-W38");
        var request = await CloseAsync(w, DeviationClosure.Justified, a);
        await SignAsync(w, request, w.Signer);
        var occurrence = (await DeviationAsync(a)).MonitoringOccurrenceId;
        var window = await ChangeAsync(w, occurrence, null, new DateOnly(2026, 11, 8));
        await SignAsync(w, window, w.Signer);

        Assert.Empty(await TrailAsAsync(w.Outsider, nameof(MonitoringDeviation), a));
        Assert.Empty(await TrailAsAsync(w.ManageOnly, nameof(MonitoringDeviation), a));
        Assert.Empty(await TrailAsAsync(w.Outsider, nameof(MonitoringOccurrence), occurrence));
        Assert.Empty(await TrailAsAsync(w.ManageOnly, nameof(MonitoringOccurrence), occurrence));

        foreach (var allowed in new[] { w.Reader, w.Requester, w.Signer })
        {
            Assert.Equal(2, (await TrailAsAsync(allowed, nameof(MonitoringDeviation), a)).Count);
            Assert.Equal(2, (await TrailAsAsync(allowed, nameof(MonitoringOccurrence), occurrence)).Count);
        }
    }

    [PostgresFact]
    public async Task Water_occurrence_signature_trail_is_hidden_from_a_section_head_of_another_laboratory()
    {
        var w = await ArrangeAsync();
        var scenarios = new ActionGuardScenarios(fixture);
        var waterLab = await scenarios.SectionAsync();
        var otherLab = await scenarios.SectionAsync();
        var otherHead = await scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SignaturesManage, PermissionConstants.MonitoringPlanView], otherLab);
        var ownHead = await scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SignaturesManage, PermissionConstants.MonitoringPlanView], waterLab);
        int occurrence;
        await using (var db = fixture.CreateDbContext(Asked))
        {
            var point = new WaterSamplingPoint { Code = TestData.Unique("WSP"), Location = "Loop" };
            db.WaterSamplingPoints.Add(point);
            await db.SaveChangesAsync();
            var row = new MonitoringOccurrence
            {
                CreatedByRevisionId = w.Revision, Category = MonitoringCategory.Water,
                TargetType = MonitoringTargetType.WaterSamplingPoint, WaterSamplingPointId = point.Id,
                LabSectionId = waterLab.Id, PeriodKey = "2026-W45", FrequencySnapshot = "Weekly",
                TargetDate = Target, OriginalTargetDate = Target, WindowStart = WindowStart, WindowEnd = WindowEnd,
                OriginalWindowEnd = WindowEnd
            };
            db.MonitoringOccurrences.Add(row);
            await db.SaveChangesAsync();
            occurrence = row.Id;
        }
        var window = await ChangeAsync(w, occurrence, new DateOnly(2026, 11, 4), new DateOnly(2026, 11, 8));
        await SignAsync(w, window, w.Signer);

        Assert.Empty(await TrailAsAsync(otherHead.Id, nameof(MonitoringOccurrence), occurrence));
        Assert.Equal(2, (await TrailAsAsync(ownHead.Id, nameof(MonitoringOccurrence), occurrence)).Count);
    }

    private async Task<List<SignatureDto>> TrailAsAsync(int userId, string entityType, int entityId)
    {
        await using var db = fixture.CreateDbContext();
        var controller = new MicroLIMS.API.Controllers.SignaturesController(
            TestServiceFactory.SignatureRequests(db, TimeProvider.System))
        {
            ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext
            {
                HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext
                {
                    User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(
                        [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier,
                            userId.ToString(System.Globalization.CultureInfo.InvariantCulture))], "test"))
                }
            }
        };
        var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.GetTrail(entityType, entityId));
        var response = Assert.IsType<MicroLIMS.Shared.Responses.ApiResponse<object>>(ok.Value);
        return Assert.IsType<List<SignatureDto>>(response.Data);
    }

    // ---- setup ----

    private static LabClock Clock(TimeProvider time) => new(time, LabClock.ResolveTimeZone("Africa/Cairo"));

    private static MonitoringOccurrenceService Occurrences(MicroLimsDbContext db, TimeProvider time) =>
        new(db, Clock(time), new OccurrenceStatusService(db, Clock(time)), new ElectronicSignatureService(db, time),
            new UserSectionScopeService(db), TestServiceFactory.SignatureRequests(db, time));

    private static MonitoringDeviationService Deviations(MicroLimsDbContext db, TimeProvider time) =>
        new(db, Clock(time), new OccurrenceStatusService(db, Clock(time)), TestServiceFactory.SignatureRequests(db, time));

    private MicroLimsDbContext Act(int user, TimeProvider time)
    {
        var db = fixture.CreateDbContext(time);
        db.CurrentUserId = user;
        return db;
    }

    private async Task<SignatureRequestDto> ChangeAsync(World w, int occurrence, DateOnly? target, DateOnly end,
        string reason = "Room busy that week", string password = Password)
    {
        await using var db = Act(w.Requester, Asked);
        return await Occurrences(db, Asked).ChangeWindowAsync(occurrence,
            new ChangeWindowRequest(target, end, reason, password), w.Requester, null);
    }

    private Task<SignatureRequestDto> CloseAsync(World w, DeviationClosure closure, params int[] ids) =>
        CloseAsync(w, closure, "Before the plan went live", ids);

    private async Task<SignatureRequestDto> CloseAsync(World w, DeviationClosure closure, string reason, params int[] ids)
    {
        await using var db = Act(w.Requester, Asked);
        return await Deviations(db, Asked).CloseAsync(
            new CloseDeviationsRequest(await CurrentAsync(ids), closure, reason, Password), w.Requester, null);
    }

    // The chosen deviations at the version the list shows now.
    private async Task<List<DeviationToClose>> CurrentAsync(int[] ids)
    {
        await using var db = fixture.CreateDbContext();
        var versions = await db.MonitoringDeviations.AsNoTracking().Where(d => ids.Contains(d.Id))
            .ToDictionaryAsync(d => d.Id, d => d.Version);
        return ids.Select(id => new DeviationToClose(id, versions.GetValueOrDefault(id))).ToList();
    }

    private async Task SignAsync(World w, SignatureRequestDto request, int signer, string password = Password)
    {
        uint version;
        await using (var read = fixture.CreateDbContext())
            version = (await read.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id)).Version;
        await using var db = Act(signer, Signed);
        await TestServiceFactory.SignatureRequests(db, Signed).SignAsync(
            new SignRequestCommand(request.Id, version, signer, password, "Checked against the plan", null));
    }

    private static async Task RefusedAsync(string code, Func<Task> act)
    {
        var refusal = await Assert.ThrowsAnyAsync<Exception>(act);
        Assert.Equal(code, Assert.IsAssignableFrom<ICodedMessage>(refusal).Code);
    }

    private async Task AssertEndedAsync(int requestId, int actor, string reason)
    {
        await using var assert = fixture.CreateDbContext();
        var ended = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == requestId);
        Assert.Equal((SignatureRequestStatus.Outdated, (int?)actor, reason), (ended.Status, ended.DecidedByUserId, ended.DecisionReason));
        Assert.False(await assert.SignatureRequestTargets.AsNoTracking().AnyAsync(t => t.SignatureRequestId == requestId && t.IsWaiting));
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == SignatureRequestService.OutdatedActionCode
            && a.EntityId == requestId.ToString() && a.UserId == actor));
    }

    private async Task<SignatureRequestStatus> StatusAsync(int requestId)
    {
        await using var db = fixture.CreateDbContext();
        return (await db.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == requestId)).Status;
    }

    private async Task<MonitoringOccurrence> OccurrenceAsync(int id)
    {
        await using var db = fixture.CreateDbContext();
        return await db.MonitoringOccurrences.AsNoTracking().SingleAsync(o => o.Id == id);
    }

    private async Task<MonitoringDeviation> DeviationAsync(int id)
    {
        await using var db = fixture.CreateDbContext();
        return await db.MonitoringDeviations.AsNoTracking().SingleAsync(d => d.Id == id);
    }

    private async Task<int> CountDeviationListAsync()
    {
        var counter = new CommandCounter();
        await using var db = fixture.CreateDbContext(counter);
        await Deviations(db, Asked).ListAsync(DeviationStatus.Open, null);
        return counter.Count;
    }

    private sealed class CommandCounter : DbCommandInterceptor
    {
        private int _count;
        public int Count => Volatile.Read(ref _count);

        public override ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            DbDataReader result, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref _count);
            return ValueTask.FromResult(result);
        }
    }

    private async Task<World> ArrangeAsync()
    {
        await using var db = fixture.CreateDbContext(Asked);
        async Task<Role> RoleAsync(params string[] codes)
        {
            var role = new Role { Name = TestData.Unique("mon_role"), Type = RoleType.SectionHead, IsActive = true };
            db.Roles.Add(role);
            await db.SaveChangesAsync();
            foreach (var code in codes)
            {
                var permission = await db.Permissions.SingleOrDefaultAsync(p => p.Code == code);
                if (permission is null)
                {
                    permission = new Permission { Code = code, Description = code };
                    db.Permissions.Add(permission);
                    await db.SaveChangesAsync();
                }
                db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permission.Id });
            }
            await db.SaveChangesAsync();
            return role;
        }

        var head = await RoleAsync(PermissionConstants.MonitoringPlanView, PermissionConstants.MonitoringPlanManage,
            PermissionConstants.MonitoringPlanApprove);
        var viewer = await RoleAsync(PermissionConstants.MonitoringPlanView);
        var manager = await RoleAsync(PermissionConstants.MonitoringPlanManage);
        var none = await RoleAsync();
        var hash = TestPasswords.Hash(Password);
        User NewUser(Role role)
        {
            var name = TestData.Unique("mon_user");
            var user = new User { Username = name, FullName = name, RoleId = role.Id, PasswordHash = hash, IsActive = true };
            db.Users.Add(user);
            return user;
        }
        var requester = NewUser(head);
        var signer = NewUser(head);
        var reader = NewUser(viewer);
        var outsider = NewUser(none);
        var manageOnly = NewUser(manager);
        var room = new Room
        {
            Name = TestData.Unique("mon_room"), Department = new Department { Name = TestData.Unique("mon_department") },
            GradeClassification = "A"
        };
        db.Rooms.Add(room);
        await db.SaveChangesAsync();
        var config = new RoomTestConfiguration { RoomId = room.Id, TestType = "PassiveAirSample", TestCode = "TAMC" };
        db.RoomTestConfigurations.Add(config);
        // A plan year of its own: revision numbers are unique per year.
        var year = 3000 + (int)(Interlocked.Increment(ref _years));
        var revision = new MonitoringPlanRevision
        {
            Year = year, RevisionNumber = 1, Status = PlanRevisionStatus.Approved,
            EffectiveFrom = new DateOnly(2026, 1, 1), GeneratedAt = Asked.GetUtcNow().UtcDateTime, GeneratedByUserId = requester.Id
        };
        db.MonitoringPlanRevisions.Add(revision);
        await db.SaveChangesAsync();
        return new World(requester.Id, requester.FullName, signer.Id, reader.Id, outsider.Id, manageOnly.Id,
            room.Id, config.Id, revision.Id);
    }

    private static int _years;

    private async Task<int> AddOccurrenceAsync(World w, string period, DateOnly start, DateOnly end, DateOnly? target)
    {
        await using var db = fixture.CreateDbContext(Asked);
        var occurrence = new MonitoringOccurrence
        {
            CreatedByRevisionId = w.Revision,
            Category = MonitoringCategory.EnvironmentalMonitoring,
            TargetType = MonitoringTargetType.Room,
            RoomId = w.Room,
            PeriodKey = period,
            FrequencySnapshot = "Weekly",
            TargetDate = target,
            OriginalTargetDate = target,
            WindowStart = start,
            WindowEnd = end,
            OriginalWindowEnd = end,
            Items = [new() { RoomTestConfigurationId = w.Config }]
        };
        db.MonitoringOccurrences.Add(occurrence);
        await db.SaveChangesAsync();
        return occurrence.Id;
    }

    // An open missed-work deviation on its own occurrence, as the scan opens it.
    private async Task<int> AddDeviationAsync(World w, string period)
    {
        var occurrence = await AddOccurrenceAsync(w, period, new DateOnly(2026, 9, 13), new DateOnly(2026, 9, 17), null);
        await using (var db = fixture.CreateDbContext(Asked))
            await Deviations(db, Asked).DetectAsync();
        await using var read = fixture.CreateDbContext();
        return (await read.MonitoringDeviations.AsNoTracking().SingleAsync(d => d.MonitoringOccurrenceId == occurrence)).Id;
    }

    private async Task StartTestAsync(World w, int occurrence, ResultStatus result = ResultStatus.WithinLimits)
    {
        await using var db = fixture.CreateDbContext(Asked);
        var at = Asked.GetUtcNow().UtcDateTime;
        var cause = new CauseOfTesting { Name = TestData.Unique("cause"), IsActive = true };
        var sample = new Sample { ReferenceNumber = TestData.Unique("EM"), Category = SampleCategory.EnvironmentalMonitoring, ReceivedAt = at, SampledAt = at, CauseOfTesting = cause, ReceivedByUserId = w.Requester };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        var order = new TestOrder { SampleId = sample.Id, TestCode = "TAMC", Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved,
            SectionId = await db.DocumentSections.Select(s => s.Id).FirstAsync() };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();
        db.SampleLocations.Add(new SampleLocation
        {
            SampleId = sample.Id, TestOrderId = order.Id, LocationType = LocationType.Room,
            RoomTestConfigurationId = w.Config, MonitoringOccurrenceId = occurrence, Status = result
        });
        await db.SaveChangesAsync();
    }
}
