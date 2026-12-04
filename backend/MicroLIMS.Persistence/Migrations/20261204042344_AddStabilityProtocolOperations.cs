using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStabilityProtocolOperations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsRemoved",
                table: "StabilityTimePoints",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "EquipmentId",
                table: "StabilityPulls",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TimeZeroSignatureId",
                table: "StabilityPulls",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ChamberConditionAssignments",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    StorageConditionId = table.Column<int>(type: "integer", nullable: false),
                    FromUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ToUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ChamberConditionAssignments", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ChamberConditionAssignments_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ChamberConditionAssignments_StorageConditions_StorageCondit~",
                        column: x => x.StorageConditionId,
                        principalTable: "StorageConditions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityDiscontinuations",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    BatchId = table.Column<int>(type: "integer", nullable: true),
                    StudyConditionId = table.Column<int>(type: "integer", nullable: true),
                    Reason = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    SignatureId = table.Column<int>(type: "integer", nullable: false),
                    StoppedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityDiscontinuations", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityDiscontinuations_ElectronicSignatures_SignatureId",
                        column: x => x.SignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityDiscontinuations_StabilityBatches_BatchId",
                        column: x => x.BatchId,
                        principalTable: "StabilityBatches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityDiscontinuations_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityDiscontinuations_StabilityStudyConditions_StudyCon~",
                        column: x => x.StudyConditionId,
                        principalTable: "StabilityStudyConditions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityUnitMoves",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PlacementId = table.Column<int>(type: "integer", nullable: false),
                    FromEquipmentId = table.Column<int>(type: "integer", nullable: false),
                    ToEquipmentId = table.Column<int>(type: "integer", nullable: false),
                    Units = table.Column<int>(type: "integer", nullable: false),
                    Reason = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    MovedByUserId = table.Column<int>(type: "integer", nullable: false),
                    MovedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityUnitMoves", x => x.Id);
                    table.CheckConstraint("CK_StabilityUnitMoves_Units", " \"Units\" > 0 AND \"FromEquipmentId\" <> \"ToEquipmentId\" ");
                    table.ForeignKey(
                        name: "FK_StabilityUnitMoves_Equipment_FromEquipmentId",
                        column: x => x.FromEquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityUnitMoves_Equipment_ToEquipmentId",
                        column: x => x.ToEquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityUnitMoves_StabilityPlacements_PlacementId",
                        column: x => x.PlacementId,
                        principalTable: "StabilityPlacements",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityUnitMoves_Users_MovedByUserId",
                        column: x => x.MovedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_EquipmentId",
                table: "StabilityPulls",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_TimeZeroSignatureId",
                table: "StabilityPulls",
                column: "TimeZeroSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_ChamberConditionAssignments_OpenEquipment",
                table: "ChamberConditionAssignments",
                column: "EquipmentId",
                unique: true,
                filter: " \"ToUtc\" IS NULL ");

            migrationBuilder.CreateIndex(
                name: "IX_ChamberConditionAssignments_StorageConditionId",
                table: "ChamberConditionAssignments",
                column: "StorageConditionId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityDiscontinuations_BatchId",
                table: "StabilityDiscontinuations",
                column: "BatchId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityDiscontinuations_ProtocolId",
                table: "StabilityDiscontinuations",
                column: "ProtocolId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityDiscontinuations_SignatureId",
                table: "StabilityDiscontinuations",
                column: "SignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityDiscontinuations_StudyConditionId",
                table: "StabilityDiscontinuations",
                column: "StudyConditionId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityUnitMoves_FromEquipmentId",
                table: "StabilityUnitMoves",
                column: "FromEquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityUnitMoves_MovedByUserId",
                table: "StabilityUnitMoves",
                column: "MovedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityUnitMoves_PlacementId",
                table: "StabilityUnitMoves",
                column: "PlacementId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityUnitMoves_ToEquipmentId",
                table: "StabilityUnitMoves",
                column: "ToEquipmentId");

            migrationBuilder.AddForeignKey(
                name: "FK_StabilityPulls_ElectronicSignatures_TimeZeroSignatureId",
                table: "StabilityPulls",
                column: "TimeZeroSignatureId",
                principalTable: "ElectronicSignatures",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_StabilityPulls_Equipment_EquipmentId",
                table: "StabilityPulls",
                column: "EquipmentId",
                principalTable: "Equipment",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql("""
                CREATE TRIGGER trg_stabilityunitmoves_immutable BEFORE UPDATE OR DELETE ON "StabilityUnitMoves"
                    FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();
                CREATE TRIGGER trg_stabilityunitmoves_no_truncate BEFORE TRUNCATE ON "StabilityUnitMoves"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                CREATE TRIGGER trg_stabilitydiscontinuations_immutable BEFORE UPDATE OR DELETE ON "StabilityDiscontinuations"
                    FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();
                CREATE TRIGGER trg_stabilitydiscontinuations_no_truncate BEFORE TRUNCATE ON "StabilityDiscontinuations"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "ChamberConditionAssignments", "StabilityDiscontinuations", "StabilityUnitMoves",
                    "StabilityPulls", "StabilityTimePoints" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "ChamberConditionAssignments")
                        OR EXISTS (SELECT 1 FROM "StabilityDiscontinuations")
                        OR EXISTS (SELECT 1 FROM "StabilityUnitMoves")
                        OR EXISTS (SELECT 1 FROM "StabilityPulls" WHERE "EquipmentId" IS NOT NULL
                            OR "TimeZeroSignatureId" IS NOT NULL OR "CalibrationJustification" IS NOT NULL
                            OR "JustificationSignatureId" IS NOT NULL)
                        OR EXISTS (SELECT 1 FROM "StabilityTimePoints" WHERE "IsRemoved") THEN
                        RAISE EXCEPTION 'Cannot roll back stability protocol operations while operational records exist';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropForeignKey(
                name: "FK_StabilityPulls_ElectronicSignatures_TimeZeroSignatureId",
                table: "StabilityPulls");

            migrationBuilder.DropForeignKey(
                name: "FK_StabilityPulls_Equipment_EquipmentId",
                table: "StabilityPulls");

            migrationBuilder.DropTable(
                name: "ChamberConditionAssignments");

            migrationBuilder.DropTable(
                name: "StabilityDiscontinuations");

            migrationBuilder.DropTable(
                name: "StabilityUnitMoves");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_EquipmentId",
                table: "StabilityPulls");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_TimeZeroSignatureId",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "IsRemoved",
                table: "StabilityTimePoints");

            migrationBuilder.DropColumn(
                name: "EquipmentId",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "TimeZeroSignatureId",
                table: "StabilityPulls");
        }
    }
}
