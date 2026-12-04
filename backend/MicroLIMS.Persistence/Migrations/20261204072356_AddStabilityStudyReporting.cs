using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStabilityStudyReporting : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_DeviationRecordId",
                table: "StabilityPulls");

            migrationBuilder.AlterColumn<int>(
                name: "AddedByUserId",
                table: "QualityRecordLinks",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.CreateTable(
                name: "ChamberExcursions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    FromUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ToUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ExtremeValue = table.Column<decimal>(type: "numeric", nullable: false),
                    Description = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    RecordedByUserId = table.Column<int>(type: "integer", nullable: false),
                    RecordedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    DeviationRecordId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ChamberExcursions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ChamberExcursions_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ChamberExcursions_QualityRecords_DeviationRecordId",
                        column: x => x.DeviationRecordId,
                        principalTable: "QualityRecords",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ChamberExcursions_Users_RecordedByUserId",
                        column: x => x.RecordedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityReports",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProtocolId = table.Column<int>(type: "integer", nullable: false),
                    Conclusion = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    ConclusionByUserId = table.Column<int>(type: "integer", nullable: true),
                    ConclusionSignatureId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ApprovalSignatureId = table.Column<int>(type: "integer", nullable: true),
                    IssuedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    SnapshotJson = table.Column<string>(type: "jsonb", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityReports", x => x.Id);
                    table.CheckConstraint("CK_StabilityReports_Issued", " \"IssuedAtUtc\" IS NULL OR (\"ConclusionByUserId\" IS NOT NULL AND \"ConclusionSignatureId\" IS NOT NULL AND \"ApprovedByUserId\" IS NOT NULL AND \"ApprovalSignatureId\" IS NOT NULL AND \"SnapshotJson\" IS NOT NULL AND \"ConclusionByUserId\" <> \"ApprovedByUserId\") ");
                    table.ForeignKey(
                        name: "FK_StabilityReports_ElectronicSignatures_ApprovalSignatureId",
                        column: x => x.ApprovalSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityReports_ElectronicSignatures_ConclusionSignatureId",
                        column: x => x.ConclusionSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityReports_StabilityProtocols_ProtocolId",
                        column: x => x.ProtocolId,
                        principalTable: "StabilityProtocols",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityReports_Users_ApprovedByUserId",
                        column: x => x.ApprovedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityReports_Users_ConclusionByUserId",
                        column: x => x.ConclusionByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilitySectionSettings",
                columns: table => new
                {
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    StabilityReminderLeadWorkingDays = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilitySectionSettings", x => x.SectionId);
                    table.CheckConstraint("CK_StabilitySectionSettings_Lead", " \"StabilityReminderLeadWorkingDays\" >= 0 ");
                    table.ForeignKey(
                        name: "FK_StabilitySectionSettings_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StabilityReportAttachments",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReportId = table.Column<int>(type: "integer", nullable: false),
                    OriginalFileName = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    ContentType = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    FileSizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    ContentSha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    StorageKey = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    UploadedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UploadedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StabilityReportAttachments", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StabilityReportAttachments_StabilityReports_ReportId",
                        column: x => x.ReportId,
                        principalTable: "StabilityReports",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StabilityReportAttachments_Users_UploadedByUserId",
                        column: x => x.UploadedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_DeviationRecordId",
                table: "StabilityPulls",
                column: "DeviationRecordId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_WindowEnd",
                table: "StabilityPulls",
                column: "WindowEnd",
                filter: "\"Status\" = 0");

            migrationBuilder.CreateIndex(
                name: "IX_ChamberExcursions_DeviationRecordId",
                table: "ChamberExcursions",
                column: "DeviationRecordId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ChamberExcursions_EquipmentId_FromUtc",
                table: "ChamberExcursions",
                columns: new[] { "EquipmentId", "FromUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_ChamberExcursions_RecordedByUserId",
                table: "ChamberExcursions",
                column: "RecordedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReportAttachments_ReportId",
                table: "StabilityReportAttachments",
                column: "ReportId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReportAttachments_UploadedByUserId",
                table: "StabilityReportAttachments",
                column: "UploadedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReports_ApprovalSignatureId",
                table: "StabilityReports",
                column: "ApprovalSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReports_ApprovedByUserId",
                table: "StabilityReports",
                column: "ApprovedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReports_ConclusionByUserId",
                table: "StabilityReports",
                column: "ConclusionByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReports_ConclusionSignatureId",
                table: "StabilityReports",
                column: "ConclusionSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityReports_ProtocolId",
                table: "StabilityReports",
                column: "ProtocolId",
                unique: true);

            migrationBuilder.Sql("""
                CREATE FUNCTION protect_issued_stability_report() RETURNS trigger AS $$
                BEGIN
                    IF OLD."IssuedAtUtc" IS NOT NULL THEN
                        RAISE EXCEPTION 'Issued stability reports are immutable' USING ERRCODE = '55000';
                    END IF;
                    IF OLD."ConclusionSignatureId" IS NOT NULL THEN
                        IF TG_OP = 'DELETE' THEN
                            RAISE EXCEPTION 'Signed stability report conclusions are immutable' USING ERRCODE = '55000';
                        END IF;
                        IF ROW(NEW."ProtocolId", NEW."Conclusion", NEW."ConclusionByUserId", NEW."ConclusionSignatureId")
                            IS DISTINCT FROM ROW(OLD."ProtocolId", OLD."Conclusion", OLD."ConclusionByUserId", OLD."ConclusionSignatureId") THEN
                            RAISE EXCEPTION 'Signed stability report conclusions are immutable' USING ERRCODE = '55000';
                        END IF;
                    END IF;
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_stabilityreports_immutable BEFORE UPDATE OR DELETE ON "StabilityReports"
                    FOR EACH ROW EXECUTE FUNCTION protect_issued_stability_report();
                CREATE TRIGGER trg_stabilityreports_no_truncate BEFORE TRUNCATE ON "StabilityReports"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE FUNCTION protect_stability_report_attachment() RETURNS trigger AS $$
                DECLARE locked boolean;
                BEGIN
                    IF TG_OP <> 'INSERT' THEN
                        RAISE EXCEPTION 'Stability report attachments are append-only' USING ERRCODE = '55000';
                    END IF;
                    SELECT ("IssuedAtUtc" IS NOT NULL OR "ConclusionSignatureId" IS NOT NULL)
                      INTO locked FROM "StabilityReports" WHERE "Id" = NEW."ReportId" FOR NO KEY UPDATE;
                    IF locked THEN
                        RAISE EXCEPTION 'Signed or issued stability report attachments are immutable' USING ERRCODE = '55000';
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_stabilityreportattachments_immutable
                    BEFORE INSERT OR UPDATE OR DELETE ON "StabilityReportAttachments"
                    FOR EACH ROW EXECUTE FUNCTION protect_stability_report_attachment();
                CREATE TRIGGER trg_stabilityreportattachments_no_truncate BEFORE TRUNCATE ON "StabilityReportAttachments"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "StabilityReports", "StabilityReportAttachments", "ChamberExcursions",
                    "StabilitySectionSettings", "QualityRecordLinks" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "StabilityReports")
                        OR EXISTS (SELECT 1 FROM "StabilityReportAttachments")
                        OR EXISTS (SELECT 1 FROM "ChamberExcursions")
                        OR EXISTS (SELECT 1 FROM "StabilitySectionSettings")
                        OR EXISTS (SELECT 1 FROM "QualityRecordLinks" WHERE "AddedByUserId" IS NULL OR "TargetType" = 20) THEN
                        RAISE EXCEPTION 'Cannot roll back stability reporting while stability records exist' USING ERRCODE = '55000';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropTable(
                name: "ChamberExcursions");

            migrationBuilder.DropTable(
                name: "StabilityReportAttachments");

            migrationBuilder.DropTable(
                name: "StabilitySectionSettings");

            migrationBuilder.DropTable(
                name: "StabilityReports");

            migrationBuilder.Sql("""
                DROP FUNCTION protect_stability_report_attachment();
                DROP FUNCTION protect_issued_stability_report();
                """);
            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_DeviationRecordId",
                table: "StabilityPulls");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_WindowEnd",
                table: "StabilityPulls");

            migrationBuilder.AlterColumn<int>(
                name: "AddedByUserId",
                table: "QualityRecordLinks",
                type: "integer",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_DeviationRecordId",
                table: "StabilityPulls",
                column: "DeviationRecordId");
        }
    }
}
