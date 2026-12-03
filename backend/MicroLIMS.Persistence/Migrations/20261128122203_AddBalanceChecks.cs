using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddBalanceChecks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "BalanceCheckConfigs",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    DailyCheckEnabled = table.Column<bool>(type: "boolean", nullable: false),
                    UpdatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BalanceCheckConfigs", x => x.Id);
                    table.ForeignKey(
                        name: "FK_BalanceCheckConfigs_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "BalanceCheckRecords",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    LabDate = table.Column<DateOnly>(type: "date", nullable: false),
                    PerformedByUserId = table.Column<int>(type: "integer", nullable: false),
                    SignatureId = table.Column<int>(type: "integer", nullable: false),
                    Passed = table.Column<bool>(type: "boolean", nullable: false),
                    RecordedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BalanceCheckRecords", x => x.Id);
                    table.ForeignKey(
                        name: "FK_BalanceCheckRecords_ElectronicSignatures_SignatureId",
                        column: x => x.SignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_BalanceCheckRecords_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "BalanceCheckWeights",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ConfigId = table.Column<int>(type: "integer", nullable: false),
                    Nominal = table.Column<decimal>(type: "numeric(28,10)", precision: 28, scale: 10, nullable: false),
                    Unit = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    LimitType = table.Column<int>(type: "integer", nullable: false),
                    Limit = table.Column<decimal>(type: "numeric(28,10)", precision: 28, scale: 10, nullable: false),
                    DisplayOrder = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BalanceCheckWeights", x => x.Id);
                    table.ForeignKey(
                        name: "FK_BalanceCheckWeights_BalanceCheckConfigs_ConfigId",
                        column: x => x.ConfigId,
                        principalTable: "BalanceCheckConfigs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "BalanceCheckResults",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RecordId = table.Column<int>(type: "integer", nullable: false),
                    WeightId = table.Column<int>(type: "integer", nullable: false),
                    Value = table.Column<decimal>(type: "numeric(28,10)", precision: 28, scale: 10, nullable: false),
                    Unit = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Provenance_Source = table.Column<int>(type: "integer", nullable: false),
                    Provenance_ReadingId = table.Column<int>(type: "integer", nullable: true),
                    Provenance_EquipmentId = table.Column<int>(type: "integer", nullable: true),
                    Provenance_Route = table.Column<int>(type: "integer", nullable: true),
                    Provenance_ManualReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    Passed = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BalanceCheckResults", x => x.Id);
                    table.ForeignKey(
                        name: "FK_BalanceCheckResults_BalanceCheckRecords_RecordId",
                        column: x => x.RecordId,
                        principalTable: "BalanceCheckRecords",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_BalanceCheckResults_BalanceCheckWeights_WeightId",
                        column: x => x.WeightId,
                        principalTable: "BalanceCheckWeights",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckConfigs_EquipmentId",
                table: "BalanceCheckConfigs",
                column: "EquipmentId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckRecords_EquipmentId_LabDate_Passed",
                table: "BalanceCheckRecords",
                columns: new[] { "EquipmentId", "LabDate", "Passed" });

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckRecords_SignatureId",
                table: "BalanceCheckRecords",
                column: "SignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckResults_RecordId",
                table: "BalanceCheckResults",
                column: "RecordId");

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckResults_WeightId",
                table: "BalanceCheckResults",
                column: "WeightId");

            migrationBuilder.CreateIndex(
                name: "IX_BalanceCheckWeights_ConfigId_DisplayOrder",
                table: "BalanceCheckWeights",
                columns: new[] { "ConfigId", "DisplayOrder" });

            // Append-only triggers on BalanceCheckRecords and BalanceCheckResults (21 CFR Part 11 / EU Annex 11).
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION prevent_balance_check_modification()
                RETURNS TRIGGER AS $$
                BEGIN
                    RAISE EXCEPTION 'Table % is append-only: % is prohibited by GMP regulations (21 CFR Part 11, EU Annex 11).', TG_TABLE_NAME, TG_OP;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_balancecheckrecords_immutable
                BEFORE UPDATE OR DELETE ON "BalanceCheckRecords"
                FOR EACH ROW EXECUTE FUNCTION prevent_balance_check_modification();

                CREATE TRIGGER trg_balancecheckrecords_no_truncate
                BEFORE TRUNCATE ON "BalanceCheckRecords"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_balancecheckresults_immutable
                BEFORE UPDATE OR DELETE ON "BalanceCheckResults"
                FOR EACH ROW EXECUTE FUNCTION prevent_balance_check_modification();

                CREATE TRIGGER trg_balancecheckresults_no_truncate
                BEFORE TRUNCATE ON "BalanceCheckResults"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                UPDATE "Permissions"
                SET "IsEnforced" = TRUE
                WHERE "Code" = 'Instruments.ManageChecks';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                UPDATE "Permissions"
                SET "IsEnforced" = FALSE
                WHERE "Code" = 'Instruments.ManageChecks';

                DROP TRIGGER IF EXISTS trg_balancecheckresults_no_truncate ON "BalanceCheckResults";
                DROP TRIGGER IF EXISTS trg_balancecheckresults_immutable ON "BalanceCheckResults";
                DROP TRIGGER IF EXISTS trg_balancecheckrecords_no_truncate ON "BalanceCheckRecords";
                DROP TRIGGER IF EXISTS trg_balancecheckrecords_immutable ON "BalanceCheckRecords";
                DROP FUNCTION IF EXISTS prevent_balance_check_modification();
                """);

            migrationBuilder.DropTable(
                name: "BalanceCheckResults");

            migrationBuilder.DropTable(
                name: "BalanceCheckRecords");

            migrationBuilder.DropTable(
                name: "BalanceCheckWeights");

            migrationBuilder.DropTable(
                name: "BalanceCheckConfigs");
        }
    }
}
