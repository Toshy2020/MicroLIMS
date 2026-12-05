using System.Runtime.CompilerServices;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using static MicroLIMS.Domain.Enums.IdentificationStatus;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-003")]
public sealed class IdentificationAttemptPostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Each_manual_method_persists_entered_facts_details_and_audit()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var name = $"  Generated identity {Guid.NewGuid():N}  ";
        var (kit, vitek, simple) = await RecordThreeAsync(s.Actor, isolate.Id, name);

        await using var check = fixture.CreateDbContext();
        var query = new IdentificationQueries(check, new UserSectionScopeService(check));
        var details = await query.GetAsync(isolate.Id, s.Actor, 1, 50);
        Assert.Equal(isolate.Id, details.Isolate.Id);
        Assert.Equal(new KitDetails("Kit", "Lot 1", "0010", 91.2m, "Kit comment"), details.Attempts.Single(a => a.Id == kit).Kit);
        var vitekDto = details.Attempts.Single(a => a.Id == vitek);
        Assert.Equal(new VitekDetails("Card", "100102", 91.9m), vitekDto.Vitek);
        Assert.Equal("Typed report", vitekDto.EntryReason);
        Assert.Equal("Confidence text", vitekDto.ConfidenceText);
        Assert.Equal(91.9m, vitekDto.Confidence);
        Assert.Equal(91.2m, details.Attempts.Single(a => a.Id == kit).Confidence);
        Assert.Equal(new SimpleTestDetails(PhenotypicTestType.Gram, "Observed", "Morphology"),
            Assert.Single(details.Attempts.Single(a => a.Id == simple).SimpleTests));
        Assert.Equal(new[] { IdentificationMethod.ManualKit, IdentificationMethod.Vitek2, IdentificationMethod.SimpleTests },
            details.Attempts.Select(a => a.Method));
        foreach (var attempt in details.Attempts)
        {
            Assert.Equal(s.Actor, attempt.RecordedByUserId);
            Assert.Equal(Now.UtcDateTime, attempt.RecordedAtUtc);
            Assert.Equal(attempt.Id == simple ? Pending : HeldUnmapped, attempt.Status);
            Assert.Equal(name, attempt.ReportedName);
            Assert.Null(attempt.OrganismId);
            Assert.Null(attempt.RawSha256);
            Assert.Null(attempt.IngestVersionId);
            var audit = await AuditAsync(check, nameof(IdentificationAttempt), attempt.Id, s.Actor, "Create");
            Assert.Contains(name, audit.NewValue);
            if (attempt.Id == vitek)
                Assert.Equal("Typed report", audit.Reason);
        }

        var kitRow = await check.Set<KitIdentification>().AsNoTracking().SingleAsync(t => t.IdentificationAttemptId == kit);
        var vitekRow = await check.Set<VitekIdentification>().AsNoTracking().SingleAsync(t => t.IdentificationAttemptId == vitek);
        var simpleRow = await check.Set<SimpleTestResult>().AsNoTracking().SingleAsync(t => t.IdentificationAttemptId == simple);
        Assert.Contains("0010", (await AuditAsync(check, nameof(KitIdentification), kitRow.Id, s.Actor, "Create")).NewValue);
        Assert.Contains("100102", (await AuditAsync(check, nameof(VitekIdentification), vitekRow.Id, s.Actor, "Create")).NewValue);
        Assert.Contains("Morphology", (await AuditAsync(check, nameof(SimpleTestResult), simpleRow.Id, s.Actor, "Create")).NewValue);
        Assert.Null(details.Isolate.FinalAttemptId);
    }

    [PostgresFact]
    public async Task Manual_vitek_requires_reason_and_simple_tests_follow_source_rules()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var legacy = await _setup.SeedAsync(legacy: true, submitPlating: true);
        var biochemical = await _setup.CreateAsync(s, plating: true);
        var legacyIsolate = await _setup.CreateAsync(legacy, plating: true);
        var location = await _setup.CreateAsync(s);
        var gram = new SimpleTestRequest(PhenotypicTestType.Gram, "Observed", null);
        var oxidase = gram with { TestType = PhenotypicTestType.Oxidase };
        var antibiogram = gram with { TestType = PhenotypicTestType.Antibiogram };
        var kit = gram with { TestType = PhenotypicTestType.IdentificationKit };

        await using (var act = _setup.Act(s.Actor))
        {
            var service = Attempts(act);
            var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => service.RecordVitekManualAsync(location.Id,
                new("Card", null, $"Generated {Guid.NewGuid():N}", null, null, " "), s.Actor));
            Assert.Equal(MessageCodes.IdentificationEntryReasonRequired, missing.Code);
            foreach (var (id, test) in new[] { (biochemical.Id, gram with { TestType = PhenotypicTestType.Coagulase }),
                (biochemical.Id, antibiogram), (biochemical.Id, kit) })
            {
                var disallowed = await Assert.ThrowsAsync<BusinessRuleException>(() => service.RecordSimpleTestsAsync(id, new(null, [test]), s.Actor));
                Assert.Equal(MessageCodes.IdentificationSimpleTestNotAllowed, disallowed.Code);
            }
            var missingType = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RecordSimpleTestsAsync(location.Id, new(null, [gram with { TestType = null }]), s.Actor));
            Assert.Equal(MessageCodes.IdentificationDetailsRequired, missingType.Code);
            var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RecordSimpleTestsAsync(location.Id, new(null, [gram, gram]), s.Actor));
            Assert.Equal(MessageCodes.IdentificationDuplicateSimpleTest, duplicate.Code);
            await service.RecordSimpleTestsAsync(biochemical.Id, new(null, [oxidase]), s.Actor);
        }
        await using (var act = _setup.Act(legacy.Actor))
            await Attempts(act).RecordSimpleTestsAsync(legacyIsolate.Id, new(null, [gram]), legacy.Actor);

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.Set<IdentificationAttempt>().AsNoTracking().AnyAsync(a => a.IsolateId == location.Id));
        foreach (var (id, actor, expected) in new[] { (biochemical.Id, s.Actor, oxidase), (legacyIsolate.Id, legacy.Actor, gram) })
        {
            var attempt = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.IsolateId == id);
            var row = await check.Set<SimpleTestResult>().AsNoTracking().SingleAsync(t => t.IdentificationAttemptId == attempt.Id);
            Assert.Equal(expected, new SimpleTestRequest(row.TestType, row.Result, row.Morphology));
            Assert.Equal(IdentificationStatus.Pending, attempt.Status);
            await AuditAsync(check, nameof(IdentificationAttempt), attempt.Id, actor, "Create");
            await AuditAsync(check, nameof(SimpleTestResult), row.Id, actor, "Create");
        }
    }

    [PostgresFact]
    public async Task Allowed_simple_tests_read_returns_location_and_plate_segment_sets_and_refuses_outside_section()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var location = await _setup.CreateAsync(s);
        var plate = await _setup.CreateAsync(s, plating: true);
        IReadOnlyList<PhenotypicTestType> locationTests;
        IReadOnlyList<PhenotypicTestType> plateTests;
        await using (var act = _setup.Act(s.Actor))
        {
            locationTests = await Attempts(act).GetAllowedSimpleTestsAsync(location.Id, s.Actor);
            plateTests = await Attempts(act).GetAllowedSimpleTestsAsync(plate.Id, s.Actor);
        }

        Assert.Equal(new[] { PhenotypicTestType.Gram, PhenotypicTestType.Catalase,
            PhenotypicTestType.Oxidase, PhenotypicTestType.Coagulase }, locationTests.Order());
        Assert.Equal(new[] { PhenotypicTestType.Gram, PhenotypicTestType.Oxidase }, plateTests.Order());
        await using var outsider = _setup.Act(s.OutsideActor);
        Assert.Equal(MessageCodes.IdentificationSectionAccessDenied,
            (await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                Attempts(outsider).GetAllowedSimpleTestsAsync(plate.Id, s.OutsideActor))).Code);
    }

    [PostgresFact]
    public async Task Plate_A_allows_both_biochemical_steps_but_not_the_test_after_plate_B()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var isolate = await _setup.CreateAsync(s, plating: true);
        var before = await _setup.CountWritesAsync(s);
        var gram = new SimpleTestRequest(PhenotypicTestType.Gram, "Observed", null);
        var oxidase = gram with { TestType = PhenotypicTestType.Oxidase };
        var catalase = gram with { TestType = PhenotypicTestType.Catalase };
        await using (var act = _setup.Act(s.Actor))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Attempts(act).RecordSimpleTestsAsync(isolate.Id, new(null, [catalase]), s.Actor));
            Assert.Equal(MessageCodes.IdentificationSimpleTestNotAllowed, refused.Code);
        }
        Assert.Equal(before, await _setup.CountWritesAsync(s));

        AttemptDto created;
        await using (var act = _setup.Act(s.Actor))
            created = await Attempts(act).RecordSimpleTestsAsync(isolate.Id, new(null, [gram, oxidase]), s.Actor);
        await using var check = fixture.CreateDbContext();
        var tests = await check.Set<SimpleTestResult>().AsNoTracking().Where(t => t.IdentificationAttemptId == created.Id).ToListAsync();
        Assert.Equal(new[] { PhenotypicTestType.Gram, PhenotypicTestType.Oxidase }, tests.Select(t => t.TestType).Order());
        await AuditAsync(check, nameof(IdentificationAttempt), created.Id, s.Actor, "Create");
        foreach (var test in tests)
            await AuditAsync(check, nameof(SimpleTestResult), test.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Attempt_facts_are_immutable()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var attempt = await SeedAttemptAsync(s, isolate.Id, Pending);
        await _setup.AssertSqlRefusedAsync($"""UPDATE "IdentificationAttempts" SET "ReportedName" = {"replacement"} WHERE "Id" = {attempt}""", "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync($"""DELETE FROM "IdentificationAttempts" WHERE "Id" = {attempt}""", "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync($"""
            TRUNCATE TABLE "IdentificationAttempts", "Isolates", "KitIdentifications", "VitekIdentifications", "SimpleTestResults"
            """, "IdentificationAttempts");
    }

    [PostgresFact]
    public async Task Attempt_status_moves_forward_only()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var statuses = Enum.GetValues<IdentificationStatus>();
        var edges = new HashSet<(IdentificationStatus, IdentificationStatus)>
        {
            (Pending, Proposed), (Pending, AwaitingConfirmation), (Pending, HeldUnmapped),
            (HeldUnmapped, Proposed), (HeldUnmapped, AwaitingConfirmation),
            (Proposed, Accepted), (Proposed, AwaitingConfirmation),
            (AwaitingConfirmation, Accepted), (AwaitingConfirmation, Rejected)
        };

        await PostgresCases.RunAsync(from fromStatus in statuses from toStatus in statuses select (fromStatus, toStatus), async pair =>
        {
            var (from, to) = pair;
            var attempt = await SeedAttemptAsync(s, isolate.Id, from);
            FormattableString change = $"""UPDATE "IdentificationAttempts" SET "Status" = {(int)to} WHERE "Id" = {attempt}""";
            if (from == to || edges.Contains(pair))
                await UpdateAsync(change);
            else
                await _setup.AssertSqlRefusedAsync(change, "IdentificationAttempts");

            await using var check = fixture.CreateDbContext();
            var stored = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == attempt);
            Assert.Equal(from == to || edges.Contains(pair) ? to : from, stored.Status);
        });
    }

    [PostgresFact]
    [Trait("Requirement", "FS-IDN-004")]
    public async Task Attempt_mapping_is_assigned_once_during_evaluation()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var organism = await SeedOrganismAsync();
        var replacement = await SeedOrganismAsync();
        var cases = from fromStatus in new[] { Pending, HeldUnmapped }
                    from toStatus in new[] { Proposed, AwaitingConfirmation }
                    from byGenus in new[] { false, true }
                    select (fromStatus, toStatus, byGenus);
        await PostgresCases.RunAsync(cases, async c =>
        {
            var attempt = await SeedAttemptAsync(s, isolate.Id, c.fromStatus);
            if (c.byGenus)
                await UpdateAsync($"""
                    UPDATE "IdentificationAttempts" SET "GenusOnly" = {"Recorded genus"}, "Status" = {(int)c.toStatus} WHERE "Id" = {attempt}
                    """);
            else
                await UpdateAsync($"""
                    UPDATE "IdentificationAttempts" SET "OrganismId" = {organism}, "Status" = {(int)c.toStatus} WHERE "Id" = {attempt}
                    """);

            // Accompany the attempted mapping edit with a legal status edge.
            var next = (int)Accepted;
            FormattableString clear = $"""
                UPDATE "IdentificationAttempts" SET "GenusOnly" = NULL, "OrganismId" = NULL, "Status" = {next} WHERE "Id" = {attempt}
                """;
            FormattableString change = c.byGenus
                ? (FormattableString)$"""UPDATE "IdentificationAttempts" SET "GenusOnly" = {"Replacement genus"}, "Status" = {next} WHERE "Id" = {attempt}"""
                : $"""UPDATE "IdentificationAttempts" SET "OrganismId" = {replacement}, "Status" = {next} WHERE "Id" = {attempt}""";
            FormattableString swap = c.byGenus
                ? (FormattableString)$"""UPDATE "IdentificationAttempts" SET "GenusOnly" = NULL, "OrganismId" = {organism}, "Status" = {next} WHERE "Id" = {attempt}"""
                : $"""UPDATE "IdentificationAttempts" SET "OrganismId" = NULL, "GenusOnly" = {"Recorded genus"}, "Status" = {next} WHERE "Id" = {attempt}""";
            foreach (var edit in new[] { clear, change, swap })
                await _setup.AssertSqlRefusedAsync(edit, "IdentificationAttempts");

            await using var check = fixture.CreateDbContext();
            var stored = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == attempt);
            Assert.Equal(c.toStatus, stored.Status);
            Assert.Equal(c.byGenus ? null : (int?)organism, stored.OrganismId);
            Assert.Equal(c.byGenus ? "Recorded genus" : null, stored.GenusOnly);
        });

        // Seed mapped rows in otherwise eligible starting statuses so the OLD-value guard,
        // independent of the status-edge guard, has to refuse a replacement.
        // Malformed-row trigger probes: these mappings predate the permitted assignment edge.
        var mappedPending = await SeedMalformedMappedAttemptAsync(s, isolate.Id, Pending, organism: organism);
        var mappedHeld = await SeedMalformedMappedAttemptAsync(s, isolate.Id, HeldUnmapped, genus: "Recorded genus");
        await _setup.AssertSqlRefusedAsync($"""
            UPDATE "IdentificationAttempts" SET "OrganismId" = {replacement}, "Status" = {(int)Proposed} WHERE "Id" = {mappedPending}
            """, "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync($"""
            UPDATE "IdentificationAttempts" SET "GenusOnly" = {"Replacement genus"}, "Status" = {(int)AwaitingConfirmation} WHERE "Id" = {mappedHeld}
            """, "IdentificationAttempts");

        var pending = await SeedAttemptAsync(s, isolate.Id, Pending);
        var proposed = await SeedAttemptAsync(s, isolate.Id, Proposed);
        foreach (var edit in new FormattableString[]
        {
            $"""UPDATE "IdentificationAttempts" SET "OrganismId" = {organism} WHERE "Id" = {pending}""",
            $"""UPDATE "IdentificationAttempts" SET "OrganismId" = {organism}, "Status" = {(int)HeldUnmapped} WHERE "Id" = {pending}""",
            $"""UPDATE "IdentificationAttempts" SET "OrganismId" = {organism}, "GenusOnly" = {"Recorded genus"}, "Status" = {(int)Proposed} WHERE "Id" = {pending}""",
            $"""UPDATE "IdentificationAttempts" SET "OrganismId" = {organism}, "Status" = {(int)AwaitingConfirmation} WHERE "Id" = {proposed}""",
            $"""UPDATE "IdentificationAttempts" SET "GenusOnly" = {"Recorded genus"} WHERE "Id" = {proposed}"""
        })
            await _setup.AssertSqlRefusedAsync(edit, "IdentificationAttempts");
    }

    [PostgresFact]
    public async Task Attempt_decision_fields_allow_first_assignment_only()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var attempt = await SeedAttemptAsync(s, isolate.Id, AwaitingConfirmation);
        await UpdateAsync($"""
            UPDATE "IdentificationAttempts" SET "AnalystChoice" = {(int)IdentificationChoice.Repeat},
                "ChoiceReason" = {"First reason"}, "ChosenByUserId" = {s.Actor} WHERE "Id" = {attempt}
            """);
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "AnalystChoice" = {(int)IdentificationChoice.OtherMethod} WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "AnalystChoice" = NULL WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "ChoiceReason" = {"Other reason"} WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "ChoiceReason" = NULL WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "ChosenByUserId" = {s.OutsideActor} WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "ChosenByUserId" = NULL WHERE "Id" = {attempt}""",
            "IdentificationAttempts");
        (string Column, object First, object Replacement)[] fields =
        [
            ("ConfirmedByUserId", s.Actor, s.OutsideActor),
            ("ConfirmedAtUtc", Now.UtcDateTime, Now.UtcDateTime.AddHours(1))
        ];
        await AssertOnceOnlyAsync("IdentificationAttempts", attempt, fields);

        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == attempt);
        Assert.Equal((IdentificationChoice.Repeat, "First reason", s.Actor, Now.UtcDateTime),
            (stored.AnalystChoice, stored.ChoiceReason, stored.ConfirmedByUserId, stored.ConfirmedAtUtc));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-IDN-002")]
    public async Task Isolate_trigger_refuses_fact_changes_delete_and_truncate_but_allows_final_attempt_link()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var other = await _setup.CreateAsync(s);
        var first = await SeedAttemptAsync(s, isolate.Id, Accepted);
        var second = await SeedAttemptAsync(s, isolate.Id, Accepted);
        var unrelated = await SeedAttemptAsync(s, other.Id, Accepted);
        await _setup.AssertSqlRefusedAsync($"""UPDATE "Isolates" SET "Number" = {"replacement"} WHERE "Id" = {isolate.Id}""", "Isolates");
        await _setup.AssertSqlRefusedAsync($"""DELETE FROM "Isolates" WHERE "Id" = {isolate.Id}""", "Isolates");
        await _setup.AssertSqlRefusedAsync($"""
            TRUNCATE TABLE "Isolates", "IdentificationAttempts", "KitIdentifications", "VitekIdentifications", "SimpleTestResults"
            """, "Isolates");

        await UpdateAsync(Link(first));
        await UpdateAsync(Link(second));
        await _setup.AssertSqlRefusedAsync(Link(unrelated), "Isolates", PostgresErrorCodes.ForeignKeyViolation,
            "FK_Isolates_IdentificationAttempts_FinalAttemptId_Id");
        await AssertOnceOnlyAsync("Isolates", isolate.Id,
        [
            ("VoidedAtUtc", Now.UtcDateTime, Now.UtcDateTime.AddHours(1)),
            ("VoidedByUserId", s.Actor, s.OutsideActor),
            ("VoidReason", "First reason", "Replacement reason")
        ]);

        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(second, stored.FinalAttemptId);
        Assert.Equal((Now.UtcDateTime, s.Actor, "First reason"), (stored.VoidedAtUtc, stored.VoidedByUserId, stored.VoidReason));
        var retained = await check.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.IsolateId == isolate.Id)
            .OrderBy(a => a.Id).Select(a => new { a.Id, a.Status }).ToListAsync();
        Assert.Equal(new[] { first, second }, retained.Select(a => a.Id));
        Assert.All(retained, a => Assert.Equal(Accepted, a.Status));

        FormattableString Link(int attempt) =>
            $"""UPDATE "Isolates" SET "FinalAttemptId" = {attempt} WHERE "Id" = {isolate.Id}""";
    }

    private async Task AssertOnceOnlyAsync(string table, int id, (string Column, object First, object Replacement)[] fields)
    {
        // Table and column names come from the fixed identifiers in these test cases.
        await PostgresCases.RunAsync(fields, async field =>
        {
            var format = $"UPDATE \"{table}\" SET \"{field.Column}\" = {{0}} WHERE \"Id\" = {{1}}";
            await UpdateAsync(FormattableStringFactory.Create(format, field.First, id));
            await _setup.AssertSqlRefusedAsync(FormattableStringFactory.Create(format, field.Replacement, id), table);
            await _setup.AssertSqlRefusedAsync(FormattableStringFactory.Create(
                $"UPDATE \"{table}\" SET \"{field.Column}\" = NULL WHERE \"Id\" = {{0}}", id), table);
        });
    }

    private async Task UpdateAsync(FormattableString command)
    {
        await using var db = fixture.CreateDbContext();
        Assert.Equal(1, await db.Database.ExecuteSqlAsync(command));
    }

    private async Task<int> SeedAttemptAsync(Scenario s, int isolate, IdentificationStatus status)
    {
        AttemptDto pending;
        await using (var act = _setup.Act(s.Actor))
            pending = await RecordAsync(Attempts(act), IdentificationMethod.SimpleTests, isolate, s.Actor);

        var path = status switch
        {
            Pending => Array.Empty<IdentificationStatus>(),
            Accepted => [Proposed, Accepted],
            Rejected => [AwaitingConfirmation, Rejected],
            _ => [status]
        };
        foreach (var next in path)
            await UpdateAsync($"""UPDATE "IdentificationAttempts" SET "Status" = {(int)next} WHERE "Id" = {pending.Id}""");
        return pending.Id;
    }

    private async Task<int> SeedMalformedMappedAttemptAsync(Scenario s, int isolate, IdentificationStatus status,
        int? organism = null, string? genus = null)
    {
        await using var db = _setup.Act(s.Actor);
        var attempt = new IdentificationAttempt
        {
            IsolateId = isolate, Method = IdentificationMethod.ManualKit, Status = status,
            OrganismId = organism, GenusOnly = genus, RecordedByUserId = s.Actor, RecordedAtUtc = Now.UtcDateTime
        };
        db.Set<IdentificationAttempt>().Add(attempt);
        await db.SaveChangesAsync();
        return attempt.Id;
    }

    private async Task<int> SeedOrganismAsync()
    {
        await using var db = fixture.CreateDbContext();
        var organism = new Organism { ScientificName = $"Generated {Guid.NewGuid():N}" };
        db.Organisms.Add(organism);
        await db.SaveChangesAsync();
        return organism.Id;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-IDN-001")]
    public async Task Organism_referenced_only_by_an_attempt_has_a_friendly_delete_refusal()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var attempt = await SeedAttemptAsync(s, isolate.Id, Pending);
        var organism = await SeedOrganismAsync();
        await UpdateAsync($"""
            UPDATE "IdentificationAttempts" SET "OrganismId" = {organism}, "Status" = {(int)Proposed} WHERE "Id" = {attempt}
            """);
        var before = await _setup.CountWritesAsync(s);
        await using (var act = _setup.Act(s.Actor))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                new OrganismMasterDataService(act).DeleteOrganismAsync(organism));
            Assert.Equal(MessageCodes.OrganismCannotDeleteReferenced, refused.Code);
            Assert.Equal("1", refused.Parameters?["totalUses"]);
        }
        await using var check = fixture.CreateDbContext();
        Assert.True(await check.Organisms.AsNoTracking().AnyAsync(o => o.Id == organism));
        Assert.Equal(before, await _setup.CountWritesAsync(s));
    }

    [PostgresFact]
    public async Task Detail_tables_refuse_updates_deletes_and_truncation()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var (kit, vitek, simple) = await RecordThreeAsync(s.Actor, isolate.Id, $"Generated {Guid.NewGuid():N}");
        await _setup.AssertSqlRefusedAsync($"""UPDATE "KitIdentifications" SET "KitName" = {"changed"} WHERE "IdentificationAttemptId" = {kit}""", "KitIdentifications");
        await _setup.AssertSqlRefusedAsync($"""DELETE FROM "KitIdentifications" WHERE "IdentificationAttemptId" = {kit}""", "KitIdentifications");
        await _setup.AssertSqlRefusedAsync($"""TRUNCATE TABLE "KitIdentifications" """, "KitIdentifications");
        await _setup.AssertSqlRefusedAsync($"""UPDATE "VitekIdentifications" SET "CardType" = {"changed"} WHERE "IdentificationAttemptId" = {vitek}""", "VitekIdentifications");
        await _setup.AssertSqlRefusedAsync($"""DELETE FROM "VitekIdentifications" WHERE "IdentificationAttemptId" = {vitek}""", "VitekIdentifications");
        await _setup.AssertSqlRefusedAsync($"""TRUNCATE TABLE "VitekIdentifications" """, "VitekIdentifications");
        await _setup.AssertSqlRefusedAsync($"""UPDATE "SimpleTestResults" SET "Result" = {"changed"} WHERE "IdentificationAttemptId" = {simple}""", "SimpleTestResults");
        await _setup.AssertSqlRefusedAsync($"""DELETE FROM "SimpleTestResults" WHERE "IdentificationAttemptId" = {simple}""", "SimpleTestResults");
        await _setup.AssertSqlRefusedAsync($"""TRUNCATE TABLE "SimpleTestResults" """, "SimpleTestResults");
    }

    [PostgresFact]
    public async Task Kit_and_Vitek_percentages_allow_null_and_inclusive_boundaries()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var cases = from method in new[] { IdentificationMethod.ManualKit, IdentificationMethod.Vitek2 }
                    from percent in new decimal?[] { null, 0m, 100m, -0.01m, 100.01m }
                    select (method, percent);
        await PostgresCases.RunAsync(cases, async c =>
        {
            var before = await _setup.CountWritesAsync(s);
            if (c.percent is < 0m or > 100m)
            {
                await using (var act = _setup.Act(s.Actor))
                {
                    var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                        RecordAsync(Attempts(act), c.method, isolate.Id, s.Actor, c.percent));
                    Assert.Equal(MessageCodes.IdentificationPercentageOutOfRange, refused.Code);
                }
                Assert.Equal(before, await _setup.CountWritesAsync(s));
                return;
            }

            AttemptDto created;
            await using (var act = _setup.Act(s.Actor))
                created = await RecordAsync(Attempts(act), c.method, isolate.Id, s.Actor, c.percent);
            await using var check = fixture.CreateDbContext();
            var attempt = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == created.Id);
            Assert.Equal(c.percent, attempt.Confidence);
            await AuditAsync(check, nameof(IdentificationAttempt), attempt.Id, s.Actor, "Create");
            if (c.method == IdentificationMethod.ManualKit)
            {
                var detail = await check.Set<KitIdentification>().AsNoTracking().SingleAsync(a => a.IdentificationAttemptId == attempt.Id);
                Assert.Equal(c.percent, detail.PercentId);
                await AuditAsync(check, nameof(KitIdentification), detail.Id, s.Actor, "Create");
            }
            else
            {
                var detail = await check.Set<VitekIdentification>().AsNoTracking().SingleAsync(a => a.IdentificationAttemptId == attempt.Id);
                Assert.Equal(c.percent, detail.Probability);
                await AuditAsync(check, nameof(VitekIdentification), detail.Id, s.Actor, "Create");
            }
        });
    }

    [PostgresFact]
    public async Task Stored_percentages_have_independent_range_constraints()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        // A different method leaves both detail slots unused for the isolated check-constraint probes.
        int attempt;
        await using (var act = _setup.Act(s.Actor))
            attempt = (await RecordAsync(Attempts(act), IdentificationMethod.SimpleTests, isolate.Id, s.Actor)).Id;
        var before = await _setup.CountWritesAsync(s);
        await PostgresCases.RunAsync(new[] { -0.01m, 100.01m }, async value =>
        {
            await _setup.AssertSqlRefusedAsync($"""
                INSERT INTO "IdentificationAttempts" ("IsolateId", "Method", "Status", "Confidence", "RecordedByUserId", "RecordedAtUtc")
                VALUES ({isolate.Id}, {(int)IdentificationMethod.ManualKit}, {(int)Pending}, {value}, {s.Actor}, {Now.UtcDateTime})
                """, "IdentificationAttempts", PostgresErrorCodes.CheckViolation, "CK_IdentificationAttempts_ConfidenceRange");
            await _setup.AssertSqlRefusedAsync($"""
                INSERT INTO "KitIdentifications" ("IdentificationAttemptId", "KitName", "KitLot", "ProfileNumber", "PercentId")
                VALUES ({attempt}, {"Kit"}, {"Lot"}, {"100"}, {value})
                """, "KitIdentifications", PostgresErrorCodes.CheckViolation, "CK_KitIdentifications_PercentIdRange");
            await _setup.AssertSqlRefusedAsync($"""
                INSERT INTO "VitekIdentifications" ("IdentificationAttemptId", "CardType", "Probability")
                VALUES ({attempt}, {"Card"}, {value})
                """, "VitekIdentifications", PostgresErrorCodes.CheckViolation, "CK_VitekIdentifications_ProbabilityRange");
        });
        Assert.Equal(before, await _setup.CountWritesAsync(s));
    }

    [PostgresFact]
    public Task Each_attempt_kind_refuses_missing_permission() =>
        AssertAttemptDenialsAsync(s => fixture.SeededUserId, MessageCodes.IdentificationAccessDenied);

    [PostgresFact]
    public Task Each_attempt_kind_refuses_outside_section() =>
        AssertAttemptDenialsAsync(s => s.OutsideActor, MessageCodes.IdentificationSectionAccessDenied);

    [PostgresFact]
    public Task Each_attempt_kind_refuses_missing_competency() =>
        AssertAttemptDenialsAsync(s => s.Actor, MessageCodes.CompetencyNotQualified, gate: true);

    private async Task AssertAttemptDenialsAsync(Func<Scenario, int> actor, string code, bool gate = false)
    {
        var s = await _setup.SeedAsync();
        var isolate = (await _setup.CreateAsync(s)).Id;
        if (gate)
            await _setup.EnableGateAsync(s);
        await PostgresCases.RunAsync(Enum.GetValues<IdentificationMethod>(), async method =>
        {
            var before = await _setup.CountWritesAsync(s);
            var user = actor(s);
            await using (var act = _setup.Act(user))
            {
                var service = Attempts(act);
                Task Action() => RecordAsync(service, method, isolate, user);
                string? actual;
                if (gate)
                    actual = (await Assert.ThrowsAsync<BusinessRuleException>(Action)).Code;
                else
                    actual = (await Assert.ThrowsAsync<CodedAccessDeniedException>(Action)).Code;
                Assert.Equal(code, actual);
            }
            Assert.Equal(before, await _setup.CountWritesAsync(s));
        });
    }

    [PostgresFact]
    public async Task First_attempt_captures_the_effective_SOP_revision()
    {
        var s = await _setup.SeedAsync();
        var revision = await _setup.AddEffectiveSopAsync(s);
        // Defensive recovery case: ordinary isolate creation already captures the SOP.
        var isolate = await _setup.SeedIsolateWithoutCaptureAsync(s);
        await _setup.AssertUncapturedAsync(s.Order);

        AttemptDto attempt;
        await using (var act = _setup.Act(s.Actor))
            attempt = await RecordAsync(Attempts(act), IdentificationMethod.ManualKit, isolate, s.Actor);

        await _setup.AssertCapturedAsync(s, revision);
        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == attempt.Id);
        Assert.Equal(isolate, stored.IsolateId);
        await AuditAsync(check, nameof(IdentificationAttempt), stored.Id, s.Actor, "Create");
    }

    private static Task<AttemptDto> RecordAsync(IdentificationService service, IdentificationMethod method,
        int isolateId, int user, decimal? percent = null) => method switch
    {
        IdentificationMethod.ManualKit => service.RecordKitAsync(isolateId, new("Kit", "Lot", "100", "Generated identity", percent, null), user),
        IdentificationMethod.Vitek2 => service.RecordVitekManualAsync(isolateId, new("Card", null, "Generated identity", percent, null, "Typed report"), user),
        IdentificationMethod.SimpleTests => service.RecordSimpleTestsAsync(isolateId, new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), user),
        _ => throw new ArgumentOutOfRangeException(nameof(method))
    };

    private async Task<(int Kit, int Vitek, int Simple)> RecordThreeAsync(int actor, int isolate, string name)
    {
        await using var act = _setup.Act(actor);
        var service = Attempts(act);
        var kit = await service.RecordKitAsync(isolate, new("Kit", "Lot 1", "0010", name, 91.2m, "Kit comment"), actor);
        var vitek = await service.RecordVitekManualAsync(isolate,
            new("Card", "100102", name, 91.9m, "Confidence text", "  Typed report  "), actor);
        var simple = await service.RecordSimpleTestsAsync(isolate,
            new(name, [new(PhenotypicTestType.Gram, "Observed", "Morphology")]), actor);
        return (kit.Id, vitek.Id, simple.Id);
    }
}
