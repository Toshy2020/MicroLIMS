using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Which Specification rows apply to a sample. An item can carry
// stage-specific rows for a test (e.g. Appearance at Bulk vs Finished,
// keyed on Specification.ProductionStageRole) alongside rows for every
// stage (ProductionStageRole null). A sample whose stage role has rows
// of its own for the test gets those; any other sample - including one
// with no reconciled stage - gets the every-stage rows. The two sets are
// never mixed.
//
// Grade (Specification.Grade; the sample's Grade is the one stated on the
// supplier's CoA) is chosen the same way and first: a sample whose grade has
// rows for the test gets those, otherwise the ungraded rows. The stage rule
// then applies inside the chosen grade set.
public static class SpecificationLookup
{
    public static Task<int?> LimitSetForSampleAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct = default) =>
        db.Samples.AsNoTracking().Where(s => s.Id == sampleId)
            .Select(s => s.StabilityPull == null ? null : s.StabilityPull.LimitSetId)
            .FirstOrDefaultAsync(ct);

    // A linked pull with missing limits must never fall through to the routine master.
    public static async Task<IQueryable<Specification>> ForSampleScopeAsync(
        IMicroLimsDbContext db, int sampleId, CancellationToken ct = default)
    {
        var pull = await db.Samples.AsNoTracking().Where(s => s.Id == sampleId && s.StabilityPull != null)
            .Select(s => new { s.StabilityPull!.LimitSetId }).FirstOrDefaultAsync(ct);
        if (pull is null)
            return db.Specifications.Routine();

        return pull.LimitSetId is int id
            ? db.Specifications.Where(s => s.StabilityLimitSetId == id)
            : db.Specifications.Where(s => false);
    }

    // The stage role of the sample's ProductionStage, or null when it has
    // none (not a Finished Product sample, or an unreconciled stage).
    public static async Task<ProductionStageRole?> SampleStageRoleAsync(IMicroLimsDbContext db, int sampleId, CancellationToken cancellationToken = default) =>
        await db.Samples
            .Where(s => s.Id == sampleId)
            .Select(s => s.StabilityPullId != null
                ? ProductionStageRole.Stability
                : s.ProductionStageRef == null ? (ProductionStageRole?)null : s.ProductionStageRef.Role)
            .FirstOrDefaultAsync(cancellationToken);

    // The grade recorded at receiving, or null (ungraded / unknown sample).
    public static async Task<string?> SampleGradeAsync(IMicroLimsDbContext db, int sampleId, CancellationToken cancellationToken = default) =>
        await db.Samples
            .Where(s => s.Id == sampleId)
            .Select(s => s.Grade)
            .FirstOrDefaultAsync(cancellationToken);

    // Keep grade, stage and final row selection inside the same specification source.
    public static async Task<string?> ApplicableGradeAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken cancellationToken = default)
    {
        var scope = await ActiveTestScopeAsync(db, sampleId, itemId, testCode, cancellationToken);
        return await ResolveGradeAsync(scope, await SampleGradeAsync(db, sampleId, cancellationToken), cancellationToken);
    }

    public static async Task<ProductionStageRole?> ApplicableStageAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken cancellationToken = default)
    {
        var role = await SampleStageRoleAsync(db, sampleId, cancellationToken);
        if (role is null)
            return null;

        var scope = await ActiveTestScopeAsync(db, sampleId, itemId, testCode, cancellationToken);
        var grade = await ResolveGradeAsync(scope, await SampleGradeAsync(db, sampleId, cancellationToken), cancellationToken);
        return await ResolveStageAsync(scope.Where(s => s.Grade == grade), role, cancellationToken);
    }

    private static async Task<IQueryable<Specification>> ActiveTestScopeAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken ct)
    {
        var scope = await ForSampleScopeAsync(db, sampleId, ct);
        return scope.AsNoTracking().Where(s => s.ItemId == itemId && s.TestCode == testCode && !s.IsRetired);
    }

    private static async Task<string?> ResolveGradeAsync(IQueryable<Specification> active, string? grade, CancellationToken ct) =>
        grade is not null && await active.AnyAsync(s => s.Grade == grade, ct) ? grade : null;

    private static async Task<ProductionStageRole?> ResolveStageAsync(
        IQueryable<Specification> graded, ProductionStageRole? role, CancellationToken ct) =>
        role is not null && await graded.AnyAsync(s => s.ProductionStageRole == role, ct) ? role : null;

    // The same rules over rows already loaded for one test.
    public static List<Specification> SelectForStage(IEnumerable<Specification> specsForTest, ProductionStageRole? stageRole, string? sampleGrade = null)
    {
        var list = specsForTest.ToList();
        var grade = sampleGrade is not null && list.Any(s => s.Grade == sampleGrade) ? sampleGrade : null;
        list = list.Where(s => s.Grade == grade).ToList();
        var applicable = stageRole is not null && list.Any(s => s.ProductionStageRole == stageRole) ? stageRole : null;
        return list.Where(s => s.ProductionStageRole == applicable).ToList();
    }

    // The applicable rows for a sample's test, in display order.
    // The rows in force now, without any kept limit.
    public static async Task<List<Specification>> InForceForSampleAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken cancellationToken = default)
    {
        var rows = await ApplicableRowsAsync(db, sampleId, itemId, testCode, cancellationToken);
        return await rows.AsNoTracking().Include(s => s.Stages).ToListAsync(cancellationToken);
    }

    public static async Task<List<Specification>> ForSampleAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken cancellationToken = default)
    {
        var rows = await ApplicableRowsAsync(db, sampleId, itemId, testCode, cancellationToken);
        var inForce = await rows.Include(s => s.Stages).ToListAsync(cancellationToken);

        // A retest is judged against the rows kept with the first result, even when they were changed or retired since.
        var kept = await FirstResultLimits.ForSampleTestAsync(db, sampleId, testCode, cancellationToken);
        if (kept is null || kept.Any(k => k.ItemId != itemId))
            return inForce;

        // The dilution factor prepares the test and is not part of the limit: it stays as configured today.
        foreach (var row in kept)
            row.DilutionFactor = (inForce.FirstOrDefault(s => s.Id == row.Id) ?? inForce.FirstOrDefault())?.DilutionFactor ?? row.DilutionFactor;
        return kept;
    }

    public static async Task<Specification?> PrimaryAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken cancellationToken = default)
    {
        return (await ForSampleAsync(db, sampleId, itemId, testCode, cancellationToken)).FirstOrDefault();
    }

    private static async Task<IQueryable<Specification>> ApplicableRowsAsync(
        IMicroLimsDbContext db, int sampleId, int itemId, string testCode, CancellationToken ct)
    {
        var scope = await ActiveTestScopeAsync(db, sampleId, itemId, testCode, ct);
        var grade = await ResolveGradeAsync(scope, await SampleGradeAsync(db, sampleId, ct), ct);
        var graded = scope.Where(s => s.Grade == grade);
        var stage = await ResolveStageAsync(graded, await SampleStageRoleAsync(db, sampleId, ct), ct);
        return graded.Where(s => s.ProductionStageRole == stage).OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id);
    }

    // Called when no active specification applies for an evaluation: if a matching
    // specification was retired while the sample was in testing, stops entry with
    // a clear message instead of evaluating without limits or blaming setup.
    public static async Task ThrowIfRetiredAsync(
        IMicroLimsDbContext db,
        int sampleId,
        int itemId,
        string testCode,
        CancellationToken cancellationToken = default)
    {
        var sampleGrade = await SampleGradeAsync(db, sampleId, cancellationToken);
        var sampleStage = await SampleStageRoleAsync(db, sampleId, cancellationToken);
        var gradeLower = sampleGrade?.ToLower();

        var specs = await ForSampleScopeAsync(db, sampleId, cancellationToken);
        var hasRetired = await specs.AsNoTracking().AnyAsync(
            s => s.ItemId == itemId
                 && s.TestCode == testCode
                 && s.IsRetired
                 && (gradeLower == null || s.Grade == null || s.Grade.ToLower() == gradeLower)
                 && (sampleStage == null || s.ProductionStageRole == null || s.ProductionStageRole == sampleStage),
            cancellationToken);

        if (!hasRetired)
            return;

        var testName = await db.TestDefinitions.AsNoTracking()
            .Where(t => t.Code == testCode)
            .Select(t => t.DisplayName)
            .FirstOrDefaultAsync(cancellationToken);
        var itemName = await db.Items.AsNoTracking()
            .Where(i => i.Id == itemId)
            .Select(i => i.Name)
            .FirstOrDefaultAsync(cancellationToken);

        var testLabel = string.IsNullOrWhiteSpace(testName) ? testCode : testName;
        var itemLabel = string.IsNullOrWhiteSpace(itemName) ? itemId.ToString() : itemName;
        throw new MicroLIMS.Shared.Exceptions.BusinessRuleException(
            $"The specification for {testLabel} on {itemLabel} has been retired. Ask the Section Head to reinstate it or configure a new one.");
    }
}
