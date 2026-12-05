using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddMicrobialIdentification : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Genus",
                table: "Organisms",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddUniqueConstraint(
                name: "AK_WorkflowStepResults_Id_TestOrderId",
                table: "WorkflowStepResults",
                columns: new[] { "Id", "TestOrderId" });

            migrationBuilder.AddUniqueConstraint(
                name: "AK_SampleLocations_Id_TestOrderId",
                table: "SampleLocations",
                columns: new[] { "Id", "TestOrderId" });

            migrationBuilder.CreateTable(
                name: "IdentificationAttempts",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IsolateId = table.Column<int>(type: "integer", nullable: false),
                    Method = table.Column<int>(type: "integer", nullable: false),
                    ReportedName = table.Column<string>(type: "text", nullable: true),
                    OrganismId = table.Column<int>(type: "integer", nullable: true),
                    GenusOnly = table.Column<string>(type: "text", nullable: true),
                    Confidence = table.Column<decimal>(type: "numeric", nullable: true),
                    ConfidenceText = table.Column<string>(type: "text", nullable: true),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    AnalystChoice = table.Column<int>(type: "integer", nullable: true),
                    ChoiceReason = table.Column<string>(type: "text", nullable: true),
                    ConfirmedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ConfirmedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    RecordedByUserId = table.Column<int>(type: "integer", nullable: false),
                    RecordedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    RawSha256 = table.Column<string>(type: "text", nullable: true),
                    IngestVersionId = table.Column<int>(type: "integer", nullable: true),
                    EntryReason = table.Column<string>(type: "text", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_IdentificationAttempts", x => x.Id);
                    table.CheckConstraint("CK_IdentificationAttempts_ConfidenceRange", "\"Confidence\" BETWEEN 0 AND 100");
                    table.UniqueConstraint("AK_IdentificationAttempts_Id_IsolateId", x => new { x.Id, x.IsolateId });
                    table.ForeignKey(
                        name: "FK_IdentificationAttempts_InstrumentIngestVersions_IngestVersi~",
                        column: x => x.IngestVersionId,
                        principalTable: "InstrumentIngestVersions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_IdentificationAttempts_Organisms_OrganismId",
                        column: x => x.OrganismId,
                        principalTable: "Organisms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_IdentificationAttempts_Users_ConfirmedByUserId",
                        column: x => x.ConfirmedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_IdentificationAttempts_Users_RecordedByUserId",
                        column: x => x.RecordedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Isolates",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Number = table.Column<string>(type: "text", nullable: false),
                    TestOrderId = table.Column<int>(type: "integer", nullable: false),
                    WorkflowStepResultId = table.Column<int>(type: "integer", nullable: true),
                    SampleLocationId = table.Column<int>(type: "integer", nullable: true),
                    ParentIsolateId = table.Column<int>(type: "integer", nullable: true),
                    Medium = table.Column<string>(type: "text", nullable: true),
                    PlateRef = table.Column<string>(type: "text", nullable: true),
                    ColonyDescription = table.Column<string>(type: "text", nullable: false),
                    PickedByUserId = table.Column<int>(type: "integer", nullable: false),
                    PickedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    VoidedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    VoidedByUserId = table.Column<int>(type: "integer", nullable: true),
                    VoidReason = table.Column<string>(type: "text", nullable: true),
                    FinalAttemptId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Isolates", x => x.Id);
                    table.CheckConstraint("CK_Isolates_ExactlyOneSource", "num_nonnulls(\"WorkflowStepResultId\", \"SampleLocationId\") = 1");
                    table.ForeignKey(
                        name: "FK_Isolates_IdentificationAttempts_FinalAttemptId_Id",
                        columns: x => new { x.FinalAttemptId, x.Id },
                        principalTable: "IdentificationAttempts",
                        principalColumns: new[] { "Id", "IsolateId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_Isolates_ParentIsolateId",
                        column: x => x.ParentIsolateId,
                        principalTable: "Isolates",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_SampleLocations_SampleLocationId_TestOrderId",
                        columns: x => new { x.SampleLocationId, x.TestOrderId },
                        principalTable: "SampleLocations",
                        principalColumns: new[] { "Id", "TestOrderId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_TestOrders_TestOrderId",
                        column: x => x.TestOrderId,
                        principalTable: "TestOrders",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_Users_PickedByUserId",
                        column: x => x.PickedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_Users_VoidedByUserId",
                        column: x => x.VoidedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Isolates_WorkflowStepResults_WorkflowStepResultId_TestOrder~",
                        columns: x => new { x.WorkflowStepResultId, x.TestOrderId },
                        principalTable: "WorkflowStepResults",
                        principalColumns: new[] { "Id", "TestOrderId" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "KitIdentifications",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IdentificationAttemptId = table.Column<int>(type: "integer", nullable: false),
                    KitName = table.Column<string>(type: "text", nullable: false),
                    KitLot = table.Column<string>(type: "text", nullable: false),
                    ProfileNumber = table.Column<string>(type: "text", nullable: false),
                    PercentId = table.Column<decimal>(type: "numeric", nullable: true),
                    KitComment = table.Column<string>(type: "text", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_KitIdentifications", x => x.Id);
                    table.CheckConstraint("CK_KitIdentifications_PercentIdRange", "\"PercentId\" BETWEEN 0 AND 100");
                    table.ForeignKey(
                        name: "FK_KitIdentifications_IdentificationAttempts_IdentificationAtt~",
                        column: x => x.IdentificationAttemptId,
                        principalTable: "IdentificationAttempts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SimpleTestResults",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IdentificationAttemptId = table.Column<int>(type: "integer", nullable: false),
                    TestType = table.Column<int>(type: "integer", nullable: false),
                    Result = table.Column<string>(type: "text", nullable: false),
                    Morphology = table.Column<string>(type: "text", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SimpleTestResults", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SimpleTestResults_IdentificationAttempts_IdentificationAtte~",
                        column: x => x.IdentificationAttemptId,
                        principalTable: "IdentificationAttempts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "VitekIdentifications",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IdentificationAttemptId = table.Column<int>(type: "integer", nullable: false),
                    CardType = table.Column<string>(type: "text", nullable: false),
                    Bionumber = table.Column<string>(type: "text", nullable: true),
                    Probability = table.Column<decimal>(type: "numeric", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_VitekIdentifications", x => x.Id);
                    table.CheckConstraint("CK_VitekIdentifications_ProbabilityRange", "\"Probability\" BETWEEN 0 AND 100");
                    table.ForeignKey(
                        name: "FK_VitekIdentifications_IdentificationAttempts_IdentificationA~",
                        column: x => x.IdentificationAttemptId,
                        principalTable: "IdentificationAttempts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_ConfirmedByUserId",
                table: "IdentificationAttempts",
                column: "ConfirmedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_IngestVersionId",
                table: "IdentificationAttempts",
                column: "IngestVersionId");

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_IsolateId",
                table: "IdentificationAttempts",
                column: "IsolateId");

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_OrganismId",
                table: "IdentificationAttempts",
                column: "OrganismId");

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_RecordedByUserId",
                table: "IdentificationAttempts",
                column: "RecordedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_FinalAttemptId_Id",
                table: "Isolates",
                columns: new[] { "FinalAttemptId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_Number",
                table: "Isolates",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_ParentIsolateId",
                table: "Isolates",
                column: "ParentIsolateId");

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_PickedByUserId",
                table: "Isolates",
                column: "PickedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_SampleLocationId_TestOrderId",
                table: "Isolates",
                columns: new[] { "SampleLocationId", "TestOrderId" });

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_TestOrderId",
                table: "Isolates",
                column: "TestOrderId");

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_VoidedByUserId",
                table: "Isolates",
                column: "VoidedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_Isolates_WorkflowStepResultId_TestOrderId",
                table: "Isolates",
                columns: new[] { "WorkflowStepResultId", "TestOrderId" });

            migrationBuilder.CreateIndex(
                name: "IX_KitIdentifications_IdentificationAttemptId",
                table: "KitIdentifications",
                column: "IdentificationAttemptId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SimpleTestResults_IdentificationAttemptId_TestType",
                table: "SimpleTestResults",
                columns: new[] { "IdentificationAttemptId", "TestType" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_VitekIdentifications_IdentificationAttemptId",
                table: "VitekIdentifications",
                column: "IdentificationAttemptId",
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_IdentificationAttempts_Isolates_IsolateId",
                table: "IdentificationAttempts",
                column: "IsolateId",
                principalTable: "Isolates",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql("""
                CREATE FUNCTION protect_isolate_history()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'Identification history cannot be deleted from %.', TG_TABLE_NAME;
                    END IF;
                    IF (to_jsonb(NEW) - ARRAY['FinalAttemptId', 'VoidedAtUtc', 'VoidedByUserId', 'VoidReason', 'Version', 'xmin'])
                        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['FinalAttemptId', 'VoidedAtUtc', 'VoidedByUserId', 'VoidReason', 'Version', 'xmin']) THEN
                        RAISE EXCEPTION 'Recorded facts cannot be modified in %.', TG_TABLE_NAME;
                    END IF;
                    IF (OLD."VoidedAtUtc" IS NOT NULL AND NEW."VoidedAtUtc" IS DISTINCT FROM OLD."VoidedAtUtc")
                       OR (OLD."VoidedByUserId" IS NOT NULL AND NEW."VoidedByUserId" IS DISTINCT FROM OLD."VoidedByUserId")
                       OR (OLD."VoidReason" IS NOT NULL AND NEW."VoidReason" IS DISTINCT FROM OLD."VoidReason") THEN
                        RAISE EXCEPTION 'Recorded decision fields cannot be changed in %.', TG_TABLE_NAME;
                    END IF;
                    RETURN NEW;
                END;
                $$;

                CREATE FUNCTION protect_identification_attempt_history()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'Identification history cannot be deleted from %.', TG_TABLE_NAME;
                    END IF;
                    IF (to_jsonb(NEW) - ARRAY['Status', 'AnalystChoice', 'ChoiceReason', 'ConfirmedByUserId', 'ConfirmedAtUtc', 'OrganismId', 'GenusOnly', 'xmin'])
                        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['Status', 'AnalystChoice', 'ChoiceReason', 'ConfirmedByUserId', 'ConfirmedAtUtc', 'OrganismId', 'GenusOnly', 'xmin']) THEN
                        RAISE EXCEPTION 'Recorded facts cannot be modified in %.', TG_TABLE_NAME;
                    END IF;
                    -- Persisted values: Pending=0, Proposed=1, AwaitingConfirmation=2,
                    -- Accepted=3, Rejected=4, HeldUnmapped=5.
                    IF (NEW."OrganismId", NEW."GenusOnly") IS DISTINCT FROM (OLD."OrganismId", OLD."GenusOnly")
                        AND NOT (
                            OLD."OrganismId" IS NULL AND OLD."GenusOnly" IS NULL
                            AND num_nonnulls(NEW."OrganismId", NEW."GenusOnly") = 1
                            AND OLD."Status" IN (0, 5) AND NEW."Status" IN (1, 2)
                        ) THEN
                        RAISE EXCEPTION 'Identification mapping cannot be changed in %.', TG_TABLE_NAME;
                    END IF;
                    IF NEW."Status" IS DISTINCT FROM OLD."Status" AND NOT (
                           (OLD."Status" = 0 AND NEW."Status" IN (1, 2, 5))
                        OR (OLD."Status" = 5 AND NEW."Status" IN (1, 2))
                        OR (OLD."Status" = 1 AND NEW."Status" IN (2, 3))
                        OR (OLD."Status" = 2 AND NEW."Status" IN (3, 4))
                    ) THEN
                        RAISE EXCEPTION 'Invalid status transition in %.', TG_TABLE_NAME;
                    END IF;
                    IF (OLD."AnalystChoice" IS NOT NULL AND NEW."AnalystChoice" IS DISTINCT FROM OLD."AnalystChoice")
                       OR (OLD."ChoiceReason" IS NOT NULL AND NEW."ChoiceReason" IS DISTINCT FROM OLD."ChoiceReason")
                       OR (OLD."ConfirmedByUserId" IS NOT NULL AND NEW."ConfirmedByUserId" IS DISTINCT FROM OLD."ConfirmedByUserId")
                       OR (OLD."ConfirmedAtUtc" IS NOT NULL AND NEW."ConfirmedAtUtc" IS DISTINCT FROM OLD."ConfirmedAtUtc") THEN
                        RAISE EXCEPTION 'Recorded decision fields cannot be changed in %.', TG_TABLE_NAME;
                    END IF;
                    RETURN NEW;
                END;
                $$;

                CREATE TRIGGER trg_isolates_immutable
                BEFORE UPDATE OR DELETE ON "Isolates"
                FOR EACH ROW EXECUTE FUNCTION protect_isolate_history();

                CREATE TRIGGER trg_isolates_no_truncate
                BEFORE TRUNCATE ON "Isolates"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_identificationattempts_immutable
                BEFORE UPDATE OR DELETE ON "IdentificationAttempts"
                FOR EACH ROW EXECUTE FUNCTION protect_identification_attempt_history();

                CREATE TRIGGER trg_identificationattempts_no_truncate
                BEFORE TRUNCATE ON "IdentificationAttempts"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_kitidentifications_immutable
                BEFORE UPDATE OR DELETE ON "KitIdentifications"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_kitidentifications_no_truncate
                BEFORE TRUNCATE ON "KitIdentifications"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_vitekidentifications_immutable
                BEFORE UPDATE OR DELETE ON "VitekIdentifications"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_vitekidentifications_no_truncate
                BEFORE TRUNCATE ON "VitekIdentifications"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_simpletestresults_immutable
                BEFORE UPDATE OR DELETE ON "SimpleTestResults"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_simpletestresults_no_truncate
                BEFORE TRUNCATE ON "SimpleTestResults"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_IdentificationAttempts_Isolates_IsolateId",
                table: "IdentificationAttempts");

            migrationBuilder.DropTable(
                name: "KitIdentifications");

            migrationBuilder.DropTable(
                name: "SimpleTestResults");

            migrationBuilder.DropTable(
                name: "VitekIdentifications");

            migrationBuilder.DropTable(
                name: "Isolates");

            migrationBuilder.DropTable(
                name: "IdentificationAttempts");

            migrationBuilder.Sql("""
                DROP FUNCTION protect_identification_attempt_history();
                DROP FUNCTION protect_isolate_history();
                """);

            migrationBuilder.DropUniqueConstraint(
                name: "AK_WorkflowStepResults_Id_TestOrderId",
                table: "WorkflowStepResults");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_SampleLocations_Id_TestOrderId",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "Genus",
                table: "Organisms");
        }
    }
}
