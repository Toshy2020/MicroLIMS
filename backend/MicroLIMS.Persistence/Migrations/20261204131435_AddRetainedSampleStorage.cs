using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRetainedSampleStorage : Migration
    {
        private const string Process = "Migration AddRetainedSampleStorage";
        private static readonly string[] RetentionCodes =
        [
            "Retention.View",
            "Retention.Move",
            "Retention.Manage",
            "Retention.ApproveDisposal"
        ];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "StorageLocations",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Code = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Level = table.Column<int>(type: "integer", nullable: false),
                    ParentId = table.Column<int>(type: "integer", nullable: true),
                    EquipmentId = table.Column<int>(type: "integer", nullable: true),
                    GridRows = table.Column<int>(type: "integer", nullable: true),
                    GridColumns = table.Column<int>(type: "integer", nullable: true),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    StorageCondition = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Notes = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StorageLocations", x => x.Id);
                    table.CheckConstraint("CK_StorageLocations_GridColumns", "\"GridColumns\" IS NULL OR (\"GridColumns\" BETWEEN 1 AND 30)");
                    table.CheckConstraint("CK_StorageLocations_GridRows", "\"GridRows\" IS NULL OR (\"GridRows\" BETWEEN 1 AND 26)");
                    table.ForeignKey(
                        name: "FK_StorageLocations_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StorageLocations_EquipmentInventories_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "EquipmentInventories",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StorageLocations_StorageLocations_ParentId",
                        column: x => x.ParentId,
                        principalTable: "StorageLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StorageLocations_Users_CreatedByUserId",
                        column: x => x.CreatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "RetainedSamples",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Number = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    SampleId = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    InitialQuantity = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: false),
                    RemainingQuantity = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: false),
                    Unit = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    LocationId = table.Column<int>(type: "integer", nullable: true),
                    Position = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    RetentionEndDate = table.Column<DateOnly>(type: "date", nullable: true),
                    RetentionRuleId = table.Column<int>(type: "integer", nullable: true),
                    LastCheckedOutAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    LastCheckedOutByUserId = table.Column<int>(type: "integer", nullable: true),
                    RegisteredAtReceipt = table.Column<bool>(type: "boolean", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RetainedSamples", x => x.Id);
                    table.CheckConstraint("CK_RetainedSamples_InitialQuantity", "\"InitialQuantity\" > 0");
                    table.CheckConstraint("CK_RetainedSamples_RemainingQuantity", "\"RemainingQuantity\" >= 0");
                    table.ForeignKey(
                        name: "FK_RetainedSamples_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSamples_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSamples_StorageLocations_LocationId",
                        column: x => x.LocationId,
                        principalTable: "StorageLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSamples_Users_CreatedByUserId",
                        column: x => x.CreatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSamples_Users_LastCheckedOutByUserId",
                        column: x => x.LastCheckedOutByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "RetainedSampleEvents",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RetainedSampleId = table.Column<int>(type: "integer", nullable: false),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    ActorUserId = table.Column<int>(type: "integer", nullable: false),
                    OccurredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    FromLocationId = table.Column<int>(type: "integer", nullable: true),
                    FromPosition = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    ToLocationId = table.Column<int>(type: "integer", nullable: true),
                    ToPosition = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    FromUserId = table.Column<int>(type: "integer", nullable: true),
                    ToUserId = table.Column<int>(type: "integer", nullable: true),
                    ToSectionId = table.Column<int>(type: "integer", nullable: true),
                    Purpose = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    CorrectsEventId = table.Column<int>(type: "integer", nullable: true),
                    QuantityDelta = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: true),
                    Reason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    OosInvestigationId = table.Column<int>(type: "integer", nullable: true),
                    DisposalAuthorizationId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RetainedSampleEvents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_DocumentSections_ToSectionId",
                        column: x => x.ToSectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_OosInvestigations_OosInvestigationId",
                        column: x => x.OosInvestigationId,
                        principalTable: "OosInvestigations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_RetainedSampleEvents_CorrectsEventId",
                        column: x => x.CorrectsEventId,
                        principalTable: "RetainedSampleEvents",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_RetainedSamples_RetainedSampleId",
                        column: x => x.RetainedSampleId,
                        principalTable: "RetainedSamples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_StorageLocations_FromLocationId",
                        column: x => x.FromLocationId,
                        principalTable: "StorageLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_StorageLocations_ToLocationId",
                        column: x => x.ToLocationId,
                        principalTable: "StorageLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_Users_ActorUserId",
                        column: x => x.ActorUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_Users_FromUserId",
                        column: x => x.FromUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetainedSampleEvents_Users_ToUserId",
                        column: x => x.ToUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_ActorUserId",
                table: "RetainedSampleEvents",
                column: "ActorUserId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_CorrectsEventId",
                table: "RetainedSampleEvents",
                column: "CorrectsEventId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_FromLocationId",
                table: "RetainedSampleEvents",
                column: "FromLocationId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_FromUserId",
                table: "RetainedSampleEvents",
                column: "FromUserId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_OosInvestigationId",
                table: "RetainedSampleEvents",
                column: "OosInvestigationId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_RetainedSampleId_OccurredAtUtc",
                table: "RetainedSampleEvents",
                columns: new[] { "RetainedSampleId", "OccurredAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_ToLocationId",
                table: "RetainedSampleEvents",
                column: "ToLocationId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_ToSectionId",
                table: "RetainedSampleEvents",
                column: "ToSectionId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_ToUserId",
                table: "RetainedSampleEvents",
                column: "ToUserId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_CreatedByUserId",
                table: "RetainedSamples",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_LastCheckedOutByUserId",
                table: "RetainedSamples",
                column: "LastCheckedOutByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_LocationId_Position",
                table: "RetainedSamples",
                columns: new[] { "LocationId", "Position" },
                unique: true,
                filter: "\"Status\" <> 4 AND \"LocationId\" IS NOT NULL AND \"Position\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_Number",
                table: "RetainedSamples",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_SampleId",
                table: "RetainedSamples",
                column: "SampleId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_SectionId",
                table: "RetainedSamples",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_StorageLocations_Code",
                table: "StorageLocations",
                column: "Code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StorageLocations_CreatedByUserId",
                table: "StorageLocations",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StorageLocations_EquipmentId",
                table: "StorageLocations",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_StorageLocations_ParentId",
                table: "StorageLocations",
                column: "ParentId");

            migrationBuilder.CreateIndex(
                name: "IX_StorageLocations_SectionId",
                table: "StorageLocations",
                column: "SectionId");

            migrationBuilder.Sql("""
                CREATE TRIGGER trg_retainedsampleevents_immutable
                BEFORE UPDATE OR DELETE ON "RetainedSampleEvents"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_retainedsampleevents_no_truncate
                BEFORE TRUNCATE ON "RetainedSampleEvents"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                INSERT INTO "LabelFormats" ("EntityType", "WidthMm", "HeightMm", "Layout", "DefaultCopies")
                SELECT v.entity_type, v.width_mm, v.height_mm, v.layout, v.default_copies
                FROM (VALUES
                    (7, 50.00, 25.00, 1, 1),
                    (8, 50.00, 25.00, 1, 1)
                ) AS v(entity_type, width_mm, height_mm, layout, default_copies)
                WHERE NOT EXISTS (SELECT 1 FROM "LabelFormats" f WHERE f."EntityType" = v.entity_type);

                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Retention.View', 'View retained samples, storage locations and custody logs.', TRUE),
                    ('Retention.Move', 'Register and move retained samples and record withdrawals.', TRUE),
                    ('Retention.Manage', 'Manage retained sample storage locations.', TRUE),
                    ('Retention.ApproveDisposal', 'Approve retained sample disposal authorizations (QA only).', FALSE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);

                UPDATE "Permissions" p
                SET "Description" = v.description, "IsEnforced" = v.enforced
                FROM (VALUES
                    ('Retention.View', 'View retained samples, storage locations and custody logs.', TRUE),
                    ('Retention.Move', 'Register and move retained samples and record withdrawals.', TRUE),
                    ('Retention.Manage', 'Manage retained sample storage locations.', TRUE),
                    ('Retention.ApproveDisposal', 'Approve retained sample disposal authorizations (QA only).', FALSE)
                ) AS v(code, description, enforced)
                WHERE p."Code" = v.code
                  AND (p."Description" IS DISTINCT FROM v.description OR p."IsEnforced" IS DISTINCT FROM v.enforced);
                """);

            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 1 AND ro."IsSystemRole" """,
                ["Retention.View", "Retention.Move", "Retention.Manage"], Process, "Section Head retention grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 3 AND ro."IsSystemRole" """,
                ["Retention.View", "Retention.Move"], Process, "Analyst retention grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" IN (2, 4) AND ro."IsSystemRole" """,
                ["Retention.View"], Process, "Reviewer and QC Manager retention read grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 5 AND ro."IsSystemRole" """,
                ["Retention.View", "Retention.ApproveDisposal"], Process, "QA retention grants"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_retainedsampleevents_immutable ON "RetainedSampleEvents";
                DROP TRIGGER IF EXISTS trg_retainedsampleevents_no_truncate ON "RetainedSampleEvents";
                DELETE FROM "LabelFormats" WHERE "EntityType" IN (7, 8);
                """);

            migrationBuilder.Sql(RoleGrantSql.Revoke(
                RetentionCodes,
                Process + " (Down)",
                "Retention permissions rolled back (migration Down)"));

            migrationBuilder.Sql("""
                DELETE FROM "Permissions" WHERE "Code" IN ('Retention.View', 'Retention.Move', 'Retention.Manage', 'Retention.ApproveDisposal');
                """);

            migrationBuilder.DropTable(
                name: "RetainedSampleEvents");

            migrationBuilder.DropTable(
                name: "RetainedSamples");

            migrationBuilder.DropTable(
                name: "StorageLocations");
        }
    }
}
