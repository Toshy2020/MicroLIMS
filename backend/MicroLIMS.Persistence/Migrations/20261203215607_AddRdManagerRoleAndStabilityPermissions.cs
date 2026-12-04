using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRdManagerRoleAndStabilityPermissions : Migration
    {
        private const string Process = "Migration AddRdManagerRoleAndStabilityPermissions";
        public const string SeedStorageConditionsSql = """
            WITH seeded AS (
                INSERT INTO "StorageConditions" ("Code", "Name", "TemperatureC", "TemperatureToleranceC",
                    "RelativeHumidityPct", "RelativeHumidityTolerancePct", "IsActive")
                VALUES ('25-60', '25 C / 60% RH', 25, 2, 60, 5, TRUE),
                       ('30-65', '30 C / 65% RH', 30, 2, 65, 5, TRUE),
                       ('30-75', '30 C / 75% RH', 30, 2, 75, 5, TRUE),
                       ('40-75', '40 C / 75% RH', 40, 2, 75, 5, TRUE),
                       ('5C', '5 C', 5, 3, NULL, NULL, TRUE),
                       ('-20C', '-20 C', -20, 5, NULL, NULL, TRUE)
                ON CONFLICT ("Code") DO NOTHING
                RETURNING *
            )
            INSERT INTO "AuditLogs" ("EntityName", "EntityId", "Action", "NewValue", "UserId", "Timestamp",
                "ActorType", "SystemProcessName", "Reason")
            SELECT 'StorageCondition', s."Id"::text, 'Create', to_jsonb(s)::text, 0, now(), 2,
                'Migration AddRdManagerRoleAndStabilityPermissions', 'Seed standard storage conditions'
            FROM seeded s;
            """;

        private static readonly string[] StabilityCodes = ["Stability.View", "Stability.Manage", "Stability.Pull", "Stability.Approve"];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "StorageConditions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    TemperatureC = table.Column<decimal>(type: "numeric", nullable: false),
                    TemperatureToleranceC = table.Column<decimal>(type: "numeric", nullable: false),
                    RelativeHumidityPct = table.Column<decimal>(type: "numeric", nullable: true),
                    RelativeHumidityTolerancePct = table.Column<decimal>(type: "numeric", nullable: true),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StorageConditions", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StorageConditions_Code",
                table: "StorageConditions",
                column: "Code",
                unique: true);

            migrationBuilder.Sql("""
                INSERT INTO "Roles" ("Type", "Name", "IsSystemRole", "IsActive")
                SELECT 6, 'R&D Manager', TRUE, TRUE
                WHERE EXISTS (SELECT 1 FROM "Roles")
                  AND NOT EXISTS (SELECT 1 FROM "Roles" WHERE "Type" = 6 AND "IsSystemRole");

                -- "Permissions"."Code" has no unique index, so no ON CONFLICT (same pattern as AddPublicApi).
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Stability.View', 'View stability studies.', TRUE),
                    ('Stability.Manage', 'Manage stability protocols and amendments.', TRUE),
                    ('Stability.Pull', 'Execute stability pulls and record chamber operations.', TRUE),
                    ('Stability.Approve', 'Approve stability records and maintain storage conditions.', TRUE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);

                UPDATE "Permissions" p
                SET "Description" = v.description, "IsEnforced" = v.enforced
                FROM (VALUES
                    ('Stability.View', 'View stability studies.', TRUE),
                    ('Stability.Manage', 'Manage stability protocols and amendments.', TRUE),
                    ('Stability.Pull', 'Execute stability pulls and record chamber operations.', TRUE),
                    ('Stability.Approve', 'Approve stability records and maintain storage conditions.', TRUE)
                ) AS v(code, description, enforced)
                WHERE p."Code" = v.code
                  AND (p."Description" IS DISTINCT FROM v.description OR p."IsEnforced" IS DISTINCT FROM v.enforced);

                INSERT INTO "CausesOfTesting" ("Name", "IsActive", "RequiresTestSelection")
                SELECT 'Stability', TRUE, FALSE
                WHERE NOT EXISTS (SELECT 1 FROM "CausesOfTesting" WHERE lower("Name") = 'stability');

                """);

            migrationBuilder.Sql(SeedStorageConditionsSql);

            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 6 AND ro."IsSystemRole" """,
                ["Stability.View", "Stability.Approve", "Sections.ViewAll", "Samples.TrackAll",
                 "Dashboards.LabOverview", "Kpi.View", "Messages.Use", "Discussions.View"],
                Process, "R&D Manager role created"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 1 AND ro."IsSystemRole" """,
                ["Stability.View", "Stability.Manage", "Stability.Pull"], Process, "Section Head stability grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 3 AND ro."IsSystemRole" """,
                ["Stability.View", "Stability.Pull"], Process, "Analyst stability grants"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" IN (2, 4, 5) AND ro."IsSystemRole" """,
                ["Stability.View"], Process, "Stability read grants"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "StorageConditions" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF (SELECT count(*) FROM "StorageConditions") <> 6 OR EXISTS (
                        SELECT 1 FROM "StorageConditions" c
                        WHERE NOT EXISTS (
                            SELECT 1 FROM "AuditLogs" a
                            WHERE a."EntityName" = 'StorageCondition' AND a."EntityId" = c."Id"::text
                              AND a."Action" = 'Create' AND a."ActorType" = 2
                              AND a."SystemProcessName" = 'Migration AddRdManagerRoleAndStabilityPermissions'
                              AND a."NewValue" = to_jsonb(c)::text
                        )
                    ) THEN
                        RAISE EXCEPTION 'Cannot roll back stability while the storage conditions differ from the original seed';
                    END IF;
                END $$;
                """);
            migrationBuilder.Sql(RoleGrantSql.Revoke(
                StabilityCodes,
                Process + " (Down)",
                "Stability permissions rolled back (migration Down)"));
            migrationBuilder.Sql("""
                DELETE FROM "RolePermissions" WHERE "RoleId" IN
                    (SELECT "Id" FROM "Roles" WHERE "Type" = 6 AND "IsSystemRole");
                DELETE FROM "Permissions" WHERE "Code" IN ('Stability.View', 'Stability.Manage', 'Stability.Pull', 'Stability.Approve');
                -- Match the QA rollback: keep a system role while any user holds it.
                DELETE FROM "Roles" r WHERE r."Type" = 6 AND r."IsSystemRole"
                    AND NOT EXISTS (SELECT 1 FROM "Users" u WHERE u."RoleId" = r."Id");
                """);

            migrationBuilder.DropTable(
                name: "StorageConditions");
        }
    }
}
