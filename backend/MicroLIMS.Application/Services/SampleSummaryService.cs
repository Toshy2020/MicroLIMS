using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Imaging;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Abstractions.Word;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

using MicroLIMS.Application.Services.SignatureRequests;

namespace MicroLIMS.Application.Services;

// Read-heavy mapping for the floating Sample Summary page - everything
// that happened to a Sample, across every TestOrder (including
// superseded retest rounds), in one call. Also the source of the
// exportable PDF/Word version of that same summary.
public class SampleSummaryService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IPdfGenerator _pdfGenerator;
    private readonly IWordGenerator _wordGenerator;
    private readonly ReviewGateService _reviewGate;
    private readonly TimeProvider _time;
    private readonly OosGate _oosGate;
    private readonly TimeZoneInfo? _labZone;
    private readonly Interfaces.ISystemSettingsReader? _settings;
    private readonly Interfaces.ISopCaptureStartDateReader? _sopCaptureStartDateReader;
    private readonly IFileStorageService? _fileStorage;
    private readonly IPhotoDerivatives? _photoDerivatives;

    public SampleSummaryService(IMicroLimsDbContext db, IPdfGenerator pdfGenerator, IWordGenerator wordGenerator, ReviewGateService reviewGate, OosGate oosGate, TimeProvider? timeProvider = null, Interfaces.ILabClock? labClock = null, Interfaces.ISopCaptureStartDateReader? sopCaptureStartDateReader = null, Interfaces.ISystemSettingsReader? settings = null, IFileStorageService? fileStorage = null, IPhotoDerivatives? photoDerivatives = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _pdfGenerator = pdfGenerator;
        _wordGenerator = wordGenerator;
        _reviewGate = reviewGate;
        _oosGate = oosGate;
        _labZone = labClock?.LabTimeZone;
        _sopCaptureStartDateReader = sopCaptureStartDateReader;
        _settings = settings;
        _fileStorage = fileStorage;
        _photoDerivatives = photoDerivatives;
    }

    // sectionIds: the viewer's laboratory sections (null = unrestricted). Only
    // those sections' tests are shown; every section is still listed in
    // Sections with its review/approval state.
    // The Certificate of Analysis page's read model. Once every lab is final
    // (the sample is Approved or Rejected - the rule behind
    // CombinedCoaAvailable), a member of any of its labs may view and print
    // the combined certificate, other labs' results included (user decision,
    // lab separation stage 4). Before that it is as lab-scoped as the summary.
    public async Task<SampleSummaryDto?> GetCertificateSummaryAsync(int sampleId, IReadOnlyCollection<int>? sectionIds, CancellationToken ct = default)
    {
        var status = await _db.Samples.Where(s => s.Id == sampleId).Select(s => (SampleStatus?)s.Status).FirstOrDefaultAsync(ct);
        if (status is null) return null;
        await _oosGate.EnsureCertificateAllowedAsync(sampleId, ct);
        var final = status is SampleStatus.Approved or SampleStatus.Rejected;
        return final
            ? await GetSummaryCoreAsync(sampleId, sectionIds: null, viewerSectionIdsForCert: sectionIds, ct)
            : await GetSummaryCoreAsync(sampleId, sectionIds, viewerSectionIdsForCert: null, ct);
    }

    public Task<SampleSummaryDto?> GetSummaryAsync(int sampleId, IReadOnlyCollection<int>? sectionIds = null, CancellationToken ct = default) =>
        GetSummaryCoreAsync(sampleId, sectionIds, viewerSectionIdsForCert: null, ct);

    private async Task<SampleSummaryDto?> GetSummaryCoreAsync(int sampleId, IReadOnlyCollection<int>? sectionIds, IReadOnlyCollection<int>? viewerSectionIdsForCert, CancellationToken ct)
    {
        var sample = await _db.Samples
            .Include(s => s.SectionSignoffs)
            .Include(s => s.Item)
            .Include(s => s.WaterSamplingPoint)
            .Include(s => s.Department)
            .Include(s => s.Machine)
            .Include(s => s.CauseOfTesting)
            .Include(s => s.TestOrders)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null) return null;

        var timeline = await _reviewGate.GetTimelineAsync(ReviewEntityTypes.Sample, sampleId, ct);

        var (effectiveTestOrders, sourceRefByOrderId, reportableByOrderId) = await EffectiveSampleTestOrders.ResolveAsync(_db,
            id => _db.Samples.Include(s => s.TestOrders).Where(s => s.OriginSampleId == id), sample, ct: ct);
        if (sectionIds is not null)
            effectiveTestOrders = effectiveTestOrders.Where(t => sectionIds.Contains(t.SectionId)).ToList();
        var sectionRows = await _db.DocumentSections.AsNoTracking()
            .ToDictionaryAsync(s => s.Id, s => new SampleSectionRow(s.Code, s.Name), ct);

        var testOrderIds = effectiveTestOrders.Select(t => t.Id).ToList();

        var overrideMeaning = ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.CompetencyOverride));
        var competencyOverrides = await _db.CompetencyOverrides.AsNoTracking()
            .Where(row => testOrderIds.Contains(row.TestOrderId))
            .OrderBy(row => row.GrantedAtUtc).ThenBy(row => row.Id)
            .Select(row => new
            {
                row.TestOrderId,
                Manifestation = new CompetencyOverrideDto(row.AnalystUser.FullName, row.Signature.UserFullNameSnapshot,
                    row.GrantedAtUtc, overrideMeaning, row.Reason, row.EndedAtUtc)
            }).ToListAsync(ct);

        var incubations = await _db.Incubations
            .Where(i => i.TestOrderId != null && testOrderIds.Contains(i.TestOrderId.Value))
            .Include(i => i.Media).ThenInclude(m => m!.Material)
            .Include(i => i.IncubatorEquipment)
            .ToListAsync(ct);
        var results = await _db.Results.Where(r => testOrderIds.Contains(r.TestOrderId)).ToListAsync(ct);
        var countTestReadings = await _db.CountTestReadings.Where(r => testOrderIds.Contains(r.TestOrderId)).ToListAsync(ct);
        var activeAnalyses = await _db.TestAnalyses.AsNoTracking()
            .Where(e => testOrderIds.Contains(e.TestOrderId) && e.IsActive)
            .Include(e => e.Equipment)
            .Select(e => new ActiveAnalysisRow
            {
                Id = e.Id,
                TestOrderId = e.TestOrderId,
                AnalysisType = e.AnalysisType,
                EquipmentId = e.EquipmentId,
                EquipmentCode = e.Equipment != null ? e.Equipment.Code : null,
                EquipmentName = e.Equipment != null ? e.Equipment.Name : null,
                AnalysedAt = e.AnalysedAt,
                UnitAmount = e.UnitAmount,
                ConditionsJson = e.ConditionsJson,
                ValidityRecordType = e.ValidityRecordType,
                ValidityRecordId = e.ValidityRecordId,
                EnteredByUserId = e.EnteredByUserId,
                EnteredAt = e.EnteredAt,
                Comment = e.Comment,
                Results = e.ParameterResults.Where(r => r.IsActive).Select(r => new ActiveParameterResultRow
                {
                    Id = r.Id,
                    SpecificationId = r.SpecificationId,
                    ParameterName = r.ParameterName,
                    ReportedValue = r.ReportedValue,
                    ReportedDisplay = r.ReportedDisplay,
                    Unit = r.Unit,
                    SpecLimit = r.SpecLimit,
                    ResultBasis = r.ResultBasis,
                    ComparisonStatus = r.ComparisonStatus,
                    OverRange = r.OverRange,
                    BelowLoq = r.BelowLoq,
                    CalculationJson = r.CalculationJson,
                    StageReached = r.StageReached,
                    Readings = r.Readings.OrderBy(rd => rd.Index).Select(rd => new ResultReadingDetailDto
                    {
                        Id = rd.Id,
                        Kind = rd.Kind,
                        Index = rd.Index,
                        Stage = rd.Stage,
                        TimePointMinutes = rd.TimePointMinutes,
                        Value1 = rd.Value1,
                        Value2 = rd.Value2,
                        Value3 = rd.Value3,
                        Text = rd.Text,
                        ComputedValue = rd.ComputedValue,
                        Passed = rd.Passed
                    }).ToList()
                }).ToList()
            })
            .ToListAsync(ct);
        var pathogenObservations = await _db.PathogenObservations.Where(p => testOrderIds.Contains(p.TestOrderId)).ToListAsync(ct);
        var workflowStepResults = await _db.WorkflowStepResults.AsNoTracking()
            .Where(r => testOrderIds.Contains(r.TestOrderId))
            .ToListAsync(ct);
        var biochemicalResults = workflowStepResults
            .Where(r => r.BiochemicalResultText != null)
            .ToList();
        var workflowHistory = await _db.WorkflowHistories.Where(w => testOrderIds.Contains(w.TestOrderId)).ToListAsync(ct);
        var sampleLocations = await _db.SampleLocations
            .Where(l => testOrderIds.Contains(l.TestOrderId))
            .Include(l => l.RoomTestConfiguration!).ThenInclude(c => c.Room)
            .Include(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart)
            .Include(l => l.WaterSamplingPoint)
            .Include(l => l.SamplingConfiguration!).ThenInclude(c => c.WaterSamplingPoint)
            .ToListAsync(ct);
        var locationPathogenObservations = await _db.LocationPathogenObservations
            .Where(o => testOrderIds.Contains(o.TestOrderId))
            .Include(o => o.SampleLocation!).ThenInclude(l => l.RoomTestConfiguration!).ThenInclude(c => c.Room)
            .Include(o => o.SampleLocation!).ThenInclude(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart)
            .Include(o => o.SampleLocation!).ThenInclude(l => l.WaterSamplingPoint)
            .Include(o => o.SampleLocation!).ThenInclude(l => l.SamplingConfiguration!).ThenInclude(c => c.WaterSamplingPoint)
            .Include(o => o.ConfirmatoryPlateObservations)
            .OrderBy(o => o.ObservedAt)
            .ToListAsync(ct);
        var testDefinitions = await _db.TestDefinitions
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.MediaProduct)
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.IncubationCondition)
            .Include(t => t.Steps)
                .ThenInclude(s => s.IncubationStages)
            .Where(t => effectiveTestOrders.Select(o => o.TestCode).Contains(t.Code))
            .ToDictionaryAsync(t => t.Code, ct);

        var mediaLookup = incubations
            .Where(i => i.MediaId.HasValue && i.Media != null)
            .GroupBy(i => i.MediaId!.Value)
            .ToDictionary(
                g => g.Key,
                g => (MaterialId: g.First().Media!.MaterialId, MediaProductId: g.First().Media!.Material?.MediaProductId));

        var preparation = await _db.SamplePreparations
            .FirstOrDefaultAsync(p => p.SampleId == sampleId, ct);

        // Specification text per (Item, TestCode) - already resolved onto
        // CountTestReadingDetailDto.SpecLimit for quantitative tests at
        // result-entry time, but qualitative (pathogen) test orders have no
        // equivalent anywhere, so this is looked up generically here for
        // every test order regardless of type. Empty/no match is expected
        // for a test code nobody has configured a Specification for yet
        // (e.g. every pathogen test, until Test Master's Items page is used
        // to add one) - not an error, renders as "-" wherever shown.
        // A test can carry several specification parameters (e.g. Impurity
        // A / B / Total); they are listed in display order. Only the rows
        // for the sample's production stage are shown (SpecificationLookup).
        var sampleStageRole = await SpecificationLookup.SampleStageRoleAsync(_db, sample.Id, ct);
        var specificationScope = await SpecificationLookup.ForSampleScopeAsync(_db, sample.Id, ct);
        var specificationsByTestCode = sample.ItemId is null
            ? new Dictionary<string, List<Specification>>()
            : (await specificationScope.AsNoTracking()
                .Include(sp => sp.Stages)
                .Where(sp => sp.ItemId == sample.ItemId.Value)
                .OrderBy(sp => sp.DisplayOrder).ThenBy(sp => sp.Id)
                .ToListAsync(ct))
                .GroupBy(sp => sp.TestCode)
                .ToDictionary(g => g.Key, g => SpecificationLookup.SelectForStage(g, sampleStageRole, sample.Grade));

        var signatureRows = await _db.SignaturesOfSample(sampleId).AsNoTracking()
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new { s.Id, Dto = new SignatureDto(s.UserFullNameSnapshot, s.UsernameSnapshot, s.RoleNameSnapshot ?? s.RoleSnapshot, s.MeaningOfSignature.ToString(), s.SignedAt, s.Comment, s.EntityType) })
            .ToListAsync(ct);
        var sectionSignatureRows = signatureRows.Select(r => (r.Id, r.Dto)).ToList();
        var reviewLinks = (await _db.ReviewExceptionLists.AsNoTracking()
            .Where(l => l.SampleId == sampleId)
            .Select(l => new { l.SectionId, l.ReviewSignatureId })
            .ToListAsync(ct)).Select(l => (l.SectionId, l.ReviewSignatureId)).ToList();

        var isolateFacts = await (
            from isolate in _db.Set<Isolate>().AsNoTracking()
            where testOrderIds.Contains(isolate.TestOrderId)
            join attempt in _db.Set<IdentificationAttempt>().AsNoTracking()
                on isolate.FinalAttemptId equals (int?)attempt.Id into attempts
            from final in attempts.DefaultIfEmpty()
            orderby isolate.Id
            select new
            {
                isolate.TestOrderId, isolate.SampleLocationId, isolate.Number, isolate.VoidReason,
                HasFinal = final != null,
                Choice = final == null ? null : final.AnalystChoice,
                ChosenGenus = final == null ? null : final.ChosenGenus,
                GenusOnly = final == null ? null : final.GenusOnly,
                MappedName = _db.Organisms.AsNoTracking()
                    .Where(o => final != null && o.Id == final.OrganismId)
                    .Select(o => o.ScientificName).FirstOrDefault()
            }
        ).ToListAsync(ct);
        // The identity text comes from the same rule the isolate reads use.
        var reportIsolates = isolateFacts.Select(f =>
        {
            var organismOrGenus = f.HasFinal
                ? FinalIdentityText.OrganismOrGenus(f.Choice, f.ChosenGenus, f.GenusOnly, f.MappedName) : null;
            return new ReportIsolateRow(f.TestOrderId, f.SampleLocationId, f.Number, f.VoidReason,
                f.HasFinal ? FinalIdentityText.Display(f.Choice, organismOrGenus) : null, organismOrGenus);
        }).ToList();

        // Replacements still waiting for a Section Head, within the same section scope. Review and approval warn.
        var waiting = await _db.Set<Isolate>().AsNoTracking()
            .Where(i => testOrderIds.Contains(i.TestOrderId) && i.VoidedAtUtc == null && i.FinalAttemptId != null
                && _db.Set<IdentificationAttempt>().Any(a => a.IsolateId == i.Id
                    && a.Status == IdentificationStatus.AwaitingConfirmation
                    && IdentificationAcceptance.AcceptingChoices.Contains(a.AnalystChoice)))
            .OrderBy(i => i.Id).Select(i => new
            {
                i.TestOrderId, i.Number,
                WaitingForQa = _db.SignatureRequests.Any(r => r.Kind == SignatureRequestKind.IdentificationReplacement
                    && r.Status == SignatureRequestStatus.Waiting
                    && _db.Set<IdentificationAttempt>().Any(a => a.Id == r.EntityId && a.IsolateId == i.Id))
            }).ToListAsync(ct);
        var orderSections = effectiveTestOrders.ToDictionary(t => t.Id, t => t.SectionId);
        var pendingReplacements = waiting.Select(w => new PendingReplacementDto(orderSections[w.TestOrderId], w.Number, w.WaitingForQa)).ToList();

        var data = new SampleSummaryData
        {
            Sample = sample,
            EffectiveTestOrders = effectiveTestOrders,
            CompetencyOverrides = competencyOverrides.ToLookup(row => row.TestOrderId, row => row.Manifestation),
            SourceRefByOrderId = sourceRefByOrderId,
            SectionRows = sectionRows,
            Incubations = incubations,
            Results = results,
            CountTestReadings = countTestReadings,
            ActiveAnalyses = activeAnalyses,
            PathogenObservations = pathogenObservations,
            BiochemicalResults = biochemicalResults,
            WorkflowStepResults = workflowStepResults,
            WorkflowHistory = workflowHistory,
            SampleLocations = sampleLocations,
            IsolatesByOrder = reportIsolates.ToLookup(row => row.TestOrderId),
            LocationPathogenObservations = locationPathogenObservations,
            TestDefinitions = testDefinitions,
            MediaLookup = mediaLookup,
            SpecificationsByTestCode = specificationsByTestCode,
            Now = _time.GetUtcNow().UtcDateTime
        };

        // One batched name lookup for every user referenced anywhere in
        // this summary, instead of a query per row.
        var userIds = SampleSummaryUserIds.Collect(data, preparation);

        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
        string NameOf(int userId) => names.TryGetValue(userId, out var n) ? n : "Unknown";

        var assignedOrder = effectiveTestOrders.FirstOrDefault(o => o.AssignedAnalystId.HasValue);
        int? assignedAnalystId = assignedOrder?.AssignedAnalystId;
        string? assignedAnalystName = assignedAnalystId.HasValue ? NameOf(assignedAnalystId.Value) : null;
        var assignedAnalystNames = effectiveTestOrders
            .Where(o => o.AssignedAnalystId.HasValue)
            .Select(o => o.AssignedAnalystId!.Value)
            .Distinct()
            .Select(NameOf)
            .ToList();

        string summaryDisplayName = sample.Category switch
        {
            SampleCategory.AfterCleaning => sample.Machine?.Name ?? string.Empty,
            SampleCategory.Water => sample.WaterSamplingPoint?.Code ?? string.Empty,
            SampleCategory.EnvironmentalMonitoring => sample.Department?.Name ?? string.Empty,
            _ => sample.Item?.Name ?? string.Empty
        };

        var sections = SampleSummarySectionsBuilder.Build(sample, sectionIds, sectionRows, NameOf, sectionSignatureRows, reviewLinks);
        var allSectionsVisible = sections.All(x => x.CanView);
        var hasHiddenSections = !allSectionsVisible;

        var signedVoidSigs = await _db.SignatureRequests.AsNoTracking()
            .Where(r => r.SampleId == sampleId && r.Kind == SignatureRequestKind.SampleVoid && r.Status == SignatureRequestStatus.Signed)
            .Select(r => new { r.FirstSignatureId, r.SecondSignatureId })
            .ToListAsync(ct);
        var voidRequestSignatureIds = new HashSet<int>();
        foreach (var vs in signedVoidSigs)
        {
            if (vs.FirstSignatureId is int fId) voidRequestSignatureIds.Add(fId);
            if (vs.SecondSignatureId is int sId) voidRequestSignatureIds.Add(sId);
        }

        var (signatures, hiddenSignatureCount, hiddenUnlinkedSignatureCount, hiddenSignatureSections) = FilterSignatures(
            sectionSignatureRows, sample, reviewLinks, sections, sectionIds, hasHiddenSections, voidRequestSignatureIds);
        var timelineDtos = FilterTimeline(timeline, sectionRows, sectionIds, hasHiddenSections);

        var stability = await Stability.StabilitySampleContext.ReadAsync(_db, [sample.StabilityPullId], ct);
        var waitingRequests = (await SignatureRequests.SignatureRequestNotices.BySampleAsync(_db, [sample.Id], ct, sectionIds))[sample.Id].ToList();
        var dto = new SampleSummaryDto
        {
            Stability = sample.StabilityPullId is int pullId ? stability.GetValueOrDefault(pullId) : null,
            SampleId = sample.Id,
            PendingReplacements = pendingReplacements.Count > 0 ? pendingReplacements : null,
            WaitingRequests = waitingRequests.Count > 0 ? waitingRequests : null,
            ReferenceNumber = sample.ReferenceNumber,
            Category = sample.Category.ToString(),
            ItemId = sample.ItemId,
            LabTimeZoneId = TestOrderSopDisplay.LabTimeZoneId(_labZone),
            SopCaptureStartDateUtc = _sopCaptureStartDateReader is null
                ? null
                : await _sopCaptureStartDateReader.GetStartDateUtcAsync(ct),
            DisplayName = summaryDisplayName,
            ProductionStage = sample.ProductionStage,
            CauseOfTesting = sample.CauseOfTesting?.Name ?? string.Empty,
            BatchNumber = sample.BatchNumber,
            Grade = sample.Grade,
            Version = sample.Version,
            RetentionQuantity = sample.RetentionQuantity,
            RetentionQuantityUnit = sample.RetentionQuantityUnit,
            ControlNumber = sample.ControlNumber,
            Status = sample.Status.ToString(),
            AssignedAnalystId = assignedAnalystId,
            AssignedAnalystName = assignedAnalystName,
            AssignedAnalystNames = assignedAnalystNames,
            ReceivedByName = NameOf(sample.ReceivedByUserId),
            ReceivedAt = sample.ReceivedAt,
            SampledBy = sample.SampledBy,
            SampleQuantity = sample.SampleQuantity,
            MfgDate = sample.MfgDate,
            ExpDate = sample.ExpDate,
            WaterSamplingPointCode = sample.WaterSamplingPoint?.Code,
            WaterSamplingPointLocation = sample.WaterSamplingPoint?.Location,
            StorageCondition = sample.StorageCondition,
            StorageTimeHours = sample.StorageTimeHours,
            ReviewedByName = !hasHiddenSections && sample.ReviewedByUserId is not null ? NameOf(sample.ReviewedByUserId.Value) : null,
            ReviewedAt = !hasHiddenSections ? sample.ReviewedAt : null,
            ApprovedByName = !hasHiddenSections && sample.ApprovedByUserId is not null ? NameOf(sample.ApprovedByUserId.Value) : null,
            ApprovedAt = !hasHiddenSections ? sample.ApprovedAt : null,
            ApprovalDecision = !hasHiddenSections ? sample.ApprovalDecision?.ToString() : null,
            CertificateRemarks = !hasHiddenSections || sample.Status == SampleStatus.Voided ? sample.CertificateRemarks : null,
            PreviousProductName = sample.Category == SampleCategory.AfterCleaning ? sample.PreviousProductName : null,
            PreviousProductBatchNumber = sample.Category == SampleCategory.AfterCleaning ? (sample.PreviousProductBatchNumber ?? sample.BatchNumber) : null,
            Signatures = signatures,
            HiddenSignatureCount = hiddenSignatureCount,
            HiddenUnlinkedSignatureCount = hiddenUnlinkedSignatureCount,
            HiddenSignatureSections = hiddenSignatureSections,
            Preparation = preparation is null ? null : new SamplePreparationSummaryDto
            {
                Amount = preparation.Amount,
                Technique = preparation.Technique,
                FiltrationVolume = preparation.FiltrationVolume,
                WashingVolume = preparation.WashingVolume,
                Diluent = preparation.Diluent,
                Neutralizer = preparation.Neutralizer,
                DiluentSource = preparation.DiluentSource?.ToString(),
                DiluentLotCode = preparation.DiluentLotCode,
                NeutralizerSource = preparation.NeutralizerSource?.ToString(),
                NeutralizerLotCode = preparation.NeutralizerLotCode,
                PreparedByName = NameOf(preparation.PreparedByUserId),
                PreparedAt = preparation.PreparedAt
            },
            Timeline = timelineDtos,
            TestOrders = effectiveTestOrders.Select(order => SampleSummaryTestOrderBuilder.Build(order, data, NameOf)).ToList()
        };

        if (dto.TestOrders.Any(o => o.ProvenanceSummary is not null))
            dto.ManualEntryCount = dto.TestOrders.Sum(o => o.ProvenanceSummary?.ManualCount ?? 0);

        var sopNotices = await TestOrderSopDisplay.ReadNoticesAsync(_db, effectiveTestOrders, data.Now, ct);
        foreach (var orderDto in dto.TestOrders)
            orderDto.NewerSopRevision = sopNotices.GetValueOrDefault(orderDto.TestOrderId);

        var oosByOrderId = (await (from r in _db.OosInvestigationResults.AsNoTracking()
                                   join i in _db.OosInvestigations.AsNoTracking() on r.InvestigationId equals i.Id
                                   where testOrderIds.Contains(r.TestOrderId) && i.Kind == OosInvestigationKind.Oos
                                   select new { r.TestOrderId, i.Number, r.IsInvalidated })
                                  .ToListAsync(ct))
            .GroupBy(x => x.TestOrderId)
            .ToDictionary(g => g.Key, g => (Number: g.First().Number, IsInvalidated: g.Any(x => x.IsInvalidated)));

        var oosByTestCode = effectiveTestOrders
            .Where(o => o.SampleId == sampleId && oosByOrderId.ContainsKey(o.Id))
            .GroupBy(o => o.TestCode)
            .ToDictionary(g => g.Key, g => oosByOrderId[g.First().Id].Number);

        var signatureIds = reportableByOrderId.Values
            .Select(r => r.SignatureId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToArray();
        var planSignatures = signatureIds.Length == 0
            ? new Dictionary<int, (string FullName, DateTime SignedAt, string Meaning)>()
            : await _db.ElectronicSignatures.AsNoTracking()
                .Where(s => signatureIds.Contains(s.Id))
                .ToDictionaryAsync(
                    s => s.Id,
                    s => (FullName: s.UserFullNameSnapshot, SignedAt: s.SignedAt, Meaning: ReportVocabulary.SignatureMeaning(s.MeaningOfSignature.ToString(), s.EntityType)),
                    ct);

        foreach (var orderDto in dto.TestOrders)
        {
            if (oosByOrderId.TryGetValue(orderDto.TestOrderId, out var info))
            {
                orderDto.OosInvestigationNumber = info.Number;
                orderDto.IsOosInvalidated = info.IsInvalidated;
            }
            else if (orderDto.SourceSampleReferenceNumber is not null &&
                     oosByTestCode.TryGetValue(orderDto.TestCode, out var originNumber))
            {
                orderDto.OosInvestigationNumber = originNumber;
            }

            if (reportableByOrderId.TryGetValue(orderDto.TestOrderId, out var rep) &&
                rep.SignatureId is int sigId &&
                planSignatures.TryGetValue(sigId, out var sigInfo))
            {
                orderDto.ReportableRetest = new ReportableRetestDto(
                    orderDto.SourceSampleReferenceNumber ?? string.Empty,
                    rep.PlanRevision,
                    rep.ReportableRetestNumber ?? 1,
                    sigInfo.FullName,
                    sigInfo.SignedAt,
                    sigInfo.Meaning);
            }
        }

        dto.Sections = sections;
        dto.AllSectionsVisible = allSectionsVisible;
        dto.OverallStatus = SampleSectionRollup.Overall(sample).ToString();
        dto.CombinedCoaAvailable = sample.Status is SampleStatus.Approved or SampleStatus.Rejected;
        if (sample.CustomerId is int customerId && _settings is not null &&
            await _settings.GetBoolAsync(SystemSettingKeys.CertificatesShowCustomer, ct))
        {
            dto.CustomerName = await _db.Customers.AsNoTracking().Where(c => c.Id == customerId)
                .Select(c => c.Name).SingleOrDefaultAsync(ct);
        }

        dto.Certificate = CertificateOfAnalysisBuilder.Build(dto, await SupportingRowsAsync(sample.ItemId, sample.Grade, ct), sectionIds);

        // Final combined certificate path (forCertificate=true) keeps all labs'
        // results and signer blocks per the recorded decision, but for a viewer
        // who cannot see every laboratory section on this sample it strips
        // fields SampleCoaPage and its children never read (timeline, workflow
        // history, manual-entry detail, signature comments, and unlinked or
        // other-laboratory top-level signatures).
        if (viewerSectionIdsForCert is not null)
        {
            var viewerHasHiddenSections = sections.Any(sec => !viewerSectionIdsForCert.Contains(sec.SectionId));
            if (viewerHasHiddenSections)
            {
                dto.Timeline = new();
                dto.ManualEntryCount = null;
                foreach (var order in dto.TestOrders)
                {
                    order.WorkflowHistory = new();
                    order.ProvenanceSummary = null;
                }
                var (certTopSigs, _, _, _) = FilterSignatures(
                    sectionSignatureRows, sample, reviewLinks, sections, viewerSectionIdsForCert, hasHiddenSections: true, voidRequestSignatureIds);
                dto.Signatures = certTopSigs.Select(sig => sig with { Comment = null }).ToList();
                foreach (var sec in dto.Sections)
                    sec.Signatures = sec.Signatures.Select(sig => sig with { Comment = null }).ToList();
            }
        }

        return dto;
    }

    // The sample item's approved not-applicable tests and supplier-stated
    // attributes for its grade, as the Certificate of Analysis prints them.
    private async Task<List<CoaSimpleRowDto>> SupportingRowsAsync(int? itemId, string? grade, CancellationToken ct = default)
    {
        if (itemId is not { } id) return new();

        var notApplicable = await NotApplicableTestService.LoadApprovedAsync(_db, id, ct);
        var supplier = await SupplierStatedAttributeService.ForSampleAsync(_db, id, grade, ct);
        if (notApplicable.Count == 0 && supplier.Count == 0) return new();

        var codes = notApplicable.Select(n => n.TestCode).Distinct().ToList();
        if (codes.Count == 0)
            return CertificateOfAnalysisBuilder.BuildSupportingRows(grade, notApplicable, new Dictionary<string, (string, int?)>(), supplier);

        var sectionByCode = await _db.TestDefinitions.AsNoTracking()
            .Where(td => codes.Contains(td.Code))
            .ToDictionaryAsync(td => td.Code, td => (td.DisplayName, SectionId: (int?)td.SectionId), ct);
        var itemNames = await _db.SampleTests.AsNoTracking()
            .Where(st => st.ItemId == id && codes.Contains(st.TestCode))
            .ToDictionaryAsync(st => st.TestCode, st => st.DisplayName, ct);

        var tests = codes.ToDictionary(
            c => c,
            c => (Name: itemNames.GetValueOrDefault(c) ?? sectionByCode.GetValueOrDefault(c).DisplayName ?? c,
                  SectionId: sectionByCode.TryGetValue(c, out var d) ? d.SectionId : null));

        return CertificateOfAnalysisBuilder.BuildSupportingRows(grade, notApplicable, tests, supplier);
    }

    // Uses the laid-out renderer (cards, stat boxes, signature blocks) -
    // the same document that gets archived on final decision, so what a
    // user downloads matches the frozen copy exactly.
    public async Task<(string fileNameStem, byte[] bytes)?> GenerateSummaryPdfAsync(int sampleId, IReadOnlyCollection<int>? sectionIds = null, bool includePhotos = false, CancellationToken ct = default)
    {
        await _oosGate.EnsureCertificateAllowedAsync(sampleId, ct);
        var summary = await GetSummaryAsync(sampleId, sectionIds, ct);
        if (summary is null) return null;
        var doc = ReportDocumentMapper.ForSample(summary, _labZone);
        if (includePhotos)
            await AppendEvidencePhotosAppendixAsync(doc, summary, ct);
        var pdf = await _pdfGenerator.GenerateReportAsync(doc);
        return (FileStemFor(summary), pdf);
    }

    private async Task AppendEvidencePhotosAppendixAsync(ReportDocument doc, SampleSummaryDto summary, CancellationToken ct)
    {
        var orderIds = summary.TestOrders.Select(o => o.TestOrderId).ToList();
        if (orderIds.Count == 0)
            return;

        var photos = await _db.EvidencePhotos.AsNoTracking()
            .Include(p => p.UploadedByUser)
            .Where(p => p.TestOrderId != null && orderIds.Contains(p.TestOrderId.Value) && p.VoidedAtUtc == null)
            .OrderBy(p => p.TestOrderId)
            .ThenBy(p => p.StepName)
            .ThenBy(p => p.UploadedAtUtc)
            .ThenBy(p => p.Id)
            .ToListAsync(ct);

        if (photos.Count == 0)
            return;

        ArgumentNullException.ThrowIfNull(_fileStorage);
        ArgumentNullException.ThrowIfNull(_photoDerivatives);

        var orderInfoById = summary.TestOrders.ToDictionary(o => o.TestOrderId, o => (o.TestCode, o.TestDisplayName));
        var locationNames = summary.TestOrders
            .SelectMany(o => o.Locations)
            .Where(l => l.SampleLocationId.HasValue)
            .GroupBy(l => l.SampleLocationId!.Value)
            .ToDictionary(g => g.Key, g => g.First().LocationName);

        var missingLocIds = photos
            .Where(p => p.SampleLocationId.HasValue && !locationNames.ContainsKey(p.SampleLocationId.Value))
            .Select(p => p.SampleLocationId!.Value)
            .Distinct()
            .ToArray();

        if (missingLocIds.Length > 0)
        {
            var extraLocs = await _db.SampleLocations.AsNoTracking()
                .Where(l => missingLocIds.Contains(l.Id))
                .Include(l => l.RoomTestConfiguration!).ThenInclude(c => c.Room)
                .Include(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart)
                .Include(l => l.WaterSamplingPoint)
                .Include(l => l.SamplingConfiguration!).ThenInclude(c => c.WaterSamplingPoint)
                .ToListAsync(ct);

            foreach (var loc in extraLocs)
            {
                var name = loc.WaterSamplingPoint?.Code
                    ?? loc.SamplingConfiguration?.WaterSamplingPoint?.Code
                    ?? loc.RoomTestConfiguration?.Room?.Name
                    ?? loc.MachinePartConfiguration?.MachinePart?.Name
                    ?? $"Location {loc.Id}";
                locationNames[loc.Id] = name;
            }
        }

        doc.Blocks.Add(new PageBreakBlock());
        doc.Blocks.Add(new HeadingBlock { Text = "Evidence Photos Appendix" });

        foreach (var photo in photos)
        {
            var displayBytes = await _fileStorage.ReadAsync(photo.DisplayStorageKey);
            var pngBytes = _photoDerivatives.ToPng(displayBytes);

            var parts = new List<string>();
            if (photo.TestOrderId is int oid && orderInfoById.TryGetValue(oid, out var orderInfo))
                parts.Add($"{orderInfo.TestCode} — {orderInfo.TestDisplayName}");
            if (!string.IsNullOrWhiteSpace(photo.StepName))
                parts.Add(photo.StepName);
            if (photo.SampleLocationId is int lid && locationNames.TryGetValue(lid, out var locName) && !string.IsNullOrWhiteSpace(locName))
                parts.Add(locName);
            if (!string.IsNullOrWhiteSpace(photo.Caption))
                parts.Add(photo.Caption);

            var formattedTimestamp = ReportDocumentMapper.Dt(photo.UploadedAtUtc, _labZone);

            var uploaderName = photo.UploadedByUser?.FullName ?? "Unknown";
            parts.Add($"Uploaded by {uploaderName} at {formattedTimestamp}");

            if (photo.AddedLater && !string.IsNullOrWhiteSpace(photo.AddedLaterReason))
                parts.Add($"Added later: {photo.AddedLaterReason}");

            doc.Blocks.Add(new ImageBlock
            {
                Png = pngBytes,
                Caption = string.Join(" · ", parts)
            });
        }
    }

    public async Task<(string fileNameStem, byte[] bytes)?> GenerateSummaryWordAsync(int sampleId, IReadOnlyCollection<int>? sectionIds = null, CancellationToken ct = default)
    {
        await _oosGate.EnsureCertificateAllowedAsync(sampleId, ct);
        var summary = await GetSummaryAsync(sampleId, sectionIds, ct);
        if (summary is null) return null;
        var doc = await _wordGenerator.GenerateFromLinesAsync(TitleFor(summary), BuildReportLines(summary, _labZone));
        return (FileStemFor(summary), doc);
    }

    // Builds the document that gets frozen at final decision. Separate
    // from the download path only so the archive service can hand the
    // same ReportDocument to storage.
    public async Task<ReportDocument?> BuildReportDocumentAsync(int sampleId, CancellationToken ct = default)
    {
        await _oosGate.EnsureCertificateAllowedAsync(sampleId, ct);
        var summary = await GetSummaryAsync(sampleId, ct: ct);
        return summary is null ? null : ReportDocumentMapper.ForSample(summary, _labZone);
    }

    private static string TitleFor(SampleSummaryDto s) => $"Sample Summary - {s.ReferenceNumber}";
    private static string FileStemFor(SampleSummaryDto s) => $"SampleSummary_{s.ReferenceNumber}";

    private static readonly HashSet<ReviewWorkflowEventType> WholeSampleEventTypes =
    [
        ReviewWorkflowEventType.SampleVoided,
        ReviewWorkflowEventType.SampleCorrected
    ];

    // TestsSelected is signed per laboratory (SampleTestSelectionService), not
    // whole-sample; when sections are hidden it is withheld unless linked.
    private static readonly HashSet<SignatureMeaning> WholeSampleSignatureMeanings =
    [
        SignatureMeaning.PreparationConfirmed,
        SignatureMeaning.SampleCorrected,
        SignatureMeaning.SampleVoided
    ];

    private static List<SampleWorkflowEventDto> FilterTimeline(
        IReadOnlyList<ReviewWorkflowEvent> timeline,
        Dictionary<int, SampleSectionRow> sectionRows,
        IReadOnlyCollection<int>? sectionIds,
        bool hasHiddenSections)
    {
        var result = new List<SampleWorkflowEventDto>(timeline.Count);
        foreach (var e in timeline)
        {
            // Events carrying a SectionId outside the viewer's scope are hidden
            // unconditionally (even if all current sections on the sample are
            // visible). hasHiddenSections applies only to events without a SectionId.
            var hide = e.SectionId is int evSectionId
                ? sectionIds is not null && !sectionIds.Contains(evSectionId)
                : hasHiddenSections && !WholeSampleEventTypes.Contains(e.EventType);

            if (hide)
            {
                result.Add(new SampleWorkflowEventDto
                {
                    EventType = e.EventType.ToString(),
                    PerformedByName = string.Empty,
                    Timestamp = e.Timestamp,
                    Comment = null,
                    Decision = null,
                    SectionName = e.SectionId is int sid && sectionRows.TryGetValue(sid, out var row) ? row.Name : null,
                    DetailsHidden = true
                });
            }
            else
            {
                result.Add(new SampleWorkflowEventDto
                {
                    EventType = e.EventType.ToString(),
                    PerformedByName = e.PerformedByNameSnapshot,
                    Timestamp = e.Timestamp,
                    Comment = e.Comment,
                    Decision = e.Decision?.ToString(),
                    SectionId = hasHiddenSections ? e.SectionId : null,
                    SectionName = hasHiddenSections && e.SectionId is int sid && sectionRows.TryGetValue(sid, out var row) ? row.Name : null
                });
            }
        }
        return result;
    }

    private static (List<SignatureDto> Visible, int? HiddenCount, int? HiddenUnlinkedCount, List<string>? HiddenSections) FilterSignatures(
        IReadOnlyList<(int Id, SignatureDto Dto)> signatureRows,
        Sample sample,
        IReadOnlyList<(int SectionId, int SignatureId)> reviewLinks,
        IReadOnlyList<SampleSectionSummaryDto> sections,
        IReadOnlyCollection<int>? sectionIds,
        bool hasHiddenSections,
        IReadOnlySet<int>? voidRequestSignatureIds = null)
    {
        if (!hasHiddenSections)
            return (signatureRows.Select(r => r.Dto).ToList(), null, null, null);

        var sectionsBySignatureId = new Dictionary<int, HashSet<int>>();
        void Link(int sectionId, int signatureId)
        {
            if (!sectionsBySignatureId.TryGetValue(signatureId, out var set))
                sectionsBySignatureId[signatureId] = set = new HashSet<int>();
            set.Add(sectionId);
        }

        foreach (var (sectionId, signatureId) in reviewLinks)
            Link(sectionId, signatureId);
        foreach (var signoff in sample.SectionSignoffs)
        {
            if (signoff.ReviewSignatureId is int revId) Link(signoff.SectionId, revId);
            if (signoff.ApprovalSignatureId is int appId) Link(signoff.SectionId, appId);
            if (signoff.CloseSignatureId is int closeId) Link(signoff.SectionId, closeId);
        }

        var visible = new List<SignatureDto>();
        var hiddenCount = 0;
        var hiddenUnlinkedCount = 0;
        var hiddenSectionIds = new HashSet<int>();

        foreach (var (id, dto) in signatureRows)
        {
            if ((voidRequestSignatureIds is not null && voidRequestSignatureIds.Contains(id))
                || (Enum.TryParse<SignatureMeaning>(dto.Meaning, out var meaning) && WholeSampleSignatureMeanings.Contains(meaning)))
            {
                visible.Add(dto);
                continue;
            }

            if (sectionsBySignatureId.TryGetValue(id, out var linkedSections) && linkedSections.Count > 0)
            {
                if (sectionIds is null || linkedSections.All(sid => sectionIds.Contains(sid)))
                {
                    visible.Add(dto);
                }
                else
                {
                    hiddenCount++;
                    foreach (var sid in linkedSections)
                    {
                        if (sectionIds is not null && !sectionIds.Contains(sid))
                            hiddenSectionIds.Add(sid);
                    }
                }
                continue;
            }

            // Unattributable signature while sections are hidden: fail closed and count separately.
            hiddenUnlinkedCount++;
        }

        var hiddenNames = sections
            .Where(s => hiddenSectionIds.Contains(s.SectionId))
            .Select(s => s.SectionName)
            .Where(n => !string.IsNullOrWhiteSpace(n))
            .Distinct()
            .ToList();

        return (visible, hiddenCount, hiddenUnlinkedCount, hiddenNames.Count > 0 ? hiddenNames : null);
    }

    // Flattens every section of the summary into the plain lines
    // SimpleDocxWriter expects - same shape as the 5
    // sections SampleSummaryDialog.tsx renders, so the export reads as
    // the same document, just on paper/in Word instead of a floating page.
    public static List<string> BuildReportLines(SampleSummaryDto s, TimeZoneInfo? labZone = null)
    {
        var lines = new List<string>();
        if (ReportDocumentMapper.IsPartial(s))
        {
            var hiddenLabs = s.Sections.Where(sec => !sec.CanView).Select(sec => sec.SectionName).Where(n => !string.IsNullOrWhiteSpace(n)).ToList();
            if (hiddenLabs.Count > 0)
            {
                lines.Add("PARTIAL REPORT: Some laboratory sections are hidden because you do not have access to them.");
                lines.Add($"Hidden sections: {string.Join(", ", hiddenLabs)}");
            }
            else
            {
                lines.Add("PARTIAL REPORT: Some details or signatures on this sample are not shown.");
            }
            lines.Add("");
        }
        lines.AddRange(new[]
        {
            "SAMPLE IDENTITY",
            $"Reference Number: {s.ReferenceNumber}",
            $"Category: {s.Category}",
            $"Item / Point / Room / Machine: {s.DisplayName}",
            $"Production Stage: {s.ProductionStage ?? "-"}",
            $"Batch Number: {s.BatchNumber ?? "-"}",
            $"Control Number: {s.ControlNumber}",
            $"Cause of Testing: {s.CauseOfTesting}",
            $"Received By: {s.ReceivedByName}",
            $"Received At: {ReportDocumentMapper.Dt(s.ReceivedAt, labZone)}",
            $"Sampled By: {s.SampledBy}",
            $"Sample Quantity: {s.SampleQuantity ?? "-"}",
            $"Mfg Date: {(s.MfgDate is null ? "-" : s.MfgDate.Value.ToString("dd-MMM-yyyy"))}",
            $"Exp Date: {(s.ExpDate is null ? "-" : s.ExpDate.Value.ToString("dd-MMM-yyyy"))}",
        });
        if (s.CustomerName is not null)
            lines.Add($"Customer: {s.CustomerName}");
        if (s.WaterSamplingPointCode is not null)
            lines.Add($"Sampling Point: {s.WaterSamplingPointCode} - {s.WaterSamplingPointLocation}");
        if (s.StorageCondition is not null)
            lines.Add($"Storage Condition: {s.StorageCondition}" + (s.StorageCondition == "Refrigerator" ? $" ({s.StorageTimeHours ?? 0}h)" : ""));
        lines.Add($"Status: {s.Status}");
        if (ReportDocumentMapper.IsPartial(s))
        {
            var visibleDecisionLines = ReportDocumentMapper.VisibleSectionDecisionRows(s, labZone);
            if (visibleDecisionLines.Count > 0)
            {
                lines.Add("");
                lines.Add("VISIBLE LABORATORY DECISIONS");
                foreach (var (label, value) in visibleDecisionLines)
                    lines.Add($"{label}: {value}");
            }
        }
        foreach (var method in s.Certificate.Sample.MethodDocuments)
            lines.Add($"Method: {(method.PreCaptureStartDateUtc is { } preCaptureUtc
                ? ReportDocumentMapper.PreCaptureText(preCaptureUtc, labZone)
                : ReportDocumentMapper.SopMethodText(method.DocumentCode, method.Title, method.RevisionNumber, method.EffectiveDateUtc, labZone))}");
        lines.Add("");

        if (s.Preparation is not null)
        {
            var p = s.Preparation;
            lines.Add("SAMPLE PREPARATION");
            lines.Add($"Amount: {p.Amount}");
            lines.Add($"Technique: {p.Technique}");
            if (p.Technique == "Filtration")
            {
                lines.Add($"Filtration Volume: {p.FiltrationVolume}");
                lines.Add($"Washing Volume: {p.WashingVolume}");
            }
            lines.Add($"Diluent: {PreparationMaterialService.WithLot(p.Diluent, p.DiluentLotCode)}");
            lines.Add($"Neutralizer: {PreparationMaterialService.WithLot(p.Neutralizer, p.NeutralizerLotCode)}");
            lines.Add($"Prepared By: {p.PreparedByName}");
            lines.Add($"Prepared At: {ReportDocumentMapper.Dt(p.PreparedAt, labZone)}");
            lines.Add("");
        }

        lines.Add("TEST RESULTS");
        foreach (var order in s.TestOrders)
        {
            lines.Add($"{order.TestCode} - {order.TestDisplayName} [{order.Status}]{(order.IsSuperseded ? " (superseded)" : "")}");
            foreach (var (label, value) in ReportDocumentMapper.IdentificationRows(order))
                lines.Add($"  {label}: {value}");

            if (order.SopCapture is not null || s.ItemId.HasValue)
                lines.Add($"  {ReportDocumentMapper.SopCaptureText(order.SopCapture, labZone, s.SopCaptureStartDateUtc)}");

            foreach (var competencyOverride in order.CompetencyOverrides)
            {
                lines.Add($"  Competency override for {competencyOverride.AnalystName}");
                lines.Add($"  Signed by {competencyOverride.GrantedByFullName}: {competencyOverride.Meaning} · {ReportDocumentMapper.Dt(competencyOverride.GrantedAtUtc, labZone)}");
                lines.Add($"  Reason: {competencyOverride.Reason}");
                if (competencyOverride.EndedAtUtc is { } endedAt)
                    lines.Add($"  Ended at {ReportDocumentMapper.Dt(endedAt, labZone)}");
            }

            foreach (var inc in order.Incubations)
            {
                var isStage1Transferred = inc.StageNumber == 1 && (inc.TransferredAt != null || inc.TransferredByName != null || order.Incubations.Any(x => x.StageNumber == 2));
                var isStage2 = inc.StageNumber == 2;
                var stageLabel = isStage1Transferred ? $"STAGE 1 ({inc.StepName})" : isStage2 ? $"STAGE 2 ({inc.StepName})" : $"INCUBATION ({inc.StepName})";

                lines.Add($"  {stageLabel}");
                lines.Add($"    Media Lot: {inc.MediaLotNumber ?? "-"} ({inc.MediaMaterialName ?? "-"})   Incubator: {inc.IncubatorName ?? "-"}");
                lines.Add($"    Temperature: {inc.Temperature ?? "-"}   Duration: {inc.Duration ?? "-"}");
                lines.Add($"    Started At: {ReportDocumentMapper.Dt(inc.StartedAt, labZone)} (by {inc.StartedByName ?? "-"})");
                if (isStage1Transferred)
                {
                    lines.Add($"    Transferred At: {ReportDocumentMapper.Dt(inc.TransferredAt ?? inc.CompletedAt, labZone)}   Transferred By: {inc.TransferredByName ?? "-"}");
                }
                else
                {
                    lines.Add($"    Completed At: {ReportDocumentMapper.Dt(inc.CompletedAt, labZone)}   Completed By: {inc.CompletedByName ?? "-"}");
                }
                if (inc.Outcome is not null) lines.Add($"    Outcome: {inc.Outcome}");
            }

            if (order.Locations.Count > 0)
            {
                lines.Add("  FINAL RESULT (BY LOCATION):");
                foreach (var loc in order.Locations)
                {
                    lines.Add($"    Location: {loc.LocationName}   CFU: {loc.CFUResult?.ToString() ?? "-"}   Reported: {loc.ReportedResult ?? "-"}   Status: {loc.Status?.ToString() ?? "-"}");
                    lines.Add($"    Entered By: {loc.EnteredByName ?? "-"}   Entered At: {ReportDocumentMapper.Dt(loc.EnteredAt, labZone)}");
                }
            }
            else if (order.CountTestReadings.Count > 0)
            {
                lines.Add("  FINAL RESULT:");
                foreach (var r in order.CountTestReadings)
                {
                    lines.Add($"    Plate Readings: {r.PlateReadings}   Dilution Factor: {r.DilutionFactor}");
                    lines.Add($"    Average: {r.Average}   Calculated: {r.CalculatedResult}   Reported Result: {r.ReportedResult}   Status: {r.Status}");
                    lines.Add($"    Limits (Alert/Action/Spec): {FormatLimit(r.AlertLimit)} / {FormatLimit(r.ActionLimit)} / {FormatLimit(r.SpecLimit)}");
                    lines.Add($"    Entered By: {r.EnteredByName}   Entered At: {ReportDocumentMapper.Dt(r.EnteredAt, labZone)}");
                }
            }
            else if (order.Analysis is { } analysis)
            {
                lines.Add($"  FINAL RESULT ({analysis.AnalysisType}):");
                lines.Add($"    Analysed At: {ReportDocumentMapper.Dt(analysis.AnalysedAt, labZone)}   Entered By: {analysis.EnteredByName}   Entered At: {ReportDocumentMapper.Dt(analysis.EnteredAt, labZone)}");
                foreach (var pr in analysis.ParameterResults)
                {
                    lines.Add($"    {pr.ParameterName}: {pr.ReportedDisplay}   Spec: {FormatLimit(pr.SpecLimit)}   Status: {pr.ComparisonStatus}");
                }
            }
            else if (order.PathogenObservations.Count > 0)
            {
                lines.Add("  FINAL RESULT:");
                foreach (var p in order.PathogenObservations)
                    lines.Add($"    {p.StepName}: Observation = {p.Observation}   Entered By: {p.ObservedByName}   Entered At: {ReportDocumentMapper.Dt(p.ObservedAt, labZone)}");
            }

            if (order.BiochemicalResults.Count > 0)
            {
                lines.Add("  BIOCHEMICAL IDENTIFICATION:");
                foreach (var b in order.BiochemicalResults)
                {
                    var call = b.OrganismDetected is true ? nameof(ResultStatus.Detected) : b.OrganismDetected is false ? "Not Detected" : "Undetermined";
                    lines.Add($"    {b.StepName}: {b.BiochemicalResultText}   Interpretation: {call}   Entered By: {b.SubmittedByName}   Entered At: {ReportDocumentMapper.Dt(b.SubmittedAt, labZone)}");
                }
            }
            else if (order.Results.Count > 0 && order.Analysis is null)
            {
                lines.Add("  FINAL RESULT:");
                foreach (var r in order.Results)
                    lines.Add($"    Result: {r.InterpretedValue ?? r.RawValue}   Entered By: {r.EnteredByName}   Entered At: {ReportDocumentMapper.Dt(r.EnteredAt, labZone)}");
            }

            if (order.WorkflowHistory.Count > 0)
            {
                lines.Add("  WORKFLOW HISTORY:");
                foreach (var h in order.WorkflowHistory)
                    lines.Add($"    {h.FromStep} -> {h.ToStep} by {h.PerformedByName} at {ReportDocumentMapper.Dt(h.Timestamp, labZone)}" + (h.Note is null ? "" : $" - {h.Note}"));
            }

            lines.Add("");
        }

        lines.Add("TIMELINE");
        foreach (var e in s.Timeline)
        {
            if (e.DetailsHidden)
            {
                var sectionSuffix = string.IsNullOrWhiteSpace(e.SectionName) ? "" : $" ({e.SectionName})";
                var reason = string.IsNullOrWhiteSpace(e.SectionName)
                    ? "Details not shown: laboratory not recorded"
                    : "Details hidden: you do not have access to this laboratory";
                lines.Add($"{e.EventType}{sectionSuffix} - {reason} - {ReportDocumentMapper.Dt(e.Timestamp, labZone)}");
                continue;
            }
            var decisionSuffix = e.Decision is null ? "" : $" ({e.Decision})";
            var commentSuffix = string.IsNullOrWhiteSpace(e.Comment) ? "" : $" - \"{e.Comment}\"";
            lines.Add($"{e.EventType}{decisionSuffix} - {e.PerformedByName} - {ReportDocumentMapper.Dt(e.Timestamp, labZone)}{commentSuffix}");
        }
        lines.Add("");

        if (s.Signatures.Count > 0 || (s.HiddenSignatureCount ?? 0) > 0 || (s.HiddenUnlinkedSignatureCount ?? 0) > 0)
        {
            lines.Add("SIGNATURES");
            foreach (var sig in s.Signatures)
            {
                var commentSuffix = string.IsNullOrWhiteSpace(sig.Comment) ? "" : $" - \"{sig.Comment}\"";
                lines.Add($"{sig.PrintedName} ({sig.Role}) - {sig.MeaningText} - {ReportDocumentMapper.Dt(sig.SignedAt, labZone)}{commentSuffix}");
            }
            if (s.HiddenSignatureCount is > 0)
            {
                lines.Add(ReportDocumentMapper.HiddenSignaturesText(s.HiddenSignatureCount.Value, s.HiddenSignatureSections));
            }
            if (s.HiddenUnlinkedSignatureCount is > 0)
            {
                lines.Add(ReportDocumentMapper.HiddenUnlinkedSignaturesText(s.HiddenUnlinkedSignatureCount.Value));
            }
        }

        return lines;
    }

    private static string FormatLimit(string? limit) => string.IsNullOrWhiteSpace(limit) ? "-" : limit;

    // Postgres numeric columns come back with their full scale (8500.000000);
    // the export shows the value as entered/calculated, without trailing zeros.
    private static string ExportNumber(decimal? d) =>
        d is decimal v ? v.ToString("0.##########", System.Globalization.CultureInfo.InvariantCulture) : "-";

    public static string? FormatSpecificationsText(IReadOnlyList<Specification>? specs)
    {
        if (specs is null || specs.Count == 0)
            return null;
        if (specs.Count == 1)
            return FormatSpecificationText(specs[0]);

        var parts = specs
            .Select(s => (s.ParameterName, Text: FormatSpecificationText(s)))
            .Where(p => p.Text is not null)
            .Select(p => $"{p.ParameterName}: {p.Text}")
            .ToList();
        return parts.Count == 0 ? null : string.Join("; ", parts);
    }

    public static string? FormatSpecificationText(Specification? spec)
    {
        if (spec is null)
            return null;

        static string WithUnit(string text, string? unit) =>
            string.IsNullOrWhiteSpace(unit) ? text : $"{text} {unit.Trim()}";

        switch (spec.LimitType)
        {
            case LimitType.NotMoreThan:
            case LimitType.NotLessThan:
            case LimitType.TargetWithTolerance:
                return string.IsNullOrWhiteSpace(spec.SpecLimit) ? null : WithUnit(spec.SpecLimit.Trim(), spec.Unit);
            case LimitType.Qualitative:
                return string.IsNullOrWhiteSpace(spec.ExpectedResultText) ? null : spec.ExpectedResultText.Trim();
            case LimitType.PresenceAbsence:
            {
                var state = spec.ExpectedState == ExpectedPresence.Presence ? "Present" : "Absent";
                return spec.SampleQuantity is decimal qty
                    ? $"{state} in {qty.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)} {spec.SampleQuantityUnit}".TrimEnd()
                    : state;
            }
            case LimitType.MultiStage:
                return spec.Stages.Count == 0
                    ? null
                    : string.Join("; ", spec.Stages.OrderBy(s => s.StageNumber).Select(s => $"{s.StageLabel}: {s.AcceptanceCriteriaText}"));
        }

        // Range and Count-Tiered: the original text rules.
        if (string.IsNullOrWhiteSpace(spec.SpecLimit))
            return null;

        var raw = spec.SpecLimit.Trim();
        var parsed = SpecLimitParser.Parse(raw);

        if (parsed.IsRange)
        {
            var minStr = parsed.MinRaw ?? parsed.Min!.Value.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var maxStr = parsed.MaxRaw ?? parsed.Max!.Value.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var unit = !string.IsNullOrWhiteSpace(spec.Unit) ? spec.Unit.Trim() : parsed.Unit?.Trim();
            return string.IsNullOrWhiteSpace(unit)
                ? $"{minStr} – {maxStr}"
                : $"{minStr} – {maxStr} {unit}";
        }

        if (decimal.TryParse(raw, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out _))
        {
            if (!string.IsNullOrWhiteSpace(spec.Unit))
            {
                return $"NMT {raw}/{spec.Unit.Trim()}";
            }
            return raw;
        }

        return raw;
    }
}
