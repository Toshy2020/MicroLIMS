using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Helpers;
using MicroLIMS.API.Json;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// W5-3.7a Part A: server-side MaterialUseStatus, ExpiresSoon, IsLowStock, COA facts,
// actor names, GET by id scope, print includeHeld filter, required edit reason + audit trail,
// and exact agreement between UseStatus and ConsumeAsync.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-INV-004")]
[Trait("Requirement", "FS-INV-001")]
[Trait("Requirement", "FS-INV-004")]
[Trait("Requirement", "FS-INV-006")]
public class MaterialStockRulesPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset FixedNow = new(2026, 6, 15, 10, 0, 0, TimeSpan.Zero);

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed record World(
        int SectionAId,
        int SectionBId,
        int CreatorId,
        int ApproverId,
        int OtherSectionUserId,
        int CoaCategoryId,
        int CoaEntryId,
        int UntrackedCategoryId,
        int UntrackedEntryId,
        int PlainCategoryId,
        int PlainEntryId);

    private static MaterialService NewService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var tp = clock ?? new FixedClock(FixedNow);
        return new MaterialService(
            db,
            new UserSectionScopeService(db),
            new DatabaseSequenceHelper(db),
            tp,
            new LabClock(tp, TimeZoneInfo.Utc));
    }

    private static MaterialController NewController(MaterialService service, int userId, HttpRequest? request = null)
    {
        var httpContext = new DefaultHttpContext();
        if (request is not null)
        {
            foreach (var header in request.Headers)
                httpContext.Request.Headers[header.Key] = header.Value;
        }
        httpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, userId.ToString())
        ], "TestAuth"));
        return new MaterialController(service)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    private async Task<World> SeedWorldAsync()
    {
        await using var db = fixture.CreateDbContext();

        var dept = new DocumentDepartment { Name = TestData.Unique("Dept "), Code = TestData.Unique("DPT"), IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var secA = new DocumentSection { Name = TestData.Unique("Lab A "), Code = TestData.Unique("LA"), DepartmentId = dept.Id, IsActive = true };
        var secB = new DocumentSection { Name = TestData.Unique("Lab B "), Code = TestData.Unique("LB"), DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(secA, secB);

        var role = new Role { Name = TestData.Unique("Analyst "), Type = RoleType.Analyst, IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var creator = new User { Username = TestData.Unique("cr"), FullName = TestData.Unique("Creator "), RoleId = role.Id, IsActive = true };
        var approver = new User { Username = TestData.Unique("ap"), FullName = TestData.Unique("Approver "), RoleId = role.Id, IsActive = true };
        var otherUser = new User { Username = TestData.Unique("ot"), FullName = TestData.Unique("Other "), RoleId = role.Id, IsActive = true };
        db.Users.AddRange(creator, approver, otherUser);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = creator.Id, DepartmentId = dept.Id, SectionId = secA.Id },
            new UserOrgMembership { UserId = approver.Id, DepartmentId = dept.Id, SectionId = secA.Id },
            new UserOrgMembership { UserId = otherUser.Id, DepartmentId = dept.Id, SectionId = secB.Id });

        var coaCat = new MaterialCategory
        {
            Name = TestData.Unique("COA Cat "),
            CodePrefix = TestData.Unique(length: 5),
            DefaultUnit = MaterialUnit.Gram,
            CoaRequired = true,
            ExpiryRequired = true,
            QuantityTracked = true,
            IsActive = true
        };
        var untrackedCat = new MaterialCategory
        {
            Name = TestData.Unique("Untracked Cat "),
            CodePrefix = TestData.Unique(length: 5),
            DefaultUnit = MaterialUnit.Piece,
            CoaRequired = false,
            ExpiryRequired = false,
            QuantityTracked = false,
            IsActive = true
        };
        var plainCat = new MaterialCategory
        {
            Name = TestData.Unique("Plain Cat "),
            CodePrefix = TestData.Unique(length: 5),
            DefaultUnit = MaterialUnit.Gram,
            CoaRequired = false,
            ExpiryRequired = true,
            QuantityTracked = true,
            IsActive = true
        };
        db.MaterialCategories.AddRange(coaCat, untrackedCat, plainCat);
        await db.SaveChangesAsync();

        var coaEntry = new MaterialMasterEntry
        {
            SectionId = secA.Id,
            Code = TestData.Unique("CA-"),
            Name = TestData.Unique("COA Mat "),
            Category = MaterialMasterCategory.Other,
            MaterialCategoryId = coaCat.Id,
            BaseUnit = MaterialUnit.Gram,
            IsActive = true
        };
        var untrackedEntry = new MaterialMasterEntry
        {
            SectionId = secA.Id,
            Code = TestData.Unique("UT-"),
            Name = TestData.Unique("Untracked Mat "),
            Category = MaterialMasterCategory.Other,
            MaterialCategoryId = untrackedCat.Id,
            BaseUnit = MaterialUnit.Piece,
            IsActive = true
        };
        var plainEntry = new MaterialMasterEntry
        {
            SectionId = secA.Id,
            Code = TestData.Unique("PL-"),
            Name = TestData.Unique("Plain Mat "),
            Category = MaterialMasterCategory.Other,
            MaterialCategoryId = plainCat.Id,
            BaseUnit = MaterialUnit.Gram,
            IsActive = true
        };
        db.MaterialMasterEntries.AddRange(coaEntry, untrackedEntry, plainEntry);
        await db.SaveChangesAsync();

        return new World(
            secA.Id, secB.Id, creator.Id, approver.Id, otherUser.Id,
            coaCat.Id, coaEntry.Id, untrackedCat.Id, untrackedEntry.Id, plainCat.Id, plainEntry.Id);
    }

    private async Task<int> SeedLotAsync(
        int sectionId,
        int? masterEntryId,
        int createdByUserId,
        decimal remaining = 100m,
        decimal received = 100m,
        decimal? minimum = null,
        DateTime? expiry = null,
        ApprovalGateStatus? approvalStatus = null,
        int? approvedByUserId = null,
        DateTime? approvedAt = null,
        bool withCurrentCoa = false,
        MaterialDocumentStatus coaStatus = MaterialDocumentStatus.Current,
        MaterialType type = MaterialType.Other)
    {
        await using var db = fixture.CreateDbContext();
        var material = new Material
        {
            SectionId = sectionId,
            MaterialType = type,
            MaterialMasterEntryId = masterEntryId,
            MaterialName = TestData.Unique("Lot "),
            ManufacturerName = "Merck",
            BatchNumber = TestData.Unique("BATCH-"),
            StockId = TestData.Unique("STK-"),
            ReceivingDate = FixedNow.UtcDateTime.AddDays(-10),
            ExpiryDate = expiry,
            Location = "Shelf 1",
            QuantityReceived = received,
            QuantityRemaining = remaining,
            Unit = MaterialUnit.Gram,
            MinimumStockLevel = minimum,
            ApprovalStatus = approvalStatus,
            ApprovedByUserId = approvedByUserId,
            ApprovedAt = approvedAt,
            CreatedByUserId = createdByUserId,
            CreatedAt = FixedNow.UtcDateTime.AddDays(-10),
            LastModifiedByUserId = createdByUserId,
            LastModifiedAt = FixedNow.UtcDateTime.AddDays(-10)
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();

        if (withCurrentCoa)
        {
            db.MaterialDocuments.Add(new MaterialDocument
            {
                MaterialId = material.Id,
                DocumentType = MaterialDocumentType.COA,
                OriginalFileName = "coa.pdf",
                StorageKey = $"test/{TestData.Unique("K")}.pdf",
                FileExtension = ".pdf",
                ContentType = "application/pdf",
                FileSizeBytes = 10,
                ContentSha256 = "ABC123",
                UploadedByUserId = createdByUserId,
                UploadedAt = FixedNow.UtcDateTime.AddDays(-5),
                Status = coaStatus
            });
            await db.SaveChangesAsync();
        }

        return material.Id;
    }

    private static SaveMaterialRequest UpdateRequestFor(Material m, string? location = null, decimal? quantityReceived = null) => new(
        m.MaterialType,
        m.MaterialName,
        m.ManufacturerName,
        m.BatchNumber,
        m.ReceivingDate,
        m.ExpiryDate,
        m.Code,
        location ?? m.Location,
        quantityReceived ?? m.QuantityReceived,
        m.Unit,
        m.MinimumStockLevel,
        m.AtccNumber,
        m.OrganismId,
        m.MediaProductId,
        m.SectionId,
        m.Purity,
        m.CustomType,
        m.MaterialMasterEntryId,
        m.MoisturePercent,
        m.StorageCondition,
        m.ReferenceOrganismId);

    [PostgresFact]
    public Task UseStatus_AgreesWith_ConsumeAsync() => PostgresCases.RunAsync(
        new (MaterialUseStatus targetStatus, bool shouldConsume)[]
        {
            (MaterialUseStatus.ReadyToUse, true),
            (MaterialUseStatus.Low, true),
            (MaterialUseStatus.WaitingForRelease, false),
            (MaterialUseStatus.CertificateMissing, false),
            (MaterialUseStatus.Expired, false),
            (MaterialUseStatus.UsedUp, false),
            (MaterialUseStatus.Rejected, false),
        },
        c => UseStatus_AgreesWith_ConsumeAsyncCase(c.targetStatus, c.shouldConsume));

    private async Task UseStatus_AgreesWith_ConsumeAsyncCase(MaterialUseStatus targetStatus, bool shouldConsume)
    {
        var w = await SeedWorldAsync();
        var today = FixedNow.UtcDateTime.Date;

        var lotId = targetStatus switch
        {
            MaterialUseStatus.ReadyToUse => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, minimum: 10m, expiry: today.AddDays(60), withCurrentCoa: true),
            MaterialUseStatus.Low => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 10m, minimum: 10m, expiry: today.AddDays(60), withCurrentCoa: true),
            MaterialUseStatus.WaitingForRelease => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), approvalStatus: ApprovalGateStatus.PendingReview, withCurrentCoa: true),
            MaterialUseStatus.CertificateMissing => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), withCurrentCoa: false),
            MaterialUseStatus.Expired => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(-1), withCurrentCoa: true),
            MaterialUseStatus.UsedUp => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 0m, expiry: today.AddDays(60), withCurrentCoa: true),
            MaterialUseStatus.Rejected => await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), approvalStatus: ApprovalGateStatus.Rejected, withCurrentCoa: true),
            _ => throw new ArgumentOutOfRangeException(nameof(targetStatus))
        };

        await using (var readDb = fixture.CreateDbContext())
        {
            var dto = await NewService(readDb).GetByIdAsync(lotId, w.CreatorId);
            Assert.NotNull(dto);
            Assert.Equal(targetStatus, dto.UseStatus);

            var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            ApiJsonOptions.Configure(options);
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(dto, options));
            Assert.Equal(targetStatus.ToString(), json.RootElement.GetProperty("useStatus").GetString());
        }

        await using var actDb = fixture.CreateDbContext();
        var service = NewService(actDb);
        if (shouldConsume)
        {
            var consumed = await service.ConsumeAsync(lotId, null, 0.01m, w.CreatorId);
            Assert.Equal(lotId, consumed.Id);
        }
        else
        {
            await Assert.ThrowsAsync<BusinessRuleException>(() => service.ConsumeAsync(lotId, null, 0.01m, w.CreatorId));
        }
    }

    [PostgresFact]
    public async Task UntrackedCategory_WithZeroRemaining_IsReadyToUse_AndConsumeSucceeds()
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.UntrackedEntryId, w.CreatorId, remaining: 0m, received: 0m, minimum: 5m, expiry: null);

        await using (var readDb = fixture.CreateDbContext())
        {
            var dto = await NewService(readDb).GetByIdAsync(lotId, w.CreatorId);
            Assert.NotNull(dto);
            Assert.Equal(MaterialUseStatus.ReadyToUse, dto.UseStatus);
            Assert.False(dto.IsLowStock);
            Assert.False(dto.CoaRequired);
            Assert.Equal(StockStatus.Depleted, dto.Status); // existing Status keeps its value
        }

        await using var actDb = fixture.CreateDbContext();
        var consumed = await NewService(actDb).ConsumeAsync(lotId, null, 10m, w.CreatorId);
        Assert.Equal(0m, consumed.QuantityRemaining);
    }

    [PostgresFact]
    public async Task CoaFacts_ExpiresSoon_LowStock_AndActorNames_ArePopulatedInOneListCall()
    {
        var w = await SeedWorldAsync();
        var today = FixedNow.UtcDateTime.Date;

        var readyId = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, minimum: 10m, expiry: today.AddDays(30),
            approvalStatus: ApprovalGateStatus.Approved, approvedByUserId: w.ApproverId, approvedAt: FixedNow.UtcDateTime.AddDays(-2), withCurrentCoa: true);
        var supersededOnlyId = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(31),
            withCurrentCoa: true, coaStatus: MaterialDocumentStatus.Superseded);
        var expiredId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(-1));
        var expiresTodayId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 5m, minimum: 5m, expiry: today);
        var noExpiryId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: null);

        string creatorName;
        string approverName;
        await using (var nameDb = fixture.CreateDbContext())
        {
            creatorName = await nameDb.Users.AsNoTracking().Where(u => u.Id == w.CreatorId).Select(u => u.FullName).SingleAsync();
            approverName = await nameDb.Users.AsNoTracking().Where(u => u.Id == w.ApproverId).Select(u => u.FullName).SingleAsync();
        }

        await using var readDb = fixture.CreateDbContext();
        var list = (await NewService(readDb).GetAllAsync(w.CreatorId))
            .Where(m => new[] { readyId, supersededOnlyId, expiredId, expiresTodayId, noExpiryId }.Contains(m.Id))
            .ToDictionary(m => m.Id);

        Assert.Equal(MaterialUseStatus.ReadyToUse, list[readyId].UseStatus);
        Assert.True(list[readyId].ExpiresSoon);
        Assert.False(list[readyId].IsLowStock);
        Assert.True(list[readyId].CoaRequired);
        Assert.True(list[readyId].HasCurrentCoa);
        Assert.Equal(creatorName, list[readyId].CreatedByName);
        Assert.Equal(approverName, list[readyId].ApprovedByName);

        Assert.Equal(MaterialUseStatus.CertificateMissing, list[supersededOnlyId].UseStatus);
        Assert.False(list[supersededOnlyId].ExpiresSoon);
        Assert.True(list[supersededOnlyId].CoaRequired);
        Assert.False(list[supersededOnlyId].HasCurrentCoa);

        Assert.Equal(MaterialUseStatus.Expired, list[expiredId].UseStatus);
        Assert.False(list[expiredId].ExpiresSoon); // expired is never "soon"
        Assert.False(list[expiredId].CoaRequired);

        Assert.Equal(MaterialUseStatus.Low, list[expiresTodayId].UseStatus);
        Assert.True(list[expiresTodayId].ExpiresSoon);
        Assert.True(list[expiresTodayId].IsLowStock);

        Assert.Equal(MaterialUseStatus.ReadyToUse, list[noExpiryId].UseStatus);
        Assert.False(list[noExpiryId].ExpiresSoon);
    }

    [PostgresFact]
    public async Task Print_FiltersHeldLots_AndAlwaysExcludesExpiredAndUsedUp()
    {
        var w = await SeedWorldAsync();
        var today = FixedNow.UtcDateTime.Date;

        var readyId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60));
        var lowId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 5m, minimum: 10m, expiry: today.AddDays(60));
        var waitingId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), approvalStatus: ApprovalGateStatus.PendingReview);
        var rejectedId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), approvalStatus: ApprovalGateStatus.Rejected);
        var missingCoaId = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(60), withCurrentCoa: false);
        var expiredId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 50m, expiry: today.AddDays(-1));
        var usedUpId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, remaining: 0m, expiry: today.AddDays(60));
        var allIds = new[] { readyId, lowId, waitingId, rejectedId, missingCoaId, expiredId, usedUpId };

        await using var readDb = fixture.CreateDbContext();
        var service = NewService(readDb);

        var defaultPrint = (await service.GetForPrintAsync(w.CreatorId)).Where(m => allIds.Contains(m.Id)).ToList();
        Assert.Equal(new[] { lowId, readyId }.OrderBy(x => x), defaultPrint.Select(m => m.Id).OrderBy(x => x));

        var heldPrint = (await service.GetForPrintAsync(w.CreatorId, includeHeld: true)).Where(m => allIds.Contains(m.Id)).ToList();
        Assert.Equal(
            new[] { readyId, lowId, waitingId, rejectedId, missingCoaId }.OrderBy(x => x),
            heldPrint.Select(m => m.Id).OrderBy(x => x));
        Assert.DoesNotContain(heldPrint, m => m.Id == expiredId || m.Id == usedUpId);
        Assert.Equal(MaterialUseStatus.WaitingForRelease, heldPrint.Single(m => m.Id == waitingId).UseStatus);
        Assert.Equal(MaterialUseStatus.Rejected, heldPrint.Single(m => m.Id == rejectedId).UseStatus);
        Assert.Equal(MaterialUseStatus.CertificateMissing, heldPrint.Single(m => m.Id == missingCoaId).UseStatus);
    }

    [PostgresFact]
    public async Task GetById_EnforcesSectionScope_AndReturns404WhenMissing()
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, expiry: FixedNow.UtcDateTime.Date.AddDays(30));

        await using (var okDb = fixture.CreateDbContext())
        {
            var controller = NewController(NewService(okDb), w.CreatorId);
            var ok = Assert.IsType<OkObjectResult>(await controller.GetById(lotId));
            var payload = Assert.IsType<ApiResponse<object>>(ok.Value);
            var dto = Assert.IsType<MaterialResponse>(payload.Data);
            Assert.Equal(lotId, dto.Id);
        }

        await using (var missingDb = fixture.CreateDbContext())
        {
            var controller = NewController(NewService(missingDb), w.CreatorId);
            var notFound = Assert.IsType<NotFoundObjectResult>(await controller.GetById(int.MaxValue));
            Assert.Equal(StatusCodes.Status404NotFound, notFound.StatusCode);
        }

        await using (var deniedDb = fixture.CreateDbContext())
        {
            var controller = NewController(NewService(deniedDb), w.OtherSectionUserId);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => controller.GetById(lotId));
        }
    }

    [PostgresFact]
    public async Task Update_ValidEdit_WritesTrimmedReasonAudit_AndKeepsReleasedState()
    {
        var w = await SeedWorldAsync();
        var approvedAt = FixedNow.UtcDateTime.AddDays(-1);
        var lotId = await SeedLotAsync(
            w.SectionAId, w.PlainEntryId, w.CreatorId,
            expiry: FixedNow.UtcDateTime.Date.AddDays(90),
            approvalStatus: ApprovalGateStatus.Approved,
            approvedByUserId: w.ApproverId,
            approvedAt: approvedAt);

        Material seeded;
        await using (var readDb = fixture.CreateDbContext())
            seeded = await readDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);

        var httpRequest = new DefaultHttpContext().Request;
        httpRequest.Headers[ChangeReasonHeader.HeaderName] = Uri.EscapeDataString("  Shelf relabeling correction  ");

        await using (var actDb = fixture.CreateDbContext())
        {
            actDb.ExpectedVersion = seeded.Version;
            var controller = NewController(NewService(actDb), w.CreatorId, httpRequest);
            var req = new SaveMaterialHttpRequest(
                seeded.MaterialType, seeded.MaterialName, seeded.ManufacturerName, seeded.BatchNumber,
                seeded.ReceivingDate, seeded.ExpiryDate, seeded.Code, "Fridge B",
                seeded.QuantityReceived, seeded.Unit, seeded.MinimumStockLevel, seeded.AtccNumber, seeded.OrganismId,
                seeded.MediaProductId, seeded.SectionId, seeded.Purity, seeded.CustomType,
                seeded.MaterialMasterEntryId, seeded.MoisturePercent, seeded.StorageCondition, seeded.ReferenceOrganismId);
            Assert.IsType<OkObjectResult>(await controller.Update(lotId, req));
        }

        await using var assertDb = fixture.CreateDbContext();
        var updated = await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
        Assert.Equal("Fridge B", updated.Location);
        Assert.Equal(ApprovalGateStatus.Approved, updated.ApprovalStatus);
        Assert.Equal(w.ApproverId, updated.ApprovedByUserId);
        Assert.Equal(approvedAt, updated.ApprovedAt);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Material) && a.EntityId == lotId.ToString() && a.Action == "Update")
            .OrderByDescending(a => a.Id)
            .FirstAsync();
        Assert.Equal(w.CreatorId, audit.UserId);
        Assert.Equal("Shelf relabeling correction", audit.Reason);
        Assert.Contains("Shelf 1", audit.PreviousValue);
        Assert.Contains("Fridge B", audit.NewValue);
    }

    [PostgresFact]
    public Task Update_MissingOrBlankReason_RefusesWithFieldError_AndWritesNothing() => PostgresCases.RunAsync(
        new string?[] { null, "", "   \t  " },
        Update_MissingOrBlankReason_RefusesWithFieldError_AndWritesNothingCase);

    private async Task Update_MissingOrBlankReason_RefusesWithFieldError_AndWritesNothingCase(string? reason)
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, expiry: FixedNow.UtcDateTime.Date.AddDays(90));

        Material seeded;
        int auditCountBefore;
        await using (var readDb = fixture.CreateDbContext())
        {
            seeded = await readDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
            auditCountBefore = await readDb.AuditLogs.AsNoTracking()
                .CountAsync(a => a.EntityName == nameof(Material) && a.EntityId == lotId.ToString());
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            actDb.ExpectedVersion = seeded.Version;
            var ex = await Assert.ThrowsAsync<FieldValidationException>(() =>
                NewService(actDb).UpdateAsync(lotId, UpdateRequestFor(seeded, location: "Shelf Z"), w.CreatorId, reason));
            Assert.Equal(MessageCodes.MaterialChangeReasonRequired, ex.Code);
            var err = Assert.Single(ex.FieldErrors);
            Assert.Equal(ChangeReasonGuard.FieldName, err.Field);
        }

        await using var assertDb = fixture.CreateDbContext();
        var persisted = await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
        Assert.Equal("Shelf 1", persisted.Location);
        var auditCountAfter = await assertDb.AuditLogs.AsNoTracking()
            .CountAsync(a => a.EntityName == nameof(Material) && a.EntityId == lotId.ToString());
        Assert.Equal(auditCountBefore, auditCountAfter);
    }

    // A working standard is received at its approval time; the edit form sends calendar days.
    [PostgresFact]
    public Task Update_ChangesAStoredDate_OnlyWhenTheCalendarDayChanges() => PostgresCases.RunAsync(
        new int[] { 0, 1 },
        Update_ChangesAStoredDate_OnlyWhenTheCalendarDayChangesCase);

    private async Task Update_ChangesAStoredDate_OnlyWhenTheCalendarDayChangesCase(int daysLater)
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, expiry: FixedNow.UtcDateTime.Date.AddDays(90));
        var received = FixedNow.UtcDateTime.Date.AddDays(-3).AddHours(14).AddMinutes(25);
        var expires = FixedNow.UtcDateTime.Date.AddDays(90).AddHours(9);
        Material seeded;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            await arrangeDb.Materials.Where(m => m.Id == lotId).ExecuteUpdateAsync(u => u
                .SetProperty(m => m.ReceivingDate, received).SetProperty(m => m.ExpiryDate, expires));
            seeded = await arrangeDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            actDb.ExpectedVersion = seeded.Version;
            var request = UpdateRequestFor(seeded, location: "Fridge B") with
            {
                ReceivingDate = received.Date.AddDays(daysLater), ExpiryDate = expires.Date.AddDays(daysLater)
            };
            await NewService(actDb).UpdateAsync(lotId, request, w.CreatorId, "Moved to the fridge");
        }

        await using var assertDb = fixture.CreateDbContext();
        var updated = await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
        Assert.Equal("Fridge B", updated.Location);
        Assert.Equal(daysLater == 0 ? received : received.Date.AddDays(1), updated.ReceivingDate);
        Assert.Equal(daysLater == 0 ? expires : expires.Date.AddDays(1), updated.ExpiryDate);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .Where(x => x.EntityName == nameof(Material) && x.EntityId == lotId.ToString() && x.Action == "Update")
            .OrderByDescending(x => x.Id).FirstAsync();
        Assert.Equal(w.CreatorId, audit.UserId);
        Assert.Equal("Moved to the fridge", audit.Reason);
        // The entry holds the whole record before and after: an untouched date reads the same in both.
        using var before = System.Text.Json.JsonDocument.Parse(audit.PreviousValue!);
        using var after = System.Text.Json.JsonDocument.Parse(audit.NewValue!);
        foreach (var field in new[] { nameof(Material.ReceivingDate), nameof(Material.ExpiryDate) })
            Assert.Equal(daysLater == 0, before.RootElement.GetProperty(field).GetRawText() == after.RootElement.GetProperty(field).GetRawText());
    }

    [PostgresFact]
    public async Task Update_CheckOrder_AccessThenVersionThenReason()
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId, expiry: FixedNow.UtcDateTime.Date.AddDays(90));

        Material seeded;
        await using (var readDb = fixture.CreateDbContext())
            seeded = await readDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);

        // 1. Out-of-scope user with stale version AND missing reason -> UnauthorizedAccessException wins.
        await using (var db1 = fixture.CreateDbContext())
        {
            db1.ExpectedVersion = seeded.Version + 99;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                NewService(db1).UpdateAsync(lotId, UpdateRequestFor(seeded), w.OtherSectionUserId, null));
        }

        // 2. Authorized user with stale version AND missing reason -> DbUpdateConcurrencyException wins.
        await using (var db2 = fixture.CreateDbContext())
        {
            db2.ExpectedVersion = seeded.Version + 99;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewService(db2).UpdateAsync(lotId, UpdateRequestFor(seeded), w.CreatorId, null));
        }

        // 3. Authorized user with current version and no-op payload, missing reason -> FieldValidationException wins.
        await using (var db3 = fixture.CreateDbContext())
        {
            db3.ExpectedVersion = seeded.Version;
            var ex = await Assert.ThrowsAsync<FieldValidationException>(() =>
                NewService(db3).UpdateAsync(lotId, UpdateRequestFor(seeded), w.CreatorId, null));
            Assert.Equal(MessageCodes.MaterialChangeReasonRequired, ex.Code);
        }
    }

    [PostgresFact]
    public Task LotWithoutCategory_CertificateRule_AgreesWithConsume() => PostgresCases.RunAsync(
        new (MaterialType type, bool withCoa, MaterialUseStatus expected)[]
        {
            (MaterialType.Supplement, false, MaterialUseStatus.CertificateMissing),
            (MaterialType.Supplement, true, MaterialUseStatus.ReadyToUse),
            (MaterialType.DehydratedMedia, false, MaterialUseStatus.CertificateMissing),
        },
        c => LotWithoutCategory_CertificateRule_AgreesWithConsumeCase(c.type, c.withCoa, c.expected));

    private async Task LotWithoutCategory_CertificateRule_AgreesWithConsumeCase(MaterialType type, bool withCoa, MaterialUseStatus expected)
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, null, w.CreatorId, expiry: FixedNow.UtcDateTime.Date.AddDays(60),
            withCurrentCoa: withCoa, type: type);

        await using (var readDb = fixture.CreateDbContext())
        {
            var dto = await NewService(readDb).GetByIdAsync(lotId, w.CreatorId);
            Assert.Equal(expected, dto!.UseStatus);
            Assert.True(dto.CoaRequired);
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            var service = NewService(actDb);
            if (withCoa)
                Assert.Equal(lotId, (await service.ConsumeAsync(lotId, null, 1m, w.CreatorId)).Id);
            else
                await Assert.ThrowsAsync<BusinessRuleException>(() => service.ConsumeAsync(lotId, null, 1m, w.CreatorId));
        }
    }

    [PostgresFact]
    public async Task DecisionCommentAndCurrentCertificate_AreEachLotsOwn()
    {
        const string password = "Release-test-pw1";
        var w = await SeedWorldAsync();
        var expiry = FixedNow.UtcDateTime.Date.AddDays(60);
        var released = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, expiry: expiry, approvalStatus: ApprovalGateStatus.PendingReview, withCurrentCoa: true);
        var rejected = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, expiry: expiry, approvalStatus: ApprovalGateStatus.PendingReview,
            withCurrentCoa: true, coaStatus: MaterialDocumentStatus.Superseded);
        var waiting = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId, expiry: expiry, approvalStatus: ApprovalGateStatus.PendingReview);
        await using (var db = fixture.CreateDbContext())
        {
            (await db.Users.SingleAsync(u => u.Id == w.ApproverId)).PasswordHash = BCrypt.Net.BCrypt.HashPassword(password, 4);
            await db.SaveChangesAsync();
        }
        await using (var db = fixture.CreateDbContext())
            await TestServiceFactory.MaterialRelease(db).DecideAsync(released, w.ApproverId, password, true, "Matches the order", null);
        await using (var db = fixture.CreateDbContext())
            await TestServiceFactory.MaterialRelease(db).DecideAsync(rejected, w.ApproverId, password, false, "Seal was broken", null);

        await using var readDb = fixture.CreateDbContext();
        var list = (await NewService(readDb).GetAllAsync(w.CreatorId)).ToDictionary(m => m.Id);
        var currentDocument = await readDb.MaterialDocuments.AsNoTracking()
            .Where(d => d.MaterialId == released && d.Status == MaterialDocumentStatus.Current).Select(d => d.Id).SingleAsync();

        Assert.Equal("Matches the order", list[released].DecisionComment);
        Assert.Equal("Seal was broken", list[rejected].DecisionComment);
        Assert.Null(list[waiting].DecisionComment);
        Assert.Equal(currentDocument, list[released].CurrentCoaDocumentId);
        Assert.Null(list[rejected].CurrentCoaDocumentId);
        Assert.Null(list[waiting].CurrentCoaDocumentId);
        Assert.Equal("Seal was broken", (await NewService(readDb).GetByIdAsync(rejected, w.CreatorId))!.DecisionComment);
    }

    [PostgresFact]
    public async Task Release_WithStaleIfMatch_IsRefused_AndNothingIsWritten()
    {
        const string password = "Release-test-pw1";
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.PlainEntryId, w.CreatorId,
            expiry: FixedNow.UtcDateTime.Date.AddDays(60), approvalStatus: ApprovalGateStatus.PendingReview);
        await using (var db = fixture.CreateDbContext())
        {
            (await db.Users.SingleAsync(u => u.Id == w.ApproverId)).PasswordHash = BCrypt.Net.BCrypt.HashPassword(password, 4);
            await db.SaveChangesAsync();
        }

        uint shown;
        await using (var db = fixture.CreateDbContext())
            shown = (await db.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId)).Version;
        // Someone changes the lot after the signer's window was filled.
        await using (var db = fixture.CreateDbContext())
        {
            (await db.Materials.SingleAsync(m => m.Id == lotId)).ManufacturerName = "Changed after it was shown";
            await db.SaveChangesAsync();
        }

        int auditBefore;
        await using (var db = fixture.CreateDbContext())
            auditBefore = await db.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == nameof(Material) && a.EntityId == lotId.ToString());

        var request = new DefaultHttpContext().Request;
        request.Headers.IfMatch = $"\"{shown}\"";
        await using (var actDb = fixture.CreateDbContext())
        {
            actDb.ExpectedVersion = MicroLIMS.API.Middleware.RecordVersionMiddleware.ParseExpectedVersion(request);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                TestServiceFactory.MaterialRelease(actDb).DecideAsync(lotId, w.ApproverId, password, true, null, null));
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            var lot = await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId);
            Assert.Equal(ApprovalGateStatus.PendingReview, lot.ApprovalStatus);
            Assert.Null(lot.ApprovedByUserId);
            Assert.False(await assertDb.ElectronicSignatures.AsNoTracking().AnyAsync(e => e.UserId == w.ApproverId));
            Assert.False(await assertDb.ReviewWorkflowEvents.AsNoTracking().AnyAsync(e => e.PerformedByUserId == w.ApproverId));
            Assert.Equal(auditBefore, await assertDb.AuditLogs.AsNoTracking()
                .CountAsync(a => a.EntityName == nameof(Material) && a.EntityId == lotId.ToString()));
        }

        // The same signature on the lot as read again goes through, so the refusal above was the version.
        await using (var db = fixture.CreateDbContext())
            shown = (await db.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId)).Version;
        await using (var actDb = fixture.CreateDbContext())
        {
            actDb.ExpectedVersion = shown;
            await TestServiceFactory.MaterialRelease(actDb).DecideAsync(lotId, w.ApproverId, password, true, null, null);
        }
        await using var after = fixture.CreateDbContext();
        Assert.Equal(ApprovalGateStatus.Approved, (await after.Materials.AsNoTracking().SingleAsync(m => m.Id == lotId)).ApprovalStatus);
    }

    [PostgresFact]
    public Task AuditTraceability_ShowsTheLotsUseStatus() => PostgresCases.RunAsync(
        new (ApprovalGateStatus approval, string expected)[]
        {
            (ApprovalGateStatus.Rejected, "Rejected"),
            (ApprovalGateStatus.PendingReview, "WaitingForRelease"),
            (ApprovalGateStatus.Approved, "CertificateMissing"),
        },
        c => AuditTraceability_ShowsTheLotsUseStatusCase(c.approval, c.expected));

    private async Task AuditTraceability_ShowsTheLotsUseStatusCase(ApprovalGateStatus approval, string expected)
    {
        var w = await SeedWorldAsync();
        var lotId = await SeedLotAsync(w.SectionAId, w.CoaEntryId, w.CreatorId,
            expiry: FixedNow.UtcDateTime.Date.AddDays(60), approvalStatus: approval);
        int mediaId;
        await using (var db = fixture.CreateDbContext())
        {
            var media = new Media
            {
                MaterialId = lotId,
                LotNumber = TestData.Unique("MED-"),
                PreparedAt = FixedNow.UtcDateTime.AddDays(-1),
                ExpiryDate = FixedNow.UtcDateTime.AddDays(20),
                PreparedByUserId = w.CreatorId
            };
            db.Media.Add(media);
            await db.SaveChangesAsync();
            mediaId = media.Id;
        }

        await using var readDb = fixture.CreateDbContext();
        var trace = new AuditTraceabilityService(readDb, new FixedClock(FixedNow));
        var lotChain = await trace.GetTraceabilityForEntityAsync(nameof(Material), lotId.ToString());
        Assert.Equal(expected, lotChain!.Nodes.Single(n => n.NodeType == "Material").Status);
        var mediaChain = await trace.GetTraceabilityForEntityAsync(nameof(Media), mediaId.ToString());
        Assert.Equal(expected, mediaChain!.Nodes.Single(n => n.NodeType == "Material").Status);
    }

    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, true)]
    [InlineData(1, true)]
    [InlineData(30, true)]
    [InlineData(31, false)]
    [InlineData(60, false)]
    [InlineData(61, false)]
    public void DaysToExpiry_CountsCalendarDays_OnTheSameBasisAsStatus(int offset, bool soon)
    {
        // Late in the day with an expiry at midnight: the hours must not shorten the count.
        var now = new DateTime(2026, 6, 15, 23, 30, 0, DateTimeKind.Utc);
        var lot = new Material { QuantityRemaining = 1m, ExpiryDate = now.Date.AddDays(offset) };

        var response = MaterialResponse.From(lot, now);

        Assert.Equal(offset, response.DaysToExpiry);
        Assert.Equal(soon, response.ExpiresSoon);
        Assert.Equal(offset < 0 ? StockStatus.Expired : StockStatus.InStock, response.Status);
    }

    [Fact]
    public void DaysToExpiry_IsNullWithoutExpiry() =>
        Assert.Null(MaterialResponse.From(new Material { QuantityRemaining = 1m }, FixedNow.UtcDateTime).DaysToExpiry);

    // A lot nested in a cryovial or media record is mapped without its category and
    // certificate: the response must say "not known", never "certificate missing".
    [Fact]
    public void NestedLot_WithoutLoadedFacts_ClaimsNoUseStatus()
    {
        var lot = new Material { MaterialType = MaterialType.LyophilizedMicroorganism, QuantityRemaining = 5m, ExpiryDate = FixedNow.UtcDateTime.AddDays(60) };

        var nested = MicroLIMS.Application.DTOs.Responses.CryovialResponse.From(new Cryovial { Material = lot }, FixedNow.UtcDateTime).Material!;

        Assert.Null(nested.UseStatus);
        Assert.Null(nested.IsLowStock);
        Assert.Null(nested.CoaRequired);
        Assert.Null(nested.HasCurrentCoa);
        Assert.Equal(StockStatus.InStock, nested.Status);
    }

    [Fact]
    public void UseStatusAt_RespectsExactPrecedence()
    {
        var now = FixedNow.UtcDateTime;
        var expired = now.Date.AddDays(-1);
        var valid = now.Date.AddDays(60);

        Material Lot(ApprovalGateStatus? approval, DateTime? expiry, decimal remaining, decimal? min = 10m) => new()
        {
            ApprovalStatus = approval,
            ExpiryDate = expiry,
            QuantityRemaining = remaining,
            MinimumStockLevel = min
        };

        Assert.Equal(MaterialUseStatus.Rejected, Lot(ApprovalGateStatus.Rejected, expired, 0m).UseStatusAt(now, true, false, true));
        Assert.Equal(MaterialUseStatus.Expired, Lot(ApprovalGateStatus.PendingReview, expired, 0m).UseStatusAt(now, true, false, true));
        Assert.Equal(MaterialUseStatus.UsedUp, Lot(ApprovalGateStatus.PendingReview, valid, 0m).UseStatusAt(now, true, false, true));
        Assert.Equal(MaterialUseStatus.WaitingForRelease, Lot(ApprovalGateStatus.PendingReview, valid, 0m).UseStatusAt(now, true, false, false));
        Assert.Equal(MaterialUseStatus.WaitingForRelease, Lot(ApprovalGateStatus.PendingReview, valid, 5m).UseStatusAt(now, true, false, true));
        Assert.Equal(MaterialUseStatus.CertificateMissing, Lot(ApprovalGateStatus.Approved, valid, 5m).UseStatusAt(now, true, false, true));
        Assert.Equal(MaterialUseStatus.Low, Lot(ApprovalGateStatus.Approved, valid, 5m).UseStatusAt(now, true, true, true));
        Assert.Equal(MaterialUseStatus.ReadyToUse, Lot(ApprovalGateStatus.Approved, valid, 5m, min: 0m).UseStatusAt(now, true, true, true));
        Assert.Equal(MaterialUseStatus.ReadyToUse, Lot(ApprovalGateStatus.Approved, valid, 50m, min: 10m).UseStatusAt(now, true, true, true));
    }
}
