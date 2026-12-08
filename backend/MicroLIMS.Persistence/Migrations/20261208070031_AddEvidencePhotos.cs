using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddEvidencePhotos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "PhotoRequiredAtReading",
                table: "WorkflowStepResults",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "PhotoRequired",
                table: "TestWorkflowSteps",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "PhotoRequiredAtReading",
                table: "SampleLocations",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "PhotoRequiredAtReading",
                table: "MediaEvaluationChallenges",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "PhotoRequiredAtReading",
                table: "CountTestReadings",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "EvidencePhotos",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    TestOrderId = table.Column<int>(type: "integer", nullable: true),
                    MediaEvaluationId = table.Column<int>(type: "integer", nullable: true),
                    CountTestReadingId = table.Column<int>(type: "integer", nullable: true),
                    WorkflowStepResultId = table.Column<int>(type: "integer", nullable: true),
                    SampleLocationId = table.Column<int>(type: "integer", nullable: true),
                    MediaEvaluationChallengeId = table.Column<int>(type: "integer", nullable: true),
                    PendingTargetKey = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    StepName = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: true),
                    Caption = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    OriginalStorageKey = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    DisplayStorageKey = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    ThumbStorageKey = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    ContentType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    DeviceCapturedAtText = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    UploadedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UploadedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    AddedLater = table.Column<bool>(type: "boolean", nullable: false),
                    AddedLaterReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    VoidedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    VoidedByUserId = table.Column<int>(type: "integer", nullable: true),
                    VoidReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EvidencePhotos", x => x.Id);
                    table.CheckConstraint("CK_EvidencePhotos_AddedLaterCoherence", "(NOT \"AddedLater\" AND \"AddedLaterReason\" IS NULL) OR (\"AddedLater\" AND \"AddedLaterReason\" IS NOT NULL)");
                    table.CheckConstraint("CK_EvidencePhotos_ContextCoherence", "((\"MediaEvaluationChallengeId\" IS NOT NULL AND \"MediaEvaluationId\" IS NOT NULL AND \"TestOrderId\" IS NULL) OR (\"MediaEvaluationChallengeId\" IS NULL AND \"TestOrderId\" IS NOT NULL AND \"MediaEvaluationId\" IS NULL))");
                    table.CheckConstraint("CK_EvidencePhotos_ExactlyOneTarget", "((\"CountTestReadingId\" IS NOT NULL)::int + (\"WorkflowStepResultId\" IS NOT NULL)::int + (\"SampleLocationId\" IS NOT NULL)::int + (\"MediaEvaluationChallengeId\" IS NOT NULL)::int + (\"PendingTargetKey\" IS NOT NULL)::int) = 1");
                    table.CheckConstraint("CK_EvidencePhotos_VoidCoherence", "(\"VoidedAtUtc\" IS NULL AND \"VoidedByUserId\" IS NULL AND \"VoidReason\" IS NULL) OR (\"VoidedAtUtc\" IS NOT NULL AND \"VoidedByUserId\" IS NOT NULL AND \"VoidReason\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_CountTestReadings_CountTestReadingId",
                        column: x => x.CountTestReadingId,
                        principalTable: "CountTestReadings",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_MediaEvaluationChallenges_MediaEvaluationCha~",
                        column: x => x.MediaEvaluationChallengeId,
                        principalTable: "MediaEvaluationChallenges",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_MediaEvaluations_MediaEvaluationId",
                        column: x => x.MediaEvaluationId,
                        principalTable: "MediaEvaluations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_SampleLocations_SampleLocationId",
                        column: x => x.SampleLocationId,
                        principalTable: "SampleLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_TestOrders_TestOrderId",
                        column: x => x.TestOrderId,
                        principalTable: "TestOrders",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_Users_UploadedByUserId",
                        column: x => x.UploadedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_Users_VoidedByUserId",
                        column: x => x.VoidedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EvidencePhotos_WorkflowStepResults_WorkflowStepResultId",
                        column: x => x.WorkflowStepResultId,
                        principalTable: "WorkflowStepResults",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "MediaEvaluationPhotoSettings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    EvaluationType = table.Column<int>(type: "integer", nullable: false),
                    PhotoRequired = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MediaEvaluationPhotoSettings", x => x.Id);
                    table.ForeignKey(
                        name: "FK_MediaEvaluationPhotoSettings_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_CountTestReadingId_Sha256",
                table: "EvidencePhotos",
                columns: new[] { "CountTestReadingId", "Sha256" },
                unique: true,
                filter: "\"CountTestReadingId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_MediaEvaluationChallengeId_Sha256",
                table: "EvidencePhotos",
                columns: new[] { "MediaEvaluationChallengeId", "Sha256" },
                unique: true,
                filter: "\"MediaEvaluationChallengeId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_MediaEvaluationId",
                table: "EvidencePhotos",
                column: "MediaEvaluationId");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_PendingTargetKey_Sha256",
                table: "EvidencePhotos",
                columns: new[] { "PendingTargetKey", "Sha256" },
                unique: true,
                filter: "\"PendingTargetKey\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_SampleLocationId",
                table: "EvidencePhotos",
                column: "SampleLocationId");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_TestOrderId",
                table: "EvidencePhotos",
                column: "TestOrderId");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_UploadedByUserId",
                table: "EvidencePhotos",
                column: "UploadedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_VoidedByUserId",
                table: "EvidencePhotos",
                column: "VoidedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_EvidencePhotos_WorkflowStepResultId_Sha256",
                table: "EvidencePhotos",
                columns: new[] { "WorkflowStepResultId", "Sha256" },
                unique: true,
                filter: "\"WorkflowStepResultId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_MediaEvaluationPhotoSettings_SectionId_EvaluationType",
                table: "MediaEvaluationPhotoSettings",
                columns: new[] { "SectionId", "EvaluationType" },
                unique: true);

            migrationBuilder.Sql("""
                CREATE UNIQUE INDEX "IX_EvidencePhotos_SampleLocationId_StepName_Sha256"
                    ON "EvidencePhotos" ("SampleLocationId", COALESCE("StepName", ''), "Sha256")
                    WHERE "SampleLocationId" IS NOT NULL AND "VoidedAtUtc" IS NULL;

                CREATE FUNCTION protect_evidence_photos()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'EvidencePhotos records cannot be deleted.';
                    END IF;

                    IF (
                        OLD."PendingTargetKey" IS NOT NULL
                        AND NEW."PendingTargetKey" IS NULL
                        AND (
                            (NEW."CountTestReadingId" IS NOT NULL AND OLD."CountTestReadingId" IS NULL AND NEW."WorkflowStepResultId" IS NULL AND NEW."SampleLocationId" IS NULL)
                            OR (NEW."WorkflowStepResultId" IS NOT NULL AND OLD."WorkflowStepResultId" IS NULL AND NEW."CountTestReadingId" IS NULL AND NEW."SampleLocationId" IS NULL)
                            OR (NEW."SampleLocationId" IS NOT NULL AND OLD."SampleLocationId" IS NULL AND NEW."CountTestReadingId" IS NULL AND NEW."WorkflowStepResultId" IS NULL)
                        )
                        AND NEW."Id" IS NOT DISTINCT FROM OLD."Id"
                        AND NEW."TestOrderId" IS NOT DISTINCT FROM OLD."TestOrderId"
                        AND NEW."MediaEvaluationId" IS NOT DISTINCT FROM OLD."MediaEvaluationId"
                        AND NEW."MediaEvaluationChallengeId" IS NOT DISTINCT FROM OLD."MediaEvaluationChallengeId"
                        AND NEW."StepName" IS NOT DISTINCT FROM OLD."StepName"
                        AND NEW."Caption" IS NOT DISTINCT FROM OLD."Caption"
                        AND NEW."OriginalStorageKey" IS NOT DISTINCT FROM OLD."OriginalStorageKey"
                        AND NEW."DisplayStorageKey" IS NOT DISTINCT FROM OLD."DisplayStorageKey"
                        AND NEW."ThumbStorageKey" IS NOT DISTINCT FROM OLD."ThumbStorageKey"
                        AND NEW."Sha256" IS NOT DISTINCT FROM OLD."Sha256"
                        AND NEW."SizeBytes" IS NOT DISTINCT FROM OLD."SizeBytes"
                        AND NEW."ContentType" IS NOT DISTINCT FROM OLD."ContentType"
                        AND NEW."DeviceCapturedAtText" IS NOT DISTINCT FROM OLD."DeviceCapturedAtText"
                        AND NEW."UploadedByUserId" IS NOT DISTINCT FROM OLD."UploadedByUserId"
                        AND NEW."UploadedAtUtc" IS NOT DISTINCT FROM OLD."UploadedAtUtc"
                        AND NEW."AddedLater" IS NOT DISTINCT FROM OLD."AddedLater"
                        AND NEW."AddedLaterReason" IS NOT DISTINCT FROM OLD."AddedLaterReason"
                        AND NEW."VoidedAtUtc" IS NOT DISTINCT FROM OLD."VoidedAtUtc"
                        AND NEW."VoidedByUserId" IS NOT DISTINCT FROM OLD."VoidedByUserId"
                        AND NEW."VoidReason" IS NOT DISTINCT FROM OLD."VoidReason"
                    ) THEN
                        RETURN NEW;
                    END IF;

                    IF (
                        OLD."VoidedAtUtc" IS NULL
                        AND NEW."VoidedAtUtc" IS NOT NULL
                        AND NEW."VoidedByUserId" IS NOT NULL
                        AND NEW."VoidReason" IS NOT NULL
                        AND NEW."Id" IS NOT DISTINCT FROM OLD."Id"
                        AND NEW."TestOrderId" IS NOT DISTINCT FROM OLD."TestOrderId"
                        AND NEW."MediaEvaluationId" IS NOT DISTINCT FROM OLD."MediaEvaluationId"
                        AND NEW."CountTestReadingId" IS NOT DISTINCT FROM OLD."CountTestReadingId"
                        AND NEW."WorkflowStepResultId" IS NOT DISTINCT FROM OLD."WorkflowStepResultId"
                        AND NEW."SampleLocationId" IS NOT DISTINCT FROM OLD."SampleLocationId"
                        AND NEW."MediaEvaluationChallengeId" IS NOT DISTINCT FROM OLD."MediaEvaluationChallengeId"
                        AND NEW."PendingTargetKey" IS NOT DISTINCT FROM OLD."PendingTargetKey"
                        AND NEW."StepName" IS NOT DISTINCT FROM OLD."StepName"
                        AND NEW."Caption" IS NOT DISTINCT FROM OLD."Caption"
                        AND NEW."OriginalStorageKey" IS NOT DISTINCT FROM OLD."OriginalStorageKey"
                        AND NEW."DisplayStorageKey" IS NOT DISTINCT FROM OLD."DisplayStorageKey"
                        AND NEW."ThumbStorageKey" IS NOT DISTINCT FROM OLD."ThumbStorageKey"
                        AND NEW."Sha256" IS NOT DISTINCT FROM OLD."Sha256"
                        AND NEW."SizeBytes" IS NOT DISTINCT FROM OLD."SizeBytes"
                        AND NEW."ContentType" IS NOT DISTINCT FROM OLD."ContentType"
                        AND NEW."DeviceCapturedAtText" IS NOT DISTINCT FROM OLD."DeviceCapturedAtText"
                        AND NEW."UploadedByUserId" IS NOT DISTINCT FROM OLD."UploadedByUserId"
                        AND NEW."UploadedAtUtc" IS NOT DISTINCT FROM OLD."UploadedAtUtc"
                        AND NEW."AddedLater" IS NOT DISTINCT FROM OLD."AddedLater"
                        AND NEW."AddedLaterReason" IS NOT DISTINCT FROM OLD."AddedLaterReason"
                    ) THEN
                        RETURN NEW;
                    END IF;

                    RAISE EXCEPTION 'EvidencePhotos records cannot be modified.';
                END;
                $$;

                CREATE TRIGGER trg_evidencephotos_immutable
                BEFORE UPDATE OR DELETE ON "EvidencePhotos"
                FOR EACH ROW EXECUTE FUNCTION protect_evidence_photos();

                CREATE TRIGGER trg_evidencephotos_no_truncate
                BEFORE TRUNCATE ON "EvidencePhotos"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "EvidencePhotos", "MediaEvaluationPhotoSettings", "TestWorkflowSteps",
                        "CountTestReadings", "WorkflowStepResults", "SampleLocations", "MediaEvaluationChallenges"
                        IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "EvidencePhotos")
                        OR EXISTS (SELECT 1 FROM "MediaEvaluationPhotoSettings")
                        OR EXISTS (SELECT 1 FROM "TestWorkflowSteps" WHERE "PhotoRequired")
                        OR EXISTS (SELECT 1 FROM "CountTestReadings" WHERE "PhotoRequiredAtReading")
                        OR EXISTS (SELECT 1 FROM "WorkflowStepResults" WHERE "PhotoRequiredAtReading")
                        OR EXISTS (SELECT 1 FROM "SampleLocations" WHERE "PhotoRequiredAtReading")
                        OR EXISTS (SELECT 1 FROM "MediaEvaluationChallenges" WHERE "PhotoRequiredAtReading") THEN
                        RAISE EXCEPTION 'Cannot downgrade AddEvidencePhotos while evidence photo data or requirements exist.';
                    END IF;
                END $$;

                DROP TRIGGER IF EXISTS trg_evidencephotos_immutable ON "EvidencePhotos";
                DROP TRIGGER IF EXISTS trg_evidencephotos_no_truncate ON "EvidencePhotos";
                DROP FUNCTION IF EXISTS protect_evidence_photos();
                """);

            migrationBuilder.DropTable(
                name: "EvidencePhotos");

            migrationBuilder.DropTable(
                name: "MediaEvaluationPhotoSettings");

            migrationBuilder.DropColumn(
                name: "PhotoRequiredAtReading",
                table: "WorkflowStepResults");

            migrationBuilder.DropColumn(
                name: "PhotoRequired",
                table: "TestWorkflowSteps");

            migrationBuilder.DropColumn(
                name: "PhotoRequiredAtReading",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "PhotoRequiredAtReading",
                table: "MediaEvaluationChallenges");

            migrationBuilder.DropColumn(
                name: "PhotoRequiredAtReading",
                table: "CountTestReadings");
        }
    }
}
