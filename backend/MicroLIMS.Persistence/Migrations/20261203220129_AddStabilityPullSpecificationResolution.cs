using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStabilityPullSpecificationResolution : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "StabilityPullId",
                table: "Samples",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "StabilityPlacements",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    BatchId = table.Column<int>(type: "integer", nullable: false),
                    StudyConditionId = table.Column<int>(type: "integer", nullable: false),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    Units = table.Column<int>(type: "integer", nullable: false),
                    PlacementDate = table.Column<DateOnly>(type: "date", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityPlacements", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityPlacements_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPlacements_StabilityBatches_BatchId",
                        column: x => x.BatchId,
                        principalTable: "StabilityBatches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPlacements_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPlacements_StabilityStudyConditions_StudyCondition~",
                        column: x => x.StudyConditionId,
                        principalTable: "StabilityStudyConditions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityPulls",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PlacementId = table.Column<int>(type: "integer", nullable: false),
                    TimePointId = table.Column<int>(type: "integer", nullable: false),
                    TargetDate = table.Column<DateOnly>(type: "date", nullable: false),
                    WindowStart = table.Column<DateOnly>(type: "date", nullable: false),
                    WindowEnd = table.Column<DateOnly>(type: "date", nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    LimitSetId = table.Column<int>(type: "integer", nullable: true),
                    SampleId = table.Column<int>(type: "integer", nullable: true),
                    PulledByUserId = table.Column<int>(type: "integer", nullable: true),
                    PulledAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    UnitsTaken = table.Column<int>(type: "integer", nullable: true),
                    CalibrationJustification = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    JustificationSignatureId = table.Column<int>(type: "integer", nullable: true),
                    DeviationRecordId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityPulls", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_ElectronicSignatures_JustificationSignatureId",
                        column: x => x.JustificationSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_QualityRecords_DeviationRecordId",
                        column: x => x.DeviationRecordId,
                        principalTable: "QualityRecords",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_StabilityLimitSets_LimitSetId",
                        column: x => x.LimitSetId,
                        principalTable: "StabilityLimitSets",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_StabilityPlacements_PlacementId",
                        column: x => x.PlacementId,
                        principalTable: "StabilityPlacements",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_StabilityTimePoints_TimePointId",
                        column: x => x.TimePointId,
                        principalTable: "StabilityTimePoints",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityPulls_Users_PulledByUserId",
                        column: x => x.PulledByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples",
                column: "StabilityPullId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPlacements_BatchId_StudyConditionId",
                table: "StabilityPlacements",
                columns: new[] { "BatchId", "StudyConditionId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPlacements_EquipmentId",
                table: "StabilityPlacements",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPlacements_ProtocolId",
                table: "StabilityPlacements",
                column: "ProtocolId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPlacements_StudyConditionId",
                table: "StabilityPlacements",
                column: "StudyConditionId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_DeviationRecordId",
                table: "StabilityPulls",
                column: "DeviationRecordId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_JustificationSignatureId",
                table: "StabilityPulls",
                column: "JustificationSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_LimitSetId",
                table: "StabilityPulls",
                column: "LimitSetId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_PlacementId_TimePointId",
                table: "StabilityPulls",
                columns: new[] { "PlacementId", "TimePointId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_PulledByUserId",
                table: "StabilityPulls",
                column: "PulledByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_SampleId",
                table: "StabilityPulls",
                column: "SampleId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_TimePointId",
                table: "StabilityPulls",
                column: "TimePointId");

            migrationBuilder.AddForeignKey(
                name: "FK_Samples_StabilityPulls_StabilityPullId",
                table: "Samples",
                column: "StabilityPullId",
                principalTable: "StabilityPulls",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "Samples", "StabilityPulls", "StabilityPlacements" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "StabilityPulls")
                        OR EXISTS (SELECT 1 FROM "StabilityPlacements")
                        OR EXISTS (SELECT 1 FROM "Samples" WHERE "StabilityPullId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot roll back stability pull resolution while pull or placement records exist';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_Samples_StabilityPulls_StabilityPullId",
                table: "Samples");

            migrationBuilder.DropTable(
                name: "StabilityPulls");

            migrationBuilder.DropTable(
                name: "StabilityPlacements");

            migrationBuilder.DropIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples");

            migrationBuilder.DropColumn(
                name: "StabilityPullId",
                table: "Samples");
        }
    }
}
