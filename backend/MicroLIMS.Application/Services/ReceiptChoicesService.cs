using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

public sealed record PreparationChoiceTest(string TestCode, string? Technique, ApiError? Blocked);

// One water point, room or machine part. ChoiceIds is what receipt sends when it is chosen (the point id, the
// room's test configuration ids, or the part's test configuration ids); none means it cannot be chosen.
public sealed record PreparationChoice(
    int Id, string Title, string? Subtitle, IReadOnlyList<int> ChoiceIds, IReadOnlyList<PreparationChoiceTest> Tests, ApiError? Blocked);

// What can be chosen while receiving, before the sample exists, with the reason when something cannot. The same
// rules preparing applies; receipt checks them again.
public sealed class ReceiptChoicesService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IAfterCleaningWorkflowEngine _cleaning;

    public ReceiptChoicesService(IMicroLimsDbContext db, IUserSectionScopeService scope, IAfterCleaningWorkflowEngine cleaning)
    {
        _db = db;
        _scope = scope;
        _cleaning = cleaning;
    }

    public async Task<IReadOnlyList<PreparationChoice>> GetAsync(
        int userId, SampleCategory category, int groupId, int? labSectionId,
        int? previousProductItemId, IReadOnlyList<string>? techniques, CancellationToken ct = default)
    {
        var microId = await _db.DocumentSections
            .Where(s => s.Code == LaboratoryCodes.Microbiology).Select(s => (int?)s.Id).FirstOrDefaultAsync(ct);
        var labId = category == SampleCategory.EnvironmentalMonitoring
            ? await _scope.ResolveSectionForCreateAsync(userId, microId, ct)
            : await _scope.ResolveSectionForCreateAsync(userId, labSectionId, ct);
        var isPhyschem = string.Equals(
            await _db.DocumentSections.Where(s => s.Id == labId).Select(s => s.Code).FirstOrDefaultAsync(ct),
            PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase);

        return category switch
        {
            SampleCategory.Water => await WaterPointsAsync(groupId, labId, isPhyschem, ct),
            SampleCategory.EnvironmentalMonitoring => await RoomsAsync(groupId, ct),
            SampleCategory.AfterCleaning => await MachinePartsAsync(groupId, labId, isPhyschem, previousProductItemId, techniques, ct),
            _ => throw new BusinessRuleException(
                MessageCodes.ReceivingUnsupportedCategory,
                $"Unsupported category '{category}'.",
                new Dictionary<string, string> { ["category"] = category.ToString() })
        };
    }

    // A point offers its tests of this laboratory (and physicochemical area); a point with none is not offered.
    private async Task<IReadOnlyList<PreparationChoice>> WaterPointsAsync(int departmentId, int labId, bool isPhyschem, CancellationToken ct)
    {
        var points = await _db.WaterSamplingPoints.AsNoTracking()
            .Where(p => p.WaterDepartmentId == departmentId && p.IsActive)
            .OrderBy(p => p.Code)
            .ToListAsync(ct);
        var codes = points.SelectMany(p => p.AssignedTestCodes).Distinct().ToList();
        var allowed = (await _db.TestDefinitions.AsNoTracking()
                .Where(t => codes.Contains(t.Code) && t.SectionId == labId)
                .ToListAsync(ct))
            .Where(t => !isPhyschem || PhyschemAreas.Includes(t.PhyschemArea, PhyschemAreas.OfCategory(SampleCategory.Water)))
            .Select(t => t.Code)
            .ToHashSet(StringComparer.Ordinal);

        return points
            .Select(p => new PreparationChoice(p.Id, p.Code, p.Location, [p.Id],
                p.AssignedTestCodes.Where(allowed.Contains).Distinct().Select(c => new PreparationChoiceTest(c, null, null)).ToList(), null))
            .Where(choice => choice.Tests.Count > 0)
            .ToList();
    }

    // A room takes all its active test configurations; a room without any cannot be chosen.
    private async Task<IReadOnlyList<PreparationChoice>> RoomsAsync(int departmentId, CancellationToken ct)
    {
        var rooms = await _db.Rooms.AsNoTracking()
            .Where(r => r.DepartmentId == departmentId && r.IsActive)
            .OrderBy(r => r.Name)
            .ToListAsync(ct);
        var roomIds = rooms.Select(r => r.Id).ToList();
        var configs = await _db.RoomTestConfigurations.AsNoTracking()
            .Where(c => roomIds.Contains(c.RoomId) && c.IsActive)
            .OrderBy(c => c.TestCode)
            .ToListAsync(ct);

        return rooms.Select(room =>
        {
            var own = configs.Where(c => c.RoomId == room.Id).ToList();
            return new PreparationChoice(room.Id, room.Name, room.GradeClassification, own.Select(c => c.Id).ToList(),
                own.Select(c => c.TestCode).Distinct().Select(code => new PreparationChoiceTest(code, null, null)).ToList(), null);
        }).ToList();
    }

    // A part takes its part tests that can be prepared. It waits as a whole when one of them has no cleaning HPLC
    // method for the previous product, or one of its limits awaits correction (preparing would refuse the part).
    private async Task<IReadOnlyList<PreparationChoice>> MachinePartsAsync(
        int machineId, int labId, bool isPhyschem, int? previousProductItemId, IReadOnlyList<string>? techniques, CancellationToken ct)
    {
        var parts = await _db.MachineParts.AsNoTracking()
            .Where(p => p.MachineId == machineId && p.IsActive)
            .OrderBy(p => p.Name)
            .ToListAsync(ct);
        var partIds = parts.Select(p => p.Id).ToList();
        var configs = await _db.MachinePartConfigurations.AsNoTracking()
            .Include(c => c.MachinePart)
            .Where(c => partIds.Contains(c.MachinePartId) && c.IsActive)
            .OrderBy(c => c.TestCode)
            .ToListAsync(ct);
        var codes = configs.Select(c => c.TestCode).Distinct().ToList();
        var defs = await _db.TestDefinitions.AsNoTracking()
            .Include(t => t.HplcMethod)
            .Where(t => codes.Contains(t.Code))
            .ToListAsync(ct);
        // Another laboratory's tests are not shown at all.
        var ofLab = defs.Where(t => t.SectionId == labId).ToDictionary(t => t.Code, StringComparer.Ordinal);
        configs = configs.Where(c => ofLab.ContainsKey(c.TestCode)).ToList();

        var draft = new Sample
        {
            Category = SampleCategory.AfterCleaning,
            MachineId = machineId,
            LabSectionId = labId,
            PreviousProductItemId = previousProductItemId,
            CleaningTechniques = techniques is { Count: > 0 } ? CleaningTechniques.Normalize(techniques) : null
        };
        var refusals = await _cleaning.RefusedPartTestsAsync(draft, configs, defs, labId, isPhyschem, ct);

        static ApiError Coded(BusinessRuleException refusal) => new(refusal.Code!, refusal.Parameters, refusal.Message);

        return parts.Select(part =>
        {
            var own = configs.Where(c => c.MachinePartId == part.Id).ToList();
            var ownRefusals = refusals.Where(r => r.Config.MachinePartId == part.Id).ToList();
            var waits = ownRefusals.FirstOrDefault(r => r.Refusal.Code is MessageCodes.MonitoringNoCleaningHplcMethod
                or MessageCodes.MonitoringPartTestLimitExpectsUvResult)?.Refusal;
            var choosable = waits is not null
                ? []
                : own.Where(c => ownRefusals.All(r => r.Config.Id != c.Id)).Select(c => c.Id).ToList();
            var tests = own.Select(c =>
            {
                var def = ofLab[c.TestCode];
                var refusal = ownRefusals.FirstOrDefault(r => r.Config.Id == c.Id)?.Refusal;
                return new PreparationChoiceTest(c.TestCode,
                    isPhyschem ? CleaningTechniques.Of(def.WorkflowType, def.CleaningGroup) : null,
                    refusal is null ? null : Coded(refusal));
            }).ToList();
            return new PreparationChoice(part.Id, part.Name, null, choosable, tests, waits is null ? null : Coded(waits));
        }).ToList();
    }
}
