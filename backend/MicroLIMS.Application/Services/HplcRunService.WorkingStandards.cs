using System.Globalization;
using MicroLIMS.Application.Interfaces;
using System.Text.Json;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Application.Services;

public record EligibleQualificationDto(
    int QualificationId, string Code, WorkingStandardQualificationKind Kind, string MaterialName, string BatchNumber, string AnalyteName);
public record AssignQualificationsRequest(List<int> QualificationIds);
public record WorkingStandardPreviewDto(
    List<decimal> ReplicateAssayPercents, decimal MeanAssayPercent, decimal? RsdPercent, decimal PotencyPercent, bool Passed, string? FailureReasons);
public record HplcQualificationEntryDto(
    int RunSampleId, int HplcRunId, string RunCode, string SstCode, HplcSstStatus SstStatus,
    int QualificationId, string QualificationCode, WorkingStandardQualificationStatus QualificationStatus,
    string MaterialName, string BatchNumber, decimal? MoisturePercent,
    List<HplcMethodWeightDto> MethodWeights, int RequiredReplicates, List<HplcReplicateDto> Replicates,
    WorkingStandardPreviewDto? Preview, List<HplcEvidenceDto> Evidence,
    bool Editable, string? EditableReason, bool Submitted, bool CanSubmit, string? CanSubmitReason,
    string? InternalStandardName = null);

// Working standard qualification samples on an HPLC run (spec 2026-10-03):
// assigned like a sample after SST passes, six replicates entered against the
// qualified analyte, submitted with a signature. The assay itself reuses
// HplcAssayCalculator; pass/fail and potency come from WorkingStandardCalculator.
public partial class HplcRunService
{
    // ---- Eligible / assign ----

    public async Task<List<EligibleQualificationDto>> GetEligibleQualificationsAsync(int runId, int userId, CancellationToken ct = default)
    {
        var run = await LoadRunAsync(runId, ct);
        await EnsureAccessAsync(run, userId, ct, SectionAccess.Read);
        return (await EligibleQualificationsAsync(run, null, ct)).Select(e => e.Dto).ToList();
    }

    private async Task<List<(WorkingStandardQualification Q, HplcMethodAnalyteResponse Analyte, EligibleQualificationDto Dto)>>
        EligibleQualificationsAsync(HplcRun run, List<int>? ids, CancellationToken ct)
    {
        if (SstUsedWorkingStandard(run)) return new();
        var snapshot = ReadSnapshot(run);
        if (snapshot.ResultMode != HplcResultMode.Assay) return new(); // only an assay run qualifies working standards
        var entryIds = snapshot.Analytes.Select(a => a.StandardEntryId).ToList();
        var busy = _db.HplcRunSamples
            .Where(s => s.WorkingStandardQualificationId != null && s.Status == HplcRunSampleStatus.Assigned
                && s.HplcRun!.Status != HplcRunStatus.Abandoned)
            .Select(s => s.WorkingStandardQualificationId!.Value);

        var query = _db.WorkingStandardQualifications.Include(q => q.Documents)
            .Where(q => q.Status == WorkingStandardQualificationStatus.Draft && q.SectionId == run.SectionId
                && entryIds.Contains(q.MaterialMasterEntryId) && !busy.Contains(q.Id));
        if (ids != null) query = query.Where(q => ids.Contains(q.Id));

        var list = await query.OrderBy(q => q.CreatedAt).ThenBy(q => q.Id).ToListAsync(ct);
        return list.Where(q => WorkingStandardService.AssignProblem(q) == null).Select(q =>
        {
            var analyte = snapshot.Analytes.First(a => a.StandardEntryId == q.MaterialMasterEntryId);
            return (q, analyte, new EligibleQualificationDto(q.Id, q.Code, q.Kind, q.SourceMaterialName, q.SourceBatchNumber, analyte.Name));
        }).ToList();
    }

    private static bool SstUsedWorkingStandard(HplcRun run) =>
        run.Sst != null && run.Sst.Analytes.Any(a => a.StandardMaterial?.MaterialType != MaterialType.ReferenceStandard);

    public async Task<HplcRunDto> AssignQualificationsAsync(int runId, List<int> qualificationIds, int userId, CancellationToken ct = default)
    {
        var run = await LoadRunAsync(runId, ct);
        await EnsureAccessAsync(run, userId, ct);

        if (run.Status != HplcRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.HplcRunClosed, "The run is closed.");
        if (run.Sst?.Status != HplcSstStatus.Passed)
            throw new BusinessRuleException(
                MessageCodes.HplcSampleAssignmentLockedUntilSst,
                "Sample assignment is locked until system suitability passes.");
        if (SstUsedWorkingStandard(run))
            throw new BusinessRuleException(
                MessageCodes.HplcQualificationNeedsPrimaryReferenceStandard,
                "A working standard can only be qualified against a primary reference standard - this run's system suitability used a working standard.");

        var ids = (qualificationIds ?? new List<int>()).Distinct().ToList();
        if (ids.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.HplcSelectAtLeastOneQualification,
                "Select at least one qualification.");

        var eligible = await EligibleQualificationsAsync(run, ids, ct);
        foreach (var id in ids.Where(id => eligible.All(e => e.Q.Id != id)))
        {
            var qualCode = await _db.WorkingStandardQualifications.Where(q => q.Id == id).Select(q => q.Code).FirstOrDefaultAsync(ct) ?? id.ToString(CultureInfo.InvariantCulture);
            var busyRun = await _db.HplcRunSamples
                .Where(s => s.WorkingStandardQualificationId == id && s.Status == HplcRunSampleStatus.Assigned && s.HplcRun!.Status != HplcRunStatus.Abandoned)
                .Select(s => s.HplcRun!.Code).FirstOrDefaultAsync(ct);
            if (busyRun != null)
            {
                throw new BusinessRuleException(
                    MessageCodes.HplcQualificationAlreadyAssignedToRun,
                    $"Qualification {qualCode} is already assigned to run {busyRun}.",
                    new Dictionary<string, string> { ["code"] = qualCode, ["runCode"] = busyRun });
            }
            throw new BusinessRuleException(
                MessageCodes.HplcQualificationNotEligibleForRun,
                $"Qualification {qualCode} is not eligible for this run.",
                new Dictionary<string, string> { ["code"] = qualCode });
        }

        var nowUtc = _clock.UtcNow.UtcDateTime;
        foreach (var (q, analyte, _) in eligible)
        {
            q.HplcMethodAnalyteId = analyte.Id;
            run.Samples.Add(new HplcRunSample
            {
                WorkingStandardQualificationId = q.Id, Status = HplcRunSampleStatus.Assigned,
                AssignedAt = nowUtc, AssignedByUserId = userId,
            });
        }

        await _db.SaveChangesAsync(ct);
        return await GetRunAsync(runId, userId, ct);
    }

    // ---- Entry ----

    public async Task<HplcQualificationEntryDto> GetQualificationEntryAsync(int runSampleId, int userId, CancellationToken ct = default)
    {
        var c = await LoadQualificationSampleAsync(runSampleId, ct);
        await EnsureAccessAsync(c.Run, userId, ct, SectionAccess.Read);
        return await BuildQualificationEntryAsync(c, ct);
    }

    public async Task<HplcQualificationEntryDto> SaveQualificationReplicatesAsync(int runSampleId, SaveReplicatesRequest r, int userId, CancellationToken ct = default)
    {
        var c = await LoadQualificationSampleAsync(runSampleId, ct);
        await EnsureAccessAsync(c.Run, userId, ct);

        var problem = QualificationEditableProblemWithCode(c.Run, c.RunSample, c.Q);
        if (problem != null)
        {
            var (code, message) = problem.Value;
            throw new BusinessRuleException(code, message);
        }

        var inputs = r.Replicates ?? new List<HplcReplicateInput>();
        var hasIs = !string.IsNullOrWhiteSpace(c.Snapshot.InternalStandardName);
        if (!hasIs && inputs.Any(x => x.InternalStandardResponse.HasValue))
            throw new BusinessRuleException(MessageCodes.HplcMethodHasNoInternalStandard, "This method has no internal standard.");
        if (inputs.Any(x => x.Peaks is { Count: > 0 }))
            throw new BusinessRuleException(
                MessageCodes.HplcPeaksNotUsedForQualification,
                "Peaks are not used for working-standard qualification.");

        var resolvedWeights = new List<(decimal WeightMg, ValueProvenance? Provenance, int? ReadingId)>(inputs.Count);
        var usedReadingIds = new HashSet<int>();
        for (var i = 0; i < inputs.Count; i++)
        {
            resolvedWeights.Add(await ResolveReplicateWeightAsync(inputs[i], i + 1, c.Run.SectionId, requireWeight: true, usedReadingIds, ct));
            if (hasIs && inputs[i].InternalStandardResponse is null or <= 0)
                throw new BusinessRuleException(
                    MessageCodes.HplcReplicateInternalStandardRequired,
                    $"Replicate {i + 1}: the internal standard response is required.",
                    new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
            var responses = inputs[i].Responses ?? new List<HplcReplicateResponseInput>();
            var matches = responses.Where(x => x.HplcMethodAnalyteId == c.Analyte.Id).ToList();
            if (matches.Count != 1 || responses.Count != 1)
                throw new BusinessRuleException(
                    MessageCodes.HplcReplicateSingleResponseRequired,
                    $"Replicate {i + 1}: exactly one response for {c.Analyte.Name} is required.",
                    new Dictionary<string, string>
                    {
                        ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture),
                        ["analyte"] = c.Analyte.Name
                    });
            if (matches[0].Response <= 0)
                throw new BusinessRuleException(
                    MessageCodes.HplcReplicateResponseMustBePositive,
                    $"Replicate {i + 1}: the response for {c.Analyte.Name} must be greater than zero.",
                    new Dictionary<string, string>
                    {
                        ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture),
                        ["analyte"] = c.Analyte.Name
                    });
        }

        await ReplaceReplicatesAsync(c.RunSample, inputs, resolvedWeights, userId, ct);
        return await BuildQualificationEntryAsync(c, ct);
    }

    public async Task<HplcQualificationEntryDto> SubmitQualificationAsync(int runSampleId, SubmitHplcSampleRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var c = await LoadQualificationSampleAsync(runSampleId, ct);
        await EnsureAccessAsync(c.Run, userId, ct);

        var problem = QualificationSubmitProblemWithCode(c);
        if (problem != null)
        {
            var (code, message, parameters) = problem.Value;
            throw new BusinessRuleException(code, message, parameters);
        }

        // Pure calculation first, then sign (a failed password saves its own
        // audit row), then mutate - same order as ConfirmSstAsync.
        var result = EvaluateQualification(c);

        var signature = await _signatures.SignAsync(
            userId, r.Password, SignatureMeaning.ResultRecorded, nameof(WorkingStandardQualification), c.Q.Id, r.Comment, ip);

        var q = c.Q;
        q.MeanAssayPercent = result.MeanAssayPercent;
        q.RsdPercent = result.RsdPercent;
        q.PotencyPercent = result.PotencyPercent;
        q.Passed = result.Passed;
        q.FailureReasons = result.FailureReasons;
        q.ReplicateAssaysJson = JsonSerializer.Serialize(result.ReplicateAssayPercents);
        q.Status = WorkingStandardQualificationStatus.Assayed;
        q.PreparedByUserId = userId;
        q.PreparedAt = _clock.UtcNow.UtcDateTime;
        q.PreparedSignature = signature;
        q.ReturnReason = null;

        await _db.SaveChangesAsync(ct);
        return await BuildQualificationEntryAsync(c, ct);
    }

    // ---- Helpers ----

    private sealed record QualificationSampleContext(
        HplcRun Run, HplcRunSample RunSample, WorkingStandardQualification Q, HplcMethodResponse Snapshot, HplcMethodAnalyteResponse Analyte);

    private HplcMethodResponse ReadSnapshot(HplcRun run) =>
        JsonSerializer.Deserialize<HplcMethodResponse>(run.MethodSnapshotJson, JsonOptions)
            ?? throw new BusinessRuleException(MessageCodes.HplcMethodSnapshotUnreadable, "The run's method snapshot could not be read.");

    private async Task<QualificationSampleContext> LoadQualificationSampleAsync(int runSampleId, CancellationToken ct)
    {
        var runSample = await _db.HplcRunSamples.Include(s => s.Replicates).ThenInclude(r => r.Responses)
            .FirstOrDefaultAsync(s => s.Id == runSampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.HplcRunSampleRecordNotFound,
                $"Run sample {runSampleId} not found.",
                new Dictionary<string, string> { ["runSampleId"] = runSampleId.ToString(CultureInfo.InvariantCulture) });
        if (runSample.WorkingStandardQualificationId is not int qId)
            throw new BusinessRuleException(
                MessageCodes.HplcRunSampleIsTestOrder,
                "This run sample is a test order - open it from the sample entry.");
        var run = await LoadRunAsync(runSample.HplcRunId, ct);
        var q = await _db.WorkingStandardQualifications.Include(x => x.Documents).FirstAsync(x => x.Id == qId, ct);
        var snapshot = ReadSnapshot(run);
        var analyte = snapshot.Analytes.FirstOrDefault(a => a.Id == q.HplcMethodAnalyteId)
            ?? throw new BusinessRuleException(
                MessageCodes.HplcQualificationAnalyteNotInMethod,
                "This qualification is no longer measured on this run's method analyte.");
        return new QualificationSampleContext(run, runSample, q, snapshot, analyte);
    }

    private static string? QualificationEditableProblem(HplcRun run, HplcRunSample runSample, WorkingStandardQualification q) =>
        QualificationEditableProblemWithCode(run, runSample, q)?.Message;

    private static (string Code, string Message)? QualificationEditableProblemWithCode(HplcRun run, HplcRunSample runSample, WorkingStandardQualification q)
    {
        if (runSample.Status != HplcRunSampleStatus.Assigned)
            return (MessageCodes.HplcRunSampleRemoved, "This sample was removed from the run.");
        if (q.Status != WorkingStandardQualificationStatus.Draft)
            return (MessageCodes.HplcQualificationAlreadySubmitted, "The qualification has already been submitted.");
        if (run.Status == HplcRunStatus.Open) return null;
        if (run.Status == HplcRunStatus.Completed && q.ReturnReason != null) return null;
        return (MessageCodes.HplcRunClosed, "The run is closed.");
    }

    // Everything the calculation needs except the sample report.
    private static string? QualificationEntryProblem(QualificationSampleContext c) =>
        QualificationEntryProblemWithCode(c)?.Message;

    private static (string Code, string Message, Dictionary<string, string>? Params)? QualificationEntryProblemWithCode(QualificationSampleContext c)
    {
        var editable = QualificationEditableProblemWithCode(c.Run, c.RunSample, c.Q);
        if (editable != null) return (editable.Value.Code, editable.Value.Message, null);
        if (c.Run.Sst?.Status != HplcSstStatus.Passed)
            return (MessageCodes.HplcSstNotPassed, "System suitability has not passed.", null);

        var entered = c.RunSample.Replicates.Count;
        if (entered != WorkingStandardRules.Replicates)
        {
            return (MessageCodes.HplcQualificationExactReplicatesRequired,
                $"Exactly {WorkingStandardRules.Replicates} replicates are required ({entered} entered).",
                new Dictionary<string, string>
                {
                    ["required"] = WorkingStandardRules.Replicates.ToString(CultureInfo.InvariantCulture),
                    ["entered"] = entered.ToString(CultureInfo.InvariantCulture)
                });
        }

        var sstRow = c.Run.Sst.Analytes.FirstOrDefault(a => a.HplcMethodAnalyteId == c.Analyte.Id);
        if (sstRow?.MeanResponse is null or <= 0 || sstRow.StandardWeightMg is null or <= 0
            || sstRow.StandardPurityPercent is null or <= 0 || sstRow.StandardMoisturePercent is null)
        {
            return (MessageCodes.HplcSstStandardValuesIncomplete,
                $"{c.Analyte.Name}: the system suitability standard values are incomplete.",
                new Dictionary<string, string> { ["analyte"] = c.Analyte.Name });
        }
        if (!string.IsNullOrWhiteSpace(c.Snapshot.InternalStandardName))
        {
            foreach (var rep in c.RunSample.Replicates.OrderBy(r => r.ReplicateNo))
                if (rep.InternalStandardResponse is null or <= 0)
                    return (MessageCodes.HplcReplicateInternalStandardRequired,
                        $"Replicate {rep.ReplicateNo}: the internal standard response is required.",
                        new Dictionary<string, string> { ["replicate"] = rep.ReplicateNo.ToString(CultureInfo.InvariantCulture) });
        }
        if (c.Q.MoisturePercent == null)
            return (MessageCodes.HplcQualificationMoistureRequired, "Enter the moisture content first.", null);
        return null;
    }

    private static string? QualificationSubmitProblem(QualificationSampleContext c) =>
        QualificationSubmitProblemWithCode(c)?.Message;

    private static (string Code, string Message, Dictionary<string, string>? Params)? QualificationSubmitProblemWithCode(QualificationSampleContext c)
    {
        var problem = QualificationEntryProblemWithCode(c);
        if (problem != null) return problem;
        var hasReport = c.Run.Evidence.Any(e => e.HplcRunSampleId == c.RunSample.Id
            && e.Kind == HplcEvidenceKind.SampleReport && e.SupersededByEvidenceId == null);
        return hasReport ? null : (MessageCodes.HplcQualificationSampleReportRequired, "Upload the sample report before submitting.", null);
    }

    // Only called when QualificationEntryProblem is null.
    private static WorkingStandardResult EvaluateQualification(QualificationSampleContext c)
    {
        var sstRow = c.Run.Sst!.Analytes.First(a => a.HplcMethodAnalyteId == c.Analyte.Id);
        var std = new AssayStandard(sstRow.MeanResponse!.Value, sstRow.StandardWeightMg!.Value,
            sstRow.StandardPurityPercent!.Value, sstRow.StandardMoisturePercent!.Value);
        var hasIs = !string.IsNullOrWhiteSpace(c.Snapshot.InternalStandardName);
        var reps = c.RunSample.Replicates.OrderBy(r => r.ReplicateNo)
            .Select(r => new AssayReplicateInput(r.ReplicateNo, r.ActualWeightMg,
                HplcResponse.ForReplicate(r.ReplicateNo, r.Responses.First(x => x.HplcMethodAnalyteId == c.Analyte.Id).Response, r.InternalStandardResponse, hasIs)))
            .ToList();
        var assay = HplcAssayCalculator.Calculate(c.Analyte.Id, c.Analyte.Name,
            c.Analyte.TheoreticalWeightStdMg, c.Analyte.TheoreticalWeightTestMg, std, reps);
        return WorkingStandardCalculator.Evaluate(assay.Replicates.Select(x => x.AssayPercent).ToList(), c.Q.MoisturePercent!.Value);
    }

    private async Task<HplcQualificationEntryDto> BuildQualificationEntryAsync(QualificationSampleContext c, CancellationToken ct)
    {
        var editableReason = QualificationEditableProblem(c.Run, c.RunSample, c.Q);
        var submitProblem = QualificationSubmitProblem(c);

        WorkingStandardPreviewDto? preview = null;
        if (c.Q.Status != WorkingStandardQualificationStatus.Draft && c.Q.MeanAssayPercent.HasValue)
        {
            var stored = string.IsNullOrWhiteSpace(c.Q.ReplicateAssaysJson)
                ? new List<decimal>() : JsonSerializer.Deserialize<List<decimal>>(c.Q.ReplicateAssaysJson)!;
            preview = new WorkingStandardPreviewDto(stored, c.Q.MeanAssayPercent.Value, c.Q.RsdPercent,
                c.Q.PotencyPercent ?? 0m, c.Q.Passed, c.Q.FailureReasons);
        }
        else if (QualificationEntryProblem(c) == null)
        {
            var result = EvaluateQualification(c);
            preview = new WorkingStandardPreviewDto(result.ReplicateAssayPercents.ToList(), result.MeanAssayPercent,
                result.RsdPercent, result.PotencyPercent, result.Passed, result.FailureReasons);
        }

        var replicates = c.RunSample.Replicates.OrderBy(r => r.ReplicateNo)
            .Select(r => new HplcReplicateDto(r.ReplicateNo, r.ActualWeightMg,
                r.Responses.OrderBy(x => x.HplcMethodAnalyteId).Select(x => new HplcReplicateResponseInput(x.HplcMethodAnalyteId, x.Response)).ToList(),
                new List<HplcReplicatePeakInput>(), r.InternalStandardResponse,
                CapturedValueMapper.ToDto(r.WeightProvenance)))
            .ToList();
        var weights = new List<HplcMethodWeightDto>
        {
            new(c.Analyte.Id, c.Analyte.Name, c.Analyte.TheoreticalWeightStdMg, c.Analyte.TheoreticalWeightTestMg),
        };
        var evidence = await LoadSampleEvidenceAsync(c.Run, c.RunSample.Id, ct);

        return new HplcQualificationEntryDto(
            c.RunSample.Id, c.Run.Id, c.Run.Code, c.Run.Sst?.Code ?? string.Empty, c.Run.Sst?.Status ?? HplcSstStatus.Pending,
            c.Q.Id, c.Q.Code, c.Q.Status, c.Q.SourceMaterialName, c.Q.SourceBatchNumber, c.Q.MoisturePercent,
            weights, WorkingStandardRules.Replicates, replicates, preview, evidence,
            editableReason == null, editableReason, c.Q.Status != WorkingStandardQualificationStatus.Draft,
            submitProblem == null, submitProblem,
            string.IsNullOrWhiteSpace(c.Snapshot.InternalStandardName) ? null : c.Snapshot.InternalStandardName);
    }
}
