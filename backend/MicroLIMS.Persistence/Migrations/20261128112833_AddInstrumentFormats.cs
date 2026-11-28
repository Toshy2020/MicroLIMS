using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddInstrumentFormats : Migration
    {
        private const string Process = "Migration 20261128112833_AddInstrumentFormats";
        private static readonly string[] AllCodes =
        [
            "Instruments.Configure",
            "Instruments.Read",
            "Instruments.ManageChecks"
        ];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "InstrumentFormatId",
                table: "Equipment",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "MinimumWeight",
                table: "Equipment",
                type: "numeric(28,10)",
                precision: 28,
                scale: 10,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "MinimumWeightUnit",
                table: "Equipment",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "InstrumentAgentEquipments",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    InstrumentAgentId = table.Column<int>(type: "integer", nullable: false),
                    EquipmentId = table.Column<int>(type: "integer", nullable: false),
                    AddedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    AddedByUserId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstrumentAgentEquipments", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InstrumentAgentEquipments_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InstrumentAgentEquipments_InstrumentAgents_InstrumentAgentId",
                        column: x => x.InstrumentAgentId,
                        principalTable: "InstrumentAgents",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "InstrumentFormats",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstrumentFormats", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "InstrumentFormatVersions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    FormatId = table.Column<int>(type: "integer", nullable: false),
                    VersionNo = table.Column<int>(type: "integer", nullable: false),
                    ParserKey = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    ConfigJson = table.Column<string>(type: "jsonb", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstrumentFormatVersions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InstrumentFormatVersions_InstrumentFormats_FormatId",
                        column: x => x.FormatId,
                        principalTable: "InstrumentFormats",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Equipment_InstrumentFormatId",
                table: "Equipment",
                column: "InstrumentFormatId");

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentAgentEquipments_EquipmentId",
                table: "InstrumentAgentEquipments",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentAgentEquipments_InstrumentAgentId_EquipmentId",
                table: "InstrumentAgentEquipments",
                columns: new[] { "InstrumentAgentId", "EquipmentId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentFormats_Name",
                table: "InstrumentFormats",
                column: "Name",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InstrumentFormatVersions_FormatId_VersionNo",
                table: "InstrumentFormatVersions",
                columns: new[] { "FormatId", "VersionNo" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_Equipment_InstrumentFormats_InstrumentFormatId",
                table: "Equipment",
                column: "InstrumentFormatId",
                principalTable: "InstrumentFormats",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // Backfill InstrumentAgentEquipments for any existing InstrumentAgents rows.
            migrationBuilder.Sql("""
                INSERT INTO "InstrumentAgentEquipments" ("InstrumentAgentId", "EquipmentId", "AddedAtUtc", "AddedByUserId")
                SELECT "Id", "EquipmentId", "CreatedAt", "CreatedByUserId"
                FROM "InstrumentAgents"
                ON CONFLICT ("InstrumentAgentId", "EquipmentId") DO NOTHING;
                """);

            // Append-only triggers on InstrumentFormatVersions (21 CFR Part 11 / EU Annex 11).
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION prevent_instrument_format_version_modification()
                RETURNS TRIGGER AS $$
                BEGIN
                    RAISE EXCEPTION 'Table % is append-only: % is prohibited by GMP regulations (21 CFR Part 11, EU Annex 11).', TG_TABLE_NAME, TG_OP;
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_instrumentformatversions_immutable
                BEFORE UPDATE OR DELETE ON "InstrumentFormatVersions"
                FOR EACH ROW EXECUTE FUNCTION prevent_instrument_format_version_modification();

                CREATE TRIGGER trg_instrumentformatversions_no_truncate
                BEFORE TRUNCATE ON "InstrumentFormatVersions"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);

            // Seed instrument connectivity permissions and default role grants.
            migrationBuilder.Sql("""
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Instruments.Configure', 'Register instrument agents, configure instrument keys, and manage instrument formats.', TRUE),
                    ('Instruments.Read', 'View instrument formats, readings, and pending instrument data.', TRUE),
                    ('Instruments.ManageChecks', 'Configure balance daily check weights, limits, and minimum weights.', FALSE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);

                UPDATE "Permissions" SET "IsEnforced" = TRUE
                WHERE "Code" IN ('Instruments.Configure', 'Instruments.Read')
                  AND NOT "IsEnforced";
                """);

            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    r RECORD;
                    prev_codes text[];
                    new_codes text[];
                    granted text[];
                    revoked text[];
                BEGIN
                FOR r IN SELECT "Id" FROM "Roles" WHERE "Type" = 0 AND "IsSystemRole" LOOP
                    SELECT COALESCE(array_agg(p."Code" ORDER BY p."Code"), '{}') INTO prev_codes
                    FROM "RolePermissions" rp JOIN "Permissions" p ON p."Id" = rp."PermissionId"
                    WHERE rp."RoleId" = r."Id";

                    INSERT INTO "RolePermissions" ("RoleId", "PermissionId")
                    SELECT r."Id", p."Id" FROM "Permissions" p
                    WHERE p."Code" = 'Instruments.Configure'
                      AND NOT EXISTS (SELECT 1 FROM "RolePermissions" rp WHERE rp."RoleId" = r."Id" AND rp."PermissionId" = p."Id");

                    SELECT COALESCE(array_agg(p."Code" ORDER BY p."Code"), '{}') INTO new_codes
                    FROM "RolePermissions" rp JOIN "Permissions" p ON p."Id" = rp."PermissionId"
                    WHERE rp."RoleId" = r."Id";
                    granted := ARRAY(SELECT unnest(new_codes) EXCEPT SELECT unnest(prev_codes));
                    revoked := ARRAY(SELECT unnest(prev_codes) EXCEPT SELECT unnest(new_codes));
                    IF cardinality(granted) > 0 OR cardinality(revoked) > 0 THEN
                        UPDATE "Roles" SET "PermissionVersion" = "PermissionVersion" + 1 WHERE "Id" = r."Id";
                        INSERT INTO "AuditLogs" (
                            "EntityName", "EntityId", "Action", "PreviousValue", "NewValue", "UserId", "Timestamp",
                            "ActorType", "SystemProcessName", "ActionCode", "ActionCategory", "Reason")
                        VALUES (
                            'Role', r."Id"::text, 'ROLE_PERMISSIONS_UPDATED',
                            jsonb_build_object('PermissionCodes', to_jsonb(prev_codes))::text,
                            jsonb_build_object('PermissionCodes', to_jsonb(new_codes), 'Granted', to_jsonb(granted), 'Revoked', to_jsonb(revoked))::text,
                            0, now(), 2, 'Migration 20261128112833_AddInstrumentFormats', 'RolePermissionsUpdated', 7, 'Provision instrument connectivity configuration permission');
                    END IF;
                END LOOP;
                END $$;
                """);

            migrationBuilder.Sql(RoleGrantSql.Grant(
                """ro."Type" IN (1, 2, 3, 4, 5) AND ro."IsSystemRole" IS TRUE""",
                ["Instruments.Read"], Process, "Provision instrument read permission"));
            migrationBuilder.Sql(RoleGrantSql.Grant(
                """ro."Type" = 1 AND ro."IsSystemRole" IS TRUE""",
                ["Instruments.ManageChecks"], Process, "Provision balance check configuration permission"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(RoleGrantSql.Revoke(
                AllCodes,
                Process + " (Down)",
                "Roll back instrument connectivity permissions"));

            migrationBuilder.Sql("""
                DELETE FROM "Permissions"
                WHERE "Code" IN ('Instruments.Configure', 'Instruments.Read', 'Instruments.ManageChecks');
                """);

            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_instrumentformatversions_no_truncate ON "InstrumentFormatVersions";
                DROP TRIGGER IF EXISTS trg_instrumentformatversions_immutable ON "InstrumentFormatVersions";
                DROP FUNCTION IF EXISTS prevent_instrument_format_version_modification();
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_Equipment_InstrumentFormats_InstrumentFormatId",
                table: "Equipment");

            migrationBuilder.DropTable(
                name: "InstrumentAgentEquipments");

            migrationBuilder.DropTable(
                name: "InstrumentFormatVersions");

            migrationBuilder.DropTable(
                name: "InstrumentFormats");

            migrationBuilder.DropIndex(
                name: "IX_Equipment_InstrumentFormatId",
                table: "Equipment");

            migrationBuilder.DropColumn(
                name: "InstrumentFormatId",
                table: "Equipment");

            migrationBuilder.DropColumn(
                name: "MinimumWeight",
                table: "Equipment");

            migrationBuilder.DropColumn(
                name: "MinimumWeightUnit",
                table: "Equipment");
        }
    }
}
