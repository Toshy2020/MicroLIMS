using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Controllers.Erp;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ErpInboundPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private static readonly DateTimeOffset T0 = new(2026, 11, 28, 12, 0, 0, TimeSpan.Zero);

    private readonly PostgresTestFixture _fixture;

    public ErpInboundPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _now;
        public MutableTimeProvider(DateTimeOffset initial) => _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void SetUtcNow(DateTimeOffset now) => _now = now;
    }

    private static IntegrationClientService NewClientService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, new AuditEventService(db, new DatabaseSequenceHelper(db), clock), new LabClock(clock, TimeZoneInfo.Utc));

    private static ErpMappingService NewMappingService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, new AuditEventService(db, new DatabaseSequenceHelper(db), clock));

    private static ErpInboxService NewInboxService(MicroLimsDbContext db, TimeProvider clock, IConfiguration? configuration = null)
    {
        var labClock = new LabClock(clock, TimeZoneInfo.Utc);
        var audit = new AuditEventService(db, new DatabaseSequenceHelper(db), clock);
        var publisher = new NotificationPublisher(db, clock, config: null, clock: labClock);
        var recipients = new NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        return new ErpInboxService(db, audit, labClock, publisher, recipients, configuration: configuration);
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync(TimeProvider clock)
    {
        var cs = _fixture.TestConnectionString!;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);

        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.Replace(ServiceDescriptor.Singleton<ILabClock>(_ => new LabClock(clock, TimeZoneInfo.Utc)));

        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAgentAuthentication();
        builder.Services.AddMicroLimsClientAuthentication();
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(ErpInboundController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private async Task<string> IssueTokenForRoleAsync(WebApplication app, RoleType roleType)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int roleId;
        int permVersion;
        int userId;
        string roleName;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var role = new Role
            {
                Name = $"ERP2-{roleType}-{uid}",
                Type = roleType,
                IsSystemRole = false,
                IsActive = true
            };
            arrangeDb.Roles.Add(role);
            await arrangeDb.SaveChangesAsync();

            var codesToGrant = roleType switch
            {
                RoleType.SystemAdministrator => PermissionConstants.SystemAdministratorGrants,
                RoleType.Qa => PermissionConstants.QaGrants.Where(c => c != PermissionConstants.AccessReviewSign),
                _ => Array.Empty<string>()
            };
            if (codesToGrant.Any())
            {
                var permIds = await arrangeDb.Permissions
                    .Where(p => codesToGrant.Contains(p.Code))
                    .Select(p => p.Id)
                    .ToListAsync();
                foreach (var permId in permIds)
                    arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
                await arrangeDb.SaveChangesAsync();
            }

            roleId = role.Id;
            roleName = role.Type.ToString();
            permVersion = role.PermissionVersion;

            var user = new User
            {
                FullName = $"Test {roleType} {uid}",
                Username = $"erp2_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("ErpTest123!"),
                RoleId = roleId,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();
            userId = user.Id;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(roleId);
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return tokenService.IssueToken(userId.ToString(), roleName, perms, roleId, permVersion);
    }

    private static readonly JsonSerializerOptions ApiJson = CreateApiJsonOptions();

    private static JsonSerializerOptions CreateApiJsonOptions()
    {
        var opts = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        ApiJsonOptions.Configure(opts);
        return opts;
    }

    private static JsonElement ToPayload<T>(T value)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(value, ApiJson);
        using var doc = JsonDocument.Parse(bytes);
        return doc.RootElement.Clone();
    }

    private static async Task<HttpResponseMessage> SendAsync(
        HttpClient client, HttpMethod method, string path, string? apiKey = null, string? bearer = null, object? body = null, uint? ifMatch = null)
    {
        using var req = new HttpRequestMessage(method, path);
        if (apiKey is not null) req.Headers.TryAddWithoutValidation(ClientKeyDefaults.HeaderName, apiKey);
        if (bearer is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        if (ifMatch is uint version) req.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{version}\""));
        if (body is not null) req.Content = JsonContent.Create(body);
        return await client.SendAsync(req);
    }

    private async Task<(int DeptId, int SectionId, int SectionHeadUserId, int OtherSectionId, int OtherHeadUserId)> SeedSectionWithHeadAsync(string uid)
    {
        await using var db = _fixture.CreateDbContext();
        var dept = new DocumentDepartment { Name = $"ERP-Dept-{uid}", Code = $"ED{uid[..4]}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var section = new DocumentSection { Name = $"ERP-Sec-{uid}", Code = $"ES{uid[..4]}", DepartmentId = dept.Id, IsActive = true };
        var otherSection = new DocumentSection { Name = $"ERP-Other-{uid}", Code = $"EO{uid[..4]}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(section, otherSection);
        await db.SaveChangesAsync();

        var shRole = new Role { Name = $"SH-{uid}", Type = RoleType.SectionHead, IsSystemRole = false, IsActive = true };
        db.Roles.Add(shRole);
        await db.SaveChangesAsync();

        var head1 = new User
        {
            FullName = $"Head 1 {uid}",
            Username = $"sh1_{uid}",
            PasswordHash = TestPasswords.Hash("HeadPass1!"),
            RoleId = shRole.Id,
            IsActive = true
        };
        var head2 = new User
        {
            FullName = $"Head 2 {uid}",
            Username = $"sh2_{uid}",
            PasswordHash = TestPasswords.Hash("HeadPass1!"),
            RoleId = shRole.Id,
            IsActive = true
        };
        db.Users.AddRange(head1, head2);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = head1.Id, DepartmentId = dept.Id, SectionId = section.Id },
            new UserOrgMembership { UserId = head2.Id, DepartmentId = dept.Id, SectionId = otherSection.Id });
        await db.SaveChangesAsync();

        return (dept.Id, section.Id, head1.Id, otherSection.Id, head2.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-002")]
    public async Task Duplicate_client_message_id_returns_stored_receipt_and_processes_once_via_http_and_service()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        string apiKey;
        var plant = $"PL_{uid}";
        var sapCat = $"ROH_{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, plainKey) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_DUP_{uid}", "SAP Dup", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            apiKey = plainKey;

            var mappings = NewMappingService(arrangeDb, clock);
            await mappings.CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            await mappings.CreateCategoryMappingAsync(new SaveErpCategoryMappingRequest(sapCat, SampleCategory.RawMaterial), _fixture.SeededUserId);
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;

        var matCode = $"MAT-DUP-{uid}";
        var extMsgId = $"MSG-DUP-{uid}";
        var envelope = new ErpInboundEnvelope(
            extMsgId,
            ErpInboxService.TypeMaterialMaster,
            ToPayload(new MaterialMasterPayload(matCode, "Original Material Name", sapCat, plant)));

        var resp1 = await SendAsync(http, HttpMethod.Post, "/api/erp/inbound", apiKey: apiKey, body: envelope);
        Assert.Equal(HttpStatusCode.OK, resp1.StatusCode);
        var body1 = await resp1.Content.ReadFromJsonAsync<ApiResponse<ErpReceipt>>(ApiJson);
        Assert.NotNull(body1?.Data);
        Assert.True(body1!.Data!.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, body1.Data.Status);
        Assert.Equal(nameof(Item), body1.Data.ResultEntity);
        Assert.NotNull(body1.Data.ResultId);

        // Retry with same ExternalMessageId and changed payload name: must NOT rename Item or insert a 2nd inbox row!
        var retryEnvelope = new ErpInboundEnvelope(
            extMsgId,
            ErpInboxService.TypeMaterialMaster,
            ToPayload(new MaterialMasterPayload(matCode, "Should Be Ignored On Dedupe", sapCat, plant)));

        var resp2 = await SendAsync(http, HttpMethod.Post, "/api/erp/inbound", apiKey: apiKey, body: retryEnvelope);
        Assert.Equal(HttpStatusCode.OK, resp2.StatusCode);
        var body2 = await resp2.Content.ReadFromJsonAsync<ApiResponse<ErpReceipt>>(ApiJson);
        Assert.NotNull(body2?.Data);
        Assert.Equal(body1.Data.InboxMessageId, body2!.Data!.InboxMessageId);
        Assert.Equal(body1.Data.ResultId, body2.Data.ResultId);
        Assert.Equal(body1.Data.Status, body2.Data.Status);

        // Also verify service-level dedupe directly.
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var receipt3 = await NewInboxService(actDb, clock).ReceiveAsync(clientId, retryEnvelope, IntegrationTransport.Rest);
            Assert.Equal(body1.Data.InboxMessageId, receipt3.InboxMessageId);
        }

        await using var assertDb = _fixture.CreateDbContext();
        Assert.Equal(1, await assertDb.IntegrationInboxMessages.AsNoTracking()
            .CountAsync(m => m.ClientId == clientId && m.ExternalMessageId == extMsgId));
        var item = await assertDb.Items.AsNoTracking().SingleAsync(i => i.Id == body1.Data.ResultId);
        Assert.Equal("Original Material Name", item.Name);
        Assert.False(item.IsActive);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-003")]
    public async Task Unknown_material_creates_inactive_item_and_notifies_mapped_section_heads_after_commit()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, headUserId, _, otherHeadUserId) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var plant = $"PL_NEW_{uid}";
        var sapCat = $"FERT_{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_NEW_{uid}", "SAP New", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var mappings = NewMappingService(arrangeDb, clock);
            await mappings.CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            await mappings.CreateCategoryMappingAsync(new SaveErpCategoryMappingRequest(sapCat, SampleCategory.FinishedProduct), _fixture.SeededUserId);
        }

        var matCode = $"MAT-NEW-{uid}";
        ErpReceipt receipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            receipt = await NewInboxService(actDb, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-NEW-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(matCode, "Amoxicillin 500mg", sapCat, plant))),
                IntegrationTransport.Rest);
        }

        Assert.True(receipt.Accepted);
        Assert.Equal(nameof(Item), receipt.ResultEntity);
        Assert.NotNull(receipt.ResultId);

        await using var assertDb = _fixture.CreateDbContext();
        var item = await assertDb.Items.AsNoTracking()
            .Include(i => i.Specifications)
            .Include(i => i.AssignedTests)
            .SingleAsync(i => i.Id == receipt.ResultId);
        Assert.Equal(matCode, item.Code);
        Assert.Equal(matCode, item.ExternalCode);
        Assert.Equal("Amoxicillin 500mg", item.Name);
        Assert.Equal(SampleCategory.FinishedProduct, item.Category);
        Assert.False(item.IsActive);
        Assert.Empty(item.Specifications);
        Assert.Empty(item.AssignedTests);

        // Notification sent only to mapped Section Head (not unmapped section head).
        var notifs = await assertDb.NotificationLogs.AsNoTracking()
            .Where(n => n.Type == "ErpNewInactiveItem" && n.TargetId == item.Id)
            .ToListAsync();
        var notif = Assert.Single(notifs);
        Assert.Equal(headUserId, notif.UserId);
        Assert.Equal(sectionId, notif.SectionId);
        Assert.DoesNotContain(notifs, n => n.UserId == otherHeadUserId);

        // Audit trail attributed to IntegrationClient.
        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Item) && a.EntityId == item.Id.ToString() && a.Action == "Create");
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal($"IntegrationClient:SAP_NEW_{uid}", audit.SystemProcessName);
    }

    [PostgresFact]
    public async Task Existing_item_links_by_code_when_external_null_updates_name_only_and_refuses_mismatched_external_code()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);

        int clientId;
        int linkedItemId;
        int foreignItemId;
        var linkCode = $"MAT-LNK-{uid}";
        var foreignCode = $"MAT-FOR-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_LNK_{uid}", "SAP Link", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var existing = new Item
            {
                Code = linkCode,
                ExternalCode = null,
                Name = "Old Local Name",
                Category = SampleCategory.RawMaterial,
                IsActive = true,
                AssignedTests = new List<SampleTest>
                {
                    new() { TestCode = "PH", DisplayName = "pH Test" }
                },
                Specifications = new List<Specification>
                {
                    new()
                    {
                        TestCode = "PH",
                        ParameterName = "pH",
                        LimitType = LimitType.Range,
                        LowerLimit = 5.0m,
                        UpperLimit = 7.0m,
                        Unit = "pH",
                        SpecLimit = "5.0 - 7.0"
                    }
                }
            };
            var foreign = new Item
            {
                Code = foreignCode,
                ExternalCode = $"OTHER-EXT-{uid}",
                Name = "Foreign Linked Item",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            };
            arrangeDb.Items.AddRange(existing, foreign);
            await arrangeDb.SaveChangesAsync();
            linkedItemId = existing.Id;
            foreignItemId = foreign.Id;
        }

        // 1. Link by Code when ExternalCode is null.
        ErpReceipt linkReceipt;
        await using (var actDb1 = _fixture.CreateDbContext(clock))
        {
            linkReceipt = await NewInboxService(actDb1, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LNK1-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(linkCode, "SAP Linked Name"))),
                IntegrationTransport.Rest);
        }

        Assert.True(linkReceipt.Accepted);
        Assert.Equal(linkedItemId, linkReceipt.ResultId);
        Assert.Contains(linkReceipt.Reasons, r => r.Contains("Linked existing item by code", StringComparison.Ordinal));

        // 2. Subsequent MaterialMaster by ExternalCode updates Name ONLY, leaving IsActive, Specs, Tests untouched.
        ErpReceipt renameReceipt;
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            renameReceipt = await NewInboxService(actDb2, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LNK2-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(linkCode, "SAP Updated Name V2"))),
                IntegrationTransport.Rest);
        }

        Assert.True(renameReceipt.Accepted);
        Assert.Equal(linkedItemId, renameReceipt.ResultId);

        // 3. Item with a different non-null ExternalCode is refused.
        ErpReceipt conflictReceipt;
        await using (var actDb3 = _fixture.CreateDbContext(clock))
        {
            conflictReceipt = await NewInboxService(actDb3, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LNK3-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(foreignCode, "Attempt Overwrite"))),
                IntegrationTransport.Rest);
        }

        Assert.False(conflictReceipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Refused, conflictReceipt.Status);
        Assert.NotEmpty(conflictReceipt.Reasons);

        await using var assertDb = _fixture.CreateDbContext();
        var item = await assertDb.Items.AsNoTracking()
            .Include(i => i.Specifications)
            .Include(i => i.AssignedTests)
            .SingleAsync(i => i.Id == linkedItemId);
        Assert.Equal(linkCode, item.Code);
        Assert.Equal(linkCode, item.ExternalCode);
        Assert.Equal("SAP Updated Name V2", item.Name);
        Assert.True(item.IsActive);
        Assert.Single(item.AssignedTests);
        Assert.Single(item.Specifications);

        var untouchedForeign = await assertDb.Items.AsNoTracking().SingleAsync(i => i.Id == foreignItemId);
        Assert.Equal("Foreign Linked Item", untouchedForeign.Name);
        Assert.Equal($"OTHER-EXT-{uid}", untouchedForeign.ExternalCode);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-003")]
    public async Task Inspection_lot_refuses_unknown_inactive_or_unmapped_and_reprocess_succeeds_after_activation()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var plant = $"PL_LOT_{uid}";
        var sapCat = $"ROH_LOT_{uid}";
        var matCode = $"MAT-LOT-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_LOT_{uid}", "SAP Lot", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var mappings = NewMappingService(arrangeDb, clock);
            await mappings.CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            await mappings.CreateCategoryMappingAsync(new SaveErpCategoryMappingRequest(sapCat, SampleCategory.RawMaterial), _fixture.SeededUserId);
        }

        // 1. MaterialMaster with unmapped SapCategory -> Refused.
        await using (var actDb0 = _fixture.CreateDbContext(clock))
        {
            var unmappedCat = await NewInboxService(actDb0, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-UCAT-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(matCode, "Excipient A", "UNKNOWN_CAT", plant))),
                IntegrationTransport.Rest);
            Assert.False(unmappedCat.Accepted);
            Assert.Equal(IntegrationInboxStatus.Refused, unmappedCat.Status);
        }

        // 2. InspectionLot for unknown material -> Refused.
        await using (var actDb1 = _fixture.CreateDbContext(clock))
        {
            var unknownLot = await NewInboxService(actDb1, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-ULOT-{uid}",
                    ErpInboxService.TypeInspectionLot,
                    ToPayload(new InspectionLotPayload($"LOT-UNK-{uid}", "GoodsReceipt", matCode, "B1", "C1", plant, 10m, "kg"))),
                IntegrationTransport.Rest);
            Assert.False(unknownLot.Accepted);
            Assert.Equal(IntegrationInboxStatus.Refused, unknownLot.Status);
        }

        // 3. Create inactive material via MaterialMaster, then send InspectionLot -> Refused (inactive item).
        int createdItemId;
        long refusedLotInboxId;
        var lotNo = $"LOT-OK-{uid}";
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb2, clock);
            var matReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-MAT-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(matCode, "Excipient A", sapCat, plant))),
                IntegrationTransport.Rest);
            Assert.True(matReceipt.Accepted);
            createdItemId = matReceipt.ResultId!.Value;

            var lotInactiveReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LOT-INACT-{uid}",
                    ErpInboxService.TypeInspectionLot,
                    ToPayload(new InspectionLotPayload(
                        lotNo, "GoodsReceipt", matCode, "BATCH-01", "CTRL-01", plant,
                        25.5m, "kg", "Supplier Co", "SUP-B1",
                        T0.AddDays(-10).UtcDateTime, T0.AddDays(365).UtcDateTime))),
                IntegrationTransport.Rest);
            Assert.False(lotInactiveReceipt.Accepted);
            Assert.Equal(IntegrationInboxStatus.Refused, lotInactiveReceipt.Status);
            refusedLotInboxId = lotInactiveReceipt.InboxMessageId;

            // Unmapped plant -> Refused.
            var unmappedPlantReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LOT-UPL-{uid}",
                    ErpInboxService.TypeInspectionLot,
                    ToPayload(new InspectionLotPayload($"LOT-UPL-{uid}", "GoodsReceipt", matCode, "BATCH-02", null, "NO_SUCH_PLANT"))),
                IntegrationTransport.Rest);
            Assert.False(unmappedPlantReceipt.Accepted);
            Assert.Equal(IntegrationInboxStatus.Refused, unmappedPlantReceipt.Status);
        }

        // 4. Activate the Item, then ReprocessAsync the refused InspectionLot message.
        await using (var actDb3 = _fixture.CreateDbContext(clock))
        {
            var item = await actDb3.Items.SingleAsync(i => i.Id == createdItemId);
            item.IsActive = true;
            await actDb3.SaveChangesAsync();
        }

        ErpReceipt reprocessed;
        await using (var actDb4 = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb4, clock);
            reprocessed = await svc.ReprocessAsync(refusedLotInboxId, _fixture.SeededUserId);

            // Reprocessing an already Processed inbox row must refuse.
            var alreadyProcessed = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ReprocessAsync(refusedLotInboxId, _fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpInboxNotRefused, alreadyProcessed.Code);
        }

        Assert.True(reprocessed.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, reprocessed.Status);
        Assert.Equal(nameof(ExpectedSample), reprocessed.ResultEntity);
        Assert.NotNull(reprocessed.ResultId);

        await using var assertDb = _fixture.CreateDbContext();
        var expected = await assertDb.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == reprocessed.ResultId);
        Assert.Equal(lotNo, expected.InspectionLotNumber);
        Assert.Equal("GoodsReceipt", expected.Origin);
        Assert.Equal(createdItemId, expected.ItemId);
        Assert.Equal("BATCH-01", expected.BatchNumber);
        Assert.Equal("CTRL-01", expected.ControlNumber);
        Assert.Equal(25.5m, expected.Quantity);
        Assert.Equal("kg", expected.Unit);
        Assert.Equal("Supplier Co", expected.Supplier);
        Assert.Equal("SUP-B1", expected.SupplierBatch);
        Assert.Equal(ExpectedSampleStatus.Expected, expected.Status);
        Assert.Contains(sectionId, JsonSerializer.Deserialize<int[]>(expected.SectionIdsJson)!);

        var reprocessAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage)
                           && a.EntityId == refusedLotInboxId.ToString()
                           && a.Action == "ERP_INBOX_REPROCESSED");
        Assert.Equal(_fixture.SeededUserId, reprocessAudit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-003")]
    public async Task Same_lot_number_twice_creates_one_expected_sample()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var plant = $"PL_TW_{uid}";
        var matCode = $"MAT-TW-{uid}";
        var lotNo = $"LOT-TW-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_TW_{uid}", "SAP Twice", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Active Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
        }

        ErpReceipt first;
        ErpReceipt second;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb, clock);
            var payload = ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-TW", "C-TW", plant));
            first = await svc.ReceiveAsync(clientId, new ErpInboundEnvelope($"MSG-TW1-{uid}", ErpInboxService.TypeInspectionLot, payload), IntegrationTransport.Rest);
            second = await svc.ReceiveAsync(clientId, new ErpInboundEnvelope($"MSG-TW2-{uid}", ErpInboxService.TypeInspectionLot, payload), IntegrationTransport.Rest);
        }

        Assert.True(first.Accepted);
        Assert.True(second.Accepted);
        Assert.Equal(first.ResultId, second.ResultId);
        Assert.NotEqual(first.InboxMessageId, second.InboxMessageId);

        await using var assertDb = _fixture.CreateDbContext();
        Assert.Equal(1, await assertDb.ExpectedSamples.AsNoTracking().CountAsync(e => e.InspectionLotNumber == lotNo));
    }

    private sealed class TwoContenderRaceHook : IErpInboundRaceHook, IDisposable
    {
        private readonly Barrier _barrier = new(2);
        private int _arrived;

        public Task AfterExistenceCheckBeforeInsertAsync(string messageType, string businessKey, CancellationToken ct)
        {
            // Only hold the first two contenders; any post-23505 retry proceeds immediately.
            if (Interlocked.Increment(ref _arrived) <= 2)
                _barrier.SignalAndWait(TimeSpan.FromSeconds(10), ct);
            return Task.CompletedTask;
        }

        public void Dispose() => _barrier.Dispose();
    }

    private sealed class ThrowingRaceHook : IErpInboundRaceHook
    {
        private readonly Func<Exception> _exceptionFactory;
        private int _invocations;

        public ThrowingRaceHook(Func<Exception> exceptionFactory) => _exceptionFactory = exceptionFactory;

        public int Invocations => Volatile.Read(ref _invocations);

        public Task AfterExistenceCheckBeforeInsertAsync(string messageType, string businessKey, CancellationToken ct)
        {
            Interlocked.Increment(ref _invocations);
            throw _exceptionFactory();
        }
    }

    [PostgresFact]
    public async Task Concurrent_inspection_lots_with_same_lot_number_create_one_expected_sample_and_both_end_processed()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_CLOT_{uid}";
        var plant = $"PL_CONC_LOT_{uid}";
        var matCode = $"MAT-CONC-LOT-{uid}";
        var lotNo = $"LOT-CONC-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Conc Lot", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Concurrent Lot Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
        }

        var msgId1 = $"MSG-CLOT1-{uid}";
        var msgId2 = $"MSG-CLOT2-{uid}";
        var payload = ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-CONC", "C-CONC", plant));

        using var raceHook = new TwoContenderRaceHook();
        var tasks = new[] { msgId1, msgId2 }.Select(msgId => Task.Run(async () =>
        {
            await using var actDb = _fixture.CreateDbContext(clock);
            var svc = NewInboxService(actDb, clock);
            svc.RaceHook = raceHook;
            return await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(msgId, ErpInboxService.TypeInspectionLot, payload),
                IntegrationTransport.Rest);
        })).ToArray();

        var receipts = await Task.WhenAll(tasks);

        Assert.All(receipts, r =>
        {
            Assert.True(r.Accepted);
            Assert.Equal(IntegrationInboxStatus.Processed, r.Status);
            Assert.Equal(nameof(ExpectedSample), r.ResultEntity);
            Assert.NotNull(r.ResultId);
        });
        Assert.Equal(receipts[0].ResultId, receipts[1].ResultId);
        Assert.NotEqual(receipts[0].InboxMessageId, receipts[1].InboxMessageId);

        await using var assertDb = _fixture.CreateDbContext();
        var expected = await assertDb.ExpectedSamples.AsNoTracking()
            .SingleAsync(e => e.InspectionLotNumber == lotNo);
        Assert.Equal(expected.Id, receipts[0].ResultId);

        var inboxRows = await assertDb.IntegrationInboxMessages.AsNoTracking()
            .Where(m => m.ClientId == clientId && (m.ExternalMessageId == msgId1 || m.ExternalMessageId == msgId2))
            .ToListAsync();
        Assert.Equal(2, inboxRows.Count);
        Assert.All(inboxRows, m => Assert.Equal(IntegrationInboxStatus.Processed, m.Status));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(ExpectedSample)
                           && a.EntityId == expected.Id.ToString()
                           && a.Action == "Create");
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", audit.SystemProcessName);
    }

    [PostgresFact]
    public async Task Concurrent_new_materials_with_same_material_number_create_one_item_and_both_end_processed()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_CMAT_{uid}";
        var plant = $"PL_CONC_MAT_{uid}";
        var sapCat = $"ROH_CM_{uid}";
        var matCode = $"MAT-CONC-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Conc Mat", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var mappings = NewMappingService(arrangeDb, clock);
            await mappings.CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            await mappings.CreateCategoryMappingAsync(new SaveErpCategoryMappingRequest(sapCat, SampleCategory.RawMaterial), _fixture.SeededUserId);
        }

        var msgId1 = $"MSG-CMAT1-{uid}";
        var msgId2 = $"MSG-CMAT2-{uid}";
        var payload = ToPayload(new MaterialMasterPayload(matCode, "Concurrent Material", sapCat, plant));

        using var raceHook = new TwoContenderRaceHook();
        var tasks = new[] { msgId1, msgId2 }.Select(msgId => Task.Run(async () =>
        {
            await using var actDb = _fixture.CreateDbContext(clock);
            var svc = NewInboxService(actDb, clock);
            svc.RaceHook = raceHook;
            return await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(msgId, ErpInboxService.TypeMaterialMaster, payload),
                IntegrationTransport.Rest);
        })).ToArray();

        var receipts = await Task.WhenAll(tasks);

        Assert.All(receipts, r =>
        {
            Assert.True(r.Accepted);
            Assert.Equal(IntegrationInboxStatus.Processed, r.Status);
            Assert.Equal(nameof(Item), r.ResultEntity);
            Assert.NotNull(r.ResultId);
        });
        Assert.Equal(receipts[0].ResultId, receipts[1].ResultId);
        Assert.NotEqual(receipts[0].InboxMessageId, receipts[1].InboxMessageId);

        await using var assertDb = _fixture.CreateDbContext();
        var item = await assertDb.Items.AsNoTracking()
            .SingleAsync(i => i.Code == matCode);
        Assert.Equal(matCode, item.ExternalCode);
        Assert.Equal(item.Id, receipts[0].ResultId);

        var inboxRows = await assertDb.IntegrationInboxMessages.AsNoTracking()
            .Where(m => m.ClientId == clientId && (m.ExternalMessageId == msgId1 || m.ExternalMessageId == msgId2))
            .ToListAsync();
        Assert.Equal(2, inboxRows.Count);
        Assert.All(inboxRows, m => Assert.Equal(IntegrationInboxStatus.Processed, m.Status));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Item)
                           && a.EntityId == item.Id.ToString()
                           && a.Action == "Create");
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", audit.SystemProcessName);
    }

    [PostgresFact]
    public async Task Non_unique_handler_failure_marks_inbox_refused_with_coded_reason_and_never_leaves_received()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_FAIL_{uid}";
        var plant = $"PL_FAIL_{uid}";
        var matCode = $"MAT-FAIL-{uid}";
        var lotNo = $"LOT-FAIL-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Fail", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Overflow Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
        }

        // Quantity has precision (28, 10) in Postgres; 20 integer digits triggers a non-unique DB error (22003).
        var msgId = $"MSG-FAIL-{uid}";
        var envelope = new ErpInboundEnvelope(
            msgId,
            ErpInboxService.TypeInspectionLot,
            ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-FAIL", null, plant, 10_000_000_000_000_000_000m, "kg")));

        ErpReceipt firstReceipt;
        ErpReceipt redeliveryReceipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb, clock);
            firstReceipt = await svc.ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
            redeliveryReceipt = await svc.ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
        }

        Assert.False(firstReceipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Refused, firstReceipt.Status);
        var reason = Assert.Single(firstReceipt.Reasons);
        Assert.Equal(ErpInboxService.StandardProcessingFailedReason, reason);
        Assert.DoesNotContain("22003", reason, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("numeric", reason, StringComparison.OrdinalIgnoreCase);

        Assert.False(redeliveryReceipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Refused, redeliveryReceipt.Status);
        Assert.Equal(firstReceipt.InboxMessageId, redeliveryReceipt.InboxMessageId);

        await using var assertDb = _fixture.CreateDbContext();
        var inbox = await assertDb.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == firstReceipt.InboxMessageId);
        Assert.Equal(IntegrationInboxStatus.Refused, inbox.Status);
        Assert.NotNull(inbox.ProcessedAtUtc);
        Assert.Equal(ErpInboxService.StandardProcessingFailedReason, inbox.Reason);
        Assert.Equal(0, await assertDb.ExpectedSamples.AsNoTracking().CountAsync(e => e.InspectionLotNumber == lotNo));

        var failureAudit = await assertDb.AuditLogs.AsNoTracking()
            .Include(a => a.Changes)
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage)
                           && a.EntityId == inbox.Id.ToString()
                           && a.ActionCode == "ERP_INBOX_HANDLER_FAILED");
        Assert.Equal(ActorType.System, failureAudit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", failureAudit.SystemProcessName);
        Assert.Contains(MessageCodes.ErpInboundProcessingFailed, failureAudit.Reason);
        Assert.Contains($"inbox #{inbox.Id}", failureAudit.Reason);
        Assert.DoesNotContain("22003", failureAudit.Reason, StringComparison.OrdinalIgnoreCase);
        var statusChange = Assert.Single(failureAudit.Changes, c => c.FieldName == "Status");
        Assert.Equal(IntegrationInboxStatus.Received.ToString(), statusChange.PreviousValue);
        Assert.Equal(IntegrationInboxStatus.Refused.ToString(), statusChange.NewValue);
    }

    [PostgresFact]
    public async Task Unrelated_unique_violation_is_not_retried_and_marks_refused()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_UNREL_{uid}";
        var plant = $"PL_UNREL_{uid}";
        var matCode = $"MAT-UNREL-{uid}";
        var lotNo = $"LOT-UNREL-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Unrel", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Unrelated Constraint Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
        }

        var throwingHook = new ThrowingRaceHook(() => new DbUpdateException(
            "Simulated unrelated unique violation",
            new PostgresException("duplicate key", "ERROR", "ERROR", "23505", constraintName: "IX_Unrelated_Constraint")));

        ErpReceipt receipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb, clock);
            svc.RaceHook = throwingHook;
            receipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-UNREL-{uid}",
                    ErpInboxService.TypeInspectionLot,
                    ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-U", null, plant))),
                IntegrationTransport.Rest);
        }

        Assert.Equal(1, throwingHook.Invocations);
        Assert.False(receipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Refused, receipt.Status);
        var reason = Assert.Single(receipt.Reasons);
        Assert.Equal(ErpInboxService.StandardProcessingFailedReason, reason);
        Assert.DoesNotContain("IX_Unrelated_Constraint", reason, StringComparison.Ordinal);

        await using var assertDb = _fixture.CreateDbContext();
        var failureAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage)
                           && a.EntityId == receipt.InboxMessageId.ToString()
                           && a.ActionCode == "ERP_INBOX_HANDLER_FAILED");
        Assert.Equal(ActorType.System, failureAudit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", failureAudit.SystemProcessName);
        Assert.DoesNotContain("IX_Unrelated_Constraint", failureAudit.Reason, StringComparison.Ordinal);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-002")]
    public async Task Transient_handler_failure_leaves_received_returns_503_and_recovers_after_stale_threshold()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_TR_{uid}";
        var plant = $"PL_TR_{uid}";
        var matCode = $"MAT-TR-{uid}";
        var lotNo = $"LOT-TR-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Transient", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Transient Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
        }

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ErpInboxService.StaleReceivedSecondsConfigKey] = "60"
            })
            .Build();

        var msgId = $"MSG-TR-{uid}";
        var envelope = new ErpInboundEnvelope(
            msgId,
            ErpInboxService.TypeInspectionLot,
            ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-TR", null, plant)));

        // 1. Transient failure (40P01 deadlock) throws ServiceUnavailableException (mapped to 503) and leaves Received.
        await using (var actDb1 = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb1, clock, config);
            svc.RaceHook = new ThrowingRaceHook(() => new PostgresException("deadlock detected on host db-internal", "ERROR", "ERROR", "40P01"));
            var ex = await Assert.ThrowsAsync<ServiceUnavailableException>(() =>
                svc.ReceiveAsync(clientId, envelope, IntegrationTransport.Rest));
            Assert.Equal(MessageCodes.ErpInboundTransientFailure, ex.Code);
            Assert.DoesNotContain("db-internal", ex.Message, StringComparison.OrdinalIgnoreCase);
        }

        await using (var assertFirstAttemptDb = _fixture.CreateDbContext())
        {
            var afterFirstAttempt = await assertFirstAttemptDb.IntegrationInboxMessages.AsNoTracking()
                .SingleAsync(m => m.ClientId == clientId && m.ExternalMessageId == msgId);
            Assert.Equal(IntegrationInboxStatus.Received, afterFirstAttempt.Status);
            Assert.Equal(T0.UtcDateTime, afterFirstAttempt.ReceivedAtUtc);
            Assert.Equal(T0.UtcDateTime, afterFirstAttempt.LastProcessingAttemptAtUtc);
        }

        // 2. Immediate redelivery (before 60s threshold) returns Received without re-running handler.
        clock.SetUtcNow(T0.AddSeconds(30));
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            var earlyRetry = await NewInboxService(actDb2, clock, config)
                .ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
            Assert.False(earlyRetry.Accepted);
            Assert.Equal(IntegrationInboxStatus.Received, earlyRetry.Status);
        }

        // 3. Past the 60s threshold, two concurrent re-sends race to claim the stale Received row; only one processes it.
        var reclaimTime = T0.AddSeconds(61);
        clock.SetUtcNow(reclaimTime);
        using var claimBarrier = new Barrier(2);
        var retryTasks = Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            await using var actDb = _fixture.CreateDbContext(clock);
            var svc = NewInboxService(actDb, clock, config);
            claimBarrier.SignalAndWait();
            return await svc.ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
        })).ToArray();

        var retryReceipts = await Task.WhenAll(retryTasks);
        Assert.Contains(retryReceipts, r => r.Accepted && r.Status == IntegrationInboxStatus.Processed);

        await using var assertDb = _fixture.CreateDbContext();
        var inbox = await assertDb.IntegrationInboxMessages.AsNoTracking()
            .SingleAsync(m => m.ClientId == clientId && m.ExternalMessageId == msgId);
        Assert.Equal(IntegrationInboxStatus.Processed, inbox.Status);
        Assert.Equal(T0.UtcDateTime, inbox.ReceivedAtUtc);
        Assert.Equal(reclaimTime.UtcDateTime, inbox.LastProcessingAttemptAtUtc);

        var expected = await assertDb.ExpectedSamples.AsNoTracking()
            .SingleAsync(e => e.InspectionLotNumber == lotNo);
        Assert.Equal(expected.Id, inbox.ResultId);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(ExpectedSample)
                           && a.EntityId == expected.Id.ToString()
                           && a.Action == "Create");
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", audit.SystemProcessName);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-002")]
    public async Task Stale_received_inbox_row_can_be_reprocessed_after_threshold_but_fresh_received_is_rejected()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        long inboxId;
        var plant = $"PL_STALE_{uid}";
        var matCode = $"MAT-STALE-{uid}";
        var lotNo = $"LOT-STALE-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_STALE_{uid}", "SAP Stale", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "Stale Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();

            var stuckInbox = new IntegrationInboxMessage
            {
                ClientId = clientId,
                Transport = IntegrationTransport.Rest,
                ExternalMessageId = $"MSG-STALE-{uid}",
                Type = ErpInboxService.TypeInspectionLot,
                PayloadJson = ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-STALE", null, plant)).GetRawText(),
                ReceivedAtUtc = T0.UtcDateTime,
                Status = IntegrationInboxStatus.Received
            };
            arrangeDb.IntegrationInboxMessages.Add(stuckInbox);
            await arrangeDb.SaveChangesAsync();
            inboxId = stuckInbox.Id;
        }

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ErpInboxService.StaleReceivedSecondsConfigKey] = "60"
            })
            .Build();

        // Fresh Received row (< 60s) must be rejected by ReprocessAsync.
        clock.SetUtcNow(T0.AddSeconds(30));
        await using (var actDb1 = _fixture.CreateDbContext(clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                NewInboxService(actDb1, clock, config).ReprocessAsync(inboxId, _fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpInboxNotRefused, ex.Code);
        }

        // Stale Received row (>= 60s) can be reprocessed.
        var reprocessTime = T0.AddSeconds(61);
        clock.SetUtcNow(reprocessTime);
        ErpReceipt reprocessed;
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            reprocessed = await NewInboxService(actDb2, clock, config).ReprocessAsync(inboxId, _fixture.SeededUserId);
        }

        Assert.True(reprocessed.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, reprocessed.Status);
        Assert.Equal(nameof(ExpectedSample), reprocessed.ResultEntity);
        Assert.NotNull(reprocessed.ResultId);

        await using var assertDb = _fixture.CreateDbContext();
        var inbox = await assertDb.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxId);
        Assert.Equal(IntegrationInboxStatus.Processed, inbox.Status);
        Assert.Equal(T0.UtcDateTime, inbox.ReceivedAtUtc);
        Assert.Equal(reprocessTime.UtcDateTime, inbox.LastProcessingAttemptAtUtc);

        var reprocessAudit = await assertDb.AuditLogs.AsNoTracking()
            .Include(a => a.Changes)
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage)
                           && a.EntityId == inboxId.ToString()
                           && a.ActionCode == "ERP_INBOX_REPROCESSED");
        Assert.Equal(_fixture.SeededUserId, reprocessAudit.UserId);
        var statusChange = Assert.Single(reprocessAudit.Changes, c => c.FieldName == "Status");
        Assert.Equal(IntegrationInboxStatus.Received.ToString(), statusChange.PreviousValue);
        Assert.Equal(IntegrationInboxStatus.Processed.ToString(), statusChange.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-002")]
    public async Task Stale_reclaim_uses_last_attempt_for_staleness_and_claims_null_attempt_once()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        long inboxId;
        var plant = $"PL_LA_{uid}";
        var matCode = $"MAT-LA-{uid}";
        var lotNo = $"LOT-LA-{uid}";
        var msgId = $"MSG-LA-{uid}";
        var payload = ToPayload(new InspectionLotPayload(lotNo, "Production", matCode, "B-LA", null, plant));
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_LA_{uid}", "SAP LastAttempt", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            arrangeDb.Items.Add(new Item
            {
                Code = matCode,
                ExternalCode = matCode,
                Name = "LastAttempt Material",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();

            var legacyStuck = new IntegrationInboxMessage
            {
                ClientId = clientId,
                Transport = IntegrationTransport.Rest,
                ExternalMessageId = msgId,
                Type = ErpInboxService.TypeInspectionLot,
                PayloadJson = payload.GetRawText(),
                ReceivedAtUtc = T0.UtcDateTime,
                LastProcessingAttemptAtUtc = null,
                Status = IntegrationInboxStatus.Received
            };
            arrangeDb.IntegrationInboxMessages.Add(legacyStuck);
            await arrangeDb.SaveChangesAsync();
            inboxId = legacyStuck.Id;
        }

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ErpInboxService.StaleReceivedSecondsConfigKey] = "60"
            })
            .Build();
        var envelope = new ErpInboundEnvelope(msgId, ErpInboxService.TypeInspectionLot, payload);

        // 1. At T0+61s, two concurrent re-sends race to claim the null-attempt row; the winner hits a transient error.
        var firstReclaim = T0.AddSeconds(61);
        clock.SetUtcNow(firstReclaim);
        using var claimBarrier = new Barrier(2);
        var transientErrors = 0;
        var raceTasks = Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            await using var actDb = _fixture.CreateDbContext(clock);
            var svc = NewInboxService(actDb, clock, config);
            svc.RaceHook = new ThrowingRaceHook(() => new PostgresException("deadlock", "ERROR", "ERROR", "40P01"));
            claimBarrier.SignalAndWait();
            try
            {
                return await svc.ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
            }
            catch (ServiceUnavailableException)
            {
                Interlocked.Increment(ref transientErrors);
                return (ErpReceipt?)null;
            }
        })).ToArray();

        var raceResults = await Task.WhenAll(raceTasks);
        Assert.Equal(1, transientErrors);
        var loserReceipt = Assert.Single(raceResults, r => r is not null)!;
        Assert.Equal(IntegrationInboxStatus.Received, loserReceipt.Status);

        await using (var assertMidDb = _fixture.CreateDbContext())
        {
            var mid = await assertMidDb.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxId);
            Assert.Equal(IntegrationInboxStatus.Received, mid.Status);
            Assert.Equal(T0.UtcDateTime, mid.ReceivedAtUtc);
            Assert.Equal(firstReclaim.UtcDateTime, mid.LastProcessingAttemptAtUtc);
        }

        // 2. At T0+90s (90s since ReceivedAtUtc, only 29s since LastProcessingAttemptAtUtc), NOT stale yet.
        clock.SetUtcNow(T0.AddSeconds(90));
        await using (var actDbEarly = _fixture.CreateDbContext(clock))
        {
            var early = await NewInboxService(actDbEarly, clock, config)
                .ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
            Assert.False(early.Accepted);
            Assert.Equal(IntegrationInboxStatus.Received, early.Status);
        }

        // 3. At T0+122s (61s since LastProcessingAttemptAtUtc), re-claim succeeds while preserving original ReceivedAtUtc.
        var secondReclaim = T0.AddSeconds(122);
        clock.SetUtcNow(secondReclaim);
        ErpReceipt finalReceipt;
        await using (var actDbFinal = _fixture.CreateDbContext(clock))
        {
            finalReceipt = await NewInboxService(actDbFinal, clock, config)
                .ReceiveAsync(clientId, envelope, IntegrationTransport.Rest);
        }

        Assert.True(finalReceipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, finalReceipt.Status);

        await using var assertDb = _fixture.CreateDbContext();
        var persisted = await assertDb.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == inboxId);
        Assert.Equal(IntegrationInboxStatus.Processed, persisted.Status);
        Assert.Equal(T0.UtcDateTime, persisted.ReceivedAtUtc);
        Assert.Equal(secondReclaim.UtcDateTime, persisted.LastProcessingAttemptAtUtc);
    }

    private sealed class ThrowingNotificationPublisher : INotificationPublisher
    {
        public Task PublishAsync(NotificationRequest request, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("Simulated notification bus outage.");

        public Task PublishManyAsync(IEnumerable<NotificationRequest> requests, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("Simulated notification bus outage.");

        public Task ResolveAsync(string dedupeKey, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;
    }

    [PostgresFact]
    public async Task Post_commit_notification_failure_still_returns_processed_and_records_durable_audit_event()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        var clientCode = $"SAP_NF_{uid}";
        var plant = $"PL_NF_{uid}";
        var sapCat = $"FERT_NF_{uid}";
        var matCode = $"MAT-NF-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP NotifFail", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var mappings = NewMappingService(arrangeDb, clock);
            await mappings.CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);
            await mappings.CreateCategoryMappingAsync(new SaveErpCategoryMappingRequest(sapCat, SampleCategory.FinishedProduct), _fixture.SeededUserId);
        }

        ErpReceipt receipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var labClock = new LabClock(clock, TimeZoneInfo.Utc);
            var audit = new AuditEventService(actDb, new DatabaseSequenceHelper(actDb), clock);
            var recipients = new NotificationRecipients(actDb, new SegregationOfDutiesGuard(actDb));
            var svc = new ErpInboxService(actDb, audit, labClock, new ThrowingNotificationPublisher(), recipients);

            receipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-NF-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(matCode, "Notif Fail Material", sapCat, plant))),
                IntegrationTransport.Rest);
        }

        Assert.True(receipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, receipt.Status);
        Assert.Equal(nameof(Item), receipt.ResultEntity);
        Assert.NotNull(receipt.ResultId);

        await using var assertDb = _fixture.CreateDbContext();
        var inbox = await assertDb.IntegrationInboxMessages.AsNoTracking().SingleAsync(m => m.Id == receipt.InboxMessageId);
        Assert.Equal(IntegrationInboxStatus.Processed, inbox.Status);

        var failureAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationInboxMessage)
                           && a.EntityId == receipt.InboxMessageId.ToString()
                           && a.ActionCode == "ERP_POST_COMMIT_NOTIFICATION_FAILED");
        Assert.Equal(ActorType.System, failureAudit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", failureAudit.SystemProcessName);
        Assert.Contains(MessageCodes.ErpPostCommitNotificationFailed, failureAudit.Reason);
        Assert.Contains(nameof(InvalidOperationException), failureAudit.Reason);
        Assert.Contains($"inbox #{receipt.InboxMessageId}", failureAudit.Reason);
        Assert.DoesNotContain("Simulated notification bus outage.", failureAudit.Reason);
    }

    [PostgresFact]
    public async Task Linking_existing_item_by_code_notifies_mapped_section_heads_after_commit()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, headUserId, _, otherHeadUserId) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        int itemId;
        var clientCode = $"SAP_LNKN_{uid}";
        var plant = $"PL_LNK_{uid}";
        var itemCode = $"MAT-LNKN-{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync(clientCode, "SAP Link Notif", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            await NewMappingService(arrangeDb, clock)
                .CreatePlantMappingAsync(new SaveErpPlantMappingRequest(plant, sectionId), _fixture.SeededUserId);

            var item = new Item
            {
                Code = itemCode,
                ExternalCode = null,
                Name = "Local Pre-ERP Item",
                Category = SampleCategory.RawMaterial,
                IsActive = true
            };
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();
            itemId = item.Id;
        }

        ErpReceipt receipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            receipt = await NewInboxService(actDb, clock).ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-LNKN-{uid}",
                    ErpInboxService.TypeMaterialMaster,
                    ToPayload(new MaterialMasterPayload(itemCode, "SAP Linked Item Name", null, plant))),
                IntegrationTransport.Rest);
        }

        Assert.True(receipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Processed, receipt.Status);
        Assert.Equal(itemId, receipt.ResultId);

        await using var assertDb = _fixture.CreateDbContext();
        var notifs = await assertDb.NotificationLogs.AsNoTracking()
            .Where(n => n.Type == "ErpItemLinkedByCode" && n.TargetId == itemId)
            .ToListAsync();
        var notif = Assert.Single(notifs);
        Assert.Equal(headUserId, notif.UserId);
        Assert.Equal(sectionId, notif.SectionId);
        Assert.DoesNotContain(notifs, n => n.UserId == otherHeadUserId);

        var itemAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Item)
                           && a.EntityId == itemId.ToString()
                           && a.Action == "Update");
        Assert.Equal(ActorType.System, itemAudit.ActorType);
        Assert.Equal($"IntegrationClient:{clientCode}", itemAudit.SystemProcessName);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-003")]
    public async Task Cancel_before_receipt_cancels_expected_sample_and_Cancel_after_receipt_alerts_and_changes_nothing()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (_, sectionId, headUserId, _, _) = await SeedSectionWithHeadAsync(uid);

        int clientId;
        int expectedOnlyId;
        int receivedExpectedId;
        int linkedSampleId;
        var lotPending = $"LOT-CAN1-{uid}";
        var lotReceived = $"LOT-CAN2-{uid}";

        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, _) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_CAN_{uid}", "SAP Cancel", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;

            var item = new Item
            {
                Code = $"MAT-CAN-{uid}",
                ExternalCode = $"MAT-CAN-{uid}",
                Name = "Cancel Test Material",
                Category = SampleCategory.FinishedProduct,
                IsActive = true
            };
            var cause = new CauseOfTesting { Name = $"ERP Cause {uid}", IsActive = true };
            arrangeDb.Items.Add(item);
            arrangeDb.CausesOfTesting.Add(cause);
            await arrangeDb.SaveChangesAsync();

            var exp1 = new ExpectedSample
            {
                InspectionLotNumber = lotPending,
                Origin = "Production",
                ItemId = item.Id,
                BatchNumber = "B-C1",
                Plant = $"PL_{uid}",
                SectionIdsJson = JsonSerializer.Serialize(new[] { sectionId }),
                Status = ExpectedSampleStatus.Expected,
                CreatedAtUtc = T0.UtcDateTime
            };
            var exp2 = new ExpectedSample
            {
                InspectionLotNumber = lotReceived,
                Origin = "Production",
                ItemId = item.Id,
                BatchNumber = "B-C2",
                Plant = $"PL_{uid}",
                SectionIdsJson = JsonSerializer.Serialize(new[] { sectionId }),
                Status = ExpectedSampleStatus.Received,
                CreatedAtUtc = T0.UtcDateTime,
                ReceivedAtUtc = T0.AddMinutes(5).UtcDateTime
            };
            arrangeDb.ExpectedSamples.AddRange(exp1, exp2);
            await arrangeDb.SaveChangesAsync();

            var sample = new Sample
            {
                ReferenceNumber = $"FP{uid[..7]}",
                Category = SampleCategory.FinishedProduct,
                ItemId = item.Id,
                CauseOfTestingId = cause.Id,
                SampledBy = "Sampler",
                BatchNumber = "B-C2",
                ControlNumber = $"CTRL-{uid}",
                ReceivedByUserId = _fixture.SeededUserId,
                ReceivedAt = T0.AddMinutes(5).UtcDateTime,
                Status = SampleStatus.Received,
                ExpectedSampleId = exp2.Id,
                InspectionLotNumber = lotReceived
            };
            arrangeDb.Samples.Add(sample);
            await arrangeDb.SaveChangesAsync();

            exp2.SampleId = sample.Id;
            await arrangeDb.SaveChangesAsync();

            expectedOnlyId = exp1.Id;
            receivedExpectedId = exp2.Id;
            linkedSampleId = sample.Id;
        }

        clock.SetUtcNow(T0.AddMinutes(20));
        ErpReceipt cancelExpectedReceipt;
        ErpReceipt cancelReceivedReceipt;
        ErpReceipt cancelMissingReceipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewInboxService(actDb, clock);
            cancelExpectedReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-CAN1-{uid}",
                    ErpInboxService.TypeInspectionLotCancelled,
                    ToPayload(new InspectionLotCancelledPayload(lotPending, "Lot reversed in SAP"))),
                IntegrationTransport.Rest);

            cancelReceivedReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-CAN2-{uid}",
                    ErpInboxService.TypeInspectionLotCancelled,
                    ToPayload(new InspectionLotCancelledPayload(lotReceived, "Reversed too late"))),
                IntegrationTransport.Rest);

            cancelMissingReceipt = await svc.ReceiveAsync(
                clientId,
                new ErpInboundEnvelope(
                    $"MSG-CAN3-{uid}",
                    ErpInboxService.TypeInspectionLotCancelled,
                    ToPayload(new InspectionLotCancelledPayload($"LOT-NOPE-{uid}", "Missing"))),
                IntegrationTransport.Rest);
        }

        Assert.True(cancelExpectedReceipt.Accepted);
        Assert.True(cancelReceivedReceipt.Accepted);
        Assert.False(cancelMissingReceipt.Accepted);
        Assert.Equal(IntegrationInboxStatus.Refused, cancelMissingReceipt.Status);

        await using var assertDb = _fixture.CreateDbContext();
        var cancelledExp = await assertDb.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == expectedOnlyId);
        Assert.Equal(ExpectedSampleStatus.Cancelled, cancelledExp.Status);
        Assert.Equal("Lot reversed in SAP", cancelledExp.CancelReason);
        Assert.Equal(T0.AddMinutes(20).UtcDateTime, cancelledExp.CancelledAtUtc);

        // Cancel_after_receipt_alerts_and_changes_nothing:
        var untouchedExp = await assertDb.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == receivedExpectedId);
        Assert.Equal(ExpectedSampleStatus.Received, untouchedExp.Status);
        Assert.Null(untouchedExp.CancelledAtUtc);
        Assert.Null(untouchedExp.CancelReason);

        var untouchedSample = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == linkedSampleId);
        Assert.Equal(SampleStatus.Received, untouchedSample.Status);
        Assert.Equal(receivedExpectedId, untouchedSample.ExpectedSampleId);

        var alert = await assertDb.NotificationLogs.AsNoTracking()
            .SingleAsync(n => n.Type == "ErpLotCancelledAfterReceipt" && n.SampleId == linkedSampleId);
        Assert.Equal(headUserId, alert.UserId);
        Assert.Equal(sectionId, alert.SectionId);
    }

    [PostgresFact]
    public async Task Mapping_crud_enforces_concurrency_permissions_validation_and_audit_trail()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);
        var (deptId, activeSectionId, _, _, _) = await SeedSectionWithHeadAsync(uid);

        int inactiveSectionId;
        var testCode = $"ERP_TST_{uid}";
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var inactiveSection = new DocumentSection
            {
                Name = $"Inactive-{uid}",
                Code = $"IN{uid[..4]}",
                DepartmentId = deptId,
                IsActive = false
            };
            arrangeDb.DocumentSections.Add(inactiveSection);
            arrangeDb.TestDefinitions.Add(new TestDefinition
            {
                Code = testCode,
                DisplayName = $"ERP Test {uid}",
                SectionId = activeSectionId,
                IsActive = true
            });
            await arrangeDb.SaveChangesAsync();
            inactiveSectionId = inactiveSection.Id;
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;

        var adminJwt = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var qaJwt = await IssueTokenForRoleAsync(app, RoleType.Qa);
        var sectionHeadJwt = await IssueTokenForRoleAsync(app, RoleType.SectionHead);

        // Permission enforcement: Erp.Configure required; QA and SectionHead get 403.
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/erp/mappings", bearer: adminJwt)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/erp/mappings", bearer: qaJwt)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/erp/mappings", bearer: sectionHeadJwt)).StatusCode);

        // Create Plant mapping via HTTP, update with stale If-Match -> 409 Conflict, update with current If-Match -> 200 OK.
        var plantCreateResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/plants", bearer: adminJwt,
            body: new SaveErpPlantMappingRequest($"PL1_{uid}", activeSectionId));
        Assert.Equal(HttpStatusCode.OK, plantCreateResp.StatusCode);
        var plantDto = (await plantCreateResp.Content.ReadFromJsonAsync<ApiResponse<ErpPlantMappingDto>>(ApiJson))!.Data!;

        var staleResp = await SendAsync(
            http, HttpMethod.Put, $"/api/erp/mappings/plants/{plantDto.Id}", bearer: adminJwt,
            body: new SaveErpPlantMappingRequest($"PL1B_{uid}", activeSectionId), ifMatch: plantDto.Version + 99);
        Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);

        var okUpdateResp = await SendAsync(
            http, HttpMethod.Put, $"/api/erp/mappings/plants/{plantDto.Id}", bearer: adminJwt,
            body: new SaveErpPlantMappingRequest($"PL1B_{uid}", activeSectionId), ifMatch: plantDto.Version);
        Assert.Equal(HttpStatusCode.OK, okUpdateResp.StatusCode);

        // Validation: inactive section, unknown test code, invalid decision, and null-vs-non-null characteristic uniqueness.
        var inactiveResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/plants", bearer: adminJwt,
            body: new SaveErpPlantMappingRequest($"PL2_{uid}", inactiveSectionId));
        Assert.Equal(HttpStatusCode.BadRequest, inactiveResp.StatusCode);

        var badDecisionResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/decisions", bearer: adminJwt,
            body: new SaveErpDecisionMappingRequest("Pending", "UD01"));
        Assert.Equal(HttpStatusCode.BadRequest, badDecisionResp.StatusCode);

        var goodDecisionResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/decisions", bearer: adminJwt,
            body: new SaveErpDecisionMappingRequest("Approved", "A1"));
        Assert.Equal(HttpStatusCode.OK, goodDecisionResp.StatusCode);

        var badTestResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/characteristics", bearer: adminJwt,
            body: new SaveErpCharacteristicMappingRequest("NO_SUCH_TEST", null, "CH01"));
        Assert.Equal(HttpStatusCode.NotFound, badTestResp.StatusCode);

        var charNullParamResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/characteristics", bearer: adminJwt,
            body: new SaveErpCharacteristicMappingRequest(testCode, null, "CH_MAIN"));
        Assert.Equal(HttpStatusCode.OK, charNullParamResp.StatusCode);

        // Duplicate (testCode, null) rejected by partial unique check.
        var dupNullParamResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/characteristics", bearer: adminJwt,
            body: new SaveErpCharacteristicMappingRequest(testCode, null, "CH_DUP"));
        Assert.Equal(HttpStatusCode.BadRequest, dupNullParamResp.StatusCode);

        // (testCode, "pH") succeeds alongside (testCode, null).
        var charWithParamResp = await SendAsync(
            http, HttpMethod.Post, "/api/erp/mappings/characteristics", bearer: adminJwt,
            body: new SaveErpCharacteristicMappingRequest(testCode, "pH", "CH_PH"));
        Assert.Equal(HttpStatusCode.OK, charWithParamResp.StatusCode);

        // Deactivate and reactivate plant mapping.
        var deactResp = await SendAsync(http, HttpMethod.Post, $"/api/erp/mappings/plants/{plantDto.Id}/deactivate", bearer: adminJwt);
        Assert.Equal(HttpStatusCode.OK, deactResp.StatusCode);
        var reactResp = await SendAsync(http, HttpMethod.Post, $"/api/erp/mappings/plants/{plantDto.Id}/reactivate", bearer: adminJwt);
        Assert.Equal(HttpStatusCode.OK, reactResp.StatusCode);

        await using var assertDb = _fixture.CreateDbContext();
        var plantRow = await assertDb.ErpPlantMappings.AsNoTracking().SingleAsync(m => m.Id == plantDto.Id);
        Assert.Equal($"PL1B_{uid}", plantRow.Plant);
        Assert.True(plantRow.IsActive);

        var auditRows = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ErpPlantMapping) && a.EntityId == plantDto.Id.ToString())
            .ToListAsync();
        Assert.Contains(auditRows, a => a.Action == "Create");
        Assert.Contains(auditRows, a => a.Action == "Update");
        Assert.Contains(auditRows, a => a.Action == "ERP_PLANT_MAPPING_DEACTIVATED");
        Assert.Contains(auditRows, a => a.Action == "ERP_PLANT_MAPPING_REACTIVATED");
    }
}
