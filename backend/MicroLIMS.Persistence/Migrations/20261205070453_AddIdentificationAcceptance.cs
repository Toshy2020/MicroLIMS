using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddIdentificationAcceptance : Migration
    {
        private const string Process = "Migration AddIdentificationAcceptance";
        private static readonly string[] Codes = ["Identification.Configure", "Identification.Confirm"];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "DetectionReason",
                table: "WorkflowStepResults",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "AppliedMinConfidence",
                table: "IdentificationAttempts",
                type: "numeric",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ChosenByUserId",
                table: "IdentificationAttempts",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ChosenGenus",
                table: "IdentificationAttempts",
                type: "text",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "IdentificationThresholds",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Method = table.Column<int>(type: "integer", nullable: false),
                    CardType = table.Column<string>(type: "text", nullable: true),
                    MinConfidence = table.Column<decimal>(type: "numeric", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_IdentificationThresholds", x => x.Id);
                    table.CheckConstraint("CK_IdentificationThresholds_Method", "(\"Method\" = 0 OR (\"Method\" = 1 AND \"CardType\" IS NULL))");
                    table.CheckConstraint("CK_IdentificationThresholds_Range", "\"MinConfidence\" BETWEEN 0 AND 100");
                });

            migrationBuilder.CreateTable(
                name: "OrganismNameMappings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Method = table.Column<int>(type: "integer", nullable: false),
                    ReportedName = table.Column<string>(type: "text", nullable: false),
                    NameKey = table.Column<string>(type: "text", nullable: false),
                    OrganismId = table.Column<int>(type: "integer", nullable: true),
                    GenusOnly = table.Column<string>(type: "text", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_OrganismNameMappings", x => x.Id);
                    table.CheckConstraint("CK_OrganismNameMappings_Identity", "num_nonnulls(\"OrganismId\", \"GenusOnly\") = 1");
                    table.CheckConstraint("CK_OrganismNameMappings_Method", "\"Method\" IN (0, 1)");
                    table.ForeignKey(
                        name: "FK_OrganismNameMappings_Organisms_OrganismId",
                        column: x => x.OrganismId,
                        principalTable: "Organisms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationAttempts_ChosenByUserId",
                table: "IdentificationAttempts",
                column: "ChosenByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_IdentificationThresholds_Method_CardType",
                table: "IdentificationThresholds",
                columns: new[] { "Method", "CardType" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "IX_OrganismNameMappings_Method_NameKey",
                table: "OrganismNameMappings",
                columns: new[] { "Method", "NameKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_OrganismNameMappings_OrganismId",
                table: "OrganismNameMappings",
                column: "OrganismId");

            migrationBuilder.AddForeignKey(
                name: "FK_IdentificationAttempts_Users_ChosenByUserId",
                table: "IdentificationAttempts",
                column: "ChosenByUserId",
                principalTable: "Users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION protect_identification_attempt_history()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'Identification history cannot be deleted from %.', TG_TABLE_NAME;
                    END IF;
                    IF (to_jsonb(NEW) - ARRAY['Status', 'AnalystChoice', 'ChoiceReason', 'ConfirmedByUserId', 'ConfirmedAtUtc', 'OrganismId', 'GenusOnly', 'ChosenByUserId', 'ChosenGenus', 'xmin'])
                        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['Status', 'AnalystChoice', 'ChoiceReason', 'ConfirmedByUserId', 'ConfirmedAtUtc', 'OrganismId', 'GenusOnly', 'ChosenByUserId', 'ChosenGenus', 'xmin']) THEN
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
                    IF (NEW."ChosenByUserId", NEW."ChosenGenus") IS DISTINCT FROM (OLD."ChosenByUserId", OLD."ChosenGenus")
                        AND NOT (
                            OLD."ChosenByUserId" IS NULL AND OLD."ChosenGenus" IS NULL
                            AND OLD."AnalystChoice" IS NULL AND OLD."ChoiceReason" IS NULL AND NEW."AnalystChoice" IS NOT NULL
                            AND NEW."ChoiceReason" IS NOT NULL AND NEW."ChosenByUserId" IS NOT NULL
                            AND OLD."Status" IN (0, 1, 2) AND NEW."Status" = 2
                            AND (NEW."ChosenGenus" IS NULL OR NEW."AnalystChoice" = 3)
                        ) THEN
                        RAISE EXCEPTION 'Identification choice context cannot be changed in %.', TG_TABLE_NAME;
                    END IF;
                    RETURN NEW;
                END;
                $$;
                """);
            migrationBuilder.AddCheckConstraint(
                name: "CK_IdentificationAttempts_ChoiceAttribution",
                table: "IdentificationAttempts",
                sql: "\"AnalystChoice\" IS NULL OR (\"ChosenByUserId\" IS NOT NULL AND \"ChoiceReason\" ~ '[^[:space:]]' AND \"ChoiceReason\" IS NOT NULL AND (\"AnalystChoice\" <> 3 OR (\"ChosenGenus\" IS NOT NULL AND \"ChosenGenus\" ~ '[^[:space:]]')))");

            migrationBuilder.Sql("""
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Identification.Configure', 'Configure identification mappings and thresholds.', TRUE),
                    ('Identification.Confirm', 'Confirm identification decisions.', TRUE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);

                UPDATE "Permissions" p
                SET "Description" = v.description, "IsEnforced" = v.enforced
                FROM (VALUES
                    ('Identification.Configure', 'Configure identification mappings and thresholds.', TRUE),
                    ('Identification.Confirm', 'Confirm identification decisions.', TRUE)
                ) AS v(code, description, enforced)
                WHERE p."Code" = v.code
                  AND (p."Description" IS DISTINCT FROM v.description OR p."IsEnforced" IS DISTINCT FROM v.enforced);
                """);

            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" = 1 AND ro."IsSystemRole" """,
                Codes, Process, "Section Head identification grants"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)",
                "Identification permissions rolled back (migration Down)"));
            migrationBuilder.Sql("""
                DELETE FROM "Permissions" WHERE "Code" IN ('Identification.Configure', 'Identification.Confirm');
                """);
            migrationBuilder.DropCheckConstraint(name: "CK_IdentificationAttempts_ChoiceAttribution", table: "IdentificationAttempts");

            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION protect_identification_attempt_history()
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
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_IdentificationAttempts_Users_ChosenByUserId",
                table: "IdentificationAttempts");

            migrationBuilder.DropTable(
                name: "IdentificationThresholds");

            migrationBuilder.DropTable(
                name: "OrganismNameMappings");

            migrationBuilder.DropIndex(
                name: "IX_IdentificationAttempts_ChosenByUserId",
                table: "IdentificationAttempts");

            migrationBuilder.DropColumn(
                name: "DetectionReason",
                table: "WorkflowStepResults");

            migrationBuilder.DropColumn(
                name: "AppliedMinConfidence",
                table: "IdentificationAttempts");

            migrationBuilder.DropColumn(
                name: "ChosenByUserId",
                table: "IdentificationAttempts");

            migrationBuilder.DropColumn(
                name: "ChosenGenus",
                table: "IdentificationAttempts");
        }
    }
}
