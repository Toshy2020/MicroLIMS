using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;

namespace MicroLIMS.Tests.IntegrationTests;

// Two laboratories, each with a section head, and builders for what an instrument can hold. Every value is unique
// per world: the database is shared.
internal sealed class EquipmentPostgresWorld
{
    public const string Password = "Password123!";

    // 01:30 on 16 December in the laboratory (UTC+2), still 15 December in UTC.
    public static readonly DateTimeOffset Now = new(2026, 12, 15, 23, 30, 0, TimeSpan.Zero);
    public static readonly DateOnly LabToday = new(2026, 12, 16);

    private readonly PostgresTestFixture _fixture;
    public string Tag { get; } = TestData.Unique("E", 6);
    public FixedTimeProvider Time { get; } = new(Now);
    public int LabA { get; private set; }
    public int LabB { get; private set; }
    public User HeadA { get; private set; } = null!;
    public User HeadB { get; private set; } = null!;
    public int MediaLotId { get; private set; }
    public string MediaLot { get; private set; } = null!;
    public int VialMaterialId { get; private set; }
    public int OrganismId { get; private set; }

    private EquipmentPostgresWorld(PostgresTestFixture fixture) => _fixture = fixture;

    public MicroLimsDbContext Db(int? userId = null)
    {
        var db = _fixture.CreateDbContext(Time);
        db.CurrentUserId = userId ?? HeadA?.Id ?? _fixture.SeededUserId;
        return db;
    }

    public static async Task<EquipmentPostgresWorld> CreateAsync(PostgresTestFixture fixture)
    {
        var w = new EquipmentPostgresWorld(fixture);
        await using var db = w.Db();
        var dept = new DocumentDepartment { Name = $"Dept {w.Tag}", Code = $"D{w.Tag}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();
        var a = new DocumentSection { Name = $"Lab A {w.Tag}", Code = $"A{w.Tag}", DepartmentId = dept.Id, IsActive = true };
        var b = new DocumentSection { Name = $"Lab B {w.Tag}", Code = $"B{w.Tag}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(a, b);
        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.SectionHead);
        w.HeadA = new User { Username = $"heada_{w.Tag}", FullName = $"Head A {w.Tag}", RoleId = role.Id, IsActive = true, PasswordHash = TestPasswords.Hash(Password) };
        w.HeadB = new User { Username = $"headb_{w.Tag}", FullName = $"Head B {w.Tag}", RoleId = role.Id, IsActive = true, PasswordHash = TestPasswords.Hash(Password) };
        db.Users.AddRange(w.HeadA, w.HeadB);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = w.HeadA.Id, DepartmentId = dept.Id, SectionId = a.Id },
            new UserOrgMembership { UserId = w.HeadB.Id, DepartmentId = dept.Id, SectionId = b.Id });
        w.LabA = a.Id;
        w.LabB = b.Id;

        var powder = new Material { SectionId = a.Id, MaterialName = $"Agar {w.Tag}", Code = $"AG{w.Tag}", StockId = $"SA{w.Tag}", BatchNumber = $"BA{w.Tag}", CreatedByUserId = w.HeadA.Id };
        var strain = new Material { SectionId = a.Id, MaterialName = $"Strain {w.Tag}", Code = $"ST{w.Tag}", StockId = $"SS{w.Tag}", BatchNumber = $"BS{w.Tag}", CreatedByUserId = w.HeadA.Id };
        var organism = new Organism { ScientificName = $"Organism {w.Tag}", AtccNumber = $"R{w.Tag}" };
        db.Materials.AddRange(powder, strain);
        db.Organisms.Add(organism);
        await db.SaveChangesAsync();
        w.MediaLot = $"LOT-{w.Tag}";
        var media = new Media
        {
            MaterialId = powder.Id, LotNumber = w.MediaLot, ManufacturerLot = "M1", ManufacturerName = "Maker", TotalVolume = "500 ml",
            AutoclaveProgram = "P1", LoadType = "agar", PreparedAt = Now.UtcDateTime.AddDays(-3), ExpiryDate = Now.UtcDateTime.AddDays(30),
            PreparedByUserId = w.HeadA.Id, Status = MediaStatus.Active
        };
        db.Media.Add(media);
        await db.SaveChangesAsync();
        (w.MediaLotId, w.VialMaterialId, w.OrganismId) = (media.Id, strain.Id, organism.Id);
        return w;
    }

    public async Task<EquipmentInventory> InstrumentAsync(
        string code, string type = "Incubator", int? sectionId = null, bool noSection = false,
        EquipmentOperationalStatus status = EquipmentOperationalStatus.InService, DateOnly? due = null, DateOnly? autoOut = null,
        string? serial = null, int? intervalMonths = null)
    {
        await using var db = Db();
        var e = new EquipmentInventory
        {
            Code = $"{code}-{Tag}", InstrumentType = type, ManufacturerName = "Binder", Location = "Room 1", SerialNumber = serial,
            Status = status, SectionId = noSection ? null : sectionId ?? LabA, AutoOutOfServiceSince = autoOut,
            CalibrationDueDate = due?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
            CalibrationIntervalValue = intervalMonths, CalibrationIntervalUnit = intervalMonths is null ? null : IntervalUnit.Months,
            CreatedByUserId = HeadA.Id, CreatedAt = Now.UtcDateTime, LastModifiedByUserId = HeadA.Id, LastModifiedAt = Now.UtcDateTime
        };
        db.EquipmentInventories.Add(e);
        await db.SaveChangesAsync();
        return e;
    }

    public async Task<Equipment> ConfiguredAsync(string code, int? linkedTo = null, EquipmentType type = EquipmentType.Incubator, decimal? setPoint = null, int? sectionId = null, DateOnly? due = null)
    {
        await using var db = Db();
        var e = new Equipment
        {
            Code = $"{code}-{Tag}", Name = $"Configured {code}", Type = type, SetPointTemperature = setPoint,
            SectionId = sectionId ?? LabA, EquipmentInventoryId = linkedTo, CalibrationDueDate = due?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), CdsSoftware = type == EquipmentType.IcpOes ? CdsSoftware.PerkinElmerSyngistix : null
        };
        db.Equipment.Add(e);
        await db.SaveChangesAsync();
        return e;
    }

    public async Task<(Sample Sample, TestOrder Order)> OrderAsync(string reference, WorkflowStep step = WorkflowStep.Incubating, int? sectionId = null)
    {
        await using var db = Db();
        var cause = new CauseOfTesting { Name = $"Routine {reference} {Tag}", IsActive = true };
        db.CausesOfTesting.Add(cause);
        var item = new Item { Code = $"I{reference}{Tag}", Name = $"Syrup {reference} {Tag}" };
        db.Items.Add(item);
        await db.SaveChangesAsync();
        var sample = new Sample
        {
            ReferenceNumber = $"{reference}-{Tag}", Category = SampleCategory.FinishedProduct, CauseOfTestingId = cause.Id, ItemId = item.Id,
            ReceivedAt = Now.UtcDateTime.AddDays(-5), ReceivedByUserId = HeadA.Id, Status = SampleStatus.InTesting
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        var order = new TestOrder { SampleId = sample.Id, TestCode = $"T{Tag}", SectionId = sectionId ?? LabA, CurrentStep = step };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();
        return (sample, order);
    }

    public async Task CloseSampleAsync(int sampleId, SampleStatus status)
    {
        await using var db = Db();
        (await db.Samples.SingleAsync(s => s.Id == sampleId)).Status = status;
        await db.SaveChangesAsync();
    }

    public async Task<Incubation> IncubationAsync(int configuredId, int? orderId, double startedHoursAgo, double? plannedEndInHours,
        double? completedHoursAgo = null, bool startedByRecorded = true, int? mediaId = null)
    {
        await using var db = Db();
        var i = new Incubation
        {
            TestOrderId = orderId, IncubatorEquipmentId = configuredId, StepName = "Incubation", MediaId = mediaId,
            StartedAt = Now.UtcDateTime.AddHours(-startedHoursAgo), IncubationStartUtc = Now.UtcDateTime.AddHours(-startedHoursAgo),
            IncubationEndUtc = plannedEndInHours is { } p ? Now.UtcDateTime.AddHours(p) : null,
            CompletedAt = completedHoursAgo is { } c ? Now.UtcDateTime.AddHours(-c) : null,
            CompletedByUserId = completedHoursAgo is null ? null : HeadB.Id,
            StartedByUserId = startedByRecorded ? HeadA.Id : null
        };
        db.Incubations.Add(i);
        await db.SaveChangesAsync();
        return i;
    }

    public async Task StoreMediaAsync(int? instrumentId, int quantity, MediaStorageForm form = MediaStorageForm.Plates, string? locationText = null)
    {
        await using var db = Db();
        db.MediaStorageEntries.Add(new MediaStorageEntry
        {
            MediaId = MediaLotId, EquipmentId = instrumentId, LocationText = locationText, Quantity = quantity, Form = form,
            CreatedByUserId = HeadB.Id, CreatedAt = Now.UtcDateTime.AddDays(-1), UpdatedAt = Now.UtcDateTime
        });
        await db.SaveChangesAsync();
    }

    public async Task<Cryovial> VialsAsync(string code, int? instrumentId, int remaining = 4, bool destroyed = false)
    {
        await using var db = Db();
        var c = new Cryovial
        {
            Code = $"{code}-{Tag}", MaterialId = VialMaterialId, OrganismId = OrganismId, OrganismNameSnapshot = $"Organism {Tag}",
            ManufacturerName = "Bank", PreparedAt = Now.UtcDateTime.AddDays(-20), ExpiryDate = Now.UtcDateTime.AddYears(1),
            NumberOfVialsPrepared = 5, VialsRemaining = remaining, StorageCondition = "-70 C", PhysicalCheckText = "Clear",
            PreparedByUserId = HeadA.Id, StorageEquipmentId = instrumentId, IsDestroyed = destroyed
        };
        db.Cryovials.Add(c);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task ConfirmationAsync(int cryovialId, int configuredId, double endInHours)
    {
        await using var db = Db();
        db.IdentityConfirmationEntries.Add(new IdentityConfirmationEntry
        {
            CryovialId = cryovialId, MediaId = MediaLotId, IncubatorEquipmentId = configuredId,
            IncubationStart = Now.UtcDateTime.AddHours(endInHours - 24), IncubationEnd = Now.UtcDateTime.AddHours(endInHours), ObservationText = "Typical growth"
        });
        await db.SaveChangesAsync();
    }

    public async Task<IcpRun> RunAsync(string code, int configuredId, IcpRunStatus status)
    {
        await using var db = Db();
        var r = new IcpRun
        {
            SectionId = LabA, Code = $"{code}-{Tag}", EquipmentId = configuredId, AnalystUserId = HeadA.Id, StartedAt = Now.UtcDateTime.AddHours(-6),
            Status = status, ClosedAt = status == IcpRunStatus.Open ? null : Now.UtcDateTime.AddHours(-1)
        };
        db.IcpRuns.Add(r);
        await db.SaveChangesAsync();
        return r;
    }

    public async Task<HplcRun> HplcRunAsync(string code, int configuredId, HplcRunStatus status)
    {
        await using var db = Db();
        var diluent = await UnitTests.HplcMethodServiceTests.AddSolutionAsync(db, LabA, $"Dil {code} {Tag}", SolutionType.Diluent);
        var column = new ChromatographyColumn { SectionId = LabA, Code = $"COL{code}{Tag}", Name = $"C18 {code} {Tag}", UspDesignation = "L1", IsActive = true };
        var method = new HplcMethod
        {
            SectionId = LabA, Abbreviation = $"M{code}{Tag}", Name = $"Assay {code} {Tag}", DiluentSolutionId = diluent.Id, ColumnDesignation = "L1",
            IsActive = true, ResultMode = HplcResultMode.Assay, Technique = HplcTechnique.Hplc
        };
        db.ChromatographyColumns.Add(column);
        db.HplcMethods.Add(method);
        await db.SaveChangesAsync();
        var r = new HplcRun
        {
            SectionId = LabA, Code = $"{code}-{Tag}", EquipmentId = configuredId, ChromatographyColumnId = column.Id, HplcMethodId = method.Id, MethodSnapshotJson = "{}",
            AnalystUserId = HeadA.Id, StartedAt = Now.UtcDateTime.AddHours(-5), Status = status, ClosedAt = status == HplcRunStatus.Open ? null : Now.UtcDateTime.AddHours(-1)
        };
        db.HplcRuns.Add(r);
        await db.SaveChangesAsync();
        return r;
    }

    public async Task<EquipmentDocument> CertificateAsync(int instrumentId, string name)
    {
        await using var db = Db();
        var d = new EquipmentDocument
        {
            EquipmentInventoryId = instrumentId, DocumentType = EquipmentDocumentType.CalibrationCertificate, OriginalFileName = name,
            StorageKey = $"equipment-documents/{instrumentId}/{Guid.NewGuid():N}.pdf", FileExtension = ".pdf", ContentType = "application/pdf",
            FileSizeBytes = 10, ContentSha256 = Guid.NewGuid().ToString("N"), UploadedByUserId = HeadA.Id, UploadedAt = Now.UtcDateTime,
            Status = MaterialDocumentStatus.Current
        };
        db.EquipmentDocuments.Add(d);
        await db.SaveChangesAsync();
        return d;
    }
}
