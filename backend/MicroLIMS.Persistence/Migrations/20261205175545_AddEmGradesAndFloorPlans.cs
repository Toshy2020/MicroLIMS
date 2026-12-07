using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddEmGradesAndFloorPlans : Migration
    {
        private const string Process = "Migration AddEmGradesAndFloorPlans";
        private static readonly string[] Codes = ["EmAnalytics.View", "EmAnalytics.Configure"];

        private const string PreserveOosTriggers = """
            CREATE OR REPLACE TRIGGER trg_oosinvestigations_immutable
            BEFORE DELETE ON "OosInvestigations"
            FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();
            CREATE OR REPLACE TRIGGER trg_oosinvestigations_no_truncate
            BEFORE TRUNCATE ON "OosInvestigations"
            FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
            CREATE OR REPLACE TRIGGER trg_oosinvestigationresults_immutable
            BEFORE UPDATE OR DELETE ON "OosInvestigationResults"
            FOR EACH ROW EXECUTE FUNCTION prevent_oos_investigation_result_modification();
            CREATE OR REPLACE TRIGGER trg_oosinvestigationresults_no_truncate
            BEFORE TRUNCATE ON "OosInvestigationResults"
            FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_OosInvestigations_SampleId_SectionId_Kind",
                table: "OosInvestigations");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigationResults_InvestigationId_TestOrderId",
                table: "OosInvestigationResults");

            migrationBuilder.AddColumn<int>(
                name: "GradeId",
                table: "Rooms",
                type: "integer",
                nullable: true);

            migrationBuilder.AlterColumn<int>(
                name: "OpenedByUserId",
                table: "OosInvestigations",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.AddColumn<int>(
                name: "RoomId",
                table: "OosInvestigations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SourceRef",
                table: "OosInvestigations",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "SampleLocationId",
                table: "OosInvestigationResults",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ReadingStatusAtOpening",
                table: "OosInvestigationResults",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "EmAreas",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: true),
                    ConfirmMarkers = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmAreas", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmAreas_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmGradeMappingCompletions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false),
                    CompletedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmGradeMappingCompletions", x => x.Id);
                    table.CheckConstraint("CK_EmGradeMappingCompletions_Singleton", "\"Id\" = 1");
                });

            migrationBuilder.CreateTable(
                name: "EmGrades",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    Order = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmGrades", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "EmAreaDrawings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    AreaId = table.Column<int>(type: "integer", nullable: false),
                    VersionNo = table.Column<int>(type: "integer", nullable: false),
                    StorageKey = table.Column<string>(type: "text", nullable: false),
                    ContentType = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    Width = table.Column<int>(type: "integer", nullable: false),
                    Height = table.Column<int>(type: "integer", nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    UploadedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UploadedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmAreaDrawings", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmAreaDrawings_EmAreas_AreaId",
                        column: x => x.AreaId,
                        principalTable: "EmAreas",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmAreaDrawings_Users_UploadedByUserId",
                        column: x => x.UploadedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmMarkers",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    AreaId = table.Column<int>(type: "integer", nullable: false),
                    RoomId = table.Column<int>(type: "integer", nullable: true),
                    WaterSamplingPointId = table.Column<int>(type: "integer", nullable: true),
                    X = table.Column<decimal>(type: "numeric", nullable: false),
                    Y = table.Column<decimal>(type: "numeric", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmMarkers", x => x.Id);
                    table.CheckConstraint("CK_EmMarkers_Position", "\"X\" BETWEEN 0 AND 1 AND \"Y\" BETWEEN 0 AND 1");
                    table.CheckConstraint("CK_EmMarkers_Target", "(\"RoomId\" IS NULL) <> (\"WaterSamplingPointId\" IS NULL)");
                    table.ForeignKey(
                        name: "FK_EmMarkers_EmAreas_AreaId",
                        column: x => x.AreaId,
                        principalTable: "EmAreas",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmMarkers_Rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "Rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmMarkers_WaterSamplingPoints_WaterSamplingPointId",
                        column: x => x.WaterSamplingPointId,
                        principalTable: "WaterSamplingPoints",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmGradeMappings",
                columns: table => new
                {
                    Text = table.Column<string>(type: "text", nullable: false),
                    GradeId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmGradeMappings", x => x.Text);
                    table.ForeignKey(
                        name: "FK_EmGradeMappings_EmGrades_GradeId",
                        column: x => x.GradeId,
                        principalTable: "EmGrades",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Rooms_GradeId",
                table: "Rooms",
                column: "GradeId");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigations_RoomId_SourceRef",
                table: "OosInvestigations",
                columns: new[] { "RoomId", "SourceRef" },
                unique: true,
                filter: "\"SourceRef\" IS NOT NULL AND \"Status\" <> 3");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigations_SampleId_SectionId_Kind",
                table: "OosInvestigations",
                columns: new[] { "SampleId", "SectionId", "Kind" },
                unique: true,
                filter: "\"SourceRef\" IS NULL AND \"Status\" <> 3");

            migrationBuilder.AddCheckConstraint(
                name: "CK_OosInvestigations_ExcursionSource",
                table: "OosInvestigations",
                sql: "(\"RoomId\" IS NULL AND \"SourceRef\" IS NULL AND \"OpenedByUserId\" IS NOT NULL) OR (\"Kind\" = 1 AND \"RoomId\" IS NOT NULL AND \"SourceRef\" IS NOT NULL)");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigationResults_InvestigationId_SampleLocationId",
                table: "OosInvestigationResults",
                columns: new[] { "InvestigationId", "SampleLocationId" },
                unique: true,
                filter: "\"SampleLocationId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigationResults_InvestigationId_TestOrderId",
                table: "OosInvestigationResults",
                columns: new[] { "InvestigationId", "TestOrderId" },
                unique: true,
                filter: "\"SampleLocationId\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigationResults_SampleLocationId",
                table: "OosInvestigationResults",
                column: "SampleLocationId");

            migrationBuilder.CreateIndex(
                name: "IX_EmAreaDrawings_AreaId_VersionNo",
                table: "EmAreaDrawings",
                columns: new[] { "AreaId", "VersionNo" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmAreaDrawings_UploadedByUserId",
                table: "EmAreaDrawings",
                column: "UploadedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_EmAreas_SectionId",
                table: "EmAreas",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_EmGradeMappings_GradeId",
                table: "EmGradeMappings",
                column: "GradeId");

            migrationBuilder.CreateIndex(
                name: "IX_EmGrades_Name",
                table: "EmGrades",
                column: "Name",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmMarkers_AreaId_RoomId",
                table: "EmMarkers",
                columns: new[] { "AreaId", "RoomId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmMarkers_AreaId_WaterSamplingPointId",
                table: "EmMarkers",
                columns: new[] { "AreaId", "WaterSamplingPointId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmMarkers_RoomId",
                table: "EmMarkers",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_EmMarkers_WaterSamplingPointId",
                table: "EmMarkers",
                column: "WaterSamplingPointId");

            migrationBuilder.AddForeignKey(
                name: "FK_OosInvestigationResults_SampleLocations_SampleLocationId",
                table: "OosInvestigationResults",
                column: "SampleLocationId",
                principalTable: "SampleLocations",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_OosInvestigations_Rooms_RoomId",
                table: "OosInvestigations",
                column: "RoomId",
                principalTable: "Rooms",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_Rooms_EmGrades_GradeId",
                table: "Rooms",
                column: "GradeId",
                principalTable: "EmGrades",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql(PreserveOosTriggers);
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_emareadrawings_immutable
                BEFORE UPDATE OR DELETE ON "EmAreaDrawings"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_emareadrawings_no_truncate
                BEFORE TRUNCATE ON "EmAreaDrawings"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, TRUE
                FROM (VALUES
                    ('EmAnalytics.View', 'View environmental monitoring analytics.'),
                    ('EmAnalytics.Configure', 'Configure environmental monitoring grades and floor plans.')
                ) AS v(code, description)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);
                """);
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" IN (1, 2, 3, 4, 5) AND ro."IsSystemRole" """,
                ["EmAnalytics.View"], Process, "EM analytics read grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 1 AND ro."IsSystemRole" """,
                ["EmAnalytics.Configure"], Process, "EM analytics configuration grant"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Refuse before permission or schema changes can discard lane data.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "EmGrades", "EmGradeMappings", "EmGradeMappingCompletions", "Rooms",
                        "EmAreas", "EmAreaDrawings", "EmMarkers", "OosInvestigations", "OosInvestigationResults"
                        IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "EmGrades")
                       OR EXISTS (SELECT 1 FROM "EmGradeMappings")
                       OR EXISTS (SELECT 1 FROM "EmGradeMappingCompletions")
                       OR EXISTS (SELECT 1 FROM "Rooms" WHERE "GradeId" IS NOT NULL)
                       OR EXISTS (SELECT 1 FROM "EmAreas")
                       OR EXISTS (SELECT 1 FROM "EmAreaDrawings")
                       OR EXISTS (SELECT 1 FROM "EmMarkers")
                       OR EXISTS (SELECT 1 FROM "OosInvestigations" WHERE "SourceRef" IS NOT NULL OR "RoomId" IS NOT NULL)
                       OR EXISTS (SELECT 1 FROM "OosInvestigationResults"
                           WHERE "SampleLocationId" IS NOT NULL OR "ReadingStatusAtOpening" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot roll back EM analytics while lane data exists.';
                    END IF;
                END;
                $$;
                """);

            migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)", "EM analytics permissions rolled back"));
            migrationBuilder.Sql("""DELETE FROM "Permissions" WHERE "Code" IN ('EmAnalytics.View', 'EmAnalytics.Configure');""");

            migrationBuilder.DropForeignKey(
                name: "FK_OosInvestigationResults_SampleLocations_SampleLocationId",
                table: "OosInvestigationResults");

            migrationBuilder.DropForeignKey(
                name: "FK_OosInvestigations_Rooms_RoomId",
                table: "OosInvestigations");

            migrationBuilder.DropForeignKey(
                name: "FK_Rooms_EmGrades_GradeId",
                table: "Rooms");

            migrationBuilder.DropTable(
                name: "EmAreaDrawings");

            migrationBuilder.DropTable(
                name: "EmGradeMappingCompletions");

            migrationBuilder.DropTable(
                name: "EmGradeMappings");

            migrationBuilder.DropTable(
                name: "EmMarkers");

            migrationBuilder.DropTable(
                name: "EmGrades");

            migrationBuilder.DropTable(
                name: "EmAreas");

            migrationBuilder.DropIndex(
                name: "IX_Rooms_GradeId",
                table: "Rooms");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigations_RoomId_SourceRef",
                table: "OosInvestigations");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigations_SampleId_SectionId_Kind",
                table: "OosInvestigations");

            migrationBuilder.DropCheckConstraint(
                name: "CK_OosInvestigations_ExcursionSource",
                table: "OosInvestigations");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigationResults_InvestigationId_SampleLocationId",
                table: "OosInvestigationResults");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigationResults_InvestigationId_TestOrderId",
                table: "OosInvestigationResults");

            migrationBuilder.DropIndex(
                name: "IX_OosInvestigationResults_SampleLocationId",
                table: "OosInvestigationResults");

            migrationBuilder.DropColumn(
                name: "GradeId",
                table: "Rooms");

            migrationBuilder.DropColumn(
                name: "RoomId",
                table: "OosInvestigations");

            migrationBuilder.DropColumn(
                name: "SourceRef",
                table: "OosInvestigations");

            migrationBuilder.DropColumn(
                name: "ReadingStatusAtOpening",
                table: "OosInvestigationResults");

            migrationBuilder.DropColumn(
                name: "SampleLocationId",
                table: "OosInvestigationResults");

            migrationBuilder.AlterColumn<int>(
                name: "OpenedByUserId",
                table: "OosInvestigations",
                type: "integer",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigations_SampleId_SectionId_Kind",
                table: "OosInvestigations",
                columns: new[] { "SampleId", "SectionId", "Kind" },
                unique: true,
                filter: "\"Status\" <> 3");

            migrationBuilder.CreateIndex(
                name: "IX_OosInvestigationResults_InvestigationId_TestOrderId",
                table: "OosInvestigationResults",
                columns: new[] { "InvestigationId", "TestOrderId" },
                unique: true);
            migrationBuilder.Sql(PreserveOosTriggers);
        }
    }
}
