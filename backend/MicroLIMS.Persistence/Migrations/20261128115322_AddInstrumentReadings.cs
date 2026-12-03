using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddInstrumentReadings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "InstrumentReadings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    Route = table.Column<int>(type: "integer", nullable: false),
                    AgentId = table.Column<int>(type: "integer", nullable: true),
                    SubmittedByUserId = table.Column<int>(type: "integer", nullable: true),
                    RawFrame = table.Column<byte[]>(type: "bytea", nullable: false),
                    RawSha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    FormatVersionId = table.Column<int>(type: "integer", nullable: false),
                    ParseStatus = table.Column<int>(type: "integer", nullable: false),
                    ValueText = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    Value = table.Column<decimal>(type: "numeric(28,10)", precision: 28, scale: 10, nullable: true),
                    Unit = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    InstrumentTimeText = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    ReceivedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstrumentReadings", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InstrumentReadings_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InstrumentReadings_InstrumentAgents_AgentId",
                        column: x => x.AgentId,
                        principalTable: "InstrumentAgents",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InstrumentReadings_InstrumentFormatVersions_FormatVersionId",
                        column: x => x.FormatVersionId,
                        principalTable: "InstrumentFormatVersions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "InstrumentReadingUses",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReadingId = table.Column<int>(type: "integer", nullable: false),
                    TargetEntity = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    TargetId = table.Column<int>(type: "integer", nullable: false),
                    FieldKey = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    UsedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UsedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstrumentReadingUses", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InstrumentReadingUses_InstrumentReadings_ReadingId",
                        column: x => x.ReadingId,
                        principalTable: "InstrumentReadings",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadings_AgentId",
                table: "InstrumentReadings",
                column: "AgentId");

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadings_EquipmentId_ReceivedAtUtc_Id",
                table: "InstrumentReadings",
                columns: new[] { "EquipmentId", "ReceivedAtUtc", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadings_FormatVersionId",
                table: "InstrumentReadings",
                column: "FormatVersionId");

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadings_RawSha256",
                table: "InstrumentReadings",
                column: "RawSha256");

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadingUses_ReadingId",
                table: "InstrumentReadingUses",
                column: "ReadingId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentReadingUses_TargetEntity_TargetId",
                table: "InstrumentReadingUses",
                columns: new[] { "TargetEntity", "TargetId" });

            // Append-only triggers on InstrumentReadings and InstrumentReadingUses (21 CFR Part 11 / EU Annex 11).
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION prevent_instrument_reading_modification()
                RETURNS TRIGGER AS $$
                BEGIN
                    RAISE EXCEPTION 'Table % is append-only: % is prohibited by GMP regulations (21 CFR Part 11, EU Annex 11).', TG_TABLE_NAME, TG_OP;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_instrumentreadings_immutable
                BEFORE UPDATE OR DELETE ON "InstrumentReadings"
                FOR EACH ROW EXECUTE FUNCTION prevent_instrument_reading_modification();

                CREATE TRIGGER trg_instrumentreadings_no_truncate
                BEFORE TRUNCATE ON "InstrumentReadings"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_instrumentreadinguses_immutable
                BEFORE UPDATE OR DELETE ON "InstrumentReadingUses"
                FOR EACH ROW EXECUTE FUNCTION prevent_instrument_reading_modification();

                CREATE TRIGGER trg_instrumentreadinguses_no_truncate
                BEFORE TRUNCATE ON "InstrumentReadingUses"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_instrumentreadinguses_no_truncate ON "InstrumentReadingUses";
                DROP TRIGGER IF EXISTS trg_instrumentreadinguses_immutable ON "InstrumentReadingUses";
                DROP TRIGGER IF EXISTS trg_instrumentreadings_no_truncate ON "InstrumentReadings";
                DROP TRIGGER IF EXISTS trg_instrumentreadings_immutable ON "InstrumentReadings";
                DROP FUNCTION IF EXISTS prevent_instrument_reading_modification();
                """);

            migrationBuilder.DropTable(
                name: "InstrumentReadingUses");

            migrationBuilder.DropTable(
                name: "InstrumentReadings");
        }
    }
}
