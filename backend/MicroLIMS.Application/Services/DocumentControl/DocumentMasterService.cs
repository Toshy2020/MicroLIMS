using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Application.Helpers;
using Microsoft.EntityFrameworkCore;
using System.Linq.Expressions;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Services.Notifications;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentMasterService : IDocumentMasterService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IDatabaseSequenceHelper _sequenceHelper;
    private readonly IAuditEventService _auditEventService;
    private readonly IDocumentAuthorizationService _authService;
    private readonly TimeProvider _time;
    private readonly INotificationPublisher _publisher;

    public DocumentMasterService(
        IMicroLimsDbContext db,
        IDatabaseSequenceHelper sequenceHelper,
        IAuditEventService auditEventService,
        IDocumentAuthorizationService authService,
        TimeProvider? timeProvider = null,
        INotificationPublisher? publisher = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _publisher = publisher ?? new NotificationPublisher(db, _time);
        _db = db;
        _sequenceHelper = sequenceHelper;
        _auditEventService = auditEventService;
        _authService = authService;
    }

    public Task<DocumentMasterDto> RegisterDocumentMasterAsync(RegisterDocumentMasterRequest request, int userId) =>
        UnitOfWork.RunAsync(_db, () => RegisterDocumentMasterCoreAsync(request, userId));

    private async Task<DocumentMasterDto> RegisterDocumentMasterCoreAsync(RegisterDocumentMasterRequest request, int userId)
    {
        var canRegister = await _authService.CanRegisterDocumentMasterAsync(userId);
        if (!canRegister)
            throw new UnauthorizedAccessException("Only the Document Controller or a System Administrator can register a Document Master.");

        // 1. Validation
        if (string.IsNullOrWhiteSpace(request.CompanyDocumentCode))
            throw new ArgumentException("Company Document Code is required.", nameof(request.CompanyDocumentCode));

        if (string.IsNullOrWhiteSpace(request.Title))
            throw new ArgumentException("Document Title is required.", nameof(request.Title));

        if (request.DocumentTypeId <= 0)
            throw new ArgumentException("A valid Document Type is required.", nameof(request.DocumentTypeId));

        if (request.DepartmentId <= 0)
            throw new ArgumentException("A valid Department is required.", nameof(request.DepartmentId));

        if (request.SectionId <= 0)
            throw new ArgumentException("A valid Section is required.", nameof(request.SectionId));

        if (request.DocumentOwnerUserId <= 0)
            throw new ArgumentException("A valid Document Owner is required.", nameof(request.DocumentOwnerUserId));

        var trimmedCode = request.CompanyDocumentCode.Trim();

        // 2. Validate Foreign Keys
        var docType = await _db.DocumentTypes.FindAsync(request.DocumentTypeId)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentTypeNotFound,
                $"Document Type {request.DocumentTypeId} not found.",
                new Dictionary<string, string> { ["documentTypeId"] = request.DocumentTypeId.ToString(CultureInfo.InvariantCulture) });
        if (!docType.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentTypeDeactivated,
                $"Document Type '{docType.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = docType.Name });

        var dept = await _db.DocumentDepartments.FindAsync(request.DepartmentId)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentDepartmentNotFound,
                $"Department {request.DepartmentId} not found.",
                new Dictionary<string, string> { ["departmentId"] = request.DepartmentId.ToString(CultureInfo.InvariantCulture) });
        if (!dept.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentDepartmentDeactivated,
                $"Department '{dept.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = dept.Name });

        var section = await _db.DocumentSections.FindAsync(request.SectionId)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentSectionNotFound,
                $"Section {request.SectionId} not found.",
                new Dictionary<string, string> { ["sectionId"] = request.SectionId.ToString(CultureInfo.InvariantCulture) });
        if (!section.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentSectionDeactivated,
                $"Section '{section.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = section.Name });

        if (section.DepartmentId != dept.Id)
            throw new BusinessRuleException(
                MessageCodes.DocumentSectionWrongDepartment,
                $"Section '{section.Name}' does not belong to department '{dept.Name}'.",
                new Dictionary<string, string> { ["sectionName"] = section.Name, ["departmentName"] = dept.Name });

        var sectionIds = await ResolveSectionIdsAsync(request.SectionId, request.SectionIds, dept);

        var ownerUser = await _db.Users.FindAsync(request.DocumentOwnerUserId)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentOwnerUserNotFound,
                $"Owner user {request.DocumentOwnerUserId} not found.",
                new Dictionary<string, string> { ["userId"] = request.DocumentOwnerUserId.ToString(CultureInfo.InvariantCulture) });
        if (!ownerUser.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentOwnerUserInactive,
                $"Owner user '{ownerUser.FullName}' is inactive.",
                new Dictionary<string, string> { ["fullName"] = ownerUser.FullName });

        // 3. Uniqueness of CompanyDocumentCode across ALL document masters (any RecordStatus), case-insensitive (CONF-212)
        var codeExists = await _db.DocumentMasters
            .AnyAsync(d => d.CompanyDocumentCode.ToLower() == trimmedCode.ToLower());
        if (codeExists)
            throw new BusinessRuleException(
                MessageCodes.DocumentCompanyCodeAlreadyExists,
                $"Document code '{trimmedCode}' is already used by another document, ignoring upper and lower case.",
                new Dictionary<string, string> { ["companyDocumentCode"] = trimmedCode });

        // 4. Generate MicroLimsDocumentId
        var seqVal = await _sequenceHelper.GetNextSequenceValueAsync("document_number_seq");
        var numConfig = await _db.DocumentNumberingConfigurations.FirstOrDefaultAsync(c => c.IsEnabled)
            ?? new DocumentNumberingConfiguration { Prefix = "DOC-", NumberFormat = "0000000" };

        var microLimsId = $"{numConfig.Prefix}{seqVal.ToString(numConfig.NumberFormat)}";
        var now = _time.GetUtcNow().UtcDateTime;

        // 5. Create DocumentMaster & Initial Draft Revision
        var master = new DocumentMaster
        {
            MicroLimsDocumentId = microLimsId,
            CompanyDocumentCode = trimmedCode,
            Title = request.Title.Trim(),
            DocumentTypeId = request.DocumentTypeId,
            DepartmentId = request.DepartmentId,
            SectionId = request.SectionId,
            DocumentOwnerUserId = request.DocumentOwnerUserId,
            Confidentiality = request.Confidentiality,
            Category = request.Category?.Trim(),
            RecordOrigin = RecordOrigin.Native,
            RecordStatus = DocumentRecordStatus.Active,
            CurrentEffectiveRevisionId = null,
            CreatedAt = now,
            CreatedByUserId = userId,
            Sections = sectionIds.Select(id => new DocumentMasterSection { SectionId = id }).ToList()
        };
        _db.DocumentMasters.Add(master);
        await _db.SaveChangesAsync(); // Generates master.Id

        var initialRevNumber = string.IsNullOrWhiteSpace(request.InitialRevisionNumber) ? "01" : request.InitialRevisionNumber.Trim();
        var revision = new DocumentRevision
        {
            DocumentMasterId = master.Id,
            RevisionNumber = initialRevNumber,
            RevisionSequence = 1,
            RevisionStatus = DocumentRevisionStatus.Draft,
            ReviewCycleMonths = request.ReviewCycleMonths ?? docType.DefaultReviewCycleMonths,
            RevisionType = RevisionType.Major,
            ReasonForRevision = "Initial Document Registration",
            RecordOrigin = RecordOrigin.Native,
            CreatedAt = now,
            CreatedByUserId = userId
        };
        _db.DocumentRevisions.Add(revision);

        // 6. Keywords
        if (request.Keywords != null && request.Keywords.Count > 0)
        {
            foreach (var kw in request.Keywords.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct())
            {
                _db.DocumentKeywords.Add(new DocumentKeyword
                {
                    DocumentMasterId = master.Id,
                    Keyword = kw.Trim()
                });
            }
        }

        // 7. Initial Assignments
        if (request.InitialAssignments != null && request.InitialAssignments.Count > 0)
        {
            foreach (var assign in request.InitialAssignments)
            {
                var targetUser = await _db.Users.FindAsync(assign.UserId);
                if (targetUser != null && targetUser.IsActive)
                {
                    _db.DocumentMasterAssignments.Add(new DocumentMasterAssignment
                    {
                        DocumentMasterId = master.Id,
                        UserId = assign.UserId,
                        AssignmentRole = assign.AssignmentRole,
                        IsActive = true,
                        AssignedAt = now,
                        AssignedByUserId = userId
                    });
                }
            }
        }

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();

        // 8. Record Audit Event
        var changes = new List<AuditFieldChange>
        {
            new("MicroLimsDocumentId", null, master.MicroLimsDocumentId),
            new("CompanyDocumentCode", null, master.CompanyDocumentCode),
            new("Title", null, master.Title),
            new("DocumentTypeId", null, master.DocumentTypeId.ToString()),
            new("DepartmentId", null, master.DepartmentId.ToString()),
            new("SectionId", null, master.SectionId.ToString()),
            new("SectionIds", null, string.Join(",", sectionIds.OrderBy(i => i))),
            new("DocumentOwnerUserId", null, master.DocumentOwnerUserId.ToString()),
            new("Confidentiality", null, master.Confidentiality.ToString()),
            new("RecordOrigin", null, master.RecordOrigin.ToString()),
            new("InitialRevisionNumber", null, revision.RevisionNumber)
        };

        await _auditEventService.RecordUserEventAsync(
            actionCode: "DocumentMasterRegistered",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentMaster),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: "Initial Document Registration",
            changes: changes,
            entityId: master.Id.ToString());

        return await GetByIdAsync(master.Id, userId);
    }

    public async Task<DocumentMasterDto> GetByIdAsync(int id, int userId, CancellationToken cancellationToken = default)
    {
        var canView = await _authService.CanViewDocumentAsync(id, userId);
        if (!canView)
            throw new UnauthorizedAccessException("You do not have permission to view this document.");

        var master = await _db.DocumentMasters
            .Include(d => d.DocumentType)
            .Include(d => d.Department)
            .Include(d => d.Section)
            .Include(d => d.Sections).ThenInclude(s => s.Section)
            .Include(d => d.DocumentOwnerUser)
            .Include(d => d.CreatedByUser)
            .Include(d => d.ModifiedByUser)
            .Include(d => d.VoidedByUser)
            .Include(d => d.Keywords)
            .Include(d => d.Assignments).ThenInclude(a => a.User)
            .Include(d => d.Assignments).ThenInclude(a => a.AssignedByUser)
            .Include(d => d.Revisions).ThenInclude(r => r.CreatedByUser)
            .Include(d => d.Revisions).ThenInclude(r => r.CancelledByUser)
            .Include(d => d.Revisions).ThenInclude(r => r.Files).ThenInclude(f => f.UploadedByUser)
            .AsNoTracking()
            .FirstOrDefaultAsync(d => d.Id == id, cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {id} not found.");

        var readable = await _authService.FilterReadableRevisionIdsAsync(master.Revisions.Select(r => r.Id).ToList(), userId, cancellationToken);
        var dto = MapToDto(master);
        return dto with { Revisions = dto.Revisions.Select(r => readable.Contains(r.Id) ? r : Restrict(r)).ToList() };
    }

    // What a person who may not read a revision still sees of it (as the library shows): that it exists, its
    // number, status and relevant date (in effect or scheduled: the effective date; otherwise when it was started).
    internal static DocumentRevisionDto Restrict(DocumentRevisionDto r)
    {
        var date = r.EffectiveDate ?? r.CreatedAt;
        return new DocumentRevisionDto(
            r.Id, r.DocumentMasterId, r.RevisionNumber, r.RevisionSequence, r.RevisionStatus,
            EffectiveDate: r.EffectiveDate, NextReviewDate: null, ReviewCycleMonths: null, RevisionType: null,
            ReasonForRevision: null, ChangeReference: null, r.RecordOrigin, CreatedAt: date, CreatedByUserId: 0,
            CreatedByName: "", CancelledAt: null, CancelledByUserId: null, CancelledByName: null, CancelReason: null,
            Files: new List<RevisionFileDto>())
        { Restricted = true };
    }

    private static readonly IReadOnlyDictionary<string, Func<IQueryable<DocumentMaster>, bool, IOrderedQueryable<DocumentMaster>>> LibrarySortAllowList =
        new Dictionary<string, Func<IQueryable<DocumentMaster>, bool, IOrderedQueryable<DocumentMaster>>>(StringComparer.OrdinalIgnoreCase)
        {
            ["companyDocumentCode"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.CompanyDocumentCode, asc, d => d.Id),
            ["code"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.CompanyDocumentCode, asc, d => d.Id),
            ["microLimsDocumentId"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.MicroLimsDocumentId, asc, d => d.Id),
            ["id"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.MicroLimsDocumentId, asc, d => d.Id),
            ["title"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.Title, asc, d => d.Id),
            ["createdAt"] = (q, asc) => ServerSort.ApplyOrder(q, d => d.CreatedAt, asc, d => d.Id),
            ["effectiveDate"] = (q, asc) => ServerSort.ApplyOrderWithGroup(
                q,
                d => d.CurrentEffectiveRevision != null && d.CurrentEffectiveRevision.EffectiveDate != null ? 0 : 1,
                d => d.CurrentEffectiveRevision != null ? d.CurrentEffectiveRevision.EffectiveDate : null,
                asc,
                d => d.Id),
            ["nextReviewDate"] = (q, asc) => ServerSort.ApplyOrderWithGroup(
                q,
                d => d.CurrentEffectiveRevision != null && d.CurrentEffectiveRevision.NextReviewDate != null ? 0 : 1,
                d => d.CurrentEffectiveRevision != null ? d.CurrentEffectiveRevision.NextReviewDate : null,
                asc,
                d => d.Id),
        };

    private static Expression<Func<DocumentMaster, bool>> ViewFilter(DocumentLibraryView view, DateTime nowUtc) => view switch
    {
        DocumentLibraryView.InWork => d => d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Draft ||
            r.RevisionStatus == DocumentRevisionStatus.InReview || r.RevisionStatus == DocumentRevisionStatus.AwaitingApproval),
        DocumentLibraryView.Draft => d => d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Draft),
        DocumentLibraryView.Scheduled => d => d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.FutureEffective),
        DocumentLibraryView.Effective => DocumentLifecycle.HasEffective,
        DocumentLibraryView.Obsolete => DocumentLifecycle.Obsolete,
        DocumentLibraryView.ReviewOverdue => d => d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Effective &&
            r.NextReviewDate != null && r.NextReviewDate < nowUtc),
        // The revision the row shows (in use, else newest) has no controlled PDF. Not an obsolete document.
        DocumentLibraryView.NoPdf => NoPdf,
        _ => d => true
    };

    private static readonly Expression<Func<DocumentMaster, bool>> NoPdf = WithoutObsolete(d =>
        !(d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Effective)
            ? d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Effective && r.Files.Any(f => f.FileRole == FileRole.ControlledPdf && f.IsActive))
            : d.Revisions.OrderByDescending(r => r.RevisionSequence).Take(1).Any(r => r.Files.Any(f => f.FileRole == FileRole.ControlledPdf && f.IsActive))));

    private static Expression<Func<DocumentMaster, bool>> WithoutObsolete(Expression<Func<DocumentMaster, bool>> filter)
    {
        var master = filter.Parameters[0];
        var obsolete = new ParameterSwap(DocumentLifecycle.Obsolete.Parameters[0], master).Visit(DocumentLifecycle.Obsolete.Body);
        return Expression.Lambda<Func<DocumentMaster, bool>>(Expression.AndAlso(filter.Body, Expression.Not(obsolete)), master);
    }

    private sealed class ParameterSwap(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : node;
    }

    public async Task<DocumentLibraryResponse> GetLibraryAsync(DocumentLibraryFilterRequest filter, int userId, CancellationToken cancellationToken = default)
    {
        var query = _db.DocumentMasters.AsNoTracking().AsQueryable();

        // Who sees void documents: the same rule as for opening one.
        var canViewPrivileged = await _authService.CanViewVoidDocumentsAsync(userId, cancellationToken);
        if (!canViewPrivileged)
        {
            query = query.Where(d => d.RecordStatus == DocumentRecordStatus.Active);
        }

        // Filters
        if (!string.IsNullOrWhiteSpace(filter.SearchTerm))
        {
            var term = filter.SearchTerm.Trim().ToLower();
            query = query.Where(d => d.CompanyDocumentCode.ToLower().Contains(term) ||
                                     d.MicroLimsDocumentId.ToLower().Contains(term) ||
                                     d.Title.ToLower().Contains(term) ||
                                     d.Keywords.Any(k => k.Keyword.ToLower().Contains(term)));
        }

        if (filter.DocumentTypeId.HasValue)
            query = query.Where(d => d.DocumentTypeId == filter.DocumentTypeId.Value);

        if (filter.DepartmentId.HasValue)
            query = query.Where(d => d.DepartmentId == filter.DepartmentId.Value);

        if (filter.SectionId.HasValue)
            query = query.Where(d => d.SectionId == filter.SectionId.Value ||
                                     d.Sections.Any(s => s.SectionId == filter.SectionId.Value));

        if (filter.OwnerUserId.HasValue)
            query = query.Where(d => d.DocumentOwnerUserId == filter.OwnerUserId.Value);

        if (filter.RecordStatus.HasValue)
            query = query.Where(d => d.RecordStatus == filter.RecordStatus.Value);

        if (filter.RecordOrigin.HasValue)
            query = query.Where(d => d.RecordOrigin == filter.RecordOrigin.Value);

        if (filter.RevisionStatus.HasValue)
        {
            query = query.Where(d => d.Revisions.Any(r => r.RevisionStatus == filter.RevisionStatus.Value));
        }

        if (filter.IsOverdue.HasValue)
        {
            var overdue = ViewFilter(DocumentLibraryView.ReviewOverdue, _time.GetUtcNow().UtcDateTime);
            query = query.Where(filter.IsOverdue.Value
                ? overdue
                : Expression.Lambda<Func<DocumentMaster, bool>>(Expression.Not(overdue.Body), overdue.Parameters));
        }

        var now = _time.GetUtcNow().UtcDateTime;
        var active = query.Where(d => d.RecordStatus == DocumentRecordStatus.Active);

        // The numbers behind the status tabs and the dashboard: the same filters, every document, not one page.
        // One grouped query: each view's filter gives its rows, counted by view.
        var voided = query.Where(d => d.RecordStatus == DocumentRecordStatus.Void);
        var tagged = Enum.GetValues<DocumentLibraryView>()
            .Select(v =>
            {
                var tag = (int)v;
                return (v == DocumentLibraryView.Void ? voided : active.Where(ViewFilter(v, now))).Select(_ => tag);
            })
            .Aggregate((all, next) => all.Concat(next));
        var byView = await tagged
            .GroupBy(v => v)
            .Select(g => new { View = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => (DocumentLibraryView)x.View, x => x.Count, cancellationToken);
        int CountOf(DocumentLibraryView v) => byView.GetValueOrDefault(v);
        var counts = new DocumentLibraryCounts(
            All: CountOf(DocumentLibraryView.All),
            InWork: CountOf(DocumentLibraryView.InWork),
            Draft: CountOf(DocumentLibraryView.Draft),
            Scheduled: CountOf(DocumentLibraryView.Scheduled),
            Effective: CountOf(DocumentLibraryView.Effective),
            ReviewOverdue: CountOf(DocumentLibraryView.ReviewOverdue),
            Void: CountOf(DocumentLibraryView.Void),
            NoPdf: CountOf(DocumentLibraryView.NoPdf),
            Obsolete: CountOf(DocumentLibraryView.Obsolete));

        if (filter.View is { } view)
        {
            query = view == DocumentLibraryView.Void
                ? query.Where(d => d.RecordStatus == DocumentRecordStatus.Void)
                : active.Where(ViewFilter(view, now));
        }
        else if (!filter.IncludeCancelledAndVoided)
        {
            query = active;
        }

        // Sorting (validated against allow-list with Id tie-breaker before paging)
        var ascending = ServerSort.ParseAscending(filter.SortDir, filter.SortDescending);
        IOrderedQueryable<DocumentMaster> orderedQuery;
        if (string.IsNullOrWhiteSpace(filter.SortBy))
        {
            orderedQuery = ServerSort.ApplyOrder(query, d => d.CreatedAt, ascending, d => d.Id);
        }
        else
        {
            var key = filter.SortBy.Trim();
            if (!LibrarySortAllowList.TryGetValue(key, out var applySort))
                throw new BusinessRuleException(
                    MessageCodes.DocumentUnsupportedSortColumn,
                    $"Unsupported sort column '{filter.SortBy}'.",
                    new Dictionary<string, string> { ["column"] = filter.SortBy });

            orderedQuery = applySort(query, ascending);
        }

        var totalCount = await query.CountAsync(cancellationToken);
        var (page, pageSize) = Paging.Normalize(filter.Page, filter.PageSize, defaultPageSize: 20);

        var rows = await orderedQuery
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(m => new
            {
                m.Id,
                m.MicroLimsDocumentId,
                m.CompanyDocumentCode,
                m.Title,
                m.DocumentTypeId,
                m.DepartmentId,
                m.SectionId,
                m.DocumentOwnerUserId,
                m.Confidentiality,
                m.Category,
                m.RecordOrigin,
                m.RecordStatus,
                m.CurrentEffectiveRevisionId,
                m.CreatedAt,
                TypeName = m.DocumentType.Name,
                TypeCode = m.DocumentType.Code,
                DepartmentName = m.Department.Name,
                SectionName = m.Section.Name,
                OwnerName = m.DocumentOwnerUser.FullName,
                OwnerActive = m.DocumentOwnerUser.IsActive,
                OtherSections = m.Sections.Where(s => s.SectionId != m.SectionId)
                    .Select(s => new { s.SectionId, s.Section.Name }).ToList(),
                Revisions = m.Revisions.Select(r => new
                {
                    r.Id,
                    r.RevisionNumber,
                    r.RevisionSequence,
                    r.RevisionStatus,
                    r.EffectiveDate,
                    r.NextReviewDate,
                    r.CreatedAt,
                    HasPdf = r.Files.Any(f => f.FileRole == FileRole.ControlledPdf && f.IsActive),
                    HasSource = r.Files.Any(f => f.FileRole == FileRole.SourceFile && f.IsActive)
                }).ToList()
            })
            .ToListAsync(cancellationToken);

        var items = rows.Select(row =>
        {
            var newestFirst = row.Revisions.OrderByDescending(r => r.RevisionSequence).ToList();
            var inUse = newestFirst.FirstOrDefault(r => r.RevisionStatus == DocumentRevisionStatus.Effective);
            var curRev = inUse ?? newestFirst.FirstOrDefault();
            var coming = newestFirst.FirstOrDefault(r => r.RevisionStatus is
                DocumentRevisionStatus.Draft or DocumentRevisionStatus.InReview or
                DocumentRevisionStatus.AwaitingApproval or DocumentRevisionStatus.FutureEffective);

            var sections = row.OtherSections
                .OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase)
                .Select(s => (s.SectionId, s.Name))
                .Prepend((row.SectionId, row.SectionName))
                .ToList();

            return new DocumentMasterSummaryDto(
                row.Id,
                row.MicroLimsDocumentId,
                row.CompanyDocumentCode,
                row.Title,
                row.DocumentTypeId,
                row.TypeName,
                row.TypeCode,
                row.DepartmentId,
                row.DepartmentName,
                row.SectionId,
                row.SectionName,
                row.DocumentOwnerUserId,
                row.OwnerActive ? row.OwnerName : DocumentDtoMapper.InactiveHolderLabel,
                row.Confidentiality,
                row.Category,
                row.RecordOrigin,
                row.RecordStatus,
                row.CurrentEffectiveRevisionId,
                curRev?.RevisionNumber,
                curRev?.RevisionStatus,
                curRev?.EffectiveDate,
                curRev?.NextReviewDate,
                curRev?.HasPdf ?? false,
                curRev?.HasSource ?? false,
                row.CreatedAt,
                sections.Select(s => s.Item1).ToList(),
                sections.Select(s => s.Item2).ToList()
            )
            {
                DerivedStatus = DocumentLifecycle.IsObsolete(row.Revisions.Select(r => (r.RevisionSequence, r.RevisionStatus)))
                    ? DocumentLifecycle.ObsoleteStatus : null,
                InUse = inUse is null ? null : new DocumentLibraryRevisionDto(
                    inUse.Id, inUse.RevisionNumber, inUse.RevisionStatus, inUse.EffectiveDate),
                // Scheduled: the date it takes effect. In work: the date it was started.
                // The same rule as the ReviewOverdue view, so the row mark and the count cannot disagree.
                ReviewOverdue = row.RecordStatus == DocumentRecordStatus.Active && inUse?.NextReviewDate < now,
                InPreparation = coming is null ? null : new DocumentLibraryRevisionDto(
                    coming.Id, coming.RevisionNumber, coming.RevisionStatus,
                    coming.RevisionStatus == DocumentRevisionStatus.FutureEffective ? coming.EffectiveDate : coming.CreatedAt)
            };
        }).ToList();

        var totalPages = (int)Math.Ceiling(totalCount / (double)pageSize);
        return new DocumentLibraryResponse(items, totalCount, page, pageSize, totalPages) { Counts = counts };
    }

    public Task<DocumentMasterDto> UpdateDraftMetadataAsync(int id, UpdateDocumentMasterDraftRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => UpdateDraftMetadataCoreAsync(id, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<DocumentMasterDto> UpdateDraftMetadataCoreAsync(int id, UpdateDocumentMasterDraftRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterAsync(_db, id, cancellationToken);

        var canEdit = await _authService.CanEditDraftMetadataAsync(id, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to edit metadata for this document.");

        var master = await _db.DocumentMasters
            .Include(d => d.Revisions)
            .Include(d => d.Keywords)
            .Include(d => d.Sections)
            .FirstOrDefaultAsync(d => d.Id == id, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {id} not found.");

        RecordVersion.EnsureCurrent(_db, master);

        DocumentGuards.EnsureNotVoid(master.RecordStatus, MessageCodes.DocumentVoidedCannotEdit, "A voided document cannot be edited.");

        // In Release 1a, master metadata can only be directly edited if the document has never held an effective revision
        if (master.CurrentEffectiveRevisionId.HasValue || master.Revisions.Any(r => r.RevisionStatus is DocumentRevisionStatus.Effective or DocumentRevisionStatus.Superseded or DocumentRevisionStatus.Obsolete))
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentEffectiveMetadataCannotEditDirectly,
                "Metadata for an effective document cannot be edited directly. Create a new revision instead.");
        }

        var trimmedCode = request.CompanyDocumentCode.Trim();
        if (string.IsNullOrWhiteSpace(trimmedCode))
            throw new ArgumentException("Company Document Code is required.", nameof(request.CompanyDocumentCode));

        if (!string.Equals(master.CompanyDocumentCode, trimmedCode, StringComparison.OrdinalIgnoreCase))
        {
            var codeExists = await _db.DocumentMasters
                .AnyAsync(d => d.Id != id &&
                               d.CompanyDocumentCode.ToLower() == trimmedCode.ToLower(), cancellationToken: cancellationToken);
            if (codeExists)
                throw new BusinessRuleException(
                    MessageCodes.DocumentCompanyCodeInUse,
                    $"Document code '{trimmedCode}' is already used by another document, ignoring upper and lower case.",
                    new Dictionary<string, string> { ["companyDocumentCode"] = trimmedCode });
        }

        var docType = await _db.DocumentTypes.FindAsync(new object[] { request.DocumentTypeId }, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentTypeNotFound,
                $"Document Type {request.DocumentTypeId} not found.",
                new Dictionary<string, string> { ["documentTypeId"] = request.DocumentTypeId.ToString(CultureInfo.InvariantCulture) });
        if (!docType.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentTypeDeactivated,
                $"Document Type '{docType.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = docType.Name });

        var dept = await _db.DocumentDepartments.FindAsync(new object[] { request.DepartmentId }, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentDepartmentNotFound,
                $"Department {request.DepartmentId} not found.",
                new Dictionary<string, string> { ["departmentId"] = request.DepartmentId.ToString(CultureInfo.InvariantCulture) });
        if (!dept.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentDepartmentDeactivated,
                $"Department '{dept.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = dept.Name });

        var section = await _db.DocumentSections.FindAsync(new object[] { request.SectionId }, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentSectionNotFound,
                $"Section {request.SectionId} not found.",
                new Dictionary<string, string> { ["sectionId"] = request.SectionId.ToString(CultureInfo.InvariantCulture) });
        if (!section.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentSectionDeactivated,
                $"Section '{section.Name}' is deactivated.",
                new Dictionary<string, string> { ["name"] = section.Name });

        if (section.DepartmentId != dept.Id)
            throw new BusinessRuleException(
                MessageCodes.DocumentSectionWrongDepartment,
                $"Section '{section.Name}' does not belong to department '{dept.Name}'.",
                new Dictionary<string, string> { ["sectionName"] = section.Name, ["departmentName"] = dept.Name });

        var newSectionIds = await ResolveSectionIdsAsync(request.SectionId, request.SectionIds, dept);

        var ownerUser = await _db.Users.FindAsync(new object[] { request.DocumentOwnerUserId }, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.DocumentOwnerUserNotFound,
                $"Owner user {request.DocumentOwnerUserId} not found.",
                new Dictionary<string, string> { ["userId"] = request.DocumentOwnerUserId.ToString(CultureInfo.InvariantCulture) });
        // The custodian may not be changed TO an inactive user. A document whose current custodian has been
        // deactivated stays editable with that custodian unchanged: hand the custodianship over through the
        // reassignment queue (Document Control > Needs reassignment), which also works for an effective document.
        if (!ownerUser.IsActive && ownerUser.Id != master.DocumentOwnerUserId)
            throw new BusinessRuleException(
                MessageCodes.DocumentOwnerUserInactive,
                $"Owner user '{ownerUser.FullName}' is inactive.",
                new Dictionary<string, string> { ["fullName"] = ownerUser.FullName });

        var changes = new List<AuditFieldChange>();
        if (master.CompanyDocumentCode != trimmedCode)
        {
            changes.Add(new("CompanyDocumentCode", master.CompanyDocumentCode, trimmedCode));
            master.CompanyDocumentCode = trimmedCode;
        }

        if (master.Title != request.Title.Trim())
        {
            changes.Add(new("Title", master.Title, request.Title.Trim()));
            master.Title = request.Title.Trim();
        }

        if (master.DocumentTypeId != request.DocumentTypeId)
        {
            changes.Add(new("DocumentTypeId", master.DocumentTypeId.ToString(), request.DocumentTypeId.ToString()));
            master.DocumentTypeId = request.DocumentTypeId;
        }

        if (master.DepartmentId != request.DepartmentId)
        {
            changes.Add(new("DepartmentId", master.DepartmentId.ToString(), request.DepartmentId.ToString()));
            master.DepartmentId = request.DepartmentId;
        }

        if (master.SectionId != request.SectionId)
        {
            changes.Add(new("SectionId", master.SectionId.ToString(), request.SectionId.ToString()));
            master.SectionId = request.SectionId;
        }

        var oldSectionIds = master.Sections.Select(x => x.SectionId).OrderBy(i => i).ToList();
        if (!oldSectionIds.SequenceEqual(newSectionIds.OrderBy(i => i)))
        {
            changes.Add(new("SectionIds", string.Join(",", oldSectionIds), string.Join(",", newSectionIds.OrderBy(i => i))));
            foreach (var row in master.Sections.Where(x => !newSectionIds.Contains(x.SectionId)).ToList())
                master.Sections.Remove(row);
            foreach (var sid in newSectionIds.Except(oldSectionIds))
                master.Sections.Add(new DocumentMasterSection { DocumentMasterId = master.Id, SectionId = sid });
        }

        if (master.DocumentOwnerUserId != request.DocumentOwnerUserId)
        {
            changes.Add(new("DocumentOwnerUserId", master.DocumentOwnerUserId.ToString(), request.DocumentOwnerUserId.ToString()));
            master.DocumentOwnerUserId = request.DocumentOwnerUserId;
        }

        if (master.Confidentiality != request.Confidentiality)
        {
            changes.Add(new("Confidentiality", master.Confidentiality.ToString(), request.Confidentiality.ToString()));
            master.Confidentiality = request.Confidentiality;
        }

        if (master.Category != request.Category?.Trim())
        {
            changes.Add(new("Category", master.Category, request.Category?.Trim()));
            master.Category = request.Category?.Trim();
        }

        // Keywords update
        if (request.Keywords != null)
        {
            _db.DocumentKeywords.RemoveRange(master.Keywords);
            foreach (var kw in request.Keywords.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct())
            {
                master.Keywords.Add(new DocumentKeyword
                {
                    DocumentMasterId = master.Id,
                    Keyword = kw.Trim()
                });
            }
        }

        master.ModifiedAt = _time.GetUtcNow().UtcDateTime;
        master.ModifiedByUserId = userId;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        if (changes.Count > 0)
        {
            await _auditEventService.RecordUserEventAsync(
                actionCode: "DocumentMasterMetadataUpdated",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(DocumentMaster),
                documentMasterId: master.Id,
                changes: changes,
                entityId: master.Id.ToString(), cancellationToken: cancellationToken);
        }

        return await GetByIdAsync(master.Id, userId, cancellationToken: cancellationToken);
    }

    public Task<DocumentMasterDto> VoidMasterAsync(int id, VoidDocumentMasterRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => VoidMasterCoreAsync(id, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentMasterDto> VoidMasterCoreAsync(int id, VoidDocumentMasterRequest request, int userId, CancellationToken cancellationToken)
    {
        var canVoid = await _authService.CanVoidDocumentMasterAsync(id, userId);
        if (!canVoid)
            throw new UnauthorizedAccessException("Only the Document Controller can void a Document Master.");

        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 10)
            throw new ArgumentException("A mandatory void reason of at least 10 characters is required.", nameof(request.Reason));

        await DocumentGuards.LockMasterAsync(_db, id, cancellationToken);
        var master = await _db.DocumentMasters
            .Include(d => d.Revisions)
            .FirstOrDefaultAsync(d => d.Id == id, cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {id} not found.");

        RecordVersion.EnsureCurrent(_db, master);

        if (master.RecordStatus == DocumentRecordStatus.Void)
            throw new BusinessRuleException(
                MessageCodes.DocumentMasterAlreadyVoided,
                "Document Master is already voided.");

        if (master.CurrentEffectiveRevisionId.HasValue || master.Revisions.Any(r => r.RevisionStatus is DocumentRevisionStatus.Effective or DocumentRevisionStatus.Superseded or DocumentRevisionStatus.Obsolete))
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentMasterEffectiveCannotVoid,
                "A Document Master that has held an effective revision cannot be voided. It must be retired through obsolescence.");
        }

        var trimmedReason = request.Reason.Trim();
        var previousStatus = master.RecordStatus.ToString();

        master.RecordStatus = DocumentRecordStatus.Void;
        master.VoidedAt = _time.GetUtcNow().UtcDateTime;
        master.VoidedByUserId = userId;
        master.VoidReason = trimmedReason;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("RecordStatus", previousStatus, DocumentRecordStatus.Void.ToString()),
            new("VoidReason", null, trimmedReason)
        };

        await _auditEventService.RecordUserEventAsync(
            actionCode: "DocumentMasterVoided",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentMaster),
            documentMasterId: master.Id,
            reason: trimmedReason,
            changes: changes,
            entityId: master.Id.ToString(), cancellationToken: cancellationToken);

        await CloseOpenTasksAsync(master.Id, userId, trimmedReason, cancellationToken);

        return await GetByIdAsync(master.Id, userId, cancellationToken);
    }

    // A voided document leaves nobody with something to do: its open review and approval tasks are cancelled and
    // their notifications resolved, in the voiding transaction. Revision statuses are not changed.
    private async Task CloseOpenTasksAsync(int documentMasterId, int userId, string reason, CancellationToken cancellationToken)
    {
        var reviews = await _db.DocumentReviewTasks
            .Where(t => t.DocumentRevision.DocumentMasterId == documentMasterId &&
                        (t.Status == ReviewTaskStatus.Pending || t.Status == ReviewTaskStatus.InProgress))
            .ToListAsync(cancellationToken);
        var approvals = await _db.DocumentApprovalTasks
            .Where(t => t.DocumentRevision.DocumentMasterId == documentMasterId && t.Status == DocumentApprovalTaskStatus.Pending)
            .ToListAsync(cancellationToken);

        foreach (var task in reviews)
        {
            var previous = task.Status.ToString();
            task.Status = ReviewTaskStatus.Cancelled;
            await CloseTaskAsync(nameof(DocumentReviewTask), "ReviewTaskCancelledByVoid", AuditActionCategory.Review,
                $"DocumentTask:review:{task.Id}", documentMasterId, task.DocumentRevisionId, task.Id, previous, task.Status.ToString(), userId, reason, cancellationToken);
        }
        foreach (var task in approvals)
        {
            var previous = task.Status.ToString();
            task.Status = DocumentApprovalTaskStatus.Cancelled;
            await CloseTaskAsync(nameof(DocumentApprovalTask), "ApprovalTaskCancelledByVoid", AuditActionCategory.Approval,
                $"DocumentTask:approval:{task.Id}", documentMasterId, task.DocumentRevisionId, task.Id, previous, task.Status.ToString(), userId, reason, cancellationToken);
        }
    }

    private async Task CloseTaskAsync(string recordType, string actionCode, AuditActionCategory category, string dedupeKey,
        int documentMasterId, int revisionId, int taskId, string previousStatus, string newStatus, int userId, string reason,
        CancellationToken cancellationToken)
    {
        await _publisher.ResolveAsync(dedupeKey, cancellationToken);
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);
        await _auditEventService.RecordUserEventAsync(
            actionCode: actionCode,
            actionCategory: category,
            recordType: recordType,
            documentMasterId: documentMasterId,
            documentRevisionId: revisionId,
            reason: reason,
            changes: new[] { new AuditFieldChange("Status", previousStatus, newStatus) },
            entityId: taskId.ToString(CultureInfo.InvariantCulture),
            cancellationToken: cancellationToken);
    }

    public Task<DocumentRevisionDto> CancelDraftRevisionAsync(int revisionId, CancelDraftRevisionRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => CancelDraftRevisionCoreAsync(revisionId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentRevisionDto> CancelDraftRevisionCoreAsync(int revisionId, CancelDraftRevisionRequest request, int userId, CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);

        var canCancel = await _authService.CanCancelDraftRevisionAsync(revisionId, userId);
        if (!canCancel)
            throw new UnauthorizedAccessException("You do not have permission to cancel this draft revision.");

        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 10)
            throw new ArgumentException("A mandatory cancellation reason of at least 10 characters is required.", nameof(request.Reason));

        var revision = await _db.DocumentRevisions
            .Include(r => r.Files)
            .Include(r => r.CreatedByUser)
            .Include(r => r.CancelledByUser)
            .Include(r => r.DocumentMaster)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken)
            ?? throw new KeyNotFoundException($"Document Revision {revisionId} not found.");

        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        RecordVersion.EnsureCurrent(_db, revision);

        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentDraftRevisionOnlyCanCancel,
                $"Only revisions in Draft state can be cancelled. Current status is {revision.RevisionStatus}.",
                new Dictionary<string, string> { ["status"] = revision.RevisionStatus.ToString() });

        var trimmedReason = request.Reason.Trim();
        var previousStatus = revision.RevisionStatus.ToString();

        revision.RevisionStatus = DocumentRevisionStatus.Cancelled;
        revision.CancelledAt = _time.GetUtcNow().UtcDateTime;
        revision.CancelledByUserId = userId;
        revision.CancelReason = trimmedReason;

        // Deactivate all files on cancelled revision
        foreach (var file in revision.Files.Where(f => f.IsActive))
        {
            file.IsActive = false;
        }

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("RevisionStatus", previousStatus, DocumentRevisionStatus.Cancelled.ToString()),
            new("CancelReason", null, trimmedReason)
        };

        await _auditEventService.RecordUserEventAsync(
            actionCode: "DraftRevisionCancelled",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentRevision),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revision.Id,
            reason: trimmedReason,
            changes: changes,
            entityId: revision.Id.ToString(), cancellationToken: cancellationToken);

        return DocumentDtoMapper.MapRevision(revision);
    }

    public Task<DocumentMasterAssignmentDto> AddOrUpdateAssignmentAsync(int documentMasterId, CreateAssignmentRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => AddOrUpdateAssignmentCoreAsync(documentMasterId, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<DocumentMasterAssignmentDto> AddOrUpdateAssignmentCoreAsync(int documentMasterId, CreateAssignmentRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterAsync(_db, documentMasterId, cancellationToken);

        var canManage = await _authService.CanEditDraftMetadataAsync(documentMasterId, userId);
        if (!canManage)
            throw new UnauthorizedAccessException("You do not have permission to manage assignments for this document.");

        var master = await _db.DocumentMasters.FindAsync(new object[] { documentMasterId }, cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {documentMasterId} not found.");

        DocumentGuards.EnsureNotVoid(master.RecordStatus, MessageCodes.DocumentVoidedCannotAddAssignments, "Cannot add assignments to a voided document.");

        var targetUser = await _db.Users.FindAsync(new object[] { request.UserId }, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.UserNotFound,
                $"User {request.UserId} not found.",
                new Dictionary<string, string> { ["userId"] = request.UserId.ToString(CultureInfo.InvariantCulture) });
        if (!targetUser.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentAssigneeInactive,
                $"User '{targetUser.FullName}' is inactive.",
                new Dictionary<string, string> { ["fullName"] = targetUser.FullName });

        // The assignee's role must hold the code the assigned function needs.
        var requiredCode = request.AssignmentRole switch
        {
            AssignmentRole.Author => PermissionConstants.DocumentsDraftEdit,
            AssignmentRole.TechnicalReviewer => PermissionConstants.DocumentsReview,
            AssignmentRole.Approver => PermissionConstants.DocumentsApprove,
            _ => null
        };
        if (requiredCode != null && !await _authService.HoldsPermissionAsync(request.UserId, requiredCode))
            throw new BusinessRuleException(
                MessageCodes.DocumentAssigneeMissingPermission,
                $"User '{targetUser.FullName}' cannot be assigned as {request.AssignmentRole}: their role does not hold the {requiredCode} permission.",
                new Dictionary<string, string>
                {
                    ["fullName"] = targetUser.FullName,
                    ["assignmentRole"] = request.AssignmentRole.ToString(),
                    ["permissionCode"] = requiredCode
                });

        var existing = await _db.DocumentMasterAssignments
            .FirstOrDefaultAsync(a => a.DocumentMasterId == documentMasterId &&
                                      a.UserId == request.UserId &&
                                      a.AssignmentRole == request.AssignmentRole, cancellationToken: cancellationToken);

        var now = _time.GetUtcNow().UtcDateTime;
        if (existing != null)
        {
            if (!existing.IsActive)
            {
                existing.IsActive = true;
                existing.AssignedAt = now;
                existing.AssignedByUserId = userId;
            }
        }
        else
        {
            existing = new DocumentMasterAssignment
            {
                DocumentMasterId = documentMasterId,
                UserId = request.UserId,
                AssignmentRole = request.AssignmentRole,
                IsActive = true,
                AssignedAt = now,
                AssignedByUserId = userId
            };
            _db.DocumentMasterAssignments.Add(existing);
        }

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("AssignmentRole", null, request.AssignmentRole.ToString()),
            new("AssignedUserId", null, request.UserId.ToString()),
            new("AssignedUserName", null, targetUser.FullName)
        };

        await _auditEventService.RecordUserEventAsync(
            actionCode: "WorkflowAssignmentAdded",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentMasterAssignment),
            documentMasterId: documentMasterId,
            changes: changes,
            entityId: existing.Id.ToString(), cancellationToken: cancellationToken);

        return new DocumentMasterAssignmentDto(
            existing.Id,
            existing.DocumentMasterId,
            existing.UserId,
            targetUser.Username,
            targetUser.FullName,
            existing.AssignmentRole,
            existing.IsActive,
            existing.AssignedAt,
            existing.AssignedByUserId,
            (await _db.Users.FindAsync(new object[] { userId }, cancellationToken))?.FullName ?? "Unknown"
        );
    }

    public Task RemoveAssignmentAsync(int documentMasterId, int assignmentId, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => RemoveAssignmentCoreAsync(documentMasterId, assignmentId, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task RemoveAssignmentCoreAsync(int documentMasterId, int assignmentId, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterAsync(_db, documentMasterId, cancellationToken);

        var canManage = await _authService.CanEditDraftMetadataAsync(documentMasterId, userId);
        if (!canManage)
            throw new UnauthorizedAccessException("You do not have permission to manage assignments for this document.");

        var assignment = await _db.DocumentMasterAssignments
            .Include(a => a.User)
            .Include(a => a.DocumentMaster)
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.DocumentMasterId == documentMasterId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Assignment {assignmentId} not found on Document Master {documentMasterId}.");

        DocumentGuards.EnsureNotVoid(assignment.DocumentMaster.RecordStatus);

        assignment.IsActive = false;
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("IsActive", "true", "false"),
            new("AssignmentRole", assignment.AssignmentRole.ToString(), null),
            new("UserId", assignment.UserId.ToString(), null)
        };

        await _auditEventService.RecordUserEventAsync(
            actionCode: "WorkflowAssignmentRemoved",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentMasterAssignment),
            documentMasterId: documentMasterId,
            changes: changes,
            entityId: assignment.Id.ToString(), cancellationToken: cancellationToken);
    }

    // Effective section set = primary + extras (distinct). Every extra must exist, be
    // active and belong to the document's department (the primary is checked by the caller).
    private async Task<List<int>> ResolveSectionIdsAsync(int primaryId, List<int>? extraIds, DocumentDepartment dept)
    {
        var ids = new List<int> { primaryId };
        ids.AddRange((extraIds ?? new()).Where(i => i != primaryId).Distinct());
        var found = await _db.DocumentSections.Where(x => ids.Contains(x.Id)).ToListAsync();
        foreach (var id in ids.Skip(1))
        {
            var sec = found.FirstOrDefault(x => x.Id == id)
                ?? throw new BusinessRuleException(
                    MessageCodes.DocumentSectionNotFound,
                    $"Section {id} not found.",
                    new Dictionary<string, string> { ["sectionId"] = id.ToString(CultureInfo.InvariantCulture) });
            if (!sec.IsActive)
                throw new BusinessRuleException(
                    MessageCodes.DocumentSectionDeactivated,
                    $"Section '{sec.Name}' is deactivated.",
                    new Dictionary<string, string> { ["name"] = sec.Name });
            if (sec.DepartmentId != dept.Id)
                throw new BusinessRuleException(
                    MessageCodes.DocumentSectionWrongDepartment,
                    $"Section '{sec.Name}' does not belong to department '{dept.Name}'.",
                    new Dictionary<string, string> { ["sectionName"] = sec.Name, ["departmentName"] = dept.Name });
        }
        return ids;
    }

    internal static DocumentMasterDto MapToDto(DocumentMaster m)
    {
        var curRev = DocumentLifecycle.EffectiveOf(m.Revisions)
            ?? m.Revisions.OrderByDescending(r => r.RevisionSequence).FirstOrDefault();

        var (sectionIds, sectionNames) = DocumentDtoMapper.MapSections(m);
        return new DocumentMasterDto(
            m.Id,
            m.MicroLimsDocumentId,
            m.CompanyDocumentCode,
            m.Title,
            m.DocumentTypeId,
            m.DocumentType?.Name ?? "",
            m.DocumentType?.Code ?? "",
            m.DepartmentId,
            m.Department?.Name ?? "",
            m.SectionId,
            m.Section?.Name ?? "",
            m.DocumentOwnerUserId,
            DocumentDtoMapper.HolderName(m.DocumentOwnerUser),
            m.Confidentiality,
            m.Category,
            m.RecordOrigin,
            m.RecordStatus,
            m.CurrentEffectiveRevisionId,
            curRev?.RevisionNumber,
            m.CreatedAt,
            m.CreatedByUserId,
            m.CreatedByUser?.FullName ?? "",
            m.ModifiedAt,
            m.ModifiedByUserId,
            m.ModifiedByUser?.FullName,
            m.VoidedAt,
            m.VoidedByUserId,
            m.VoidedByUser?.FullName,
            m.VoidReason,
            m.Keywords.Select(k => k.Keyword).ToList(),
            // Current assignees. A deactivated user stays listed - hiding them would hide that the work is
            // orphaned - but without a name; the reassignment queue is where it gets handed over.
            m.Assignments.Where(a => a.IsActive).Select(DocumentDtoMapper.MapAssignment).ToList(),
            m.Revisions.OrderByDescending(r => r.RevisionSequence).Select(DocumentDtoMapper.MapRevision).ToList(),
            sectionIds,
            sectionNames
) {
            Version = m.Version,
            DerivedStatus = DocumentLifecycle.IsObsolete(m.Revisions.Select(r => (r.RevisionSequence, r.RevisionStatus)))
                ? DocumentLifecycle.ObsoleteStatus : null
        };
    }
}
