using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStabilityProtocols : Migration
    {
        private static readonly string[] ProtectedProtocolChildren =
            ["StabilityBatches", "StabilityStudyConditions", "StabilityTimePoints", "StabilityTimePointTests"];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Specifications_ItemId_TestCode_ParameterName_ProductionStag~",
                table: "Specifications");

            migrationBuilder.AddColumn<int>(
                name: "StabilityLimitSetId",
                table: "Specifications",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "StabilityProtocols",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Number = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    Title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    ItemId = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    StudyType = table.Column<int>(type: "integer", nullable: false),
                    Reason = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    AuthoredByUserId = table.Column<int>(type: "integer", nullable: true),
                    AuthoredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    AuthorSignatureId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ApprovalSignatureId = table.Column<int>(type: "integer", nullable: true),
                    DiscontinuedReason = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityProtocols", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_ElectronicSignatures_ApprovalSignatureId",
                        column: x => x.ApprovalSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_ElectronicSignatures_AuthorSignatureId",
                        column: x => x.AuthorSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_Items_ItemId",
                        column: x => x.ItemId,
                        principalTable: "Items",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_Users_ApprovedByUserId",
                        column: x => x.ApprovedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityProtocols_Users_AuthoredByUserId",
                        column: x => x.AuthoredByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityAmendments",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    Number = table.Column<int>(type: "integer", nullable: false),
                    Reason = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    ChangeJson = table.Column<string>(type: "text", nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    AuthoredByUserId = table.Column<int>(type: "integer", nullable: true),
                    AuthoredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    AuthorSignatureId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ApprovalSignatureId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityAmendments", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityAmendments_ElectronicSignatures_ApprovalSignatureId",
                        column: x => x.ApprovalSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityAmendments_ElectronicSignatures_AuthorSignatureId",
                        column: x => x.AuthorSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityAmendments_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityAmendments_Users_ApprovedByUserId",
                        column: x => x.ApprovedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityAmendments_Users_AuthoredByUserId",
                        column: x => x.AuthoredByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityBatches",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    BatchNumber = table.Column<string>(type: "text", nullable: false),
                    MfgDate = table.Column<DateOnly>(type: "date", nullable: true),
                    ExpDate = table.Column<DateOnly>(type: "date", nullable: true),
                    BatchSize = table.Column<string>(type: "text", nullable: true),
                    PackagingDescription = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityBatches", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityBatches_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityStudyConditions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    StorageConditionId = table.Column<int>(type: "integer", nullable: false),
                    Pack = table.Column<string>(type: "text", nullable: false),
                    Orientation = table.Column<string>(type: "text", nullable: true),
                    UnitsPerPullSpare = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityStudyConditions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityStudyConditions_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityStudyConditions_StorageConditions_StorageCondition~",
                        column: x => x.StorageConditionId,
                        principalTable: "StorageConditions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityLimitSets",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    Sequence = table.Column<int>(type: "integer", nullable: false),
                    CreatedByAmendmentId = table.Column<int>(type: "integer", nullable: true),
                    EffectiveFromUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityLimitSets", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityLimitSets_StabilityAmendments_CreatedByAmendmentId",
                        column: x => x.CreatedByAmendmentId,
                        principalTable: "StabilityAmendments",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityLimitSets_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityTimePoints",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    StudyConditionId = table.Column<int>(type: "integer", nullable: false),
                    Months = table.Column<int>(type: "integer", nullable: false),
                    WindowDaysBefore = table.Column<int>(type: "integer", nullable: false),
                    WindowDaysAfter = table.Column<int>(type: "integer", nullable: false),
                    UnitsRequired = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityTimePoints", x => x.Id);
                    table.CheckConstraint("CK_StabilityTimePoints_Months", " \"Months\" BETWEEN 0 AND 120 ");
                    table.CheckConstraint("CK_StabilityTimePoints_Window", " \"WindowDaysBefore\" BETWEEN 0 AND 60 AND \"WindowDaysAfter\" BETWEEN 0 AND 60 ");
                    table.ForeignKey(
                        name: "FK_StabilityTimePoints_StabilityStudyConditions_StudyCondition~",
                        column: x => x.StudyConditionId,
                        principalTable: "StabilityStudyConditions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityTimePointTests",
                columns: table => new
                {
                    TimePointId = table.Column<int>(type: "integer", nullable: false),
                    TestCode = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityTimePointTests", x => new { x.TimePointId, x.TestCode });
                    table.ForeignKey(
                        name: "FK_StabilityTimePointTests_StabilityTimePoints_TimePointId",
                        column: x => x.TimePointId,
                        principalTable: "StabilityTimePoints",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Specifications_ItemId_TestCode_ParameterName_ProductionStag~",
                table: "Specifications",
                columns: new[] { "ItemId", "TestCode", "ParameterName", "ProductionStageRole", "Grade", "RelatedSubstanceRow", "HplcMethodImpurityId", "StabilityLimitSetId" },
                unique: true,
                filter: "\"IsRetired\" = false")
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "IX_Specifications_StabilityLimitSetId",
                table: "Specifications",
                column: "StabilityLimitSetId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityAmendments_ApprovalSignatureId",
                table: "StabilityAmendments",
                column: "ApprovalSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityAmendments_ApprovedByUserId",
                table: "StabilityAmendments",
                column: "ApprovedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityAmendments_AuthoredByUserId",
                table: "StabilityAmendments",
                column: "AuthoredByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityAmendments_AuthorSignatureId",
                table: "StabilityAmendments",
                column: "AuthorSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityAmendments_ProtocolId_Number",
                table: "StabilityAmendments",
                columns: new[] { "ProtocolId", "Number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityBatches_ProtocolId",
                table: "StabilityBatches",
                column: "ProtocolId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityLimitSets_CreatedByAmendmentId",
                table: "StabilityLimitSets",
                column: "CreatedByAmendmentId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityLimitSets_ProtocolId_Sequence",
                table: "StabilityLimitSets",
                columns: new[] { "ProtocolId", "Sequence" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_ApprovalSignatureId",
                table: "StabilityProtocols",
                column: "ApprovalSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_ApprovedByUserId",
                table: "StabilityProtocols",
                column: "ApprovedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_AuthoredByUserId",
                table: "StabilityProtocols",
                column: "AuthoredByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_AuthorSignatureId",
                table: "StabilityProtocols",
                column: "AuthorSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_ItemId",
                table: "StabilityProtocols",
                column: "ItemId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_Number",
                table: "StabilityProtocols",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityProtocols_SectionId",
                table: "StabilityProtocols",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityStudyConditions_ProtocolId",
                table: "StabilityStudyConditions",
                column: "ProtocolId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityStudyConditions_StorageConditionId",
                table: "StabilityStudyConditions",
                column: "StorageConditionId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityTimePoints_StudyConditionId_Months",
                table: "StabilityTimePoints",
                columns: new[] { "StudyConditionId", "Months" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_Specifications_StabilityLimitSets_StabilityLimitSetId",
                table: "Specifications",
                column: "StabilityLimitSetId",
                principalTable: "StabilityLimitSets",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql("""
                CREATE FUNCTION stability_protect_specification() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                    IF OLD."StabilityLimitSetId" IS NOT NULL THEN
                        RAISE EXCEPTION 'Stability limit specifications are immutable' USING ERRCODE = '55000';
                    END IF;
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    IF NEW."StabilityLimitSetId" IS NOT NULL THEN
                        RAISE EXCEPTION 'Insert a new specification to create a stability limit' USING ERRCODE = '55000';
                    END IF;
                    RETURN NEW;
                END $$;

                CREATE FUNCTION stability_child_protocol(child_table text, child_row jsonb) RETURNS integer
                LANGUAGE sql STABLE AS $$
                    SELECT CASE child_table
                        WHEN 'StabilityTimePoints' THEN (
                            SELECT c."ProtocolId" FROM "StabilityStudyConditions" c
                            WHERE c."Id" = (child_row ->> 'StudyConditionId')::integer)
                        WHEN 'StabilityTimePointTests' THEN (
                            SELECT c."ProtocolId" FROM "StabilityTimePoints" p
                            JOIN "StabilityStudyConditions" c ON c."Id" = p."StudyConditionId"
                            WHERE p."Id" = (child_row ->> 'TimePointId')::integer)
                        ELSE (child_row ->> 'ProtocolId')::integer END;
                $$;

                CREATE FUNCTION stability_protect_protocol_child() RETURNS trigger
                LANGUAGE plpgsql AS $$
                DECLARE
                    old_protocol integer := stability_child_protocol(TG_TABLE_NAME, to_jsonb(OLD));
                    new_protocol integer;
                    amendment_setting text := current_setting('app.stability_amendment', true);
                    protocol_record record;
                BEGIN
                    IF TG_OP = 'UPDATE' THEN
                        new_protocol := stability_child_protocol(TG_TABLE_NAME, to_jsonb(NEW));
                    END IF;
                    FOR protocol_record IN
                        SELECT p."Id", p."Status"
                        FROM "StabilityProtocols" p
                        WHERE p."Id" IN (old_protocol, new_protocol)
                        ORDER BY p."Id"
                        FOR SHARE
                    LOOP
                        IF protocol_record."Status" >= 2 AND (
                            protocol_record."Status" <> 2 OR NOT EXISTS (
                                SELECT 1 FROM "StabilityAmendments" a
                                WHERE a."Id"::text = amendment_setting
                                  AND a."ProtocolId" = protocol_record."Id" AND a."Status" = 2
                            )
                        ) THEN
                            RAISE EXCEPTION 'Approved stability protocol details are immutable without an approved amendment'
                                USING ERRCODE = '55000';
                        END IF;
                    END LOOP;
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END $$;
                """);

            migrationBuilder.Sql("""
                CREATE TRIGGER trg_specifications_immutable BEFORE UPDATE OR DELETE ON "Specifications"
                    FOR EACH ROW EXECUTE FUNCTION stability_protect_specification();
                CREATE TRIGGER trg_specifications_no_truncate BEFORE TRUNCATE ON "Specifications"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);

            foreach (var table in ProtectedProtocolChildren)
            {
                var name = table.ToLowerInvariant();
                migrationBuilder.Sql($"""
                    CREATE TRIGGER trg_{name}_immutable BEFORE UPDATE OR DELETE ON "{table}"
                        FOR EACH ROW EXECUTE FUNCTION stability_protect_protocol_child();
                    CREATE TRIGGER trg_{name}_no_truncate BEFORE TRUNCATE ON "{table}"
                        FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                    """);
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "StabilityProtocols")
                        OR EXISTS (SELECT 1 FROM "Specifications" WHERE "StabilityLimitSetId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot roll back the stability schema while approved or draft study records exist';
                    END IF;
                END $$;
                DROP TRIGGER trg_specifications_immutable ON "Specifications";
                DROP TRIGGER trg_specifications_no_truncate ON "Specifications";
                DROP FUNCTION stability_protect_specification();
                """);

            foreach (var table in ProtectedProtocolChildren)
                migrationBuilder.Sql($"""DROP TRIGGER trg_{table.ToLowerInvariant()}_immutable ON "{table}";""");

            migrationBuilder.Sql("""
                DROP FUNCTION stability_protect_protocol_child();
                DROP FUNCTION stability_child_protocol(text, jsonb);
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_Specifications_StabilityLimitSets_StabilityLimitSetId",
                table: "Specifications");

            migrationBuilder.DropTable(
                name: "StabilityBatches");

            migrationBuilder.DropTable(
                name: "StabilityLimitSets");

            migrationBuilder.DropTable(
                name: "StabilityTimePointTests");

            migrationBuilder.DropTable(
                name: "StabilityAmendments");

            migrationBuilder.DropTable(
                name: "StabilityTimePoints");

            migrationBuilder.DropTable(
                name: "StabilityStudyConditions");

            migrationBuilder.DropTable(
                name: "StabilityProtocols");

            migrationBuilder.DropIndex(
                name: "IX_Specifications_ItemId_TestCode_ParameterName_ProductionStag~",
                table: "Specifications");

            migrationBuilder.DropIndex(
                name: "IX_Specifications_StabilityLimitSetId",
                table: "Specifications");

            migrationBuilder.DropColumn(
                name: "StabilityLimitSetId",
                table: "Specifications");

            migrationBuilder.CreateIndex(
                name: "IX_Specifications_ItemId_TestCode_ParameterName_ProductionStag~",
                table: "Specifications",
                columns: new[] { "ItemId", "TestCode", "ParameterName", "ProductionStageRole", "Grade", "RelatedSubstanceRow", "HplcMethodImpurityId" },
                unique: true,
                filter: "\"IsRetired\" = false")
                .Annotation("Npgsql:NullsDistinct", false);
        }
    }
}
